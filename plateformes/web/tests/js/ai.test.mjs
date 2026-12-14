// AI keys: cleaning, masking, and testing with the provider (simulated fetch: no network call).
import { test } from "node:test";
import assert from "node:assert/strict";

import { PROVIDERS, maskKey, cleanKey, suspiciousPrefix, testKey } from "../../public/js/ai.js";

const response = (status) => async () => new Response("{}", { status });

test("quatre fournisseurs, chacun avec l'adresse de création de clé", () => {
  assert.deepEqual(PROVIDERS.map((f) => f.id), ["anthropic", "openai", "gemini", "xai"]);
  for (const f of PROVIDERS) assert.match(f.ou, /^https:\/\//);
});

test("une clé collée est nettoyée ; ce qui n'en a pas l'air est refusé", () => {
  assert.equal(cleanKey("  sk-ant-api03-abc\n" + "d".repeat(30) + " "), "sk-ant-api03-abc" + "d".repeat(30));
  assert.equal(cleanKey("court"), "");
  assert.equal(cleanKey("<script>alert(1)</script>" + "x".repeat(20)), "");
  assert.equal(cleanKey(null), "");
});

test("le masque ne montre que le début reconnaissable et les quatre derniers caractères", () => {
  const key = "sk-ant-api03-" + "s".repeat(40) + "WXYZ";
  assert.equal(maskKey(key), "sk-ant-…WXYZ");
  assert.ok(!maskKey(key).includes("ssss"));
  assert.equal(maskKey("abc"), "••••");
});

test("une clé d'un autre fournisseur est reconnue à son préfixe", () => {
  assert.equal(suspiciousPrefix("anthropic", "xai-" + "a".repeat(30)), "Grok");
  assert.equal(suspiciousPrefix("openai", "sk-proj-" + "a".repeat(30)), null);
  assert.equal(suspiciousPrefix("gemini", "inconnu" + "a".repeat(30)), "");
});

test("le test d'une clé distingue valide, quota, refus et fournisseur injoignable", async () => {
  const key = "sk-ant-" + "k".repeat(40);
  assert.equal((await testKey("anthropic", key, response(200))).etat, "valide");
  assert.equal((await testKey("anthropic", key, response(429))).etat, "limitee");
  assert.equal((await testKey("openai", key, response(401))).etat, "refusee");
  assert.equal((await testKey("gemini", key, response(400))).etat, "refusee");
  assert.equal((await testKey("xai", key, response(500))).etat, "injoignable");
  assert.equal((await testKey("xai", key, async () => { throw new TypeError("Failed to fetch"); })).etat, "injoignable");
  await assert.rejects(() => testKey("inconnu", key, response(200)));
});

test("l'appel part vers le seul fournisseur, sans cookie, avec la clé dans son en-tête", async () => {
  const seenItems = [];
  const spy = async (url, options) => { seenItems.push([url, options]); return new Response("{}", { status: 200 }); };
  await testKey("anthropic", "sk-ant-CLE", spy);
  await testKey("openai", "sk-CLE", spy);
  await testKey("gemini", "AIzaCLE", spy);
  const [[u1, o1], [u2, o2], [u3, o3]] = seenItems;
  assert.equal(new URL(u1).host, "api.anthropic.com");
  assert.equal(o1.headers["x-api-key"], "sk-ant-CLE");
  assert.equal(o1.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(o1.credentials, "omit");
  assert.equal(new URL(u2).host, "api.openai.com");
  assert.equal(o2.headers.Authorization, "Bearer sk-CLE");
  assert.equal(new URL(u3).host, "generativelanguage.googleapis.com");
  assert.ok(!u3.includes("AIzaCLE"), "la clé Gemini ne va pas dans l'adresse");
  assert.equal(o3.headers["x-goog-api-key"], "AIzaCLE");
});

test("un fournisseur qui ne répond pas est abandonné après le délai", async () => {
  const slow = (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("abort"))));
  assert.equal((await testKey("openai", "sk-x", slow, 20)).etat, "injoignable");
});
