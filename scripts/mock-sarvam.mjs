// Local stand-in for Sarvam's streaming TTS endpoint, for automated tests only.
// POST /text-to-speech/stream → streams an MP3 tone in chunks. Records every request.
// GET /__requests → recorded requests. POST /__mode {"mode":"ok"|"401"|"422"|"slow"} → simulate failures.
import http from "node:http";
import fs from "node:fs";
const PORT = Number(process.argv[2] || 4010);
const MP3 = fs.readFileSync(new URL("./fixtures-tone.mp3", import.meta.url));
let mode = "ok";
const requests = [];
http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      if (req.url === "/__requests") return res.end(JSON.stringify(requests));
      if (req.url === "/__mode") { mode = JSON.parse(body).mode; return res.end("{}"); }
      if (req.method === "POST" && req.url === "/text-to-speech/stream") {
        const parsed = JSON.parse(body || "{}");
        requests.push({ key: req.headers["api-subscription-key"], body: parsed, at: Date.now() });
        if (mode === "401") { res.writeHead(403, { "content-type": "application/json" }); return res.end('{"error":{"message":"Invalid API key"}}'); }
        if (mode === "422") { res.writeHead(422, { "content-type": "application/json" }); return res.end('{"error":{"code":"unprocessable_entity_error"}}'); }
        res.writeHead(200, { "content-type": "audio/mpeg" });
        // Stream in chunks. "slow" mode drips the same audio over ~17 s, like a long line on a slow network.
        const chunks = Math.ceil(MP3.length / 4096);
        const gap = mode === "slow" ? Math.ceil(17000 / chunks) : 30;
        for (let i = 0; i < MP3.length; i += 4096) {
          if (res.destroyed) return;
          res.write(MP3.subarray(i, i + 4096));
          await new Promise((r) => setTimeout(r, gap));
        }
        return res.end();
      }
      res.writeHead(404); res.end();
    });
  })
  .listen(PORT, () => console.log(`mock sarvam on ${PORT}`));
