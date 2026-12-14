// The way to the AI: call by provider (simulated fetch), redaction, reshaping, usage.
import { test } from "node:test";
import assert from "node:assert/strict";

import { callAi, chooseModel, AiError, jsonIn, modelsFromList } from "../../public/js/ai.js";
import { conform, execute, EngineError, rate } from "../../public/js/engine.js";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const SCHEMA = { type: "object", properties: { note: { type: "integer", minimum: 0, maximum: 100 }, mots: { type: "array", items: { type: "string" } } },
  required: ["note", "mots"], additionalProperties: false };
const T = { consigne: "Consigne", contexte: "Contexte", message: "Message", schema: SCHEMA };

test("les modèles de la liste du fournisseur, et le plus capable choisi par défaut", () => {
  const a = modelsFromList("anthropic", { data: [{ id: "claude-sonnet-5-5" }, { id: "claude-opus-5-5" }, { id: "claude-haiku-5-5" }] });
  assert.equal(chooseModel("anthropic", a), "claude-opus-5-5");
  const o = modelsFromList("openai", { data: [{ id: "gpt-4o" }, { id: "gpt-5" }, { id: "gpt-5-mini" }, { id: "text-embedding-3" }, { id: "gpt-5-2025-08-07" }] });
  assert.deepEqual(o, ["gpt-5", "gpt-4o"]);
  assert.equal(chooseModel("openai", o), "gpt-5");
  const g = modelsFromList("gemini", { models: [
    { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
    { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] },
    { name: "models/embedding-001", supportedGenerationMethods: ["embedContent"] }] });
  assert.equal(chooseModel("gemini", g), "gemini-2.5-pro");
  assert.equal(chooseModel("xai", []), "");
});

test("Anthropic : en-têtes du navigateur, schéma imposé, contexte en cache, jetons comptés", async () => {
  let seen;
  const r = await callAi("anthropic", "sk-ant-x", "claude-opus-5-5", T, async (url, init) => {
    seen = { url, init, corps: JSON.parse(init.body) };
    return json({ model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"note": 72, "mots": ["a"]}' }],
      usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 } });
  });
  assert.equal(seen.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen.init.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(seen.init.credentials, "omit");
  assert.deepEqual(seen.corps.output_config.format, { type: "json_schema", schema: SCHEMA });
  assert.equal(seen.corps.system[1].cache_control.type, "ephemeral");
  assert.equal(seen.corps.fallbacks, "default");
  assert.deepEqual(r, { objet: { note: 72, mots: ["a"] }, entree: 15, sortie: 7, modele: "claude-opus-5-5" });
});

test("OpenAI, Gemini et Grok : la forme de leur API", async () => {
  const calls = [];
  const f = async (url, init) => {
    calls.push([url, JSON.parse(init.body), init.headers]);
    if (url.includes("googleapis")) return json({ candidates: [{ content: { parts: [{ text: "réflexion", thought: true }, { text: '{"note":1,"mots":[]}' }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2 } });
    return json({ model: "m", choices: [{ message: { content: '```json\n{"note":2,"mots":[]}\n```' }, finish_reason: "stop" }], usage: { prompt_tokens: 4, completion_tokens: 1 } });
  };
  assert.equal((await callAi("openai", "sk-x", "gpt-5", T, f)).objet.note, 2);
  assert.equal((await callAi("gemini", "AIza", "gemini-2.5-pro", T, f)).objet.note, 1);
  assert.equal((await callAi("xai", "xai-x", "grok-4", T, f)).objet.note, 2);
  assert.equal(calls[0][0], "https://api.openai.com/v1/chat/completions");
  assert.equal(calls[0][1].response_format.json_schema.strict, true);
  assert.match(calls[1][0], /models\/gemini-2\.5-pro:generateContent$/);
  assert.equal(calls[1][2]["x-goog-api-key"], "AIza");
  assert.ok(!JSON.stringify(calls[1][1].generationConfig.responseJsonSchema).includes("additionalProperties"));
  assert.equal(calls[2][0], "https://api.x.ai/v1/chat/completions");
});

test("un schéma refusé (400) : la tâche repart une fois sans lui", async () => {
  const body = [];
  const r = await callAi("xai", "xai-x", "grok-4", T, async (u, init) => {
    body.push(JSON.parse(init.body));
    return body.length === 1 ? json({ error: "schema" }, 400) : json({ choices: [{ message: { content: '{"note":5,"mots":[]}' } }] });
  });
  assert.equal(r.objet.note, 5);
  assert.equal(body[1].response_format.type, "json_object");
});

test("clé refusée, quota, refus, réseau et réponse coupée : des erreurs dites en clair", async () => {
  const attempt = (f) => callAi("anthropic", "k", "claude-opus-5-5", T, f).then(() => null, (e) => e);
  assert.equal((await attempt(async () => json({}, 401))).code, "cle");
  assert.equal((await attempt(async () => json({}, 429))).code, "quota");
  assert.equal((await attempt(async () => json({ stop_reason: "refusal", content: [] }))).code, "refus");
  assert.equal((await attempt(async () => { throw new TypeError("Failed to fetch"); })).code, "reseau");
  const cut = await attempt(async () => json({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"note": 1' }] }));
  assert.equal(cut.code, "format");
  assert.match(cut.message, /coupée/);
  assert.ok((await attempt(async () => json({}, 500))) instanceof AiError);
  await assert.rejects(callAi("anthropic", "k", "", T, async () => json({})), /Aucun modèle/);
});

test("erreurs du fournisseur : crédit épuisé, modèle inconnu, message rendu sans la clé ; second essai réduit", async () => {
  const attempt = (f, id = "anthropic") => callAi(id, "sk-ant-secret", "claude-opus-5-5", T, f).then(() => null, (e) => e);
  let n = 0;
  const credit = await attempt(async () => {
    n++;
    return json({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, 400);
  });
  assert.equal(credit.code, "credit");
  assert.equal(n, 1, "pas de second essai inutile");
  assert.match(credit.message, /n'a pas de crédit d'API.*Claude Pro/);
  assert.equal((await attempt(async () => json({ error: { message: "model: claude-x not found" } }, 404))).code, "modele");
  const other = await attempt(async () => json({ error: { message: "max_tokens: too large for sk-ant-secret" } }, 400));
  assert.equal(other.code, "fournisseur");
  assert.match(other.message, /erreur \(400\) : « max_tokens: too large for … »/);
  assert.doesNotMatch(other.message, /secret/);
  assert.equal((await attempt(async () => json({ error: { code: "insufficient_quota", message: "You exceeded your current quota" } }, 429), "openai")).code, "credit");
  const body = [];
  await callAi("anthropic", "k", "claude-opus-5-5", T, async (u, init) => {
    body.push(JSON.parse(init.body));
    return body.length === 1 ? json({ error: { message: "output_config: unsupported" } }, 400)
      : json({ content: [{ type: "text", text: '{"note":1,"mots":[]}' }], usage: {} });
  });
  assert.ok(body[0].output_config && body[0].fallbacks);
  assert.equal(body[1].output_config, undefined);
  assert.equal(body[1].fallbacks, undefined);
  assert.equal(body[1].max_tokens, 8192);
});

test("jsonDans lit un objet nu, dans un bloc ou entouré de texte", () => {
  assert.deepEqual(jsonIn('{"a":1}'), { a: 1 });
  assert.deepEqual(jsonIn("Voici :\n```json\n{\"a\":2}\n```"), { a: 2 });
  assert.deepEqual(jsonIn('Bien sûr. {"a":3} Voilà.'), { a: 3 });
  assert.equal(jsonIn("rien"), null);
});

test("conformer remet la réponse à la forme du schéma", () => {
  assert.deepEqual(conform(SCHEMA, { note: "130", mots: ["x", 3] }), { note: 100, mots: ["x", "3"] });
  assert.deepEqual(conform(SCHEMA, { note: null }), { note: 0, mots: [] });
  assert.equal(conform(SCHEMA, "texte"), undefined);
  const s = { type: "object", properties: { l: { type: "array", items: { type: "object", properties: { g: { type: "string", enum: ["a", "b"] } } } } } };
  assert.deepEqual(conform(s, { l: [{ g: "a" }, { g: "z" }] }), { l: [{ g: "a" }]});
});

test("executer masque les coordonnées à l'aller et les rend au retour", async () => {
  const data = { ia: { fournisseur: "anthropic" }, cles_ia: { anthropic: { cle: "sk-ant-x", modele: "claude-opus-5-5" } },
    profil: { identite: { prenom: "Camille", nom: "Exemple", email: "camille@exemple.ch" } } };
  let received;
  const r = await execute(data, { nom: "t", consigne: "Écris pour Camille Exemple.", contexte: "Contact : camille@exemple.ch", message: "Go",
    schema: { type: "object", properties: { lettre: { type: "string" } } } }, async (id, key, model, t) => {
    received = t;
    return { objet: { lettre: "Signé {NOM_COMPLET}, {EMAIL}" }, entree: 1, sortie: 1, modele: model };
  });
  assert.ok(!JSON.stringify(received).includes("Camille") && !JSON.stringify(received).includes("camille@"));
  assert.match(received.consigne, /Confidentialité/);
  assert.equal(r.objet.lettre, "Signé Camille Exemple, camille@exemple.ch");
  rate(data, "t", r.fournisseur, r);
  assert.equal(data.consommation.length, 1);
  assert.equal(data.consommation[0].fournisseur, "anthropic");
});

test("sans clé, le moteur le dit ; une erreur du fournisseur devient MoteurImpossible", async () => {
  await assert.rejects(execute({}, T), EngineError);
  const d = { ia: { fournisseur: "openai" }, cles_ia: { openai: { cle: "sk-x", modele: "gpt-5" } } };
  await assert.rejects(execute(d, T, async () => { throw new AiError("quota", "limite"); }), (e) => e instanceof EngineError && e.message === "limite");
});
