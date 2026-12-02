"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, photoToDataUrl, useCallView, useRepName, useRepPhoto } from "@/lib/client";
import { VideoStage } from "@/components/video/VideoStage";
import { DoctorAvatar } from "@/components/video/DoctorAvatar";
import type { Turn } from "@/core/types";
import type { DetailingAttempt, DetailingBrand, DoctorStyle, Situation, StyleId, SituationId, Language } from "@/core/detailing/types";
import { LANGUAGES } from "@/core/detailing/types";
import { BrowserVoice, diagnose, type Diagnostics, type EngineState, type InputMode, type VoiceErrorCode } from "@/components/voice/browserVoice";
import { MicCheck, RecoveryHelp } from "@/components/voice/MicCheck";
import { TranscriptDetails } from "@/components/Transcript";
import { fmtMs } from "@/core/text";

type Phase = "prep" | "call" | "review" | "scoring" | "result";
type ReplyTiming = { waitMs: number | null; serverMs: number; aiMs: number | null; voiceMs: number | null; totalMs: number };
const REPLY_WAIT = { quick: 500, normal: 700, patient: 1000 } as const;
type Prev = { turnId: string; startMs: number | null; endMs: number | null; interrupted: boolean; unsaid?: boolean };
interface HistoryRow { id: string; at: string; mode: string; styleId: string | null; situationId: string; coverageLabel: string; pct: number; ready: boolean; compliancePassed: boolean }
interface BrandData { brand: DetailingBrand; styles: DoctorStyle[]; situations: Situation[]; history: HistoryRow[] }

const STATE_LABEL: Record<EngineState, string> = { connecting: "Connecting", listening: "Listening", customer: "Doctor speaking", muted: "Muted", disconnected: "Disconnected" };

export default function PrepareBrand() {
  const { brandId } = useParams<{ brandId: string }>();
  const [rep, setRep] = useRepName();
  const [photo, setPhoto] = useRepPhoto();
  const [view, setView] = useCallView();
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const [data, setData] = useState<BrandData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [voiceProvider, setVoiceProvider] = useState<"sarvam" | "browser">("browser");
  const [aiOnline, setAiOnline] = useState(true);
  const [language, setLanguage] = useState<Language>("en-IN");
  const [heldBack, setHeldBack] = useState(0);
  const [micOk, setMicOk] = useState(false);

  const [mode, setMode] = useState<"solo" | "doctor">("doctor");
  const [styleId, setStyleId] = useState<StyleId>("autocrat");
  const [situationId, setSituationId] = useState<SituationId>("none");
  const [inputMode, setInputMode] = useState<InputMode>("handsfree");
  const [channel, setChannel] = useState<"voice" | "typed">("voice");
  const [phase, setPhase] = useState<Phase>("prep");

  const [turns, setTurns] = useState<Turn[]>([]);
  const [engineState, setEngineState] = useState<EngineState>("connecting");
  const [thinking, setThinking] = useState(false);
  const [interim, setInterim] = useState("");
  const [level, setLevel] = useState(0);
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [progress, setProgress] = useState<{ stepId: string; status: string }[]>([]);
  const [voiceErr, setVoiceErr] = useState<VoiceErrorCode | null>(null);
  const [callErr, setCallErr] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<DetailingAttempt | null>(null);
  const [recording, setRecording] = useState<{ url: string; type: string } | null>(null);
  const [showTracker, setShowTracker] = useState(true);
  const [replyWait, setReplyWait] = useState<keyof typeof REPLY_WAIT>("normal");
  const [timing, setTiming] = useState<ReplyTiming | null>(null);
  const [discarding, setDiscarding] = useState(false);
  // Reply-time measurement: when the MR stopped talking, when the request went out and came back.
  const tm = useRef<{ speechEnd: number | null; sent: number; back: number; serverMs: number; aiMs: number | null } | null>(null);

  const engine = useRef<BrowserVoice | null>(null);
  const attemptId = useRef<string | null>(null);
  const t0 = useRef(0);
  const prev = useRef<Prev | null>(null);
  const busy = useRef(false);
  const queue = useRef<{ text: string; startMs: number | null; endMs: number | null; confidence: number | null } | null>(null);
  const phaseRef = useRef<Phase>("prep");
  phaseRef.current = phase;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(() => api<BrandData>(`/api/detailing/brands/${brandId}?rep=${encodeURIComponent(rep)}`).then(setData).catch((e) => setErr(e.message)), [brandId, rep]);
  useEffect(() => {
    load();
    diagnose().then(setDiag);
    api<{ voice: "sarvam" | "browser"; mode: string }>("/api/health").then((h) => { setVoiceProvider(h.voice); setAiOnline(h.mode === "claude"); }).catch(() => {});
  }, [load]);
  useEffect(() => {
    if (phase !== "call") return;
    const i = setInterval(() => setElapsed(performance.now() - t0.current), 500);
    return () => clearInterval(i);
  }, [phase]);
  // Free the local recording when leaving.
  useEffect(() => () => { if (recording) URL.revokeObjectURL(recording.url); }, [recording]);

  const teardown = useCallback(() => {
    engine.current?.destroy();
    engine.current = null;
  }, []);
  useEffect(() => {
    const onHide = () => {
      teardown();
      // Leaving without choosing "Score this attempt": the practice isn't kept.
      if (attemptId.current && (phaseRef.current === "call" || phaseRef.current === "review")) {
        try { navigator.sendBeacon(`/api/detailing/attempts/${attemptId.current}/discard`, new Blob([JSON.stringify({})], { type: "application/json" })); } catch {}
      }
    };
    window.addEventListener("pagehide", onHide);
    return () => { window.removeEventListener("pagehide", onHide); onHide(); };
  }, [teardown]);

  const style = data?.styles.find((s) => s.id === styleId);

  const speakDoctor = useCallback(async (turn: Turn, speech?: string[]) => {
    if (!engine.current || !style) { prev.current = { turnId: turn.id, startMs: null, endMs: null, interrupted: false }; return; }
    const audio = voiceProvider !== "sarvam" || !attemptId.current ? undefined
      : speech?.length ? speech : `/api/detailing/tts?attempt=${attemptId.current}&turn=${turn.id}`;
    const r = await engine.current.speak(turn.text, style.voice, audio);
    prev.current = { turnId: turn.id, ...r };
    if (r.interrupted) setTurns((ts) => ts.map((t) => (t.id === turn.id ? { ...t, interrupted: true } : t)));
  }, [style, voiceProvider]);

  const finish = useCallback(async () => {
    const id = attemptId.current;
    if (!id) return;
    const blob = await engine.current?.stopRecording();
    teardown();
    if (blob && blob.size > 0) setRecording({ url: URL.createObjectURL(blob), type: blob.type });
    setPhase("review");
    try { await api(`/api/detailing/attempts/${id}/end`, { body: { prevDoctor: prev.current ?? undefined } }); } catch (e: any) { setCallErr(e.message); }
  }, [teardown]);

  /** The MR chose to be scored. */
  const scoreIt = useCallback(async () => {
    const id = attemptId.current;
    if (!id) return;
    setCallErr(null);
    setPhase("scoring");
    try {
      setResult(await api<DetailingAttempt>(`/api/detailing/attempts/${id}/evaluate`, { body: {} }));
    } catch (e: any) {
      const r = await api<{ attempt: DetailingAttempt }>(`/api/detailing/attempts/${id}`).catch(() => null);
      setResult(r?.attempt ?? null);
      setCallErr(e.message);
    }
    setPhase("result");
    load();
  }, [load]);

  /** The MR chose not to be scored: nothing is kept. */
  const discard = useCallback(async () => {
    const id = attemptId.current;
    setDiscarding(true);
    if (id) await api(`/api/detailing/attempts/${id}/discard`, { body: {} }).catch(() => {});
    attemptId.current = null;
    setDiscarding(false);
    setRecording((r) => { if (r) URL.revokeObjectURL(r.url); return null; });
    setTurns([]); setProgress([]); setTiming(null); setCallErr(null);
    setPhase("prep");
  }, []);

  const sendRep = useCallback(async (text: string, startMs: number | null, endMs: number | null, confidence: number | null) => {
    if (!attemptId.current || phaseRef.current !== "call") return;
    if (busy.current) {
      const q = queue.current;
      queue.current = q ? { text: `${q.text} ${text}`, startMs: q.startMs, endMs, confidence } : { text, startMs, endMs, confidence };
      return;
    }
    busy.current = true;
    const solo = modeRef.current === "solo";
    if (!solo) setThinking(true);
    const tmp = `pending-${Date.now()}`;
    tm.current = { speechEnd: endMs != null ? t0.current + endMs : null, sent: performance.now(), back: 0, serverMs: 0, aiMs: null };
    setTurns((ts) => [...ts, { id: tmp, speaker: "rep", text, startMs, endMs, interrupted: false, confidence }]);
    try {
      const r = await api<{ repTurnId: string; doctorTurn: Turn | null; ended: boolean; note: string | null; progress: { stepId: string; status: string }[]; speech?: string[]; timing?: { aiMs: number; serverMs: number } }>(`/api/detailing/attempts/${attemptId.current}/turn`, {
        body: { text, startMs, endMs, confidence, prevDoctor: prev.current ?? undefined },
      });
      prev.current = null;
      if (tm.current) { tm.current.back = performance.now(); tm.current.serverMs = r.timing?.serverMs ?? 0; tm.current.aiMs = r.timing?.aiMs ?? null; }
      setProgress(r.progress);
      if (r.note) setNotes((n) => [...n, r.note!]);
      // The MR carried on talking while the doctor was thinking: don't talk over them. The reply is taken back
      // (the server removes it with the next turn) and the doctor answers everything once the MR has finished.
      // (Also when the MR already finished that extra bit: it's queued, and the reply would answer only the first part.)
      const holdBack = !!r.doctorTurn && modeRef.current === "doctor" && !r.ended && (!!engine.current?.isUserTalking() || queue.current != null);
      setTurns((ts) => [...ts.map((t) => (t.id === tmp ? { ...t, id: r.repTurnId } : t)), ...(r.doctorTurn && !holdBack ? [r.doctorTurn] : [])]);
      setThinking(false);
      if (holdBack && r.doctorTurn) {
        prev.current = { turnId: r.doctorTurn.id, startMs: null, endMs: null, interrupted: true, unsaid: true };
        tm.current = null;
        setHeldBack((n) => n + 1);
      } else {
        if (r.doctorTurn) await speakDoctor(r.doctorTurn, r.speech);
        if (r.ended) { await finish(); return; }
      }
    } catch (e: any) {
      setTurns((ts) => ts.filter((t) => t.id !== tmp));
      setThinking(false);
      setCallErr(`${e.message} That part wasn't saved — say it again.`);
    } finally {
      busy.current = false;
    }
    const q = queue.current;
    if (q) { queue.current = null; sendRep(q.text, q.startMs, q.endMs, q.confidence); }
  }, [speakDoctor, finish]);

  const start = async (ch: "voice" | "typed") => {
    if (!data) return;
    setTiming(null); tm.current = null; setHeldBack(0);
    setChannel(ch);
    setVoiceErr(null); setCallErr(null); setNotes([]); setResult(null); setProgress([]); setTurns([]);
    if (recording) { URL.revokeObjectURL(recording.url); setRecording(null); }
    setPhase("call");
    t0.current = performance.now();
    setElapsed(0);
    let a: DetailingAttempt & { speech?: Record<string, string[]> };
    try {
      a = await api<DetailingAttempt & { speech?: Record<string, string[]> }>("/api/detailing/attempts", { body: { brandId: data.brand.id, repName: rep || "MR", mode, styleId: mode === "doctor" ? styleId : null, situationId: mode === "doctor" ? situationId : "none", channel: ch, language } });
    } catch (e: any) { setCallErr(e.message); return; }
    attemptId.current = a.id;
    setTurns(a.turns);
    if (ch === "voice") {
      const eng = new BrowserVoice(t0.current, {
        onState: setEngineState,
        onFinal: (text, t) => sendRep(text, t.startMs, t.endMs, t.confidence),
        onInterim: setInterim,
        onLevel: setLevel,
        onError: (code, _m, fatal) => { if (fatal) { setVoiceErr(code); engine.current?.destroy(); engine.current = null; } },
        onBargeIn: () => {},
        onVoiceFallback: (reason) => setNotes((n) => [...n, `${reason} Using the browser voice for that line.`]),
        onSpeakStart: () => {
          const m = tm.current;
          if (!m || !m.back) return;
          const now = performance.now();
          setTiming({
            waitMs: m.speechEnd != null ? Math.max(0, Math.round(m.sent - m.speechEnd)) : null,
            serverMs: Math.round(m.back - m.sent),
            aiMs: m.aiMs,
            voiceMs: Math.round(now - m.back),
            totalMs: Math.round(now - (m.speechEnd ?? m.sent)),
          });
          tm.current = null;
        },
      }, language, mode === "solo" ? 1200 : REPLY_WAIT[replyWait]);
      engine.current = eng;
      try { await eng.start(); eng.setMode(mode === "solo" ? "handsfree" : inputMode); } catch { return; }
      eng.startRecording();
    } else setEngineState("listening");
    if (a.turns[0]) await speakDoctor(a.turns[0], a.speech?.[a.turns[0].id]);
  };

  // Space bar push-to-talk (doctor mode)
  useEffect(() => {
    if (phase !== "call" || mode !== "doctor" || inputMode !== "ptt" || channel !== "voice") return;
    const down = (e: KeyboardEvent) => { if (e.code !== "Space" || e.repeat || ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName)) return; e.preventDefault(); setHeld(true); engine.current?.pttDown(); };
    const up = (e: KeyboardEvent) => { if (e.code !== "Space") return; e.preventDefault(); setHeld(false); engine.current?.pttUp(); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [phase, mode, inputMode, channel]);

  if (err) return <div className="notice error">{err} <Link href="/detailing">Back to my brands</Link></div>;
  if (!data) return <p className="muted">Loading brand…</p>;
  const { brand } = data;
  const voiceBlocked = diag && (!diag.secure || !diag.mediaDevices || !diag.recognition);
  const blockCode: VoiceErrorCode | null = !diag ? null : !diag.secure ? "insecure" : !diag.mediaDevices || !diag.recognition ? "unsupported" : diag.permission === "denied" ? "permission" : null;
  const lastDoctor = [...turns].reverse().find((t) => t.speaker === "customer");
  const situation = data.situations.find((s) => s.id === situationId)!;
  const videoOn = view === "video" && channel === "voice" && !voiceErr;

  const va = brand.visualAid && (
    <figure className="va" style={{ margin: 0 }}>
      <img src={brand.visualAid.image} alt={`${brand.brand} visual aid`} />
      <figcaption>{brand.visualAid.caption}</figcaption>
    </figure>
  );

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{brand.brand}</h1>
          <p className="muted">{brand.indication} · {brand.composition}</p>
        </div>
        <Link className="btn ghost" href="/detailing">My brands</Link>
      </div>

      {phase === "prep" && (
        <div className="det-layout">
          <div className="stack">
            {va}
            <div className="panel">
              <h2>Detailing flow</h2>
              <p className="muted">Approved story from {brand.source}. Follow this order; numbers must match the visual aid.</p>
              {brand.steps.map((s, i) => (
                <div key={s.id} className="flow-step">
                  <h4>{i + 1}. {s.label}</h4>
                  {s.script.map((l) => <p key={l} className="script">{l}</p>)}
                  {s.vaCue && <div className="cue">Visual aid: {s.vaCue}</div>}
                </div>
              ))}
            </div>
            <details className="panel">
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>Approved answers to doctor questions</summary>
              <dl style={{ marginTop: 12 }}>
                {brand.approvedAnswers.map((q) => (
                  <div key={q.id} style={{ marginBottom: 10 }}>
                    <dt style={{ fontWeight: 600 }}>{q.question}</dt>
                    <dd style={{ margin: "2px 0 0" }}>{q.answer}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </div>

          <div className="stack">
            <div className="panel stack">
              <h2>Choose your practice</h2>
              <div className="seg" role="group" aria-label="Practice mode">
                <button aria-pressed={mode === "solo"} onClick={() => setMode("solo")}>Solo run-through</button>
                <button aria-pressed={mode === "doctor"} onClick={() => setMode("doctor")}>Doctor call</button>
              </div>
              <p className="muted" style={{ margin: 0 }}>
                {mode === "solo"
                  ? `Deliver the full detail without interruption, as if the doctor is listening. Aim for ${brand.timeSlotSeconds.min}–${brand.timeSlotSeconds.max} seconds.`
                  : "The doctor reacts in their own style. Same product facts — adapt your opening, proof, question and close."}
              </p>
              <div className="seg" role="group" aria-label="Call view">
                <button aria-pressed={view === "video"} onClick={() => setView("video")}>Video view</button>
                <button aria-pressed={view === "audio"} onClick={() => setView("audio")}>Audio only</button>
              </div>
              {view === "video" && (
                <div className="photo-pick">
                  {photo ? <img src={photo} alt="Your photo" style={{ borderRadius: "50%", objectFit: "cover" }} /> : <div className="rep-initials" aria-hidden="true">{(rep || "MR").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</div>}
                  <div className="stack" style={{ gap: 4 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <label className="btn secondary small" style={{ margin: 0 }}>
                        {photo ? "Change photo" : "Add your photo"}
                        <input type="file" accept="image/*" hidden onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          try { setPhoto(await photoToDataUrl(f)); setPhotoErr(null); } catch (x: any) { setPhotoErr(x.message); }
                        }} />
                      </label>
                      {photo && <button className="btn ghost small" onClick={() => setPhoto("")}>Remove</button>}
                    </div>
                    <small className="muted">Optional. Shown on your side of the call; stays on this device. No camera is used.</small>
                    {photoErr && <small className="error-text" role="alert">{photoErr}</small>}
                  </div>
                </div>
              )}
              {mode === "doctor" && (
                <>
                  <div className="doctors" role="group" aria-label="Choose a doctor">
                    {data.styles.map((d) => (
                      <button key={d.id} className="doctor-card" aria-pressed={styleId === d.id} onClick={() => setStyleId(d.id)}>
                        <span className="mini-avatar"><DoctorAvatar styleId={d.id} size={44} label="" /></span>
                        <div className="style">{d.name} <span className="muted" style={{ fontWeight: 400 }}>· {d.doctor}</span></div>
                        <div className="tag-line">“{d.tagline}”</div>
                        <div className="muted" style={{ fontSize: "0.8125rem" }}>{d.assertive === "high" ? "High" : "Low"} assertive · {d.focus === "task" ? "facts first" : "patient first"}</div>
                      </button>
                    ))}
                  </div>
                  {style && (
                    <div className="notice" style={{ fontSize: "0.875rem" }}>
                      <strong>With {/^[AEIOU]/.test(style.name) ? "an" : "a"} {style.name}:</strong> {style.mrShould.join(" · ")}. <strong>Avoid:</strong> {style.avoid.join(", ").toLowerCase()}.
                      <br /><strong>Open:</strong> {style.bestOpen} <strong>Ask:</strong> {style.bestAsk}
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="sit">Situation today</label>
                    <select id="sit" value={situationId} onChange={(e) => setSituationId(e.target.value as SituationId)}>
                      {data.situations.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id !== "none" ? ` — ${s.description}` : ""}</option>)}
                    </select>
                  </div>
                </>
              )}
            </div>

            {voiceBlocked && blockCode ? (
              <div className="panel stack">
                <RecoveryHelp code={blockCode} browser={diag?.browser} />
                <p className="muted">Voice practice can't run here. A typed rehearsal is recorded as typed, and delivery isn't scored.</p>
                <button className="btn secondary" onClick={() => start("typed")}>Start typed rehearsal</button>
              </div>
            ) : (
              <div className="panel stack">
                {!rep.trim() && (
                  <div className="field">
                    <label htmlFor="mr-name">Your name</label>
                    <input id="mr-name" placeholder="e.g. Ravi Kumar" onBlur={(e) => e.target.value.trim() && setRep(e.target.value.trim())} onKeyDown={(e) => { if (e.key === "Enter") { const v = (e.target as HTMLInputElement).value.trim(); if (v) setRep(v); } }} />
                    <small className="muted">Your scores are saved under this name.</small>
                  </div>
                )}
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor="lang">Practice language</label>
                  <select id="lang" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
                    {(Object.keys(LANGUAGES) as Language[]).map((l) => <option key={l} value={l}>{LANGUAGES[l].name}{l !== "en-IN" ? " (preview)" : ""}</option>)}
                  </select>
                  {language !== "en-IN" && (
                    <small className="muted">
                      Preview: you speak and the doctor replies in {LANGUAGES[language].name}, mixed with English medical words as doctors do. The script on screen stays in English until approved translations are added. The step tracker and pace score work in English only.
                    </small>
                  )}
                  {language !== "en-IN" && !aiOnline && <small className="error-text" role="alert" style={{ display: "block", marginTop: 6 }}>{LANGUAGES[language].name} practice needs the AI doctor, which isn't connected right now. Choose English.</small>}
                </div>
                <MicCheck diag={diag} onPassed={setMicOk} sampleUrl={voiceProvider === "sarvam" && mode === "doctor" ? `/api/detailing/tts?style=${styleId}&lang=${language}` : undefined} />
                {mode === "doctor" && (
                  <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                    <legend style={{ fontWeight: 600, fontSize: "0.875rem", marginBottom: 6 }}>How will you talk?</legend>
                    <label className="check"><input type="radio" name="im" checked={inputMode === "handsfree"} onChange={() => setInputMode("handsfree")} /> Hands-free (headphones recommended)</label>
                    <label className="check"><input type="radio" name="im" checked={inputMode === "ptt"} onChange={() => setInputMode("ptt")} /> Push-to-talk (noisy places)</label>
                  </fieldset>
                )}
                {mode === "doctor" && inputMode === "handsfree" && (
                  <div className="field" style={{ margin: 0 }}>
                    <label htmlFor="reply-wait">Doctor replies after you pause for</label>
                    <select id="reply-wait" value={replyWait} onChange={(e) => setReplyWait(e.target.value as keyof typeof REPLY_WAIT)}>
                      <option value="quick">0.5 seconds (quick)</option>
                      <option value="normal">0.7 seconds (normal)</option>
                      <option value="patient">1 second (if you pause mid-sentence)</option>
                    </select>
                  </div>
                )}
                <label className="check"><input type="checkbox" checked={showTracker} onChange={(e) => setShowTracker(e.target.checked)} /> Show the step tracker while I practise</label>
                <div className="row">
                  <button className="btn" disabled={!micOk || !rep.trim() || (language !== "en-IN" && !aiOnline)} onClick={() => start("voice")}>{mode === "solo" ? "Start run-through" : `Call ${style?.doctor ?? "the doctor"}`}</button>
                  {!micOk && <small>Test your microphone first.</small>}
                </div>
                <small className="muted">Your recording stays on this device. When you finish, listen back or download it, then choose whether to get a score.</small>
              </div>
            )}

            {data.history.length > 0 && (
              <div className="panel">
                <h3>My recent scores</h3>
                <table>
                  <thead><tr><th>When</th><th>Practice</th><th>Score</th></tr></thead>
                  <tbody>
                    {data.history.slice(0, 8).map((h) => (
                      <tr key={h.id}>
                        <td>{new Date(h.at).toLocaleDateString()}</td>
                        <td>{h.mode === "solo" ? "Solo" : `${data.styles.find((s) => s.id === h.styleId)?.name ?? "Doctor"}${h.situationId !== "none" ? ` · ${h.situationId}` : ""}`}</td>
                        <td>{h.pct}% {h.ready ? <span className="tag">Ready</span> : !h.compliancePassed ? <span className="tag brick">Flag</span> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {phase === "call" && (
        <div className={`det-layout${videoOn ? " video" : ""}`}>
          <div className="stack">{va}</div>
          <div className="stack">
            <div className="callpanel" data-video={videoOn} aria-live="polite" style={{ minHeight: 0 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="who">{mode === "solo" ? "Solo run-through" : `${style?.doctor} · ${style?.name}${situationId !== "none" ? ` · ${situation.name}` : ""}`}{channel === "typed" ? " — typed rehearsal" : ""}</span>
                <span className="timer">{fmtMs(elapsed)}</span>
              </div>
              <div className="callstate" data-state={muted ? "muted" : engineState}>
                {voiceErr ? "Disconnected" : channel === "typed" ? (thinking ? "Doctor replying" : "Your turn") : mode === "solo" && engineState === "listening" ? "Recording" : STATE_LABEL[muted ? "muted" : engineState]}
              </div>
              {videoOn ? (
                <VideoStage
                  solo={mode === "solo"}
                  doctor={style ? { styleId: style.id, name: style.doctor, styleName: `${style.name}${situationId !== "none" ? ` · ${situation.name}` : ""}` } : undefined}
                  doctorSpeaking={engineState === "customer"}
                  doctorThinking={thinking}
                  caption={lastDoctor?.text}
                  rep={{ name: rep, photo }}
                  repLevel={level}
                  repState={voiceErr ? "off" : muted ? "muted" : engineState === "listening" ? (mode === "solo" ? "recording" : "listening") : "waiting"}
                />
              ) : channel === "voice" && !voiceErr && <div className="meter" aria-hidden="true"><i style={{ width: `${Math.round(level * 100)}%` }} /></div>}
              {voiceErr && <RecoveryHelp code={voiceErr} browser={diag?.browser} />}
              {callErr && <div className="notice error" role="alert">{callErr}</div>}
              {mode === "doctor" && !videoOn && <div className="lastline">{thinking ? "…" : lastDoctor?.text}</div>}
              {channel === "voice" && <div className="interim">{interim && <>You: {interim}</>}</div>}
              {heldBack > 0 && <p className="muted" style={{ margin: 0, fontSize: "0.8125rem" }}>The doctor waited for you to finish before answering.</p>}
              {showTracker && language === "en-IN" && (
                <ul className="steps-track" aria-label="Steps covered so far">
                  {brand.steps.map((s) => <li key={s.id} data-s={progress.find((p) => p.stepId === s.id)?.status ?? "missed"}>{s.label.split(":")[0]}</li>)}
                </ul>
              )}
              {channel === "typed" && (
                <form className="row" onSubmit={(e) => { e.preventDefault(); if (typed.trim() && !thinking) { sendRep(typed.trim(), null, null, null); setTyped(""); } }}>
                  <input aria-label="What you say" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type what you would say…" style={{ flex: 1 }} autoFocus />
                  <button className="btn secondary" disabled={thinking || !typed.trim()}>Send</button>
                </form>
              )}
              <div className="controls">
                {channel === "voice" && mode === "doctor" && inputMode === "ptt" && !voiceErr && (
                  <button className="btn ptt" data-held={held}
                    onPointerDown={() => { setHeld(true); engine.current?.pttDown(); }}
                    onPointerUp={() => { setHeld(false); engine.current?.pttUp(); }}
                    onPointerLeave={() => { if (held) { setHeld(false); engine.current?.pttUp(); } }}>
                    {held ? "Talking — release to send" : "Hold to talk (or hold space)"}
                  </button>
                )}
                {channel === "voice" && !voiceErr && (
                  <>
                    <button className="btn secondary" aria-pressed={muted} onClick={() => { const m = !muted; setMuted(m); engine.current?.setMuted(m); }}>{muted ? "Unmute" : "Pause"}</button>
                    {mode === "doctor" && <button className="btn secondary" onClick={() => engine.current?.stopSpeaking()} disabled={engineState !== "customer"}>Interrupt</button>}
                  </>
                )}
                <button className="btn hangup" onClick={finish}>{mode === "solo" ? "Finish" : "End call"}</button>
              </div>
              {mode === "doctor" && timing && (
                <p className="muted reply-time" style={{ margin: 0, fontSize: "0.8125rem" }} title="How long the doctor took to start answering">
                  Doctor started answering {(timing.totalMs / 1000).toFixed(1)} s after you stopped
                  {" "}(pause wait {timing.waitMs != null ? (timing.waitMs / 1000).toFixed(1) : "–"} s · reply {(timing.serverMs / 1000).toFixed(1)} s{timing.aiMs != null ? `, of which AI ${(timing.aiMs / 1000).toFixed(1)} s` : ""} · voice {timing.voiceMs != null ? (timing.voiceMs / 1000).toFixed(1) : "–"} s)
                </p>
              )}
            </div>
            {notes.map((n, i) => <p key={i} className="muted" style={{ margin: 0 }}>{n}</p>)}
            <TranscriptDetails turns={turns} otherLabel="Doctor" />
          </div>
        </div>
      )}

      {phase === "review" && (
        <div className="panel stack review" style={{ maxWidth: 760 }}>
          <h2 style={{ margin: 0 }}>Practice ended</h2>
          <p className="muted" style={{ margin: 0 }}>
            {Math.round(elapsed / 1000)} s · {turns.filter((t) => t.speaker === "rep").length} of your turns · {progress.filter((p) => p.status !== "missed").length} of {brand.steps.length} steps touched (quick check)
          </p>
          {recording && (
            <div className="stack" style={{ gap: 6 }}>
              <audio controls src={recording.url} aria-label="Your practice recording" />
              <a className="btn ghost small" href={recording.url} download={`${brand.brand.replace(/\s+/g, "-")}-practice.${recording.type.includes("ogg") ? "ogg" : "webm"}`}>Download my recording</a>
            </div>
          )}
          <p style={{ margin: 0 }}>Want a score for this one? Only scored attempts are saved. If you just wanted to rehearse, discard it: nothing is kept.</p>
          {callErr && <div className="notice error" role="alert">{callErr}</div>}
          <div className="row">
            <button className="btn" onClick={scoreIt}>Score this attempt</button>
            <button className="btn secondary" onClick={discard} disabled={discarding}>Discard and practise again</button>
          </div>
        </div>
      )}

      {phase === "scoring" && <div className="panel"><h2>Scoring your detail…</h2><p className="muted">Checking every step against the approved story.</p></div>}

      {phase === "result" && (
        <Result
          attempt={result}
          brand={brand}
          styles={data.styles}
          recording={recording}
          audioRef={audioRef}
          error={callErr}
          onRetry={async (useOffline) => {
            if (!attemptId.current) return;
            setCallErr(null);
            try { setResult(await api<DetailingAttempt>(`/api/detailing/attempts/${attemptId.current}/evaluate`, { body: { useOffline } })); } catch (e: any) { setCallErr(e.message); }
          }}
          onAgain={() => { setPhase("prep"); setTurns([]); }}
        />
      )}
    </div>
  );
}

function Result({ attempt, brand, styles, recording, audioRef, error, onRetry, onAgain }: {
  attempt: DetailingAttempt | null; brand: DetailingBrand; styles: DoctorStyle[]; recording: { url: string; type: string } | null;
  audioRef: React.MutableRefObject<HTMLAudioElement | null>; error: string | null; onRetry: (offline: boolean) => void; onAgain: () => void;
}) {
  const e = attempt?.evaluation;
  const turnAt = (id: string | null) => attempt?.turns.find((t) => t.id === id);
  const seek = (id: string | null) => {
    const t = turnAt(id);
    if (!t || t.startMs == null || !audioRef.current) return;
    audioRef.current.currentTime = Math.max(0, t.startMs / 1000 - 0.5);
    audioRef.current.play().catch(() => {});
  };
  const chip = (id: string | null) => {
    const t = turnAt(id);
    if (!id || !t) return null;
    return <span className="evidence"><button type="button" onClick={() => seek(id)} title={recording && t.startMs != null ? "Play this moment" : `Turn ${id}`}>{t.startMs != null ? fmtMs(t.startMs) : id}</button></span>;
  };
  const ext = recording?.type.includes("mp4") ? "m4a" : "webm";
  const style = attempt?.styleId ? styles.find((s) => s.id === attempt.styleId) : null;

  if (!e) {
    return (
      <div className="panel stack">
        <h2>Scoring didn't finish</h2>
        {error && <div className="notice error">{error}</div>}
        <div className="row">
          <button className="btn" onClick={() => onRetry(false)}>Retry scoring</button>
          <button className="btn secondary" onClick={() => onRetry(true)}>Use the rule-based scorer</button>
          <button className="btn ghost" onClick={onAgain}>Practise again</button>
        </div>
      </div>
    );
  }
  const pct = Math.round((100 * e.assessedPoints) / Math.max(1, e.assessedMax));
  return (
    <div className="stack">
      <div className="panel score-head">
        <div className="score">{pct}<small>%</small></div>
        <div>
          <div style={{ fontSize: "1.125rem", fontWeight: 600 }}>{attempt!.mode === "solo" ? "Solo run-through" : `${style?.name} doctor${attempt!.situationId !== "none" ? ` · ${attempt!.situationId}` : ""}`}{attempt!.doctor.agreement ? ` — doctor agreed to ${attempt!.doctor.agreement.kind === "consider" ? "consider it" : attempt!.doctor.agreement.kind === "samples" ? "take samples" : "try it"}` : attempt!.mode === "doctor" ? " — no commitment from the doctor" : ""}</div>
          <div className="coverage">{e.coverageLabel}</div>
          <div className="row" style={{ marginTop: 8, gap: 6 }}>
            <span className="tag plain">{e.evaluator === "claude" ? `Claude evaluator (${e.model})` : "Rule-based scorer"}</span>
            {e.readyToSubmit ? <span className="tag">Ready to submit</span> : <span className="tag amber">Not ready yet — 75%+ with no flags</span>}
          </div>
        </div>
      </div>

      <div className={`gate ${e.compliancePassed ? "pass" : "fail"}`}>
        {e.compliancePassed ? "Compliance check passed: no off-script claims, every number matched the visual aid." : `Compliance check failed: ${e.flags.filter((f) => f.critical).length} issue(s) below. Fix these before submitting.`}
      </div>

      {recording ? (
        <div className="panel stack">
          <h3 style={{ margin: 0 }}>Listen to yourself</h3>
          <audio
            ref={audioRef}
            src={recording.url}
            controls
            style={{ width: "100%" }}
            onLoadedMetadata={(ev) => {
              // Browser recordings carry no length; seek far ahead once so the player measures it (needed for "play this moment").
              const a = ev.currentTarget;
              if (a.duration === Infinity) {
                const reset = () => { a.removeEventListener("timeupdate", reset); a.currentTime = 0; };
                a.addEventListener("timeupdate", reset);
                a.currentTime = 1e101;
              }
            }}
          />
          <div className="row">
            <a className="btn secondary small" href={recording.url} download={`${brand.brand.replace(/\s+/g, "-")}-practice-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${ext}`}>Download my recording</a>
            <small className="muted">Kept on this device only. It disappears when you leave this page unless you download it.</small>
          </div>
        </div>
      ) : null}

      <div className="takeaways">
        <div className="panel"><h3>What you did well</h3><p style={{ margin: 0 }}>{e.didWell}</p></div>
        <div className="panel" style={{ background: "var(--moss)", borderColor: "var(--moss-2)" }}><h3>Practise next</h3><p style={{ margin: 0 }}>{e.practiseNext}</p></div>
      </div>

      {e.flags.length > 0 && (
        <div className="panel">
          <h3>Flagged moments</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {e.flags.map((f, i) => <li key={i}><span className={`tag ${f.critical ? "brick" : "amber"}`}>{f.kind === "misquote" ? "Wrong number" : f.kind === "unverified" ? "Unverified" : "Off-script claim"}</span> {f.label} — “{f.quote}” {chip(f.turnId)}</li>)}
          </ul>
        </div>
      )}

      <div className="panel">
        <h2>Detailing checklist</h2>
        {e.steps.map((s, i) => (
          <div key={s.stepId} className="flow-step">
            <h4>{i + 1}. {s.label} <span className={`tag ${s.status === "covered" ? "" : s.status === "partial" ? "amber" : "brick"}`}>{s.status}</span>{e.outOfOrder.includes(s.stepId) && <span className="tag amber" style={{ marginLeft: 6 }}>out of order</span>}</h4>
            <ul className="kp-list">
              {s.keyPoints.map((k) => (
                <li key={k.id}>
                  <span className={`kp-mark ${k.status}`}>{k.status === "covered" ? "✓" : k.status === "partial" ? "~" : "✗"}</span>
                  <span>{k.text}{k.note && k.status !== "covered" ? <span className="muted"> — {k.note}</span> : null}</span>
                  {chip(k.turnId)}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="panel">
        <h2>Scorecard</h2>
        {e.criteria.map((c) => (
          <div className="crit" key={c.id}>
            <div><strong>{c.label}</strong>{c.status !== "assessed" && <div><span className={`tag ${c.status === "insufficient_evidence" ? "amber" : "plain"}`}>{c.status === "insufficient_evidence" ? "Not enough evidence" : "Not applicable"}</span></div>}</div>
            <div>{c.status === "assessed" ? <><div className="pts">{c.points}<small className="muted">/{c.maxPoints}</small></div><div className="bar"><i style={{ width: `${((c.points ?? 0) / c.maxPoints) * 100}%` }} /></div></> : <div className="pts muted">—</div>}</div>
            <div><div>{c.rationale}</div>{c.tryInstead && !(c.status === "assessed" && c.points === c.maxPoints) && <div className="try">Try: {c.tryInstead}</div>}</div>
          </div>
        ))}
        {e.delivery.wordsPerMinute != null && (
          <div className="stat-row" style={{ marginTop: 12 }}>
            <div><strong>{e.delivery.wordsPerMinute}</strong><small className="muted">words / min</small></div>
            <div><strong>{e.delivery.talkSeconds}s</strong><small className="muted">talk time</small></div>
            <div><strong>{e.delivery.longPauses}</strong><small className="muted">long pauses</small></div>
            <div><strong>{e.delivery.fillersPer100}</strong><small className="muted">fillers / 100 words</small></div>
          </div>
        )}
      </div>

      <div className="row">
        <button className="btn" onClick={onAgain}>Practise again</button>
        <Link className="btn ghost" href="/detailing">My brands</Link>
      </div>
      {attempt && <TranscriptDetails turns={attempt.turns} otherLabel="Doctor" />}
    </div>
  );
}
