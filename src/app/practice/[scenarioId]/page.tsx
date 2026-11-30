"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, OUTCOME_LABEL, SKILL_LABEL, useRepName } from "@/lib/client";
import type { Attempt, Scenario, Turn } from "@/core/types";
import { BrowserVoice, diagnose, type Diagnostics, type EngineState, type InputMode, type VoiceErrorCode } from "@/components/voice/browserVoice";
import { MicCheck, RecoveryHelp } from "@/components/voice/MicCheck";
import { fmtMs } from "@/core/text";
import { TranscriptDetails } from "@/components/Transcript";

const STATE_LABEL: Record<EngineState, string> = {
  connecting: "Connecting",
  listening: "Listening",
  customer: "Customer speaking",
  muted: "Muted",
  disconnected: "Disconnected",
};

type Phase = "brief" | "call" | "wrapup" | "scoring";
type PrevCustomer = { turnId: string; startMs: number | null; endMs: number | null; interrupted: boolean };

export default function CallPage() {
  const { scenarioId } = useParams<{ scenarioId: string }>();
  const router = useRouter();
  const [rep] = useRepName();
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [micOk, setMicOk] = useState(false);
  const [inputMode, setInputMode] = useState<InputMode>("handsfree");
  const [phase, setPhase] = useState<Phase>("brief");
  const [channel, setChannel] = useState<"voice" | "typed">("voice");

  const [turns, setTurns] = useState<Turn[]>([]);
  const [engineState, setEngineState] = useState<EngineState>("connecting");
  const [thinking, setThinking] = useState(false);
  const [interim, setInterim] = useState("");
  const [level, setLevel] = useState(0);
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [voiceErr, setVoiceErr] = useState<VoiceErrorCode | null>(null);
  const [callErr, setCallErr] = useState<string | null>(null);
  const [endedBy, setEndedBy] = useState<"rep" | "customer" | null>(null);
  const [typed, setTyped] = useState("");
  const [engineNote, setEngineNote] = useState<string | null>(null);
  const [voiceProvider, setVoiceProvider] = useState<"sarvam" | "browser">("browser");
  const [voiceNote, setVoiceNote] = useState<string | null>(null);

  const engine = useRef<BrowserVoice | null>(null);
  const attemptId = useRef<string | null>(null);
  const t0 = useRef(0);
  const prev = useRef<PrevCustomer | null>(null);
  const busy = useRef(false);
  const queue = useRef<{ text: string; startMs: number | null; endMs: number | null; confidence: number | null } | null>(null);
  const phaseRef = useRef<Phase>("brief");
  phaseRef.current = phase;

  useEffect(() => {
    api<Scenario>(`/api/scenarios/${scenarioId}`).then(setScenario).catch((e) => setLoadErr(e.message));
    diagnose().then(setDiag);
    api<{ voice: "sarvam" | "browser" }>("/api/health").then((h) => setVoiceProvider(h.voice)).catch(() => {});
  }, [scenarioId]);

  // Timer
  useEffect(() => {
    if (phase !== "call") return;
    const i = setInterval(() => setElapsed(performance.now() - t0.current), 500);
    return () => clearInterval(i);
  }, [phase]);

  // Cleanup on leave / switch scenario / unmount: release mic, stop speech, close the attempt.
  const teardown = useCallback((reason: "unmount" | "hangup") => {
    engine.current?.destroy();
    engine.current = null;
    if (reason === "unmount" && attemptId.current && phaseRef.current === "call") {
      const payload = JSON.stringify({ repNextStep: null, prevCustomer: prev.current ?? undefined });
      try {
        navigator.sendBeacon(`/api/attempts/${attemptId.current}/end`, new Blob([payload], { type: "application/json" }));
      } catch {}
    }
  }, []);
  useEffect(() => {
    const onHide = () => teardown("unmount");
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      teardown("unmount");
    };
  }, [teardown]);

  const speakCustomer = useCallback(
    async (turn: Turn) => {
      if (!scenario) return;
      if (!engine.current) {
        prev.current = { turnId: turn.id, startMs: null, endMs: null, interrupted: false };
        return;
      }
      const audioUrl = voiceProvider === "sarvam" && attemptId.current ? `/api/tts?attempt=${attemptId.current}&turn=${turn.id}` : undefined;
      const r = await engine.current.speak(turn.text, scenario.customer.voice, audioUrl);
      prev.current = { turnId: turn.id, ...r };
      if (r.interrupted) setTurns((ts) => ts.map((t) => (t.id === turn.id ? { ...t, interrupted: true } : t)));
    },
    [scenario, voiceProvider],
  );

  const finishCall = useCallback(async (by: "rep" | "customer") => {
    setEndedBy(by);
    teardown("hangup");
    if (attemptId.current) {
      await api(`/api/attempts/${attemptId.current}/end`, { body: { repNextStep: null, prevCustomer: prev.current ?? undefined } }).catch(() => {});
    }
    setPhase("wrapup");
  }, [teardown]);

  const sendRep = useCallback(
    async (text: string, startMs: number | null, endMs: number | null, confidence: number | null) => {
      if (!attemptId.current || phaseRef.current !== "call") return;
      if (busy.current) {
        // Rep kept talking while the customer was thinking: merge into one turn.
        const q = queue.current;
        queue.current = q ? { text: `${q.text} ${text}`, startMs: q.startMs, endMs, confidence } : { text, startMs, endMs, confidence };
        return;
      }
      busy.current = true;
      setThinking(true);
      setCallErr(null);
      const optimisticId = `pending-${Date.now()}`;
      setTurns((ts) => [...ts, { id: optimisticId, speaker: "rep", text, startMs, endMs, interrupted: false, confidence }]);
      try {
        const res = await api<{ customerTurn: Turn; repTurnId: string; ended: boolean; note: string | null }>(`/api/attempts/${attemptId.current}/turn`, {
          body: { text, startMs, endMs, confidence, prevCustomer: prev.current ?? undefined },
        });
        prev.current = null;
        if (res.note) setEngineNote(res.note);
        setTurns((ts) => [...ts.map((t) => (t.id === optimisticId ? { ...t, id: res.repTurnId } : t)), res.customerTurn]);
        setThinking(false);
        await speakCustomer(res.customerTurn);
        if (res.ended) {
          await finishCall("customer");
          return;
        }
      } catch (e: any) {
        setTurns((ts) => ts.filter((t) => t.id !== optimisticId));
        setThinking(false);
        setCallErr(`${e.message} What you said wasn't sent — say it again.`);
      } finally {
        busy.current = false;
      }
      const q = queue.current;
      if (q) {
        queue.current = null;
        sendRep(q.text, q.startMs, q.endMs, q.confidence);
      }
    },
    [speakCustomer, finishCall],
  );

  const startCall = async (ch: "voice" | "typed") => {
    if (!scenario) return;
    setChannel(ch);
    setVoiceErr(null);
    setCallErr(null);
    setTurns([]);
    setEndedBy(null);
    setPhase("call");
    t0.current = performance.now();
    setElapsed(0);
    let attempt: Attempt;
    try {
      attempt = await api<Attempt>("/api/attempts", { body: { scenarioId: scenario.id, repName: rep || "Rep", channel: ch } });
    } catch (e: any) {
      setCallErr(e.message);
      setEngineState("disconnected");
      return;
    }
    attemptId.current = attempt.id;
    setTurns(attempt.turns);
    if (ch === "voice") {
      const eng = new BrowserVoice(t0.current, {
        onState: setEngineState,
        onFinal: (text, t) => sendRep(text, t.startMs, t.endMs, t.confidence),
        onInterim: setInterim,
        onLevel: setLevel,
        onError: (code, _msg, fatal) => {
          if (fatal) {
            setVoiceErr(code);
            engine.current?.destroy();
            engine.current = null;
          }
        },
        onBargeIn: () => {},
        onVoiceFallback: (reason) => setVoiceNote(`${reason} Using the browser voice for that reply.`),
      });
      engine.current = eng;
      try {
        await eng.start();
        eng.setMode(inputMode);
      } catch {
        return; // onError has set the recovery message
      }
    } else {
      setEngineState("listening");
    }
    await speakCustomer(attempt.turns[0]);
  };

  // Push-to-talk with the space bar.
  useEffect(() => {
    if (phase !== "call" || inputMode !== "ptt" || channel !== "voice") return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || (e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "TEXTAREA") return;
      e.preventDefault();
      setHeld(true);
      engine.current?.pttDown();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      e.preventDefault();
      setHeld(false);
      engine.current?.pttUp();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [phase, inputMode, channel]);

  if (loadErr) return <div className="notice error">{loadErr} <Link href="/practice">Back to scenarios</Link></div>;
  if (!scenario) return <p className="muted">Loading brief…</p>;

  const voiceBlocked = diag && (!diag.secure || !diag.mediaDevices || !diag.recognition || !diag.synthesis);
  const blockCode: VoiceErrorCode | null = !diag ? null : !diag.secure ? "insecure" : !diag.mediaDevices || !diag.recognition || !diag.synthesis ? "unsupported" : diag.permission === "denied" ? "permission" : null;
  const lastCustomer = [...turns].reverse().find((t) => t.speaker === "customer");

  return (
    <div className="call-layout">
      <aside className="panel brief" aria-label="Customer brief">
        <div className="row" style={{ gap: 6, marginBottom: 10 }}>
          <span className="tag">{SKILL_LABEL[scenario.targetSkill]}</span>
          <span className="tag plain">{scenario.difficulty}</span>
        </div>
        <h2>{scenario.title}</h2>
        <div className="who">{scenario.brief.customerName}</div>
        <dl>
          <dt>Inquiry</dt>
          <dd>{scenario.brief.inquirySource}</dd>
        </dl>
        <div className="request">{scenario.brief.customerRequest}</div>
        <h3>Your goal</h3>
        <p className="muted">{scenario.callObjective}</p>
        <h3>Approved offer</h3>
        <ul>
          {scenario.brief.offerDetails.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
        {!scenario.provenance.seed && <p className="muted" style={{ marginTop: 12 }}>Customer details are fictional.</p>}
      </aside>

      <section>
        {phase === "brief" && (
          <div className="stack">
            <div className="panel">
              <h2>Before you call</h2>
              <ul className="checklist" aria-label="Device checks">
                <li><span className={`dot ${diag?.secure ? "ok" : "bad"}`} />Secure page (https or localhost)</li>
                <li><span className={`dot ${diag?.recognition ? "ok" : "bad"}`} />Speech recognition in {diag?.browser ?? "browser"}</li>
                <li><span className={`dot ${diag?.synthesis ? "ok" : "bad"}`} />Customer voice: {voiceProvider === "sarvam" ? "natural Indian English (Sarvam)" : "browser demo voice"}</li>
                <li><span className={`dot ${diag?.permission === "denied" ? "bad" : diag?.permission === "granted" || micOk ? "ok" : "warn"}`} />Microphone {diag?.permission === "denied" ? "blocked" : micOk ? "tested" : "not tested yet"}</li>
                {diag?.embedded && <li><span className="dot warn" />Running inside an embedded preview — open in its own tab if the mic fails</li>}
              </ul>
            </div>
            {voiceBlocked && blockCode ? (
              <div className="panel stack">
                <RecoveryHelp code={blockCode} browser={diag?.browser} />
                <p className="muted">Voice practice can&apos;t run here. You can still rehearse the conversation by typing; it is recorded as a typed rehearsal and voice delivery won&apos;t be scored.</p>
                <button className="btn secondary" onClick={() => startCall("typed")}>Start typed rehearsal</button>
              </div>
            ) : (
              <div className="panel stack">
                <MicCheck diag={diag} onPassed={setMicOk} sampleUrl={voiceProvider === "sarvam" ? `/api/tts/sample?scenario=${scenario.id}` : undefined} />
                <fieldset style={{ border: 0, padding: 0, margin: "8px 0 0" }}>
                  <legend style={{ fontWeight: 600, fontSize: "0.875rem", marginBottom: 6 }}>How will you talk?</legend>
                  <label className="check"><input type="radio" name="mode" checked={inputMode === "handsfree"} onChange={() => setInputMode("handsfree")} /> Hands-free — just talk; interrupt the customer any time. Headphones recommended.</label>
                  <label className="check"><input type="radio" name="mode" checked={inputMode === "ptt"} onChange={() => setInputMode("ptt")} /> Push-to-talk — hold the button or the space bar. Best in noisy offices.</label>
                </fieldset>
                <div className="row">
                  <button className="btn" onClick={() => startCall("voice")} disabled={!micOk}>Place call</button>
                  {!micOk && <small>Test your microphone first.</small>}
                </div>
                <small className="muted">{voiceProvider === "sarvam" ? "The customer speaks with a natural Indian English voice. " : "Demo voice: your browser's built-in speech. "}Your voice is not recorded or stored by this app.</small>
              </div>
            )}
          </div>
        )}

        {phase === "call" && (
          <>
            <div className="callpanel" aria-live="polite">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="who">Calling {scenario.brief.customerName}{channel === "typed" ? " — typed rehearsal" : ""}</span>
                <span className="timer">{fmtMs(elapsed)}</span>
              </div>
              <div className="callstate" data-state={muted ? "muted" : engineState}>
                {voiceErr ? "Disconnected" : channel === "typed" ? (thinking ? "Customer replying" : "Your turn") : STATE_LABEL[muted ? "muted" : engineState]}
              </div>
              {channel === "voice" && !voiceErr && (
                <div className="meter" aria-hidden="true"><i style={{ width: `${Math.round(level * 100)}%` }} /></div>
              )}
              {voiceErr && <RecoveryHelp code={voiceErr} browser={diag?.browser} />}
              {callErr && <div className="notice error" role="alert">{callErr}</div>}
              <div className="lastline">{thinking ? "…" : lastCustomer?.text}</div>
              {channel === "voice" && <div className="interim">{interim && <>You: {interim}</>}</div>}
              {channel === "typed" && (
                <form
                  className="row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!typed.trim() || thinking) return;
                    sendRep(typed.trim(), null, null, null);
                    setTyped("");
                  }}
                >
                  <input aria-label="What you say" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type what you would say…" style={{ flex: 1 }} autoFocus />
                  <button className="btn secondary" disabled={thinking || !typed.trim()}>Send</button>
                </form>
              )}
              <div className="controls">
                {channel === "voice" && inputMode === "ptt" && !voiceErr && (
                  <button
                    className="btn ptt"
                    data-held={held}
                    onPointerDown={() => { setHeld(true); engine.current?.pttDown(); }}
                    onPointerUp={() => { setHeld(false); engine.current?.pttUp(); }}
                    onPointerLeave={() => { if (held) { setHeld(false); engine.current?.pttUp(); } }}
                  >
                    {held ? "Talking — release to send" : "Hold to talk (or hold space)"}
                  </button>
                )}
                {channel === "voice" && !voiceErr && (
                  <>
                    <button className="btn secondary" aria-pressed={muted} onClick={() => { const m = !muted; setMuted(m); engine.current?.setMuted(m); }}>
                      {muted ? "Unmute" : "Mute"}
                    </button>
                    <button className="btn secondary" onClick={() => engine.current?.stopSpeaking()} disabled={engineState !== "customer"}>Interrupt</button>
                  </>
                )}
                <button className="btn hangup" onClick={() => finishCall("rep")}>Hang up</button>
              </div>
            </div>
            {engineNote && <p className="muted" style={{ marginTop: 8 }}>{engineNote}</p>}
            {voiceNote && <p className="muted" style={{ marginTop: 8 }}>{voiceNote}</p>}
            <TranscriptDetails turns={turns} />
          </>
        )}

        {(phase === "wrapup" || phase === "scoring") && (
          <WrapUp
            endedBy={endedBy}
            turns={turns}
            scoring={phase === "scoring"}
            onSubmit={async (ns) => {
              setPhase("scoring");
              const id = attemptId.current!;
              try {
                await api(`/api/attempts/${id}/end`, { body: { repNextStep: ns } });
              } catch (e: any) {
                setCallErr(e.message);
                setPhase("wrapup");
                return;
              }
              await api(`/api/attempts/${id}/evaluate`, { body: {} }).catch(() => {});
              router.push(`/review/${id}`);
            }}
            error={callErr}
          />
        )}
      </section>
    </div>
  );
}

function WrapUp({ endedBy, turns, scoring, onSubmit, error }: { endedBy: "rep" | "customer" | null; turns: Turn[]; scoring: boolean; onSubmit: (ns: { type: string; detail: string; rationale: string }) => void; error: string | null }) {
  const [type, setType] = useState("callback");
  const [detail, setDetail] = useState("");
  const [rationale, setRationale] = useState("");
  const repSpoke = turns.some((t) => t.speaker === "rep");
  return (
    <div className="panel stack">
      <h2>{endedBy === "customer" ? "The customer ended the call" : "Call ended"}</h2>
      {!repSpoke && <div className="notice warn">You didn&apos;t say anything on this call, so there is nothing to score. Go back and try again.</div>}
      <p className="muted">Before you see your coaching, record what you think the next step is and why. This is scored against what the customer actually agreed to.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ type, detail, rationale });
        }}
      >
        <div className="field">
          <label htmlFor="ns-type">Next step</label>
          <select id="ns-type" value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(OUTCOME_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ns-detail">What exactly, when, and who owns it</label>
          <input id="ns-detail" required minLength={2} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="e.g. Call Monday 11 am after she checks with the society secretary" />
        </div>
        <div className="field">
          <label htmlFor="ns-why">Why this step <span className="hint">— one or two sentences</span></label>
          <textarea id="ns-why" required minLength={2} value={rationale} onChange={(e) => setRationale(e.target.value)} />
        </div>
        {error && <div className="notice error">{error}</div>}
        <div className="row">
          <button className="btn" disabled={scoring || !repSpoke}>{scoring ? "Scoring your call…" : "See my coaching"}</button>
          <Link className="btn ghost" href="/practice">Back to scenarios</Link>
        </div>
      </form>
      <TranscriptDetails turns={turns} />
    </div>
  );
}
