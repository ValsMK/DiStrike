import { useEffect, useState } from "react";
import { Mic, Radio, UserRound, Square } from "lucide-react";
import { Avatar } from "./art";
import { capture, stop } from "./audio";
import { ice, type Preferences, type Address } from "./types";
import { parseSocket } from "./encoding";
import { validName } from "./protocol";
import { CopyText, describe, Modal } from "./ui";
import { repo } from "./store";
import type { Peer } from "./peer";
import { NetworkCheck } from "./diagnostics";
import { isTauri } from "@tauri-apps/api/core";

function MicCheck({ prefs, refresh }: { prefs: Preferences; refresh: () => void }) {
  const [enabled, set] = useState(false),
    [level, meter] = useState(0),
    [error, fail] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let disposed = false,
      stream: MediaStream | undefined,
      context: AudioContext | undefined,
      id = 0;
    capture(prefs)
      .then(async (s) => {
        if (disposed) {
          stop(s);
          return;
        }
        stream = s;
        refresh();
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        context.createMediaStreamSource(s).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        await context.resume();
        if (disposed) return;
        id = window.setInterval(() => {
          analyser.getFloatTimeDomainData(samples);
          meter(Math.min(1, Math.sqrt(samples.reduce((v, n) => v + n * n, 0) / samples.length) * 6));
        }, 60);
      })
      .catch((e) => {
        if (!disposed) {
          fail(describe(e));
          set(false);
        }
      });
    return () => {
      disposed = true;
      clearInterval(id);
      stop(stream);
      context?.close();
    };
  }, [enabled, prefs.input, prefs.ns, prefs.aec, prefs.agc]);
  return (
    <div>
      <div className="row">
        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            fail("");
            set(!enabled);
          }}
        >
          {enabled ? <Square /> : <Mic />}
          {enabled ? "Остановить" : "Проверить микрофон"}
        </button>
        <div className="meter">
          <div style={{ width: (enabled ? level * 100 : 0) + "%" }} />
        </div>
      </div>
      {error && <p className="warning">{error}</p>}
    </div>
  );
}
export function Settings({
  peer,
  start,
  close,
  changed,
}: {
  peer: Peer;
  start: number;
  close: () => void;
  changed: () => void;
}) {
  const [tab, switchTab] = useState(start),
    [prefs, update] = useState(peer.prefs),
    [me, set] = useState<Address>(peer.me);
  const [devices, list] = useState<MediaDeviceInfo[]>([]),
    [error, fail] = useState("");
  function refresh() {
    navigator.mediaDevices
      ?.enumerateDevices()
      .then(list)
      .catch((e) => fail(describe(e)));
  }
  useEffect(() => {
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refresh);
  }, []);
  function field(id: "stun" | "turn" | "ws" | "username" | "password", label: string, hint = "") {
    return (
      <label>
        {label}
        <input
          type={id === "password" ? "password" : "text"}
          placeholder={hint}
          value={prefs[id]}
          autoComplete="off"
          maxLength={256}
          onChange={(e) => update({ ...prefs, [id]: e.target.value.trim() })}
        />
      </label>
    );
  }
  function check(id: "aec" | "agc" | "ns" | "relay" | "autoTurn", label: string) {
    return (
      <label className="between">
        {label}
        <input
          type="checkbox"
          className="switch"
          checked={prefs[id]}
          onChange={(e) => update({ ...prefs, [id]: e.target.checked })}
        />
      </label>
    );
  }
  function device(id: "input" | "output", label: string) {
    return (
      <label>
        {label}
        <select value={prefs[id]} onChange={(e) => update({ ...prefs, [id]: e.target.value })}>
          <option value="">Как в системе</option>
          {devices
            .filter((d) => d.kind === "audio" + id && d.deviceId && d.deviceId !== "default")
            .map((d, i) => (
              <option value={d.deviceId} key={d.deviceId}>
                {d.label || label + " " + (i + 1)}
              </option>
            ))}
        </select>
      </label>
    );
  }
  async function save() {
    try {
      const next = { ...me, name: me.name.trim() };
      if (!validName(next.name)) throw Error("Введите имя от 1 до 28 символов");
      if (prefs.ws) parseSocket(prefs.ws);
      if (tab === 2 || prefs.turn !== peer.prefs.turn || prefs.stun !== peer.prefs.stun) ice(prefs);
      await peer.configure(prefs);
      await repo.profile(next);
      peer.me = next;
      localStorage.setItem("prefs", JSON.stringify({ ...prefs, password: "" }));
      changed();
      close();
    } catch (e) {
      fail(describe(e));
    }
  }
  return (
    <Modal title="Настройки" close={close}>
      <div className="tabs">
        {["Профиль", "Звук", "Сеть"].map((t, i) => (
          <button
            type="button"
            className={tab === i ? "selected" : ""}
            key={i}
            onClick={() => switchTab(i)}
          >
            {i === 0 ? <UserRound /> : i === 1 ? <Mic /> : <Radio />}
            {t}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {tab === 0 ? (
          <div className="stack">
            <label>
              Отображаемое имя
              <input
                autoFocus
                maxLength={28}
                value={me.name}
                onChange={(e) => set({ ...me, name: e.target.value })}
              />
            </label>
            <div>
              <label>Аватар</label>
              <div className="between mt-2">
                {Array.from({ length: 6 }, (_, n) => (
                  <button
                    type="button"
                    key={n}
                    className={"pick " + (me.avatar === n ? "chosen" : "")}
                    aria-label={"Аватар " + (n + 1)}
                    onClick={() => set({ ...me, avatar: n })}
                  >
                    <Avatar n={n} size={43} />
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label>Ваш ID</label>
              <code className="key">{me.id}</code>
              <CopyText value={me.id} title="Скопировать ID" />
            </div>
            <p className="hint">
              Профиль хранится на этом компьютере. Друг увидит новое имя и аватар при следующем
              подключении.
            </p>
          </div>
        ) : tab === 1 ? (
          <div className="stack">
            {device("input", "Микрофон")}
            <MicCheck prefs={prefs} refresh={refresh} />
            {"setSinkId" in HTMLMediaElement.prototype && device("output", "Динамики или наушники")}
            <label>
              Громкость собеседника · {prefs.volume}%
              <input
                aria-label="Громкость собеседника"
                type="range"
                min="0"
                max="100"
                value={prefs.volume}
                onChange={(e) => update({ ...prefs, volume: Number(e.target.value) })}
              />
            </label>
            {check("ns", "Подавление шума")}
            {check("aec", "Эхоподавление")}
            {check("agc", "Автоматическая регулировка усиления")}
            <p className="hint">
              Проверка откроет доступ к списку устройств. Изменения микрофона вступят в силу при
              следующем входе в голосовой чат.
            </p>
          </div>
        ) : (
          <div className="stack">
            {field("ws", "Сервер сигнализации · необязательно", "wss://ваш-сервер")}
            <p className="hint">
              Оставьте пустым для обмена двумя кодами. Свой сервер позволяет подключаться по одному
              приглашению.
            </p>
            {field("stun", "STUN · очистите для локальной сети", "stun:сервер:3478")}
            <p className="hint">
              Можно перечислить несколько адресов через запятую. Серверы видят ваш IP при проверке и
              подключении.
            </p>
            {!prefs.relay && !prefs.stun.includes("stun.cloudflare.com") && (
              <button
                type="button"
                className="link"
                onClick={() =>
                  update({
                    ...prefs,
                    stun: [prefs.stun, "stun:stun.cloudflare.com:3478"].filter(Boolean).join(","),
                  })
                }
              >
                Добавить STUN Cloudflare
              </button>
            )}
            {isTauri() && !prefs.turn && (
              <>
                {check("autoTurn", "Встроенный TURN через iroh")}
                <p className="hint">
                  Для двух клиентов от 0.1.3. Ретрансляторы iroh видят IP и объём трафика. Пароль
                  создаётся автоматически. Для изолированной сети отключите этот режим и очистите STUN.
                </p>
              </>
            )}
            {field("turn", "Свой TURN · заменяет встроенный", "turns:сервер:443?transport=tcp")}
            {(prefs.turn || !prefs.autoTurn) && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  {field("username", "Логин TURN")}
                  {field("password", "Пароль TURN")}
                </div>
                <p className="hint">
                  Пароль своего TURN хранится в памяти до выхода. Для UDP и TLS можно указать два адреса
                  с общим логином через запятую.
                </p>
              </>
            )}
            {check("relay", "Только через TURN")}
            <p className="hint">
              Встроенный TURN использует отдельный маршрут. Если iroh недоступен при запуске, возможна
              прямая связь, пока выключен режим «Только через TURN». Для прямой связи отключите
              встроенный TURN.
            </p>
            <NetworkCheck prefs={prefs} />
          </div>
        )}
        {error && <p className="warning">{error}</p>}
        <footer>
          <button type="button" className="btn secondary" onClick={close}>
            Отмена
          </button>
          <button className="btn primary">Сохранить</button>
        </footer>
      </form>
    </Modal>
  );
}
