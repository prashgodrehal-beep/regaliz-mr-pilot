import { pilotConfig } from "@/server/pilot";

export const dynamic = "force-dynamic";

export default async function Access({ searchParams }: { searchParams: Promise<{ wrong?: string; next?: string }> }) {
  const sp = await searchParams;
  const pilot = pilotConfig();
  return (
    <div className="panel stack" style={{ maxWidth: 440, margin: "48px auto" }}>
      <h1 style={{ fontSize: "1.75rem", margin: 0 }}>{pilot.enabled ? pilot.name : "Voice Practice"}</h1>
      <p className="muted" style={{ margin: 0 }}>Enter the access code you were given to start practising.</p>
      <form method="post" action="/api/access" className="stack">
        <input type="hidden" name="next" value={sp.next ?? "/detailing"} />
        <div className="field">
          <label htmlFor="code">Access code</label>
          <input id="code" name="code" type="password" autoComplete="off" autoFocus required />
        </div>
        {sp.wrong && <div className="notice error" role="alert">That code didn't match. Check it and try again.</div>}
        <button className="btn">Continue</button>
      </form>
    </div>
  );
}
