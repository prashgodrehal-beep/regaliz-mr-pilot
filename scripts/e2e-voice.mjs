// Natural-voice (Sarvam) browser verification against a local Sarvam stand-in.
// Speech recognition is MOCKED; audio playback, streaming proxy, barge-in and fallback are real.
// Usage: node scripts/e2e-voice.mjs <appBaseUrl> <mockSarvamUrl>
import { chromium } from "playwright-core";
import fs from "node:fs";

const BASE = process.argv[2] || "http://localhost:3002";
const MOCK_URL = process.argv[3] || "http://localhost:4010";
const OUT = "test-results";
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const log = (ok, name, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mockRequests = async () => (await fetch(`${MOCK_URL}/__requests`)).json();
const setMode = (mode) => fetch(`${MOCK_URL}/__mode`, { method: "POST", body: JSON.stringify({ mode }) });

const INIT = `
(() => {
  window.__recs = []; window.__spoken = [];
  class MockRec { constructor(){ this.running=false; window.__recs.push(this); } start(){ if(this.running) throw new Error('x'); this.running=true; } stop(){ this.running=false; setTimeout(()=>this.onend&&this.onend(),10); } abort(){ this.stop(); } }
  window.SpeechRecognition = MockRec; window.webkitSpeechRecognition = MockRec;
  window.__say = (text, final=true) => { const r = window.__recs.filter(x=>x.running).at(-1); if(!r) return false; const res=[{transcript:text,confidence:0.9}]; res.isFinal=final; r.onresult&&r.onresult({resultIndex:0,results:[res]}); return true; };
  // Browser-voice fallback is instrumented (headless Chrome has no TTS voices).
  const synth = window.speechSynthesis;
  synth.speak = (u) => { window.__spoken.push(u.text); setTimeout(()=>{ u.onend && u.onend(new Event('end')); u.dispatchEvent(new Event('end')); }, 600); };
  synth.cancel = () => {};
  // Record natural-voice playback.
  window.__audio = { plays: [], playing: 0, ended: 0, pauses: 0 };
  const play = HTMLMediaElement.prototype.play, pause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.play = function () {
    window.__audio.plays.push((this.dataset && this.dataset.vpSrc) || this.src);
    if (!this.__vp) { this.__vp = 1; this.addEventListener('playing', () => window.__audio.playing++); this.addEventListener('ended', () => window.__audio.ended++); }
    return play.call(this);
  };
  HTMLMediaElement.prototype.pause = function () { window.__audio.pauses++; return pause.call(this); };
})();`;

(async () => {
  const health = await (await fetch(`${BASE}/api/health`)).json();
  log(health.voice === "sarvam", "Server reports natural voice enabled", JSON.stringify(health));

  // Security: the TTS route only speaks real customer turns.
  const bad1 = await fetch(`${BASE}/api/tts?attempt=nope&turn=T1`);
  log(bad1.status === 404, "TTS route refuses unknown attempts (not an open TTS proxy)");

  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["microphone"] });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('vp-rep')) localStorage.setItem('vp-rep', 'Prashanth'); } catch {} });
  await ctx.addInitScript(INIT);
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  await p.goto(`${BASE}/practice/sc-solar-busy`);
  await p.getByText("natural Indian English (Sarvam)").waitFor({ timeout: 8000 });
  log(true, "Pre-call checklist shows the natural voice");
  const html = await p.content();
  log(!html.includes("sk_live_mock_key"), "Sarvam key never reaches the browser");

  // Test sound in the scenario customer's voice
  await p.getByRole("button", { name: "Play test sound" }).click();
  await p.getByText("That was the customer's natural voice.").waitFor({ timeout: 15000 });
  let reqs = await mockRequests();
  const sample = reqs.at(-1)?.body;
  log(sample?.speaker === "kavya" && sample?.target_language_code === "en-IN" && sample?.model === "bulbul:v3" && sample?.pace === 1.15 && reqs.at(-1).key === "sk_live_mock_key", "Play test sound uses Sarvam with the scenario voice (kavya, en-IN, pace 1.15)", JSON.stringify(sample));

  // Mic test then call
  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Prashanth speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  const before = (await mockRequests()).length;
  const endedBefore = await p.evaluate(() => window.__audio.ended);
  const playsBefore = await p.evaluate(() => window.__audio.plays.length);
  await p.getByRole("button", { name: "Place call" }).click();
  await p.waitForFunction((n) => window.__audio.ended > n, endedBefore, { timeout: 15000 });
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 5000 });
  reqs = await mockRequests();
  log(reqs.length === before + 1 && /about to walk into a meeting/.test(reqs.at(-1).body.text), "Customer's opening line is spoken by Sarvam, then the rep can talk", reqs.at(-1).body.text.slice(0, 60));
  log((await p.evaluate(() => window.__spoken.length)) === 0, "No robotic browser voice used when Sarvam works");

  // Rep turn → natural reply
  const playingBefore = await p.evaluate(() => window.__audio.playing);
  await p.evaluate(() => window.__say("Hi Meera, this is Prashanth from SunPeak Solar — you'd filled our form last night. I can do this in 30 seconds or call you later, which is better?"));
  await p.waitForFunction((n) => window.__audio.plays.length >= n + 2, playsBefore, { timeout: 10000 });
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Customer speaking", null, { timeout: 10000 });
  log(true, "Rep speech → customer reply streamed and playing in the natural voice");

  // Wait until the reply is actually audible (it is downloaded in full first).
  await p.waitForFunction((n) => window.__audio.playing > n, playingBefore, { timeout: 10000 });

  // Echo of the customer's own words (laptop speakers) must NOT cut her off
  const line = (await p.locator(".lastline").innerText()).split(/\s+/).filter(Boolean);
  const echo = `${line.slice(0, 3).join(" ")} tomato river`;
  const pausesEcho = await p.evaluate(() => window.__audio.pauses);
  await p.evaluate((t) => window.__say(t, false), echo);
  await sleep(700);
  const stillTalking = (await p.locator(".callstate").innerText()) === "Customer speaking";
  log(stillTalking && (await p.evaluate(() => window.__audio.pauses)) === pausesEcho, "Speaker echo with fewer than 3 new words does not cut the customer off", echo);

  // Barge-in during natural playback
  await sleep(300);
  const pausesBefore = await p.evaluate(() => window.__audio.pauses);
  const t0 = Date.now();
  await p.evaluate(() => window.__say("Sorry, quick one", false));
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 3000 });
  const cutMs = Date.now() - t0;
  const pausesAfter = await p.evaluate(() => window.__audio.pauses);
  log(pausesAfter > pausesBefore && cutMs < 1500, "Barge-in stops the natural voice immediately", `${cutMs} ms to Listening`);
  await sleep(1200); // utterance flush (0.8 s silence)
  await p.locator("details.transcript summary").click();
  const turns = await p.locator(".turns li").allInnerTexts();
  log(turns.some((t) => t.includes("you cut in")), "Interrupted natural-voice turn is marked in the transcript");

  // Faster turn-taking: final result → request sent within ~0.8 s + network
  await p.waitForFunction((n) => window.__audio.plays.length >= n + 3, playsBefore, { timeout: 10000 });
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 15000 });

  // Fallback when Sarvam rejects the key mid-call
  await setMode("401");
  const spokenBefore = await p.evaluate(() => window.__spoken.length);
  await p.evaluate(() => window.__say("When would be a better time to call you back?"));
  await p.waitForFunction((n) => window.__spoken.length > n, spokenBefore, { timeout: 10000 });
  await p.getByText(/Using the browser voice for that reply/).waitFor({ timeout: 5000 });
  log(true, "Sarvam failure mid-call → reply still spoken with browser voice, rep is told");
  const r401 = await fetch(`${BASE}/api/tts/sample?scenario=sc-solar-busy`);
  const j401 = await r401.json();
  log(r401.status === 502 && /rejected the API key/.test(j401.error), "Server explains the Sarvam error clearly", j401.error);
  await setMode("slow");
  const tSlow = Date.now();
  const rSlow = await fetch(`${BASE}/api/tts/sample?scenario=sc-solar-busy`);
  const bytes = (await rSlow.arrayBuffer()).byteLength;
  const fixture = fs.statSync(new URL("./fixtures-tone.mp3", import.meta.url)).size;
  log(rSlow.ok && bytes === fixture && Date.now() - tSlow > 15000, "A slow 17-second voice stream arrives complete (no 15 s cut-off)", `${bytes}/${fixture} bytes in ${Math.round((Date.now() - tSlow) / 1000)} s`);
  await setMode("ok");
  await p.screenshot({ path: `${OUT}/15-natural-voice-call.png`, fullPage: true });

  // Hang up → cleanup of audio and mic
  await p.getByRole("button", { name: "Hang up" }).click();
  await p.getByRole("heading", { name: /Call ended|customer ended/ }).waitFor();
  const live = await p.evaluate(() => window.__vpLiveTracks());
  log(live === 0, "Hang-up releases the microphone and stops audio");

  log(errors.length === 0, "No uncaught page errors", errors.join(" | "));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
