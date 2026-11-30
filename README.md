# GrowthAspire Voice Practice

Sales teams turn examples from their real calls into simulated customers. Reps practise by voice, get coaching that cites the exact moments behind every score, then retry against a different customer who tests the same skill.

The first workflow is **outbound follow-up to an inbound inquiry** (solar and real estate samples included). No real calls or messages are ever sent.

---

## Quick start (5 minutes)

Requirements: Node.js 20+, Chrome or Edge on a laptop/desktop, a headset.

```bash
npm install
cp .env.example .env.local      # optional: add ANTHROPIC_API_KEY for Claude mode
npm run build && npm start      # or: npm run dev
```

Open **http://localhost:3000**. Use `localhost` or HTTPS, because browsers block the microphone on plain-http addresses.

### Two modes

| | **Claude mode** (`ANTHROPIC_API_KEY` set) | **Offline mode** (no key) |
|---|---|---|
| Simulated customer | Claude (Haiku 5.5) improvises within the private profile | Scripted, rule-based customer driven by scenario data |
| Coaching evaluator | Claude (Sonnet 5.5), validated by the server | Rule-based evaluator, same validation |
| Scenario drafting | Claude (Sonnet 5.5) | Rule-based drafts |
| Badge in top bar | “Claude connected” | “Offline mode” |

If Claude fails during a call, that turn falls back to the offline customer and a note is shown. If Claude fails during scoring, the attempt is saved and you can retry, or score it with the rule-based evaluator.

### Voice

**Listening (ears):** the browser's speech recognition (Web Speech API). Works in **Chrome and Edge**; Safari and Firefox show a diagnostic screen. Chrome sends audio to its own speech service; this app never records or stores rep audio.

**Customer voice (mouth):**

| Setting | Customer sounds like |
|---|---|
| `SARVAM_API_KEY` set | **Natural Indian English** via Sarvam Bulbul (`bulbul:v3`), streamed as it is generated |
| No key | The browser's built-in voice (labelled as a demo voice) |

- Each scenario picks its own voice and pace (`customer.voice.speaker` / `pace`). Seeds: Meera → `kavya` (fast, busy), Rohit → `aditya`, Anil → `rohan`, Sandeep → `amit`, Priya → `priya`. Other bulbul:v3 voices: shubh, rahul, manan, kabir, anand · ishita, neha, simran, shreya, tanya, ritu and more.
- The key stays on the server. The browser asks `/api/tts` for audio of a specific customer turn in a real call, so the route can't be used to synthesise arbitrary text.
- Talking over the customer stops their audio immediately.
- If Sarvam fails (bad key, credits, network), that reply is spoken with the browser voice and the rep sees a note; the call carries on.
- **Play test sound** on the brief page plays the scenario customer's actual voice, which is a quick way to confirm your key works.
- Timings are approximate. Voice delivery is scored only from plausible timing evidence (40–320 words/min); otherwise it shows **unassessed**.

**Check your Sarvam key directly (macOS):**
```bash
curl -s -X POST https://api.sarvam.ai/text-to-speech/stream \
  -H "api-subscription-key: YOUR_SARVAM_KEY" -H "Content-Type: application/json" \
  -d '{"text":"Hello? Yes, who is this?","target_language_code":"en-IN","speaker":"kavya","model":"bulbul:v3","output_audio_codec":"mp3"}' \
  --output /tmp/sarvam-test.mp3 && afplay /tmp/sarvam-test.mp3
```

---

## MR Detailing (pharma) — `/detailing`

Medical representatives rehearse a brand's **approved detailing story** and are scored on how closely and how well they deliver it.

**First brand: RegaBPO Spray** (Regaliz Medicare), built from the SkinRx Detailing Story (pages 26–28) and Visual Aid (page 18). Content lives in `src/core/detailing/seed.ts`.

| Piece | What it is |
|---|---|
| Detailing flow | 7 ordered steps (opening → need → product → formula → proof → benefit → close), each with key points, approved script lines and visual-aid cues |
| Number check | Every study and strength figure (33 patients, 97% / 94% / 97% / 100%, 3 and 6 weeks, 2 minutes, 2% / 2.5% / 2.5%) must match the visual aid when the MR mentions it |
| Off-script claims | “No side effects”, cure / permanence, guarantees, unapproved superlatives, off-label use, quoted prices |
| Doctors | The four behavioural styles from the BTP guide — **Autocrat** (Dr Suresh Rao), **Analyzer** (Dr Meenakshi Iyer), **Socializer** (Dr Anjali Fernandes), **Persuader** (Dr Vikram Kapoor) — each with its own voice, questions, needs and close, plus situations: busy, price-sensitive, competitor-loyal |
| Modes | **Solo run-through** (deliver the whole detail; target 75–180 s) and **Doctor call** (the doctor reacts in style) |

**Scorecard (100):** key-message coverage 30 · structure and flow 20 · script fidelity and compliance 15 (+ pass/fail gate) · adapting to the doctor 10 (doctor call only) · delivery 25.
**Ready to submit:** 75%+ with no compliance flag.

**How scoring is kept honest:** Claude (or the rule-based checker offline) judges *what* was covered and *how* the MR adapted, citing turn IDs. Code computes every point, checks every number against the approved values, applies the compliance gate, drops invented turn IDs and recalculates totals.

**Recordings:** the MR's audio is recorded **in the browser only**. After scoring he can listen back (each checklist item jumps to its moment) and download it; nothing is uploaded or stored. Scores are always kept; transcripts are kept for the latest 2 scored attempts per brand.

**Adding a brand:** copy the `REGABPO_SPRAY` object in `src/core/detailing/seed.ts`, fill in steps, key points (with recognised phrasings), numbers and prohibited claims, and add the visual-aid page image under `public/va/`. Doctor styles are shared across brands.

```bash
npm run test:detailing -- http://localhost:3002 http://localhost:4010   # 20 browser checks (with the Sarvam stand-in running)
```

---

## How it works

```
Manager Studio ──► Playbook (source of truth) ──┐
      │                                          ▼
      └─ Import transcript → fix speakers → redact → draft 3 fictional variants → edit → publish
                                                                                      │
Practice Call ◄────────────────────────────────── published scenarios ◄──────────────┘
  brief → mic test → voice call (hands-free / push-to-talk, barge-in, mute)
      │  each rep turn → server → customer engine (Claude or offline) → reply spoken back
      │  server ledger tracks: facts disclosed · objections raised/resolved · customer agreement
      ▼
Coaching Review
  rep's intended next step → evaluator → server validation (schema, ranges, real turn IDs,
  voice evidence, rubric caps, totals recomputed in code) → 6-row breakdown with evidence
```

### Key rules the code enforces
- **Customer agreement is set only by the customer.** A rep saying “I’ve booked you” does nothing.
- **Private facts unlock only from questions**, including paraphrases. Asking about roof access two different ways reveals the same constraint.
- **Prohibited claims** (e.g. savings guarantee, invented discount) are flagged at the exact turn. Negations (“I can’t guarantee…”) are not flagged.
- **Score caps** apply only if the approved rubric defines one (the solar rubric caps product accuracy at 5 after a savings guarantee).
- **Evidence** is rendered only from real turn IDs. Out-of-range scores are rejected. Totals are recalculated in code.
- **Missing evidence is never a zero.** For example: `72/90 assessed points · voice delivery unassessed`.
- **Manager overrides** need a reason and keep the original evaluation.
- **Source transcripts** are stored separately and can be deleted; published scenarios survive with a “deleted” marker. Generation is blocked until redaction is confirmed and no phone/email/ID remains.
- **Progress** compares attempts only within the same rubric version and the same evidence coverage, and is labelled practice-only.

---

## Project layout

```
src/core/            Framework-independent engine (shareable with Practice Lab)
  types.ts             Zod schemas: Playbook, Scenario, Rubric, Attempt, Evaluation
  seeds.ts             2 playbooks + 5 seed scenarios (all fictional)
  rubric.ts            Default 100-pt rubric + solar rubric with cap
  customer.ts          Customer engines (Claude + offline), state ledger
  evaluator.ts         Evaluators + finalizeEvaluation() validator
  scenarioGen.ts       Transcript parsing, redaction, extraction, variant drafting
  text.ts              Matching helpers (questions, proposals, flags)
  ai.ts                Claude wrapper (server-only, forced tool output, timeouts)
src/server/          JSON-file store (Repo interface → Supabase later), HTTP helpers
src/app/api/         REST endpoints
src/app/             Screens: /practice, /practice/[id], /review/[id], /studio/*, /progress
src/components/voice Browser voice engine, mic test, recovery help
tests/               Unit tests (vitest)
scripts/             e2e-api.mjs, e2e-ui.mjs, reset-data.mjs
```

### Adding a client or industry
Everything client-specific is data:
1. **Playbook**: Studio → Playbooks. Facts, approved claims, pricing guidance, required disclosures (with optional exact wording), script behaviours and prohibited-claim patterns.
2. **Scenarios**: import a call and publish variants, or copy a seed scenario in the JSON editor. Facts carry disclosure rules (`volunteer` / `on_ask`) and recognised phrasings; outcomes carry what must be established first, what blocks them, and how much next-step credit they earn.
3. **Rubric**: add to `src/core/rubric.ts` (caps optional).

---

## Testing

```bash
npm test             # 39 unit tests: customer realism, evaluator validation, redaction, Claude engine (mocked)
npm start &          # then, against the running server:
npm run test:api     # 23 end-to-end API checks (import → 3 variants → publish; strong vs weak; unassessed voice; overrides)
npm run test:ui      # 23 browser checks in headless Chrome with a synthetic mic (speech recognition mocked)

# Natural voice, against a local Sarvam stand-in (no real key needed):
node scripts/mock-sarvam.mjs 4010 &
SARVAM_API_KEY=sk_live_mock_key SARVAM_BASE_URL=http://localhost:4010 VP_DATA_FILE=./data/db-voice.json npx next start -p 3002 &
npm run test:voice -- http://localhost:3002 http://localhost:4010   # 14 checks
```

`test:ui` needs Chrome at `/usr/bin/google-chrome` (edit `executablePath` in `scripts/e2e-ui.mjs` on macOS/Windows). Screenshots are written to `test-results/`.

`npm run reset-data` deletes local data; the seeds reload on the next start.

---

## Deploying

**Demo (single instance):** any Node host with a persistent disk (Railway, Render, Fly.io, a VM).
`npm run build && npm start`, with `ANTHROPIC_API_KEY` set as a secret. The host must serve HTTPS (all of these do).

**Vercel:** works for the app and API, but its filesystem isn't persistent. Move the store to Supabase first (see V2). Long scoring calls use `maxDuration` (90–120 s), which needs a Pro plan.

### Security notes
- The Claude key is only read on the server (`src/core/ai.ts`); the browser never sees it.
- All API input is validated with Zod; manager-entered patterns are compiled before saving.
- `Permissions-Policy: microphone=(self)` blocks embedding other sites from using the mic.
- **Not yet production-grade:** there is no authentication yet (a single demo org, with name and role picked in the top bar). Add auth before any real client data goes in.

---

## Known limitations
- Listening uses Chrome/Edge speech recognition: English (`en-IN`) only, weak on Hinglish. Sarvam Saaras speech-to-text would fix this.
- There is a ~1.5–2 s pause before the customer replies (0.8 s end-of-turn wait + Claude + first audio). A speech-to-speech model (e.g. Gemini Live) would bring this under a second.
- Audio upload for call recordings is not wired yet (transcripts in .txt/.vtt/.srt are).
- Offline-mode drafting is rule-based and fairly literal. Claude mode produces richer variants. Always review before publishing.
- Rule-based scoring recognises common phrasings; unusual wording can be under-credited. Claude mode, or a manager override, covers this.

## Client pilot mode (e.g. Regaliz)

Add to `.env.local`, then restart:

```
VP_PILOT_NAME=Regaliz Pilot
VP_ACCESS_CODE=choose-a-code
```

What changes:
- The header reads **Regaliz Pilot** ("MR detailing practice · by GrowthAspire"); the browser tab uses the same name.
- Only **My brands** (MR detailing) is shown. Sales practice, Manager Studio and Progress pages redirect to My brands, and their APIs return 404.
- Every visitor enters the access code once per browser (kept 30 days). Leave `VP_ACCESS_CODE` empty for open access.
- On first visit each MR types their name; scores are saved under it.

Remove `VP_PILOT_NAME` to get the full GrowthAspire app back.

### Video view (no camera)

On the preparation screen, **Video view** (default) or **Audio only**.
- Doctor tile: an illustrated portrait for each doctor style; the mouth and a voice waveform move while the doctor speaks; the doctor's words appear as captions.
- MR tile: the MR's own photo (optional, chosen on the prep screen, shrunk to about 20–40 KB and kept in that browser only, never uploaded) or their initials, with a waveform that follows their live microphone.
- The visual aid stays beside the call. Solo run-throughs show the MR tile only, marked Recording.

Check it: `node scripts/e2e-pilot.mjs http://localhost:3004 http://localhost:4010` against a server started with `VP_PILOT_NAME="Regaliz Pilot" VP_ACCESS_CODE=regaliz-trial` (28 checks).

## Storage and hosting

- Laptop: leave `DATABASE_URL` empty; data goes to `./data/db.json`.
- Vercel: set `DATABASE_URL` to the Supabase **Transaction pooler** URI (port 6543). The app creates a private `vp` schema and seeds itself on first use. Step-by-step: **docs/DEPLOY-VERCEL.md**.
- `/api/health` shows which storage is in use: `"store":"postgres" | "file" | "missing"`.
