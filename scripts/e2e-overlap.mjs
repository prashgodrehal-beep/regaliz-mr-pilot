// Overlap + language checks. Server: VP_TEST_REPLY_DELAY_MS=2500 VP_FORCE_OFFLINE=true, Sarvam stand-in.
// Usage: node scripts/e2e-overlap.mjs <appBaseUrl> <mockSarvamUrl>
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://localhost:3009";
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

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, permissions: ["microphone"] });
  await ctx.addInitScript(INIT);
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const ids = [];
  p.on("response", async (r) => { if (r.request().method() === "POST" && /\/api\/detailing\/attempts$/.test(new URL(r.url()).pathname) && r.status() === 201) { try { ids.push((await r.json()).id); } catch {} } });

  await p.goto(`${BASE}/detailing/regabpo-spray`);
  await p.getByRole("heading", { name: "Detailing flow" }).waitFor();

  // Language picker
  const langs = await p.locator("#lang option").allInnerTexts();
  log(langs.length === 6 && langs[0] === "English" && langs.includes("Kannada (preview)"), "Language picker: English plus 5 Indian languages", langs.join(", "));
  await p.locator("#lang").selectOption("kn-IN");
  log(await p.getByText("Kannada practice needs the AI doctor").isVisible(), "Without the AI doctor online, Kannada is blocked with a clear message");
  const api409 = await fetch(`${BASE}/api/detailing/attempts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ brandId: "regabpo-spray", repName: "Test", mode: "doctor", styleId: "analyzer", channel: "voice", language: "kn-IN" }) });
  log(api409.status === 409, "Server also refuses non-English practice without the AI doctor", String(api409.status));
  await p.getByRole("button", { name: /Analyzer/ }).click();
  await p.getByRole("button", { name: "Play test sound" }).click();
  await p.getByText("That was the customer's natural voice.").waitFor({ timeout: 15000 });
  const sample = (await (await fetch(`${MOCK}/__requests`)).json()).at(-1)?.body;
  log(sample?.target_language_code === "kn-IN" && /[ಀ-೿]/.test(sample?.text ?? ""), "Doctor's test sound is voiced in Kannada", `${sample?.target_language_code}: ${sample?.text}`);
  await p.screenshot({ path: `${OUT}/27-language-picker.png`, fullPage: true });
  await p.locator("#lang").selectOption("en-IN");

  // Overlap: the MR carries on talking while the (slow) doctor reply is on its way
  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("button", { name: /Call Dr Meenakshi Iyer/ }).click();
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 20000 });
  const playsBefore = await p.evaluate(() => window.__audio.plays.length);
  await p.evaluate(() => window.__say("Good morning doctor, I am Prashanth from Regaliz with RegaBPO Spray for truncal acne.", true));
  await sleep(1200); // turn sent after the pause; the reply takes 2.5 s
  // The MR starts talking again and is mid-sentence when the reply arrives.
  const still = p.evaluate(() => window.__speak("and doctor one more point about the study, it had thirty three patients with truncal acne over six weeks."));
  await sleep(2800);
  const heldShown = await p.getByText("The doctor waited for you to finish before answering.").isVisible();
  const playsDuring = await p.evaluate(() => window.__audio.plays.length);
  log(heldShown && playsDuring === playsBefore, "Reply that arrives while the MR is talking is held back, not played over them", `plays ${playsBefore}→${playsDuring}`);
  await still;
  await p.waitForFunction((n) => window.__audio.plays.length > n, playsBefore, { timeout: 15000 });
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 20000 });
  const a = (await (await fetch(`${BASE}/api/detailing/attempts/${ids.at(-1)}`)).json()).attempt;
  const shape = a.turns.map((t) => (t.speaker === "rep" ? "MR" : "DR")).join(" ");
  log(shape === "DR MR MR DR", "The held reply is removed; the doctor answers both MR turns together", shape);
  await p.screenshot({ path: `${OUT}/28-held-reply.png`, fullPage: true });

  // MR adds a short bit and stops before the slow reply arrives: the stale reply is held too
  const shapeBefore = a.turns.length;
  const playsB = await p.evaluate(() => window.__audio.plays.length);
  await p.evaluate(() => window.__say("Doctor, the safety data shows it was well tolerated in the study.", true));
  await sleep(1200);
  await p.evaluate(() => window.__say("Also it dries in two minutes.", true));
  await sleep(5500);
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 20000 });
  const a2 = (await (await fetch(`${BASE}/api/detailing/attempts/${ids.at(-1)}`)).json()).attempt;
  const tail = a2.turns.slice(shapeBefore).map((t) => (t.speaker === "rep" ? "MR" : "DR")).join(" ");
  log(tail === "MR MR DR", "An extra remark made before the reply arrives gets one combined answer", tail);
  a.turns = a2.turns;

  // A lone "okay" waits longer before it counts as a turn
  const nTurns = a.turns.length;
  await p.evaluate(() => window.__say("okay", true));
  await sleep(1000); // normal wait is 0.7 s; a lone word gets 0.9 s more
  const early = (await (await fetch(`${BASE}/api/detailing/attempts/${ids.at(-1)}`)).json()).attempt.turns.length;
  await p.evaluate(() => window.__say("okay doctor, let me show you the safety data from the study", true));
  await sleep(4500);
  const later = (await (await fetch(`${BASE}/api/detailing/attempts/${ids.at(-1)}`)).json()).attempt;
  log(early === nTurns && later.turns.filter((t) => t.speaker === "rep").length === a.turns.filter((t) => t.speaker === "rep").length + 1, "A lone 'okay' is joined to what the MR says next, not sent on its own", `${nTurns}→${early}→${later.turns.length}`);

  await p.getByRole("button", { name: "End call" }).click();
  await p.getByRole("button", { name: "Discard and practise again" }).click();
  log(errors.length === 0, "No page errors", errors.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
