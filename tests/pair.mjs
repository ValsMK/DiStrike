import { chromium } from "playwright-core";
import { createServer } from "vite";
import { start } from "../server/index.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const vite = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await vite.listen();
const signal = start(0);
await once(signal, "listening");
const ws = "ws://127.0.0.1:" + signal.address().port;
let browser, relay;
try {
  const indirect = process.argv.includes("--relay");
  let turnOptions = {};
  if (indirect) {
    const secret = randomUUID();
    const bin = join(
      process.env.CARGO_TARGET_DIR ?? "tests/relay/target",
      "debug",
      "distrike-test-relay" + (process.platform === "win32" ? ".exe" : ""),
    );
    relay = spawn(bin, [], {
      windowsHide: true,
      env: { ...process.env, DISTRIKE_RELAY_TEST_SECRET: secret },
    });
    const [data] = await once(relay.stdout, "data", { signal: AbortSignal.timeout(6000) });
    const port = Number(String(data).trim());
    assert.ok(port > 0 && port < 65536);
    turnOptions = {
      turn: "turn:127.0.0.1:" + port + "?transport=udp",
      username: "pair",
      password: secret,
      relay: true,
    };
  }
  browser = await chromium.launch({
    channel: process.env.BROWSER ?? "msedge",
    args: [
      ...(indirect ? ["--allow-loopback-in-peer-connection"] : []),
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
      await page.evaluate(
        async ({ name, turnOptions }) => {
          const { Peer } = await import("/src/peer.ts");
          const { repo } = await import("/src/store.ts");
          const { defaults } = await import("/src/types.ts");
          const me = { ...(await repo.identity()), name };
          await repo.profile(me);
          window.db = repo;
          window.p = new Peer(
            me,
            { ...defaults, stun: "", ...turnOptions },
            {
              change: () => {},
              online: () => {},
              error: (e) => console.error(e.message),
              refresh: () => {},
            },
          );
        },
        { name, turnOptions },
      );
      return page;
    }),
  );
  const wait = (page, fn) =>
    page.waitForFunction(fn, undefined, { timeout: indirect ? 45000 : 15000 }).catch(async (e) => {
      for (const t of [a, b])
        console.log(
          await t.evaluate(() => ({
            status: p.state.status,
            report: p.state.report,
            ice: p.pc?.iceConnectionState,
            gathering: p.pc?.iceGatheringState,
          })),
        );
      throw e;
    });
  const both = (fn) => Promise.all([a, b].map((page) => wait(page, fn)));
  if (!indirect) {
    const cards = await Promise.all(
      [a, b].map((page) =>
        page.evaluate(async () => {
          const { makeCard } = await import("/src/protocol.ts");
          return makeCard(p.me);
        }),
      ),
    );
    await assert.rejects(
      a.evaluate((code) => p.addFriend(code), cards[0]),
      /Это ваш код/,
    );
    const [prefix, body, sig] = cards[1].split(".");
    const forged = [prefix, body, (sig[0] === "A" ? "B" : "A") + sig.slice(1)].join(".");
    await assert.rejects(
      a.evaluate((code) => p.addFriend(code), forged),
      /Подпись/,
    );
    await assert.rejects(
      a.evaluate((code) => p.addFriend(code, p.me.id), cards[1]),
      /другого пользователя/,
    );
    assert.equal(await a.evaluate(async () => (await db.contacts()).length), 0);
    console.log("invalid friend signatures and self-add rejected");
  }
  const offer = await a.evaluate(async () => {
    await p.begin();
    return p.state.code;
  });
  if (!offer) console.log(await a.evaluate(() => p.state.report));
  assert.ok(offer.startsWith("DS1."));
  if (!indirect) {
    await b.evaluate(async (code) => {
      p.prefs.relay = true;
      await p.accept(code);
      p.prefs.relay = false;
    }, offer);
    assert.equal(await b.evaluate(() => p.state.status), "failed");
    assert.equal(await b.evaluate(async () => (await db.contacts()).length), 1);
    console.log("signed invitation retained when transport cannot start");
  }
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
  const delayedOffer = indirect
    ? offer
    : await a.evaluate(async (code) => {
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
  if (!indirect) await b.waitForFunction(() => window.firstCheckFailed, undefined, { timeout: 45000 });
  assert.equal(
    await b.evaluate(() => p.state.status),
    "connecting",
    "the answer must survive early ICE failure",
  );
  assert.ok(await b.evaluate((str) => p.state.code === str, answer), "the same answer must still work");
  assert.equal(await b.evaluate(async () => (await db.contacts()).length), 1);
  await a.evaluate((code) => p.accept(code), answer);
  await both(() => p.state.status === "online");
  if (indirect) {
    await both(() => p.state.stats?.relay);
    await both(
      () =>
        p.state.report?.local.relay > 0 && p.state.report.remote.relay > 0 && !p.state.report.local.host,
    );
    console.log("confirmed TURN-only candidate pairs at both endpoints");
  } else console.log("SDP validated, delayed manual answer connected after initial ICE failure");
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
  if (!indirect) {
    const offers = await Promise.all(
      [a, b].map(async (page) => {
        const { id, code } = await page.evaluate(async () => {
          p.close();
          p.prefs.ws = "";
          await p.begin();
          return { id: p.me.id, code: p.state.code };
        });
        return { id, code, page };
      }),
    );
    const [lower, higher] = offers.sort((l, r) => (l.id < r.id ? -1 : 1));
    // The stale answer was signed by B for A, regardless of key ordering.
    await assert.rejects(
      a.evaluate((code) => p.accept(code), answer),
      /Код для другой сессии/,
    );
    await assert.rejects(
      lower.page.evaluate((code) => p.accept(code), higher.code),
      /Вы оба/,
    );
    const response = await higher.page.evaluate(async (code) => {
      await p.accept(code);
      return p.state.code;
    }, lower.code);
    await lower.page.evaluate((code) => p.accept(code), response);
    await both(() => p.state.status === "online");
    await both(async () => (await db.contacts()).length === 1);
    console.log("simultaneous offers resolved; old answer rejected; no duplicate contacts");
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  for (const s of signal.clients) s.terminate();
  signal.close();
  relay?.kill();
  await vite.close();
}
