// Reload the page without asking for the password again, without ever writing the vault key in plain text.
//
// On opening, the tab creates a NON-extractable AES-GCM key, stored in IndexedDB (the browser can keep it
// but no script can read its bytes), and encrypts the vault key with it, stored in sessionStorage
// (specific to the tab, erased when it closes). On reload, the two together reopen the vault, if:
//   - the resume has not expired (30 minutes after the last activity, like closing for inactivity);
//   - the server session is still open, for the same username (otherwise: password).
// Signing out, inactivity or an error erase both.

const SESSION = "piston-reprise";
const BASE = "piston";
const STORE_NAME = "reprise";
const MAX_LIFETIME_MS = 12 * 3600 * 1000;   // a forgotten tab key is purged after the length of a session

/** Tab keys in IndexedDB: { read(id), write(id, value), erase(id), allItems() }. */
export function browserRepository(idb = globalThis.indexedDB) {
  const open = () => new Promise((ok, ko) => {
    const r = idb.open(BASE, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE_NAME);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
  const perform = async (mode, fn) => {
    const db = await open();
    try {
      return await new Promise((ok, ko) => {
        const tx = db.transaction(STORE_NAME, mode);
        const req = fn(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => ok(req && req.result);
        tx.onerror = () => ko(tx.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    read: (id) => perform("readonly", (m) => m.get(id)),
    write: (id, v) => perform("readwrite", (m) => m.put(v, id)),
    erase: (id) => perform("readwrite", (m) => m.delete(id)),
    allItems: async () => {
      const keyList = await perform("readonly", (m) => m.getAllKeys());
      const values = await perform("readonly", (m) => m.getAll());
      return (keyList || []).map((k, i) => [k, values[i]]);
    },
  };
}

// When a tab was last used, shared by all tabs (a date, nothing else): the server session is common to them, so
// an idle tab must not close it while another one is in use.
const ACTIVITY = "piston-activite";

const sharedStorage = () => {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;   // storage forbidden
  }
};

export function recordActivity(storage = sharedStorage(), now = Date.now()) {
  try {
    storage.setItem(ACTIVITY, String(now));
  } catch {
    // no shared storage: each tab counts for itself
  }
}

/** Was any tab used in the last `durationMs`? (A second of slack: a timer may fire a hair early.) */
export function recentActivity(durationMs, storage = sharedStorage(), now = Date.now()) {
  const last = Number(storage && storage.getItem(ACTIVITY));
  return last > 0 && now - last < durationMs - 1000;
}

const b64 = (o) => btoa(String.fromCharCode(...o));
const fromB64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

export class SessionResume {
  /** `storageArea`: sessionStorage; `repository`: browserRepository(); `now`: clock (tests). */
  constructor({ stockage: storageArea = globalThis.sessionStorage, depot: repository = null, dureeMs: durationMs = 30 * 60 * 1000, maintenant: now = Date.now } = {}) {
    this.storageArea = storageArea;
    this.repository = repository || (globalThis.indexedDB ? browserRepository() : null);
    this.durationMs = durationMs;
    this.now = now;
  }

  get possible() {
    return Boolean(this.storageArea && this.repository && globalThis.crypto && crypto.subtle);
  }

  #readState() {
    try {
      return JSON.parse(this.storageArea.getItem(SESSION) || "null");
    } catch {
      return null;
    }
  }

  /** Stores the vault key of `username`, encrypted with a non-extractable tab key. */
  async keep(username, rawVaultKey) {
    if (!this.possible) return false;
    try {
      await this.erase();
      const tabKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const id = b64(crypto.getRandomValues(new Uint8Array(12))).replace(/[+/=]/g, "");
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ad = new TextEncoder().encode(`piston-reprise:${username}`);
      const figure = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: ad }, tabKey, rawVaultKey));
      await this.repository.write(id, { cle: tabKey, cree: this.now() });
      this.storageArea.setItem(SESSION, JSON.stringify({ id, identifiant: username, iv: b64(iv), chiffre: b64(figure), jusqua: this.now() + this.durationMs }));
      await this.#purge(id);
      return true;
    } catch {
      await this.erase();
      return false;
    }
  }

  /** Pushes back the expiry: called on each activity, like the inactivity timer. */
  extend() {
    const e = this.#readState();
    if (!e) return;
    e.jusqua = this.now() + this.durationMs;
    try {
      this.storageArea.setItem(SESSION, JSON.stringify(e));
    } catch {
      // storage full or forbidden: the resume will expire, nothing more
    }
  }

  /** { identifiant, cleBrute } if a valid resume exists; otherwise null (and everything is erased). */
  async read() {
    if (!this.possible) return null;
    const e = this.#readState();
    if (!e) return null;
    try {
      if (!(e.jusqua > this.now())) throw new Error("expirée");
      const row = await this.repository.read(e.id);
      if (!row || !row.cle) throw new Error("clé d'onglet absente");
      const ad = new TextEncoder().encode(`piston-reprise:${e.identifiant}`);
      const rawKey = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(e.iv), additionalData: ad }, row.cle, fromB64(e.chiffre)));
      return { identifiant: e.identifiant, cleBrute: rawKey };
    } catch {
      await this.erase();
      return null;
    }
  }

  /** Forgets this tab's resume (tab key included). */
  async erase() {
    const e = this.#readState();
    try {
      if (this.storageArea) this.storageArea.removeItem(SESSION);
    } catch {
      // nothing to erase
    }
    if (e && e.id && this.repository) {
      try {
        await this.repository.erase(e.id);
      } catch {
        // database unavailable: the purge will remove it
      }
    }
  }

  /** Removes the keys of tabs closed long ago. */
  async #purge(guard) {
    try {
      for (const [id, v] of await this.repository.allItems()) {
        if (id !== guard && (!v || !(v.cree > this.now() - MAX_LIFETIME_MS))) await this.repository.erase(id);
      }
    } catch {
      // harmless
    }
  }
}
