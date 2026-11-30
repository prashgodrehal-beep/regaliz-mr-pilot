import Link from "next/link";

export default function Home() {
  return (
    <div style={{ maxWidth: 760 }}>
      <h1 style={{ fontSize: "2.5rem", marginTop: 24 }}>Practise the call before you make it.</h1>
      <p style={{ fontSize: "1.125rem" }}>
        Reps call a simulated customer built from your team&apos;s real conversations, get scored against your playbook with the
        exact moments cited, then retry against a different customer who tests the same skill.
      </p>
      <div className="row" style={{ marginTop: 24 }}>
        <Link className="btn" href="/detailing">MR detailing practice</Link>
        <Link className="btn secondary" href="/practice">Sales call practice</Link>
        <Link className="btn secondary" href="/studio">Open Manager Studio</Link>
      </div>
      <div className="grid-3" style={{ marginTop: 48 }}>
        <div>
          <h3>For managers</h3>
          <p className="muted">Load your playbook, import an approved call transcript, review three fictional practice variants and publish the ones you want.</p>
        </div>
        <div>
          <h3>For reps</h3>
          <p className="muted">Read a short brief, place the call by voice, and handle the opening, questions, objections and next step.</p>
        </div>
        <div>
          <h3>Coaching you can check</h3>
          <p className="muted">Every score points to the turns it came from. Anything the evidence can&apos;t support is shown as unassessed, not zero.</p>
        </div>
      </div>
    </div>
  );
}
