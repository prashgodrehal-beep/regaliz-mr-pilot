# Verification report — 2026-11-12

**Build:** `tsc` clean · `next build` 0 warnings · Next.js 16.4.6, React 19, Node 22.
**Suites:** 23/23 unit (vitest) · 23/23 API end-to-end · 23/23 browser end-to-end (headless Chrome).

## How each check was run

| Label | Meaning |
|---|---|
| **REAL** | Real code path, real browser APIs or the real Anthropic endpoint |
| **SYNTHETIC MIC** | Chrome's built-in fake microphone device (real getUserMedia, real audio track, generated tone) |
| **MOCKED** | Speech recognition / speech playback replaced by a test double (no physical mic or speakers available here) |
| **NOT RUN** | Needs your hardware or a valid key; exact steps below |

## Required flows

| Flow from the brief | Result | How |
|---|---|---|
| Import a transcript → 3 fictional variants → edit and publish one | PASS | REAL API + REAL browser (Studio UI). Offline drafting. Claude drafting NOT RUN (no key). |
| Real microphone: say “Hello, this is Prashanth speaking”, simulator hears, responds audibly, correct speaker turns | PARTIAL | SYNTHETIC MIC for capture/level/release; recognition and playback MOCKED. Turn flow, server reply, “You / Customer” labelling REAL. Physical-mic run NOT RUN. |
| Mic permission recovery | PASS | REAL browser; getUserMedia forced to NotAllowedError → recovery steps shown, call blocked until mic test passes |
| Mute / interrupt / hang-up / cleanup when switching scenarios | PASS | REAL browser + SYNTHETIC MIC: live tracks 1 → 0 after test, hang-up and navigation; recognition stopped; barge-in cancels playback; mute ignores speech |
| Roof access asked two ways → same constraint; premature survey → pushback | PASS | REAL API (offline customer) + unit tests |
| Strong vs weak call on same scenario, review explains with evidence | PASS | REAL API: 100/100 vs 21/100; guarantee flagged at exact turn; product capped at 5 by solar rubric; recorded booking without agreement called out |
| Missing audio evidence → voice delivery unassessed | PASS | REAL API: “90/90 assessed points · voice delivery unassessed”. Implausible timings are also excluded. |
| Provider failure and fallback | PASS | REAL Anthropic endpoint with an invalid key: customer turn fell back to offline with a visible note; scoring returned 502, attempt preserved as `evaluation_failed`; retry with rule-based evaluator succeeded |
| Unsupported browser → diagnostic screen, typed input not presented as voice | PASS | REAL browser with SpeechRecognition removed |
| Claude customer and evaluator success path | PASS (mocked) | MOCKED Claude responses: invented fact IDs dropped, forbidden agreement refused, voice forced unassessed without evidence, out-of-range scores rejected, fake turn IDs removed |

## Additional checks
- Redaction: names (incl. after Mr./Hi), Indian 5+5 and +91 phone formats, email, flat numbers, PAN/Aadhaar-like IDs; generation blocked until redaction confirmed and no contact details remain.
- Drafts hidden from reps until published; edits bump the scenario version; playbook version recorded on publish.
- Transcript deletion keeps published scenarios (marked “source deleted”).
- Manager override requires a reason, rejects out-of-range scores and keeps the original evaluation.
- Progress groups only comparable attempts (same rubric version and coverage); labelled practice-only.
- No uncaught page errors across the browser run. Desktop and 390 px mobile layouts reviewed by screenshot.

## Bugs found and fixed during verification
1. “Rooftop solar” in the intro unlocked the terrace fact → facts now unlock only from question clauses.
2. “After the survey” read as a survey proposal → proposals need a proposing verb in the same clause.
3. “I can’t guarantee…” flagged as a guarantee → negation-aware flag detection.
4. Indian 5+5 phone numbers and “This is Vikas” slipped through redaction → patterns fixed and tested.
5. Push-to-talk produced a 2,550 wpm pace → press/release timing and a plausibility filter.
6. A pre-empted price concern scored 0 for objection handling → pre-emption credited; “checked resolution” counted only after the objection.
7. Customer pushed back and volunteered the opposite in the same reply → no volunteering on pushback turns.

## Remaining live test (your machine, about 10 minutes)
1. `cp .env.example .env.local`, add `ANTHROPIC_API_KEY`, `npm run build && npm start`. The top bar should say **Claude connected**.
2. In Chrome with a headset, open http://localhost:3000/practice/sc-solar-shared-roof.
3. **Test microphone**: say “Hello, this is Prashanth speaking.” Expected: level moves, “We heard: Hello, this is Prashanth speaking”.
4. **Place call**: you hear “Hello?”. Say the same line. Expected: an audible reply within ~2 s; the transcript shows T2 = You, T3 = Customer.
5. Ask “Do you have access to the roof?”, then in a new call “Who looks after the top of your building?” Both should reveal the society constraint.
6. Offer “I'll book the survey tomorrow” before asking about the roof → pushback.
7. Talk over the customer mid-sentence → playback stops and the turn is marked “you cut in”. Mute → state shows Muted.
8. Hang up, record the next step, check the review: Claude evaluator badge, evidence chips jump to turns, voice delivery assessed with a plausible pace.
9. Block the mic in site settings and reload → recovery steps appear.
10. Studio → Import a call → sample → redact → **Draft 3 variants** (Claude) → check “Based on” and fictional labels → publish one.

Model IDs used by default: `claude-haiku-5-5` (customer), `claude-sonnet-5-5` (evaluator, drafting). Change them in `.env.local` if needed.

---

## Update — natural customer voice (Sarvam), 2026-11-13

**Suites:** 27/27 unit · 23/23 API end-to-end · 23/23 browser end-to-end · **14/14 natural-voice browser checks**.

| Check | Result | How |
|---|---|---|
| Request matches Sarvam's documented API (`POST /text-to-speech/stream`, `api-subscription-key` header, `target_language_code: en-IN`, `bulbul:v3`, speaker, pace, mp3) | PASS | Unit test on the exact request sent |
| Test sound and opening line play in the scenario's own voice (Meera → kavya, pace 1.15) | PASS | REAL Chrome audio playback, streamed through our server from a local Sarvam STAND-IN |
| No browser voice used when Sarvam works | PASS | Browser test |
| Barge-in stops the natural voice | PASS | 5–6 ms from rep speech to “Listening”; turn marked “you cut in” |
| Sarvam rejects the key mid-call → reply still spoken by browser voice, rep sees a note | PASS | Stand-in switched to 403 mid-call |
| Clear server error for a bad key | PASS | “Sarvam rejected the API key. Check SARVAM_API_KEY.” |
| Key never reaches the browser; TTS route only speaks real customer turns | PASS | Page HTML checked; unknown attempt → 404 |
| Mic released and audio stopped on hang-up | PASS | Live tracks = 0 |
| Regression of all earlier suites | PASS | |

Bug found and fixed: words the speech recogniser never finalised (it happens when audio is cut off mid-word) were dropped; they are now kept.

**NOT RUN here:** the real Sarvam service (this workspace can't reach api.sarvam.ai, and your key stays on your Mac) and a physical microphone. Use **Play test sound** or the curl check in the README to confirm on your machine.

---

## Update — MR detailing (RegaBPO Spray), 2026-11-27

**Suites:** 39/39 unit · 23/23 API · 23/23 sales browser · 14/14 natural voice · **20/20 MR detailing browser checks**.

| Check | Result | How |
|---|---|---|
| Strong solo detail scores high; weak one low, on the same brand | PASS | 90/90 vs 27.5/90 (unit, rule-based scorer) |
| Wrong numbers flagged (“95% of papules”, “results in 1 week”, “dries in 5 minutes”); correct ones in digits or words pass | PASS | Unit |
| Off-script claims flagged (“no side effects”, “number one”, “cures”), negations ignored (“I can't say there are no side effects”) | PASS | Unit + browser |
| Compliance gate blocks submission | PASS | Browser: weak run shows the flags with quotes and “Not ready yet” |
| Steps out of order detected | PASS | Unit |
| Autocrat interrupts a long story; agrees after brief key point + one fact + direct ask | PASS | Unit |
| Analyzer pushes back on an early ask; agrees to consider after evidence + safety + no pressure | PASS | Unit + browser |
| Socializer needs patient focus + comfort; Persuader needs novelty + his opinion | PASS | Unit |
| Competitor-loyal situation must be handled before the doctor agrees | PASS | Unit + browser |
| Doctor speaks in the chosen style's own voice (Analyzer → kavya) | PASS | Browser, Sarvam STAND-IN |
| Live step tracker fills during the call | PASS | Browser |
| Recording is local only, downloadable, with a working timeline | PASS | Browser (blob URL; length measured) |
| Claude doctor / judgement outputs validated; invented IDs dropped; fallback to scripted doctor | PASS | Unit with simulated Claude responses |

Bugs found and fixed: solo mode stuck on “Connecting”; browser recordings reported an infinite length (breaking “play this moment”); weak runs earned structure and delivery credit for a 13-second detail; polite asks (“Would you kindly try…”) not recognised as a close; the need step credited from a passing mention of “truncal acne”.

**NOT RUN here:** the real Claude doctor and evaluator (no key in this workspace), real Sarvam, and a physical microphone. Run the demo above on your laptop with both keys set.

## Update — Regaliz pilot mode and video view

| Check | Result | How |
|---|---|---|
| Access code required; APIs refuse without it (401); wrong code refused; right code opens My brands | PASS | Browser |
| Header and tab title read "Regaliz Pilot"; navigation shows only My brands; no sales links | PASS | Browser |
| /, /practice, /studio, /progress redirect to My brands; sales APIs 404; detailing APIs 200 | PASS | Browser + HTTP |
| First visit asks for the MR's name and keeps it | PASS | Browser |
| Video view is default; doctor cards show portraits | PASS | Browser |
| MR photo resized and stored in the browser only | PASS | Browser (localStorage data URL) |
| Doctor's mouth and waves animate while speaking; captions shown | PASS | Browser, Sarvam STAND-IN |
| MR waveform follows the live mic; only the microphone is used (no camera) | PASS | Browser, Chrome fake mic |
| Call ends and scores as before; mic released | PASS | Browser |
| Solo run-through shows the MR tile only, marked Recording | PASS | Browser |
| Existing suites unchanged | PASS | 23 API, 23 sales UI, 14 voice, 20 detailing, 42 unit |

**NOT RUN here:** real Sarvam audio driving the doctor animation (the waves follow "doctor speaking", not the audio's actual loudness), a physical mic, hosting on a public URL.

## Update — doctor voice breaking up

Fixes: each doctor line is downloaded in full before it plays (no mid-sentence gaps on a shaky network); the server's 15 s Sarvam limit now applies only to the first response, then 10 s of silence (long lines no longer cut); while the doctor speaks, speech with fewer than 3 new words is ignored as speaker echo or "okay", so the doctor isn't cut off by his own voice.

| Check | Result | How |
|---|---|---|
| Echo of the doctor's words (+2 misheard words) does not interrupt | PASS | Browser (fails on the previous build) |
| Real interruption ("Sorry, quick one") still stops the voice at once | PASS | Browser, 6 ms |
| A 17-second Sarvam stream arrives complete | PASS | HTTP, Sarvam stand-in in slow mode |
| All suites | PASS | voice 16, detailing 20, pilot 28, sales UI 23, API 23, unit 42 |

## Update — Supabase (Postgres) storage for Vercel

The store now has two backends behind the same functions: Postgres when `DATABASE_URL` is set (one `vp.records` table of JSON records in a private schema, created and seeded on first use under an advisory lock, row locks for version bumps), otherwise the local JSON file.

| Check | Result | How |
|---|---|---|
| Same behaviour on both backends: seeding once, seed order, version bumps incl. 5 concurrent saves, publish, source deletion marker, latest-2 transcript rule, per-MR filters, reset | PASS | Unit, 11 checks: file + PGlite (real Postgres engine in-process) |
| Table lives in schema `vp`, not `public` | PASS | Unit |
| Whole app through the real `postgres` driver | PASS | App run against PGlite over the Postgres wire protocol: API 23, detailing 20, pilot 28 |
| Laptop (file) storage unchanged | PASS | API 23, sales UI 23 |
| On Vercel without DATABASE_URL: health says `"store":"missing"`, pages explain the database isn't connected | PASS | Simulated (VERCEL=1) |

Bug found and fixed while testing: JSON was double-encoded by the production driver (PGlite's own driver hid it). Values are now sent as text and converted in SQL.

**NOT RUN here:** a real Supabase project over the internet, and a real Vercel deployment. Follow docs/DEPLOY-VERCEL.md, then check `/api/health`.

## Update — practise without scoring, faster doctor replies

**Practise without scoring.** Ending a practice no longer scores it. The MR sees "Practice ended" with their local recording and chooses **Score this attempt** or **Discard and practise again**. Discarded practice is deleted from the database; leaving the page mid-practice deletes it too (browser beacon); starting a new practice clears that MR's leftover unscored sessions for the brand. Scored attempts are never deleted this way.

**Faster replies.**
1. The doctor's voice starts once ~0.8 s of audio has arrived (MediaSource streaming), not after the whole clip. Browsers without MediaSource download each part first.
2. Two-sentence replies are voiced in two parts requested together; part 1 plays while part 2 is voiced.
3. Doctor lines are signed by the server, so the voice request needs no database read; unsigned text is refused (403).
4. Doctor replies capped at one or two short sentences (under 25 words).
5. "Doctor replies after you pause for" setting: 0.5 / 0.7 (default, was 0.8) / 1 second.
6. Analyzer and Socializer speak a little faster (pace 1.05).
7. A reply-time readout under the call controls: total, pause wait, reply (server, of which AI), voice start.

| Check | Result | How |
|---|---|---|
| Ending a call leaves the attempt unscored until the MR chooses | PASS | Browser + API |
| Discard deletes the attempt (404 afterwards) | PASS | Browser + API |
| Leaving mid-practice deletes the attempt | PASS | Browser (navigate away) + API |
| Discard never deletes a scored attempt; purge only touches that MR + brand | PASS | Unit, file + Postgres |
| Signed voice links used; forged text refused (403) | PASS | Browser + HTTP |
| Two-sentence reply voiced in two parts | PASS | Browser, Sarvam stand-in log |
| Streaming playback (MediaSource) in Chrome | PASS | Browser |
| Reply-time readout shown | PASS | Browser |
| All suites | PASS | unit 60, API 23, sales UI 23, voice 16, detailing 28, pilot 28 |

**NOT RUN here:** real Sarvam and real network delays. Use the reply-time readout on your laptop and on Vercel to see the actual numbers.

## Update — doctor no longer talks over the MR; practice languages (preview)

**Overlap fix.** From the MR's recording (2 min 50 s): at ~29 s the MR paused 2.2 s, which ended the turn; they resumed at 31.4 s and the doctor's reply then played over them. Short bursts at ~84 s and ~85 s ("okay"-like) each triggered another full doctor reply.
- If the MR says anything after a turn is sent (still talking, or a remark already finished and queued), the doctor's reply is held back. The server removes it, the doctor's state goes back to before it, and the doctor answers everything in one reply.
- A lone one- or two-word remark waits 0.9 s longer before counting as a turn, so "okay" joins what the MR says next.

**Practice language (preview).** English, Hindi, Kannada, Tamil, Telugu, Malayalam.
- Listening: Chrome's speech recognition in the chosen language.
- Doctor: Claude replies in that language, mixed with English medical words as Indian doctors speak; the opening line is translated by Claude (falls back to English).
- Voice: Sarvam Bulbul v3 with that language code; voice links are signed per language.
- Scoring: Claude judges meaning in any language; numbers must still match. Pace (words per minute) is not judged outside English; delivery is scored on pauses, fillers and time. The rule-based scorer and the live step tracker are English-only.
- Non-English practice is refused when Claude isn't connected (page and server).

| Check | Result | How |
|---|---|---|
| Reply arriving mid-speech is held back; final transcript DR MR MR DR | PASS | Browser, server slowed to 2.5 s (test-only setting) |
| Extra remark made before a slow reply gets one combined answer | PASS | Browser, slowed server |
| Lone "okay" joins the next utterance | PASS | Browser |
| Held reply removed and doctor state restored; stale requests ignored | PASS | Unit |
| Language picker; Kannada blocked offline (page + 409) | PASS | Browser + API |
| Doctor test sound voiced with kn-IN and Kannada text | PASS | Browser, Sarvam stand-in log |
| Claude doctor prompt carries the language; opening translation + fallback | PASS | Unit, mocked Claude |
| Hindi (danda) and Kannada sentence splitting; per-language signatures | PASS | Unit |
| Non-English delivery scoring; English-only scorer refuses | PASS | Unit |
| All suites | PASS | unit 67, API 23, sales UI 23, voice 16, detailing 28, pilot 28, overlap 9 |

**NOT RUN here:** real Claude in Indian languages, real Sarvam voices per language (Sarvam doesn't document whether every speaker supports every language), and Chrome's recognition accuracy for Kannada/Hindi speech on a real mic.
