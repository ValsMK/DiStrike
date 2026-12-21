import type { AudioPrefs } from "./types";

export async function capture(p: AudioPrefs) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error("Для микрофона требуется WebView2 с доступом к устройствам");
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        deviceId: p.input ? { exact: p.input } : undefined,
        echoCancellation: p.aec,
        noiseSuppression: p.ns,
        autoGainControl: p.agc,
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 48000 },
      },
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "NotAllowedError")
      throw Error("Разрешите доступ к микрофону в Windows и в приложении");
    throw Error("Микрофон недоступен. Проверьте устройство ввода.");
  }
}

export const stop = (s?: MediaStream) =>
  s?.getTracks().forEach((t) => t.stop());
export class Voice {
  private speaker = new Audio();
  private stream?: MediaStream;
  private sender?: RTCRtpSender;
  private epoch = 0;
  private prefs: AudioPrefs;
  constructor(
    p: AudioPrefs,
    private onError: (err: unknown) => void,
    private onEnd: () => void,
  ) {
    this.prefs = p;
    this.speaker.autoplay = true;
    this.speaker.muted = true;
    this.speaker.volume = p.volume / 100;
  }
  connect(transceiver: RTCRtpTransceiver) {
    this.sender = transceiver.sender;
    this.speaker.srcObject = new MediaStream([transceiver.receiver.track]);
  }
  async configure(p: AudioPrefs) {
    if ("setSinkId" in this.speaker && this.speaker.sinkId !== p.output) {
      await this.speaker.setSinkId(p.output);
    }
    this.speaker.volume = p.volume / 100;
    this.prefs = p;
  }
  async join() {
    const token = ++this.epoch;
    const stream = await capture(this.prefs);
    if (this.epoch !== token || !this.sender) {
      stop(stream);
      return false;
    }
    const [track] = stream.getAudioTracks();
    track.enabled = false;
    try {
      await this.configure(this.prefs);
      await this.sender.replaceTrack(track);
      if (this.epoch !== token) {
        stop(stream);
        return false;
      }
      this.stream = stream;
      track.onended = this.onEnd;
      const params = this.sender.getParameters();
      if (params.encodings?.length) {
        params.encodings[0].maxBitrate = 64000;
        this.sender.setParameters(params).catch(() => {}); // use the negotiated default if unsupported
      }
      await this.speaker
        .play()
        .catch(() =>
          this.onError(
            Error(
              "Не удалось воспроизвести звук. Проверьте устройство вывода.",
            ),
          ),
        );
      return this.epoch === token;
    } catch (e) {
      stop(stream);
      throw e;
    }
  }
  gate(send: boolean, listen: boolean) {
    if (this.stream) this.stream.getAudioTracks()[0].enabled = send;
    this.speaker.muted = !listen;
  }
  leave() {
    ++this.epoch;
    this.speaker.muted = true;
    stop(this.stream);
    this.stream = undefined;
    this.sender?.replaceTrack(null).catch(() => {});
  }
  close() {
    this.leave();
    this.speaker.srcObject = null;
    this.sender = undefined;
  }
}
