// Ton parcours: quote checking, CV import, interview, additions by hand, export (simulated AI).
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";

import * as P from "../../public/js/career.js";
import { readZip } from "../../public/js/document_reader.js";

const CV = `Camille Exemple
Expérience
Cheffe de projet, Entreprise Alpha, Lausanne, 03.2019 – aujourd'hui
• Piloté la migration de 12 sites vers une plateforme commune
• Réduit les délais de livraison de 30 %
Formation
Master en gestion, Université de Lausanne, 2014 – 2016
Langues : Anglais (C1), Allemand (B2)`;

const el = (o) => ({ ref: "", parent: "", organisation: "", lieu: "", debut: "", fin: "", detail: "", ...o });
const IMPORT_ANSWER = {
  niveau: "Senior",
  elements: [
    el({ ref: "C1", genre: "poste", titre: "Cheffe de projet", organisation: "Entreprise Alpha", lieu: "Lausanne", debut: "03.2019", citation: "Cheffe de projet, Entreprise Alpha, Lausanne, 03.2019" }),
    el({ ref: "C2", parent: "C1", genre: "realisation", titre: "Piloté la migration de 12 sites vers une plateforme commune", citation: "Piloté la migration de 12 sites vers une plateforme commune" }),
    el({ ref: "C3", parent: "C1", genre: "realisation", titre: "Réduit les délais de livraison de 45 %", citation: "Réduit les délais de livraison de 45 %" }),
    el({ ref: "C4", genre: "formation", titre: "Master en gestion", organisation: "Université de Lausanne", debut: "2014", fin: "2016", detail: "mention", citation: "Master en gestion, Université de Lausanne" }),
    el({ ref: "C5", parent: "C4", genre: "projet", titre: "Mémoire", citation: "Master en gestion" }),
    el({ ref: "C6", genre: "langue", titre: "Anglais", detail: "C1", citation: "Anglais (C1)" }),
    el({ ref: "C7", parent: "C9", genre: "realisation", titre: "Orpheline", citation: "Piloté la migration" }),
  ],
};
const fakeExecute = (object, received = []) => async (t) => { received.push(t); return { objet: structuredClone(object), entree: 1, sortie: 1, modele: "m", fournisseur: "anthropic" }; };

test("une citation est ancrée mot pour mot, ou presque, sans chiffre étranger", () => {
  assert.ok(P.anchor("Piloté la migration de 12 sites", CV));
  assert.ok(P.anchor("« Piloté  la migration de 12 sites »", CV));
  assert.ok(!P.anchor("Piloté la migration de 15 sites", CV));
  assert.ok(!P.anchor("ab", CV));
  assert.deepEqual(P.counts("15 000 francs et 3'500"), ["15000", "3500"]);
  assert.deepEqual(P.missingFigures("12 sites, 99 %", CV), ["99"]);
});

test("l'import range le CV, écarte l'invention et remplit le profil", async () => {
  const data = { profil: { identite: { prenom: "Camille" } } };
  const received = [];
  const { bilan: summary } = await P.importCv(data, CV, "cv.pdf", fakeExecute(IMPORT_ANSWER, received));
  assert.match(received[0].consigne, /CV de Camille/);
  assert.match(received[0].contexte, /^<cv>/);
  assert.equal(summary.ajoutes, 4);                       // role, an achievement, the education, the language
  assert.deepEqual(summary.ecartes.sort(), ["Orpheline", "Réduit les délais de livraison de 45 %"].sort());
  const pc = data.parcours;
  const education = pc.elements.find((e) => e.genre === "formation");
  assert.equal(education.detail, "");                   // an education entry stays one line
  assert.ok(!pc.elements.some((e) => e.titre === "Mémoire"));
  assert.equal(pc.documents.length, 1);
  assert.deepEqual(data.profil.dossier.formations, ["Master en gestion | Université de Lausanne | 2016"]);
  assert.equal(data.profil.recherche.niveau, "Senior");
  assert.deepEqual(summary.profil, { formation: 1, langue: 1 });
});

test("un CV importé deux fois ne double rien ; un niveau déjà choisi reste", async () => {
  const data = { profil: { recherche: { niveau: "Cadre" } } };
  await P.importCv(data, CV, "cv", fakeExecute(IMPORT_ANSWER));
  const { bilan: summary } = await P.importCv(data, CV, "cv", fakeExecute(IMPORT_ANSWER));
  assert.equal(summary.ajoutes, 0);
  assert.equal(summary.doublons, 4);
  assert.equal(data.profil.recherche.niveau, "Cadre");
  assert.deepEqual(summary.profil, {});
});

test("un CV vide ou démesuré est refusé avant tout appel", async () => {
  let calls = 0;
  const f = async () => { calls++; };
  await assert.rejects(P.importCv({}, "court", "x", f), P.InvalidCareer);
  await assert.rejects(P.importCv({}, "x".repeat(P.MAX_TEXT + 1), "x", f), P.InvalidCareer);
  assert.equal(calls, 0);
});

test("la base : arbre trié, rendu E-n, règles d'ajout, retrait en cascade", () => {
  const pc = P.emptyCareer();
  const previous = P.add(pc, "poste", "Assistant", { debut: "2015", fin: "2018" });
  const recent = P.add(pc, "poste", "Responsable", { debut: "01.2019" });
  const r = P.add(pc, "realisation", "Lancé un service", { parent: recent });
  assert.throws(() => P.add(pc, "projet", "Seul"), P.InvalidCareer);
  const f = P.add(pc, "formation", "Bachelor", { fin: "2014", detail: "à ignorer" });
  assert.throws(() => P.add(pc, "competence", "x", { parent: f }), P.InvalidCareer);
  assert.throws(() => P.add(pc, "poste", "  "), P.InvalidCareer);
  const [[kind, , nodes]] = P.tree(pc);
  assert.equal(kind, "poste");
  assert.deepEqual(nodes.map((n) => n.id), [recent, previous]);   // the current role first
  assert.match(P.rendered(pc), new RegExp(`### \\[E-${recent}\\] Responsable \\| 01\\.2019 – aujourd'hui`));
  assert.match(P.careerDocument(pc), /^<document nom="Parcours">/);
  P.remove(pc, recent);
  assert.equal(P.element(pc, r), null);
  assert.equal(P.careerDocument(P.emptyCareer()), "");
});

test("l'entretien : question de départ, tour rangé et vérifié, passage au suivant", async () => {
  const data = { parcours: P.emptyCareer(), profil: { identite: { prenom: "Camille" } } };
  const pc = data.parcours;
  const role = P.add(pc, "poste", "Cheffe de projet", { organisation: "Alpha" });
  const state = P.interviewState(pc);
  assert.equal(state.element.id, role);
  assert.match(state.echanges[0].question, /Parle-moi de ton poste « Cheffe de projet » chez Alpha/);
  assert.equal(state.echanges[0].appui.fixe, true);

  const response = "J'ai conduit le projet Atlas avec 4 personnes et livré en 6 mois.";
  const turn = {
    ajouts: [
      { ref: "N1", parent: `E-${role}`, genre: "projet", titre: "Projet Atlas", detail: "équipe de 4", resultat: "", debut: "", fin: "", citation: "conduit le projet Atlas avec 4 personnes" },
      { ref: "N2", parent: "N1", genre: "realisation", titre: "Livré Atlas en 6 mois", detail: "", resultat: "livré en 6 mois", debut: "", fin: "", citation: "livré en 6 mois" },
      { ref: "N3", parent: "N1", genre: "realisation", titre: "Économisé 20 %", detail: "", resultat: "20 %", debut: "", fin: "", citation: "économisé 20 %" },
    ],
    precisions: [{ element: `E-${role}`, detail: "Équipe de 4 personnes", citation: "avec 4 personnes" }],
    question: "Comment as-tu constaté le résultat ?", pourquoi: "Le résultat n'est pas encore prouvé.",
    appuis: [{ source: "réponse", passage: "livré en 6 mois" }, { source: "réponse", passage: "inventé de toutes pièces" }],
    suffisant: false,
  };
  const received = [];
  const { bilan: summary } = await P.answer(data, response, fakeExecute(turn, received));
  assert.match(received[0].message, /<derniere_reponse>\nJ'ai conduit/);
  assert.deepEqual(summary.ajoutes, ["Projet Atlas", "Livré Atlas en 6 mois"]);
  assert.deepEqual(summary.ecartes, ["Économisé 20 %"]);
  assert.equal(P.element(pc, role).detail, "Équipe de 4 personnes");
  const atlas = pc.elements.find((e) => e.titre === "Projet Atlas");
  assert.equal(pc.elements.find((e) => e.titre === "Livré Atlas en 6 mois").parent, atlas.id);
  const followUp = P.interviewState(pc);
  const latest = followUp.echanges[followUp.echanges.length - 1];
  assert.equal(latest.question, "Comment as-tu constaté le résultat ?");
  assert.equal(latest.appui.appuis.length, 1);       // the passage that cannot be found is dropped

  await P.answer(data, "Par le client.", fakeExecute({ ...turn, ajouts: [], precisions: [], question: "", appuis: [], suffisant: true }));
  assert.equal(P.element(pc, role).approfondi, true);
  assert.equal(P.interviewState(pc).element, null);
  await assert.rejects(P.answer(data, "encore", fakeExecute(turn)), /terminé/);
  P.resume(pc, role);
  assert.equal(P.interviewState(pc).element.id, role);
  P.skip(pc);
  assert.equal(P.interviewState(pc).element, null);
});

test("une réponse vide n'appelle pas l'IA ; un échec de l'IA ne garde rien", async () => {
  const data = { parcours: P.emptyCareer() };
  P.add(data.parcours, "poste", "Poste");
  await assert.rejects(P.answer(data, "  ", async () => assert.fail()), /vide/);
  const before = JSON.stringify(data);
  P.interviewState(data.parcours);
  const snapshot = JSON.stringify(data);
  await assert.rejects(P.answer(data, "réponse", async () => { throw new Error("réseau"); }));
  assert.equal(JSON.stringify(data), snapshot);
  assert.ok(before.length <= snapshot.length);
});

test("ajout à la main : un poste entre en entretien, sauf si on ne le veut pas", () => {
  const pc = P.emptyCareer();
  const a = P.addManually(pc, "poste", { titre: "Poste A", organisation: "X" });
  assert.equal(P.interviewState(pc).element.id, a);
  const b = P.addManually(pc, "engagement", { titre: "Bénévole" }, { entretien: false });
  assert.equal(P.element(pc, b).approfondi, true);
  assert.deepEqual(P.additionFields("langue").map((c) => c.nom), ["titre", "detail"]);
  assert.deepEqual(P.additionFields("inconnu"), []);
});

test("export puis import : la base revient, parents compris ; un fichier étranger est refusé", () => {
  const pc = P.emptyCareer();
  const p = P.add(pc, "poste", "Poste", { debut: "2020" });
  P.add(pc, "realisation", "Fait", { parent: p });
  pc.documents.push({ id: 99, nom: "cv", texte: "texte", importe_le: "2026-01-01" });
  const other = P.emptyCareer();
  assert.equal(P.importExport(other, P.exportData(pc)), 2);
  const r = other.elements.find((e) => e.titre === "Fait");
  assert.equal(P.element(other, r.parent).titre, "Poste");
  assert.equal(other.documents.length, 1);
  assert.equal(P.importExport(other, P.exportData(pc), true), 2);
  assert.equal(other.elements.length, 2);
  assert.throws(() => P.importExport(other, '{"format":"autre"}'), P.InvalidCareer);
  assert.throws(() => P.importExport(other, "pas du json"), P.InvalidCareer);
});

test("l'archive d'un Word se lit, fichiers stockés ou compressés", async () => {
  const enc = new TextEncoder();
  const files = [["word/document.xml", enc.encode("<w:document>Bonjour</w:document>"), 8], ["a.txt", enc.encode("brut"), 0]];
  const localItems = [];
  const centralEntries = [];
  let offset = 0;
  for (const [name, content, method] of files) {
    const data = method === 8 ? new Uint8Array(deflateRawSync(content)) : content;
    const n = enc.encode(name);
    const l = new Uint8Array(30 + n.length + data.length);
    const v = new DataView(l.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(8, method, true); v.setUint32(18, data.length, true);
    v.setUint32(22, content.length, true); v.setUint16(26, n.length, true);
    l.set(n, 30); l.set(data, 30 + n.length);
    const c = new Uint8Array(46 + n.length);
    const w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(10, method, true); w.setUint32(20, data.length, true);
    w.setUint32(24, content.length, true); w.setUint16(28, n.length, true); w.setUint32(42, offset, true);
    c.set(n, 46);
    localItems.push(l); centralEntries.push(c); offset += l.length;
  }
  const centralSize = centralEntries.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const f = new DataView(end.buffer);
  f.setUint32(0, 0x06054b50, true); f.setUint16(8, 2, true); f.setUint16(10, 2, true); f.setUint32(12, centralSize, true); f.setUint32(16, offset, true);
  const all = new Uint8Array(offset + centralSize + 22);
  let p = 0;
  for (const x of [...localItems, ...centralEntries, end]) { all.set(x, p); p += x.length; }
  const zip = readZip(all);
  assert.equal(new TextDecoder().decode(await zip["word/document.xml"]()), "<w:document>Bonjour</w:document>");
  assert.equal(new TextDecoder().decode(await zip["a.txt"]()), "brut");
  assert.throws(() => readZip(new Uint8Array(30)), /archive/);
});
