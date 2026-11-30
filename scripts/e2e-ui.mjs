// Browser verification with headless Chrome + Chrome's synthetic microphone.
// Speech recognition is MOCKED here (no physical mic/speakers in CI); everything else is the real app.
// Usage: node scripts/e2e-ui.mjs [baseUrl]
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://localhost:3000";
const OUT = "test-results";
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const log = (ok, name, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };

// Mock SpeechRecognition + speechSynthesis instrumentation, injected before page scripts.
const MOCK = `
(() => {
  window.__recs = []; window.__spoken = []; window.__cancelled = 0;
  class MockRec {
    constructor(){ this.continuous=false; this.interimResults=false; this.lang=''; this.running=false; window.__recs.push(this); }
    start(){ if(this.running) throw new Error('already started'); this.running=true; }
    stop(){ this.running=false; setTimeout(()=>this.onend&&this.onend(),10); }
    abort(){ this.running=false; setTimeout(()=>this.onend&&this.onend(),10); }
  }
  window.SpeechRecognition = MockRec; window.webkitSpeechRecognition = MockRec;
  window.__say = (text, final=true) => {
    const r = window.__recs.filter(x=>x.running).at(-1); if(!r) return false;
    const res = [{ transcript: text, confidence: 0.92 }]; res.isFinal = final;
    r.onresult && r.onresult({ resultIndex: 0, results: [res] }); return true;
  };
  const synth = window.speechSynthesis;
  const origSpeak = synth.speak.bind(synth), origCancel = synth.cancel.bind(synth);
  window.__speaking = null;
  synth.speak = (u) => { window.__spoken.push(u.text); window.__speaking = u;
    // Simulate ~1.5s of audio unless cancelled (headless Chrome has no audio output).
    u.__t = setTimeout(()=>{ if(window.__speaking===u){ window.__speaking=null; u.onend && u.onend(new Event('end')); u.dispatchEvent(new Event('end')); } }, 1500); };
  synth.cancel = () => { window.__cancelled++; const u=window.__speaking; window.__speaking=null; if(u){ clearTimeout(u.__t); u.onend && u.onend(new Event('end')); u.dispatchEvent(new Event('end')); } };
})();`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });

  // ---------- 1. Permission denied → recovery ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(() => { try { if (!localStorage.getItem('vp-rep')) localStorage.setItem('vp-rep', 'Prashanth'); } catch {} });
  await ctx.addInitScript(MOCK);
    await ctx.addInitScript(() => { try { if (!localStorage.getItem('vp-rep')) localStorage.setItem('vp-rep', 'Prashanth'); } catch {} });
  await ctx.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Permission denied", "NotAllowedError"); };
    });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/practice/sc-solar-busy`);
    await p.getByRole("button", { name: "Test microphone" }).click();
    await p.getByText("Microphone access is blocked").waitFor({ timeout: 5000 });
    log(true, "Mic permission denied → recovery steps shown");
    log(await p.getByRole("button", { name: "Place call" }).isDisabled(), "Call can't start until the mic test passes");
    await p.screenshot({ path: `${OUT}/01-permission-denied.png`, fullPage: true });
    await ctx.close();
  }

  // ---------- 2. Unsupported browser → diagnostic screen, typed rehearsal clearly labelled ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(() => { try { if (!localStorage.getItem('vp-rep')) localStorage.setItem('vp-rep', 'Prashanth'); } catch {} });
  await ctx.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined }); });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/practice/sc-solar-busy`);
    await p.getByText("can't run browser voice").waitFor({ timeout: 5000 });
    const typedBtn = await p.getByRole("button", { name: "Start typed rehearsal" }).count();
    log(typedBtn === 1 && (await p.getByRole("button", { name: "Place call" }).count()) === 0, "No speech support → diagnostic screen; only a labelled typed rehearsal is offered");
    await p.screenshot({ path: `${OUT}/02-unsupported.png`, fullPage: true });
    await ctx.close();
  }

  // ---------- 3. Full voice call with synthetic mic ----------
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["microphone"] });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('vp-rep')) localStorage.setItem('vp-rep', 'Prashanth'); } catch {} });
  await ctx.addInitScript(MOCK);
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(`${BASE}/practice`);
  await p.getByRole("heading", { name: "Practice calls" }).waitFor();
  await p.screenshot({ path: `${OUT}/03-queue.png`, fullPage: true });
  log((await p.locator(".scenario-card").count()) >= 5, "Scenario queue lists the 5 seed scenarios");

  await p.goto(`${BASE}/practice/sc-solar-shared-roof`);
  await p.getByRole("button", { name: "Test microphone" }).click();
  await sleep(800);
  const tracksDuringTest = await p.evaluate(() => window.__vpLiveTracks());
  const level = await p.locator('[role="meter"]').getAttribute("aria-valuenow");
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByText("We heard:").waitFor();
  const heard = await p.locator("strong", { hasText: "Prashanth" }).innerText();
  await p.screenshot({ path: `${OUT}/04-mic-test.png`, fullPage: true });
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  const tracksAfterTest = await p.evaluate(() => window.__vpLiveTracks());
  log(tracksDuringTest === 1 && tracksAfterTest === 0, "Mic test opens 1 live track and releases it when the test ends", `during=${tracksDuringTest} after=${tracksAfterTest}, level=${level}`);
  log(heard.includes("Hello, this is Prashanth speaking"), "Mic test shows captured speech for confirmation", heard);

  await p.evaluate(() => {
    window.__states = new Set();
    new MutationObserver(() => { const el = document.querySelector(".callstate"); if (el) window.__states.add(el.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await p.getByRole("button", { name: "Place call" }).click();
  await p.locator(".callstate").waitFor();
  const watch = 0;
  await sleep(400);
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 8000 });
  const spokenOpening = await p.evaluate(() => window.__spoken[0]);
  log(spokenOpening === "Hello?", "Customer answers aloud with the opening line", spokenOpening);

  // Rep speaks
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking from SunPeak Solar. You'd messaged us about rooftop solar. Is now a good time?"));
  await p.waitForFunction(() => window.__spoken.length >= 2, null, { timeout: 8000 });
  const reply1 = await p.evaluate(() => window.__spoken[1]);
  log(/messaged about solar/.test(reply1), "Simulator heard the rep and responded audibly", reply1.slice(0, 80));

  // Barge-in: speak while the customer is speaking
  await p.evaluate(() => window.__say("Before we plan anything, do you have access to the roof?"));
  await p.waitForFunction(() => window.__spoken.length >= 3, null, { timeout: 8000 });
  await sleep(150);
  const cancelledBefore = await p.evaluate(() => window.__cancelled);
  await p.evaluate(() => window.__say("Sorry to cut in, quick question", false)); // interim speech while customer talks
  await sleep(200);
  const cancelledAfter = await p.evaluate(() => window.__cancelled);
  log(cancelledAfter > cancelledBefore, "Barge-in: rep speech stops queued customer playback", `cancel calls ${cancelledBefore}→${cancelledAfter}`);
  await sleep(1600); // utterance flush

  // Mute
  await p.getByRole("button", { name: "Mute" }).click();
  await sleep(200);
  const mutedLabel = await p.locator(".callstate").innerText();
  const trackEnabled = await p.evaluate(() => window.__recs.some((r) => r.running));
  log(mutedLabel === "Muted" && !trackEnabled, "Mute shows Muted and stops recognition", mutedLabel);
  const before = await p.evaluate(() => window.__spoken.length);
  await p.evaluate(() => window.__say("this should not be heard"));
  await sleep(1600);
  log((await p.evaluate(() => window.__spoken.length)) === before, "Speech while muted is ignored");
  await p.getByRole("button", { name: "Unmute" }).click();
  await sleep(300);

  // Transcript accessible
  await p.locator("details.transcript summary").click();
  const turnTexts = await p.locator(".turns li").allInnerTexts();
  await p.screenshot({ path: `${OUT}/05-call.png`, fullPage: true });
  const repTurns = turnTexts.filter((t) => /\bYou\b/.test(t));
  log(repTurns.length >= 2 && turnTexts[0].includes("Customer") && turnTexts[1].includes("You") && turnTexts[1].includes("Hello, this is Prashanth speaking"), "Transcript records correct speaker turns", `${turnTexts.length} turns`);
  const interruptedShown = turnTexts.some((t) => t.includes("you cut in"));
  log(interruptedShown, "Interrupted customer turn is marked in the transcript");

  // Switching scenarios mid-call cleans up
  const tracksInCall = await p.evaluate(() => window.__vpLiveTracks());
  const statesSnapshot = await p.evaluate(() => [...window.__states]);
  await p.getByRole("link", { name: "Sales practice", exact: true }).click();
  await p.getByRole("heading", { name: "Practice calls" }).waitFor();
  await sleep(300);
  const tracksAfterLeave = await p.evaluate(() => window.__vpLiveTracks());
  const recsRunning = await p.evaluate(() => window.__recs.filter((r) => r.running).length);
  log(tracksInCall === 1 && tracksAfterLeave === 0 && recsRunning === 0, "Switching scenarios mid-call releases mic and stops recognition", `in-call=${tracksInCall} after=${tracksAfterLeave}`);
  const states = new Set(statesSnapshot);
  log(["Connecting", "Customer speaking", "Listening", "Muted"].every((s) => states.has(s)), "Call states observed", Array.from(states).join(", "));

  // Fresh call → hang up → wrap-up → review
  await p.goto(`${BASE}/practice/sc-re-visit-today`);
  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("radio", { name: /Push-to-talk/ }).check();
  await p.getByRole("button", { name: "Place call" }).click();
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 8000 });
  const ptt = p.getByRole("button", { name: /Hold to talk/ });
  await ptt.dispatchEvent("pointerdown");
  await sleep(6000);
  await p.evaluate(() => window.__say("Hi Priya, this is Prashanth from Aravali Homes about your Housing.com inquiry. Is now a good time?"));
  await p.getByRole("button", { name: /Talking/ }).dispatchEvent("pointerup");
  await p.waitForFunction(() => window.__spoken.length >= 2, null, { timeout: 8000 });
  log(true, "Push-to-talk turn sent on release");
  for (const line of ["What budget are you comfortable with, all-in?", "Would you consider a good 2 BHK in the same area?", "So just to confirm, your cap is 80 lakh and a 2 BHK works. Rather than waste your trip, let me check verified options in your range and call you by tomorrow evening. Does that work?"]) {
    const n = await p.evaluate(() => window.__spoken.length);
    await ptt.dispatchEvent("pointerdown");
    await sleep(line.split(" ").length * 380); // hold for a realistic speaking time (~160 wpm)
    await p.evaluate((l) => window.__say(l), line);
    await p.getByRole("button", { name: /Talking/ }).dispatchEvent("pointerup");
    await p.waitForFunction((k) => window.__spoken.length > k, n, { timeout: 8000 });
    await sleep(1700);
  }
  await p.getByRole("button", { name: "Hang up" }).click();
  await p.getByRole("heading", { name: /Call ended/ }).waitFor();
  log((await p.evaluate(() => window.__vpLiveTracks())) === 0, "Hang-up releases the microphone");
  await p.locator("#ns-type").selectOption("deferral");
  await p.locator("#ns-detail").fill("Check verified 2 BHK options under 80 lakh and call by tomorrow evening");
  await p.locator("#ns-why").fill("Her cap is 80 lakh, so the 92 lakh visit would waste her trip.");
  await p.screenshot({ path: `${OUT}/06-wrapup.png`, fullPage: true });
  await p.getByRole("button", { name: "See my coaching" }).click();
  await p.waitForURL(/\/review\//, { timeout: 15000 });
  await p.locator(".score").waitFor();
  const coverage = await p.locator(".coverage").innerText();
  await p.screenshot({ path: `${OUT}/07-review.png`, fullPage: true });
  log(/assessed points/.test(coverage) && (await p.locator(".crit").count()) === 6, "Review shows score, coverage and six-row breakdown", coverage);
  const voiceRow = await p.locator(".crit").nth(5).innerText();
  const wpm = Number((voiceRow.match(/≈ (\d+) words/) || [])[1]);
  log(wpm >= 100 && wpm <= 220, "Push-to-talk timing gives a plausible speaking pace", `${wpm} wpm`);
  const objRow = await p.locator(".crit").nth(3).innerText();
  log(!/^Objection handling\s*0\//.test(objRow), "Pre-empted price concern is credited", objRow.split("\n").slice(0, 3).join(" "));
  const evid = p.locator(".crit .evidence button").first();
  const tid = await evid.innerText();
  await evid.click();
  await sleep(300);
  log(await p.locator(`#turn-${tid}.hl`).isVisible(), "Clicking evidence highlights the cited turn", tid);
  log((await p.getByRole("link", { name: "Retry with the same customer" }).count()) === 1 && (await p.getByRole("link", { name: "Try a new variant" }).count()) === 1, "Retry and new-variant actions present");

  // Other screens for visual review
  for (const [path, name] of [["/studio", "08-studio"], ["/studio/import", "09-import"], ["/progress", "10-progress"], ["/", "11-home"]]) {
    await p.goto(BASE + path);
    await sleep(700);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  }
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  const mp = await mobile.newPage();
  await mp.goto(`${BASE}/practice/sc-solar-busy`);
  await sleep(700);
  await mp.screenshot({ path: `${OUT}/12-mobile-brief.png`, fullPage: true });

  log(errors.length === 0, "No uncaught page errors", errors.join(" | "));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
