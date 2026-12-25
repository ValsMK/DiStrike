import { builtIn, ice, type Preferences } from "./types";
import { openBridge, type BridgeStatus } from "./relay";
import { version } from "../package.json";

// Only aggregate counts and numeric error codes are allowed in diagnostics.
// IPs, URLs, credentials, profile keys and raw SDP never leave this function.
export function candidateCounts(sdp: string) {
  const counts = { host: 0, srflx: 0, relay: 0 };
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith("a=candidate:")) continue;
    const type = line.split(/\s+/)[7];
    if (type === "host" || type === "srflx" || type === "relay") counts[type]++;
  }
  return counts;
}
type Counts = ReturnType<typeof candidateCounts>;
export type Report = {
  local: Counts;
  remote?: Counts;
  codes: number[];
  ms: number;
  complete: boolean;
  iceState: RTCIceConnectionState;
  stun: boolean;
  turn: boolean;
  bridge?: BridgeStatus;
};

export function formatCounts(n: Counts) {
  return [n.host, n.srflx, n.relay].join(" / ");
}
export function summary(r: Report) {
  return [
    "DiStrike " + version,
    "ICE " + r.iceState + " · " + r.ms + " ms" + (r.complete ? "" : " (partial)"),
    "host / srflx / relay",
    "local " + formatCounts(r.local),
    r.remote ? "remote " + formatCounts(r.remote) : "",
    "STUN " + Number(r.stun) + " · TURN " + Number(r.turn),
    r.bridge ? "iroh " + r.bridge : "",
    r.codes.length ? "ICE errors " + r.codes.join(", ") : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function advice(r: Report) {
  if (r.iceState === "completed" || r.iceState === "connected") return "Сетевой маршрут установлен.";
  if (r.bridge === "incompatible")
    return "Друг не передал данные встроенного TURN. Обновите оба приложения до 0.1.3 или новее и включите встроенный TURN на обоих ПК.";
  if (r.bridge === "unavailable")
    return "Бесплатный ретранслятор iroh недоступен. Проверьте сеть или укажите свой TURN.";
  if (r.bridge === "failed")
    return "Не удалось связать ретрансляторы. Проверьте сеть на обоих компьютерах или укажите свой TURN.";
  if (r.bridge && !r.local.relay)
    return "Нет локального маршрута TURN. Проверьте версию WebView2 и повторите подключение.";
  if (r.bridge === "ready" && r.local.relay)
    return "Встроенный TURN готов. Для связи через него нужен DiStrike 0.1.3 или новее на обоих компьютерах.";
  if (r.bridge === "linked") return "Ретрансляторы связаны. Проверяется канал WebRTC.";
  if (r.turn && !r.local.relay) {
    if (r.codes.includes(401) || r.codes.includes(441))
      return "TURN отклонил авторизацию. Проверьте логин, пароль и срок их действия.";
    return "TURN не выдал адрес. Проверьте доступность сервера, логин и пароль. Если UDP ограничен, попробуйте TURN по TLS на поддерживаемом порту.";
  }
  if (r.local.relay)
    return "TURN выдал адрес. Если нет соединения, проверьте второй компьютер и доступ к портам ретрансляции.";
  if (!r.local.host && !r.local.srflx)
    return "Нет доступных адресов. Проверьте сетевой адаптер и разрешения Windows.";
  if (!r.local.srflx)
    return r.stun
      ? "Есть только адреса устройства. Проверьте VPN и доступность STUN по UDP или укажите другой STUN."
      : "STUN отключён. Для связи через интернет укажите STUN или TURN.";
  if (r.remote && !r.remote.srflx && !r.remote.relay)
    return "У друга только адреса устройства. Попросите его проверить соединение в настройках сети.";
  if (r.iceState === "failed" || r.iceState === "disconnected")
    return "Прямой маршрут недоступен. Проверьте ограничения VPN и NAT. Для ретрансляции нужен TURN.";
  return "STUN вернул внешний адрес. Доступность прямой связи можно проверить только вместе с другом.";
}

export async function collect(
  pc: RTCPeerConnection,
  desc: RTCSessionDescriptionInit,
  p: Preferences,
  errors: Set<number>,
  signal: AbortSignal,
) {
  const start = performance.now();
  const config = pc.getConfiguration();
  const stun = !!p.stun && config.iceTransportPolicy !== "relay",
    turn = !!p.turn || (builtIn(p) && config.iceTransportPolicy === "relay");
  // The embedded server has exactly one allocation. Waiting for unrelated
  // VPN adapters here may consume the entire deadline for a relayed answer.
  const loopbackOnly =
    config.iceTransportPolicy === "relay" &&
    (builtIn(p) || /^turn:127\.0\.0\.1:\d+\?transport=udp$/.test(p.turn));
  await pc.setLocalDescription(desc);
  if (!signal.aborted && pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      // DS1 sends one snapshot, so a quiet interval does not establish that
      // all interfaces or relay transports have finished gathering.
      function done() {
        clearTimeout(deadline);
        pc.removeEventListener("icecandidate", changed);
        pc.removeEventListener("icegatheringstatechange", changed);
        signal.removeEventListener("abort", done);
        resolve();
      }
      function changed() {
        if (
          pc.iceGatheringState === "complete" ||
          (loopbackOnly && candidateCounts(pc.localDescription?.sdp ?? "").relay)
        )
          done();
      }
      const deadline = window.setTimeout(done, p.turn ? 18000 : 12000);
      signal.addEventListener("abort", done, { once: true });
      if (loopbackOnly) pc.addEventListener("icecandidate", changed);
      pc.addEventListener("icegatheringstatechange", changed);
      changed();
    });
  }
  signal.throwIfAborted();
  const sdp = pc.localDescription!.sdp;
  const report: Report = {
    local: candidateCounts(sdp),
    codes: [...errors],
    ms: Math.round(performance.now() - start),
    complete: pc.iceGatheringState === "complete",
    iceState: pc.iceConnectionState,
    stun,
    turn,
  };
  return { sdp, report };
}

export function trackErrors(pc: RTCPeerConnection) {
  const errors = new Set<number>();
  pc.addEventListener("icecandidateerror", (e) => {
    errors.add(e.errorCode);
  });
  return errors;
}

export async function diagnose(prefs: Preferences, signal: AbortSignal) {
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });
  let pc: RTCPeerConnection | undefined;
  try {
    const bridge = await openBridge(prefs, lifetime.signal);
    signal.throwIfAborted();
    pc = new RTCPeerConnection(ice(prefs, bridge?.server));
    const errors = trackErrors(pc);
    pc.createDataChannel("check");
    const { report } = await collect(pc, await pc.createOffer(), prefs, errors, signal);
    if (builtIn(prefs)) report.bridge = bridge ? "ready" : "unavailable";
    return report;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    pc?.close();
  }
}
