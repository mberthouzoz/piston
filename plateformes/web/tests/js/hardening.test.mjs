// The fixes of the security audit, browser side.
import { test } from "node:test";
import assert from "node:assert/strict";

import { checkPassword, deriveFromPassword, newDerivation } from "../../public/js/crypto.js";
import { recordActivity, recentActivity } from "../../public/js/session_resume.js";

test("mots de passe devinables refusés, phrases acceptées", () => {
  for (const p of ["aaaaaaaaaaaa", "abababababab", "abcdefabcdef", "123456789012", "abcdefghijkl", "motdepasse123!", "Password2026!"]) {
    assert.throws(() => checkPassword(p), (e) => e.code === "mot_de_passe_faible", p);
  }
  assert.throws(() => checkPassword("jeanne.doe2026", "jeanne.doe"), (e) => e.code === "mot_de_passe_faible");
  for (const p of ["une phrase assez longue", "douze carac.", "mot de passe de la montagne"]) checkPassword(p, "jeanne.doe");
});

test("le serveur ne peut pas demander une dérivation plus faible", async () => {
  const weak = { ...newDerivation(), iterations: 100000 };
  await assert.rejects(deriveFromPassword("une phrase assez longue", weak), (e) => e.code === "derivation_inconnue");
});

test("activité partagée entre onglets : la session n'est fermée que si aucun n'a servi", () => {
  const m = new Map();
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  const half = 30 * 60 * 1000;
  assert.equal(recentActivity(half, storage, 0), false, "aucune activité connue");
  recordActivity(storage, 1_000_000);
  assert.equal(recentActivity(half, storage, 1_000_000 + 60_000), true, "un autre onglet vient de servir");
  assert.equal(recentActivity(half, storage, 1_000_000 + half), false, "inactif depuis 30 minutes");
  assert.equal(recentActivity(half, null, 0), false, "stockage interdit");
});
