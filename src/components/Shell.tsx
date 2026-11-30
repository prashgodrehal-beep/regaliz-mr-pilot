"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api, useRepName, useRole } from "@/lib/client";

export default function Shell({ children, pilotName }: { children: React.ReactNode; pilotName: string | null }) {
  const path = usePathname();
  const [mode, setMode] = useState<string | null>(null);
  const [rep, setRep] = useRepName();
  const [role, setRole] = useRole();
  useEffect(() => { api("/api/health").then((h) => setMode(h.mode)).catch(() => setMode("unknown")); }, []);
  const nav = pilotName ? [{ href: "/detailing", label: "My brands" }] : [
    { href: "/detailing", label: "MR Detailing" },
    { href: "/practice", label: "Sales practice" },
    { href: "/studio", label: "Manager Studio" },
    { href: "/progress", label: "Progress" },
  ];
  return (
    <>
      <header className="topbar">
        {pilotName ? (
          <Link href="/detailing" className="brand pilot-brand" aria-label={`${pilotName} home`}>
            <span className="pilot-mark" aria-hidden="true">{pilotName.trim().charAt(0).toUpperCase()}</span>
            <span className="pilot-name">{pilotName}</span>
            <span className="pilot-by">MR detailing practice · by GrowthAspire</span>
          </Link>
        ) : (
          <Link href="/" className="brand">GrowthAspire <span>Voice Practice</span></Link>
        )}
        <nav className="nav" aria-label="Main">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path.startsWith(n.href) ? "page" : undefined}>{n.label}</Link>
          ))}
        </nav>
        <div className="spacer" />
        {mode && !(pilotName && mode === "claude") && (
          <span className={`mode ${mode === "offline" ? "offline" : ""}`} title={mode === "offline" ? "No Claude key configured: scripted customer and rule-based coaching." : "Claude powers the customer and the coaching."}>
            {mode === "claude" ? "Claude connected" : mode === "offline" ? "Offline mode" : "Server unreachable"}
          </span>
        )}
        <div className="whoami">
          <label htmlFor="rep-name" style={{ margin: 0, fontWeight: 400 }}>{pilotName ? "Your name" : "Signed in as"}</label>
          <input id="rep-name" value={rep} onChange={(e) => setRep(e.target.value)} aria-label="Your name" placeholder="Your name" />
          {!pilotName && (
            <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
              <option value="rep">Rep</option>
              <option value="manager">Manager</option>
            </select>
          )}
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}
