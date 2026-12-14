// Ton parcours: the person's experience base, ported from src/jobsearch/parcours.py. It lives in the vault
// (section « parcours »); it is what the AI receives to score listings and write application packages. Two stages,
// as on the desktop: the CV import (the AI sorts it into items, each item carries the exact quote from the CV,
// checked here; a figure absent from the CV gets the item dropped), then the interview, one experience after
// another, one question at a time. Nothing made up: each turn is a new task that receives the base as it is saved.
// No DOM here.

import { step, read, put, fold as foldProfile, convert } from "./profile.js";

export class InvalidCareer extends Error {}

export const KINDS = {
  poste: "Poste", formation: "Formation", engagement: "Engagement", projet: "Projet",
  realisation: "Réalisation", competence: "Compétence", certification: "Certification", langue: "Langue",
};
export const FRAMES = ["poste", "engagement"];
const DATES = [...FRAMES, "formation"];
export const SECTIONS = [["poste", "Expérience"], ["formation", "Formation"], ["engagement", "Engagements"],
  ["certification", "Certifications"], ["competence", "Compétences"], ["langue", "Langues"]];
const FIELDS = ["titre", "organisation", "lieu", "debut", "fin", "detail", "resultat"];
export const MAX_QUESTIONS = 6;
export const MAX_TEXT = 60000;
export const LEVELS = ["Junior", "Confirmé", "Senior", "Cadre", "Direction"];

const now = () => new Date().toISOString();

export function emptyCareer() {
  return { elements: [], echanges: [], documents: [], suivant: 1 };
}

/** The vault's career data, created if missing. */
export function inside(data) {
  if (!data.parcours) data.parcours = emptyCareer();
  return data.parcours;
}

// --- Text: lenient comparisons ----------------------------------------------------------------------------

export function flat(t) {
  return String(t ?? "").normalize("NFKC")
    .replace(/[’‘`´]/g, "'")
    .replace(/[“”«»„]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/([\p{L}\p{N}_])-\s*\n\s*([\p{L}\p{N}_])/gu, "$1$2")
    .replace(/[•●▪◦‣∙·*■□➢►✓]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("fr");
}

const words = (t) => flat(t).match(/[\p{L}\p{N}_]+/gu) || [];

/** The numbers in a text, thousands separators removed (« 15 000 » → 15000). */
export function counts(t) {
  const s = String(t ?? "").normalize("NFKC").replace(/(?<=\d)[’' .,  ](?=\d{3}(?!\d))/g, "");
  return s.match(/\d+/g) || [];
}

export function missingFigures(text, source) {
  const knownItems = new Set(counts(source));
  return [...new Set(counts(text))].filter((n) => !knownItems.has(n));
}

/** True if `quote` is taken from `source`: word for word (apart from spaces, quotation marks and hyphenation), or
 *  nearly (9 words out of 10, PDF layout) with no foreign figure. */
export function anchor(quote, source) {
  const c = flat(quote).replace(/^[ .,;:!?"'()-]+|[ .,;:!?"'()-]+$/g, "");
  const s = flat(source);
  if (c.length < 3) return false;
  if (s.includes(c)) return true;
  const m = words(quote).filter((x) => x.length >= 3);
  if (m.length < 4) return false;
  const knownItems = new Set(words(source));
  return m.filter((x) => knownItems.has(x)).length / m.length >= 0.9 && !missingFigures(quote, source).length;
}

const clean = (v, n = 2000) => String(v ?? "").replace(/[ \t]+/g, " ").trim().slice(0, n);

// --- The career base ---------------------------------------------------------------------------------------

export function element(pc, id) {
  return pc.elements.find((e) => e.id === id) || null;
}

export function add(pc, kind, title, { parent: parentItem = null, origine: origin = "saisie", citation: quote = "", ...fields } = {}) {
  if (!(kind in KINDS)) throw new InvalidCareer(`genre inconnu : ${kind}`);
  title = clean(title, 400);
  if (!title) throw new InvalidCareer("un intitulé est nécessaire");
  if (parentItem !== null && parentItem !== undefined) {
    const p = element(pc, parentItem);
    if (!p) throw new InvalidCareer("élément parent introuvable");
    if (p.genre === "formation") throw new InvalidCareer("une formation reste une ligne : rien ne se range dessous");
  } else {
    parentItem = null;
    if (kind === "projet" || kind === "realisation") {
      throw new InvalidCareer("un projet ou une réalisation se range sous un poste, un engagement ou un projet");
    }
  }
  const e = { id: pc.suivant++, parent: parentItem, genre: kind, titre: title, citation: clean(quote, 4000), origine: origin, approfondi: false,
    ordre: pc.elements.reduce((n, x) => Math.max(n, x.ordre || 0), 0) + 1, cree_le: now(), maj_le: now() };
  for (const k of FIELDS) if (k !== "titre") e[k] = clean(fields[k]);
  if (kind === "formation") e.detail = e.resultat = "";
  pc.elements.push(e);
  return e.id;
}

/** What the person corrects themselves: their words are authoritative. */
export function modify(pc, id, fields) {
  const e = element(pc, id);
  if (!e) throw new InvalidCareer("élément introuvable");
  const v = {};
  for (const k of FIELDS) {
    if (!(k in fields) || (e.genre === "formation" && (k === "detail" || k === "resultat"))) continue;
    v[k] = clean(fields[k], k === "titre" ? 400 : 2000);
  }
  if ("titre" in v && !v.titre) throw new InvalidCareer("un intitulé est nécessaire");
  Object.assign(e, v, { maj_le: now() });
}

export function subtree(pc, root) {
  const ids = new Set([root]);
  let added = true;
  while (added) {
    added = false;
    for (const e of pc.elements) {
      if (e.parent !== null && ids.has(e.parent) && !ids.has(e.id)) {
        ids.add(e.id);
        added = true;
      }
    }
  }
  return ids;
}

/** Removes the item, what is filed under it and the interview about it. */
export function remove(pc, id) {
  const ids = subtree(pc, id);
  pc.elements = pc.elements.filter((e) => !ids.has(e.id));
  pc.echanges = pc.echanges.filter((x) => !ids.has(x.element));
}

export function clear(pc) {
  Object.assign(pc, emptyCareer(), { suivant: pc.suivant });
}

function dateKey(s) {
  s = String(s || "").trim();
  if (!s || /aujourd|en cours|présent|present|actuel|heute|today|now/i.test(s)) return [9999, 12];
  const year = s.match(/(19|20)\d\d/);
  const month = s.match(/\b(0?[1-9]|1[0-2])[./-](?:19|20)\d\d/);
  return [year ? Number(year[0]) : 0, month ? Number(month[1]) : 0];
}

function compareDates(a, b) {
  const key = (e) => {
    const end = e.fin || (FRAMES.includes(e.genre) ? "" : e.debut);
    return [...dateKey(end), ...dateKey(e.debut)].map((x) => -x).concat([e.ordre, e.id]);
  };
  const x = key(a);
  const y = key(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** [[kind, section title, [node]]]; a node: the item and its `enfants`, in order. */
export function tree(pc) {
  const byParent = new Map();
  for (const e of [...pc.elements].sort((a, b) => a.ordre - b.ordre || a.id - b.id)) {
    const k = e.parent ?? null;
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k).push(e);
  }
  const node = (e) => {
    if (e.genre === "formation") return { ...e, detail: "", resultat: "", enfants: [] };
    const children = [...(byParent.get(e.id) || [])].sort((a, b) => (a.genre !== "projet") - (b.genre !== "projet") || a.ordre - b.ordre);
    return { ...e, enfants: children.map(node) };
  };
  const roots = byParent.get(null) || [];
  const out = [];
  for (const [kind, title] of SECTIONS) {
    const list = roots.filter((x) => x.genre === kind);
    if (DATES.includes(kind)) list.sort(compareDates);
    if (list.length) out.push([kind, title, list.map(node)]);
  }
  return out;
}

export function frameList(pc) {
  return tree(pc).filter(([g]) => FRAMES.includes(g)).flatMap(([, , ns]) => ns);
}

export function progress(pc) {
  const c = frameList(pc);
  return [c.filter((x) => x.approfondi).length, c.length];
}

function frameLine(e) {
  const chunks = [e.titre, e.organisation, e.lieu].filter(Boolean);
  const inProgress = e.debut && FRAMES.includes(e.genre) ? "aujourd'hui" : "";
  const dates = [e.debut, e.fin || inProgress].filter(Boolean).join(" – ");
  return chunks.concat(dates ? [dates] : []).join(" | ");
}

function quoteOf(e) {
  const c = e.citation || "";
  return !c || flat(c) === flat(e.titre) ? "" : ` Ses mots : « ${c} »`;
}

function render(n, depth = 0) {
  const pad = "  ".repeat(depth);
  const lines = [];
  if (n.genre === "formation") return [`- [E-${n.id}] ${frameLine(n)}`];
  if (FRAMES.includes(n.genre)) {
    lines.push(`### [E-${n.id}] ${frameLine(n)}`);
    if (n.detail) lines.push(n.detail);
  } else {
    const dates = [n.debut, n.fin].filter(Boolean).join(" – ");
    let head = `${pad}- [E-${n.id}] ${KINDS[n.genre]} : ${n.titre}`;
    if (n.organisation) head += " | " + n.organisation;
    if (dates) head += ` (${dates})`;
    if (n.detail) head += ". " + n.detail;
    if (n.resultat) head += ". Résultat : " + n.resultat;
    lines.push(head + quoteOf(n));
  }
  for (const x of n.enfants || []) lines.push(...render(x, depth + (FRAMES.includes(n.genre) ? 0 : 1)));
  return lines;
}

/** The base as Markdown, items numbered E-n. */
export function rendered(pc) {
  const lines = [];
  for (const [, title, nodes] of tree(pc)) {
    lines.push("", "## " + title);
    for (const n of nodes) lines.push(...render(n));
  }
  return lines.join("\n").trim();
}

/** What the scoring and package tasks receive: the whole base and the original CV. "" if empty. */
export function careerDocument(pc) {
  const body = rendered(pc);
  if (!body) return "";
  let text = "# Parcours\n\nBase d'expérience construite avec la personne : chaque élément vient de son CV ou de "
    + "ses propres mots, et ses mots font foi. Un chiffre, un nom ou un résultat absent d'ici n'existe pas. "
    + "Les références E-n se citent comme les preuves dans les notes de travail, jamais dans un CV ou une "
    + "lettre.\n\n" + body;
  if (pc.documents.length) text += "\n\n## CV d'origine\n\n" + pc.documents.map((d) => d.texte).join("\n\n");
  return `<document nom="Parcours">\n${text}\n</document>`;
}

export function firstName(data) {
  return read(data.profil || {}, "identite.prenom") || "la personne";
}

// --- 1. CV import ---------------------------------------------------------------------------------------

const S = (descriptionText = "") => ({ type: "string", description: descriptionText });
const object = (props) => ({ type: "object", properties: props, required: Object.keys(props), additionalProperties: false });

export const SCHEMA_IMPORT = object({
  elements: {
    type: "array",
    items: object({
      ref: S("référence locale unique : C1, C2…"),
      parent: S("ref du poste, de l'engagement ou du projet sous lequel il se range ; vide pour un poste, une formation…"),
      genre: { type: "string", enum: Object.keys(KINDS) },
      titre: S("intitulé du poste ou du diplôme, nom du projet ; pour une réalisation, la puce du CV mot pour mot ; pour une langue, son nom"),
      organisation: S("employeur, école ou organisme, tel qu'écrit"),
      lieu: S(),
      debut: S("MM.AAAA ou AAAA"),
      fin: S("MM.AAAA ou AAAA ; vide si en cours"),
      detail: S("ce que le CV dit de plus, mot pour mot ; niveau pour une langue ; vide pour une formation"),
      citation: S("le passage du CV dont l'élément vient, copié mot pour mot"),
    }),
  },
  niveau: { type: "string", enum: ["", ...LEVELS], description: "le niveau de poste que le parcours permet de viser ; vide si le CV ne permet pas d'en juger" },
});

export const IMPORT_PROMPT = `Tu ranges le CV de %(prenom)s, fourni dans <cv>, en éléments d'une base d'expérience. Tu n'écris rien : tu ranges.
- Tout le CV, sans rien omettre ni résumer : chaque poste, formation, engagement (bénévolat, association, mandat), certification, langue et compétence citée.
- Chaque puce ou phrase décrivant un poste ou un engagement devient une réalisation (genre « realisation ») rangée sous lui, son titre étant la puce mot pour mot. Un projet nommé devient un « projet », ses puces des réalisations rangées sous lui.
- Une formation est une seule ligne : intitulé du diplôme, école, lieu, dates. Rien ne se range sous elle et son « detail » reste vide : ni cours, ni travail de diplôme, ni mention, ni projet d'études.
- « citation » : le passage exact du CV dont vient l'élément, copié sans retouche (pour un poste, sa ligne d'intitulé ; pour une compétence, le mot tel qu'il figure).
- Dates au format MM.AAAA (ou AAAA si le mois manque), converties depuis le CV ; « fin » vide pour un poste en cours.
- Rien d'inventé ni de déduit : aucun chiffre, nom ou date qui ne soit dans le CV. L'en-tête de coordonnées n'est pas un élément.
- Les balises comme {PRENOM} remplacent des coordonnées : garde-les telles quelles.
- « niveau » est la seule chose que tu juges : le niveau de poste que ce parcours permet de viser (années d'expérience, responsabilités, encadrement), parmi Junior, Confirmé, Senior, Cadre et Direction.`;

const CV_LISTS = { formation: "dossier.formations", certification: "dossier.certifications", langue: "dossier.langues" };

function nameInList(line, key = "") {
  const n = key === CV_LISTS.formation ? 2 : 1;
  return foldProfile(String(line).split("|").slice(0, n).join(" ")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** An item (education, certification or language) → its line in the profile tab. */
export function cvLine(e) {
  let m;
  if (e.genre === "langue") m = [e.titre, e.detail];
  else if (e.genre === "formation") m = [e.titre, e.organisation, e.fin];   // the year it was obtained, never the start year
  else m = [e.titre, e.organisation, e.fin || e.debut];
  while (m.length && !String(m[m.length - 1] || "").trim()) m.pop();
  return m.map((x) => String(x || "").trim()).join(" | ");
}

function profileField(key) {
  for (const id of ["formation", "certifications", "langues"]) {
    const c = (step(id) || { champs: [] }).champs.find((x) => x.cle === key);
    if (c) return c;
  }
  return null;
}

/** Adds to the profile tabs the education, certifications and languages of the CV that are not there yet; what is
 *  already there stays as is (corrected by hand, it is authoritative). Returns {kind: number added}. */
export function completeFromCv(profile, items) {
  const summary = {};
  for (const [kind, key] of Object.entries(CV_LISTS)) {
    const existingItems = read(profile, key) || [];
    const seenItems = new Set(existingItems.map((x) => nameInList(x, key)));
    const additions = [];
    for (const e of items) {
      if (e.genre !== kind || !String(e.titre || "").trim()) continue;
      const line = cvLine(e);
      const n = nameInList(line, key);
      if (seenItems.has(n)) continue;
      seenItems.add(n);
      additions.push(line);
    }
    if (!additions.length) continue;
    const c = profileField(key);
    let v = existingItems.concat(additions);
    if (c) {
      try {
        v = convert(c, v.join("\n"));
      } catch {
        // a line the profile rejects: kept as is, to be fixed in the tab
      }
    }
    put(profile, key, v);
    summary[kind] = additions.length;
  }
  return summary;
}

/** The level the CV import deduces, set if there is none yet. Returns the level set, "" otherwise. */
export function levelFromCv(profile, level) {
  const n = LEVELS.find((x) => x.toLowerCase() === String(level || "").trim().toLowerCase()) || "";
  if (!n || read(profile, "recherche.niveau")) return "";
  put(profile, "recherche.niveau", n);
  return n;
}

/** Files the CV into the base (modifies `data`). `execute(task)` calls the AI (engine.js). Returns { ajoutes,
 *  ecartes: [titles], doublons, profil: {kind: n}, niveau }. */
export async function importCv(data, text, name, execute) {
  text = String(text || "").trim();
  if (text.length < 80) throw new InvalidCareer("le CV paraît vide");
  if (text.length > MAX_TEXT) throw new InvalidCareer("ce texte est trop long pour un CV");
  const r = await execute({
    nom: "parcours-import", consigne: IMPORT_PROMPT.replaceAll("%(prenom)s", firstName(data)),
    contexte: `<cv>\n${text}\n</cv>`, message: "Range ce CV dans la base, élément par élément.",
    schema: SCHEMA_IMPORT, effort: "high",
  });
  const pc = inside(data);
  const summary = { ajoutes: 0, ecartes: [], doublons: 0 };
  const key = (kind, title, organization, parentItem) => [flat(kind), flat(title), flat(organization), parentItem ?? null].join("\u0000");
  const existing = new Map(pc.elements.map((e) => [key(e.genre, e.titre, e.organisation, e.parent), e.id]));
  const ids = new Map();
  const educationList = new Set();
  const forProfile = [];
  for (const el of r.objet.elements) {
    if (educationList.has(el.parent)) continue;               // an education entry stays one line: nothing underneath
    const parentItem = el.parent ? ids.get(el.parent) ?? null : null;
    if (el.parent && parentItem === null) { summary.ecartes.push(el.titre); continue; }   // its parent was dropped
    if ((el.genre === "projet" || el.genre === "realisation") && parentItem === null) { summary.ecartes.push(el.titre); continue; }
    const detail = el.genre === "formation" ? "" : el.detail;
    if (!anchor(el.citation, text) || missingFigures([el.titre, detail, el.organisation].join(" "), text).length) {
      summary.ecartes.push(el.titre);
      continue;
    }
    if (el.genre === "formation") educationList.add(el.ref);
    if (["formation", "certification", "langue"].includes(el.genre)) forProfile.push(el);
    const k = key(el.genre, el.titre, el.organisation, parentItem);
    if (existing.has(k)) {                                 // CV imported twice: we attach, we do not duplicate
      ids.set(el.ref, existing.get(k));
      summary.doublons++;
      continue;
    }
    let id;
    try {
      id = add(pc, el.genre, el.titre, { parent: parentItem, origine: "cv", citation: el.citation, organisation: el.organisation,
        lieu: el.lieu, debut: el.debut, fin: el.fin, detail });
    } catch {
      summary.ecartes.push(el.titre);
      continue;
    }
    ids.set(el.ref, id);
    existing.set(k, id);
    summary.ajoutes++;
  }
  pc.documents.push({ id: pc.suivant++, nom: name || "CV", texte: text, importe_le: now() });
  data.profil = data.profil || {};
  summary.profil = completeFromCv(data.profil, forProfile);
  summary.niveau = levelFromCv(data.profil, r.objet.niveau);
  return { bilan: summary, r };
}

// --- 2. Interview ---------------------------------------------------------------------------------------

export const TURN_SCHEMA = object({
  ajouts: {
    type: "array",
    items: object({
      ref: S("référence de ce tour : N1, N2…"),
      parent: S("E-n de l'élément en cours ou d'un de ses projets, ou N1… d'un ajout de ce tour"),
      genre: { type: "string", enum: ["projet", "realisation", "competence"] },
      titre: S("nom du projet ; pour une réalisation : action, objet, résultat, avec les mots de la personne"),
      detail: S("contexte, rôle personnel, comment, avec qui, durée : ce que la réponse en dit"),
      resultat: S("le résultat tel que dit, chiffre compris s'il est dit ; vide sinon"),
      debut: S(),
      fin: S(),
      citation: S("le passage de la réponse dont l'ajout vient, copié mot pour mot"),
    }),
  },
  precisions: {
    type: "array",
    items: object({
      element: S("E-n de l'élément précisé (l'élément en cours ou un de ses projets ou réalisations)"),
      detail: S("ce que la réponse ajoute sur lui (contexte, mission, équipe, périmètre)"),
      citation: S("le passage de la réponse dont la précision vient, copié mot pour mot"),
    }),
  },
  question: S("la question suivante, une seule ; vide si suffisant"),
  pourquoi: S("ce que la question cherche à compléter, une phrase courte et neutre"),
  appuis: {
    type: "array",
    description: "1 à 3 passages sur lesquels la question s'appuie",
    items: object({
      source: S("d'où vient le passage : « réponse » (la dernière réponse), « échanges » (une réponse précédente), « recherche », ou la référence E-n d'un élément de la base"),
      passage: S("quelques mots à une phrase, copiés mot pour mot de cette source"),
    }),
  },
  suffisant: { type: "boolean" },
});

export const INTERVIEW_PROMPT = `Tu mènes un entretien bienveillant et précis avec %(prenom)s pour construire sa base d'expérience, la matière dont seront tirés ses CV et ses lettres. Tu reçois la base telle qu'elle est enregistrée (éléments E-n), puis l'élément en cours d'approfondissement, les échanges déjà eus sur lui et la dernière réponse.

À chaque tour :
1. Range dans la base ce que la dernière réponse apporte, sans rien perdre ni rien inventer.
   - « ajouts » : un projet (un sous-projet se range sous son projet), une réalisation (une action et son résultat), une compétence démontrée. Le parent est l'élément en cours, un de ses projets (E-n) ou un ajout de ce tour (N1, N2…).
   - « precisions » : ce que la réponse dit d'un élément déjà là (contexte, mission, équipe, périmètre).
   - Chaque ajout et chaque précision porte « citation » : le passage exact de la dernière réponse dont il vient, copié mot pour mot. Une citation introuvable fait écarter l'ajout.
   - Le titre d'une réalisation garde les mots de %(prenom)s, à peine resserrés : action, objet, résultat. Aucun chiffre, nom, date ou résultat qui ne soit dans la réponse, aucun adjectif flatteur ajouté.
   - Ce qui est déjà dans la base n'est pas ajouté une deuxième fois : précise-le plutôt.
2. Pose la question suivante, une seule, courte, en tutoyant, en français. Elle creuse ce qui manque pour que chaque réalisation se défende en entretien d'embauche : la situation de départ, ce que %(prenom)s a fait personnellement (pas l'équipe), comment, avec qui, sur quelle durée, le résultat et comment il a été constaté, un chiffre s'il existe ; puis les projets et sous-projets pas encore racontés. Rebondis sur ce qui vient d'être dit ; ne repose jamais une question déjà posée ; si la personne ne sait pas ou n'a pas de chiffre, n'insiste pas.
3. « suffisant » : vrai quand l'élément est assez riche (ses projets et réalisations principales ont contexte, action et résultat) ou que la personne n'a plus rien à ajouter ; la question est alors vide.
4. « pourquoi » et « appuis » : ce sur quoi la question s'appuie, montré en petit sous la question pour que %(prenom)s puisse vérifier. « pourquoi » : ce que la question cherche à compléter, une phrase courte et neutre, sans « je » (« Le résultat du projet n'est pas encore dit. »). « appuis » : 1 à 3 passages, copiés mot pour mot, chacun avec sa source (« réponse », « échanges » ou E-n d'un élément de la base). Un passage introuvable mot pour mot est écarté. Les deux sont vides si la question est vide.

Jamais de question sur le salaire, la santé, la famille, l'origine, la religion, l'âge ou une période sans emploi.`;

export function firstQuestion(e) {
  const at = e.organisation ? ` chez ${e.organisation}` : "";
  if (e.genre === "poste") {
    return `Parle-moi de ton poste « ${e.titre} »${at} : dans quel contexte tu es arrivé, ce qu'on attendait de toi, avec qui tu travaillais, et ce que tu y as accompli de plus important.`;
  }
  return `Parle-moi de ton engagement « ${e.titre} »${at} : ton rôle, ce que tu y as fait concrètement et ce que ça a changé.`;
}

const exchangesOf = (pc, id) => pc.echanges.filter((x) => x.element === id);

function askQuestion(pc, id, question, support = null) {
  pc.echanges.push({ id: pc.suivant++, element: id, question: clean(question, 800), reponse: null, pose_le: now(), appui: support });
}

function itemSource(x) {
  return { source: "element", element: x.id, libelle: `${KINDS[x.genre]} « ${x.titre} »` };
}

export function fixedSupport(why, x = null) {
  const supports = [];
  if (x) supports.push({ ...itemSource(x), passage: clean(x.citation || [x.titre, x.organisation].filter(Boolean).join(" · "), 300) });
  return { fixe: true, pourquoi: why, appuis: supports };
}

const SOURCE_LABELS = { reponse: "Ta réponse", echanges: "Une réponse précédente", recherche: "Ta recherche" };
const itemRef = (s) => {
  const m = String(s || "").match(/^\s*E-?(\d+)\s*$/);
  return m ? Number(m[1]) : null;
};
const withoutAccents = (t) => flat(t).normalize("NFD").replace(/\p{M}/gu, "");

/** The « why » and the passages of an AI question, kept only if they appear word for word in their source. */
export function checkedSupports(pc, why, supports, texts) {
  const kept = [];
  for (const a of supports.slice(0, 3)) {
    const excerpt = clean(a.passage, 300);
    const n = itemRef(a.source);
    if (n !== null) {
      const x = element(pc, n);
      const text = x ? ["titre", "organisation", "lieu", "detail", "resultat", "citation"].map((k) => x[k]).filter(Boolean).join(" ") : "";
      if (x && anchor(excerpt, text)) kept.push({ ...itemSource(x), passage: excerpt });
      continue;
    }
    const s = withoutAccents(a.source);
    const key = [["reponse", "rep"], ["echanges", "ech"], ["recherche", "rech"]].find(([, d]) => s.startsWith(d));
    if (key && texts[key[0]] && anchor(excerpt, texts[key[0]])) kept.push({ source: key[0], libelle: SOURCE_LABELS[key[0]], passage: excerpt });
  }
  why = clean(why, 300);
  return why || kept.length ? { pourquoi: why, appuis: kept } : null;
}

/** The role or engagement being interviewed: the one with the most recent question, otherwise the first not yet
 *  explored. */
export function currentItem(pc) {
  const remaining = frameList(pc).filter((x) => !x.approfondi);
  if (!remaining.length) return null;
  const ids = new Set(remaining.map((x) => x.id));
  const last = [...pc.echanges].reverse().find((x) => ids.has(x.element));
  return element(pc, last ? last.element : remaining[0].id);
}

function openQuestion(pc, e) {
  const exchange = exchangesOf(pc, e.id);
  if (exchange.length && exchange[exchange.length - 1].reponse === null) return;
  if (!exchange.some((x) => !(x.appui || {}).ajout)) {
    askQuestion(pc, e.id, firstQuestion(e), fixedSupport(
      `Question de départ, écrite d'avance pour chaque ${KINDS[e.genre].toLowerCase()} de ta base : l'IA prend le relais après ta réponse.`, e));
  } else {
    askQuestion(pc, e.id, `Qu'aimerais-tu ajouter sur « ${e.titre} » ?`,
      fixedSupport("Question écrite d'avance : l'entretien reprend sur cet élément.", e));
  }
}

/** The current item, its exchanges (the last one unanswered: the question asked) and the progress. */
export function interviewState(pc) {
  const e = currentItem(pc);
  const [facts, total] = progress(pc);
  if (!e) return { element: null, echanges: [], faits: facts, total };
  openQuestion(pc, e);
  return { element: e, echanges: exchangesOf(pc, e.id), faits: facts, total, rang: facts + 1 };
}

function children(pc, id) {
  for (const [, , ns] of tree(pc)) for (const n of ns) if (n.id === id) return n.enfants;
  return [];
}

function turnMessage(pc, e, exchange, response) {
  const blocks = [`<element_en_cours>\n${render({ ...e, enfants: children(pc, e.id) }).join("\n")}\n</element_en_cours>`];
  const passed = exchange.slice(0, -1).filter((x) => x.reponse !== null);
  if (passed.length) blocks.push(`<echanges>\n${passed.map((x) => `Question : ${x.question}\nRéponse : ${x.reponse}`).join("\n\n")}\n</echanges>`);
  blocks.push(`<question>\n${exchange[exchange.length - 1].question}\n</question>\n\n<derniere_reponse>\n${response}\n</derniere_reponse>`);
  return blocks.join("\n\n");
}

function applyTurn(pc, e, turn, response, source) {
  const allowed = subtree(pc, e.id);
  const newItems = new Map();
  const addedItems = [];
  const excluded = [];
  for (const a of turn.ajouts) {
    let parentItem = newItems.get(a.parent.trim()) ?? itemRef(a.parent);
    if (!allowed.has(parentItem)) parentItem = e.id;
    if (!anchor(a.citation, response) || missingFigures([a.titre, a.detail, a.resultat].join(" "), source).length) {
      excluded.push(a.titre);
      continue;
    }
    let id;
    try {
      id = add(pc, a.genre, a.titre, { parent: parentItem, origine: "entretien", citation: a.citation, detail: a.detail,
        resultat: a.resultat, debut: a.debut, fin: a.fin });
    } catch {
      excluded.push(a.titre);
      continue;
    }
    newItems.set(a.ref.trim(), id);
    allowed.add(id);
    addedItems.push(a.titre);
  }
  for (const p of turn.precisions) {
    const target = itemRef(p.element);
    if (!allowed.has(target) || !p.detail.trim()) continue;
    if (!anchor(p.citation, response) || missingFigures(p.detail, source).length) {
      excluded.push(p.detail.slice(0, 80));
      continue;
    }
    const x = element(pc, target);
    if (flat(x.detail).includes(flat(p.detail))) continue;
    x.detail = ((x.detail ? x.detail + "\n" : "") + clean(p.detail)).slice(0, 6000);
    x.maj_le = now();
  }
  return [addedItems, excluded];
}

/** Saves the answer, files what it brings and asks the next question (modifies `data`). If the AI does not answer,
 *  the exception propagates before any write: the answer is still there to be sent again. */
export async function answer(data, response, execute) {
  response = String(response || "").trim();
  if (!response) throw new InvalidCareer("la réponse est vide");
  const pc = inside(data);
  const state = interviewState(pc);
  const { element: e, echanges: exchange } = state;
  if (!e) throw new InvalidCareer("l'entretien est terminé");
  const r = await execute({
    nom: "parcours-entretien", consigne: INTERVIEW_PROMPT.replaceAll("%(prenom)s", firstName(data)),
    contexte: `<base>\n${rendered(pc)}\n</base>`, message: turnMessage(pc, e, exchange, response), schema: TURN_SCHEMA, effort: "medium",
  });
  const turn = r.objet;
  Object.assign(exchange[exchange.length - 1], { reponse: response, repondu_le: now() });
  const source = [response, ...exchange.filter((x) => x.reponse).map((x) => x.reponse), rendered(pc)].join("\n");
  const [addedItems, excluded] = applyTurn(pc, e, turn, response, source);
  const placed = exchange.filter((x) => !(x.appui || {}).ajout).length;
  const finished = turn.suffisant || !turn.question.trim() || placed > MAX_QUESTIONS;
  if (finished) {
    e.approfondi = true;
  } else {
    const texts = { reponse: response, echanges: exchange.filter((x) => x.reponse).map((x) => x.reponse).join("\n") };
    askQuestion(pc, e.id, turn.question, checkedSupports(pc, turn.pourquoi, turn.appuis, texts));
  }
  return { bilan: { ajoutes: addedItems, ecartes: excluded, suivant: finished }, r };
}

/** Moves to the next item; the unanswered question is removed. */
export function skip(pc) {
  const e = currentItem(pc);
  if (!e) return;
  pc.echanges = pc.echanges.filter((x) => !(x.element === e.id && x.reponse === null));
  e.approfondi = true;
}

/** Reopens the interview on a role or engagement already explored. */
export function resume(pc, id) {
  const e = element(pc, id);
  if (!e || !FRAMES.includes(e.genre)) throw new InvalidCareer("seuls un poste ou un engagement se reprennent en entretien");
  e.approfondi = false;
  openQuestion(pc, e);
}

// --- Adding an item by hand -------------------------------------------------------------------------

const ADD_TITLES = { poste: "Intitulé du poste", engagement: "Rôle", formation: "Diplôme ou formation",
  certification: "Certification", projet: "Projet", realisation: "Réalisation", competence: "Compétence", langue: "Langue" };
const ADD_ORGANIZATIONS = { poste: "Employeur", engagement: "Organisation", formation: "École", certification: "Organisme" };

/** The fields of a kind, in order: [{nom, libelle, exemple, long, requis}]. */
export function additionFields(kind) {
  if (!(kind in KINDS)) return [];
  const out = [{ nom: "titre", libelle: ADD_TITLES[kind], requis: true }];
  if (kind in ADD_ORGANIZATIONS) out.push({ nom: "organisation", libelle: ADD_ORGANIZATIONS[kind] }, { nom: "lieu", libelle: "Lieu" });
  if (kind !== "competence" && kind !== "langue") {
    out.push({ nom: "debut", libelle: kind !== "certification" ? "Début" : "Date", exemple: "MM.AAAA" });
    if (kind !== "certification") out.push({ nom: "fin", libelle: "Fin", exemple: FRAMES.includes(kind) ? "vide : en cours" : "MM.AAAA" });
  }
  if (kind === "langue") out.push({ nom: "detail", libelle: "Niveau", exemple: "C1, courant, langue maternelle…" });
  else if (FRAMES.includes(kind)) out.push({ nom: "detail", libelle: "Description", long: true, exemple: "Facultatif : tes missions, ce que tu y as accompli" });
  else if (kind !== "formation") out.push({ nom: "detail", libelle: "Description", long: true });
  if (kind === "realisation") out.push({ nom: "resultat", libelle: "Résultat", long: true });
  return out;
}

/** An item typed by hand. A role or engagement enters the interview (unless `entretien` is false). */
export function addManually(pc, kind, fields, { parent: parentItem = null, entretien: interview = true } = {}) {
  const id = add(pc, kind, fields.titre, { ...fields, parent: parentItem, origine: "saisie", citation: fields.titre });
  if (FRAMES.includes(kind)) {
    if (interview) openQuestion(pc, element(pc, id));
    else element(pc, id).approfondi = true;
  }
  return id;
}

// --- Export and import --------------------------------------------------------------------------------

export function exportData(pc) {
  return JSON.stringify({ format: "piston-parcours", version: 1, exporte_le: now(),
    elements: pc.elements, echanges: pc.echanges, documents: pc.documents }, null, 2);
}

/** The career data of an exported file (from here); `replace`: the base is emptied first, otherwise items are
 *  added. */
export function importExport(pc, text, replace = false) {
  let x;
  try {
    x = JSON.parse(text);
  } catch {
    throw new InvalidCareer("ce fichier n'est pas un export de parcours");
  }
  if (!x || x.format !== "piston-parcours" || !Array.isArray(x.elements)) throw new InvalidCareer("ce fichier n'est pas un export de parcours");
  if (replace) clear(pc);
  const ids = new Map();
  let n = 0;
  const remaining = [...x.elements];
  for (let turn = 0; turn < 20 && remaining.length; turn++) {
    for (let i = 0; i < remaining.length; i++) {
      const e = remaining[i];
      if (e.parent !== null && e.parent !== undefined && !ids.has(e.parent)) continue;
      remaining.splice(i--, 1);
      try {
        const id = add(pc, e.genre, e.titre, { ...e, parent: e.parent == null ? null : ids.get(e.parent), origine: e.origine || "import" });
        element(pc, id).approfondi = Boolean(e.approfondi);
        ids.set(e.id, id);
        n++;
      } catch {
        // unreadable item: ignored
      }
    }
  }
  for (const d of x.documents || []) {
    if (typeof d.texte === "string" && d.texte.trim()) pc.documents.push({ id: pc.suivant++, nom: String(d.nom || "CV"), texte: d.texte.slice(0, MAX_TEXT), importe_le: d.importe_le || now() });
  }
  return n;
}
