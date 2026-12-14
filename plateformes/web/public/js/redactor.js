// Privacy: the person's contact details are never sent to the AI. Faithful port of
// src/jobsearch/confidentialite.py: before each call, everything that identifies the person or lets someone reach
// them is replaced by a tag ({NOM_COMPLET}, {PRENOM}, {NOM}, {ADRESSE}, {RUE}, {TELEPHONE}, {EMAIL}, {SITE},
// {LINKEDIN}, {DATE_NAISSANCE}, {AVS}); the answer gets the real values back here, in the browser. Differences
// between this regular expression engine and Python's: there \w is Unicode (here [\p{L}\p{N}_], u flag), and the «
// (?i:…) » groups are spelled out letter by letter ([jJ]).

import DEF from "./definitions.js";
import { splitPhone } from "./profile.js";

export const ORDER = ["AVS", "EMAIL", "LINKEDIN", "SITE", "ADRESSE", "TELEPHONE", "DATE_NAISSANCE", "NOM_COMPLET",
  "RUE", "NOM", "PRENOM"];
export const LABELS = {
  NOM_COMPLET: "nom et prénom", PRENOM: "prénom", NOM: "nom de famille", ADRESSE: "adresse",
  RUE: "rue et numéro", TELEPHONE: "téléphone", EMAIL: "adresse e-mail", SITE: "site web",
  LINKEDIN: "profil LinkedIn", DATE_NAISSANCE: "date de naissance", AVS: "numéro AVS",
};

const W = "[\\p{L}\\p{N}_]";
const re = (pattern, flags = "") => new RegExp(pattern, "gu" + flags);

const DOCUMENT_FIELDS = [
  [/^(?:pr[ée]nom|first\s*name|vorname)$/u, "prenom"],
  [/^(?:nom(?:\s+complet)?|name|full\s*name|nachname)$/u, "nom"],
  [/^(?:adresse|address|domicile|wohnadresse)$/u, "adresse"],
  [/^(?:t[ée]l[ée]phone|t[ée]l\.?|mobile|natel|portable|phone|handy|telefon)$/u, "telephone"],
  [/^(?:e-?mail|courriel|mail)$/u, "email"],
  [/^(?:site(?:\s+web)?|website|web)$/u, "site"],
  [/^linkedin$/u, "linkedin"],
  [/^(?:date\s+de\s+naissance|naissance|n[ée]e?\s+le|date\s+of\s+birth|birth(?:day|date)?|geburtsdatum)$/u, "date_naissance"],
  [/^(?:n[°o]?\s*avs|num[ée]ro\s+avs|avs|ahv(?:-?nr\.?)?)$/u, "avs"],
];
const IDENTITY_SECTIONS = /identit|coordonn|contact|personnel|personal|kontakt|persönlich/iu;

export const SHELTER_OPEN = "⦃";
export const SHELTER_CLOSE = "⦄";
const TAG_PATTERN = () => /\{\{?\s*([A-Z][A-Z_]*?(?:_\d+)?)\s*\}?\}/giu;
const EMAIL = () => re(`(?<![\\p{L}\\p{N}_.+-])[\\p{L}\\p{N}_.+-]+@[\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_-]+)+`);
const PHONE = () => re("(?<![\\p{L}\\p{N}_+])(?:(?:\\+|00)\\d{1,3}[\\s.\\-/]?(?:\\(0\\)[\\s.\\-/]?)?\\d{1,4}(?:[\\s.\\-/]?\\d{2,4}){2,4}"
  + "|\\(?0\\d{2}\\)?[\\s.\\-/]?\\d{3}[\\s.\\-/]?\\d{2}[\\s.\\-/]?\\d{2})(?!\\d)");
const AVS = () => /(?<!\d)756[.\s]?\d{4}[.\s]?\d{4}[.\s]?\d{2}(?!\d)/gu;

const MONTHS = {
  1: ["janvier", "janv", "january", "jan", "januar", "jänner"],
  2: ["février", "fevrier", "févr", "fevr", "february", "feb", "februar"],
  3: ["mars", "march", "mar", "märz", "marz"],
  4: ["avril", "avr", "april", "apr"],
  5: ["mai", "may"],
  6: ["juin", "june", "jun", "juni"],
  7: ["juillet", "juil", "july", "jul", "juli"],
  8: ["août", "aout", "august", "aug"],
  9: ["septembre", "sept", "september", "sep"],
  10: ["octobre", "oct", "october", "oktober", "okt"],
  11: ["novembre", "nov", "november"],
  12: ["décembre", "decembre", "déc", "dec", "december", "dezember", "dez"],
};
const ACCENT_MARKS = { a: "aàâäáãå", e: "eéèêë", i: "iîïíì", o: "oôöóòõ", u: "uûüúù", c: "cç", n: "nñ", y: "yÿ" };

export const fold = (t) => String(t ?? "").normalize("NFKD").replace(/\p{M}/gu, "");
export const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isLetter = (c) => /\p{L}/u.test(c);

/** Pattern of a text that accepts accents present or absent and any run of spaces. */
export function lenient(text) {
  const out = [];
  for (const c of String(text).trim()) {
    if (/\s/u.test(c)) {
      if (!out.length || out[out.length - 1] !== "\\s+") out.push("\\s+");
      continue;
    }
    const base = fold(c).toLowerCase();
    if (isLetter(c) && base in ACCENT_MARKS) {
      out.push(`[${c !== c.toLowerCase() ? ACCENT_MARKS[base].toUpperCase() : ACCENT_MARKS[base]}]`);
    } else {
      out.push(escape(c));
    }
  }
  return out.join("");
}

/** « (?i:x) » written by hand: each letter accepts both cases. */
function caseInsensitive(pattern) {
  let out = "";
  let escaped = false;
  let inClass = false;
  for (const c of pattern) {
    if (escaped) { out += c; escaped = false; continue; }
    if (c === "\\") { out += c; escaped = true; continue; }
    if (c === "[") inClass = true;
    if (c === "]") inClass = false;
    const bottom = c.toLowerCase();
    const top = c.toUpperCase();
    if (isLetter(c) && bottom !== top) out += inClass ? bottom + top : `[${bottom}${top}]`;
    else out += c;
  }
  return out;
}

const word = (pattern) => `(?<![\\p{L}\\p{N}_@.{])(?:${pattern})(?![\\p{L}\\p{N}_@}])`;

// --- Patterns by field ----------------------------------------------------------------------------

const emailPatterns = (v) => [re(`(?<![\\p{L}\\p{N}_.+-])${escape(v.trim())}(?![\\p{L}\\p{N}_-])`, "i")];

export function coreUrl(v) {
  return v.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
}

function urlPatterns(v) {
  const core = coreUrl(v);
  if (core.length < 4) return [];
  return [re(`(?<![\\p{L}\\p{N}_@./-])(?:https?://)?(?:www\\.)?${escape(core)}/?(?![\\p{L}\\p{N}_/-]|\\.${W})`, "i")];
}

function phonePatterns(v) {
  const figures = v.replace(/\D/g, "");
  if (figures.length < 7) return [];
  const { pays: countryList, numero: number } = splitPhone(v.trim().startsWith("00") ? "+" + v.trim().slice(2) : v);
  const code = DEF.indicatifs[countryList] || "";
  const national = (number || figures).replace(/^0/, "");
  const sep = "[\\s.\\-/)(]{0,2}";
  const body = [...national].join(sep);
  const prefix = code ? `(?:(?:\\+|00)${code}${sep}(?:\\(0\\)${sep})?|0${sep})?` : `(?:0${sep})?`;
  return [re(`(?<![\\p{L}\\p{N}_+])\\(?${prefix}${body}(?!\\d)`)];
}

function readDate(v) {
  const t = fold(v).toLowerCase().trim();
  let m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return [Number(m[3]), Number(m[2]), Number(m[1])];
  m = t.match(/(?<!\d)(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4}|\d{2})(?!\d)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  for (const [n, names] of Object.entries(MONTHS)) {
    for (let name of names) {
      name = fold(name);
      m = t.match(new RegExp(`(\\d{1,2})(?:er|st|nd|rd|th)?\\.?\\s+${name}\\.?\\s+(\\d{4})`))
        || t.match(new RegExp(`${name}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})`));
      if (m) return [Number(m[1]), Number(n), Number(m[2])];
    }
  }
  return null;
}

function datePatterns(v) {
  const d = readDate(v);
  if (!d) return v.trim().length >= 6 ? [re(lenient(v), "i")] : [];
  const [j, m, a] = d;
  const dd = `0?${j}`;
  const names = [...MONTHS[m]].sort((x, y) => y.length - x.length).map(lenient).join("|");
  const years = a >= 100 ? [String(a)] : [`19${String(a).padStart(2, "0")}`, `20${String(a).padStart(2, "0")}`];
  const yearValue = `(?:${years.join("|")})`;
  const short = String(a % 100).padStart(2, "0");
  const patterns = [
    `(?<!\\d)${dd}\\s*[./-]\\s*0?${m}\\s*[./-]\\s*(?:${years.join("|")}|${short})(?!\\d)`,
    `(?<!\\d)${dd}(?:er|st|nd|rd|th)?\\.?\\s+(?:${names})\\.?\\s+${yearValue}(?!\\d)`,
    `(?<![\\p{L}\\p{N}_])(?:${names})\\.?\\s+${dd}(?:st|nd|rd|th)?,?\\s+${yearValue}(?!\\d)`,
  ];
  if (a >= 100) patterns.push(`(?<!\\d)${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}(?!\\d)`);
  return patterns.map((p) => re(p, "i"));
}

function streetVariants(street) {
  street = String(street || "").trim();
  const out = [lenient(street)];
  const m = street.match(/^(?<nom>.+?)[,\s]+(?<num>\d+\s?[a-zA-Z]?)$/u) || street.match(/^(?<num>\d+\s?[a-zA-Z]?)[,\s]+(?<nom>[^\d].*)$/u);
  if (m) {
    const name = lenient(m.groups.nom.replace(/^[ ,]+|[ ,]+$/g, ""));
    const num = lenient(m.groups.num);
    out.push(`${name}\\s*,?\\s*${num}`, `${num}\\s*,?\\s*${name}`);
  }
  return out;
}

function addressPatterns(street, zipCode, city) {
  if (!(street && zipCode && city)) return [];
  return streetVariants(street).map((r) => re(`${r}\\s*[,·|]?\\s*${escape(zipCode)}\\s+${lenient(city)}`, "i"));
}

function streetPatterns(street) {
  if (!street || street.trim().length < 4) return [];
  return streetVariants(street).map((r) => re(word(r), "i"));
}

function fullNamePatterns(firstName, name) {
  if (!(firstName && name)) return [];
  return [re(word(`${lenient(firstName)}\\s+${lenient(name)}`), "i")];
}

const HONORIFICS = ["M.", "Mr", "Mme", "Mlle", "Me", "Dr", "Dre", "Pr", "Prof.", "Mrs", "Ms",
  "Monsieur", "Madame", "Mademoiselle", "Docteur", "Maître", "Professeur"];

/** First or last name alone, whatever the case or in all capitals; a two-letter name only next to a title or the
 *  other name (see confidentialite._motifs_seul). */
function singlePatterns(value, other = "", otherTag = "") {
  value = String(value || "").trim();
  if ([...value].length < 2) return [];
  if ([...value].length > 2) return [re(word(lenient(value))), re(word(lenient(value.toUpperCase())))];
  value = value[0].toUpperCase() + value.slice(1).toLowerCase();
  const core = `(?:${lenient(value)}|${lenient(value.toUpperCase())})`;
  const wordStart = "(?<![\\p{L}\\p{N}_])";
  const terms = HONORIFICS.map((c) => `(?<=${wordStart}${caseInsensitive(escape(c))}\\s)`);
  if (String(other || "").trim()) {
    const neighbor = caseInsensitive(lenient(other));
    terms.push(`(?<=${wordStart}${neighbor.replaceAll("\\s+", "\\s")}\\s)`);
    terms.push(`(?=${core}\\s+${neighbor}(?![\\p{L}\\p{N}_@}]))`);
    for (const shape of [neighbor, escape(`{${otherTag}}`)]) terms.push(`(?<=${shape}[-_.])`);
    terms.push(`(?=[-_.](?:${escape(`{${otherTag}}`)}|${neighbor}(?![\\p{L}\\p{N}_@}])))`);
  }
  return [re(`(?<![\\p{L}\\p{N}_@.{])(?:${terms.join("|")})${core}(?![\\p{L}\\p{N}_@}])`)];
}

function compoundPatterns(firstName, name) {
  if (!(firstName && name)) return [];
  const p = lenient(firstName);
  const n = lenient(name);
  return [[p, n], [n, p]].map(([a, b]) => re(`(?<![\\p{L}\\p{N}_@.{])(${a})([-_.])(${b})(?![\\p{L}\\p{N}_@}])`, "i"));
}

const nameWords = (v) => fold(v).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 2);

function localContainsName(local, names) {
  local = fold(local).toLowerCase();
  const words = local.split(/[^a-z]+/).filter(Boolean);
  return names.some((n) => words.includes(n) || (n.length >= 4 && local.includes(n)));
}

// --- Values -------------------------------------------------------------------------------------

/** {field: [values]} from the identity lines of a text, under an identity or contact heading. */
export function identityLines(text) {
  const found = {};
  let within = false;
  for (const line of String(text || "").split(/\r?\n/)) {
    const title = line.match(/^\s{0,3}#{1,6}\s+(.*)$/u);
    if (title) {
      within = IDENTITY_SECTIONS.test(title[1]);
      continue;
    }
    if (!within) continue;
    const m = line.match(/^\s*\|\s*\**([^|*]+?)\**\s*\|\s*([^|]+?)\s*\|\s*$/u) || line.match(/^\s*[-*]?\s*\**([^:*|]{2,30}?)\**\s*:\s*(.+?)\s*$/u);
    if (!m || /^[-: ]*$/.test(m[2])) continue;
    const caption = m[1].trim();
    const value = m[2].replace(/^[*\s]+|[*\s]+$/g, "");
    for (const [pattern, field] of DOCUMENT_FIELDS) {
      if (pattern.test(fold(caption).toLowerCase()) || pattern.test(caption.toLowerCase())) {
        (found[field] ||= []).push(value);
        break;
      }
    }
  }
  return found;
}

function documentAddress(v) {
  const m = v.trim().match(/^(?<rue>.+?)\s*[,·]\s*(?<npa>\d{4,5})\s+(?<ville>.+)$/u);
  return m ? { ...m.groups } : null;
}

export class Redactor {
  constructor() {
    this.values = {};     // tag → what it restores
    this.patterns = [];      // [[tag, RegExp]] in order of application
    this.numberList = {};     // detected value → numbered tag
    this.names = [];        // words of the first and last names (e-mails built on them)
    this.compounds = [];    // [[tag 1, tag 2, RegExp]]: « jean-li »
  }

  add(tag, rendered, patterns) {
    if (!rendered || !patterns.length) return;
    if (!(tag in this.values)) this.values[tag] = rendered;
    for (const m of patterns) this.patterns.push([tag, m]);
  }

  sortItems() {
    const rank = (b) => (ORDER.includes(b) ? ORDER.indexOf(b) : ORDER.length);
    this.patterns.sort((a, b) => rank(a[0]) - rank(b[0]));
    return this;
  }

  copy() {
    const m = new Redactor();
    Object.assign(m.values, this.values);
    m.patterns = [...this.patterns];
    Object.assign(m.numberList, this.numberList);
    m.names = [...this.names];
    m.compounds = [...this.compounds];
    return m;
  }

  numbered(base, value) {
    const key = base + "\u0000" + value.trim().replace(/\s+/g, " ").toLowerCase();
    if (!(key in this.numberList)) {
      const n = 1 + Object.keys(this.values).filter((b) => b === base || b.startsWith(base + "_")).length;
      const tag = n === 1 ? base : `${base}_${n}`;
      this.numberList[key] = tag;
      this.values[tag] = value.trim();
    }
    return `{${this.numberList[key]}}`;
  }

  /** The text, with contact details replaced by their tags. `context`: every other e-mail address and every other
   *  number also get theirs; `neutralize`: tags already written (untrusted content) are set aside, so that
   *  `restore` does not replace them with a real value. */
  redact(text, { contexte: context = false, neutraliser: neutralize = false } = {}) {
    if (!text) return text;
    if (neutralize) text = text.replace(TAG_PATTERN(), (m) => m.replaceAll("{", SHELTER_OPEN).replaceAll("}", SHELTER_CLOSE));
    const applyTo = (filterValue) => {
      for (const [tag, pattern] of this.patterns.filter(([b]) => filterValue(b))) {
        pattern.lastIndex = 0;
        text = text.replace(pattern, `{${tag}}`);
      }
    };
    applyTo((b) => b === "AVS" || b === "EMAIL");
    if (this.names.length) {
      text = text.replace(EMAIL(), (m) => (localContainsName(m.slice(0, m.lastIndexOf("@")), this.names) ? this.numbered("EMAIL", m) : m));
    }
    applyTo((b) => b !== "AVS" && b !== "EMAIL");
    for (const [first, second, pattern] of this.compounds) {
      text = text.replace(pattern, (_, a, sep) => `{${first}}${sep}{${second}}`);
    }
    text = text.replace(AVS(), (m) => this.numbered("AVS", m));
    if (context) {
      text = text.replace(EMAIL(), (m) => this.numbered("EMAIL", m));
      text = text.replace(PHONE(), (m) => this.numbered("TELEPHONE", m));
    }
    return text;
  }

  /** Each known tag gets its value back; an unknown tag stays as is. */
  restore(text) {
    if (typeof text !== "string" || (!text.includes("{") && !text.includes(SHELTER_OPEN))) return text;
    if (text.includes("{")) text = text.replace(TAG_PATTERN(), (m, b) => this.values[b.toUpperCase()] ?? m);
    return text.replaceAll(SHELTER_OPEN, "{").replaceAll(SHELTER_CLOSE, "}");
  }

  restoreObject(o) {
    if (typeof o === "string") return this.restore(o);
    if (Array.isArray(o)) return o.map((x) => this.restoreObject(x));
    if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, this.restoreObject(v)]));
    return o;
  }

  tagsIn(text) {
    const viewList = new Set([...String(text || "").matchAll(TAG_PATTERN())].map((m) => m[1]));
    return ORDER.filter((b) => viewList.has(b));
  }
}

/** The redactor for contact details: those of the profile (`identite`), then those of the identity lines of the
 *  documents. */
export function build(identity = {}, documentList = "") {
  const i = Object.fromEntries(Object.entries(identity || {}).filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => [k, String(v).trim()]));
  const doc = identityLines(documentList);
  const m = new Redactor();

  let firstName = i.prenom || "";
  let name = i.nom || "";
  const complete = (doc.nom || []).filter((v) => v.split(/\s+/).length >= 2);
  if (!(firstName && name) && complete.length) {
    const words = complete[0].split(/\s+/);
    firstName ||= words[0];
    name ||= words.slice(1).join(" ");
  }
  if (firstName && name) m.add("NOM_COMPLET", `${firstName} ${name}`, fullNamePatterns(firstName, name));
  for (const v of complete) {
    const words = v.split(/\s+/);
    m.add("NOM_COMPLET", v, fullNamePatterns(words[0], words.slice(1).join(" ")));
  }
  m.add("PRENOM", firstName, singlePatterns(firstName, name, "NOM"));
  m.add("NOM", name, singlePatterns(name, firstName, "PRENOM"));
  for (const v of doc.prenom || []) m.add("PRENOM", v, singlePatterns(v, name, "NOM"));
  for (const v of doc.nom || []) if (v.split(/\s+/).length === 1) m.add("NOM", v, singlePatterns(v, firstName, "PRENOM"));
  if (firstName && name && "PRENOM" in m.values && "NOM" in m.values) {
    const [a, b] = compoundPatterns(firstName, name);
    m.compounds = [["PRENOM", "NOM", a], ["NOM", "PRENOM", b]];
  }
  m.names = [...new Set([firstName, name, ...(doc.prenom || []), ...(doc.nom || [])].flatMap(nameWords))].sort();

  const street = i.adresse || "";
  const zipCode = i.npa || "";
  const city = i.ville || "";
  const docAddresses = (doc.adresse || []).map(documentAddress).filter(Boolean);
  if (street && zipCode && city) m.add("ADRESSE", `${street}, ${zipCode} ${city}`, addressPatterns(street, zipCode, city));
  for (const a of docAddresses) m.add("ADRESSE", `${a.rue}, ${a.npa} ${a.ville}`, addressPatterns(a.rue, a.npa, a.ville));
  for (const r of [street, ...docAddresses.map((a) => a.rue)]) m.add("RUE", street || r, streetPatterns(r));

  for (const [field, tag, factory] of [["email", "EMAIL", emailPatterns], ["telephone", "TELEPHONE", phonePatterns],
    ["date_naissance", "DATE_NAISSANCE", datePatterns], ["avs", "AVS", (v) => [re(escape(v))]]]) {
    const values = (i[field] ? [i[field]] : []).concat(doc[field] || []);
    for (const v of values) m.add(tag, values[0], factory(v));
  }
  for (const [field, tag] of [["site", "SITE"], ["linkedin", "LINKEDIN"]]) {
    const values = (i[field] ? [i[field]] : []).concat(doc[field] || []);
    if (!values.length) continue;
    const rendered = (doc[field] || []).find((v) => coreUrl(v).toLowerCase() === coreUrl(values[0]).toLowerCase()) || values[0];
    for (const v of values) m.add(tag, rendered, urlPatterns(v));
  }
  return m.sortItems();
}

export function prompt(tags) {
  return "Confidentialité : les coordonnées de la personne ont été remplacées par des balises entre accolades ("
    + tags.map((b) => `{${b}} : ${LABELS[b] || b.toLowerCase()}`).join(", ")
    + "). Écris-les telles quelles, accolades comprises, là où la coordonnée doit figurer (en-tête du CV, signature de la lettre, champ d'un formulaire) : elles reprennent leur vraie valeur à la réception. N'en invente aucune, ne les traduis pas, ne les commente pas et ne signale pas qu'une coordonnée manque.";
}

/** (redacted text, tags): what the AI receives from a text (Privacy page). */
export function preview(text, identity = {}) {
  const m = build(identity, text);
  const redactor = m.redact(text, { contexte: true });
  return [redactor, m.tagsIn(redactor).map((b) => [b, LABELS[b] || b])];
}
