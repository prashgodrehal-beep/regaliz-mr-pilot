import type { Metadata } from "next";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/newsreader";
import "./globals.css";
import Shell from "@/components/Shell";
import { pilotConfig } from "@/server/pilot";

// Read pilot settings at request time, so changing .env.local only needs a restart.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const p = pilotConfig();
  return p.enabled
    ? { title: `${p.name} · MR Detailing Practice`, description: "Rehearse brand detailing with a simulated doctor and get scored against the approved story." }
    : { title: "GrowthAspire Voice Practice", description: "Turn real sales calls into voice practice with evidence-based coaching." };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const p = pilotConfig();
  return (
    <html lang="en">
      <body>
        <Shell pilotName={p.enabled ? p.name : null}>{children}</Shell>
      </body>
    </html>
  );
}
