// A person's vault: opened in the browser, kept in memory only, synchronised encrypted. The server never receives
// the password, the recovery key, the vault key or its plain content. Closing the tab (or signing out, or staying
// inactive) forgets the vault key; a reload finds it again, encrypted by a non-extractable tab key
// (session_resume.js).

import {
  randomBytes, encryptVault, decryptVault, deriveKeys, deriveFromPassword, wrap,
  formatRecoveryKey, importVaultKey, readRecoveryKey, newDerivation, unwrap,
  checkPassword,
} from "./crypto.js";
import { ApiError } from "./api.js";

const CTX_PASSWORD = "cle-mdp";
const CTX_RECOVERY = "cle-recup";

export function normalizeUsername(username) {
  return String(username || "").trim().toLowerCase();
}

export function emptyVault() {
  return { format: 1, profil: {}, cles_ia: {}, annonces: [], cree_le: new Date().toISOString() };
}

/** Concurrent writes (two devices): three-way merge, section by section. A section changed here since the last
 *  known version (`base`) wins; the others take the server's version, so as not to erase what the other device has
 *  just written. */
export function defaultMerge(remote, local, base = null) {
  if (!base) return { ...remote, ...local };
  const out = { ...remote };
  for (const k of new Set([...Object.keys(local), ...Object.keys(base)])) {
    if (JSON.stringify(local[k]) === JSON.stringify(base[k])) continue;
    if (k in local) out[k] = local[k];
    else delete out[k];
  }
  return out;
}

const copy = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

export class Session {
  constructor(api) {
    this.api = api;
    this.username = null;
    this.rawVaultKey = null;
    this.key = null;
    this.version = 0;
    this.data = null;
    this.base = null;
  }

  get isOpen() {
    return this.key !== null;
  }

  // --- Getting in ------------------------------------------------------------------------------

  /** Creates the account and its vault; returns the recovery key, to be shown only once. */
  static async create(api, username, password) {
    username = normalizeUsername(username);
    checkPassword(password, username);
    const derivationParams = newDerivation();
    const passwordKeys = await deriveFromPassword(password, derivationParams);
    const recoveryBytes = randomBytes(32);
    const r = await deriveKeys(recoveryBytes);
    const rawKey = randomBytes(32);
    await api("POST", "/comptes", {
      identifiant: username,
      derivation: derivationParams,
      acces: passwordKeys.acces,
      acces_recup: r.acces,
      cle_mdp: await wrap(passwordKeys.enveloppe, rawKey, CTX_PASSWORD),
      cle_recup: await wrap(r.enveloppe, rawKey, CTX_RECOVERY),
    });
    const s = new Session(api);
    await s.#open(username, rawKey);
    s.version = 0;
    s.data = emptyVault();
    await s.save();
    return { session: s, cleRecuperation: formatRecoveryKey(recoveryBytes) };
  }

  static async signIn(api, username, password) {
    username = normalizeUsername(username);
    const { derivation: derivationParams } = await api("POST", "/derivation", { identifiant: username });
    const passwordKeys = await deriveFromPassword(password, derivationParams);
    const resp = await api("POST", "/session", { identifiant: username, acces: passwordKeys.acces });
    const s = new Session(api);
    await s.#open(username, await unwrap(passwordKeys.enveloppe, resp.cle_mdp, CTX_PASSWORD));
    await s.load();
    return s;
  }

  /** Forgotten password: the recovery key opens the vault, which gets a new password. */
  static async recover(api, username, keyInput, newPassword) {
    username = normalizeUsername(username);
    checkPassword(newPassword, username);
    const r = await deriveKeys(readRecoveryKey(keyInput));
    const resp = await api("POST", "/session/recuperation", { identifiant: username, acces_recup: r.acces });
    const rawKey = await unwrap(r.enveloppe, resp.cle_recup, CTX_RECOVERY);
    const derivationParams = newDerivation();
    const passwordKeys = await deriveFromPassword(newPassword, derivationParams);
    await api("PUT", "/compte/acces", { derivation: derivationParams, acces: passwordKeys.acces, cle_mdp: await wrap(passwordKeys.enveloppe, rawKey, CTX_PASSWORD) });
    const s = new Session(api);
    await s.#open(username, rawKey);
    await s.load();
    return s;
  }

  /** Reopens the vault after a page reload, if the resume and the server session are valid. */
  static async resume(api, sessionResume) {
    const r = await sessionResume.read();
    if (!r) return null;
    try {
      const state = await api("GET", "/session");
      if (!state.ouverte || state.recuperation || state.identifiant !== r.identifiant) throw new Error("session");
      const s = new Session(api);
      await s.#open(r.identifiant, r.cleBrute);
      await s.load();
      return s;
    } catch (e) {
      r.cleBrute.fill(0);
      await sessionResume.erase();
      if (e instanceof ApiError && e.code === "reseau") throw e;
      return null;
    }
  }

  async #open(username, rawKey) {
    this.username = username;
    this.rawVaultKey = rawKey;
    this.key = await importVaultKey(rawKey);
  }

  // --- Reading and writing ----------------------------------------------------------------------

  async load() {
    const { version, contenu: content } = await this.api("GET", "/coffre");
    this.version = version;
    this.data = content ? await decryptVault(this.key, this.username, content) : emptyVault();
    this.base = copy(this.data);
    return this.data;
  }

  /** Writes the vault; if another device wrote in the meantime, reads again, merges and retries once. */
  async save(merge = defaultMerge) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const content = await encryptVault(this.key, this.username, this.data);
        const { version } = await this.api("PUT", "/coffre", { version: this.version, contenu: content });
        this.version = version;
        this.base = copy(this.data);
        return version;
      } catch (e) {
        if (!(e instanceof ApiError) || e.statut !== 409 || attempt > 0) throw e;
        const local = this.data;
        const base = this.base;
        const remote = await this.load();
        this.data = merge(remote, local, base);
      }
    }
    return this.version;
  }

  /** Changes the data (`fn` receives the object) and saves. */
  async modify(fn) {
    await fn(this.data);
    this.data.maj_le = new Date().toISOString();
    return this.save();
  }

  /** The vault in plain text, for the person (right to data portability). Without the AI keys: they are secrets
   *  that the provider can issue again, and a file in the downloads folder is easily passed on. */
  exportData() {
    const { cles_ia: _keys, ...data } = this.data;
    return JSON.stringify(
      { format: "piston-web-export", version: 1, identifiant: this.username, exporte_le: new Date().toISOString(), donnees: data },
      null,
      2,
    );
  }

  // --- The account ----------------------------------------------------------------------------------

  async #currentAccess(password) {
    const { derivation: derivationParams } = await this.api("POST", "/derivation", { identifiant: this.username });
    return (await deriveFromPassword(password, derivationParams)).acces;
  }

  async changePassword(previous, newValue) {
    checkPassword(newValue, this.username);
    const currentAccess = await this.#currentAccess(previous);
    const derivationParams = newDerivation();
    const passwordKeys = await deriveFromPassword(newValue, derivationParams);
    await this.api("PUT", "/compte/acces", {
      acces_actuel: currentAccess,
      derivation: derivationParams,
      acces: passwordKeys.acces,
      cle_mdp: await wrap(passwordKeys.enveloppe, this.rawVaultKey, CTX_PASSWORD),
    });
  }

  /** Replaces the recovery key (the old one is no longer valid); returns the new one, to be shown once. */
  async newRecoveryKey(password) {
    const currentAccess = await this.#currentAccess(password);
    const recoveryBytes = randomBytes(32);
    const r = await deriveKeys(recoveryBytes);
    await this.api("PUT", "/compte/recuperation", {
      acces_actuel: currentAccess,
      acces_recup: r.acces,
      cle_recup: await wrap(r.enveloppe, this.rawVaultKey, CTX_RECOVERY),
    });
    return formatRecoveryKey(recoveryBytes);
  }

  async deleteAccount(password) {
    await this.api("DELETE", "/compte", { acces: await this.#currentAccess(password) });
    this.forget();
  }

  async signOut() {
    try {
      await this.api("DELETE", "/session");
    } finally {
      this.forget();
    }
  }

  /** Erases the vault key and content from memory. */
  forget() {
    if (this.rawVaultKey) this.rawVaultKey.fill(0);
    this.rawVaultKey = null;
    this.key = null;
    this.data = null;
    this.base = null;
    this.version = 0;
  }
}
