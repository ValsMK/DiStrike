import { isTauri } from "@tauri-apps/api/core";
export type Address = { id: string; name: string; avatar: number };
export type Line = {
  id: string;
  peer: string;
  mine: boolean;
  time: number;
  body: string;
  delivered: boolean;
};
export type AudioPrefs = {
  input: string;
  output: string;
  ns: boolean;
  agc: boolean;
  aec: boolean;
  volume: number;
};
export type Preferences = AudioPrefs & {
  ws: string;
  stun: string;
  turn: string;
  username: string;
  password: string;
  relay: boolean;
  autoTurn: boolean;
};
export const defaults: Preferences = {
  input: "",
  output: "",
  ns: true,
  agc: true,
  aec: true,
  volume: 90,
  ws: "",
  stun: "stun:stun.l.google.com:19302",
  turn: "",
  username: "",
  password: "",
  relay: false,
  autoTurn: isTauri(),
};
export function loadPrefs(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem("prefs") ?? "{}");
    return {
      ...defaults,
      // Respect users who deliberately disabled external servers in a previous build.
      autoTurn: defaults.autoTurn && saved.stun !== "",
      ...saved,
      password: "",
    };
  } catch {
    return defaults;
  }
}
export function builtIn(p: Preferences) {
  return isTauri() && p.autoTurn && !p.turn;
}
export function ice(p: Preferences, local?: RTCIceServer): RTCConfiguration {
  const iceServers: RTCIceServer[] = [];
  // The embedded TURN allocation is virtual. Its only valid destination is
  // the other allocation, never a host or public STUN candidate.
  const relayOnly = !!local || p.relay;
  if (p.stun && !relayOnly) {
    const urls = [...new Set(p.stun.trim().split(/[,;\s]+/))];
    if (urls.length > 4 || urls.some((u) => !/^stun:[^\s/?#@]+$/i.test(u)))
      throw Error("Укажите до четырёх адресов stun:сервер:порт через запятую");
    iceServers.push({ urls });
  }
  if (p.turn) {
    const urls = [...new Set(p.turn.trim().split(/[,;\s]+/))];
    if (
      urls.length > 4 ||
      urls.some((u) => !/^turns?:[^\s/?#@]+(?:\?transport=(?:udp|tcp))?$/i.test(u)) ||
      !p.username ||
      !p.password
    )
      throw Error("Для TURN нужны адрес, логин и пароль");
    iceServers.push({
      urls,
      username: p.username,
      credential: p.password,
    });
  }
  if (local) iceServers.push(local);
  if (p.relay && !p.turn && !builtIn(p)) throw Error("Укажите TURN или отключите режим «Только TURN»");
  return {
    iceServers,
    iceTransportPolicy: relayOnly ? "relay" : "all",
    bundlePolicy: "max-bundle",
  };
}
