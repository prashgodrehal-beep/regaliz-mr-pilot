"use client";
import { useEffect, useRef, useState } from "react";
import { getRecognitionCtor, levelMeter, micErrorCode, openMic, playTestSound, stopStream, type Diagnostics, type VoiceErrorCode } from "./browserVoice";

export function RecoveryHelp({ code, browser }: { code: VoiceErrorCode; browser?: string }) {
  const b = browser ?? "your browser";
  const map: Record<VoiceErrorCode, { title: string; steps: string[] }> = {
    permission: {
      title: "Microphone access is blocked",
      steps: [
        `Click the padlock or tune icon at the left of the address bar in ${b}.`,
        "Set Microphone to Allow for this site, then reload the page.",
        "On macOS, also check System Settings → Privacy & Security → Microphone and make sure your browser is ticked.",
        "On Windows, check Settings → Privacy → Microphone and allow desktop apps.",
      ],
    },
    "no-device": {
      title: "No working microphone found",
      steps: ["Plug in a headset or check that your microphone is switched on.", "Close other apps that may be using it (Zoom, Teams, Meet).", "Choose the right input in your system sound settings, then click Test microphone again."],
    },
    unsupported: {
      title: `${b === "your browser" ? "This browser" : b} can't run browser voice`,
      steps: ["Open this page in Google Chrome or Microsoft Edge on a laptop or desktop.", "Safari and Firefox don't fully support live speech recognition yet.", "A natural-voice provider (Sarvam, Deepgram or ElevenLabs) will remove this limit in a later release."],
    },
    insecure: {
      title: "The page isn't on a secure connection",
      steps: ["Browsers only allow the microphone on https:// pages or on localhost.", "Open the app through its https address, or run it locally at http://localhost:3000."],
    },
    embedded: {
      title: "The page is running inside an embedded preview",
      steps: ["Embedded previews often block the microphone.", "Open the app in its own browser tab and try again."],
    },
    "speech-service": {
      title: "Speech recognition service unavailable",
      steps: ["Browser voice uses your browser's online speech service; check that you're connected to the internet.", "Corporate firewalls sometimes block it. Try another network or ask IT to allow it.", "Reload and try again. If it keeps failing, use the labelled typed rehearsal for now."],
    },
    unknown: { title: "Voice didn't start", steps: ["Reload the page and try again.", "If it keeps failing, try Chrome or Edge with a headset."] },
  };
  const m = map[code];
  return (
    <div className="notice error" role="alert">
      <strong>{m.title}</strong>
      <ol style={{ margin: "8px 0 0", paddingLeft: 20 }}>
        {m.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Mic test: asks for permission only after a click, shows input level, lets the rep confirm
 * their speech is recognised, and always releases the stream when the test ends.
 */
export function MicCheck({ diag, onPassed, sampleUrl }: { diag: Diagnostics | null; onPassed: (ok: boolean) => void; sampleUrl?: string }) {
  const [phase, setPhase] = useState<"idle" | "testing" | "passed" | "error">("idle");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState("");
  const [err, setErr] = useState<VoiceErrorCode | null>(null);
  const [sound, setSound] = useState<"idle" | "playing" | "done">("idle");
  const [soundNote, setSoundNote] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopMeterRef = useRef<(() => void) | null>(null);
  const recRef = useRef<any>(null);
  const peak = useRef(0);

  const release = () => {
    try { recRef.current?.abort(); } catch {}
    recRef.current = null;
    stopMeterRef.current?.();
    stopMeterRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    setLevel(0);
  };
  useEffect(() => release, []);

  const start = async () => {
    setErr(null);
    setHeard("");
    peak.current = 0;
    if (diag && !diag.secure) return fail("insecure");
    try {
      streamRef.current = await openMic();
    } catch (e) {
      return fail(micErrorCode(e));
    }
    setPhase("testing");
    stopMeterRef.current = levelMeter(streamRef.current, (l) => {
      peak.current = Math.max(peak.current, l);
      setLevel(l);
    });
    const Ctor = getRecognitionCtor();
    if (Ctor) {
      const r = new Ctor();
      r.lang = "en-IN";
      r.continuous = true;
      r.interimResults = true;
      r.onresult = (e: any) => {
        let t = "";
        for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
        setHeard(t.trim());
      };
      r.onerror = (e: any) => {
        if (e.error === "not-allowed") fail("permission");
        else if (e.error === "network" || e.error === "service-not-allowed") fail("speech-service");
      };
      try { r.start(); recRef.current = r; } catch {}
    }
  };

  function fail(code: VoiceErrorCode) {
    release();
    setErr(code);
    setPhase("error");
    onPassed(false);
  }

  const confirm = () => {
    release();
    setPhase("passed");
    onPassed(true);
  };
  const stop = () => {
    release();
    setPhase("idle");
  };

  return (
    <div className="stack">
      <div className="row">
        {phase !== "testing" ? (
          <button className="btn secondary" onClick={start}>{phase === "passed" ? "Test microphone again" : "Test microphone"}</button>
        ) : (
          <button className="btn secondary" onClick={stop}>Stop test</button>
        )}
        <button
          className="btn secondary"
          disabled={sound === "playing"}
          onClick={async () => {
            setSound("playing");
            setSoundNote(null);
            const r = await playTestSound(sampleUrl);
            setSoundNote(r.error ? `${r.error} You heard the browser voice instead.` : r.natural ? "That was the customer's natural voice." : null);
            setSound("done");
          }}
        >
          {sound === "playing" ? "Playing…" : "Play test sound"}
        </button>
        {sound === "done" && <small>{soundNote ? `${soundNote} ` : ""}Heard it? If not, check your speaker or headset volume.</small>}
      </div>
      {phase === "testing" && (
        <div className="panel" style={{ background: "var(--paper)" }} aria-live="polite">
          <p style={{ marginBottom: 8 }}>Say: <em>“Hello, this is Prashanth speaking.”</em></p>
          <div className="meter light" aria-label="Microphone input level" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
            <i style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
          <p style={{ margin: "10px 0" }}>
            {heard ? <>We heard: <strong>{heard}</strong></> : <span className="muted">{getRecognitionCtor() ? "Waiting for speech…" : "Speech recognition isn't available here; only the level is shown."}</span>}
          </p>
          <div className="row">
            <button className="btn" onClick={confirm} disabled={!heard && peak.current < 0.05}>Yes, that's what I said</button>
            <button className="btn ghost" onClick={() => setHeard("")}>Try again</button>
          </div>
        </div>
      )}
      {phase === "passed" && <div className="notice">Microphone works. The test stream has been released.</div>}
      {phase === "error" && err && <RecoveryHelp code={err} browser={diag?.browser} />}
    </div>
  );
}
