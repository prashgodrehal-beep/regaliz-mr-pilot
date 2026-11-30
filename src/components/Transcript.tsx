"use client";
import type { Turn } from "@/core/types";
import { fmtMs } from "@/core/text";

export function TranscriptDetails({ turns, highlight, open, otherLabel = "Customer" }: { turns: Turn[]; highlight?: string | null; open?: boolean; otherLabel?: string }) {
  return (
    <details className="transcript" open={open}>
      <summary>Transcript ({turns.length} turns)</summary>
      <ol className="turns">
        {turns.map((t) => (
          <li key={t.id} id={`turn-${t.id}`} className={`${t.speaker} ${highlight === t.id ? "hl" : ""}`}>
            <span className="id">{t.id.startsWith("pending") ? "…" : t.id}<br />{t.startMs != null ? fmtMs(t.startMs) : ""}</span>
            <span className="sp">{t.speaker === "rep" ? "You" : otherLabel}</span>
            <span className="text">{t.text} {t.interrupted && <span className="cut">(you cut in)</span>}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}

