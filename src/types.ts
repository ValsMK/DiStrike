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
};
export function loadPrefs(): Preferences {
  try {
    return {
      ...defaults,
      ...JSON.parse(localStorage.getItem("prefs") ?? "{}"),
      password: "",
    };
  } catch {
    return defaults;
  }
}
export function ice(p: Preferences): RTCConfiguration {
  const iceServers: RTCIceServer[] = [];
  if (p.stun && !p.relay) {
    if (!/^stun:[^\s/]+$/i.test(p.stun)) throw Error("Проверьте адрес STUN");
    iceServers.push({ urls: p.stun });
  }
  if (p.turn) {
    if (!/^turns?:[^\s/]+$/i.test(p.turn) || !p.username || !p.password)
      throw Error("Для TURN нужны адрес, логин и пароль");
    iceServers.push({
      urls: p.turn,
      username: p.username,
      credential: p.password,
    });
  }
  if (p.relay && !p.turn)
    throw Error("Укажите TURN или отключите режим «Только TURN»");
  return {
    iceServers,
    iceTransportPolicy: p.relay ? "relay" : "all",
    bundlePolicy: "max-bundle",
  };
}
