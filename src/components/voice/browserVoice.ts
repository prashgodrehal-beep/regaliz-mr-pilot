"use client";
/**
 * Browser voice engine (demo provider).
 *   Ears  = Web Speech API SpeechRecognition (Chrome/Edge; sends audio to the browser vendor's service)
 *   Mouth = speechSynthesis
 *   Meter = getUserMedia + AnalyserNode
 *
 * Implements the VoiceEngine contract so a Sarvam / Deepgram / ElevenLabs engine can replace it.
 * Rep audio is never recorded or uploaded by this app.
 */

export type EngineState = "connecting" | "listening" | "customer" | "muted" | "disconnected";
export type InputMode = "handsfree" | "ptt";

export interface UtteranceTiming {
  startMs: number;
  endMs: number;
  confidence: number | null;
}

export interface SpeakResult {
  startMs: number;
  endMs: number;
  interrupted: boolean;
}

export interface VoiceEngine {
  start(): Promise<void>;
  speak(text: string, voice: { gender: "female" | "male"; rate: number; pitch: number }, audio?: string | string[]): Promise<SpeakResult>;
  stopSpeaking(): void;
  setMuted(m: boolean): void;
  setMode(m: InputMode): void;
  pttDown(): void;
  pttUp(): void;
  destroy(): void;
}

export interface VoiceEvents {
  onState: (s: EngineState) => void;
  onFinal: (text: string, t: UtteranceTiming) => void;
  onInterim: (text: string) => void;
  onLevel: (level: number) => void;
  onError: (code: VoiceErrorCode, message: string, fatal: boolean) => void;
  onBargeIn: () => void;
  /** Natural voice failed for a turn; the browser voice was used instead. */
  onVoiceFallback?: (reason: string) => void;
  /** The other side's voice actually became audible (for reply-time measurement). */
  onSpeakStart?: () => void;
}

export type VoiceErrorCode = "permission" | "no-device" | "unsupported" | "insecure" | "embedded" | "speech-service" | "unknown";

// Track every stream we open so cleanup can be verified (and tested).
const liveStreams = new Set<MediaStream>();
export function liveTrackCount(): number {
  let n = 0;
  liveStreams.forEach((s) => s.getTracks().forEach((t) => t.readyState === "live" && n++));
  return n;
}
if (typeof window !== "undefined") (window as any).__vpLiveTracks = liveTrackCount;

export function stopStream(s: MediaStream | null) {
  if (!s) return;
  s.getTracks().forEach((t) => t.stop());
  liveStreams.delete(s);
}

export async function openMic(): Promise<MediaStream> {
  const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  liveStreams.add(s);
  return s;
}

export function getRecognitionCtor(): any {
  if (typeof window === "undefined") return null;
  return (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition || null;
}

export interface Diagnostics {
  secure: boolean;
  mediaDevices: boolean;
  recognition: boolean;
  synthesis: boolean;
  embedded: boolean;
  permission: "granted" | "denied" | "prompt" | "unknown";
  browser: string;
}

export async function diagnose(): Promise<Diagnostics> {
  let permission: Diagnostics["permission"] = "unknown";
  try {
    const p = await (navigator as any).permissions?.query({ name: "microphone" });
    if (p?.state) permission = p.state;
  } catch {}
  let embedded = false;
  try {
    embedded = window.self !== window.top;
  } catch {
    embedded = true;
  }
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "this browser";
  return {
    secure: window.isSecureContext,
    mediaDevices: !!navigator.mediaDevices?.getUserMedia,
    recognition: !!getRecognitionCtor(),
    synthesis: "speechSynthesis" in window,
    embedded,
    permission,
    browser,
  };
}

export function micErrorCode(e: any): VoiceErrorCode {
  const n = e?.name ?? "";
  if (n === "NotAllowedError" || n === "SecurityError" || n === "PermissionDeniedError") return "permission";
  if (n === "NotFoundError" || n === "OverconstrainedError" || n === "DevicesNotFoundError") return "no-device";
  if (n === "NotReadableError") return "no-device";
  return "unknown";
}

export function levelMeter(stream: MediaStream, onLevel: (l: number) => void): () => void {
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
  const ctx: AudioContext = new Ctx();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  let raf = 0;
  const tick = () => {
    an.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = (buf[i] - 128) / 128;
      sum += v * v;
    }
    onLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
    raf = requestAnimationFrame(tick);
  };
  tick();
  return () => {
    cancelAnimationFrame(raf);
    src.disconnect();
    ctx.close().catch(() => {});
  };
}

function pickVoice(gender: "female" | "male"): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const en = voices.filter((v) => /^en/i.test(v.lang));
  const female = /(female|woman|zira|samantha|veena|heera|priya|neerja|aria|jenny|sonia|libby|google uk english female|swara)/i;
  const male = /(male|man|david|mark|ravi|prabhat|guy|ryan|daniel|google uk english male|madhur)/i;
  const re = gender === "female" ? female : male;
  return (
    en.find((v) => v.lang === "en-IN" && re.test(v.name)) ??
    en.find((v) => v.lang === "en-IN") ??
    en.find((v) => re.test(v.name)) ??
    en[0] ??
    voices[0] ??
    null
  );
}

const normWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

export class BrowserVoice implements VoiceEngine {
  private rec: any = null;
  private stream: MediaStream | null = null;
  private stopMeter: (() => void) | null = null;
  private active = false;
  private muted = false;
  private mode: InputMode = "handsfree";
  private holding = false;
  private speaking = false;
  private speakingText = "";
  private fetchCtrl: AbortController | null = null;
  private audibleSent = false;
  private audible() {
    if (this.audibleSent) return;
    this.audibleSent = true;
    this.ev.onSpeakStart?.();
  }
  private interruptedFlag = false;
  private resolveSpeak: ((r: SpeakResult) => void) | null = null;
  private speakStart = 0;
  private buffer: { text: string; conf: number | null }[] = [];
  private uttStart: number | null = null;
  private lastInterim = "";
  private uttEnd = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private recRunning = false;
  private audio: HTMLAudioElement | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private pttStart: number | null = null;
  private pttEnd: number | null = null;

  constructor(private t0: number, private ev: VoiceEvents, private lang = "en-IN", private silenceMs = 800) {}

  private now() {
    return Math.round(performance.now() - this.t0);
  }

  async start() {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      this.ev.onError("unsupported", "Speech recognition is not available in this browser.", true);
      throw new Error("unsupported");
    }
    this.ev.onState("connecting");
    try {
      this.stream = await openMic();
    } catch (e) {
      const code = micErrorCode(e);
      this.ev.onError(code, (e as Error)?.message ?? "Microphone unavailable", true);
      throw e;
    }
    this.stopMeter = levelMeter(this.stream, (l) => this.ev.onLevel(this.muted ? 0 : l));
    this.active = true;
    this.rec = new Ctor();
    this.rec.lang = this.lang;
    this.rec.continuous = true;
    this.rec.interimResults = true;
    this.rec.maxAlternatives = 1;
    this.rec.onresult = (e: any) => this.handleResult(e);
    this.rec.onerror = (e: any) => this.handleRecError(e);
    this.rec.onend = () => {
      this.recRunning = false;
      if (this.shouldListen()) this.restartTimer = setTimeout(() => this.startRec(), 150);
    };
    if (this.mode === "handsfree") this.startRec();
    this.ev.onState(this.muted ? "muted" : "listening");
  }

  private shouldListen() {
    return this.active && !this.muted && (this.mode === "handsfree" || this.holding);
  }

  private startRec() {
    if (!this.rec || this.recRunning || !this.shouldListen()) return;
    try {
      this.rec.start();
      this.recRunning = true;
    } catch {
      /* already started */
    }
  }

  private stopRec(abort = false) {
    if (!this.rec || !this.recRunning) return;
    try {
      abort ? this.rec.abort() : this.rec.stop();
    } catch {}
  }

  /** Words heard that are not in what the doctor is saying: echo from speakers mostly repeats the doctor's words. */
  private newWords(text: string): number {
    const said = new Set(normWords(this.speakingText));
    return normWords(text).filter((x) => !said.has(x)).length;
  }

  private isEcho(text: string): boolean {
    if (!this.speaking || !this.speakingText) return false;
    const w = normWords(text);
    if (!w.length) return true;
    const said = new Set(normWords(this.speakingText));
    const overlap = w.filter((x) => said.has(x)).length / w.length;
    return overlap > 0.6;
  }

  private handleResult(e: any) {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const txt = r[0].transcript as string;
      if (this.isEcho(txt)) continue; // the customer's own voice coming back through speakers
      // While the other side is talking, ignore fragments with fewer than 3 new words: usually echo from the
      // speakers or a backchannel ("okay"), not an interruption. Three or more new words = the MR cutting in.
      if (this.speaking && this.newWords(txt) < 3) continue;
      if (this.uttStart == null) this.uttStart = Math.max(0, this.now() - 400);
      this.uttEnd = this.now();
      if (this.speaking) this.bargeIn();
      if (r.isFinal) this.buffer.push({ text: txt.trim(), conf: typeof r[0].confidence === "number" && r[0].confidence > 0 ? r[0].confidence : null });
      else interim += txt;
    }
    this.lastInterim = interim.trim();
    this.ev.onInterim((this.buffer.map((b) => b.text).join(" ") + " " + interim).trim());
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.mode === "handsfree") {
      // A lone "okay" or "yes doctor" is usually a pause, not a finished turn: give the MR a little longer.
      const said = (this.buffer.map((b) => b.text).join(" ") + " " + interim).trim().split(/\s+/).filter(Boolean).length;
      this.flushTimer = setTimeout(() => this.flush(), this.silenceMs + (said <= 2 ? 900 : 0));
    }
  }

  /** True while the MR is speaking (or has spoken in the last moment and hasn't finished the turn yet). */
  isUserTalking(): boolean {
    if (this.muted) return false;
    return this.uttStart != null || !!this.lastInterim || this.buffer.length > 0;
  }

  private flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    // If the recogniser never finalised the last words (it happens when audio is cut off), keep them.
    const text = [...this.buffer.map((b) => b.text), this.lastInterim].join(" ").replace(/\s+/g, " ").trim();
    this.lastInterim = "";
    const confs = this.buffer.map((b) => b.conf).filter((c): c is number => c != null);
    // Push-to-talk: the press/release window is the most reliable timing we have.
    const start = this.pttStart ?? this.uttStart ?? this.now();
    const end = this.pttEnd ?? Math.max(this.uttEnd, start + 300);
    this.pttStart = null;
    this.pttEnd = null;
    this.buffer = [];
    this.uttStart = null;
    this.ev.onInterim("");
    if (text) this.ev.onFinal(text, { startMs: start, endMs: end, confidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : null });
  }

  private handleRecError(e: any) {
    const err = e?.error as string;
    if (err === "no-speech" || err === "aborted") return;
    if (err === "not-allowed" || err === "service-not-allowed") {
      this.ev.onError(err === "not-allowed" ? "permission" : "speech-service", err === "not-allowed" ? "Microphone permission was denied." : "The browser's speech service is not allowed here.", true);
      this.active = false;
    } else if (err === "audio-capture") {
      this.ev.onError("no-device", "No microphone was found.", true);
      this.active = false;
    } else if (err === "network") {
      this.ev.onError("speech-service", "The browser's speech recognition service could not be reached.", true);
      this.active = false;
    } else {
      this.ev.onError("unknown", `Speech recognition error: ${err}`, false);
    }
  }

  private bargeIn() {
    if (!this.speaking) return;
    this.interruptedFlag = true;
    this.haltPlayback();
    this.ev.onBargeIn();
  }

  speak(text: string, voice: { gender: "female" | "male"; rate: number; pitch: number }, audio?: string | string[]): Promise<SpeakResult> {
    const urls = (Array.isArray(audio) ? audio : audio ? [audio] : []).filter(Boolean);
    return new Promise((resolve) => {
      this.audibleSent = false;
      this.speaking = true;
      this.speakingText = text;
      this.interruptedFlag = false;
      this.speakStart = this.now();
      this.resolveSpeak = resolve;
      this.ev.onState("customer");
      if (urls.length) this.playNatural(text, voice, urls);
      else this.playBrowser(text, voice);
    });
  }

  private finishSpeaking = () => {
    if (!this.resolveSpeak) return;
    const r = this.resolveSpeak;
    this.resolveSpeak = null;
    this.speaking = false;
    this.speakingText = "";
    if (this.active) this.ev.onState(this.muted ? "muted" : "listening");
    r({ startMs: this.speakStart, endMs: this.now(), interrupted: this.interruptedFlag });
  };

  /**
   * Natural voice (Sarvam, via our server).
   * - All parts of the line are requested at once, so sentence 2 is being voiced while sentence 1 plays.
   * - Each part starts playing once about 0.8 s of audio has arrived (a small buffer against network hiccups),
   *   instead of waiting for the whole clip. Browsers without MediaSource download each part fully first.
   * - Falls back to the browser voice for whatever is left if a part fails.
   */
  private playNatural(text: string, voice: { gender: "female" | "male"; rate: number; pitch: number }, urls: string[]) {
    const ctrl = new AbortController();
    this.fetchCtrl = ctrl;
    const guard = setTimeout(() => { if (!this.audibleSent) ctrl.abort(); }, 20000);
    const partText = (u: string) => { try { return new URL(u, location.origin).searchParams.get("text"); } catch { return null; } };
    const fetches = urls.map((u) => {
      const p = fetch(u, { signal: ctrl.signal, cache: "no-store" });
      p.catch(() => {}); // a part we never reach (interrupted) must not raise an unhandled error
      return p;
    });
    const stillMine = () => this.fetchCtrl === ctrl && !!this.resolveSpeak && !this.interruptedFlag;
    const fallback = (from: number, reason: string) => {
      clearTimeout(guard);
      if (this.fetchCtrl === ctrl) this.fetchCtrl = null;
      if (!this.resolveSpeak || this.interruptedFlag) return this.finishSpeaking();
      this.ev.onVoiceFallback?.(reason);
      const rest = from === 0 ? text : urls.slice(from).map((u) => partText(u) ?? "").join(" ").trim() || text;
      this.playBrowser(rest, voice);
    };
    (async () => {
      for (let i = 0; i < urls.length; i++) {
        if (!stillMine()) return;
        let res: Response;
        try {
          res = await fetches[i];
          if (!res.ok) throw new Error(`status ${res.status}`);
        } catch {
          if (ctrl.signal.aborted && this.interruptedFlag) return; // the MR cut in
          return fallback(i, "Natural voice unavailable for this turn.");
        }
        const r = await this.playResponse(res, ctrl, urls[i]);
        if (r === "interrupted") return;
        if (r === "failed") return fallback(i, "Natural voice could not be played.");
      }
      clearTimeout(guard);
      if (this.fetchCtrl === ctrl) this.fetchCtrl = null;
      this.finishSpeaking();
    })();
  }

  /** Plays one MP3 response. Resolves when it ends, fails, or is interrupted. */
  private playResponse(res: Response, ctrl: AbortController, url: string): Promise<"done" | "failed" | "interrupted"> {
    const a = this.audio ?? new Audio();
    this.audio = a;
    const MS: typeof MediaSource | undefined = (window as any).MediaSource;
    const canStream = !!(MS && res.body && MS.isTypeSupported?.("audio/mpeg"));
    return new Promise((resolve) => {
      let settled = false;
      let obj = "";
      const done = (r: "done" | "failed" | "interrupted") => {
        if (settled) return;
        settled = true;
        a.onended = a.onerror = a.onplaying = null;
        ctrl.signal.removeEventListener("abort", onAbort);
        if (obj) URL.revokeObjectURL(obj);
        resolve(r);
      };
      const onAbort = () => done("interrupted");
      ctrl.signal.addEventListener("abort", onAbort);
      const play = () => a.play().catch((e) => { if (e?.name !== "AbortError") done("failed"); });
      a.onended = () => done("done");
      a.onerror = () => done("failed");
      a.onplaying = () => this.audible();
      a.dataset.vpSrc = url; // for diagnostics and tests

      if (!canStream) {
        res.blob().then((blob) => {
          if (settled) return;
          if (!blob.size) return done("failed");
          obj = URL.createObjectURL(blob);
          a.src = obj;
          play();
        }, () => done(ctrl.signal.aborted ? "interrupted" : "failed"));
        return;
      }

      const ms = new MS!();
      obj = URL.createObjectURL(ms);
      a.src = obj;
      let started = false;
      let finished = false;
      const START_BUFFER_S = 0.8;
      const maybeStart = () => {
        if (started || settled) return;
        const b = a.buffered;
        const ahead = b.length ? b.end(b.length - 1) - a.currentTime : 0;
        if (ahead >= START_BUFFER_S || finished) { started = true; play(); }
      };
      ms.addEventListener("sourceopen", async () => {
        let sb: SourceBuffer;
        try { sb = ms.addSourceBuffer("audio/mpeg"); } catch { return done("failed"); }
        const append = (chunk: Uint8Array) => new Promise<void>((ok, bad) => {
          sb.addEventListener("updateend", () => ok(), { once: true });
          sb.addEventListener("error", () => bad(new Error("append")), { once: true });
          sb.appendBuffer(chunk as unknown as BufferSource);
        });
        const reader = res.body!.getReader();
        try {
          for (;;) {
            const { done: end, value } = await reader.read();
            if (settled) return;
            if (end) break;
            if (value?.byteLength) { await append(value); maybeStart(); }
          }
          finished = true;
          if (ms.readyState === "open") ms.endOfStream();
          maybeStart();
        } catch {
          done(ctrl.signal.aborted ? "interrupted" : "failed");
        }
      }, { once: true });
    });
  }

  private playBrowser(text: string, voice: { gender: "female" | "male"; rate: number; pitch: number }) {
    if (!("speechSynthesis" in window)) return this.finishSpeaking();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(voice.gender);
    if (v) u.voice = v;
    u.lang = v?.lang ?? "en-IN";
    u.rate = voice.rate;
    u.pitch = voice.pitch;
    u.onstart = () => this.audible();
    u.onend = this.finishSpeaking;
    u.onerror = this.finishSpeaking;
    // Safety net: some browsers never fire onend.
    const guard = setTimeout(this.finishSpeaking, 1500 + text.split(/\s+/).length * 600);
    u.addEventListener("end", () => clearTimeout(guard));
    window.speechSynthesis.speak(u);
  }

  private haltPlayback() {
    try { window.speechSynthesis?.cancel(); } catch {}
    if (this.fetchCtrl) { this.fetchCtrl.abort(); this.fetchCtrl = null; }
    if (this.audio && !this.audio.paused) {
      this.audio.pause();
      this.audio.onplaying = this.audio.onended = this.audio.onerror = null;
      this.audio.removeAttribute("src");
      this.audio.load();
    }
    this.finishSpeaking();
  }

  /** Records the rep's microphone locally (never uploaded) so he can listen back or download it. */
  startRecording(): boolean {
    if (!this.stream || typeof MediaRecorder === "undefined") return false;
    try {
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported?.(t));
      this.recorder = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
      this.chunks = [];
      this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      this.recorder.start(1000);
      return true;
    } catch {
      this.recorder = null;
      return false;
    }
  }

  stopRecording(): Promise<Blob | null> {
    const r = this.recorder;
    if (!r || r.state === "inactive") return Promise.resolve(this.chunks.length ? new Blob(this.chunks, { type: this.chunks[0].type }) : null);
    return new Promise((resolve) => {
      r.onstop = () => resolve(this.chunks.length ? new Blob(this.chunks, { type: r.mimeType || "audio/webm" }) : null);
      try { r.stop(); } catch { resolve(null); }
    });
  }

  stopSpeaking() {
    if (this.speaking) {
      this.interruptedFlag = true;
      this.haltPlayback();
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    this.stream?.getAudioTracks().forEach((t) => (t.enabled = !m));
    if (m) {
      this.buffer = [];
      this.lastInterim = "";
      this.ev.onInterim("");
      this.stopRec(true);
      this.ev.onState("muted");
    } else {
      this.ev.onState(this.speaking ? "customer" : "listening");
      this.startRec();
    }
  }

  setMode(m: InputMode) {
    this.mode = m;
    if (m === "ptt") this.stopRec(true);
    else this.startRec();
  }

  pttDown() {
    if (this.mode !== "ptt" || this.muted) return;
    this.holding = true;
    this.pttStart = this.now();
    this.pttEnd = null;
    this.stopSpeaking(); // pressing to talk interrupts the customer
    this.startRec();
  }

  pttUp() {
    if (this.mode !== "ptt") return;
    this.holding = false;
    this.pttEnd = this.now();
    // Give the recogniser a moment to deliver its final result.
    setTimeout(() => {
      this.stopRec();
      setTimeout(() => this.flush(), 350);
    }, 250);
  }

  destroy() {
    this.active = false;
    try { if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop(); } catch {}
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    try {
      if (this.rec) {
        this.rec.onend = null;
        this.rec.onresult = null;
        this.rec.onerror = null;
        this.rec.abort();
      }
    } catch {}
    this.rec = null;
    if (this.fetchCtrl) { this.fetchCtrl.abort(); this.fetchCtrl = null; }
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    if (this.audio) {
      this.audio.pause();
      this.audio.onplaying = this.audio.onended = this.audio.onerror = null;
      this.audio.removeAttribute("src");
      this.audio.load();
      this.audio = null;
    }
    if (this.resolveSpeak) {
      const r = this.resolveSpeak;
      this.resolveSpeak = null;
      r({ startMs: this.speakStart, endMs: this.now(), interrupted: true });
    }
    this.stopMeter?.();
    this.stopMeter = null;
    stopStream(this.stream);
    this.stream = null;
    this.ev.onState("disconnected");
  }
}

/** A short tone then a spoken line, so reps can check speakers/headphones. */
export async function playTestSound(sampleUrl?: string): Promise<{ natural: boolean; error?: string }> {
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (Ctx) {
    const ctx: AudioContext = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 660;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.55);
    await new Promise((r) => setTimeout(r, 600));
    ctx.close().catch(() => {});
  }
  if (sampleUrl) {
    const err = await new Promise<string | null>((resolve) => {
      const a = new Audio(sampleUrl);
      a.onended = () => resolve(null);
      a.onerror = () => resolve("Natural voice unavailable. Check SARVAM_API_KEY and the terminal log.");
      a.play().catch(() => resolve("The browser blocked audio playback."));
      setTimeout(() => resolve(null), 12000);
    });
    if (!err) return { natural: true };
    await speakBrowserLine();
    return { natural: false, error: err };
  }
  await speakBrowserLine();
  return { natural: false };
}

async function speakBrowserLine(): Promise<void> {
  if ("speechSynthesis" in window) {
    await new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance("This is how the customer will sound.");
      const v = pickVoice("female");
      if (v) u.voice = v;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      setTimeout(resolve, 5000);
      window.speechSynthesis.speak(u);
    });
  }
}
