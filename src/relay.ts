import { invoke } from "@tauri-apps/api/core";
import { builtIn, type Preferences } from "./types";

export type RelayRoute = { key: string; relay: string; port: number };
type Local = { route: RelayRoute; url: string; password: string };
export type Bridge = { route: RelayRoute; server: RTCIceServer };
export type BridgeStatus = "ready" | "unavailable" | "incompatible" | "connecting" | "linked" | "failed";

export function validRoute(r: RelayRoute) {
  // Native code additionally requires membership of the built-in relay map.
  return (
    r != null &&
    typeof r.key === "string" &&
    /^[0-9a-f]{64}$/.test(r.key) &&
    typeof r.relay === "string" &&
    r.relay.length <= 128 &&
    r.relay.startsWith("https://") &&
    Number.isInteger(r.port) &&
    r.port >= 49152 &&
    r.port <= 65535
  );
}

export async function openBridge(p: Preferences, signal: AbortSignal): Promise<Bridge | undefined> {
  if (!builtIn(p)) return;
  let local: Local;
  try {
    local = await invoke<Local>("turn_open");
  } catch {
    if (p.relay)
      throw Error("Встроенный TURN недоступен. Проверьте доступ к iroh или укажите свой TURN.");
    return;
  }
  const { route, url, password } = local;
  const stop = () => {
    void invoke("turn_close", { key: route.key }).catch(() => {});
  };
  if (signal.aborted) {
    stop();
    signal.throwIfAborted();
  }
  signal.addEventListener("abort", stop, { once: true });
  return { route, server: { urls: url, username: "distrike", credential: password } };
}

export function linkBridge(local: Bridge, remote: RelayRoute, dial: boolean) {
  return invoke<void>("turn_link", { key: local.route.key, remote, dial });
}
