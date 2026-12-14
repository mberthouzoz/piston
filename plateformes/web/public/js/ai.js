// The person's AI keys: one per provider, stored encrypted in the vault (`cles_ia`), never sent to the Piston
// server. The browser calls the provider directly (the CSP in .htaccess allows only those addresses); testing a
// key asks for the list of models, which costs nothing.

function anthropicHeaders(key) {
  return {
    "x-api-key": key,
    "anthropic-version": "2023-06-01",
    // Without this header, the Anthropic API rejects calls made from a browser.
    "anthropic-dangerous-direct-browser-access": "true",
  };
}

export const PROVIDERS = [
  {
    id: "anthropic", nom: "Claude", editeur: "Anthropic", prefixe: "sk-ant-",
    ou: "https://console.anthropic.com/settings/keys",
    facturation: "https://console.anthropic.com/settings/billing",
    abonnement: "Claude Pro ou Max", econome: "un modèle Sonnet ou Haiku",
    test: (key) => ["https://api.anthropic.com/v1/models?limit=100", { headers: anthropicHeaders(key) }],
  },
  {
    id: "openai", nom: "ChatGPT", editeur: "OpenAI", prefixe: "sk-",
    ou: "https://platform.openai.com/api-keys",
    facturation: "https://platform.openai.com/settings/organization/billing/overview",
    abonnement: "ChatGPT Plus ou Pro", econome: "un modèle « mini »",
    test: (key) => ["https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } }],
  },
  {
    id: "gemini", nom: "Gemini", editeur: "Google", prefixe: "AIza",
    ou: "https://aistudio.google.com/app/apikey",
    facturation: "https://aistudio.google.com/usage",
    abonnement: "Google AI Pro", econome: "un modèle « Flash »",
    gratuit: true,
    test: (key) => ["https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      { headers: { "x-goog-api-key": key } }],
  },
  {
    id: "xai", nom: "Grok", editeur: "xAI", prefixe: "xai-",
    ou: "https://console.x.ai",
    facturation: "https://console.x.ai",
    abonnement: "SuperGrok ou X Premium", econome: "un modèle « mini » ou « fast »",
    test: (key) => ["https://api.x.ai/v1/models", { headers: { Authorization: `Bearer ${key}` } }],
  },
];

export function aiProvider(id) {
  return PROVIDERS.find((f) => f.id === id) || null;
}

/** A pasted key, cleaned: no spaces or line breaks; "" if it does not look like a key. */
export function cleanKey(raw) {
  const key = String(raw ?? "").replace(/\s+/g, "");
  return /^[A-Za-z0-9_\-.]{20,300}$/.test(key) ? key : "";
}

/** What we show of a key: its recognisable start and its last four characters. */
export function maskKey(key) {
  const c = String(key ?? "");
  if (c.length < 12) return "••••";
  const start = c.startsWith("sk-ant-") ? 7 : c.startsWith("xai-") || c.startsWith("AIza") ? 4 : 3;
  return `${c.slice(0, start)}…${c.slice(-4)}`;
}

/** The expected prefix is missing: probably another provider's key (we say so, without refusing it). */
export function suspiciousPrefix(id, key) {
  const f = aiProvider(id);
  if (!f || key.startsWith(f.prefixe)) return null;
  const other = PROVIDERS.find((x) => x.id !== id && x.prefixe !== "sk-" && key.startsWith(x.prefixe));
  return other ? other.nom : "";
}

/**
 * Tests a key with its provider. Returns { etat, detail }:
 *   "valide"      the key is accepted;
 *   "limitee"     accepted, but the provider is limiting calls (quota, credit);
 *   "refusee"     the key is unknown, revoked or without rights;
 *   "injoignable" the provider did not answer (network, blocked by the browser).
 */
export async function testKey(id, key, fetchFn = globalThis.fetch.bind(globalThis), delayMs = 15000) {
  const f = aiProvider(id);
  if (!f) throw new Error("fournisseur inconnu");
  const [address, options] = f.test(key);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), delayMs);
  let r;
  try {
    r = await fetchFn(address, {
      ...options, method: "GET", signal: stop.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    });
  } catch {
    return { etat: "injoignable", detail: 0 };
  } finally {
    clearTimeout(timer);
  }
  if (r.ok) {
    let models = [];
    try {
      models = modelsFromList(id, await r.json());
    } catch {
      models = [];
    }
    return { etat: "valide", detail: r.status, modeles: models, modele: chooseModel(id, models) };
  }
  if (r.status === 429 || r.status === 402) return { etat: "limitee", detail: r.status };
  // Google answers 400 (“API key not valid”) for a wrong key.
  if (r.status === 401 || r.status === 403 || (id === "gemini" && r.status === 400)) return { etat: "refusee", detail: r.status };
  return { etat: "injoignable", detail: r.status };
}

export const STATES = {
  valide: { puce: "B", texte: "valide" },
  limitee: { puce: "nouvelle", texte: "quota atteint" },
  refusee: { puce: "retard", texte: "refusée" },
  injoignable: { puce: "nouvelle", texte: "non vérifiée" },
};

// --- Models ----------------------------------------------------------------------------------------------- The
// list comes from the provider, when the key is tested: nothing is hard-coded here that would age as new models
// come out.

// A model to leave out: one of its segments (separated by “-”) says so, or it carries a date (frozen version).
const EXCLUDED_SEGMENTS = new Set(["mini", "nano", "audio", "realtime", "image", "imagine", "vision", "search", "transcribe",
  "tts", "embed", "embedding", "moderation", "instruct", "codex", "live", "lite", "learnlm", "gemma", "aqa"]);
const excluded = (x) => x.split("-").some((s) => EXCLUDED_SEGMENTS.has(s)) || /-\d{4}-\d{2}-\d{2}$|-\d{8}$/.test(x);

/** The chat models named in the /models response, newest first. */
export function modelsFromList(id, json) {
  let ids = [];
  if (id === "gemini") {
    ids = (json.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""));
  } else {
    ids = (json.data || []).map((m) => String(m.id || ""));
  }
  ids = ids.filter((x) => /^[\w.\-]{3,80}$/.test(x));
  const guard = {
    anthropic: (x) => x.startsWith("claude-"),
    openai: (x) => /^(gpt-\d|o\d)/.test(x) && !excluded(x),
    gemini: (x) => x.startsWith("gemini-") && !excluded(x),
    xai: (x) => x.startsWith("grok-") && !excluded(x),
  }[id] || (() => true);
  const seenItems = [...new Set(ids.filter(guard))];
  if (id !== "anthropic") seenItems.sort((a, b) => version(b) - version(a) || a.localeCompare(b));
  return seenItems.slice(0, 40);
}

function version(x) {
  const m = x.match(/(\d+(?:[.\-]\d+)?)/);
  return m ? Number(m[1].replace("-", ".")) : 0;
}

/** The default model: the most capable one in the list. */
export function chooseModel(id, models) {
  if (!models.length) return "";
  const by = {
    anthropic: [/^claude-opus-5-5$/, /^claude-opus/, /^claude-sonnet/],
    openai: [/^gpt-\d+(\.\d+)?$/, /^gpt-\d/, /^o\d/],
    gemini: [/^gemini-[\d.]+-pro$/, /pro/, /flash/],
    xai: [/^grok-\d+(\.\d+)?$/, /^grok-\d/],
  }[id] || [];
  for (const pattern of by) {
    const x = models.find((m) => pattern.test(m));
    if (x) return x;
  }
  return models[0];
}

// --- Call -------------------------------------------------------------------------------------------------

export class AiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.code = code;     // cle, credit, quota, modele, refus, reseau, format, fournisseur
    this.statut = status;
  }
}

/** The first JSON object in a text: as is, inside a ``` block or between braces (moteur/fournisseurs.json_dans). */
export function jsonIn(text) {
  text = String(text || "").trim();
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const attempts = (m ? [m[1]] : []).concat([text, text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)]);
  for (const e of attempts) {
    try {
      return JSON.parse(e);
    } catch {
      // next attempt
    }
  }
  return null;
}

/** The schema without what Gemini cannot read. */
function forGemini(s) {
  if (Array.isArray(s)) return s.map(forGemini);
  if (!s || typeof s !== "object") return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) if (k !== "additionalProperties") out[k] = forGemini(v);
  return out;
}

const JSON_PROMPT = "\n\nRéponds uniquement par un objet JSON conforme au schéma demandé, sans texte autour.";

function request(id, key, model, t, withSchema) {
  const schema = t.schema;
  if (id === "anthropic") {
    const system = [{ type: "text", text: t.consigne }];
    if (t.contexte) system.push({ type: "text", text: t.contexte, cache_control: { type: "ephemeral" } });
    const body = { model: model, max_tokens: t.max || 32000, system, messages: [{ role: "user", content: t.message }] };
    // The second attempt, after the shape was rejected (400), sends only the essentials: an older model does not
    // know the schema, the effort or the server-side fallback, and rejects them.
    if (withSchema) {
      body.output_config = { effort: t.effort || "high", format: { type: "json_schema", schema } };
      if (/^claude-(opus-5|sonnet-5-5|fable)/.test(model)) body.fallbacks = "default";
    } else {
      system[0].text += JSON_PROMPT;
      body.max_tokens = Math.min(body.max_tokens, 8192);
    }
    const headers = { ...anthropicHeaders(key), "content-type": "application/json" };
    if (body.fallbacks) headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    return ["https://api.anthropic.com/v1/messages", headers, body];
  }
  if (id === "gemini") {
    const body = {
      systemInstruction: { parts: [{ text: t.consigne + (t.contexte ? "\n\n" + t.contexte : "") + (withSchema ? "" : JSON_PROMPT) }] },
      contents: [{ role: "user", parts: [{ text: t.message }] }],
      generationConfig: { responseMimeType: "application/json" },
    };
    if (withSchema) body.generationConfig.responseJsonSchema = forGemini(schema);
    return [`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { "x-goog-api-key": key, "content-type": "application/json" }, body];
  }
  const base = id === "openai" ? "https://api.openai.com/v1" : "https://api.x.ai/v1";
  const body = {
    model: model,
    messages: [
      { role: "system", content: t.consigne + (t.contexte ? "\n\n" + t.contexte : "") + (withSchema ? "" : JSON_PROMPT) },
      { role: "user", content: t.message },
    ],
  };
  body.response_format = withSchema
    ? { type: "json_schema", json_schema: { name: "reponse", strict: true, schema } }
    : { type: "json_object" };
  return [`${base}/chat/completions`, { Authorization: `Bearer ${key}`, "content-type": "application/json" }, body];
}

function readResponse(id, json) {
  if (id === "anthropic") {
    if (json.stop_reason === "refusal") throw new AiError("refus", "L'IA a refusé cette tâche.");
    const text = (json.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    const u = json.usage || {};
    return { texte: text, entree: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
      sortie: u.output_tokens || 0, modele: json.model, coupe: json.stop_reason === "max_tokens" };
  }
  if (id === "gemini") {
    const c = (json.candidates || [])[0] || {};
    if (!c.content && (c.finishReason === "SAFETY" || (json.promptFeedback || {}).blockReason)) {
      throw new AiError("refus", "L'IA a refusé cette tâche.");
    }
    const text = ((c.content || {}).parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
    const u = json.usageMetadata || {};
    return { texte: text, entree: u.promptTokenCount || 0, sortie: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
      modele: json.modelVersion, coupe: c.finishReason === "MAX_TOKENS" };
  }
  const c = (json.choices || [])[0] || {};
  const m = c.message || {};
  if (m.refusal) throw new AiError("refus", "L'IA a refusé cette tâche.");
  const u = json.usage || {};
  return { texte: m.content || "", entree: u.prompt_tokens || 0, sortie: u.completion_tokens || 0, modele: json.model,
    coupe: c.finish_reason === "length" };
}

/** The provider's error message (all of them return { error: { message } }), short and without the key. */
async function providerMessage(r, key) {
  let m = "";
  try {
    const j = await r.json();
    m = String((j && j.error && (j.error.message || j.error)) || (Array.isArray(j) && j[0] && j[0].error && j[0].error.message) || "");
  } catch {
    // unreadable body: no details
  }
  if (key) m = m.split(key).join("…");
  return m.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** Credit exhausted: Anthropic answers 400, OpenAI and xAI 429 or 403 with these words. */
const NO_CREDIT = /credit balance|insufficient[_ ]quota|billing|exceeded your current quota|spending limit|credits/i;

/** A task handed to the provider `id`, with the person's key. `t`: { consigne, contexte, message, schema (strict
 *  JSON Schema), effort, max }. Returns { objet, entree, sortie, modele }. If the provider rejects the schema
 *  (400), the task is sent once more without it, with the shape described in the prompt. */
export async function callAi(id, key, model, t, fetchFn = globalThis.fetch.bind(globalThis), delayMs = 600000) {
  if (!aiProvider(id)) throw new AiError("cle", "Fournisseur d'IA inconnu.");
  if (!model) throw new AiError("cle", "Aucun modèle choisi : teste ta clé dans « Clés d'IA ».");
  let last = "";
  for (const withSchema of [true, false]) {
    const [address, headers, body] = request(id, key, model, t, withSchema);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), delayMs);
    let r;
    try {
      r = await fetchFn(address, {
        method: "POST", headers: headers, body: JSON.stringify(body), signal: stop.signal,
        credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
      });
    } catch {
      throw new AiError("reseau", `${aiProvider(id).editeur} n'a pas répondu. Vérifie ta connexion, puis réessaie.`);
    } finally {
      clearTimeout(timer);
    }
    const editor = aiProvider(id).editeur;
    if (!r.ok) {
      const detail = await providerMessage(r, key);
      if (NO_CREDIT.test(detail)) {
        throw new AiError("credit", `Ton compte ${editor} n'a pas de crédit d'API : ajoutes-en sur son site (facturation), puis réessaie. Un abonnement comme Claude Pro ou ChatGPT Plus ne le comprend pas.`, r.status);
      }
      if (r.status === 400 && withSchema) {
        last = detail;
        continue;
      }
      if (r.status === 401 || r.status === 403 || (id === "gemini" && r.status === 400 && /api key/i.test(detail))) {
        throw new AiError("cle", `${editor} refuse ta clé : remplace-la dans « Clés d'IA ».`, r.status);
      }
      if (r.status === 429 || r.status === 402 || r.status === 529 || r.status === 503) {
        throw new AiError("quota", `${editor} limite les appels (quota ou surcharge) : réessaie dans quelques minutes.`, r.status);
      }
      if (r.status === 404 || /model/i.test(detail) && /not.?found|does not exist|invalid/i.test(detail)) {
        throw new AiError("modele", `${editor} ne connaît pas le modèle « ${model} » pour ta clé : choisis-en un autre dans « Clés d'IA ».`, r.status);
      }
      throw new AiError("fournisseur", `${editor} a répondu par une erreur (${r.status})${detail ? ` : « ${detail} »` : ""}.`, r.status);
    }
    const readValue = readResponse(id, await r.json());
    const object = jsonIn(readValue.texte);
    if (!object || typeof object !== "object") {
      throw new AiError("format", readValue.coupe ? "La réponse de l'IA a été coupée avant la fin : réessaie." : "La réponse de l'IA n'a pas la forme attendue : réessaie.");
    }
    return { objet: object, entree: readValue.entree, sortie: readValue.sortie, modele: readValue.modele || model };
  }
  throw new AiError("fournisseur", `${aiProvider(id).editeur} refuse la forme de la demande${last ? ` : « ${last} »` : ""}.`, 400);
}
