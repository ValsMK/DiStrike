export const utf = new TextEncoder();
export function base64(buf: ArrayBuffer) {
  let s = "";
  for (const byte of new Uint8Array(buf)) s += String.fromCharCode(byte);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}
export function bytes(s: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(s) || s.length > 65536)
    throw Error("Неверный формат кода");
  return Uint8Array.from(
    atob(s.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
}
export function randomKey() {
  return base64(crypto.getRandomValues(new Uint8Array(32)).buffer);
}
export function keyId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    /^[a-zA-Z0-9_-]{43}$/.test(id) &&
    base64(bytes(id).buffer) === id
  );
}
export function parseSocket(input: string) {
  if (input.length > 256) throw Error("Слишком длинный адрес");
  const url = new URL(input);
  const local = ["127.0.0.1", "localhost"].includes(url.hostname);
  if (
    (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) ||
    url.hash ||
    url.search ||
    url.username ||
    url.password
  )
    throw Error("Для сигнализации укажите адрес wss:// без параметров");
  return url.href;
}
export async function pack(s: string) {
  const stream = new Blob([s])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return "DS1." + base64(await new Response(stream).arrayBuffer());
}
export async function unpack(code: string) {
  if (!code.startsWith("DS1.") || code.length > 50000)
    throw Error("Нужен код DiStrike");
  const rdr = new Blob([bytes(code.slice(4))])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await rdr.read();
    if (done) break;
    size += value.length;
    if (size > 35000) {
      await rdr.cancel();
      throw Error("Лимит размера кода");
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Blob(chunks).text();
}
