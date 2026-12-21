import { base64, bytes, keyId, utf, parseSocket } from "./encoding";
import type { Address } from "./types";
import { repo } from "./store";

export type Session = {
  type: "offer" | "answer";
  from: Address;
  to: string;
  nonce: string;
  expires: number;
  sdp: string;
};
export async function seal(info: Session) {
  const payload = "DiStrike/1/SDP:" + JSON.stringify(info);
  return JSON.stringify([payload, await repo.sign(payload)]);
}
export function validName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.trim() === name &&
    name !== "" &&
    [...name].length <= 28 &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name)
  );
}
export async function verify(
  raw: string,
  me: string,
  pin?: string,
  nonce?: string,
): Promise<Session> {
  if (raw.length > 35000) throw Error("Слишком большой пакет");
  const [payload, signature] = JSON.parse(raw);
  if (
    typeof payload !== "string" ||
    !payload.startsWith("DiStrike/1/SDP:") ||
    typeof signature !== "string" ||
    signature.length !== 86
  )
    throw Error("Повреждён код");
  const data: Session = JSON.parse(payload.slice("DiStrike/1/SDP:".length));
  const { from, to, type, sdp, expires } = data;
  if (
    !keyId(from?.id) ||
    !validName(from.name) ||
    !Number.isInteger(from.avatar) ||
    from.avatar < 0 ||
    from.avatar >= 6 ||
    !keyId(data.nonce) ||
    !Number.isSafeInteger(expires) ||
    expires < Date.now() ||
    expires > Date.now() + 1200000 ||
    typeof sdp !== "string" ||
    !sdp.includes("a=fingerprint:sha-256 ") ||
    sdp.length > 24000
  )
    throw Error(
      "Код недействителен или устарел. Проверьте часы и запросите новый.",
    );
  if (me === from.id) throw Error("Это ваш собственный код");
  if (pin && from.id !== pin)
    throw Error("Ключ собеседника отличается от ожидаемого");
  if (
    nonce
      ? type !== "answer" || nonce !== data.nonce || to !== me
      : type !== "offer" || (to !== "" && to !== me)
  )
    throw Error("Код для другой сессии");
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(from.id),
    "Ed25519",
    false,
    ["verify"],
  );
  if (
    !(await crypto.subtle.verify(
      "Ed25519",
      key,
      bytes(signature),
      utf.encode(payload),
    ))
  )
    throw Error("Подпись не прошла проверку");
  return data;
}

export function invite(url: string, owner: string, secret: string) {
  return (
    "DSW1." +
    base64(utf.encode(JSON.stringify([parseSocket(url), owner, secret])).buffer)
  );
}
export function readInvite(code: string) {
  if (!code.startsWith("DSW1.") || code.length > 1024)
    throw Error("Неверное приглашение");
  const [address, owner, secret] = JSON.parse(
    new TextDecoder().decode(bytes(code.slice(5))),
  );
  if (!keyId(owner) || !keyId(secret) || typeof address !== "string")
    throw Error("Неверный формат приглашения");
  return { url: parseSocket(address), owner, secret };
}
export async function mailbox(secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(secret),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const hash = base64(await crypto.subtle.digest("SHA-256", bytes(secret)));
  return {
    hash,
    async encrypt(msg: string) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const body = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        utf.encode(msg),
      );
      return "s." + base64(iv.buffer) + base64(body);
    },
    async decrypt(frame: string) {
      if (!frame.startsWith("s.") || frame.length > 50000)
        throw Error("Неверный пакет сигнализации");
      const body = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes(frame.slice(2, 18)) },
        key,
        bytes(frame.slice(18)),
      );
      return new TextDecoder().decode(body);
    },
  };
}
