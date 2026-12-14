// The application package for a listing: analysis, tailored CV and cover letter, written by the person's AI with
// the prompts of dossier.py (exported in definitions.js) and the « Candidature ciblée » method. Three calls, each
// with the documents already written. Nothing made up: the « Ton parcours » base is the only source of facts. The
// desktop send sheet (official form filled in by Chrome, salary expectations) does not exist here. No DOM.

import DEF from "./definitions.js";
import { read } from "./profile.js";
import { careerDocument, firstName } from "./career.js";
import { rate } from "./listings.js";

export class PackageError extends Error {}

export const DOCUMENTS = [["analyse", "Analyse"], ["cv", "CV"], ["lettre", "Lettre"]];
const D = DEF.dossier;
const AGREEMENTS = { Madame: "feminin", Monsieur: "masculin", Mx: "neutre" };
const NUMBERS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];

/** A Python-style template (« %(cle)s », « %(cle)d », « %% ») filled with `v`. */
export function format(template, v) {
  return template.replace(/%\((\w+)\)[sd]|%%/g, (m, k) => (m === "%%" ? "%" : String(v[k] ?? "")));
}

const list = (lines) => lines.map((x) => `- ${x}\n`).join("");

function educationList(l) {
  if (!l.length) return "celle du CV maître, chaque diplôme une seule fois.";
  return "les diplômes de la liste ci-dessous, qui fait foi (diplôme | établissement | année d'obtention) et remplace la formation du CV maître : chacun une seule fois ; ordre chronologique inversé ; un diplôme sans année est en cours, dis-le sans inventer de date ; titre traduit dans la langue de l'annonce seulement s'il n'a pas de nom officiel dans cette langue.\n" + list(l);
}

function certificationList(l) {
  if (!l.length) return "celles du CV maître, chacune une seule fois.";
  return "celles de la liste ci-dessous, qui fait foi (noms, organismes, dates) et remplace celle du CV maître : chacune une seule fois, même si le CV maître ou les preuves la citent sous un autre nom ou une autre date ; les cours d'une même série chez le même organisme tiennent sur une ligne ; ordre chronologique inversé ; nom traduit dans la langue de l'annonce seulement s'il n'a pas de nom officiel dans cette langue.\n" + list(l);
}

function languageList(l) {
  if (!l.length) return "celles du CV maître, chacune une seule fois.";
  return "celles de la liste ci-dessous, qui fait foi (langue | niveau | attestation éventuelle) et remplace celle du CV maître : chacune une seule fois ; nom de la langue et niveau traduits dans la langue de l'annonce. Le niveau est une auto-évaluation sur l'échelle européenne : jamais « certifié », « attesté », « diplôme » ni nom de test ou de certificat qui ne figure pas sur sa ligne ; une attestation donnée se cite telle quelle, entre parenthèses après le niveau.\n" + list(l);
}

/** What the prompts take from the profile (dossier._valeurs). */
export function values(data) {
  const p = data.profil || {};
  const id = read(p, "identite") || {};
  const angles = read(p, "evaluation.angles") || [];
  const diff = read(p, "dossier.differenciateur");
  const agreement = AGREEMENTS[id.civilite || ""];
  const pre = firstName(data);
  return {
    nom: [id.prenom, id.nom].filter(Boolean).join(" ") || "la personne", prenom: pre,
    accord: agreement ? format(D.accords[agreement], { prenom: pre }) : "",
    accord_titre: agreement ? ", accordé selon la règle d'accord ci-dessous" : "",
    ville: id.ville || "Localité",
    angles: angles.length ? `un des ${NUMBERS[angles.length] || angles.length} angles` : "un des angles de la méthode",
    differenciateur: diff ? `différenciateur ${diff}` : "différenciateur",
    pages_cv: D.pages_cv, mots_cv: D.mots_par_page * D.pages_cv,
    formations: educationList(read(p, "dossier.formations") || []),
    certifications: certificationList(read(p, "dossier.certifications") || []),
    langues: languageList(read(p, "dossier.langues") || []),
  };
}

const ANSWER_PROMPT = "\nRéponds par un objet JSON dont le champ « texte » porte le contenu Markdown demandé, sans préambule.";
const SCHEMA = { type: "object", properties: { texte: { type: "string", description: "le contenu Markdown demandé" } }, required: ["texte"], additionalProperties: false };

export function prompt(data) {
  return format(D.regles, values(data)) + ANSWER_PROMPT;
}

/** Method and « Ton parcours » base: identical for every package (cached by the provider). */
export function context(data) {
  const base = careerDocument(data.parcours || { elements: [] });
  if (!base) throw new PackageError("importe d'abord ton CV dans « Ton parcours » : c'est la seule source des faits du dossier");
  return `<document nom="${D.nom_methode}">\n${D.methode}\n</document>\n\n${base}`;
}

/** The data for one document: the date, the listing, its score, the documents already written (dossier._donnees). */
export function pieceData(f, pieceList, today = new Date().toISOString().slice(0, 10)) {
  const blocks = [`Date du jour : ${today}\n\n<annonce>\nEntreprise : ${f.entreprise}\nIntitulé exact : ${f.titre}\nLieu : ${f.lieu || "?"}\n`
    + `Lien de postulation : ${f.url_postuler || "(aucun connu)"}\nLien de l'annonce : ${f.url || "(aucun)"}\nLangue du texte : ${f.langue || "?"}\n\n${f.texte || ""}\n</annonce>`];
  if (f.evaluation) blocks.push(`<evaluation>\n${JSON.stringify(f.evaluation.resultat)}\n</evaluation>`);
  for (const [name, content] of Object.entries(pieceList)) blocks.push(`<${name}>\n${content}\n</${name}>`);
  return blocks.join("\n\n");
}

/** The extra bullets and lines the AI may have left around the Markdown. */
export function cleanDocument(t) {
  let x = String(t || "").trim();
  const block = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/.exec(x);
  if (block) x = block[1].trim();
  return x.replace(/—/g, "–") + "\n";      // no em dash (application package rule)
}

/** Writes the package for listing `emp` (modifies `data`): f.dossier = { cree_le, pieces: { analyse, cv, lettre }
 *  }. `execute(task)` calls the AI (engine.js); `progressValue(text)` reports the current step. */
export async function produce(data, fingerprintId, execute, progressValue = () => {}) {
  const f = (data.annonces || []).find((x) => x.empreinte === fingerprintId);
  if (!f) throw new PackageError("annonce introuvable");
  if (!f.texte) throw new PackageError("cette annonce n'a pas de texte : colle-le en l'ajoutant à la main");
  const ctx = context(data);
  const v = values(data);
  const cons = prompt(data);
  const pieceList = {};
  let n = 0;
  for (const [key, name] of DOCUMENTS) {
    progressValue(`${++n} sur ${DOCUMENTS.length} · ${name}`);
    const r = await execute({
      nom: "dossier", consigne: cons, contexte: ctx, schema: SCHEMA, effort: "high",
      message: `${pieceData(f, pieceList)}\n\n<tache>\n${format(D.pieces[key], v)}\n</tache>`,
    });
    const text = cleanDocument(r.objet.texte);
    if (text.trim().length < 40) throw new PackageError(`l'IA a rendu une pièce vide (${name}) : réessaie`);
    pieceList[`${key}.md`] = text;
  }
  f.dossier = {
    cree_le: new Date().toISOString(),
    pieces: Object.fromEntries(DOCUMENTS.map(([key]) => [key, pieceList[`${key}.md`]])),
  };
  rate(f, "dossier · analyse, CV et lettre écrits");
  return f.dossier;
}
