import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import WebSocket from "ws";
import { start } from "../server/index.mjs";
test(
  "Изоляция комнат, лимит пары и повторное подключение",
  { timeout: 8000 },
  async (t) => {
    const server = start(0);
    t.after(() => {
      for (const s of server.clients) s.terminate();
      server.close();
    });
    await once(server, "listening");
    async function join(room, ok = true) {
      const s = new WebSocket("ws://127.0.0.1:" + server.address().port);
      await once(s, "open");
      s.send(room);
      if (ok) assert.equal(String((await once(s, "message"))[0]), "ready");
      return s;
    }
    const hash = "." + "a".repeat(43);
    const a = await join("0" + hash);
    const c = await join("1." + "b".repeat(43));
    let leak = false;
    c.on("message", () => {
      leak = true;
    });
    const paired = once(a, "message");
    const b = await join("1" + hash);
    assert.equal(String((await paired)[0]), "pair");
    const third = await join("1" + hash, false);
    assert.equal((await once(third, "close"))[0], 4001);
    const packet = once(a, "message");
    b.send("s.ciphertext");
    assert.equal(String((await packet)[0]), "s.ciphertext");
    const left = once(a, "message");
    b.close();
    assert.equal(String((await left)[0]), "apart");
    const again = once(a, "message");
    const next = await join("1" + hash);
    assert.equal(String((await again)[0]), "pair");
    assert.equal(leak, false);
    next.send("x".repeat(50001));
    assert.equal((await once(next, "close"))[0], 1009);
  },
);
