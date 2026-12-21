import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Address, Line } from "./types";
import { base64 } from "./encoding";

export interface Repository {
  identity(): Promise<Address>;
  profile(profile: Address): Promise<void>;
  sign(payload: string): Promise<string>;
  remember(profile: Address): Promise<void>;
  contacts(): Promise<Address[]>;
  save(message: Line): Promise<boolean>;
  history(peer: string, pending?: boolean, limit?: number): Promise<Line[]>;
  acknowledge(peer: string, id: string): Promise<void>;
}

const native: Repository = {
  identity: () => invoke("identity"),
  profile: (profile) => invoke("save_profile", { profile }),
  sign: (payload) => invoke("sign_session", { payload }),
  remember: (profile) => invoke("save_contact", { profile }),
  contacts: () => invoke("contacts"),
  save: (message) => invoke("save_message", { message }),
  history: (peer, pending = false, limit = 160) =>
    invoke("messages", { peer, pending, limit: pending ? 16 : limit }),
  acknowledge: (peer, id) => invoke("acknowledge", { peer, id }),
};

// The browser preview uses an isolated origin and a non-extractable test key.
// It never has access to the desktop identity or SQLite database.
function preview(): Repository {
  const ready = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("distrike-preview", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("local");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function read<T>(id: string): Promise<T | undefined> {
    const db = await ready;
    return new Promise((ok, fail) => {
      const req = db.transaction("local").objectStore("local").get(id);
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
  }
  async function write(id: string, value: unknown) {
    const db = await ready;
    return new Promise<void>((ok, fail) => {
      const tx = db.transaction("local", "readwrite");
      tx.objectStore("local").put(value, id);
      tx.oncomplete = () => ok();
      tx.onabort = () => fail(tx.error);
    });
  }
  const key = (async () => {
    let k = await read<CryptoKeyPair>("key");
    if (!k) {
      k = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
        "sign",
        "verify",
      ])) as CryptoKeyPair;
      await write("key", k);
    }
    return k;
  })();
  const history = async (peer: string, pending = false) =>
    ((await read<Line[]>("m:" + peer)) ?? []).filter((m) => !pending || (m.mine && !m.delivered));
  const contacts = async () => (await read<Address[]>("contacts")) ?? [];
  let updates = Promise.resolve();
  function modify<T>(task: () => Promise<T>) {
    const res = updates.then(task);
    updates = res.then(
      () => {},
      () => {},
    );
    return res;
  }
  return {
    async identity() {
      const id = base64(await crypto.subtle.exportKey("raw", (await key).publicKey));
      return {
        ...((await read<Address>("me")) ?? { name: "", avatar: 0 }),
        id,
      };
    },
    sign: async (payload) =>
      base64(
        await crypto.subtle.sign("Ed25519", (await key).privateKey, new TextEncoder().encode(payload)),
      ),
    profile: (p) => write("me", p),
    contacts,
    history: async (peer, pending = false, limit = 160) => {
      const all = await history(peer, pending);
      return pending ? all.slice(0, 16) : all.slice(-limit);
    },
    remember: (p) =>
      modify(async () => write("contacts", [p, ...(await contacts()).filter((c) => c.id !== p.id)])),
    save: (m) =>
      modify(async () => {
        const all = await history(m.peer);
        if (all.some((l) => l.id === m.id && l.mine === m.mine)) return false;
        await write("m:" + m.peer, [...all, m]);
        return true;
      }),
    acknowledge: (peer, id) =>
      modify(async () => {
        const all = await history(peer);
        await write(
          "m:" + peer,
          all.map((m) => (m.id === id && m.mine ? { ...m, delivered: true } : m)),
        );
      }),
  };
}
export const repo = isTauri() ? native : preview();
