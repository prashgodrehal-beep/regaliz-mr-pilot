/**
 * The store behaves the same on both backends: local JSON file and Postgres (PGlite = real Postgres in-process).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { repo, __useSqlForTests, storeKind, type SqlRunner } from "@/server/store";
import type { DetailingAttempt } from "@/core/detailing/types";
import type { Source } from "@/core/types";

function pgliteRunner(db: PGlite): SqlRunner {
  return {
    query: async (text, params = []) => (await db.query(text, params as any[])).rows as any,
    begin: (fn) => db.transaction((tx) => fn({ query: async (text, params = []) => (await tx.query(text, params as any[])).rows as any })),
  };
}

const det = (id: string, rep: string, brand: string, startedAt: string, status: DetailingAttempt["status"] = "evaluated"): DetailingAttempt => ({
  id, orgId: "demo-org", repName: rep, brandId: brand, brandVersion: 1, mode: "solo", styleId: null, situationId: "none",
  channel: "voice", engine: "offline", status, turns: [{ id: "r1", speaker: "rep", text: `hello ${id}`, startMs: 0, endMs: 1000, interrupted: false, confidence: 0.9 }],
  transcriptKept: true, doctor: {} as any, language: "en-IN", doctorUndo: null, evaluation: null, evaluationError: null, engineNotes: [], startedAt, endedAt: null,
});

for (const kind of ["file", "postgres"] as const) {
  describe(`store on ${kind}`, () => {
    let pg: PGlite | null = null;
    let dir = "";
    beforeAll(async () => {
      if (kind === "postgres") {
        pg = new PGlite();
        __useSqlForTests(pgliteRunner(pg));
      } else {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "vp-store-"));
        process.env.VP_DATA_FILE = path.join(dir, "db.json");
        __useSqlForTests(null);
      }
    });
    afterAll(async () => {
      __useSqlForTests(null);
      await pg?.close();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    });

    it("uses the expected backend and seeds the sample content once", async () => {
      expect(storeKind()).toBe(kind);
      expect((await repo.listPlaybooks("demo-org")).length).toBe(2);
      const sc = await repo.listScenarios("demo-org");
      expect(sc.length).toBe(5);
      expect(sc[0].id).toBe("sc-solar-busy"); // seed order kept
      expect((await repo.listPlaybooks("demo-org")).length).toBe(2); // not seeded twice
    });

    it("bumps versions, including under concurrent saves", async () => {
      const pb = (await repo.listPlaybooks("demo-org"))[0];
      const v0 = pb.version;
      await Promise.all(Array.from({ length: 5 }, () => repo.savePlaybook({ ...pb })));
      expect((await repo.getPlaybook(pb.id))!.version).toBe(v0 + 5);
      const sc = (await repo.listScenarios("demo-org"))[0];
      const up = await repo.updateScenario({ ...sc, title: "Edited" });
      expect(up.version).toBe(sc.version + 1);
      const pub = await repo.setScenarioStatus(sc.id, "published");
      expect(pub.status).toBe("published");
      expect(pub.playbookVersion).toBe((await repo.getPlaybook(sc.playbookId))!.version);
      expect((await repo.listScenarios("demo-org", "published")).some((x) => x.id === sc.id)).toBe(true);
    });

    it("deleting a source keeps its scenarios with a 'deleted' marker", async () => {
      const sc = (await repo.listScenarios("demo-org"))[1];
      const src = { id: "src-1", orgId: "demo-org", playbookId: sc.playbookId } as unknown as Source;
      await repo.saveSource(src);
      await repo.insertScenarios([{ ...sc, id: "sc-from-src", provenance: { ...sc.provenance, sourceId: "src-1", seed: false } }]);
      await repo.deleteSource("src-1");
      expect(await repo.getSource("src-1")).toBeNull();
      expect((await repo.getScenario("sc-from-src"))!.provenance.sourceId).toBe("src-1 (deleted)");
    });

    it("keeps transcripts only for the latest 2 scored attempts per MR and brand", async () => {
      await repo.saveDetailing(det("d1", "Ravi", "regabpo-spray", "2026-11-01T10:00:00Z"));
      await repo.saveDetailing(det("d2", "Ravi", "regabpo-spray", "2026-11-02T10:00:00Z"));
      await repo.saveDetailing(det("x1", "Asha", "regabpo-spray", "2026-10-01T10:00:00Z"));
      await repo.saveDetailing(det("d0", "Ravi", "regabpo-spray", "2026-10-30T10:00:00Z", "in_progress"));
      await repo.saveDetailing(det("d3", "Ravi", "regabpo-spray", "2026-11-03T10:00:00Z"));
      const d1 = (await repo.getDetailing("d1"))!;
      expect(d1.transcriptKept).toBe(false);
      expect(d1.turns).toEqual([]);
      expect((await repo.getDetailing("d2"))!.turns.length).toBe(1);
      expect((await repo.getDetailing("d3"))!.turns.length).toBe(1);
      expect((await repo.getDetailing("x1"))!.turns.length).toBe(1); // another MR is untouched
      expect((await repo.getDetailing("d0"))!.turns.length).toBe(1); // unscored attempts are untouched
      const ravi = await repo.listDetailing("demo-org", { repName: "Ravi" });
      expect(ravi.map((a) => a.id).sort()).toEqual(["d0", "d1", "d2", "d3"]);
      expect((await repo.listDetailing("other-org")).length).toBe(0);
    });

    it("discards unscored practice, never a scored attempt", async () => {
      await repo.saveDetailing(det("u1", "Meena", "regabpo-spray", "2026-12-01T10:00:00Z", "ended"));
      await repo.saveDetailing({ ...det("s1", "Meena", "regabpo-spray", "2026-12-01T09:00:00Z"), evaluation: { total: 80 } as any });
      expect(await repo.discardDetailing("u1")).toBe("deleted");
      expect(await repo.getDetailing("u1")).toBeNull();
      expect(await repo.discardDetailing("s1")).toBe("scored");
      expect(await repo.getDetailing("s1")).not.toBeNull();
      expect(await repo.discardDetailing("nope")).toBe("missing");
      await repo.saveDetailing(det("u2", "Meena", "regabpo-spray", "2026-12-01T11:00:00Z", "in_progress"));
      await repo.saveDetailing(det("u3", "Meena", "other-brand", "2026-12-01T11:00:00Z", "ended"));
      expect(await repo.purgeUnscored("demo-org", "Meena", "regabpo-spray")).toBe(1);
      expect(await repo.getDetailing("u2")).toBeNull();
      expect(await repo.getDetailing("u3")).not.toBeNull(); // other brands untouched
      expect(await repo.getDetailing("s1")).not.toBeNull(); // scored kept
    });

    it("reset puts the sample content back", async () => {
      await repo.reset();
      expect(await repo.getDetailing("d3")).toBeNull();
      expect((await repo.listScenarios("demo-org")).length).toBe(5);
    });

    if (kind === "postgres") {
      it("keeps data in a private 'vp' schema, not the public one Supabase exposes", async () => {
        const rows = (await pg!.query<{ table_schema: string }>(`SELECT table_schema FROM information_schema.tables WHERE table_name = 'records'`)).rows;
        expect(rows.map((r) => r.table_schema)).toEqual(["vp"]);
      });
    }
  });
}
