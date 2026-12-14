// Listings in the browser: fingerprint, text, pre-sorting, ingestion, decisions and search through the relay. The
// expected values come from the desktop app's code (fingerprint.py, sources/base.py, prefilter.py).
import { test } from "node:test";
import assert from "node:assert/strict";

import * as A from "../../public/js/listings.js";

const PROFILE = { recherche: { cantons: ["VD", "GE"], postes: [{ intitule: "Product Owner", variantes: ["Chef de projet"] }] } };

test("empreinte identique à fingerprint.py", async () => {
  assert.equal(await A.fingerprint("Exemple SA", "Chef·fe de projet digital (H/F) 80-100%"), "a906340ea3fd");
  assert.equal(await A.fingerprint("Société Générale", "Responsable Produit"), "134c7b54e350");
});

test("HTML d'une annonce en texte structuré, comme html_vers_texte", () => {
  assert.equal(A.htmlToText("<h2>Ton rôle</h2><p>Tu <b>pilotes</b> &amp; tu&nbsp;livres.</p><ul><li>Un</li><li>Deux</li></ul><script>alert(1)</script>"),
    "### Ton rôle\n\nTu **pilotes** & tu livres.\n\n- Un\n\n- Deux");
  assert.equal(A.htmlToText(""), "");
});

test("motif des familles identique à profil.familles_en_motif", () => {
  const ps = A.roles(PROFILE);
  assert.equal(A.familiesToPattern(A.roleWords(ps)),
    "\\b(product(?:s|e|es|aux|ale|ales)?|owner(?:s|e|es|aux|ale|ales)?)\\b|(?=.*\\bchef\\b)(?=.*\\bprojet\\b)");
});

test("pré-tri : mêmes décisions que prefilter.evaluer", () => {
  const r = A.effectiveRules(PROFILE);
  const caseValue = [
    [{ titre: "Product Owner Senior", texte: "Nous cherchons. Allemand courant indispensable.", canton: "VD" }, "allemand-exige"],
    [{ titre: "Product Owner", texte: "Mission de 6 mois, contrat à durée déterminée.", canton: "VD" }, "contrat-cdd"],
    [{ titre: "Product Owner", texte: "CDD de 2 ans renouvelable.", canton: "VD" }, null],
    [{ titre: "Chef de projet IT", texte: "Poste fixe.", canton: "ZH" }, "canton"],
    [{ titre: "Chef de projet IT", texte: "Poste fixe.", canton: "GE", taux_max: 60 }, "taux"],
    [{ titre: "Cheffe de cuisine", texte: "Poste fixe.", canton: "VD" }, "hors-familles"],
    [{ titre: "Stagiaire product owner", texte: "", canton: "VD" }, "niveau-junior"],
    [{ titre: "Projektleiter (m/w/d)", texte: "", canton: "VD" }, "titre-allemand"],
    [{ titre: "Product Owner", texte: "German B2 is an asset.", canton: "VD" }, null],
    [{ titre: "Product Owner", texte: "Poste fixe.", canton: "VD", entreprise: "Adecco" }, "employeur-regie"],
  ];
  for (const [f, expected] of caseValue) {
    const rule = A.evaluate({ entreprise: "Exemple", ...f }, r);
    assert.equal(rule ? rule.id : null, expected, f.titre + " · " + f.texte);
  }
});

test("pré-tri : une règle désactivée par le profil n'écarte plus, les mots exclus s'ajoutent", () => {
  const p = structuredClone(PROFILE);
  p.exclusions = { desactivees: ["employeur-regie"], mots_titre: ["owner senior"] };
  const r = A.effectiveRules(p);
  assert.equal(A.evaluate({ entreprise: "Adecco", titre: "Product Owner", texte: "", canton: "VD" }, r), null);
  assert.equal(A.evaluate({ entreprise: "X", titre: "Product Owner Senior", texte: "", canton: "VD" }, r).id, "titre-profil");
});

test("langue : allemand reconnu sur un texte assez long, null sinon", () => {
  const de = "Wir sind ein Unternehmen und suchen für unsere Abteilung eine Person mit Erfahrung. ".repeat(6);
  assert.equal(A.language(de), "de");
  assert.equal(A.language("Bonjour"), null);
});

const raw = (id, title, text = "extrait", extra = {}) => ({
  source: "jobup", id_source: id, entreprise: "Exemple SA", titre: title, lieu: "Lausanne VD", canton: "VD", url: `https://www.jobup.ch/x/${id}`,
  texte: text, requetes: ["Product Owner"], publiee_le: "2026-12-01", ...extra,
});

test("ingestion : une annonce vue ne revient jamais, même sur un autre site", async () => {
  const list = [];
  let b = await A.ingest(list, [raw("1", "Product Owner (H/F)")]);
  assert.equal(b.nouvelles.length, 1);
  b = await A.ingest(list, [{ ...raw("9", "Product Owner"), source: "jobs-ch" }]);
  assert.equal(b.nouvelles.length, 0);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].sources, ["jobup", "jobs-ch"]);
  assert.equal(list[0].occurrences, 2);
  // The full text replaces the excerpt.
  await A.ingest(list, [raw("1", "Product Owner (H/F)", "texte complet", { detail_charge: true })]);
  assert.equal(list[0].texte, "texte complet");
  assert.equal(list[0].texte_origine, "plateforme");
  // Without a job title: ignored.
  b = await A.ingest(list, [raw("2", "  ")]);
  assert.equal(b.nouvelles.length + b.revues.length, 0);
});

test("ingestion : une annonce expirée qui réapparaît repasse à trancher", async () => {
  const list = [];
  await A.ingest(list, [raw("1", "Product Owner")]);
  list[0].statut = "expiree";
  const b = await A.ingest(list, [raw("1", "Product Owner")]);
  assert.deepEqual(b.reapparues, [list[0].empreinte]);
  assert.equal(list[0].statut, "nouvelle");
});

test("décisions et ajout à la main", async () => {
  const list = [];
  await assert.rejects(A.addManually(list, { titre: "", entreprise: "X" }), A.BrokenRoute);
  await assert.rejects(A.addManually(list, { titre: "PO", entreprise: "X", url: "javascript:alert(1)" }), A.BrokenRoute);
  const f = await A.addManually(list, { titre: "Product Owner", entreprise: "Exemple", texte: "Le poste.", url: "https://exemple.ch/poste" });
  assert.equal(f.statut, "nouvelle");
  A.decide(list, f.empreinte, "go", { raisons: ["angle fort"], note: "  très   bien  " });
  assert.equal(f.statut, "retenue");
  assert.equal(f.raison_note, "très bien");
  A.decide(list, f.empreinte, "candidature");
  assert.equal(f.statut, "candidature");
  assert.ok(f.postulee_le);
  assert.throws(() => A.decide(list, f.empreinte, "inconnue"), A.BrokenRoute);
  assert.throws(() => A.decide(list, "absente", "go"), A.BrokenRoute);
});

test("alléger : le texte d'une écartée n'est pas gardé, les plus anciennes écartées sont oubliées", () => {
  const list = Array.from({ length: A.MAX_LISTINGS + 5 }, (_, i) => ({
    empreinte: `e${i}`, statut: i < 10 ? "C" : "nouvelle", texte: "x", revue_le: `2026-01-${String(1 + (i % 28)).padStart(2, "0")}`,
  }));
  const r = A.slim(list);
  assert.equal(r.length, A.MAX_LISTINGS);
  assert.ok(r.every((f) => f.statut !== "C" || f.texte === ""));
});

test("fenêtre de recherche entre 2 et 14 jours", () => {
  assert.equal(A.windowRange(null), 14);
  assert.equal(A.windowRange(new Date().toISOString()), 2);
  assert.equal(A.windowRange(new Date(Date.now() - 5 * 86400000).toISOString()), 6);
  assert.equal(A.windowRange("2020-01-01T00:00:00Z"), 14);
});

test("recherche complète par un relais simulé : Job-Room et jobup, doublons, pré-tri, erreurs signalées", async () => {
  const calls = [];
  const relay = async (method, url, json) => {
    calls.push([method, url.split("?")[0], json]);
    if (url.includes("job-room.ch") && url.includes("_search")) {
      return [
        { jobAdvertisement: { id: "jr1", createdTime: "2026-12-10T08:00:00", jobContent: {
          jobDescriptions: [{ title: "Product <em>Owner</em>", description: "Extrait" }], company: { name: "Exemple SA" },
          location: { city: "Lausanne", cantonCode: "VD" }, employment: { workloadPercentageMin: 80, workloadPercentageMax: 100, permanent: true } } } },
        { jobAdvertisement: { id: "jr2", jobContent: { jobDescriptions: [{ title: "Product Owner", description: "x" }], company: { name: "jobup" } } } },
        { jobAdvertisement: { id: "jr3", jobContent: { jobDescriptions: [{ title: "Cheffe de cuisine", description: "x" }], company: { name: "Auberge" }, location: { cantonCode: "VD" } } } },
      ];
    }
    if (url.includes("job-room.ch")) {
      return { id: "jr1", jobContent: { jobDescriptions: [{ title: "Product Owner", description: "Texte complet de l'annonce" }], company: { name: "Exemple SA" } } };
    }
    if (url.includes("jobs.ch")) throw new A.BrokenRoute("GET jobs.ch → HTTP 503");
    if (url.includes("/search/job/")) return { job_id: "u1", title: "Product Owner", company_name: "Exemple SA", template_text: "<p>Texte jobup</p>" };
    return { documents: [{ job_id: "u1", title: "Product Owner", company_name: "Exemple SA", place: "Lausanne", locations: [{ cantonCode: "VD" }], initial_publication_date: new Date().toISOString(), preview: "aperçu" }], num_pages: 1 };
  };
  const data = { profil: structuredClone(PROFILE) };
  const r = await A.runSearch(data, relay);
  // jr1 and u1 are the same listing (same employer, same job title); jr2 comes from jobup through Job-Room; jr3 is
  // outside the targeted roles.
  assert.equal(data.annonces.length, 2);
  const po = data.annonces.find((f) => f.titre === "Product Owner");
  assert.deepEqual(po.sources.sort(), ["job-room", "jobup"]);
  assert.equal(po.statut, "nouvelle");
  assert.equal(data.annonces.find((f) => f.titre === "Cheffe de cuisine").statut, "C");
  assert.equal(r.a_trier, 1);
  assert.ok(r.erreurs.some((e) => e.startsWith("jobs-ch")));
  assert.ok(data.recherche.derniere);
  // Job-Room: page and size in the address, keywords and cantons in the body.
  const jr = calls.find(([m, u]) => m === "POST" && u.endsWith("_search"));
  assert.deepEqual(jr[2], { keywords: ["Product Owner"], cantonCodes: ["VD", "GE"], onlineSince: 14 });
  // Cantons by their name for jobup.
  assert.ok(calls.some(([, u]) => u === "https://www.jobup.ch/api/v1/public/search"));
});

test("recherche impossible sans postes ni cantons", async () => {
  await assert.rejects(A.runSearch({ profil: {} }, async () => []), A.BrokenRoute);
});
