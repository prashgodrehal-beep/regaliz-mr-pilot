/**
 * Illustrated doctor portraits, one per behavioural style. Original drawings (no photos of real people).
 * The mouth animates while the doctor is speaking.
 */
import type { StyleId } from "@/core/detailing/types";

interface Look { bg: string; skin: string; skinShade: string; shirt: string; gender: "m" | "f" }
const LOOKS: Record<StyleId, Look> = {
  autocrat: { bg: "#dfe8f2", skin: "#c68a5e", skinShade: "#a9714a", shirt: "#9fb7cf", gender: "m" },
  analyzer: { bg: "#e2ece4", skin: "#b97a50", skinShade: "#9c6440", shirt: "#c9d9cf", gender: "f" },
  socializer: { bg: "#f6e7da", skin: "#d9a27a", skinShade: "#bf8862", shirt: "#e8c6c0", gender: "f" },
  persuader: { bg: "#ece3f1", skin: "#c98f63", skinShade: "#ab754c", shirt: "#2f4b6e", gender: "m" },
};

export function DoctorAvatar({ styleId, speaking = false, size = 160, label }: { styleId: StyleId; speaking?: boolean; size?: number; label: string }) {
  const L = LOOKS[styleId] ?? LOOKS.autocrat;
  return (
    <svg className="doc-avatar" data-speaking={speaking} width={size} height={size} viewBox="0 0 200 200" role="img" aria-label={label}>
      <circle cx="100" cy="100" r="100" fill={L.bg} />
      {/* back hair (long styles) */}
      {styleId === "socializer" && <path d="M60 92 Q56 48 100 46 Q144 48 140 92 L146 146 Q132 156 124 134 L124 98 Q110 74 76 98 L76 134 Q68 156 54 146 Z" fill="#4a2c1d" />}
      {/* coat + shirt */}
      <path d="M26 204 C30 162 60 146 100 146 C140 146 170 162 174 204 Z" fill="#fbfcfd" stroke="#d3dae1" strokeWidth="1.5" />
      <path d="M84 147 L100 180 L116 147 Z" fill={L.shirt} />
      <path d="M84 147 L76 172 L100 180 M116 147 L124 172 L100 180" fill="none" stroke="#d3dae1" strokeWidth="1.5" />
      {L.gender === "m" && styleId === "autocrat" && <path d="M97 150 L103 150 L105 176 L100 182 L95 176 Z" fill="#7a2f3a" />}
      {/* stethoscope */}
      <path d="M78 150 Q66 176 86 188" fill="none" stroke="#4b5563" strokeWidth="3" strokeLinecap="round" />
      <path d="M122 150 Q132 168 122 182" fill="none" stroke="#4b5563" strokeWidth="3" strokeLinecap="round" />
      <circle cx="90" cy="189" r="5" fill="#9aa3ad" stroke="#4b5563" strokeWidth="2" />
      {/* neck, head, ears */}
      <rect x="88" y="118" width="24" height="32" rx="8" fill={L.skinShade} />
      <ellipse cx="66" cy="96" rx="6" ry="10" fill={L.skinShade} />
      <ellipse cx="134" cy="96" rx="6" ry="10" fill={L.skinShade} />
      <ellipse cx="100" cy="92" rx="34" ry="40" fill={L.skin} />
      {/* hair */}
      {styleId === "autocrat" && <path d="M65 88 Q64 50 100 50 Q136 50 135 88 Q131 66 100 64 Q69 66 65 88 Z" fill="#a3a3a3" />}
      {styleId === "analyzer" && <>
        <circle cx="100" cy="50" r="14" fill="#1f1a17" />
        <path d="M64 94 Q60 52 100 52 Q140 52 136 94 Q131 64 100 62 Q69 64 64 94 Z" fill="#1f1a17" />
      </>}
      {styleId === "socializer" && <path d="M65 90 Q68 54 100 52 Q132 54 135 90 Q120 66 96 70 Q78 74 65 90 Z" fill="#4a2c1d" />}
      {styleId === "persuader" && <path d="M65 86 Q62 44 102 44 Q142 46 135 86 Q130 58 106 58 Q80 56 65 86 Z" fill="#141414" />}
      {/* brows + eyes + nose */}
      <path d="M80 82 Q88 78 95 82 M105 82 Q112 78 120 82" fill="none" stroke="#2b2420" strokeWidth={styleId === "autocrat" ? 3 : 2.2} strokeLinecap="round" />
      <g className="doc-eyes">
        <circle cx="88" cy="92" r="3.5" fill="#241e1b" />
        <circle cx="112" cy="92" r="3.5" fill="#241e1b" />
      </g>
      {styleId === "analyzer" && <g fill="none" stroke="#2f2f2f" strokeWidth="2"><circle cx="88" cy="92" r="9" /><circle cx="112" cy="92" r="9" /><path d="M97 92 L103 92" /></g>}
      <path d="M100 96 Q96 107 101 109" fill="none" stroke={L.skinShade} strokeWidth="2.2" strokeLinecap="round" />
      {/* facial hair */}
      {styleId === "persuader" && <path d="M68 100 Q70 138 100 140 Q130 138 132 100 Q128 126 100 127 Q72 126 68 100 Z" fill="#2a2422" opacity="0.85" />}
      {styleId === "autocrat" && <path d="M87 113 Q100 106 113 113 Q100 111 87 113 Z" fill="#7d7d7d" />}
      {/* mouth (animated when speaking) */}
      <ellipse className="doc-mouth" cx="100" cy="119" rx="8" ry="2.6" fill="#7e3434" />
      {styleId !== "persuader" && styleId !== "autocrat" && <ellipse cx="100" cy="119" rx="9" ry="3" fill="none" stroke="#a0524f" strokeWidth="0.8" opacity="0.6" />}
    </svg>
  );
}
