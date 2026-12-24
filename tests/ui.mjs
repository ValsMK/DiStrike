import { chromium } from "playwright-core";
import { preview } from "vite";
import { start } from "../server/index.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

const native = process.argv.includes("--native");
const viaIroh = native && process.argv.includes("--iroh");
const mixed = viaIroh && process.argv.includes("--mixed");
const scope = native ? "desktop" : "web";
const args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--mute-audio"];
const browsers = [],
  children = [],
  issues = [];
let web, signal;
mkdirSync("test-results", { recursive: true });
async function instance() {
  let page;
  if (native) {
    const listener = createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    listener.close();
    const tag = randomUUID();
    const proc = spawn(
      join(process.env.CARGO_TARGET_DIR ?? "src-tauri/target", "release", "distrike.exe"),
      [],
      {
        windowsHide: true,
        env: {
          ...process.env,
          DISTRIKE_TEST_PROFILE: tag,
          WEBVIEW2_USER_DATA_FOLDER: join(tmpdir(), "DiStrike-tests", tag, "webview"),
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [...args, "--remote-debugging-port=" + port].join(" "),
        },
      },
    );
    children.push(proc);
    proc.on("error", console.error);
    for (let i = 0; i < 100; i++) {
      if (proc.exitCode !== null) throw Error("Desktop exit " + proc.exitCode);
      await delay(200);
      const endpoint = "http://127.0.0.1:" + port;
      const targets = await fetch(endpoint + "/json/list")
        .then((r) => r.json())
        .catch(() => []);
      if (!targets.some((t) => t.url.includes("tauri.localhost"))) continue;
      const browser = await chromium.connectOverCDP(endpoint);
      browsers.push(browser);
      page = browser
        .contexts()[0]
        .pages()
        .find((p) => p.url().includes("tauri.localhost"));
      if (page) break;
    }
    if (!page) throw Error("WebView2 connection timed out");
  } else {
    const browser = await chromium.launch({ channel: "msedge", args });
    browsers.push(browser);
    page = await browser.newPage({ viewport: { width: 1260, height: 810 } });
    await page.goto(web.resolvedUrls.local[0]);
  }
  page.setDefaultTimeout(viaIroh ? 48000 : 16000);
  page.on("pageerror", (e) => issues.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 200));
  });
  await page.locator(".profile").waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const btn = (page, title) => page.getByRole("button", { name: title, exact: true }).first();
const click = (page, title) => btn(page, title).click();
const snap = (p, name) => p.screenshot({ path: "test-results/" + scope + "-" + name + ".png" });
const check = async (page, name) => {
  const force = viaIroh && (!mixed || name === "Орион");
  await page.locator(".who").click();
  await page.getByLabel("Отображаемое имя").fill(name);
  await click(page, name === "Ветер" ? "Аватар 3" : "Аватар 1");
  await click(page, "Сохранить");
  await click(page, "Диагностика подключения");
  await click(page, "Настройки сети");
  await page.getByLabel(/^STUN/).fill("");
  if (native) {
    const builtin = page.getByLabel("Встроенный TURN через iroh");
    assert.ok(await builtin.isChecked());
    if (force) await page.getByLabel("Только через TURN").check();
    if (!viaIroh) await builtin.uncheck();
  }
  await click(page, "Проверить сеть");
  await page.locator(".network-report").waitFor();
  const report = await page.locator(".network-report pre").textContent();
  assert.match(report, viaIroh ? /STUN 0 · TURN 1/ : /STUN 0 · TURN 0/);
  if (viaIroh) {
    assert.match(report, /iroh ready/);
    assert.match(report, force ? /local 0 \/ 0 \/ [1-9]/ : /local \d+ \/ 0 \/ [1-9]/);
    console.log("native TURN allocation obtained, public iroh relay connected");
  }
  assert.doesNotMatch(report, /candidate:|\d+\.\d+\.\d+\.\d+/);
  await click(page, "Сохранить");
};
async function send(p, body) {
  await p.getByLabel("Сообщение", { exact: true }).fill(body);
  await click(p, "Отправить");
}
let a, b;
try {
  if (!native) web = await preview({ preview: { port: 0, host: "127.0.0.1" } });
  a = await instance();
  await snap(a, "start");
  if (!native) {
    await a.setViewportSize({ width: 860, height: 590 });
    await a.locator(".members").waitFor({ state: "hidden" });
    await snap(a, "compact");
    await a.setViewportSize({ width: 1260, height: 810 });
  }
  b = await instance();
  await check(a, "Орион");
  await check(b, "Ветер");
  const cards = [];
  for (const p of [a, b]) {
    await p.evaluate(() => {
      window.rtcCalls = 0;
      window.RTCPeerConnection = class {
        constructor() {
          window.rtcCalls++;
          throw new Error("WebRTC unavailable");
        }
      };
    });
    if (!native) await p.context().setOffline(true);
    await p.locator(".system").getByText("Добавить друга").click();
    const card = await p.getByLabel("Мой код друга", { exact: true }).inputValue();
    assert.match(card, /^DSF1\./);
    cards.push(card);
  }
  await snap(a, "friend");
  for (const [i, p] of [a, b].entries()) {
    const dialog = p.locator("dialog");
    await dialog.getByText("Ввести код", { exact: true }).click();
    await p.getByLabel("Входящий код", { exact: true }).fill(cards[1 - i]);
    await dialog.getByRole("button", { name: "Добавить друга", exact: true }).click();
    await dialog.getByText("Контакт сохранён").waitFor();
    await click(p, "Открыть диалог");
    await p.locator(".thread").waitFor();
    assert.equal(await p.evaluate(() => window.rtcCalls), 0);
    if (!native) await p.context().setOffline(false);
    await p.reload();
    await p.locator(".channels .person").getByText("Не подключён").waitFor();
    assert.equal(await p.locator(".channels .person").count(), 1);
  }
  console.log("both friends persisted without WebRTC across reload; network report omits IPs");
  await send(a, "Моя заметка");
  await a.reload();
  await a.getByText("Моя заметка", { exact: true }).waitFor();
  await a.locator(".who").getByText("Орион").waitFor();
  console.log("identity and note survived reload");
  for (const p of [a, b])
    await p.evaluate(() => {
      const Original = window.RTCPeerConnection;
      window.RTCPeerConnection = class extends Original {
        constructor(...args) {
          super(...args);
          window.testPeer = this;
        }
      };
    });
  await a.locator(".system").getByText("Добавить друга").click();
  await click(a, "Создать приглашение");
  const get = (p) => p.getByLabel("Исходящий код", { exact: true }).inputValue();
  const first = await get(a);
  await b.locator(".system").getByText("Ввести код").click();
  const submit = async (p, str) => {
    await p.getByLabel("Входящий код", { exact: true }).fill(str);
    await click(p, "Подключиться");
  };
  await submit(b, first);
  const answer = await get(b);
  if (viaIroh) await delay(mixed ? 45000 : 22000);
  await b.getByText("Ожидаем, пока друг введёт ответ").waitFor();
  await b.locator(".channels .person").filter({ hasText: "Орион" }).getByText("Не подключён").waitFor();
  assert.equal(await b.locator(".members-list .person").count(), 1);
  await submit(a, answer);
  for (const p of [a, b]) await p.locator(".thread").waitFor();
  if (viaIroh) {
    for (const p of [a, b])
      await p.waitForFunction(async () => {
        const stats = await window.testPeer.getStats();
        return [...stats.values()].some(
          (s) =>
            s.type === "candidate-pair" &&
            s.state === "succeeded" &&
            s.nominated &&
            stats.get(s.localCandidateId)?.candidateType === "relay" &&
            stats.get(s.remoteCandidateId)?.candidateType === "relay",
        );
      });
    console.log("confirmed two nominated TURN-only pairs after delayed answer");
  }
  await send(a, "Ты на связи?");
  await b.getByText("Ты на связи?", { exact: true }).waitFor();
  if (viaIroh) {
    const body = "Длинное сообщение для проверки передачи через TURN. ".repeat(45);
    await send(a, body.trim());
    await b.getByText(body.trim(), { exact: true }).waitFor();
    console.log("large SCTP message received over TURN");
  }
  await send(b, "Да, всё слышно?");
  await a.getByText("Да, всё слышно?", { exact: true }).waitFor();
  await a.locator("[title=Доставлено]").nth(viaIroh ? 1 : 0).waitFor();
  console.log("invite via UI, bidirectional messages and ACK");
  for (const p of [a, b]) await click(p, "Войти в голосовой чат");
  for (const p of [a, b])
    await p.locator(".members-list").getByText("В голосовом чате").nth(1).waitFor();
  for (const p of [a, b])
    await p.waitForFunction(async () => {
      const items = await window.testPeer.getStats();
      return [...items.values()].some(
        (stat) =>
          stat.type === "inbound-rtp" &&
          stat.kind === "audio" &&
          stat.totalAudioEnergy > 0 &&
          items.get(stat.codecId).mimeType.toLowerCase() === "audio/opus",
      );
    });
  console.log("confirmed bidirectional Opus energy in the app");
  await snap(a, "chat");
  await a.locator(".channels .channel").filter({ hasText: "Голосовой чат" }).click();
  await a.getByText("Идёт разговор").waitFor();
  await snap(a, "call");
  await click(a, "Отключить микрофон");
  await click(a, "Отключить звук");
  await click(a, "Выйти из голосового чата");
  await click(b, "Выйти из голосового чата");
  console.log("two voice participants, mute, deafen and leave");
  const id = await b.locator(".thread h2").textContent();
  await b.reload();
  await b.locator(".channels .person").filter({ hasText: id }).click();
  await b.getByText("Ты на связи?", { exact: true }).waitFor();
  await click(b, "Поиск по истории · Ctrl+F");
  await b.getByLabel("Поиск по истории", { exact: true }).fill("слышно");
  await b.getByText("Ты на связи?", { exact: true }).waitFor({ state: "hidden" });
  await click(b, "Закрыть поиск");
  await send(b, "Сообщение без сети");
  await b.locator('[title="В очереди"]').waitFor();
  await a.reload();
  await click(a, "Диагностика подключения");
  await click(a, "Настройки сети");
  signal = start(0);
  await once(signal, "listening");
  await a.getByLabel(/^Сервер сигнализации/).fill("ws://127.0.0.1:" + signal.address().port);
  await click(a, "Сохранить");
  await a.locator(".channels .person").filter({ hasText: "Ветер" }).click();
  await click(a, "Подключить");
  await click(a, "Создать приглашение");
  const wsInvite = await get(a);
  assert.ok(wsInvite.startsWith("DSW1."));
  await click(b, "Подключить");
  await b.locator("dialog").getByText("Ввести код").click();
  await submit(b, wsInvite);
  await a.getByText("Сообщение без сети", { exact: true }).waitFor();
  await b.locator('[title="В очереди"]').waitFor({ state: "hidden" });
  console.log("pinned reconnect via local signaling and offline queue");
  assert.deepEqual(issues, []);
  console.log("persisted history and search, no page errors");
} catch (err) {
  console.error(issues);
  if (viaIroh)
    for (const p of [a, b])
      if (p)
        console.log(
          await p
            .evaluate(async () => {
              const pc = window.testPeer;
              const pairs = [];
              for (const r of (await pc?.getStats())?.values() ?? [])
                if (r.type === "candidate-pair")
                  pairs.push({
                    state: r.state,
                    sent: r.requestsSent,
                    recv: r.requestsReceived,
                    responses: r.responsesReceived,
                    nominated: r.nominated,
                  });
              return {
                connection: pc?.connectionState,
                ice: pc?.iceConnectionState,
                pairs: pairs.slice(0, 8),
                status: document.querySelector(".network-report pre")?.textContent,
                warning: document.querySelector(".warning,.issue")?.textContent?.slice(0, 175),
              };
            })
            .catch(() => "no diagnostics"),
        );
  for (const [i, page] of [a, b].entries()) if (page) await snap(page, "error" + i).catch(() => {});
  throw err;
} finally {
  for (const b of browsers) await b.close().catch(() => {});
  for (const child of children) if (child.exitCode === null) child.kill();
  if (signal) {
    for (const socket of signal.clients) socket.terminate();
    signal.close();
  }
  await web?.close();
}
