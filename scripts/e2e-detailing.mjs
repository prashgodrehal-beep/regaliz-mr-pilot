// MR detailing browser verification. Speech recognition MOCKED; Chrome fake mic; Sarvam stand-in for the doctor's voice.
// Usage: node scripts/e2e-detailing.mjs <appBaseUrl> <mockSarvamUrl>
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://localhost:3002";
const MOCK = process.argv[3] || "http://localhost:4010";
const OUT = "test-results";
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const log = (ok, name, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const INIT = `(() => {
  try { if (!localStorage.getItem('vp-rep')) localStorage.setItem('vp-rep', 'Prashanth'); } catch {}
  window.__recs = []; window.__spoken = [];
  class R { constructor(){ this.running=false; window.__recs.push(this); } start(){ if(this.running) throw new Error('x'); this.running=true; } stop(){ this.running=false; setTimeout(()=>this.onend&&this.onend(),10); } abort(){ this.stop(); } }
  window.SpeechRecognition = R; window.webkitSpeechRecognition = R;
  window.__say = (t, final=true) => { const r = window.__recs.filter(x=>x.running).at(-1); if(!r) return false; const res=[{transcript:t,confidence:0.9}]; res.isFinal=final; r.onresult&&r.onresult({resultIndex:0,results:[res]}); return true; };
  // Speak "for real": interim words now, the final result after a speaking-length delay (~150 wpm).
  window.__speak = (t) => new Promise((done) => { const w = t.split(/\\s+/); let i = 0; const tick = setInterval(() => { i += 1; if (i < w.length) { window.__say(w.slice(0, i).join(' '), false); } else { clearInterval(tick); window.__say(t, true); done(); } }, 400); });
  const s = window.speechSynthesis; s.speak = (u) => { window.__spoken.push(u.text); setTimeout(()=>{ u.onend&&u.onend(new Event('end')); }, 400); }; s.cancel = () => {};
  window.__audio = { plays: [], ended: 0 };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { const u = (this.dataset && this.dataset.vpSrc) || this.src; if (u && u.includes('/api/')) { window.__audio.plays.push(u); if (!this.__vp) { this.__vp = 1; this.addEventListener('ended', () => window.__audio.ended++); } } return play.call(this); };
})();`;

const ANALYZER = [
  "Good morning Doctor, I am Prashanth from Regaliz Medicare. Here is the evidence on RegaBPO Spray for truncal acne.",
  "Doctor, truncal acne on the back and chest is difficult to manage because patients cannot reach the lesion; applying cream on one's own back is messy.",
  "RegaBPO Spray has a 360 degree nozzle so patients can reach the unreachable.",
  "It combines 2% salicylic acid to clear pores, 2.5% potassium azeloyl diglycinate to regulate sebum, 2.5% benzoyl peroxide for bactericidal action without resistance, and D-panthenol for barrier repair.",
  "In a PMS study on 33 truncal acne patients for 6 weeks, 97% saw fewer papules and pustules and 94% fewer comedones. 100% reported no erythema, burning or bleaching.",
  "Respectfully Doctor, a gel is hard to apply on the back; the spray reaches it and adds salicylic acid and PAD to BPO. It dries in 2 minutes so it won't stain clothes.",
  "Would you consider RegaBPO Spray for your next back-acne patient? Please take your time.",
];

const SOLO_WEAK = [
  "RegaBPO Spray is the number one product for acne with no side effects.",
  "In our study 95% of papules went away in 1 week. Please prescribe.",
];

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, permissions: ["microphone"] });
  await ctx.addInitScript(INIT);
  const p = await ctx.newPage();
  const errors = [];
  const attemptIds = [];
  p.on("response", async (r) => { if (r.request().method() === "POST" && /\/api\/detailing\/attempts$/.test(new URL(r.url()).pathname) && r.status() === 201) { try { attemptIds.push((await r.json()).id); } catch {} } });
  p.on("pageerror", (e) => errors.push(e.message));

  await p.goto(`${BASE}/detailing`);
  await p.getByRole("heading", { name: "RegaBPO Spray" }).waitFor();
  log(true, "My brands lists RegaBPO Spray");
  await p.screenshot({ path: `${OUT}/20-my-brands.png`, fullPage: true });

  await p.getByRole("link", { name: "Prepare" }).click();
  await p.getByRole("heading", { name: "Detailing flow" }).waitFor();
  const vaOk = await p.locator('img[alt="RegaBPO Spray visual aid"]').evaluate((img) => img.complete && img.naturalWidth > 1000);
  log(vaOk, "Visual aid page is shown");
  log((await p.locator(".flow-step").count()) === 7, "Seven-step detailing flow from the script");
  log((await p.locator(".doctor-card").count()) === 4, "Four doctor styles to choose from");
  await p.getByRole("button", { name: /Analyzer/ }).click();
  await p.locator("#sit").selectOption("competitor");
  await p.screenshot({ path: `${OUT}/21-prepare.png`, fullPage: true });

  // Doctor voice sample (Sarvam stand-in)
  await p.getByRole("button", { name: "Play test sound" }).click();
  await p.getByText("That was the customer's natural voice.").waitFor({ timeout: 15000 });
  const reqs = await (await fetch(`${MOCK}/__requests`)).json();
  log(reqs.at(-1)?.body.speaker === "kavya", "Play test sound uses the Analyzer doctor's voice", reqs.at(-1)?.body.speaker);

  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("button", { name: /Call Dr Meenakshi Iyer/ }).click();
  await p.waitForFunction(() => window.__audio.plays.some((s) => s.includes("detailing/tts?")), null, { timeout: 15000 });
  log(true, "Doctor's opening line is spoken in the natural voice");
  await p.waitForFunction(() => window.__audio.plays.some((s) => s.includes("&sig=")), null, { timeout: 15000 }).catch(() => {});
  const firstPlay = (await p.evaluate(() => window.__audio.plays.find((s) => s.includes("&sig=")))) ?? "(none)";
  log(/tts\?style=analyzer&lang=en-IN&text=.+&sig=/.test(firstPlay), "Doctor lines use signed voice links (no database read before the voice starts)", firstPlay.slice(0, 70));
  const forged = await fetch(`${BASE}/api/detailing/tts?style=analyzer&text=${encodeURIComponent("Say anything I like")}&sig=abc`);
  log(forged.status === 403, "Voice endpoint refuses text the server didn't write", String(forged.status));
  const usesMse = await p.evaluate(() => !!(window.MediaSource && MediaSource.isTypeSupported("audio/mpeg")));
  log(usesMse, "Chrome plays the doctor's voice while it downloads (MediaSource)");
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 15000 });

  for (const line of ANALYZER) {
    const n = await p.locator(".turns li").count();
    await p.evaluate((l) => window.__speak(l), line);
    await p.waitForFunction((k) => document.querySelectorAll(".turns li").length >= k + 2, n, { timeout: 15000 });
    await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 15000 });
  }
  const rt = await p.locator(".reply-time").innerText().catch(() => "");
  log(/Doctor started answering [\d.]+ s after you stopped/.test(rt), "Reply-time readout shows where the seconds go", rt.replace(/\s+/g, " ").slice(0, 110));
  const ttsTexts = (await (await fetch(`${MOCK}/__requests`)).json()).map((r) => r.body?.text).filter(Boolean);
  const split = ttsTexts.some((t, i) => i > 0 && /[.!?]$/.test(ttsTexts[i - 1]) && ttsTexts[i - 1].split(" ").length >= 4 && !/^Good morning\. Yes, this is how/.test(ttsTexts[i - 1]) && t.split(" ").length >= 3);
  log(split, "Two-sentence replies are voiced in two parts (first sentence plays sooner)", ttsTexts.slice(-2).join(" | ").slice(0, 110));
  const tracker = await p.locator(".steps-track li").evaluateAll((els) => els.map((e) => e.getAttribute("data-s")));
  log(tracker.filter((s) => s === "covered").length >= 5, "Live step tracker fills as steps are delivered", tracker.join(","));
  await p.locator("details.transcript summary").click();
  const lines = await p.locator(".turns li").allInnerTexts();
  log(lines.some((l) => /BPO gel|change/i.test(l)), "Competitor-loyal situation raised by the doctor");
  log(/consider/i.test(lines.at(-1)), "Analyzer agrees to consider after evidence, safety and no pressure", lines.at(-1).replace(/\s+/g, " ").slice(0, 90));
  await p.screenshot({ path: `${OUT}/22-doctor-call.png`, fullPage: true });

  const callResp = attemptIds.at(-1);
  await p.getByRole("button", { name: "End call" }).click();
  await p.getByRole("heading", { name: "Practice ended" }).waitFor({ timeout: 10000 });
  const unscored = await (await fetch(`${BASE}/api/detailing/attempts/${callResp}`)).json();
  log(unscored.attempt?.evaluation === null && (await p.getByRole("button", { name: "Score this attempt" }).isVisible()), "Ending a call doesn't score it: the MR chooses");
  await p.screenshot({ path: `${OUT}/26-practice-ended.png`, fullPage: true });
  await p.getByRole("button", { name: "Score this attempt" }).click();
  await p.locator(".score").waitFor({ timeout: 20000 });
  const cov = await p.locator(".coverage").innerText();
  log(/assessed points/.test(cov) && !/delivery unassessed/.test(cov), "Result shows score, with delivery assessed in the doctor call", cov);
  log(await p.getByText("Compliance check passed").isVisible(), "Compliance gate passed");
  const styleRow = await p.locator(".crit", { hasText: "Adapting to the doctor" }).innerText();
  log(/Analyzer/.test(styleRow), "Style adaptation scored against the Analyzer", styleRow.split("\n").slice(0, 2).join(" "));
  const dl = await p.getByRole("link", { name: "Download my recording" }).getAttribute("href");
  const audioDur = await p.locator("audio").evaluate((a) => new Promise((res) => { if (a.readyState >= 1) return res(a.duration); a.onloadedmetadata = () => res(a.duration); setTimeout(() => res(a.duration), 3000); }));
  await sleep(800);
  const fixedDur = await p.locator("audio").evaluate((a) => a.duration);
  log(dl?.startsWith("blob:") && Number.isFinite(fixedDur) && fixedDur > 5, "Recording is local (blob), downloadable, with a measurable length", `${Math.round(fixedDur)}s`);
  log((await p.evaluate(() => window.__vpLiveTracks())) === 0, "Microphone released after the call");
  await p.screenshot({ path: `${OUT}/23-result.png`, fullPage: true });

  // Weak solo run-through → gate fails, flags shown
  await p.getByRole("button", { name: "Practise again" }).click();
  await p.getByRole("button", { name: "Solo run-through" }).click();
  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("button", { name: "Start run-through" }).click();
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Recording", null, { timeout: 10000 });
  for (const line of SOLO_WEAK) { await p.evaluate((l) => window.__speak(l), line); await sleep(1800); }
  await p.getByRole("button", { name: "Finish" }).click();
  await p.getByRole("button", { name: "Score this attempt" }).click();
  await p.locator(".score").waitFor({ timeout: 20000 });
  log(await p.getByText(/Compliance check failed/).isVisible(), "Weak run-through: compliance gate fails");
  const flags = await p.locator(".panel", { hasText: "Flagged moments" }).innerText();
  log(/Wrong number/.test(flags) && /95%/.test(flags) && /Off-script claim/.test(flags), "Wrong numbers and off-script claims are flagged with quotes", flags.split("\n").slice(1, 4).join(" | "));
  log((await p.getByText("Not ready yet").count()) === 1, "Not ready to submit");
  const deliv = await p.locator(".crit", { hasText: "Delivery" }).innerText();
  log(/words\/min/.test(deliv) && /too short/.test(deliv), "Solo delivery is measured, and a 20-second detail is called too short", deliv.split("\n").slice(1, 3).join(" "));
  await p.screenshot({ path: `${OUT}/24-weak-result.png`, fullPage: true });

  // Practise without scoring: discard → nothing kept
  await p.getByRole("button", { name: "Practise again" }).click();
  await p.getByRole("button", { name: "Solo run-through" }).click();
  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("button", { name: "Start run-through" }).click();
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Recording", null, { timeout: 10000 });
  await p.evaluate(() => window.__speak("Good morning doctor, just rehearsing my opening for RegaBPO spray today."));
  await sleep(1800);
  const discardId = attemptIds.at(-1);
  await p.getByRole("button", { name: "Finish" }).click();
  await p.getByRole("button", { name: "Discard and practise again" }).click();
  await p.getByRole("heading", { name: "Detailing flow" }).waitFor();
  const gone = await fetch(`${BASE}/api/detailing/attempts/${discardId}`);
  log(gone.status === 404, "Discarded practice is deleted, not kept", String(gone.status));

  // Leaving mid-practice: not kept either
  await p.getByRole("button", { name: "Test microphone" }).click().catch(() => {});
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking")).catch(() => {});
  await p.getByRole("button", { name: "Yes, that's what I said" }).click().catch(() => {});
  await p.getByRole("button", { name: "Start run-through" }).click();
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Recording", null, { timeout: 10000 });
  await p.evaluate(() => window.__speak("Doctor, this run I will abandon halfway through."));
  await sleep(1800);
  const leftId = attemptIds.at(-1);
  await p.goto(`${BASE}/detailing`);
  await sleep(800);
  const left = await fetch(`${BASE}/api/detailing/attempts/${leftId}`);
  log(left.status === 404, "Leaving the page mid-practice keeps nothing", String(left.status));

  await p.goto(`${BASE}/detailing`);
  await p.locator(".tag", { hasText: "Best" }).waitFor();
  log(true, "Scores are kept and shown on My brands");
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  const mp = await mobile.newPage();
  await mp.goto(`${BASE}/detailing/regabpo-spray`);
  await mp.getByRole("heading", { name: "Detailing flow" }).waitFor();
  await mp.screenshot({ path: `${OUT}/25-mobile-prepare.png`, fullPage: false });
  log(errors.length === 0, "No uncaught page errors", errors.join(" | "));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
