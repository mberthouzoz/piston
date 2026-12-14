// The only way to the AI, like moteur.Protege in the desktop app: the task leaves redacted (contact details
// replaced by tags, redactor.js), with the person's key, to the provider they chose; the answer comes back with
// the values restored, reshaped to its schema, and the tokens are recorded (Consommation).

import { callAi, AiError, aiProvider } from "./ai.js";
import { build, prompt as privacyPrompt } from "./redactor.js";

export class EngineError extends Error {}

const MAX_USAGE_ENTRIES = 500;

/** The chosen provider and its key; throws EngineError if nothing is ready. */
export function chosenEngine(data) {
  const id = (data.ia || {}).fournisseur;
  const k = id && (data.cles_ia || {})[id];
  if (!k || !k.cle) throw new EngineError("Ajoute d'abord une clé d'IA dans « Clés d'IA ».");
  return { id, cle: k.cle, modele: k.modele || "", nom: aiProvider(id).nom };
}

export function ready(data) {
  try {
    chosenEngine(data);
    return true;
  } catch {
    return false;
  }
}

/** A value put back into the shape of the schema: missing field → its empty value; list element outside the schema
 *  → removed. */
export function conform(schema, v) {
  if (!schema) return v;
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (schema.enum) {
    if (schema.enum.includes(v)) return v;
    return schema.enum.includes("") ? "" : undefined;
  }
  switch (type) {
    case "string":
      return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
    case "integer":
    case "number": {
      const n = typeof v === "number" ? v : Number(String(v ?? "").replace(",", "."));
      if (!Number.isFinite(n)) return schema.minimum ?? 0;
      const k = type === "integer" ? Math.round(n) : n;
      return Math.min(schema.maximum ?? Infinity, Math.max(schema.minimum ?? -Infinity, k));
    }
    case "boolean":
      return v === true || v === "true";
    case "array":
      return (Array.isArray(v) ? v : []).map((x) => conform(schema.items, x)).filter((x) => x !== undefined);
    case "object": {
      if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
      const out = {};
      for (const [k, s] of Object.entries(schema.properties || {})) {
        const x = conform(s, v[k]);
        if (x === undefined) return undefined;
        out[k] = x;
      }
      return out;
    }
    default:
      return v;
  }
}

/** Records the tokens of a call in the vault (section « consommation »), the oldest ones forgotten beyond 500. */
export function rate(data, task, id, r) {
  const list = data.consommation || (data.consommation = []);
  list.push({ le: new Date().toISOString(), tache: task, fournisseur: id, modele: r.modele, entree: r.entree, sortie: r.sortie });
  if (list.length > MAX_USAGE_ENTRIES) list.splice(0, list.length - MAX_USAGE_ENTRIES);
}

/** Runs a task: { nom, consigne, contexte, message, schema, effort, masquer = true }. Returns { objet, entree,
 *  sortie, modele, fournisseur }. `callFn` is replaced in tests. Writes nothing to the vault: the caller records
 *  the usage (`rate`) along with what it saves. */
export async function execute(data, t, callFn = callAi) {
  const m = chosenEngine(data);
  let { consigne: prompt, contexte: context = "", message } = t;
  let redactor = null;
  if (t.redact !== false) {
    redactor = build((data.profil || {}).identite || {}, context).copy();
    prompt = redactor.redact(prompt, { contexte: true });
    context = redactor.redact(context, { contexte: true, neutraliser: true });
    const tags = redactor.tagsIn(prompt + "\n" + context);
    if (tags.length) prompt += "\n\n" + privacyPrompt(tags);
    message = redactor.redact(message, { neutraliser: true });
  }
  let r;
  try {
    r = await callFn(m.id, m.cle, m.modele, { ...t, consigne: prompt, contexte: context, message });
  } catch (e) {
    if (e instanceof AiError) throw new EngineError(e.message);
    throw e;
  }
  let object = redactor ? redactor.restoreObject(r.objet) : r.objet;
  object = conform(t.schema, object);
  if (object === undefined) throw new EngineError("La réponse de l'IA n'a pas la forme attendue : réessaie.");
  return { ...r, objet: object, fournisseur: m.id };
}
