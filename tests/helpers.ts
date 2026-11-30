import { SEED_PLAYBOOKS, SEED_SCENARIOS } from "@/core/seeds";
import { initialState, offlineRespond } from "@/core/customer";
import type { Attempt, Turn } from "@/core/types";

export function scenario(id: string) {
  const s = SEED_SCENARIOS.find((x) => x.id === id)!;
  const pb = SEED_PLAYBOOKS.find((p) => p.id === s.playbookId)!;
  return { s, pb };
}

/** Plays a scripted rep side against the offline customer. Optional timings simulate voice evidence. */
export function playCall(scenarioId: string, repLines: string[], opts: { voice?: boolean } = {}): Attempt {
  const { s, pb } = scenario(scenarioId);
  let state = initialState();
  let clock = 0;
  const turns: Turn[] = [
    { id: "T1", speaker: "customer", text: s.customer.openingLine, startMs: opts.voice ? 0 : null, endMs: opts.voice ? 2000 : null, interrupted: false, confidence: null },
  ];
  clock = 2500;
  for (const line of repLines) {
    if (state.ended) break;
    const dur = Math.max(1500, line.split(" ").length * 400); // ~150 wpm
    const repTurn: Turn = {
      id: `T${turns.length + 1}`,
      speaker: "rep",
      text: line,
      startMs: opts.voice ? clock : null,
      endMs: opts.voice ? clock + dur : null,
      interrupted: false,
      confidence: opts.voice ? 0.9 : null,
    };
    turns.push(repTurn);
    clock += dur + 700;
    const custId = `T${turns.length + 1}`;
    const r = offlineRespond({ scenario: s, playbook: pb, turns, state, customerTurnId: custId });
    state = r.state;
    const cdur = r.reply.split(" ").length * 380;
    turns.push({ id: custId, speaker: "customer", text: r.reply, startMs: opts.voice ? clock : null, endMs: opts.voice ? clock + cdur : null, interrupted: false, confidence: null });
    clock += cdur + 600;
  }
  return {
    id: "A-test",
    orgId: "demo-org",
    repName: "Test Rep",
    scenarioId: s.id,
    scenarioVersion: s.version,
    playbookVersion: pb.version,
    rubricId: s.rubricId,
    rubricVersion: s.rubricVersion,
    channel: opts.voice ? "voice" : "typed",
    customerEngine: "offline",
    status: "ended",
    turns,
    state,
    voiceEvidence: opts.voice
      ? { available: true, source: "browser-speech", quality: "approximate", timedRepTurns: turns.filter((t) => t.speaker === "rep").length }
      : { available: false, source: "none", quality: "none", timedRepTurns: 0 },
    repNextStep: null,
    evaluation: null,
    evaluationError: null,
    override: null,
    engineNotes: [],
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
  };
}

export const say = (a: Attempt) => a.turns.map((t) => `${t.id} ${t.speaker}: ${t.text}`).join("\n");
