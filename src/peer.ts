import type { Address, Preferences } from "./types";
import { builtIn, ice } from "./types";
import { openBridge, linkBridge, type Bridge, type BridgeStatus } from "./relay";
import { advice, candidateCounts, collect, trackErrors, type Report } from "./network";
import { repo } from "./store";
import { Voice } from "./audio";
import { pack, unpack, randomKey, utf } from "./encoding";
import { verify, seal, mailbox, invite, readInvite, readCard, type Session } from "./protocol";

type Statistics = {
  rtt?: number;
  relay: boolean;
  received: number;
  sent: number;
  loss?: number;
  localSpeech: boolean;
  remoteSpeech: boolean;
};
type State = {
  issue?: string;
  report?: Report;
  localOnly?: boolean;
  status: "idle" | "creating" | "waiting" | "connecting" | "online" | "reconnecting" | "failed";
  code: string;
  peer?: Address;
  voice: boolean;
  joining: boolean;
  mute: boolean;
  deaf: boolean;
  remoteVoice: boolean;
  remoteMute: boolean;
  typing: boolean;
  stats?: Statistics;
};
const initial: State = {
  status: "idle",
  code: "",
  voice: false,
  joining: false,
  mute: false,
  deaf: false,
  remoteVoice: false,
  remoteMute: false,
  typing: false,
};
type Hooks = {
  change: (s: State) => void;
  error: (e: unknown) => void;
  refresh: (id: string) => void;
  contact?: (profile: Address) => void;
  online: (p: Address) => void;
};
type Route = { url: string; owner: string; secret: string };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ttl = 10 * 60 * 1000;

export class Peer {
  state = { ...initial };
  private voice: Voice;
  private pc?: RTCPeerConnection;
  private dc?: RTCDataChannel;
  private route?: Route;
  private socket?: WebSocket;
  private retry = 0;
  private pin?: string;
  private nonce = "";
  private since = 0;
  private socketTimer = 0;
  private connectTimer = 0;
  private statsTimer = 0;
  private typingTimer = 0;
  private lastTyped = 0;
  private flushTimer = 0;
  private flushAfter = 0;
  private loadId = 0;
  private sent = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private statsBusy = false;
  private gathering = new AbortController();
  private bridge?: Bridge;
  private bridgeStatus?: BridgeStatus;
  private iceErrors = new Set<number>();
  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.hooks.change(this.state);
  }
  constructor(
    public me: Address,
    public prefs: Preferences,
    private hooks: Hooks,
  ) {
    this.voice = new Voice(prefs, hooks.error, () => {
      this.leave();
      hooks.error(Error("Микрофон отключён"));
    });
  }
  async configure(prefs: Preferences) {
    await this.voice.configure(prefs);
    this.prefs = prefs;
  }
  private drop() {
    this.gathering.abort();
    this.bridge = undefined;
    this.bridgeStatus = undefined;
    clearTimeout(this.connectTimer);
    clearInterval(this.statsTimer);
    clearTimeout(this.typingTimer);
    clearTimeout(this.flushTimer);
    this.flushTimer = this.flushAfter = 0;
    this.loadId++;
    this.voice.close();
    const pc = this.pc;
    this.pc = undefined;
    this.dc = undefined;
    pc?.close();
    this.sent.clear();
    this.queue = Promise.resolve();
    this.nonce = "";
  }
  close() {
    this.route = undefined;
    this.pin = undefined;
    this.retry = 0;
    clearTimeout(this.socketTimer);
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.drop();
    this.update({
      ...initial,
      issue: undefined,
      report: undefined,
      localOnly: false,
      mute: this.state.mute,
      deaf: this.state.deaf,
      peer: undefined,
      stats: undefined,
    });
  }
  private fail(e: unknown) {
    const report = this.state.report;
    const issue =
      e instanceof Error &&
      !(e instanceof DOMException) &&
      !(e instanceof TypeError) &&
      !(e instanceof SyntaxError)
        ? e.message
        : "Не получилось установить соединение. Проверьте параметры сети.";
    this.close();
    this.update({ status: "failed", issue, report });
    this.hooks.error(e);
  }
  private lost(pc: RTCPeerConnection) {
    if (pc !== this.pc) return;
    if (!this.route)
      return this.fail(
        Error(
          this.state.status === "online"
            ? "Связь прервалась. Для повторного подключения обменяйтесь новыми кодами."
            : "Не удалось открыть канал связи. Проверьте сеть и настройки STUN или TURN.",
        ),
      );
    this.drop();
    this.update({
      ...initial,
      mute: this.state.mute,
      deaf: this.state.deaf,
      code: this.state.code,
      status: "reconnecting",
      peer: undefined,
      stats: undefined,
    });
    this.socket?.close();
    if (!this.socket) this.reopen();
  }
  private async create(initiator: boolean, supportsBridge = true) {
    this.drop();
    this.gathering = new AbortController();
    const signal = this.gathering.signal;
    this.since = Date.now();
    this.update({ status: "creating", peer: undefined, localOnly: false, report: undefined });
    const prefs = this.prefs;
    if (builtIn(prefs)) {
      if (!supportsBridge && prefs.relay)
        throw Error("Для встроенного TURN обновите оба приложения до 0.1.3 и включите его на обоих ПК.");
      let bridge: Bridge | undefined;
      try {
        if (supportsBridge) bridge = await openBridge(prefs, signal);
      } catch (e) {
        if (signal.aborted) return;
        throw e;
      }
      if (signal.aborted) return;
      this.bridge = bridge;
      this.bridgeStatus = bridge ? "ready" : supportsBridge ? "unavailable" : "incompatible";
    }
    const pc = (this.pc = new RTCPeerConnection(ice(prefs, this.bridge?.server)));
    this.iceErrors = trackErrors(pc);
    pc.oniceconnectionstatechange = () => {
      if (pc === this.pc && this.state.report)
        this.update({ report: { ...this.state.report, iceState: pc.iceConnectionState } });
    };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      // ICE can fail before the host receives the answer, then recover on
      // an incoming check. Keep both transports alive until their deadline.
      if (this.state.status !== "online") return;
      if (pc.connectionState === "failed") this.lost(pc);
      if (pc.connectionState === "disconnected") {
        window.setTimeout(() => {
          if (pc.connectionState === "disconnected") this.lost(pc);
        }, 9000);
      }
    };
    if (initiator) {
      const transceiver = pc.addTransceiver("audio", { direction: "sendrecv" });
      const codecs = RTCRtpReceiver.getCapabilities("audio")?.codecs;
      if (codecs?.some((c) => c.mimeType.toLowerCase() === "audio/opus")) {
        transceiver.setCodecPreferences(
          [...codecs].sort(
            (a, b) => Number(b.mimeType === "audio/opus") - Number(a.mimeType === "audio/opus"),
          ),
        );
      }
      this.bind(pc, pc.createDataChannel("distrike/1", { ordered: true }));
    } else
      pc.ondatachannel = (event) => {
        if (this.pc !== pc || this.dc || event.channel.label !== "distrike/1") event.channel.close();
        else this.bind(pc, event.channel);
      };
    return pc;
  }
  private async local(pc: RTCPeerConnection, desc: RTCSessionDescriptionInit, to: string) {
    if (pc !== this.pc) return;
    const result = await collect(pc, desc, this.prefs, this.iceErrors, this.gathering.signal).catch(
      (e) => {
        if (pc === this.pc) throw e;
      },
    );
    if (!result) return;
    if (pc !== this.pc) return;
    const { sdp, report } = result;
    report.bridge = this.bridgeStatus;
    if (pc.remoteDescription) report.remote = candidateCounts(pc.remoteDescription.sdp);
    this.update({ report, localOnly: !report.local.srflx && !report.local.relay });
    if (!report.local.host && !report.local.srflx && !report.local.relay) throw Error(advice(report));
    return seal({
      type: desc.type as Session["type"],
      from: this.me,
      to,
      nonce: this.nonce,
      expires: Date.now() + ttl,
      bridge: report.local.relay ? this.bridge?.route : undefined,
      sdp,
    });
  }
  private timeout(pc: RTCPeerConnection, ms: number, waitingForCode = false) {
    clearTimeout(this.connectTimer);
    this.connectTimer = window.setTimeout(() => {
      if (this.pc !== pc || this.state.status === "online") return;
      if (this.route) this.lost(pc);
      else
        this.fail(
          Error(
            waitingForCode
              ? "Время действия приглашения истекло. Создайте новый код."
              : this.state.report?.bridge === "incompatible"
                ? "Обновите оба приложения до 0.1.3 и включите встроенный TURN на обоих ПК. Контакт сохранён."
                : this.state.report?.bridge
                  ? "Не удалось открыть канал WebRTC. Проверьте отчёт на обоих компьютерах. Контакт сохранён."
                  : "Связь не установлена. Проверьте STUN или настройте TURN. Контакт сохранён.",
          ),
        );
    }, ms);
  }
  private async offer() {
    const pc = await this.create(true);
    if (!pc || pc !== this.pc) return;
    this.nonce = randomKey();
    const data = await this.local(pc, await pc.createOffer(), this.pin ?? "");
    if (!data || this.pc !== pc) return;
    this.timeout(pc, this.route ? 55000 : ttl, !this.route);
    this.update({ status: "waiting" });
    return data;
  }
  private async applyRemote(pc: RTCPeerConnection, info: Session) {
    await pc.setRemoteDescription({ type: info.type, sdp: info.sdp });
    if (pc !== this.pc) return false;
    if (this.bridge) {
      const setStatus = (status: BridgeStatus) => {
        if (pc !== this.pc) return;
        this.bridgeStatus = status;
        if (this.state.report) this.update({ report: { ...this.state.report, bridge: status } });
      };
      if (info.bridge) {
        setStatus("connecting");
        void linkBridge(this.bridge, info.bridge, info.type === "answer").then(
          () => setStatus("linked"),
          () => setStatus("failed"),
        );
      } else {
        setStatus("incompatible");
        if (this.prefs.relay)
          throw Error(
            "У друга не включён встроенный TURN. Обновите оба приложения до 0.1.3 и включите его на обоих ПК.",
          );
      }
    }
    if (this.state.report)
      this.update({ report: { ...this.state.report, remote: candidateCounts(info.sdp) } });
    return true;
  }
  private async remember(profile: Address) {
    await repo.remember(profile);
    this.hooks.contact?.(profile);
  }
  async addFriend(code: string, pin?: string) {
    const profile = await readCard(code, this.me.id, pin);
    await this.remember(profile);
    return profile;
  }
  private async answer(info: Session) {
    const pc = await this.create(false, !!info.bridge);
    if (!pc || pc !== this.pc) return;
    this.nonce = info.nonce;
    this.update({ peer: info.from });
    if (!(await this.applyRemote(pc, info))) return;
    const trans = pc.getTransceivers().find((t) => t.receiver.track.kind === "audio");
    if (!trans) throw Error("В приглашении нет голосового канала");
    trans.direction = "sendrecv";
    const data = await this.local(pc, await pc.createAnswer(), info.from.id);
    if (!data || pc !== this.pc) return;
    this.timeout(pc, this.route ? 30000 : Math.min(ttl, info.expires - Date.now()), !this.route);
    this.update({ status: "connecting" });
    return data;
  }
  private async finish(info: Session) {
    const pc = this.pc;
    if (
      !pc ||
      pc.signalingState !== "have-local-offer" ||
      this.nonce !== info.nonce ||
      Date.now() - this.since > ttl
    )
      throw Error("Приглашение больше не активно");
    clearTimeout(this.connectTimer);
    this.update({ peer: info.from, status: "connecting", code: "" });
    if (await this.applyRemote(pc, info)) this.timeout(pc, 30000);
  }
  async begin(pin?: string) {
    this.close();
    this.pin = pin;
    try {
      if (this.prefs.ws) {
        const route = (this.route = {
          url: this.prefs.ws,
          owner: this.me.id,
          secret: randomKey(),
        });
        this.update({
          status: "connecting",
          code: invite(route.url, route.owner, route.secret),
        });
        await this.dial(route);
      } else {
        const offer = await this.offer();
        if (offer) {
          const code = await pack(offer);
          if (this.state.status === "waiting") this.update({ code });
        }
      }
    } catch (e) {
      this.fail(e);
    }
  }
  async accept(code: string, pin?: string) {
    const expect = this.state.status === "waiting" && !this.route;
    if (expect && code.startsWith("DSW1.")) throw Error("Вставьте ответный код, а не новое приглашение");
    if (code.startsWith("DSW1.")) {
      const route = readInvite(code);
      if (route.owner === this.me.id || (pin && pin !== route.owner))
        throw Error("Приглашение от другого профиля");
      this.close();
      this.route = route;
      this.pin = route.owner;
      this.update({ status: "connecting" });
      try {
        await this.dial(route);
      } catch (e) {
        if (this.route === route) this.fail(e);
      }
      return;
    }
    const previous = this.pc;
    const pendingNonce = this.nonce;
    const raw = await unpack(code);
    let info: Session;
    try {
      info = await verify(raw, this.me.id, expect ? this.pin : pin, expect ? pendingNonce : undefined);
    } catch (error) {
      if (!expect) throw error;
      // Simultaneous offers. Both parties keep the same offer. Never relax
      // nonce or recipient checks for an answer from another session.
      info = await verify(raw, this.me.id, this.pin).catch(() => {
        throw error;
      });
    }
    if (previous !== this.pc || this.nonce !== pendingNonce) return;
    // The user's explicit, signed exchange can succeed even without ICE.
    await this.remember(info.from);
    if (previous !== this.pc || this.nonce !== pendingNonce) return;
    if (expect && info.type === "offer" && this.me.id < info.from.id)
      throw Error(
        "Вы оба создали приглашение. Контакт сохранён. Отправьте свой код другу и дождитесь его ответного кода.",
      );
    try {
      if (info.type === "answer") await this.finish(info);
      else {
        this.close();
        this.pin = info.from.id;
        const answer = await this.answer(info);
        if (answer) {
          const result = await pack(answer);
          if (this.state.status === "connecting") this.update({ code: result });
        }
      }
    } catch (e) {
      this.fail(e);
    }
  }
  private reopen() {
    if (!this.route) return;
    clearTimeout(this.socketTimer);
    this.socketTimer = window.setTimeout(
      () => {
        if (this.route) this.dial(this.route).catch((e) => this.fail(e));
      },
      Math.min(15000, 800 * 2 ** Math.min(5, this.retry++)) + Math.random() * 350,
    );
  }
  private async dial(route: Route) {
    ice(this.prefs);
    const box = await mailbox(route.secret);
    if (route !== this.route) return;
    const creator = route.owner === this.me.id;
    const ws = (this.socket = new WebSocket(route.url));
    ws.onopen = () => ws.send((creator ? "0." : "1.") + box.hash);
    ws.onclose = (event) => {
      if (ws !== this.socket) return;
      this.socket = undefined;
      if (event.code === 4001 && this.state.status !== "online" && this.retry > 2)
        return this.fail(Error("Приглашение уже используется. Создайте новое."));
      if (this.state.status !== "online") {
        this.drop();
        this.update({ status: "reconnecting" });
      }
      this.reopen();
    };
    const send = async (data?: string) => {
      if (!data) return;
      const packet = await box.encrypt(data);
      if (this.socket === ws && ws.readyState === WebSocket.OPEN) ws.send(packet);
    };
    ws.onmessage = async (e) => {
      if (this.socket !== ws || this.state.status === "online") return;
      try {
        if (e.data === "ready") {
          this.update({ status: "waiting" });
          return;
        }
        if (e.data === "apart") {
          this.drop();
          this.update({ status: "waiting", peer: undefined });
          return;
        }
        if (e.data === "pair") {
          if (creator) await send(await this.offer());
          else this.update({ status: "connecting" });
          return;
        }
        if (typeof e.data !== "string") throw Error("Недопустимый сигнал");
        const info = await verify(
          await box.decrypt(e.data),
          this.me.id,
          this.pin,
          creator ? this.nonce : undefined,
        );
        if (ws !== this.socket) return;
        if (creator) await this.finish(info);
        else await send(await this.answer(info));
      } catch (err) {
        if (ws === this.socket) this.fail(err);
      }
    };
  }
  private bind(pc: RTCPeerConnection, dc: RTCDataChannel) {
    this.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 32768;
    dc.onbufferedamountlow = () => this.flush();
    dc.onclose = () => this.lost(pc);
    dc.onerror = () => this.lost(pc);
    let count = 0,
      start = 0;
    dc.onmessage = (event) => {
      if (pc !== this.pc) return;
      if (Date.now() - start > 1000) {
        count = 0;
        start = Date.now();
      }
      if (++count > 250 || typeof event.data !== "string" || event.data.length > 19000)
        return this.fail(Error("Превышен лимит входящих данных"));
      this.queue = this.queue
        .then(async () => {
          if (this.pc === pc) await this.receive(event.data, pc);
        })
        .catch((e) => {
          if (pc === this.pc) this.fail(e);
        });
    };
    dc.onopen = () => {
      if (pc !== this.pc || !this.state.peer) return;
      clearTimeout(this.connectTimer);
      const peer = this.state.peer;
      this.pin = peer.id;
      this.retry = 0;
      const trans = pc.getTransceivers().find((t) => t.receiver.track.kind === "audio");
      if (!trans) return this.fail(Error("Нет аудиоканала"));
      this.voice.connect(trans);
      this.update({ status: "online", code: "" });
      const saved = this.route ? repo.remember(peer) : Promise.resolve();
      saved
        .then(() => {
          if (pc === this.pc) {
            this.hooks.online(peer);
            this.flush();
          }
        })
        .catch(this.hooks.error);
      this.watchStats(pc);
      this.measure(pc);
    };
  }
  private send(data: unknown) {
    if (this.dc?.readyState === "open") this.dc.send(JSON.stringify(data));
  }
  private async receive(raw: string, pc: RTCPeerConnection) {
    const peer = this.state.peer?.id;
    if (!peer) throw Error("Нет собеседника");
    const m = JSON.parse(raw);
    if (
      m.t === "chat" &&
      typeof m.id === "string" &&
      uuid.test(m.id) &&
      typeof m.body === "string" &&
      m.body.trim() &&
      utf.encode(m.body).length <= 8192
    ) {
      const added = await repo.save({
        id: m.id,
        body: m.body,
        peer,
        time: Date.now(),
        mine: false,
        delivered: true,
      });
      if (this.pc !== pc) return;
      this.send({ t: "ack", id: m.id });
      if (added) this.hooks.refresh(peer);
      this.update({ typing: false });
    } else if (m.t === "ack" && this.sent.has(m.id)) {
      await repo.acknowledge(peer, m.id);
      if (this.pc !== pc) return;
      this.sent.delete(m.id);
      this.hooks.refresh(peer);
      if (this.sent.size === 0) this.flush();
    } else if (m.t === "voice" && typeof m.active === "boolean" && typeof m.mute === "boolean") {
      this.update({ remoteVoice: m.active, remoteMute: m.mute });
      this.gate();
    } else if (m.t === "typing") {
      this.update({ typing: true });
      clearTimeout(this.typingTimer);
      this.typingTimer = window.setTimeout(() => this.update({ typing: false }), 2200);
    }
  }
  async flush() {
    const dc = this.dc,
      peer = this.state.peer?.id;
    if (!peer || dc?.readyState !== "open" || this.flushTimer) return;
    // Pace backlog delivery to leave capacity for acknowledgments and audio.
    const delay = this.flushAfter - performance.now();
    if (delay > 0) {
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = 0;
        this.flush();
      }, Math.ceil(delay));
      return;
    }
    const token = ++this.loadId;
    try {
      const items = await repo.history(peer, true);
      if (token !== this.loadId) return;
      this.flushAfter = performance.now() + 120;
      for (const m of items) {
        if (
          dc !== this.dc ||
          dc.readyState !== "open" ||
          dc.bufferedAmount > 131072 ||
          this.sent.size >= 8
        )
          return;
        if (this.sent.has(m.id)) continue;
        this.sent.add(m.id);
        this.send({ t: "chat", id: m.id, body: m.body });
      }
    } catch (e) {
      this.hooks.error(e);
    }
  }
  typing() {
    if (Date.now() - this.lastTyped > 900) {
      this.send({ t: "typing" });
      this.lastTyped = Date.now();
    }
  }
  private gate() {
    const s = this.state;
    this.voice.gate(s.voice && s.remoteVoice && !s.mute, s.voice && s.remoteVoice && !s.deaf);
  }
  private announce() {
    this.gate();
    this.send({ t: "voice", active: this.state.voice, mute: this.state.mute });
  }
  private watchStats(pc: RTCPeerConnection) {
    clearInterval(this.statsTimer);
    this.statsTimer = window.setInterval(() => this.measure(pc), this.state.voice ? 300 : 3000);
  }
  async join() {
    if (this.state.status !== "online" || this.state.joining || this.state.voice) return;
    this.update({ joining: true });
    try {
      if (await this.voice.join()) {
        this.update({ voice: true });
        if (this.pc) this.watchStats(this.pc);
        this.announce();
      }
    } catch (e) {
      this.voice.leave();
      this.hooks.error(e);
    } finally {
      this.update({ joining: false });
    }
  }
  leave() {
    this.voice.leave();
    this.update({ voice: false, joining: false });
    if (this.pc) this.watchStats(this.pc);
    this.announce();
  }
  toggle(key: "deaf" | "mute") {
    this.update({ [key]: !this.state[key] });
    this.announce();
  }
  private async measure(pc: RTCPeerConnection) {
    if (this.statsBusy) return;
    this.statsBusy = true;
    try {
      const report = await pc.getStats();
      if (this.pc !== pc) return;
      const stats: Statistics = {
        sent: 0,
        received: 0,
        relay: false,
        localSpeech: false,
        remoteSpeech: false,
      };
      report.forEach((r) => {
        if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") {
          if (r.currentRoundTripTime != null) stats.rtt = Math.round(r.currentRoundTripTime * 1000);
          stats.relay = [r.localCandidateId, r.remoteCandidateId].some(
            (id) => report.get(id)?.candidateType === "relay",
          );
          stats.received = r.bytesReceived;
          stats.sent = r.bytesSent;
        }
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          stats.remoteSpeech = r.audioLevel > 0.025;
          if (r.packetsReceived)
            stats.loss = Math.max(0, (100 * r.packetsLost) / (r.packetsLost + r.packetsReceived));
        }
        if (r.type === "media-source" && r.kind === "audio") stats.localSpeech = r.audioLevel > 0.025;
      });
      this.update({ stats });
    } catch {
      /* Closing a connection can cancel getStats. */
    } finally {
      this.statsBusy = false;
    }
  }
}
