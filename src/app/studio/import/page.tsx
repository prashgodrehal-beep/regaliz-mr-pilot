"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { Playbook } from "@/core/types";

const SAMPLE = `[00:00] Rep: Hello, am I speaking with Mr. Rajesh Khanna? This is Vikas from SunPeak Solar.
[00:04] Customer: Yes, speaking.
[00:06] Rep: You'd filled our form for rooftop solar yesterday. Is this a good time for two minutes?
[00:10] Customer: Okay, go ahead, but quickly.
[00:13] Rep: What made you look at solar?
[00:16] Customer: The bill is crazy, around 5,000 every month. I want to bring it down.
[00:21] Rep: Understood. Is it your own house or an apartment?
[00:24] Customer: Apartment, top floor. But the terrace is common, the society decides what goes there.
[00:30] Rep: Got it. Have you spoken to the society secretary yet?
[00:33] Customer: Not yet. Also, another company told me ₹1.9 lakh. Why would I pay more?
[00:38] Rep: We guarantee you will save 90% on your bill, so it pays back fast.
[00:42] Customer: Hmm, guarantee? Okay... but I need the society's permission first.
[00:46] Rep: Then let me call you after you speak to the secretary. When is their meeting?
[00:50] Customer: Saturday. Call me Monday, my number is 98450 12345.
[00:54] Rep: Perfect, I'll call you Monday at 11.`;

export default function ImportCall() {
  const router = useRouter();
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [title, setTitle] = useState("");
  const [playbookId, setPlaybookId] = useState("");
  const [raw, setRaw] = useState("");
  const [approved, setApproved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<Playbook[]>("/api/playbooks").then((p) => { setPlaybooks(p); setPlaybookId(p[0]?.id ?? ""); }); }, []);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.type.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|webm)$/i.test(f.name)) {
      setErr("Audio transcription arrives with the Sarvam/Deepgram voice integration. For now, upload or paste a transcript (.txt, .vtt or .srt). Most call recorders can export one.");
      return;
    }
    setErr(null);
    setRaw(await f.text());
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ""));
  };

  return (
    <div style={{ maxWidth: 820 }}>
      <h1>Import a call</h1>
      <p className="muted">Use an approved recording transcript. You&apos;ll fix speaker labels and redact personal details before any scenario is generated.</p>
      <form
        className="panel stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            const r = await api<{ source: { id: string } }>("/api/sources", { body: { title, playbookId, raw, approvedForTraining: approved } });
            router.push(`/studio/source/${r.source.id}`);
          } catch (er: any) {
            setErr(er.message);
            setBusy(false);
          }
        }}
      >
        <div className="grid-2">
          <div className="field">
            <label htmlFor="t">Call name</label>
            <input id="t" required minLength={2} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Apartment owner, society approval" />
          </div>
          <div className="field">
            <label htmlFor="pb">Playbook</label>
            <select id="pb" value={playbookId} onChange={(e) => setPlaybookId(e.target.value)}>
              {playbooks.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="f">Upload transcript <span className="hint">— .txt, .vtt or .srt</span></label>
          <input id="f" type="file" accept=".txt,.vtt,.srt,text/plain,audio/*" onChange={(e) => onFile(e.target.files?.[0])} />
        </div>
        <div className="field">
          <label htmlFor="raw">Or paste it <span className="hint">— one turn per line, like “Rep: …” and “Customer: …”. Timestamps optional.</span></label>
          <textarea id="raw" style={{ minHeight: 260 }} value={raw} onChange={(e) => setRaw(e.target.value)} />
          <button type="button" className="btn ghost small" onClick={() => { setRaw(SAMPLE); if (!title) setTitle("Apartment owner — society approval"); }}>Paste a sample solar call</button>
        </div>
        <label className="check"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} /> This call is approved for training use, and the customer&apos;s consent covers this use.</label>
        {err && <div className="notice error">{err}</div>}
        <div><button className="btn" disabled={busy || !approved || raw.trim().length < 20}>{busy ? "Importing…" : "Import and review"}</button></div>
      </form>
    </div>
  );
}
