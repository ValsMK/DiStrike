import { ice, type Preferences } from "./types";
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
    r.codes.length ? "ICE errors " + r.codes.join(", ") : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function advice(r: Report) {
  if (r.iceState === "completed" || r.iceState === "connected") return "Сетевой маршрут установлен.";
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
  const stun = !!p.stun && !p.relay,
    turn = !!p.turn;
  await pc.setLocalDescription(desc);
  if (!signal.aborted && pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      // Wait for late server responses on VPN adapters. Once the requested
      // kinds are available, do not wait for unrelated interfaces to time out.
      let quiet = 0;
      function done() {
        clearTimeout(deadline);
        clearTimeout(quiet);
        pc.removeEventListener("icecandidate", changed);
        pc.removeEventListener("icegatheringstatechange", changed);
        signal.removeEventListener("abort", done);
        resolve();
      }
      function changed() {
        if (pc.iceGatheringState === "complete") return done();
        const c = candidateCounts(pc.localDescription?.sdp ?? "");
        if ((!stun || c.srflx) && (!turn || c.relay) && (c.host || c.relay || c.srflx)) {
          clearTimeout(quiet);
          quiet = window.setTimeout(done, 750);
        }
      }
      const deadline = window.setTimeout(done, turn ? 18000 : 12000);
      signal.addEventListener("abort", done, { once: true });
      pc.addEventListener("icecandidate", changed);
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
  const pc = new RTCPeerConnection(ice(prefs));
  const errors = trackErrors(pc);
  try {
    pc.createDataChannel("check");
    const { report } = await collect(pc, await pc.createOffer(), prefs, errors, signal);
    return report;
  } finally {
    pc.close();
  }
}
