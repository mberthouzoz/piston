// Encryption tests (node --test plateformes/web/tests/js): no network, no dependency.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  randomBytes, encryptVault, decryptVault, fromB64url, deriveKeys, deriveFromPassword,
  wrap, CryptoError, formatRecoveryKey, importVaultKey, readRecoveryKey,
  newDerivation, unwrap, checkPassword, toB64url,
} from "../../public/js/crypto.js";

// Lighter derivation for the tests (the allowed minimum): the real one does 600,000 iterations.
const fastDerivation = () => ({ ...newDerivation(), iterations: 100000 });

test("base64url : aller-retour, sans « + / = », refus des formats faux", () => {
  for (const n of [0, 1, 2, 3, 16, 32, 65536]) {
    const o = randomBytes(n);
    const t = toB64url(o);
    assert.match(t, /^[A-Za-z0-9_-]*$/);
    assert.deepEqual(fromB64url(t), o);
  }
  for (const fake of ["a+b", "a/b", "ab=", "a", null, 42]) {
    assert.throws(() => fromB64url(fake), CryptoError, String(fake));
  }
});

test("la clé d'accès : 32 octets en base64url, stable pour un même mot de passe et un même sel", async () => {
  const d = fastDerivation();
  const a = await deriveFromPassword("une phrase assez longue", d);
  const b = await deriveFromPassword("une phrase assez longue", d);
  assert.match(a.acces, /^[A-Za-z0-9_-]{43}$/, "le format attendu par le serveur");
  assert.equal(a.acces, b.acces);
  assert.notEqual(a.acces, (await deriveFromPassword("une phrase assez longuE", d)).acces);
  assert.notEqual(a.acces, (await deriveFromPassword("une phrase assez longue", fastDerivation())).acces, "autre sel");
});

test("Unicode : un même mot de passe saisi composé ou décomposé donne la même clé", async () => {
  const d = fastDerivation();
  const composed = await deriveFromPassword("café crème brûlée", d);
  const split = await deriveFromPassword("café crème brûlée", d);
  assert.equal(composed.acces, split.acces);
});

test("la clé d'enveloppe ne peut pas sortir du navigateur", async () => {
  const { enveloppe: wrappingKey } = await deriveKeys(randomBytes(32));
  assert.equal(wrappingKey.extractable, false);
  await assert.rejects(globalThis.crypto.subtle.exportKey("raw", wrappingKey));
});

test("dérivations refusées : algorithme inconnu, itérations trop faibles, sel absent", async () => {
  for (const d of [
    { algo: "MD5", iterations: 600000, sel: toB64url(randomBytes(16)) },
    { algo: "PBKDF2-SHA256", iterations: 1000, sel: toB64url(randomBytes(16)) },
    { algo: "PBKDF2-SHA256", iterations: 600000 },
    null,
  ]) {
    await assert.rejects(deriveFromPassword("une phrase assez longue", d), CryptoError);
  }
});

test("mot de passe : 12 caractères au moins (comptés en caractères, pas en octets)", () => {
  assert.throws(() => checkPassword("court"), CryptoError);
  assert.throws(() => checkPassword(""), CryptoError);
  checkPassword("douze carac.");
  checkPassword("éééééééééééé");
  assert.throws(() => checkPassword("ééééééééééé"), CryptoError);
});

test("enveloppe : s'ouvre avec la bonne clé et le bon contexte seulement", async () => {
  const k1 = (await deriveKeys(randomBytes(32))).enveloppe;
  const k2 = (await deriveKeys(randomBytes(32))).enveloppe;
  const secret = randomBytes(32);
  const e = await wrap(k1, secret, "cle-mdp");
  assert.match(e, /^[A-Za-z0-9_-]{40,255}$/, "le format attendu par le serveur");
  assert.deepEqual(await unwrap(k1, e, "cle-mdp"), secret);
  await assert.rejects(unwrap(k2, e, "cle-mdp"), { code: "cle_incorrecte" });
  await assert.rejects(unwrap(k1, e, "cle-recup"), { code: "cle_incorrecte" }, "contexte échangé");
  const tampered = e.slice(0, -2) + (e.at(-2) === "A" ? "B" : "A") + e.at(-1);
  await assert.rejects(unwrap(k1, tampered, "cle-mdp"), { code: "cle_incorrecte" }, "un octet changé");
  assert.notEqual(await wrap(k1, secret, "cle-mdp"), e, "nonce neuf à chaque fois");
});

test("coffre : chiffré, compressé, lié au pseudonyme", async () => {
  const key = await importVaultKey(randomBytes(32));
  const data = { profil: { nom: "Prénom Nom", avs: "756.0000.0000.00" }, annonces: Array.from({ length: 200 }, (_, i) => ({ id: i, titre: "Responsable logistique" })) };
  const t = await encryptVault(key, "ami.test", data);
  assert.match(t, /^[A-Za-z0-9_-]+$/);
  assert.ok(!t.includes("Prénom") && !t.includes("756"), "rien de lisible");
  assert.ok(t.length < JSON.stringify(data).length / 4, "compressé");
  assert.deepEqual(await decryptVault(key, "ami.test", t), data);
  await assert.rejects(decryptVault(key, "autre", t), { code: "coffre_illisible" }, "coffre recopié sur un autre compte");
  await assert.rejects(decryptVault(await importVaultKey(randomBytes(32)), "ami.test", t), { code: "coffre_illisible" });
  await assert.rejects(decryptVault(key, "ami.test", "AA" + t.slice(2)), CryptoError, "format inconnu");
});

test("clé de récupération : 52 caractères par groupes de 4, saisie tolérante", () => {
  for (let i = 0; i < 50; i++) {
    const o = randomBytes(32);
    const t = formatRecoveryKey(o);
    assert.match(t, /^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.deepEqual(readRecoveryKey(t), o);
    assert.deepEqual(readRecoveryKey(t.toLowerCase().replace(/-/g, " ")), o, "minuscules et espaces");
    assert.deepEqual(readRecoveryKey(t.replace(/0/g, "O").replace(/1/g, "l")), o, "O pour 0, l pour 1");
  }
  assert.throws(() => readRecoveryKey("ABCD"), { code: "cle_recuperation_invalide" });
  assert.throws(() => readRecoveryKey("U".repeat(52)), { code: "cle_recuperation_invalide" });
});
