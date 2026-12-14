// « Ma recherche »: the profile, stored in the vault under `profil`, with the same keys and shapes as the
// profil.yaml of the desktop app (src/jobsearch/profil.py): a profile moves from one to the other as is. This
// module does not touch the DOM: it reads and writes the profile, and turns the fields of a form (FormData or any
// object with getAll) into validated values, with the rules of profil.enregistrer.

import DEF from "./definitions.js";

export { DEF };

export class InvalidProfile extends Error {}

export const LINKEDIN = "https://www.linkedin.com/in/";
const PACE_GOALS = new Set(["objectifs.semaine_min", "objectifs.mois_min"]);
const CV_LISTS = new Set(["dossier.formations", "dossier.certifications", "dossier.langues"]);

export function step(id) {
  return DEF.etapes.find((e) => e.id === id) || null;
}

/** The value of a dotted key (« identite.prenom »); `fallback` if it is missing. */
export function read(p, key, fallback = undefined) {
  let v = p;
  for (const k of key.split(".")) {
    if (v === null || typeof v !== "object" || !(k in v)) return fallback;
    v = v[k];
  }
  return v;
}

export function put(p, key, v) {
  const ks = key.split(".");
  let o = p;
  for (const k of ks.slice(0, -1)) {
    if (o[k] === null || typeof o[k] !== "object" || Array.isArray(o[k])) o[k] = {};
    o = o[k];
  }
  o[ks[ks.length - 1]] = v;
}

export function remove(p, key) {
  const ks = key.split(".");
  const path = [];
  let o = p;
  for (const k of ks.slice(0, -1)) {
    if (o === null || typeof o !== "object" || !(k in o)) return;
    path.push([o, k]);
    o = o[k];
  }
  if (o && typeof o === "object") delete o[ks[ks.length - 1]];
  // Emptied dictionaries disappear, as in the desktop app.
  for (const [parentItem, k] of path.reverse()) {
    if (parentItem[k] && typeof parentItem[k] === "object" && !Object.keys(parentItem[k]).length) delete parentItem[k];
  }
}

const spaces = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Like prefilter.plier: without accents, in lowercase. */
export function fold(t) {
  return String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** « 3/2024 », « 03.2024 », « 2024-03 » → « 03.2024 »; a year alone stays the year; null otherwise. */
export function monthYear(v) {
  v = String(v ?? "").replace(/\s+/g, "");
  if (!v) return "";
  if (/^(19|20)\d\d$/.test(v)) return v;
  const m = v.match(/^(\d{1,2})[./-](\d{4})$/) || v.match(/^(\d{4})[./-](\d{1,2})$/);
  if (!m) return null;
  const [monthNumber, a] = m[2].length === 4 ? [m[1], m[2]] : [m[2], m[1]];
  return Number(monthNumber) >= 1 && Number(monthNumber) <= 12 && Number(a) >= 1900 && Number(a) <= 2100
    ? String(Number(monthNumber)).padStart(2, "0") + "." + a : null;
}

/** A saved line « a | b | c » → its cells, as many as there are columns (the last keeps the rest). */
export function rowColumns(c, line) {
  const n = c.colonnes.length || 1;
  const chunks = String(line ?? "").split("|");
  const boxes = chunks.slice(0, n - 1).concat(n > 1 ? [chunks.slice(n - 1).join("|")] : [chunks.join("|")])
    .map((x) => x.trim());
  while (boxes.length < n) boxes.push("");
  return boxes.slice(0, n);
}

/** The value of a cell as its list offers it: « anglais » → « Anglais ». */
function columnChoice(column, v) {
  if (!column.choix || !v) return v;
  return column.choix.find((o) => fold(o) === fold(v)) || v;
}

// --- Phone: « +41 79 123 45 67 » ⇄ (country, national digits) -----------------------------------------

const figures = (s) => String(s ?? "").replace(/\D/g, "");

/** The country of a saved number (longest matching dialling code), otherwise `fallback`. */
export function splitPhone(number, fallback = DEF.indicatif_defaut) {
  const raw = String(number ?? "").trim();
  const ch = figures(raw);
  if (!raw.startsWith("+") || !ch) return { pays: fallback, numero: ch };
  for (let n = 4; n >= 1; n--) {
    const countryCode = ch.slice(0, n);
    const candidates = Object.keys(DEF.indicatifs).filter((p) => DEF.indicatifs[p] === countryCode);
    if (candidates.length) {
      const countryList = candidates.includes(fallback) ? fallback : candidates.includes("US") ? "US" : candidates[0];
      return { pays: countryList, numero: ch.slice(n) };
    }
  }
  return { pays: fallback, numero: ch };
}

/** What champs.js wrote in the hidden field (« +41 79 123 45 67 »); a number without a dialling code takes that of
 *  the default country. */
export function normalizePhone(v) {
  v = spaces(v);
  if (!figures(v)) return "";
  if (v.startsWith("+")) return v;
  const national = figures(v).replace(/^0/, "");
  return "+" + DEF.indicatifs[DEF.indicatif_defaut] + " " + national;
}

// --- Values of a field, for the form ------------------------------------------------------------------

/** The value to show in field `c` (string, list, roles, lines or criteria). */
export function fieldValue(p, c) {
  if (c.type === "regles") {
    const off = new Set(read(p, "exclusions.desactivees") || []);
    return selectableIds().filter((i) => !off.has(i));
  }
  const v = read(p, c.cle);
  switch (c.type) {
    case "liste":
    case "liste_choix":
    case "cantons":
      return Array.isArray(v) ? v.map(String) : v ? String(v).split("\n").filter(Boolean) : [];
    case "lignes":
      return (Array.isArray(v) ? v : []).map((l) => rowColumns(c, l));
    case "postes":
      return normalizeRoles(Array.isArray(v) ? v : []);
    case "criteres":
      return v && typeof v === "object" ? v : {};
    case "nombre":
      return v === undefined || v === null || v === 0 ? "" : String(v);
    case "url":
      if (c.prefixe && typeof v === "string" && v.startsWith(c.prefixe)) return v.slice(c.prefixe.length);
      return v ? String(v) : "";
    default:
      return v === undefined || v === null ? "" : String(v);
  }
}

// --- From the form to the profile ---------------------------------------------------------------------

function values(f, name) {
  return f.getAll(name).flatMap((v) => String(v).split(/\r?\n/));
}

function additions(f, name, commas) {
  return values(f, name + ".ajout").flatMap((v) => v.split(commas ? /[;,]/ : /;/));
}

const jobTitle = (t) => spaces(t).slice(0, 120);

/** [{intitule, variantes}]: each job title only once, from one role to the next. */
export function normalizeRoles(v) {
  const seenItems = new Set();
  const out = [];
  for (let x of v || []) {
    x = typeof x === "string" ? { intitule: x } : { ...(x || {}) };
    const titles = [];
    for (let t of [x.intitule].concat(x.variantes || [])) {
      t = jobTitle(t);
      if (t && !seenItems.has(t.toLowerCase())) {
        seenItems.add(t.toLowerCase());
        titles.push(t);
      }
    }
    if (titles.length) out.push({ intitule: titles[0], variantes: titles.slice(1) });
  }
  return out;
}

function rolesFromForm(f, key) {
  const jobTitleList = f.getAll(key + ".intitule").map(String);
  const vars = f.getAll(key + ".variantes").map(String);
  return normalizeRoles(jobTitleList.map((i, n) => ({ intitule: i, variantes: (vars[n] || "").split(/[,;]/) })));
}

function formLines(f, c) {
  const cells = c.colonnes.map((column) => f.getAll(c.cle + "." + column.cle).map(String));
  const n = Math.max(0, ...cells.map((x) => x.length));
  const lines = [];
  for (let i = 0; i < n; i++) {
    const boxes = cells.map((column) => spaces(column[i] || "").replace(/\|/g, "/"));
    if (!boxes.some(Boolean)) continue;
    if (!boxes[0]) throw new InvalidProfile(`${c.libelle} : une ligne n'a pas de ${c.colonnes[0].libelle.toLowerCase()}`);
    c.colonnes.forEach((column, j) => {
      if (column.cle === "date" && boxes[j]) {
        const d = monthYear(boxes[j]);
        if (d === null) throw new InvalidProfile(`${c.libelle} : « ${boxes[j]} » n'est pas une date MM.AAAA`);
        boxes[j] = d;
      } else {
        boxes[j] = columnChoice(column, boxes[j]);
      }
    });
    while (boxes.length && !boxes[boxes.length - 1]) boxes.pop();
    lines.push(boxes.join(" | "));
  }
  return lines;
}

/** The duplicate key of a CV list line: the name (the degree and its institution for education). */
function nameInList(line, key) {
  const boxes = line.split("|").map((x) => fold(x));
  return key === "dossier.formations" ? boxes.slice(0, 2).join("|") : boxes[0];
}

/** Like profil._convertir: a typed value → its saved shape. Throws InvalidProfile. */
export function convert(c, raw) {
  const t = c.type;
  if (["liste", "liste_choix", "cantons", "lignes"].includes(t)) {
    const seenItems = new Set();
    const out = [];
    for (let line of (Array.isArray(raw) ? raw : String(raw ?? "").split("\n"))) {
      line = spaces(line);
      if (c.cle === "recherche.cantons") {
        line = line.toUpperCase();
        if (line && !DEF.cantons.some(([k]) => k === line)) {
          throw new InvalidProfile(`${c.libelle} : « ${line} » n'est pas une abréviation de canton`);
        }
      }
      const key = CV_LISTS.has(c.cle) ? nameInList(line, c.cle) : line;
      if (line && !seenItems.has(key)) {
        seenItems.add(key);
        out.push(line);
      }
    }
    return out;
  }
  let v = spaces(raw);
  if (t === "nombre") {
    if (!v) return PACE_GOALS.has(c.cle) ? 0 : null;
    if (!/^\d+$/.test(v)) throw new InvalidProfile(`${c.libelle} : un nombre entier, 0 ou plus`);
    return Number(v);
  }
  if (t === "email" && v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) {
    throw new InvalidProfile(`${c.libelle} : adresse invalide`);
  }
  if (t === "tel") return normalizePhone(v);
  if (t === "choix" && v && !(c.choix || []).includes(v)) {
    throw new InvalidProfile(`${c.libelle} : choisir dans la liste`);
  }
  if (t === "url" && v && c.prefixe === LINKEDIN) {
    let ident = v.replace(/^(https?:\/\/)?([a-z]{2,3}\.)?(www\.)?linkedin\.com\//i, "");
    ident = ident.replace(/^\/?in\//, "").split("?")[0].split("#")[0].replace(/^\/+|\/+$/g, "");
    if (!/^[^\s/]+$/.test(ident)) throw new InvalidProfile(`${c.libelle} : la fin de l'adresse, par exemple prenom-nom`);
    return LINKEDIN + ident;
  }
  if (t === "url" && v && !/^https?:\/\//.test(v)) v = "https://" + v;
  return v;
}

// --- Non-negotiable criteria (profil.normaliser_criteres) --------------------------------------------

/** The `critere.<key>` fields of a form → {key: raw value}. */
export function criteriaFromForm(f) {
  const d = {};
  for (const c of DEF.criteres) {
    const name = "critere." + c.cle;
    if (c.type === "plusieurs") d[c.cle] = values(f, name);
    else if (c.type === "liste") d[c.cle] = values(f, name).concat(additions(f, name, c.virgules));
    else d[c.cle] = values(f, name)[0] ?? "";
  }
  return d;
}

// No salary amount is ever sent to the AI or saved (CLAUDE.md): a number followed by a currency, or a currency
// followed by a number, is removed from free text (like parcours.sans_montants).
const AMOUNT = /(?:\b(?:CHF|EUR|USD|Fr\.?|€|\$)\s*\d[\d'’.,\s]*(?:k\b)?)|(?:\d[\d'’.,\s]*(?:k\b)?\s*(?:CHF|EUR|USD|francs?|Fr\.|€|\$))/gi;
export function withoutAmounts(t) {
  return String(t ?? "").replace(AMOUNT, "").replace(/\s{2,}/g, " ").trim();
}

const clean = (v, n = 300) => withoutAmounts(spaces(v)).slice(0, n);

/** {key: value} validated: only the filled criteria, each in its shape. Throws InvalidProfile. */
export function normalizeCriteria(d) {
  const out = {};
  const errors = [];
  for (const c of DEF.criteres) {
    let v = (d || {})[c.cle];
    if (c.type === "un") {
      v = String(v ?? "").trim();
      if (v && !c.choix.some(([k]) => k === v)) errors.push(`${c.libelle} : choisir dans la liste`);
      else if (v) out[c.cle] = v;
    } else if (c.type === "plusieurs") {
      const seenItems = new Set((Array.isArray(v) ? v : v ? [v] : []).map(String));
      const kept = c.choix.map(([k]) => k).filter((k) => seenItems.has(k));
      if (kept.length) out[c.cle] = kept;
    } else if (c.type === "nombre") {
      v = String(v ?? "").trim();
      if (v && (!/^\d+$/.test(v) || Number(v) > 500)) errors.push(`${c.libelle} : un nombre entier`);
      else if (v) out[c.cle] = Number(v);
    } else if (c.type === "texte") {
      if ((v = clean(v))) out[c.cle] = v;
    } else {
      const items = [...new Set((Array.isArray(v) ? v : String(v ?? "").split("\n")).map((x) => clean(x, 200)))]
        .filter(Boolean).slice(0, 20);
      if (items.length) out[c.cle] = items;
    }
  }
  if ("taux_min" in out || "taux_max" in out) {
    const mini = out.taux_min;
    if (!("taux_max" in out)) out.taux_max = 100;
    if (mini === undefined) errors.push("taux d'activité : indique le minimum");
    else if (!(mini >= 10 && mini <= out.taux_max && out.taux_max <= 100)) {
      errors.push("taux d'activité : entre 10 et 100 %, le minimum avant le maximum");
    }
  }
  if (errors.length) throw new InvalidProfile(errors.join(" ; "));
  return out;
}

/** The pre-sorting rules the profile can turn off (profil._ids_au_choix). */
export function selectableIds() {
  return DEF.pretri.au_choix.flatMap(([, rs]) => rs.map((r) => r[0]));
}

// --- A whole step ------------------------------------------------------------------------------------

/** The fields of step `id`, as typed in `f`, put into a copy of `p`. Throws InvalidProfile (all the errors of the
 *  step, separated by « ; ») without changing anything. */
export function saveStep(p, id, f) {
  const e = step(id);
  if (!e) throw new InvalidProfile("étape inconnue");
  const copy = structuredClone(p || {});
  const errors = [];
  for (const c of e.champs) {
    let v;
    if (c.type === "regles") {
      const checked = new Set(f.getAll(c.cle));
      const off = selectableIds().filter((i) => !checked.has(i));
      if (off.length) put(copy, "exclusions.desactivees", off);
      else remove(copy, "exclusions.desactivees");
      continue;
    }
    try {
      if (c.type === "criteres") v = normalizeCriteria(criteriaFromForm(f));
      else if (c.type === "liste_choix") v = convert(c, values(f, c.cle).concat(additions(f, c.cle, c.virgules)));
      else if (c.type === "postes") v = rolesFromForm(f, c.cle);
      else if (c.type === "lignes") v = convert(c, formLines(f, c));
      else if (c.type === "cantons" || c.type === "liste") v = convert(c, values(f, c.cle));
      else v = convert(c, f.getAll(c.cle)[0] ?? "");
    } catch (err) {
      if (!(err instanceof InvalidProfile)) throw err;
      errors.push(err.message);
      continue;
    }
    const empty = v === "" || v === null || (Array.isArray(v) && !v.length)
      || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
    if (c.requis && empty) errors.push(`${c.libelle} : obligatoire`);
    else if (empty || (PACE_GOALS.has(c.cle) && v === 0)) remove(copy, c.cle);
    else put(copy, c.cle, v);
  }
  if (errors.length) throw new InvalidProfile(errors.join(" ; "));
  return copy;
}

/** The steps to complete: those with an empty required field. */
export function stepsToComplete(p) {
  return DEF.etapes.filter((e) => e.champs.some((c) => {
    if (!c.requis) return false;
    const v = fieldValue(p || {}, c);
    return Array.isArray(v) ? !v.length : typeof v === "object" ? !Object.keys(v).length : !v;
  })).map((e) => e.id);
}
