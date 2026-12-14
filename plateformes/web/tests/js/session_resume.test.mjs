// Reloading the page: the vault key is recovered without ever being written in plain text, and only in time.
import { test } from "node:test";
import assert from "node:assert/strict";

import { SessionResume } from "../../public/js/session_resume.js";
import { Session } from "../../public/js/vault.js";

function storageArea() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
function repository() {
  const m = new Map();
  return { read: async (id) => m.get(id), write: async (id, v) => m.set(id, v), erase: async (id) => m.delete(id), allItems: async () => [...m], m };
}

test("garder puis lire : même clé ; rien en clair ; clé d'onglet non exportable", async () => {
  const st = storageArea();
  const dp = repository();
  const r = new SessionResume({ stockage: st, depot: dp });
  const key = crypto.getRandomValues(new Uint8Array(32));
  assert.equal(await r.keep("ami.test", key), true);
  const raw = [...st.m.values()].join("");
  assert.ok(!raw.includes(btoa(String.fromCharCode(...key))), "la clé n'est pas en clair dans sessionStorage");
  const [[, row]] = [...dp.m];
  assert.equal(row.cle.extractable, false);
  const readValue = await r.read();
  assert.equal(readValue.identifiant, "ami.test");
  assert.deepEqual([...readValue.cleBrute], [...key]);
});

test("expirée, sans clé d'onglet, ou falsifiée : rien, et tout est effacé", async () => {
  let t = 1000;
  const st = storageArea();
  const dp = repository();
  const r = new SessionResume({ stockage: st, depot: dp, dureeMs: 100, maintenant: () => t });
  await r.keep("ami.test", new Uint8Array(32));
  t = 1050;
  r.extend();
  t = 1120;
  assert.ok(await r.read(), "prolongée par l'activité");
  t = 1300;
  assert.equal(await r.read(), null);
  assert.equal(st.m.size, 0);
  assert.equal(dp.m.size, 0);

  await r.keep("ami.test", new Uint8Array(32));
  const e = JSON.parse(st.getItem("piston-reprise"));
  st.setItem("piston-reprise", JSON.stringify({ ...e, identifiant: "autre" }));
  assert.equal(await r.read(), null, "lié au pseudonyme");

  await r.keep("ami.test", new Uint8Array(32));
  dp.m.clear();
  assert.equal(await r.read(), null, "sessionStorage seul ne suffit pas");
  assert.equal(await new SessionResume({ stockage: null, depot: null }).read(), null);
});

test("Session.reprendre : seulement si la session du serveur est ouverte pour le même pseudonyme", async () => {
  const st = storageArea();
  const r = new SessionResume({ stockage: st, depot: repository() });
  const key = crypto.getRandomValues(new Uint8Array(32));
  const api = (state) => async (m, path) => (path === "/session" ? state : { version: 0, contenu: null });
  await r.keep("ami.test", key);
  const s = await Session.resume(api({ ouverte: true, identifiant: "ami.test" }), r);
  assert.ok(s.isOpen);
  assert.equal(s.username, "ami.test");
  await r.keep("ami.test", key);
  assert.equal(await Session.resume(api({ ouverte: false }), r), null);
  assert.equal(st.m.size, 0, "session close : reprise effacée");
  await r.keep("ami.test", key);
  assert.equal(await Session.resume(api({ ouverte: true, identifiant: "autre" }), r), null);
  await r.keep("ami.test", key);
  assert.equal(await Session.resume(api({ ouverte: true, identifiant: "ami.test", recuperation: true }), r), null);
});
