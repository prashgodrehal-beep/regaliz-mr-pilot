// Regaliz pilot-mode browser verification: access code, sales hidden, name prompt, photo, video call view.
// Usage: node scripts/e2e-pilot.mjs <appBaseUrl started with VP_PILOT_NAME="Regaliz Pilot" VP_ACCESS_CODE=regaliz-trial> <mockSarvamUrl>
import { chromium } from "playwright-core";
import fs from "node:fs";
import zlib from "node:zlib";

const BASE = process.argv[2] || "http://localhost:3004";
const MOCK = process.argv[3] || "http://localhost:4010";
const CODE = process.env.PILOT_CODE || "regaliz-trial";
const OUT = "test-results";
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const log = (ok, name, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };

// A small solid-colour PNG to stand in for the MR's photo.
function png(w, h, [r, g, b]) {
  const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of buf) x = t[(x ^ v) & 0xff] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const INIT = `(() => {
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

const LINES = [
  "Good morning Doctor, I am Ravi from Regaliz Medicare. Here is the evidence on RegaBPO Spray for truncal acne.",
  "Doctor, truncal acne on the back and chest is difficult to manage because patients cannot reach the lesion.",
  "RegaBPO Spray has a 360 degree nozzle so patients can reach the unreachable.",
];

(async () => {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, permissions: ["microphone"] });
  await ctx.addInitScript(INIT);
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  // Access code
  const api401 = await fetch(`${BASE}/api/detailing/brands`);
  log(api401.status === 401, "APIs refuse visitors without the access code", String(api401.status));
  await p.goto(`${BASE}/`);
  await p.getByLabel("Access code").waitFor();
  log(p.url().includes("/access"), "Opening the site asks for the access code");
  log(await p.getByRole("heading", { name: "Regaliz Pilot" }).isVisible(), "Access page shows the pilot name");
  await p.screenshot({ path: `${OUT}/30-pilot-access.png` });
  await p.getByLabel("Access code").fill("wrong-code");
  await p.getByRole("button", { name: "Continue" }).click();
  await p.getByText("That code didn't match").waitFor();
  log(true, "A wrong code is refused with a clear message");
  await p.getByLabel("Access code").fill(CODE);
  await p.getByRole("button", { name: "Continue" }).click();
  await p.waitForURL(/\/detailing$/);
  log(true, "The right code opens My brands");

  // Branding and hidden sales practice
  const brand = await p.locator(".topbar .brand").innerText();
  log(/Regaliz Pilot/.test(brand) && !/GrowthAspire Voice Practice/.test(brand), "Header shows Regaliz Pilot", brand.replace(/\s+/g, " "));
  const nav = await p.locator(".nav a").allInnerTexts();
  log(nav.length === 1 && nav[0] === "My brands", "Navigation shows only My brands", nav.join(","));
  log(!(await p.content()).includes("Sales practice"), "No sales practice links anywhere on the page");
  log((await p.title()).startsWith("Regaliz Pilot"), "Browser tab title uses the pilot name", await p.title());
  for (const path of ["/practice", "/studio", "/progress", "/"]) {
    await p.goto(`${BASE}${path}`);
    log(new URL(p.url()).pathname === "/detailing", `${path} redirects to My brands`);
  }
  const cookies = await ctx.cookies();
  const hdr = { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
  const sales = await fetch(`${BASE}/api/scenarios`, { headers: hdr });
  const det = await fetch(`${BASE}/api/detailing/brands`, { headers: hdr });
  log(sales.status === 404 && det.status === 200, "Sales APIs are switched off; detailing APIs work", `${sales.status}/${det.status}`);

  // Name prompt
  await p.getByLabel("Welcome. What's your name?").fill("Ravi Kumar");
  await p.getByRole("button", { name: "Start" }).click();
  log((await p.locator("#rep-name").inputValue()) === "Ravi Kumar", "First visit asks for the MR's name and keeps it");
  await p.screenshot({ path: `${OUT}/31-pilot-brands.png`, fullPage: true });

  // Prepare: video view, photo, doctor avatars
  await p.getByRole("link", { name: "Prepare" }).click();
  await p.getByRole("heading", { name: "Detailing flow" }).waitFor();
  log(await p.getByRole("button", { name: "Video view" }).getAttribute("aria-pressed") === "true", "Video view is the default");
  log((await p.locator(".doctor-card .doc-avatar").count()) === 4, "Each doctor card shows the doctor's portrait");
  await p.locator('.photo-pick input[type="file"]').setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png(400, 300, [40, 110, 200]) });
  await p.locator('.photo-pick img[alt="Your photo"]').waitFor();
  const stored = await p.evaluate(() => localStorage.getItem("vp-photo") || "");
  log(stored.startsWith("data:image/jpeg") && stored.length < 60000, "Photo is resized and kept in this browser only", `${Math.round(stored.length / 1024)} KB`);
  await p.getByRole("button", { name: /Persuader/ }).click();
  await p.screenshot({ path: `${OUT}/32-pilot-prepare.png`, fullPage: true });

  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Hello, this is Ravi speaking"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("button", { name: /Call Dr Vikram Kapoor/ }).click();

  // Video call
  await p.locator(".stage").waitFor({ timeout: 10000 });
  log((await p.locator(".stage .tile").count()) === 2, "Video call shows a doctor tile and an MR tile");
  await p.waitForFunction(() => document.querySelector('.doc-avatar[data-speaking="true"]'), null, { timeout: 15000 });
  const waveAnim = await p.locator('.wave.doc[data-speaking="true"] i').first().evaluate((el) => getComputedStyle(el).animationName);
  await p.waitForTimeout(250);
  await p.screenshot({ path: `${OUT}/35-pilot-doctor-speaking.png` });
  log(waveAnim === "docwave", "Doctor's mouth and voice waves move while the doctor speaks", waveAnim);
  await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 15000 });
  log(await p.locator('.tile.rep img.rep-photo').isVisible(), "MR tile shows the MR's photo (no camera)");
  const camTracks = await p.evaluate(() => (window.__vpLiveTracks ? window.__vpLiveTracks() : 0));
  log(camTracks <= 1, "Only the microphone is in use", `${camTracks} live track(s)`);
  await p.waitForFunction(() => [...document.querySelectorAll(".tile.rep .wave i")].some((i) => { const m = /scaleY\(([\d.]+)\)/.exec(i.style.transform); return m && Number(m[1]) > 0.15; }), null, { timeout: 8000 }).then(() => log(true, "MR's waveform follows the live microphone level")).catch(() => log(false, "MR's waveform follows the live microphone level"));
  const caption1 = await p.locator(".stage .caption").innerText();
  log(caption1.length > 5, "Doctor's words are shown as captions under the video", caption1.slice(0, 70));

  for (const line of LINES) {
    const n = await p.locator(".turns li").count();
    await p.evaluate((l) => window.__speak(l), line);
    await p.waitForFunction((k) => document.querySelectorAll(".turns li").length >= k + 2, n, { timeout: 15000 });
    await p.waitForFunction(() => document.querySelector(".callstate")?.textContent === "Listening", null, { timeout: 15000 });
  }
  await p.screenshot({ path: `${OUT}/33-pilot-video-call.png`, fullPage: false });
  await p.getByRole("button", { name: "End call" }).click();
  await p.getByRole("button", { name: "Score this attempt" }).click();
  await p.locator(".score").waitFor({ timeout: 20000 });
  log(true, "Call ends and is scored as usual");
  log((await p.evaluate(() => window.__vpLiveTracks())) === 0, "Microphone released after the call");

  // Solo in video view: one MR tile
  await p.getByRole("button", { name: "Practise again" }).click();
  await p.getByRole("button", { name: "Solo run-through" }).click();
  await p.getByRole("button", { name: "Test microphone" }).click();
  await p.evaluate(() => window.__say("Testing"));
  await p.getByRole("button", { name: "Yes, that's what I said" }).click();
  await p.getByRole("button", { name: "Start run-through" }).click();
  await p.locator(".stage").waitFor();
  await p.waitForFunction(() => document.querySelector(".tile-badge.rec"), null, { timeout: 10000 });
  log((await p.locator(".stage .tile").count()) === 1, "Solo run-through shows just the MR tile, marked Recording");
  await p.screenshot({ path: `${OUT}/34-pilot-solo.png` });
  await p.getByRole("button", { name: "Finish" }).click();
  await p.getByRole("heading", { name: "Practice ended" }).waitFor({ timeout: 20000 });

  log(errors.length === 0, "No page errors", errors.join(" | "));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
