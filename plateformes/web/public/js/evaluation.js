// The fit score of a listing, by the person's AI: ported from evaluation.py and adequation.py. An overall score
// out of 100, how well the profile fits the requirements, the state of each criterion, the analysis by category,
// the warning signs quoted word for word. The verdict (yes, maybe, no) is computed here, not by the AI. The
// profile sent is the « Ton parcours » base; the prompt is the same as on the desktop. No DOM.

import DEF from "./definitions.js";
import { read } from "./profile.js";
import { careerDocument, firstName } from "./career.js";
import { jobTitles, rate, roles } from "./listings.js";

export const VERSION = "5";          // the one of evaluation.py: a score from another version is redone
export const AI_PASS = 2;
const YES_THRESHOLD = 50;
const MAYBE_THRESHOLD = 40;
const DIGIT_HIGH = 60;
const DIGIT_LOW = 40;
const MAX_REASONS = 3;
const MAX_POINTS = 4;
export const VERDICTS = { oui: ["A", "Oui"], "peut-etre": ["B", "Peut-être"], non: ["C", "Non"] };

export class EvaluationError extends Error {}

// --- Categories (adequation.py) ---------------------------------------------------------------------------

export const CATEGORY_LIST = [
  ["competences", "Compétences", "savoir-faire, méthodes, outils et technologies exigés, et qualités attendues quand l'annonce les nomme"],
  ["experience", "Expérience", "années et niveau d'expérience, secteur, type de structure, périmètre et responsabilités (équipe, budget) déjà tenus"],
  ["formation", "Formation", "diplômes, titres et certifications exigés ou souhaités"],
  ["langues", "Langues", "langues exigées et leur niveau"],
];
const KEYS = CATEGORY_LIST.map((c) => c[0]);
export const CATEGORY_LABELS = Object.fromEntries(CATEGORY_LIST.map(([c, l]) => [c, l]));

const CATEGORY_RULES = "- categories : analyse l'adéquation catégorie par catégorie, une entrée pour chacune : "
  + CATEGORY_LIST.map(([c, , what]) => `${c} (${what})`).join(" ; ")
  + ". Pour chacune, note de 0 à 100 la part de ce que l'annonce demande que le profil couvre réellement, "
  + "comme un recruteur la mesurerait : une exigence impérative non couverte pèse plus qu'un souhait. "
  + "Dis en une phrase ce qui est demandé et où en est le profil, puis les atouts (avec leur preuve dans le "
  + "profil) et les écarts. Si l'annonce ne demande rien dans une catégorie, demande = faux, note 0, listes "
  + "vides : ne suppose pas d'exigence qu'elle ne formule pas. Chaque exigence de la liste « exigences » "
  + "porte la catégorie dont elle relève.";

/** One entry per known category, in order, scores clamped, at most 4 strengths and gaps (adequation.normaliser). */
export function normalizeCategories(categoryItems) {
  const viewList = new Map();
  const cleanItems = (pts) => (pts || []).map((p) => String(p || "").trim()).filter(Boolean).slice(0, MAX_POINTS);
  for (const c of categoryItems || []) {
    if (!KEYS.includes(c.categorie) || viewList.has(c.categorie)) continue;
    viewList.set(c.categorie, {
      ...c, note: c.demande ? Math.max(0, Math.min(100, Math.round(c.note || 0))) : 0,
      atouts: c.demande ? cleanItems(c.atouts) : [], ecarts: c.demande ? cleanItems(c.ecarts) : [], synthese: String(c.synthese || "").trim(),
    });
  }
  return KEYS.filter((k) => viewList.has(k)).map((k) => viewList.get(k));
}

export const scoreLevel = (n) => (n >= 80 ? "haute" : n >= 60 ? "moyenne" : "basse");

// --- Profile criteria, as sentences (profil.lignes_criteres) -------------------------------------------

const SHORT_CONTRACTS = {
  cdi: "CDI", "cdd-2ans": "CDD de 2 ans ou plus", "cdd-long": "CDD de 12 à 24 mois", "cdd-moyen": "CDD de 6 à 12 mois",
  "cdd-court": "CDD de moins de 6 mois", "cdd-cdi": "CDD pouvant déboucher sur un CDI", remplacement: "remplacement",
  mission: "mission ou intérim", freelance: "freelance ou mandat",
};
const choice = (key) => Object.fromEntries((DEF.criteres.find((c) => c.cle === key) || { choix: [] }).choix || []);

export function criteriaLines(d) {
  d = d && typeof d === "object" && !Array.isArray(d) ? d : {};
  const out = [];
  const commute = choice("trajet");
  if (d.trajet in commute) out.push(`trajet : ${commute[d.trajet]} au plus${d.trajet_depuis ? ` depuis ${d.trajet_depuis}` : ""}`);
  const remoteLabels = choice("teletravail");
  if (d.teletravail in remoteLabels) out.push(d.teletravail === "5" ? "télétravail : entièrement à distance" : `télétravail : ${remoteLabels[d.teletravail]} au moins`);
  const mini = d.taux_min;
  const maximum = d.taux_max ?? 100;
  if (mini && !(mini === 100 && maximum === 100)) out.push(`taux d'activité : ${mini === maximum ? `${mini} %` : `${mini} à ${maximum} %`}`);
  const contracts = Object.keys(SHORT_CONTRACTS).filter((c) => (d.contrats || []).includes(c));
  if (contracts.length && contracts.length < Object.keys(SHORT_CONTRACTS).length) {
    out.push(contracts.length === 1 && contracts[0] === "cdi" ? "contrat : durée indéterminée seulement" : `contrat : ${contracts.map((c) => SHORT_CONTRACTS[c]).join(", ")}`);
  }
  if ((d.langues || []).length) out.push(`langues de travail : ${d.langues.join(", ")}`);
  if (d.encadrement === "non") out.push("encadrement : pas d'équipe à encadrer");
  if (d.encadrement === "oui") out.push("encadrement : une équipe à encadrer");
  if ((d.organisations || []).length && d.organisations.length < Object.keys(choice("organisations")).length) out.push(`organisation : ${d.organisations.join(" ou ")}`);
  if ((d.secteurs_exclus || []).length) out.push(`secteurs exclus : ${d.secteurs_exclus.join(", ")}`);
  if (d.heures_max) out.push(`temps de travail : ${d.heures_max} heures par semaine au plus`);
  if (d.vacances_min) out.push(`vacances : ${d.vacances_min} semaines au moins`);
  if (d.deplacements === "non") out.push("déplacements : aucun");
  if (d.deplacements === "occasionnels") out.push("déplacements : occasionnels seulement");
  if (d.a_eviter) out.push(`à éviter : ${d.a_eviter}`);
  for (const x of d.autres || []) out.push(x);
  return out;
}

const FRENCH_SPEAKING_CANTONS = ["GE", "VD", "VS", "FR", "NE", "JU"];
export function region(p) {
  const codeList = (read(p, "recherche.cantons") || []).filter((c) => DEF.cantons.some(([k]) => k === c));
  if (!codeList.length) return read(p, "identite.pays") || "";
  if (codeList.every((c) => FRENCH_SPEAKING_CANTONS.includes(c))) return "Suisse romande";
  if (codeList.every((c) => c === "TI")) return "Suisse italienne";
  if (!codeList.some((c) => FRENCH_SPEAKING_CANTONS.includes(c) || c === "TI")) return "Suisse alémanique";
  return "Suisse";
}

const NUMBERS = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];
const listOr = (xs) => (xs.length <= 2 ? xs.join(" ou ") : `${xs.slice(0, -1).join(", ")}, ou ${xs[xs.length - 1]}`);

// --- Schema and prompt ------------------------------------------------------------------------------------

const S = (descriptionText = "") => ({ type: "string", description: descriptionText });
const N = (descriptionText) => ({ type: "integer", minimum: 0, maximum: 100, description: descriptionText });
const L = (items, descriptionText = "") => ({ type: "array", items, description: descriptionText });
const object = (props) => ({ type: "object", properties: props, required: Object.keys(props), additionalProperties: false });

export function schema(p) {
  const criteria = criteriaLines(read(p, "evaluation.criteres")).map((l) => l.split(":")[0].trim());
  const angles = read(p, "evaluation.angles") || [];
  return object({
    perimetre: { type: "string", enum: ["dans", "limite", "hors"], description: "le métier de l'annonce est-il un des postes visés ? hors = une autre profession, sans rapport ; limite = poste voisin ; dans = oui" },
    perimetre_motif: S("une phrase en français : quel métier l'annonce décrit, et pourquoi il est dans, à la limite ou hors des postes visés"),
    note_globale: N("0 à 100 : profil × annonce × critères"),
    adequation_profil: N("0 à 100 : part des exigences majeures réellement couvertes par le profil"),
    pour: L(S(), "au plus 3 raisons concrètes de postuler, en français"),
    contre: L(S(), "au plus 3 raisons concrètes de ne pas postuler, en français ; vide si aucune"),
    arbitrage: S("une phrase en français : ce qui doit faire trancher, surtout quand la note globale et l'adéquation du profil divergent"),
    angle: S(angles.length ? listOr(angles) : "l'angle de candidature le plus fort pour cette annonce"),
    resume: S("deux phrases en français : pourquoi cette note"),
    criteres: L(object({
      critere: S(criteria.length ? criteria.join(", ") : "un des critères non négociables du profil"),
      etat: { type: "string", enum: ["ok", "ko", "incertain"] },
      note: S("une phrase en français, fondée sur l'annonce"),
    })),
    exigences: L(object({
      exigence: S("exigence majeure, formulée dans la langue de l'annonce"),
      couverture: { type: "string", enum: ["oui", "partiel", "non"] },
      categorie: { type: "string", enum: KEYS, description: "la catégorie dont relève l'exigence" },
      appui: S("preuve du profil (E-n, poste, certification) ou écart, en français ; vide si rien"),
    })),
    categories: L(object({
      categorie: { type: "string", enum: KEYS },
      demande: { type: "boolean", description: "faux si l'annonce n'exige ni ne souhaite rien dans cette catégorie" },
      note: N("part de ce que l'annonce demande dans cette catégorie que le profil couvre ; 0 si demande est faux"),
      synthese: S("une phrase en français : ce qui est demandé et où en est le profil"),
      atouts: L(S(), "au plus 4 points du profil qui répondent à la demande, en français, avec la preuve"),
      ecarts: L(S(), "au plus 4 points demandés que le profil ne couvre pas ou seulement en partie, en français ; vide si aucun"),
    })),
    alertes: L(object({
      gravite: { type: "string", enum: ["forte", "moyenne"] },
      signal: S("ce que le passage laisse craindre, en français"),
      extrait: S("citation exacte de l'annonce, 25 mots au plus, dans sa langue"),
    })),
  });
}

const PROMPT = `Tu évalues des offres d'emploi pour %(prenom)s, qui cherche %(poste)s. %(postes)s Tu reçois son profil (critères, base d'expérience) puis une annonce. Tu ne décides rien : tu aides %(prenom)s à trancher vite.

Règles :
- perimetre : d'abord, le métier que l'annonce décrit est-il un des postes visés ? « hors » seulement si c'est une autre profession, sans rapport avec ces postes ni avec le parcours (soins, cuisine, bâtiment, production industrielle, vente… quand aucun poste visé n'en relève), même si l'intitulé emprunte un mot comme « chef », « responsable » ou « manager ». « limite » pour un poste voisin ou une variante plausible. « dans » sinon. Le doute profite à l'annonce : jamais « hors » sur un doute. Dis en une phrase (perimetre_motif) quel métier c'est.
- Rien d'inventé. Une compétence ou un fait n'est couvert que s'il figure dans le profil ; cite la preuve (E-n, poste, certification). Sinon c'est un écart, dis-le.
- Les exigences et les extraits restent dans la langue de l'annonce, mot pour mot : ils serviront de mots-clés au CV et à la lettre. Tes explications sont en français.
- note_globale (0-100) combine trois choses : l'adéquation du profil, le respect des critères non négociables de %(prenom)s, et l'intérêt du poste au regard de ses critères%(interet)s. Un critère non négociable clairement violé plafonne la note à 40. 80 et plus : à ne pas rater. 50-79 : à regarder. Moins de 40 : probablement non.
- adequation_profil (0-100) : seulement la couverture des exigences majeures de l'annonce (3 à 6 exigences) par le profil, comme un recruteur la mesurerait.
%(categories)s
- criteres : évalue %(criteres)s. « incertain » quand l'annonce ne permet pas de conclure.
- alertes : seulement des signaux présents dans le texte, cités mot pour mot, qui font penser à une entreprise malsaine ou à des conditions très contraignantes : disponibilité permanente, heures supplémentaires attendues, astreintes, déplacements très fréquents, « résistance au stress » en exigence, poste fourre-tout (trois métiers en un), objectifs irréalistes, turnover ou poste republié, période d'essai ou clause anormale, rémunération floue ou à la commission, culture « famille » ou « hustle ». Aucune alerte si rien de tel n'apparaît : une liste vide est une bonne réponse. N'invente jamais un signal.
- L'avis se tire de la moyenne de note_globale et d'adequation_profil : %(oui)s et plus, oui ; un peu en dessous, ou quand les deux chiffres divergent, peut-être ; nettement en dessous, non. Ne force pas les chiffres pour obtenir un avis : mesure, l'avis suit.
- pour, contre (3 au plus chacun) : les raisons concrètes de postuler et de ne pas postuler (critères, intérêt du poste, exigences couvertes ou non, conditions). arbitrage : une phrase qui dit ce qui doit faire trancher %(prenom)s. Quand le profil couvre bien les exigences mais que la note globale est basse (un critère violé, un poste peu intéressant), ou l'inverse, dis précisément d'où vient l'écart. C'est une aide, %(prenom)s tranche.`;

export function prompt(data) {
  const p = data.profil || {};
  const level = String(read(p, "recherche.niveau") || "").toLowerCase();
  const reg = region(p);
  const criteria = criteriaLines(read(p, "evaluation.criteres"));
  const interest = [(read(p, "evaluation.activites") || []).join(", "), read(p, "evaluation.interet") || ""].filter(Boolean).join(" ; ");
  const ps = jobTitles(roles(p));
  const values = {
    prenom: firstName(data),
    poste: `un poste${level ? ` ${level}` : ""}${reg ? ` en ${reg}` : ""}`,
    postes: ps.length ? `Postes visés : ${ps.join(", ")}.` : "Postes visés : ceux que le profil décrit.",
    interet: interest ? ` (${interest})` : "",
    criteres: criteria.length ? `chacun des ${NUMBERS[criteria.length] || criteria.length} critères (${criteria.join(", ")})` : "chacun des critères non négociables du profil",
    categories: CATEGORY_RULES,
    oui: String(YES_THRESHOLD),
  };
  return PROMPT.replace(/%\((\w+)\)s/g, (_, k) => values[k]);
}

/** The profile sent to the AI: the « Ton parcours » base, then the person's latest decisions. */
export function context(data) {
  const base = careerDocument(data.parcours || { elements: [] });
  if (!base) throw new EvaluationError("importe d'abord ton CV dans « Ton parcours » : c'est le profil que l'IA compare aux annonces");
  const decisions = (data.annonces || []).filter((f) => f.decision_le && ["retenue", "C", "B"].includes(f.statut))
    .sort((a, b) => String(b.decision_le).localeCompare(String(a.decision_le))).slice(0, 30)
    .map((f) => `- ${f.entreprise} — ${f.titre} : ${{ retenue: "Oui", C: "Non", B: "Peut-être" }[f.statut]}${(f.raison_decision || []).length ? ` (${f.raison_decision.join(", ")})` : ""}${f.raison_note ? ` — « ${f.raison_note} »` : ""}`);
  return base + (decisions.length ? `\n\n<decisions_recentes>\n${decisions.join("\n")}\n</decisions_recentes>` : "");
}

export function listingMessage(f) {
  return `<annonce>\nEntreprise : ${f.entreprise}\nIntitulé : ${f.titre}\nLieu : ${f.lieu || "?"}\n`
    + `Taux : ${f.taux_max ? `${f.taux_min}–${f.taux_max} %` : "?"}\n`
    + `Contrat : ${{ true: "durée indéterminée", false: "durée déterminée" }[f.permanent] || "?"}\n`
    + `Origine du texte : ${f.texte_origine === "plateforme" ? "texte original de l'annonce" : "résumé, pas le texte original : rester prudent"}\n\n`
    + `${f.texte || "(texte absent)"}\n</annonce>`;
}

/** The fingerprint of what went into the score: version, model, profile and listing. A stale score is redone. */
export async function entryFingerprint(f, profileText, model) {
  const bytes = new TextEncoder().encode([VERSION, model || "", profileText, f.titre || "", f.texte || ""].join("\u0000"));
  const hashed = new Uint8Array(await crypto.subtle.digest("SHA-1", bytes));
  return [...hashed].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

// --- Verdict -----------------------------------------------------------------------------------------------

export function verdict(overallScore, profileFit, criteria = []) {
  const g = Number(overallScore) || 0;
  const p = Number(profileFit) || 0;
  const average = Math.round((g + p) / 2);
  const violates = (criteria || []).some((c) => c && c.etat === "ko");
  let key;
  if (average >= YES_THRESHOLD && Math.min(g, p) >= DIGIT_LOW && !violates) key = "oui";
  else if (average >= MAYBE_THRESHOLD || Math.max(g, p) >= DIGIT_HIGH) key = "peut-etre";
  else key = "non";
  const [cssClass, caption] = VERDICTS[key];
  return { cle: key, classe: cssClass, libelle: caption, moyenne: average, divergence: Math.abs(g - p) >= 20 || (violates && average >= YES_THRESHOLD) };
}

// --- Evaluate -----------------------------------------------------------------------------------------------

/** Scores listing `emp` (modifies `data`): the evaluation is stored on the listing (`f.evaluation`). A « nouvelle »
 *  listing outside the scope, or whose verdict is no, moves to C (pass 2, limit): it stays in Offres. Returns { ev,
 *  ecartee }. */
export async function evaluate(data, fingerprintId, execute, model = "") {
  const f = (data.annonces || []).find((x) => x.empreinte === fingerprintId);
  if (!f) throw new EvaluationError("annonce introuvable");
  if (!f.texte) throw new EvaluationError("cette annonce n'a pas de texte à évaluer");
  const ctx = context(data);
  const r = await execute({
    nom: "evaluation", consigne: prompt(data), contexte: ctx, message: listingMessage(f),
    schema: schema(data.profil || {}), effort: "high",
  });
  const ev = r.objet;
  const cleanItems = (pts) => (pts || []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, MAX_REASONS);
  ev.pour = cleanItems(ev.pour);
  ev.contre = cleanItems(ev.contre);
  ev.arbitrage = String(ev.arbitrage || "").trim();
  ev.categories = normalizeCategories(ev.categories);
  f.evaluation = {
    cree_le: new Date().toISOString(), modele: r.modele || model, version: VERSION,
    empreinte_entree: await entryFingerprint(f, ctx, r.modele || model), resultat: ev,
  };
  const a = verdict(ev.note_globale, ev.adequation_profil, ev.criteres);
  rate(f, `évaluation · ${ev.note_globale}/100 · profil ${ev.adequation_profil} % · avis ${a.libelle.toLowerCase()} · ${ev.alertes.length} alerte(s) · périmètre ${ev.perimetre || "?"}`);
  let dismissed = false;
  if (f.statut === "nouvelle" && (ev.perimetre === "hors" || a.cle === "non")) {
    const pattern = ev.perimetre === "hors"
      ? `Métier hors des postes visés, selon l'IA : ${(ev.perimetre_motif || "autre métier").trim().slice(0, 160)}`
      : `Avis non : moyenne ${a.moyenne} % (note ${ev.note_globale}/100, profil ${ev.adequation_profil} %)${ev.arbitrage ? ` · ${ev.arbitrage.slice(0, 120)}` : ""}`;
    Object.assign(f, { statut: "C", passe_ecart: AI_PASS, motif: pattern, limite: true });
    rate(f, `pré-sélection IA · C · passe ${AI_PASS} · ${pattern}`);
    dismissed = true;
  }
  return { ev, ecartee: dismissed };
}

/** The listings to score: to decide or kept, with a text, without an up-to-date score. */
export async function toEvaluate(data, model = "") {
  let ctx;
  try {
    ctx = context(data);
  } catch {
    return [];
  }
  const out = [];
  for (const f of data.annonces || []) {
    if (!["nouvelle", "A", "B", "retenue"].includes(f.statut) || !f.texte) continue;
    if (!f.evaluation || f.evaluation.empreinte_entree !== await entryFingerprint(f, ctx, f.evaluation.modele || model)) out.push(f);
  }
  return out;
}
