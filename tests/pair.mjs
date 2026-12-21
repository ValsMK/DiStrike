import { chromium } from "playwright-core";
import { createServer } from "vite";
import { start } from "../server/index.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const vite = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await vite.listen();
const signal = start(0);
await once(signal, "listening");
const ws = "ws://127.0.0.1:" + signal.address().port;
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER ?? "msedge",
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  const errors = [];
  const [a, b] = await Promise.all(
    ["Север", "Юг"].map(async (name) => {
      const page = await browser.newPage();
      page.on("pageerror", (err) => errors.push(String(err)));
      page.on("console", (msg) => {
        if (msg.type() === "warning" || msg.type() === "error") console.log(msg.text());
      });
      await page.goto(vite.resolvedUrls.local[0] + "tests/transport.html");
      await page.evaluate(async (name) => {
        const { Peer } = await import("/src/peer.ts");
        const { repo } = await import("/src/store.ts");
        const { defaults } = await import("/src/types.ts");
        const me = { ...(await repo.identity()), name };
        await repo.profile(me);
        window.db = repo;
        window.p = new Peer(
          me,
          { ...defaults, stun: "" },
          {
            change: () => {},
            online: () => {},
            error: (e) => console.error(e.message),
            refresh: () => {},
          },
        );
      }, name);
      return page;
    }),
  );
  const wait = (page, fn) => page.waitForFunction(fn, undefined, { timeout: 15000 });
  const both = (fn) => Promise.all([a, b].map((page) => wait(page, fn)));
  const offer = await a.evaluate(async () => {
    await p.begin();
    return p.state.code;
  });
  assert.ok(offer.startsWith("DS1."));
  await b.evaluate(async (code) => {
    const { unpack } = await import("/src/encoding.ts");
    const { verify } = await import("/src/protocol.ts");
    const fake = (await unpack(code)).replace("Север", "Море");
    let invalid = false;
    try {
      await verify(fake, p.me.id);
    } catch {
      invalid = true;
    }
    if (!invalid) throw Error("Forged signature accepted");
  }, offer);
  // Simulate one-way reachability. The guest cannot reach the advertised
  // address until the host pastes the answer and starts its own ICE checks.
  const delayedOffer = await a.evaluate(async (code) => {
    const { pack, unpack } = await import("/src/encoding.ts");
    const { seal, verify } = await import("/src/protocol.ts");
    const info = await verify(await unpack(code), "test-recipient");
    info.sdp = info.sdp.replace(
      /^a=candidate:.*\r\n/gm,
      "a=candidate:1 1 udp 2122260223 127.0.0.1 59978 typ host generation 0\r\n",
    );
    return pack(await seal(info));
  }, offer);
  const answer = await b.evaluate(async (code) => {
    await p.accept(code);
    const link = p.pc;
    link.addEventListener("connectionstatechange", () => {
      if (link.connectionState === "failed" || link.connectionState === "closed")
        window.firstCheckFailed = true;
    });
    return p.state.code;
  }, delayedOffer);
  await b.waitForFunction(() => window.firstCheckFailed, undefined, { timeout: 45000 });
  assert.equal(
    await b.evaluate(() => p.state.status),
    "connecting",
    "the answer must survive early ICE failure",
  );
  assert.ok(await b.evaluate((str) => p.state.code === str, answer), "the same answer must still work");
  assert.equal(await b.evaluate(async () => (await db.contacts()).length), 1);
  await a.evaluate((code) => p.accept(code), answer);
  await both(() => p.state.status === "online");
  console.log("SDP validated, delayed manual answer connected after initial ICE failure");
  const save = async (page, body) =>
    page.evaluate(async (body) => {
      const peer = (await db.contacts())[0].id;
      await db.save({
        id: crypto.randomUUID(),
        peer,
        time: Date.now(),
        mine: true,
        body,
        delivered: false,
      });
      await p.flush();
    }, body);
  await both(async () => (await db.contacts()).length === 1);
  await Promise.all([save(a, "раз"), save(b, "два")]);
  await both(async () => {
    const lines = await db.history(p.state.peer.id);
    return lines.length === 2 && lines.every((m) => m.delivered);
  });
  console.log("bidirectional delivery + ACK");
  await Promise.all([a, b].map((page) => page.evaluate(() => p.join())));
  await both(() => p.state.voice && p.state.remoteVoice);
  await both(async () => {
    const r = await p.pc.getStats();
    return [...r.values()].some(
      (s) =>
        s.type === "inbound-rtp" &&
        s.kind === "audio" &&
        s.packetsReceived > 10 &&
        s.totalAudioEnergy > 0 &&
        r.get(s.codecId).mimeType.toLowerCase() === "audio/opus",
    );
  });
  console.log("Opus packets and nonzero audio energy in both directions");
  await a.evaluate(() => p.toggle("mute"));
  await wait(b, () => p.state.remoteMute);
  assert.equal(await a.evaluate(() => p.pc.getSenders()[0].track.enabled), false);
  await a.evaluate(() => p.leave());
  await wait(b, () => !p.state.remoteVoice);
  await Promise.all([a, b].map((page) => page.evaluate(() => p.close())));
  await save(b, "после обрыва");
  const invitation = await a.evaluate(async (address) => {
    p.prefs.ws = address;
    await p.begin();
    return p.state.code;
  }, ws);
  await b.evaluate((code) => p.accept(code), invitation);
  await both(() => p.state.status === "online");
  await both(async () => {
    const lines = await db.history(p.state.peer.id);
    return lines.length === 3 && lines.every((m) => m.delivered);
  });
  console.log("encrypted WebSocket signaling and offline queue");
  for (const s of signal.clients) s.terminate();
  await delay(2000);
  await both(() => p.state.status === "online");
  await a.evaluate(() => p.dc.close());
  await both(() => p.state.status !== "online");
  await both(() => p.state.status === "online");
  await save(a, "ещё раз");
  await both(async () => {
    const lines = await db.history(p.state.peer.id);
    return lines.length === 4 && lines.every((m) => m.delivered);
  });
  console.log("recovered after signaling loss and data channel closure");
  await a.evaluate(async () => {
    const already = (await db.history(p.state.peer.id)).find((m) => m.mine);
    p.dc.send(JSON.stringify({ t: "chat", id: already.id, body: "повторная доставка" }));
  });
  for (let i = 0; i < 24; i++) await save(a, "пакет " + i);
  await both(async () => {
    const all = await db.history(p.state.peer.id);
    return all.length === 28 && all.every((m) => m.delivered) && all.at(-1).body === "пакет 23";
  });
  console.log("backlog drained, duplicate suppressed");
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const s of signal.clients) s.terminate();
  signal.close();
  await vite.close();
}
