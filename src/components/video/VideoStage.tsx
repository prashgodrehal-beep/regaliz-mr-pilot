"use client";
/**
 * Video-style call view: doctor tile (illustrated avatar + voice waves) and MR tile (own photo + live mic waves).
 * No camera is used; the MR's photo stays in their browser.
 */
import { useEffect, useRef, useState } from "react";
import type { StyleId } from "@/core/detailing/types";
import { DoctorAvatar } from "./DoctorAvatar";

const BARS = 21;
// A fixed, symmetric envelope so the waveform looks like speech rather than a flat bar.
const SHAPE = Array.from({ length: BARS }, (_, i) => {
  const x = (i - (BARS - 1) / 2) / ((BARS - 1) / 2);
  return 0.35 + 0.65 * Math.cos((x * Math.PI) / 2) ** 1.4;
});

/** Live waveform from a 0–1 level (the MR's microphone). */
function LiveWave({ level, active }: { level: number; active: boolean }) {
  const [hist, setHist] = useState<number[]>(() => Array(BARS).fill(0));
  const last = useRef(0);
  useEffect(() => {
    const now = performance.now();
    if (now - last.current < 60) return; // ~16 updates a second is plenty
    last.current = now;
    setHist((h) => [...h.slice(1), active ? level : 0]);
  }, [level, active]);
  return (
    <div className="wave" aria-hidden="true">
      {hist.map((v, i) => {
        const h = Math.max(0.06, Math.min(1, v * 1.6 * SHAPE[i] + 0.04));
        return <i key={i} style={{ transform: `scaleY(${h})` }} />;
      })}
    </div>
  );
}

/** Animated waveform while the doctor's voice plays. */
function SpeakingWave({ speaking }: { speaking: boolean }) {
  return (
    <div className="wave doc" data-speaking={speaking} aria-hidden="true">
      {SHAPE.map((s, i) => <i key={i} style={{ ["--peak" as string]: String(s), animationDelay: `${(i * 97) % 600}ms` }} />)}
    </div>
  );
}

export interface VideoStageProps {
  solo: boolean;
  doctor?: { styleId: StyleId; name: string; styleName: string };
  doctorSpeaking: boolean;
  doctorThinking: boolean;
  caption?: string;
  rep: { name: string; photo: string };
  repLevel: number;
  repState: "listening" | "muted" | "recording" | "waiting" | "off";
}

export function VideoStage(p: VideoStageProps) {
  const initials = (p.rep.name || "MR").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const repActive = p.repState === "listening" || p.repState === "recording";
  return (
    <div className="stage" data-solo={p.solo}>
      <div className="tiles">
        {!p.solo && p.doctor && (
          <figure className="tile" data-active={p.doctorSpeaking}>
            <div className="tile-face">
              <DoctorAvatar styleId={p.doctor.styleId} speaking={p.doctorSpeaking} size={150} label={`${p.doctor.name}, illustrated`} />
              <SpeakingWave speaking={p.doctorSpeaking} />
              {p.doctorThinking && <span className="tile-badge">Thinking…</span>}
            </div>
            <figcaption className="nameplate">{p.doctor.name}<small>{p.doctor.styleName}</small></figcaption>
          </figure>
        )}
        <figure className="tile rep" data-active={repActive && p.repLevel > 0.12}>
          <div className="tile-face">
            {p.rep.photo
              ? <img className="rep-photo" src={p.rep.photo} alt={`${p.rep.name || "You"}`} />
              : <div className="rep-initials" aria-label={p.rep.name || "You"}>{initials}</div>}
            <LiveWave level={p.repLevel} active={repActive} />
            {p.repState === "muted" && <span className="tile-badge">Muted</span>}
            {p.repState === "recording" && <span className="tile-badge rec">● Recording</span>}
          </div>
          <figcaption className="nameplate">{p.rep.name || "You"}<small>Medical representative</small></figcaption>
        </figure>
      </div>
      {!p.solo && <p className="caption" aria-live="polite">{p.doctorThinking ? "…" : p.caption}</p>}
    </div>
  );
}
