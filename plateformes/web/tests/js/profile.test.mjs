// « Ma recherche »: the same shapes and the same checks as profil.enregistrer of the desktop app.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEF, InvalidProfile, convert, splitPhone, saveStep, step, stepsToComplete, read, monthYear,
  normalizeCriteria, normalizeRoles, put, remove, withoutAmounts, fieldValue,
} from "../../public/js/profile.js";

const form = (pairs) => {
  const f = new FormData();
  for (const [k, v] of pairs) f.append(k, v);
  return f;
};
const field = (key) => DEF.etapes.flatMap((e) => e.champs).find((c) => c.cle === key);

test("la définition exportée reprend les étapes du bureau, sans les champs de formulaire", () => {
  assert.deepEqual(DEF.etapes.map((e) => e.id), ["identite", "recherche", "pretri", "criteres", "formation", "certifications", "langues", "objectifs"]);
  const keyList = DEF.etapes.flatMap((e) => e.champs.map((c) => c.cle));
  assert.ok(!keyList.includes("identite.date_naissance") && !keyList.includes("identite.nationalite"));
  assert.ok(DEF.cantons.some(([k]) => k === "VS"));
  assert.equal(DEF.indicatifs.CH, "41");
  assert.ok(DEF.icones.suivant.startsWith("<path"));
  // No computer-specific text in what is displayed on the web.
  const texts = JSON.stringify(DEF.etapes) + JSON.stringify(DEF.criteres);
  assert.doesNotMatch(texts, /ton (PC|Mac|ordinateur)|passage du matin|tri du matin|machine virtuelle/);
});

test("lire, poser et retirer suivent les clés pointées et nettoient les dictionnaires vides", () => {
  const p = {};
  put(p, "identite.prenom", "Alex");
  assert.equal(read(p, "identite.prenom"), "Alex");
  assert.equal(read(p, "identite.nom", "?"), "?");
  remove(p, "identite.prenom");
  assert.deepEqual(p, {});
  remove(p, "absent.tout.a.fait");
});

test("identité : obligatoires, e-mail, téléphone normalisé, LinkedIn réduit à la fin de l'adresse", () => {
  assert.throws(() => saveStep({}, "identite", form([])),
    (e) => e instanceof InvalidProfile && /Prénom : obligatoire.*E-mail : obligatoire/.test(e.message));
  assert.throws(() => saveStep({}, "identite", form([
    ["identite.prenom", "Alex"], ["identite.nom", "Exemple"], ["identite.ville", "Sion"], ["identite.email", "non"],
  ])), /E-mail : adresse invalide/);
  const p = saveStep({ autre: 1 }, "identite", form([
    ["identite.prenom", "  Alex  "], ["identite.nom", "Exemple"], ["identite.ville", "Sion"], ["identite.email", "a@b.ch"],
    ["identite.telephone", "079 123 45 67"], ["identite.linkedin", "https://ch.linkedin.com/in/alex-exemple/?x=1"],
    ["identite.site", "exemple.ch"], ["identite.civilite", ""],
  ]));
  assert.equal(p.autre, 1);
  assert.equal(p.identite.prenom, "Alex");
  assert.equal(p.identite.telephone, "+41 791234567");
  assert.equal(p.identite.linkedin, "https://www.linkedin.com/in/alex-exemple");
  assert.equal(p.identite.site, "https://exemple.ch");
  assert.ok(!("civilite" in p.identite));
  assert.equal(fieldValue(p, field("identite.linkedin")), "alex-exemple");
});

test("une civilité hors liste est refusée", () => {
  assert.throws(() => convert(field("identite.civilite"), "Docteur"), /choisir dans la liste/);
});

test("le téléphone enregistré se redécompose en pays et chiffres", () => {
  assert.deepEqual(splitPhone("+41 79 123 45 67"), { pays: "CH", numero: "791234567" });
  assert.deepEqual(splitPhone("+33 6 12 34 56 78"), { pays: "FR", numero: "612345678" });
  assert.equal(splitPhone("+1 415 555 0100").pays, "US");
  assert.deepEqual(splitPhone(""), { pays: "CH", numero: "" });
});

test("recherche : cantons vérifiés, postes dédoublonnés d'une ligne à l'autre", () => {
  assert.throws(() => convert(field("recherche.cantons"), ["XX"]), /n'est pas une abréviation de canton/);
  const p = saveStep({}, "recherche", form([
    ["recherche.cantons", "vs"], ["recherche.cantons", "VD"], ["recherche.cantons", "VS"],
    ["recherche.postes.intitule", "Chef de projet"], ["recherche.postes.variantes", "Responsable de projet, chef de projet"],
    ["recherche.postes.intitule", "CHEF DE PROJET"], ["recherche.postes.variantes", ""],
    ["recherche.postes.intitule", ""], ["recherche.postes.variantes", ""],
    ["recherche.entreprises", "Exemple SA"], ["recherche.entreprises", ""],
  ]));
  assert.deepEqual(p.recherche.cantons, ["VS", "VD"]);
  assert.deepEqual(p.recherche.postes, [{ intitule: "Chef de projet", variantes: ["Responsable de projet"] }]);
  assert.deepEqual(p.recherche.entreprises, ["Exemple SA"]);
  assert.ok(!("niveau" in p.recherche));
  assert.throws(() => saveStep({}, "recherche", form([])), /Cantons : obligatoire ; Postes recherchés : obligatoire/);
});

test("normaliserPostes accepte une chaîne et ignore les postes vides", () => {
  assert.deepEqual(normalizeRoles(["Analyste", { intitule: " ", variantes: [] }]), [{ intitule: "Analyste", variantes: [] }]);
});

test("critères : choix vérifiés, taux bornés, listes depuis le champ d'ajout, montants retirés", () => {
  const p = saveStep({}, "criteres", form([
    ["critere.trajet", "45"], ["critere.taux_min", "80"], ["critere.contrats", "cdi"], ["critere.contrats", "inconnu"],
    ["critere.secteurs_exclus.ajout", "tabac, armement;tabac"], ["critere.a_eviter", "un salaire sous CHF 90'000 et trop de réunions"],
  ]));
  const c = p.evaluation.criteres;
  assert.equal(c.trajet, "45");
  assert.equal(c.taux_min, 80);
  assert.equal(c.taux_max, 100);
  assert.deepEqual(c.secteurs_exclus, ["tabac", "armement"]);
  assert.doesNotMatch(c.a_eviter, /90|CHF/);
  assert.match(c.a_eviter, /trop de réunions/);
  assert.throws(() => normalizeCriteria({ trajet: "999" }), /choisir dans la liste/);
  assert.throws(() => normalizeCriteria({ taux_max: "80" }), /indique le minimum/);
  assert.throws(() => normalizeCriteria({ taux_min: "90", taux_max: "50" }), /le minimum avant le maximum/);
  assert.throws(() => normalizeCriteria({ heures_max: "abc" }), /un nombre entier/);
  assert.throws(() => saveStep({}, "criteres", form([])), /Critères non négociables : obligatoire/);
});

test("sansMontants retire les montants, devise avant ou après", () => {
  assert.equal(withoutAmounts("au moins 120k CHF ou EUR 95'000, sinon rien"), "au moins ou sinon rien");
  assert.equal(withoutAmounts("3 jours de télétravail"), "3 jours de télétravail");
});

test("lignes : date en MM.AAAA, première colonne obligatoire, doublons retirés, langue alignée sur la liste", () => {
  assert.equal(monthYear("3/2024"), "03.2024");
  assert.equal(monthYear("2024-11"), "11.2024");
  assert.equal(monthYear("2020"), "2020");
  assert.equal(monthYear("13.2020"), null);
  const p = saveStep({}, "certifications", form([
    ["dossier.certifications.titre", "Scrum Master"], ["dossier.certifications.organisme", "Scrum.org"], ["dossier.certifications.date", "3.2024"],
    ["dossier.certifications.titre", "scrum master"], ["dossier.certifications.organisme", "Autre"], ["dossier.certifications.date", ""],
  ]));
  assert.deepEqual(p.dossier.certifications, ["Scrum Master | Scrum.org | 03.2024"]);
  assert.throws(() => saveStep({}, "certifications", form([
    ["dossier.certifications.titre", "X"], ["dossier.certifications.organisme", ""], ["dossier.certifications.date", "hier"],
  ])), /n'est pas une date MM.AAAA/);
  assert.throws(() => saveStep({}, "formation", form([
    ["dossier.formations.titre", ""], ["dossier.formations.etablissement", "HES"], ["dossier.formations.date", ""],
  ])), /une ligne n'a pas de diplôme/);
  const l = saveStep({}, "langues", form([
    ["dossier.langues.langue", "anglais"], ["dossier.langues.niveau", "Courant (C1)"], ["dossier.langues.attestation", "a | b"],
  ]));
  assert.deepEqual(l.dossier.langues, ["Anglais | Courant (C1) | a / b"]);
  assert.deepEqual(fieldValue(l, field("dossier.langues")), [["Anglais", "Courant (C1)", "a / b"]]);
});

test("objectifs : un nombre entier, et vide ou 0 ne garde rien", () => {
  assert.throws(() => saveStep({}, "objectifs", form([["objectifs.semaine_min", "-2"]])), /un nombre entier/);
  const p = saveStep({ objectifs: { mois_min: 9 } }, "objectifs", form([["objectifs.semaine_min", "3"], ["objectifs.mois_min", ""]]));
  assert.deepEqual(p.objectifs, { semaine_min: 3 });
  assert.deepEqual(saveStep(p, "objectifs", form([["objectifs.semaine_min", "0"]])), {});
});

test("une étape inconnue est refusée, et le profil d'origine n'est jamais modifié", () => {
  assert.throws(() => saveStep({}, "absente", form([])), /étape inconnue/);
  const origin = { identite: { prenom: "A" } };
  assert.throws(() => saveStep(origin, "identite", form([["identite.prenom", ""]])));
  assert.deepEqual(origin, { identite: { prenom: "A" } });
  assert.equal(step("absente"), null);
});

test("pré-tri : les règles décochées sont gardées comme dans l'app de bureau", () => {
  const ids = DEF.pretri.au_choix.flatMap(([, rs]) => rs.map((r) => r[0]));
  const checked = ids.filter((i) => i !== "employeur-regie").map((i) => ["exclusions.regles", i]);
  let p = saveStep({}, "pretri", form([...checked, ["exclusions.mots_titre", "boulanger"]]));
  assert.deepEqual(p.exclusions.desactivees, ["employeur-regie"]);
  assert.deepEqual(p.exclusions.mots_titre, ["boulanger"]);
  assert.ok(!ids.includes("canton"));
  p = saveStep(p, "pretri", form(ids.map((i) => ["exclusions.regles", i])));
  assert.equal(p.exclusions && p.exclusions.desactivees, undefined);
  // No salary amount in the exported rules.
  assert.doesNotMatch(JSON.stringify(DEF.pretri), /salaire|CHF/i);
});

test("étapes à compléter : celles dont un champ obligatoire est vide", () => {
  assert.deepEqual(stepsToComplete({}), ["identite", "recherche", "criteres"]);
  const p = { identite: { prenom: "A", nom: "B", ville: "C", email: "a@b.ch" }, recherche: { cantons: ["VS"], postes: [{ intitule: "X", variantes: [] }] },
    evaluation: { criteres: { trajet: "45" } } };
  assert.deepEqual(stepsToComplete(p), []);
});
