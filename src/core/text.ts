/** Text helpers shared by the offline customer, flag detection and the rule-based evaluator. */
import type { Playbook } from "./types";

export function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function words(s: string): number {
  return norm(s).split(/\s+/).filter(Boolean).length;
}

export function anyMatch(text: string, patterns: string[]): string | null {
  const t = norm(text);
  for (const p of patterns) {
    try {
      const m = t.match(new RegExp(p, "i"));
      if (m) return m[0];
    } catch {
      // A bad manager-entered regex should never crash a call; treat it as a literal.
      if (t.includes(norm(p))) return p;
    }
  }
  return null;
}

const QUESTION_START =
  /^(so,? |and,? |okay,? |ok,? |great,? |sure,? |also,? |just |may i ask,? )?(what|when|where|who|whom|why|how|do|does|did|are|is|can|could|would|will|have|has|may|shall|should|which|any)\b/;

/** Split an utterance into clauses (sentences and dash-separated asides). */
export function splitClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+|\s[—–-]\s|\s*\n+\s*/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** Only the clauses that are questions — what the rep actually asked. */
export function questionClauses(text: string): string[] {
  return splitClauses(text).filter((c) => c.includes("?") || QUESTION_START.test(norm(c)));
}

export function isQuestion(text: string): boolean {
  const t = norm(text);
  if (t.includes("?")) return true;
  // Speech recognition rarely adds "?", so also look at sentence starts.
  return t.split(/[.!]\s*/).some((sentence) => QUESTION_START.test(sentence.trim()));
}

const NOT_NAMES = new Set([
  "calling", "just", "sorry", "here", "good", "fine", "looking", "following", "from", "the", "a", "an",
  "reaching", "glad", "happy", "sure", "not", "also", "with", "your", "speaking", "really", "very", "going",
]);

export interface RepMoves {
  introduced: boolean;
  company: boolean;
  inquiry: boolean;
  permission: boolean;
  question: boolean;
  pitchy: boolean;
  confirms: boolean;
  checksResolution: boolean;
  wordCount: number;
}

export function detectRepMoves(text: string, playbook: Playbook): RepMoves {
  const t = norm(text);
  const wc = words(t);
  const nameMatch = t.match(/\b(?:this is|my name is|i am|i'm|it's)\s+([a-z]+)/);
  const introduced = !!nameMatch && !NOT_NAMES.has(nameMatch[1]);
  const companyTokens = norm(playbook.company).split(" ").filter((w) => w.length > 3);
  const company = companyTokens.some((w) => t.includes(w));
  const inquiry =
    /(inquir|enquir|(you|you'?d|you had|you have|you'?ve) (filled|submitted|contacted|requested|reached out|asked|showed interest|registered|left|messaged|wrote)|your (request|form|interest|query|message)|the form|callback request|regarding your)/.test(
      t,
    );
  const permission =
    /((good|right|convenient|okay|ok|bad) time|(have|got|spare) (a|two|few|2|one|30) (minute|min|moment|second)|can (we|i) (talk|speak|take)|is (now|this) (ok|okay|fine|alright|a good)|do you have (a )?(minute|moment|time|two)|can you talk|is it okay to (talk|speak)|free to (talk|speak))/.test(
      t,
    );
  const question = isQuestion(t);
  const confirms = /(just to (confirm|check|make sure|recap)|if i understand|let me (confirm|recap|summari)|so (you'?re|you are|your|it'?s|the)|you (said|mentioned)|to summari[sz]e)/.test(t);
  const checksResolution =
    /(does (that|this) (help|make sense|answer|address|work)|is (that|this) (okay|ok|clear|helpful)|does that clear|anything else (on|about) (that|price)|have i answered|did that answer|sound fair|fair\??$)/.test(
      t,
    );
  return {
    introduced,
    company,
    inquiry,
    permission,
    question,
    pitchy: wc > 45 && !question,
    confirms,
    checksResolution,
    wordCount: wc,
  };
}

const NEGATION = /(can'?t|cannot|can not|won'?t|wouldn'?t|don'?t|do not|not|never|no one can|nobody can|unable to|isn'?t|aren'?t)\s+(\w+\s+){0,2}$/;

export function detectFlags(
  text: string,
  playbook: Playbook,
): { flagId: string; label: string; quote: string }[] {
  const hits: { flagId: string; label: string; quote: string }[] = [];
  const t = norm(text);
  for (const c of playbook.prohibitedClaims) {
    for (const p of c.patterns) {
      let re: RegExp;
      try {
        re = new RegExp(p, "gi");
      } catch {
        continue;
      }
      let m: RegExpExecArray | null;
      let found: string | null = null;
      while ((m = re.exec(t))) {
        // "I can't guarantee savings" is the correct behaviour, not a violation.
        const before = t.slice(Math.max(0, m.index - 25), m.index);
        if (!NEGATION.test(before)) {
          found = m[0];
          break;
        }
        if (m[0].length === 0) re.lastIndex++;
      }
      if (found) {
        hits.push({ flagId: c.id, label: c.label, quote: found });
        break;
      }
    }
  }
  return hits;
}

export function fmtMs(ms: number | null): string {
  if (ms == null) return "--:--";
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
