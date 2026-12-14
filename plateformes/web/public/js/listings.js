// The listings: search on job sites through the server relay, ingestion without duplicates and pre-sorting. Ported
// from sources/jobroom.py, sources/jobup.py, fingerprint.py, ingest.py and prefilter.py. Everything runs in the
// browser: the server only relays the sites' public requests (CORS) and keeps nothing; the listings found are
// stored encrypted in the vault (section « annonces »). No DOM here.

import DEF from "./definitions.js";
import { read, normalizeRoles } from "./profile.js";

// What the person reads for a status (db.LIBELLES_STATUT); the order is that of the Offres filter.
export const STATUSES = {
  nouvelle: "à trancher", retenue: "oui", B: "peut-être", candidature: "envoyée", entretien: "entretien",
  offre: "offre", refus: "refus", C: "non", expiree: "expirée", doublon: "doublon",
};
export const DISMISSED = ["C", "doublon", "expiree"];
export const MAX_LISTINGS = 2000;       // beyond this, the oldest dismissed ones are forgotten
const MAX_TEXT = 30000;
const MIN_WINDOW = 2;                 // days: like fenetre_min_jours in settings.yaml
const MAX_WINDOW = 14;
const MAX_DETAILS = 40;                // full texts read per search (the listings kept)

export const today = () => new Date().toISOString().slice(0, 10);

// --- Text ---------------------------------------------------------------------------------------------

/** Lowercase, without accents, punctuation kept (prefilter.plier). */
export function fold(t) {
  return String(t ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

const NOISE = /\((?:[mwfhdxa/\s-]+|all genders?|tous genres?)\)|\b\d{1,3}\s?[-–]\s?\d{1,3}\s?%|\b\d{1,3}\s?%|\bm\/w\/d\b|\bh\/f\/x\b|\bf\/h\/d\b|\bh\/f\b|\bw\/m\b/gi;

export function normalize(t) {
  if (!t) return "";
  return fold(t).replace(NOISE, " ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Fingerprint of a listing: normalised employer and job title (fingerprint.empreinte: SHA-1, 12 characters). */
export async function fingerprint(company, title) {
  const bytes = new TextEncoder().encode(normalize(company) + "|" + normalize(title));
  const h = new Uint8Array(await crypto.subtle.digest("SHA-1", bytes));
  return [...h].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 12);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(t) {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML of a listing → text that keeps the structure (sources/base.html_vers_texte). */
export function htmlToText(h) {
  if (!h) return "";
  const withoutTags = (x) => x.replace(/<[^>]+>/g, " ").trim();
  h = h.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ");
  h = h.replace(/<h\d[^>]*>([\s\S]*?)<\/h\d>/gi, (_, x) => `\n\n### ${withoutTags(x)}\n\n`);
  h = h.replace(/<(strong|b)\b[^>]*>\s*([\s\S]*?)\s*<\/\1>/gi, (_, b, x) => (x.trim() ? `**${x}**` : " "));
  h = h.replace(/<br\s*\/?>|<\/li>|<\/div>/gi, "\n").replace(/<\/p>/gi, "\n\n").replace(/<li[^>]*>/gi, "\n- ");
  h = decodeEntities(h.replace(/<[^>]+>/g, " ")).replace(/ /g, " ").replace(/[ \t]+/g, " ");
  return h.split("\n").map((l) => l.trim()).join("\n").replace(/\n\s*\n+/g, "\n\n").trim();
}

const withoutHighlight = (t) => String(t || "").replace(/<\/?em>/g, "");

const WORDS = {
  de: new Set(["und", "der", "die", "das", "mit", "fur", "wir", "sie", "ihre", "eine", "ein", "unsere", "zur", "auf", "sind", "werden", "bei", "als", "oder", "nicht"]),
  fr: new Set(["et", "le", "la", "les", "des", "pour", "avec", "nous", "vous", "une", "un", "dans", "votre", "notre", "sur", "est", "sont", "du", "au"]),
  en: new Set(["and", "the", "for", "with", "you", "our", "your", "are", "will", "we", "of", "to", "in", "is", "be", "this", "as"]),
};

/** « de », « fr » or « en » from the most common words; null if too short (prefilter.langue). */
export function language(text) {
  const words = fold(text).match(/[a-z]+/g) || [];
  if (words.length < 40) return null;
  const n = Object.fromEntries(Object.entries(WORDS).map(([l, s]) => [l, words.filter((m) => s.has(m)).length]));
  const best = Object.keys(n).reduce((a, b) => (n[b] > n[a] ? b : a));
  return n[best] >= 5 ? best : null;
}

// --- Pre-sorting --------------------------------------------------------------------------------------

const ROLE_PATTERN = new Set(DEF.pretri.mots_fonction);
const STOPWORDS = new Set(DEF.pretri.mots_vides);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function roles(profile) {
  return normalizeRoles(read(profile || {}, "recherche.postes") || []);
}

export function jobTitles(ps) {
  return ps.flatMap((x) => [x.intitule, ...(x.variantes || [])]);
}

function titleWords(t) {
  return [...new Set((fold(t).match(/[a-z0-9]+/g) || []).filter((m) => m.length >= 2 && !STOPWORDS.has(m)))];
}

/** The words that name the occupation in the targeted job titles (profil.mots_postes). */
export function roleWords(ps) {
  const out = [];
  for (const t of jobTitles(ps)) {
    const words = titleWords(t);
    if (!words.length) continue;
    const distinctive = words.filter((m) => !ROLE_PATTERN.has(m));
    for (const x of distinctive.length ? distinctive : [words.join(" ")]) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/** The “outside the job families” pattern (profil.familles_en_motif). */
export function familiesToPattern(words) {
  const simple = words.filter((m) => !m.includes(" ")).map((m) => m + (m.length >= 4 ? DEF.pretri.flexion : ""));
  const integers = words.filter((m) => m.includes(" ")).map((m) => m.split(" ").map((w) => `(?=.*\\b${w}\\b)`).join(""));
  return [...(simple.length ? [`\\b(${simple.join("|")})\\b`] : []), ...integers].join("|");
}

/** The rules that apply: those of criteres.yaml, adjusted by the profile (profil.appliquer). */
export function effectiveRules(profile) {
  const p = profile || {};
  const off = new Set(read(p, "exclusions.desactivees") || []);
  const cantonList = read(p, "recherche.cantons") || [];
  let rules = DEF.pretri.regles.filter((r) => !off.has(r.id)).map((r) => ({ ...r }));
  const canton = rules.find((r) => r.id === "canton");
  if (canton && cantonList.length) {
    canton.regex = `^(?!(${cantonList.join("|")})$)[A-Z]{2}$`;
    canton.motif = cantonList.length === 1 ? `Lieu : hors du canton ${cantonList[0]}` : `Lieu : hors des cantons ${cantonList.join(", ")}`;
  }
  const words = read(p, "exclusions.mots_titre") || [];
  if (words.length) {
    const i = rules.findIndex((r) => r.passe !== 0);
    rules.splice(i < 0 ? rules.length : i, 0, { id: DEF.pretri.regle_mots, passe: 0, champ: "titre",
      motif: "Métier exclu : intitulé écarté par le profil", regex: `\\b(${words.map((m) => escape(fold(m))).join("|")})\\b` });
  }
  rules = rules.map((r) => ({ ...r, re: new RegExp(r.regex, "i"), reSauf: r.sauf ? new RegExp(r.sauf, "i") : null }));
  const m = roleWords(roles(p));
  return { regles: rules, familles: m.length ? new RegExp(familiesToPattern(m), "i") : null };
}

function presortValue(f, field) {
  if (field === "titre_texte") return fold((f.titre || "") + "\n" + (f.texte || ""));
  const v = f[field];
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? "true" : "false";
  return field === "canton" || field === "langue" ? String(v) : fold(v);
}

/** The first rule that dismisses the listing, or null if it remains to be sorted (prefilter.evaluer). */
export function evaluate(f, { regles: rules, familles: families }) {
  for (const r of rules) {
    const v = presortValue(f, r.champ);
    if (v === null || v === "" || !r.re.test(v)) continue;
    if (r.reSauf) {
      const vs = r.sauf_champ ? presortValue(f, r.sauf_champ) : v;
      if (vs && r.reSauf.test(vs)) continue;
    }
    return r;
  }
  if (f.titre && families && !families.test(fold(f.titre))) {
    return { id: "hors-familles", passe: 0, motif: "Intitulé hors des postes visés", limite: false };
  }
  return null;
}

/** Applies pre-sorting to the « nouvelle » listings; returns those it dismisses. */
export function preSort(list, profile, targets = null) {
  const r = effectiveRules(profile);
  const dismissedList = [];
  for (const f of list) {
    if (f.statut !== "nouvelle" || (targets && !targets.has(f.empreinte))) continue;
    if (f.langue === undefined || f.langue === null) f.langue = f.texte ? language(f.texte) : null;
    const rule = evaluate(f, r);
    if (!rule) continue;
    Object.assign(f, { statut: "C", passe_ecart: rule.passe, motif: rule.motif, limite: Boolean(rule.limite) });
    rate(f, `pré-tri · C · passe ${rule.passe} · ${rule.motif} (règle ${rule.id})`);
    dismissedList.push([f, rule]);
  }
  return dismissedList;
}

// --- Sources --------------------------------------------------------------------------------------------

export class BrokenRoute extends Error {}

const integer = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.trunc(Number(v)) : null);

const JOBROOM = "https://www.job-room.ch/jobadservice/api/jobAdvertisements";
const JOBROOM_RELAY = new Set(["jobup", "jobs.ch", "jobup.ch", "jobcloud"]);

/** A Job-Room listing (sources/jobroom.convertir); null for a listing taken over from jobup. */
export function convertJobRoom(raw, request = null) {
  const ja = raw.jobAdvertisement || raw;
  const jc = ja.jobContent || {};
  const desc = (jc.jobDescriptions || []).filter((d) => String(d.description || "").trim());
  const d = desc[0] || {};
  const title = withoutHighlight(d.title).trim();
  const company = String((jc.company || {}).name || "").trim();
  if (!title || JOBROOM_RELAY.has(company.toLowerCase())) return null;
  const loc = jc.location || {};
  const fingerprintId = jc.employment || {};
  const apply = jc.applyChannel || {};
  return {
    source: "job-room", id_source: String(ja.id), entreprise: company, titre: title,
    lieu: [loc.city, loc.cantonCode].filter(Boolean).join(" "), canton: loc.cantonCode || null,
    url: `https://www.job-room.ch/job-detail/${ja.id}`, url_postuler: jc.externalUrl || apply.formUrl || "",
    publiee_le: String(ja.createdTime || "").slice(0, 10), texte: withoutHighlight(d.description).trim(),
    taux_min: integer(fingerprintId.workloadPercentageMin), taux_max: integer(fingerprintId.workloadPercentageMax),
    permanent: fingerprintId.permanent ?? null, requetes: request ? [request] : [],
    fin_publication: (ja.publication || {}).endDate || "", detail_charge: false,
  };
}

/** A jobup.ch or jobs.ch listing (sources/jobup.convertir). */
export function convertJobup(doc, request = null, source = "jobup", base = "https://www.jobup.ch") {
  const title = String(doc.title || "").trim();
  if (!title) return null;
  const ranks = (doc.employment_grades || []).filter(Number.isInteger);
  const link = (((doc._links || {}).detail_fr || {}).href) || `${base}/fr/emplois/detail/${doc.job_id}/`;
  const locs = doc.locations || [];
  const canton = locs.length ? locs[0].cantonCode || null : null;
  return {
    source, id_source: String(doc.job_id), entreprise: String(doc.company_name || "?").trim(), titre: title,
    lieu: [doc.place, canton].filter(Boolean).join(" "), canton, url: link,
    url_postuler: doc.application_url || doc.external_url || "",
    publiee_le: String(doc.initial_publication_date || doc.publication_date || "").slice(0, 10),
    texte: (htmlToText(doc.template_text || "") || doc.preview || "").trim(),
    taux_min: ranks.length ? Math.min(...ranks) : null, taux_max: ranks.length ? Math.max(...ranks) : null,
    permanent: null, requetes: request ? [request] : [], fin_publication: doc.publication_end_date || "", detail_charge: false,
  };
}

const JOBUP_SITES = [["jobup", "https://www.jobup.ch"], ["jobs-ch", "https://www.jobs.ch"]];
export const SOURCES = [
  { id: "job-room", nom: "Job-Room", nature: "Portail officiel suisse de l'emploi" },
  { id: "jobup", nom: "jobup.ch", nature: "Site d'annonces, Suisse romande" },
  { id: "jobs-ch", nom: "jobs.ch", nature: "Site d'annonces, toute la Suisse" },
];

/** A relayed request: `relay(method, url, json)` returns the JSON object of the response. */
async function searchJobRoom(relay, words, cantonList, days, request) {
  const out = [];
  for (let page = 0; page < 6; page++) {
    const res = await relay("POST", `${JOBROOM}/_search?page=${page}&size=50`,
      { keywords: [words], cantonCodes: cantonList, onlineSince: days });
    if (!Array.isArray(res)) throw new BrokenRoute("Job-Room : format de réponse inattendu");
    for (const b of res) {
      const a = convertJobRoom(b, request);
      if (a) out.push(a);
    }
    if (res.length < 50) break;
  }
  return out;
}

async function searchJobup(relay, source, base, words, place, days, request) {
  const limit = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const q = new URLSearchParams({ query: words.replace(/"/g, "").replace(/'/g, " "), location: place, rows: "20", page: String(page) });
    const res = await relay("GET", `${base}/api/v1/public/search?${q}`);
    const documents = res && Array.isArray(res.documents) ? res.documents : null;
    if (!documents) throw new BrokenRoute(`${source} : format de réponse inattendu`);
    for (const d of documents) {
      const a = convertJobup(d, request, source, base);
      if (a && !(a.publiee_le && a.publiee_le < limit)) out.push(a);
    }
    if (documents.length < 20 || page >= (res.num_pages || 1)) break;
  }
  return out;
}

/** The full text of a listing (the search often only gives an excerpt). */
async function detail(relay, a) {
  if (a.source === "job-room") {
    const c = convertJobRoom({ jobAdvertisement: await relay("GET", `${JOBROOM}/${encodeURIComponent(a.id_source)}`) });
    if (c && c.texte.length > a.texte.length) a.texte = c.texte;
  } else {
    const base = Object.fromEntries(JOBUP_SITES)[a.source];
    if (!base) return a;
    const c = convertJobup(await relay("GET", `${base}/api/v1/public/search/job/${encodeURIComponent(a.id_source)}`), null, a.source, base);
    if (c) {
      if (c.texte.length > a.texte.length) a.texte = c.texte;
      a.canton = c.canton || a.canton;
      a.lieu = c.lieu || a.lieu;
      a.url_postuler = c.url_postuler || a.url_postuler;
    }
  }
  a.detail_charge = true;
  return a;
}

/** The same listing found by several queries counts only once (ingest.regrouper). */
export function groupItems(listings) {
  const viewList = new Map();
  for (const a of listings) {
    const k = `${a.source}:${a.id_source}`;
    if (viewList.has(k)) {
      const x = viewList.get(k);
      for (const q of a.requetes) if (!x.requetes.includes(q)) x.requetes.push(q);
    } else {
      viewList.set(k, a);
    }
  }
  return [...viewList.values()];
}

// --- Ingestion ------------------------------------------------------------------------------------------

export function rate(f, text) {
  (f.journal ||= []).push({ le: new Date().toISOString(), texte: text });
  if (f.journal.length > 30) f.journal.splice(0, f.journal.length - 30);
}

const truncated = (t) => String(t || "").slice(0, MAX_TEXT);

/** Files the listings into `list` (modified): a listing already seen never comes back (ingest.ingerer). */
export async function ingest(list, listings) {
  const summary = { nouvelles: [], revues: [], enrichies: [], reapparues: [] };
  const byFingerprint = new Map(list.map((f) => [f.empreinte, f]));
  const byId = new Map();
  for (const f of list) for (const k of f.ids_source || []) byId.set(k, f.empreinte);
  for (const b of listings) {
    const company = String(b.entreprise || "?").trim();
    const title = String(b.titre || "").trim();
    if (!title) continue;
    const source = String(b.source || "?").trim();
    const ks = b.id_source ? `${source}:${b.id_source}` : null;
    let fingerprintId = (ks && byId.get(ks)) || await fingerprint(company, title);
    let f = byFingerprint.get(fingerprintId);
    if (f && f.statut === "doublon" && f.principal && byFingerprint.has(f.principal)) {
      fingerprintId = f.principal;
      f = byFingerprint.get(fingerprintId);
    }
    if (!f) {
      f = {
        empreinte: fingerprintId, entreprise: company, titre: title, lieu: b.lieu || "", canton: b.canton || null, url: b.url || "",
        url_postuler: b.url_postuler || "", sources: [], ids_source: [], requetes: [], publiee_le: b.publiee_le || "",
        vue_le: today(), revue_le: today(), occurrences: 0, statut: "nouvelle", texte: truncated(b.texte),
        texte_origine: b.texte ? (b.detail_charge ? "plateforme" : "extrait") : null,
        taux_min: b.taux_min ?? null, taux_max: b.taux_max ?? null, permanent: b.permanent ?? null, langue: null,
      };
      list.push(f);
      byFingerprint.set(fingerprintId, f);
      summary.nouvelles.push(fingerprintId);
      rate(f, `vue · source ${source}`);
    } else {
      f.revue_le = today();
      summary.revues.push(fingerprintId);
      if (f.statut === "expiree") {
        f.statut = "nouvelle";
        summary.reapparues.push(fingerprintId);
        rate(f, `réapparue · source ${source}`);
      }
    }
    f.occurrences = (f.occurrences || 0) + 1;
    if (!f.sources.includes(source)) f.sources.push(source);
    if (ks && !f.ids_source.includes(ks)) {
      f.ids_source.push(ks);
      byId.set(ks, fingerprintId);
    }
    for (const q of b.requetes || []) if (!f.requetes.includes(q)) f.requetes.push(q);
    const end = String(b.fin_publication || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(end) && (!f.fin_publication || end > f.fin_publication)) f.fin_publication = end;
    for (const field of ["lieu", "url", "publiee_le", "canton", "url_postuler", "taux_min", "taux_max", "permanent"]) {
      if ((f[field] === null || f[field] === undefined || f[field] === "") && b[field] !== null && b[field] !== undefined && b[field] !== "") {
        f[field] = b[field];
        if (!summary.enrichies.includes(fingerprintId) && !summary.nouvelles.includes(fingerprintId)) summary.enrichies.push(fingerprintId);
      }
    }
    const previous = f.texte || "";
    const fresh = truncated(b.texte);
    const original = b.detail_charge && fresh && f.texte_origine !== "plateforme";
    if (original || fresh.length > Math.max(previous.length * 2, previous.length + 500)) {
      f.texte = fresh;
      f.texte_origine = b.detail_charge ? "plateforme" : "extrait";
      f.langue = null;
      if (!summary.enrichies.includes(fingerprintId) && !summary.nouvelles.includes(fingerprintId)) summary.enrichies.push(fingerprintId);
    }
  }
  return summary;
}

/** The search window, in days: since the last search, between 2 and 14. */
export function windowRange(latest) {
  if (!latest) return MAX_WINDOW;
  const days = Math.ceil((Date.now() - new Date(latest).getTime()) / 86400000) + 1;
  return Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, days));
}

/** Forgets the oldest dismissed listings beyond MAX_LISTINGS; the text of a dismissed one is not kept. */
export function slim(list) {
  for (const f of list) if ((f.statut === "C" || f.statut === "doublon" || f.statut === "expiree") && f.texte && !f.limite) f.texte = "";
  if (list.length <= MAX_LISTINGS) return list;
  const forgettable = list.filter((f) => f.statut === "C" || f.statut === "expiree" || f.statut === "doublon")
    .sort((a, b) => String(a.revue_le).localeCompare(String(b.revue_le)));
  const tooMany = new Set(forgettable.slice(0, list.length - MAX_LISTINGS).map((f) => f.empreinte));
  return list.filter((f) => !tooMany.has(f.empreinte));
}

/** Listings whose publication has ended become « expirée » (except those already handled). */
export function expire(list) {
  const j = today();
  for (const f of list) {
    if (f.statut === "nouvelle" && f.fin_publication && f.fin_publication < j) {
      f.statut = "expiree";
      rate(f, "expirée · fin de publication passée");
    }
  }
}

/** A full search (modifies `data`): each targeted job title on each source, grouping, full text of the listings
 *  kept, ingestion, pre-sorting. `relay(method, url, json)` goes through /api/relais. `progressValue(text)` reports
 *  where we are. Returns { trouvees, nouvelles, ecartees, a_trier, erreurs }. */
export async function runSearch(data, relay, progressValue = () => {}) {
  const p = data.profil || {};
  const ps = roles(p);
  const cantonList = read(p, "recherche.cantons") || [];
  if (!ps.length || !cantonList.length) throw new BrokenRoute("remplis d'abord les postes et les cantons de « Ma recherche »");
  const search = (data.recherche ||= {});
  const enabled = new Set(search.sources_actives || SOURCES.map((s) => s.id));
  const days = windowRange(search.derniere);
  const cantonNames = Object.fromEntries(DEF.cantons);
  const places = cantonList.map((c) => cantonNames[c]).filter(Boolean);
  const companies = read(p, "recherche.entreprises") || [];
  const queries = [...jobTitles(ps), ...companies];
  const foundItems = [];
  const errors = [];
  let n = 0;
  const total = queries.length;
  for (const words of queries) {
    progressValue(`Recherche ${++n} sur ${total} : « ${words} »`);
    if (enabled.has("job-room")) {
      try {
        foundItems.push(...await searchJobRoom(relay, words, cantonList, days, words));
      } catch (e) {
        errors.push(`Job-Room : ${e.message}`);
      }
    }
    for (const [source, base] of JOBUP_SITES) {
      if (!enabled.has(source)) continue;
      for (const place of places) {
        try {
          foundItems.push(...await searchJobup(relay, source, base, words, place, days, words));
        } catch (e) {
          errors.push(`${source} : ${e.message}`);
        }
      }
    }
  }
  const grouped = groupItems(foundItems);
  const list = data.annonces || [];
  // New ones that pass pre-sorting: their full text is read before ingestion.
  const known = new Set(list.flatMap((f) => f.ids_source || []));
  const r = effectiveRules(p);
  const toRead = grouped.filter((a) => !known.has(`${a.source}:${a.id_source}`) && !evaluate({ ...a, langue: null }, r)).slice(0, MAX_DETAILS);
  let k = 0;
  for (const a of toRead) {
    progressValue(`Lecture des annonces : ${++k} sur ${toRead.length}`);
    try {
      await detail(relay, a);
    } catch {
      // the search excerpt remains
    }
  }
  progressValue("Pré-tri…");
  const summary = await ingest(list, grouped);
  const dismissedList = preSort(list, p, new Set(summary.nouvelles.concat(summary.reapparues)));
  expire(list);
  data.annonces = slim(list);
  search.derniere = new Date().toISOString();
  const result = {
    trouvees: grouped.length, nouvelles: summary.nouvelles.length, ecartees: dismissedList.length,
    a_trier: data.annonces.filter((f) => f.statut === "nouvelle").length, erreurs: [...new Set(errors)].slice(0, 5),
  };
  search.bilan = { ...result, le: search.derniere };
  return result;
}

// --- The person's decisions (actions.py) -----------------------------------------------------------------

// The action types of actions.py: yes, maybe, no, application sent, back to decide.
export const DECISION_LABELS = {
  go: { statut: "retenue", texte: "Oui" },
  attendre: { statut: "B", texte: "Peut-être" },
  pasgo: { statut: "C", texte: "Non" },
  candidature: { statut: "candidature", texte: "Candidature envoyée" },
  entretien: { statut: "entretien", texte: "Entretien" },
  offre: { statut: "offre", texte: "Offre reçue" },
  refus: { statut: "refus", texte: "Refus" },
  remettre: { statut: "nouvelle", texte: "Remise à trancher" },
};

/** A decision by the person: `reasons` (tags of criteres.yaml) and `note` optional. */
export function decide(list, fingerprintId, type, { raisons: reasons = [], note = "" } = {}) {
  const f = list.find((x) => x.empreinte === fingerprintId);
  const d = DECISION_LABELS[type];
  if (!f || !d) throw new BrokenRoute("annonce ou décision inconnue");
  note = String(note || "").replace(/\s+/g, " ").trim().slice(0, 500);
  f.statut = d.statut;
  if (["go", "attendre", "pasgo"].includes(type)) f.decision_le = new Date().toISOString();
  if (type === "pasgo") Object.assign(f, { motif: "Écartée par toi", passe_ecart: null, limite: false });
  if (type === "candidature") f.postulee_le = today();
  if (type === "remettre") Object.assign(f, { motif: null, passe_ecart: null, limite: false });
  if (reasons.length) f.raison_decision = reasons.slice(0, 20);
  if (note) f.raison_note = note;
  rate(f, `décision · ${d.texte}${reasons.length ? ` · ${reasons.join(", ")}` : ""}${note ? ` · ${note}` : ""}`);
  return f;
}

/** A listing added by hand: its pasted text (ajout.py), with its link if there is one. */
export async function addManually(list, { entreprise: company, titre: title, texte: text, url = "", lieu: place = "" }) {
  company = String(company || "").trim();
  title = String(title || "").trim();
  if (!title || !company) throw new BrokenRoute("il faut au moins l'intitulé et l'employeur");
  if (url && !/^https:\/\/[^\s]+$/i.test(url)) throw new BrokenRoute("le lien doit commencer par https://");
  const b = { source: "ajout", id_source: "", entreprise: company, titre: title, texte: String(text || "").trim(), url, lieu: place, detail_charge: true, requetes: [] };
  const summary = await ingest(list, [b]);
  const fingerprintId = summary.nouvelles[0] || summary.revues[0];
  const f = list.find((x) => x.empreinte === fingerprintId);
  if (summary.nouvelles.length) rate(f, "ajoutée à la main");
  return f;
}
