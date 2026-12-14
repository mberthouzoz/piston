// Vault tests against a fake in-memory server that follows the same rules as the PHP API.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as crypto from "../../public/js/crypto.js";
import { createApi, ApiError } from "../../public/js/api.js";
import { defaultMerge, Session } from "../../public/js/vault.js";


/** A fake server: keeps what the real one would keep, and records everything it receives. */
function fakeServer() {
  const state = { comptes: new Map(), sessions: new Map(), recu: [] };
  let following = 0;
  const response = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status: status });
  const fetchFn = async (url, init) => {
    const path = url.replace(/^\/api/, "");
    const body = init.body ? JSON.parse(init.body) : {};
    state.recu.push({ methode: init.method, chemin: path, corps: body, entetes: init.headers });
    if (init.headers["X-Piston"] !== "1") return response(403, { erreur: "entete_manquante" });
    const token = state.jeton;
    const s = token && state.sessions.get(token);
    const open = (id, recovery = false) => {
      state.jeton = "j" + ++following;
      state.sessions.set(state.jeton, { id, recuperation: recovery });
    };
    const route = `${init.method} ${path}`;
    switch (route) {
      case "POST /derivation": {
        const c = state.comptes.get(body.identifiant);
        return response(200, { derivation: c ? c.derivation : { algo: "PBKDF2-SHA256", iterations: 600000, sel: "AAAAAAAAAAAAAAAAAAAAAA" } });
      }
      case "POST /comptes": {
        if (state.comptes.has(body.identifiant)) return response(409, { erreur: "identifiant_pris" });
        state.comptes.set(body.identifiant, { ...body, version: 0, contenu: "" });
        open(body.identifiant);
        return response(201, { version: 0 });
      }
      case "POST /session": {
        const c = state.comptes.get(body.identifiant);
        if (!c || c.acces !== body.acces) return response(401, { erreur: "identifiants_incorrects" });
        open(body.identifiant);
        return response(200, { cle_mdp: c.cle_mdp });
      }
      case "POST /session/recuperation": {
        const c = state.comptes.get(body.identifiant);
        if (!c || c.acces_recup !== body.acces_recup) return response(401, { erreur: "identifiants_incorrects" });
        open(body.identifiant, true);
        return response(200, { cle_recup: c.cle_recup });
      }
    }
    if (!s) return response(401, { erreur: "session_requise" });
    const c = state.comptes.get(s.id);
    if (route === "PUT /compte/acces") {
      if (!s.recuperation && body.acces_actuel !== c.acces) return response(401, { erreur: "identifiants_incorrects" });
      Object.assign(c, { derivation: body.derivation, acces: body.acces, cle_mdp: body.cle_mdp });
      state.sessions.clear();
      open(s.id);
      return response(200, { ok: true });
    }
    if (s.recuperation) return response(403, { erreur: "nouveau_mot_de_passe_requis" });
    switch (route) {
      case "GET /coffre": return response(200, { version: c.version, contenu: c.contenu });
      case "PUT /coffre":
        if (body.version !== c.version) return response(409, { erreur: "version_depassee", version: c.version });
        c.contenu = body.contenu;
        c.version++;
        return response(200, { version: c.version });
      case "PUT /compte/recuperation":
        if (body.acces_actuel !== c.acces) return response(401, { erreur: "identifiants_incorrects" });
        Object.assign(c, { acces_recup: body.acces_recup, cle_recup: body.cle_recup });
        return response(200, { ok: true });
      case "DELETE /compte":
        if (body.acces !== c.acces) return response(401, { erreur: "identifiants_incorrects" });
        state.comptes.delete(s.id);
        state.sessions.clear();
        return response(204);
      case "DELETE /session":
        state.sessions.delete(token);
        return response(204);
    }
    return response(404, { erreur: "introuvable" });
  };
  return { etat: state, api: createApi("", fetchFn) };
}

// Accounts created here use the real derivation (600,000 iterations): a few seconds in total.
const PASSWORD_PATTERN = "une phrase assez longue";

test("création : rien de secret ne part au serveur, la clé de récupération revient lisible", async () => {
  const { etat: state, api } = fakeServer();
  const { session, cleRecuperation: recoveryKey } = await Session.create(api, "  Ami.Test ", PASSWORD_PATTERN);
  assert.equal(session.username, "ami.test", "pseudonyme normalisé comme le fait le serveur");
  assert.match(recoveryKey, /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
  const sent = JSON.stringify(state.recu);
  assert.ok(!sent.includes(PASSWORD_PATTERN), "mot de passe jamais envoyé");
  assert.ok(!sent.includes(recoveryKey.replace(/-/g, "")), "clé de récupération jamais envoyée");
  assert.ok(!sent.includes(crypto.toB64url(session.rawVaultKey)), "clé du coffre jamais envoyée");
  assert.ok(state.recu.every((r) => r.entetes["X-Piston"] === "1"));
  const c = state.comptes.get("ami.test");
  assert.equal(c.version, 1, "coffre vide déjà chiffré et enregistré");
  assert.equal(c.derivation.iterations, 600000);
});

test("connexion sur un autre appareil : même coffre ; mauvais mot de passe : refusé", async () => {
  const { etat: state, api } = fakeServer();
  const { session } = await Session.create(api, "ami.test", PASSWORD_PATTERN);
  await session.modify((d) => { d.profil.ville = "Exempleville"; });
  assert.ok(!state.comptes.get("ami.test").contenu.includes("Exempleville"), "stocké chiffré");
  const other = await Session.signIn(api, "ami.test", PASSWORD_PATTERN);
  assert.equal(other.data.profil.ville, "Exempleville");
  await assert.rejects(Session.signIn(api, "ami.test", "pas le bon mot de passe"), (e) => e instanceof ApiError && e.statut === 401);
  await assert.rejects(Session.signIn(api, "personne", PASSWORD_PATTERN), (e) => e instanceof ApiError && e.statut === 401);
});

test("mot de passe oublié : la clé de récupération rouvre le coffre et pose le nouveau mot de passe", async () => {
  const { api } = fakeServer();
  const { session, cleRecuperation: recoveryKey } = await Session.create(api, "ami.test", PASSWORD_PATTERN);
  await session.modify((d) => { d.annonces.push({ titre: "Gardée" }); });
  const fresh = "un tout nouveau mot de passe";
  const r = await Session.recover(api, "ami.test", recoveryKey.toLowerCase(), fresh);
  assert.equal(r.data.annonces[0].titre, "Gardée");
  await assert.rejects(Session.signIn(api, "ami.test", PASSWORD_PATTERN), (e) => e.statut === 401, "ancien mot de passe mort");
  assert.equal((await Session.signIn(api, "ami.test", fresh)).data.annonces.length, 1);
  await assert.rejects(Session.recover(api, "ami.test", crypto.formatRecoveryKey(crypto.randomBytes(32)), fresh), (e) => e.statut === 401);
  await assert.rejects(Session.recover(api, "ami.test", recoveryKey, "court"), { code: "mot_de_passe_court" });
});

test("changer de mot de passe, puis de clé de récupération", async () => {
  const { api } = fakeServer();
  const { session, cleRecuperation: recoveryKey } = await Session.create(api, "ami.test", PASSWORD_PATTERN);
  await assert.rejects(session.changePassword("faux mot de passe !", "nouveau mot de passe"), (e) => e.statut === 401);
  await session.changePassword(PASSWORD_PATTERN, "nouveau mot de passe");
  const s2 = await Session.signIn(api, "ami.test", "nouveau mot de passe");
  const fresher = await s2.newRecoveryKey("nouveau mot de passe");
  assert.notEqual(fresher, recoveryKey);
  await assert.rejects(Session.recover(api, "ami.test", recoveryKey, "encore un autre mdp"), (e) => e.statut === 401, "ancienne clé morte");
  await Session.recover(api, "ami.test", fresher, "encore un autre mdp");
});

test("deux appareils écrivent en même temps : relecture, fusion, aucune perte", async () => {
  const { api } = fakeServer();
  const { session: a } = await Session.create(api, "ami.test", PASSWORD_PATTERN);
  const b = await Session.signIn(api, "ami.test", PASSWORD_PATTERN);
  await a.modify((d) => { d.profil = { metier: "logistique" }; });
  await b.modify((d) => { d.cles_ia = { claude: "clé-fictive" }; });   // b starts from version 1: conflict
  const c = await Session.signIn(api, "ami.test", PASSWORD_PATTERN);
  assert.deepEqual(c.data.profil, { metier: "logistique" }, "l'écriture de a est gardée");
  assert.deepEqual(c.data.cles_ia, { claude: "clé-fictive" }, "celle de b aussi");
  assert.deepEqual(defaultMerge({ a: 2, b: 1 }, { a: 1, b: 2 }, { a: 1, b: 1 }), { a: 2, b: 2 }, "trois voies");
  assert.deepEqual(defaultMerge({ a: 1, b: 1 }, { a: 1 }, { a: 1, b: 1 }), { a: 1 }, "rubrique retirée ici");
});

test("export : tout le coffre en clair, pour la personne", async () => {
  const { api } = fakeServer();
  const { session } = await Session.create(api, "ami.test", PASSWORD_PATTERN);
  await session.modify((d) => { d.profil.metier = "logistique"; d.cles_ia = { anthropic: { cle: "sk-ant-secret-fictif" } }; });
  assert.ok(!session.exportData().includes("sk-ant-secret-fictif"), "les clés d'IA ne sortent pas");
  assert.ok(session.data.cles_ia.anthropic, "et restent dans le coffre");
  const e = JSON.parse(session.exportData());
  assert.equal(e.format, "piston-web-export");
  assert.equal(e.identifiant, "ami.test");
  assert.equal(e.donnees.profil.metier, "logistique");
});

test("suppression et déconnexion : la clé est effacée de la mémoire", async () => {
  const { etat: state, api } = fakeServer();
  const { session } = await Session.create(api, "ami.test", PASSWORD_PATTERN);
  const rawKey = session.rawVaultKey;
  await assert.rejects(session.deleteAccount("faux mot de passe !"), (e) => e.statut === 401);
  await session.deleteAccount(PASSWORD_PATTERN);
  assert.equal(state.comptes.size, 0);
  assert.ok(rawKey.every((o) => o === 0), "octets de la clé mis à zéro");
  assert.equal(session.isOpen, false);
  const { session: s2 } = await Session.create(api, "autre.test", PASSWORD_PATTERN);
  await s2.signOut();
  assert.equal(s2.data, null);
  await assert.rejects(Session.signIn(api, "ami.test", PASSWORD_PATTERN), (e) => e.statut === 401);
});

test("réseau coupé : erreur « reseau », pas de plantage", async () => {
  const api = createApi("", async () => { throw new TypeError("Failed to fetch"); });
  await assert.rejects(Session.signIn(api, "ami.test", PASSWORD_PATTERN), { code: "reseau" });
});
