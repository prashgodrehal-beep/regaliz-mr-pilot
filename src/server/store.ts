/**
 * Data store. Server-only.
 * - DATABASE_URL set (e.g. Supabase): Postgres. One table of JSON records in a private "vp" schema,
 *   which Supabase's public API does not expose.
 * - Otherwise: a local JSON file, for laptops and demos.
 * The repo logic below is written once over a tiny record "session" that both backends implement.
 */
import fs from "node:fs";
import path from "node:path";
import type { Attempt, Playbook, Scenario, Source } from "@/core/types";
import type { DetailingAttempt } from "@/core/detailing/types";
import { SEED_PLAYBOOKS, SEED_SCENARIOS } from "@/core/seeds";
import postgres from "postgres";

type Kind = "playbook" | "scenario" | "source" | "attempt" | "detailing";
type Rec = { id: string; orgId: string };
type Match = Record<string, unknown>;

interface Session {
  get<T extends Rec>(kind: Kind, id: string, forUpdate?: boolean): Promise<T | null>;
  /** Records of a kind, oldest first. `match` keeps records whose data contains these fields (nested allowed). */
  list<T extends Rec>(kind: Kind, orgId?: string, match?: Match): Promise<T[]>;
  put<T extends Rec>(kind: Kind, rec: T): Promise<T>;
  del(kind: Kind, id: string): Promise<void>;
  clear(): Promise<void>;
}
interface Backend {
  read<T>(fn: (s: Session) => Promise<T>): Promise<T>;
  write<T>(fn: (s: Session) => Promise<T>): Promise<T>;
}

/* ------------------------------------------------------------------ */
/* Local JSON file backend                                             */
/* ------------------------------------------------------------------ */

interface FileDB {
  schemaVersion: 1;
  playbooks: Playbook[];
  scenarios: Scenario[];
  sources: Source[];
  attempts: Attempt[];
  detailingAttempts: DetailingAttempt[];
}
const KEY: Record<Kind, keyof Omit<FileDB, "schemaVersion">> = {
  playbook: "playbooks",
  scenario: "scenarios",
  source: "sources",
  attempt: "attempts",
  detailing: "detailingAttempts",
};

function contains(data: unknown, match: unknown): boolean {
  if (match === null || typeof match !== "object") return data === match;
  if (data === null || typeof data !== "object") return false;
  return Object.entries(match as Match).every(([k, v]) => contains((data as Match)[k], v));
}

function fileBackend(): Backend {
  const FILE = path.resolve(/* turbopackIgnore: true */ process.cwd(), process.env.VP_DATA_FILE || "./data/db.json");
  let cache: FileDB | null = null;
  const fresh = (): FileDB => ({ schemaVersion: 1, playbooks: structuredClone(SEED_PLAYBOOKS), scenarios: structuredClone(SEED_SCENARIOS), sources: [], attempts: [], detailingAttempts: [] });
  const persist = (db: FileDB) => {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
    fs.renameSync(tmp, FILE);
  };
  const load = (): FileDB => {
    if (cache) return cache;
    try {
      cache = JSON.parse(fs.readFileSync(FILE, "utf8")) as FileDB;
      cache.detailingAttempts ??= [];
      // Upgrade older data: seed scenarios gain their natural-voice settings without losing attempts.
      for (const s of cache.scenarios) {
        const seed = SEED_SCENARIOS.find((x) => x.id === s.id);
        if (seed && s.provenance.seed && !s.customer.voice?.speaker) s.customer.voice = { ...seed.customer.voice };
      }
    } catch {
      cache = fresh();
      persist(cache);
    }
    return cache;
  };
  const session = (db: FileDB): Session => ({
    async get(kind, id) {
      return ((db[KEY[kind]] as Rec[]).find((r) => r.id === id) as any) ?? null;
    },
    async list(kind, orgId, match) {
      return (db[KEY[kind]] as Rec[]).filter((r) => (!orgId || r.orgId === orgId) && (!match || contains(r, match))) as any;
    },
    async put(kind, rec) {
      const arr = db[KEY[kind]] as Rec[];
      const i = arr.findIndex((r) => r.id === rec.id);
      if (i >= 0) arr[i] = rec;
      else arr.push(rec);
      return rec;
    },
    async del(kind, id) {
      (db as any)[KEY[kind]] = (db[KEY[kind]] as Rec[]).filter((r) => r.id !== id);
    },
    async clear() {
      Object.assign(db, fresh());
    },
  });
  // Serialise writes so concurrent requests can't interleave.
  let chain: Promise<unknown> = Promise.resolve();
  return {
    read: (fn) => fn(session(load())),
    write: (fn) => {
      const next = chain.then(async () => {
        const db = load();
        const r = await fn(session(db));
        persist(db);
        return r;
      });
      chain = next.catch(() => undefined);
      return next;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Postgres backend (Supabase)                                          */
/* ------------------------------------------------------------------ */

/** Minimal SQL runner, so tests can plug in an in-process Postgres. */
export interface SqlRunner {
  query<T = any>(text: string, params?: unknown[]): Promise<T[]>;
  begin<T>(fn: (tx: Pick<SqlRunner, "query">) => Promise<T>): Promise<T>;
}

const SCHEMA_SQL = [
  `CREATE SCHEMA IF NOT EXISTS vp`,
  `CREATE TABLE IF NOT EXISTS vp.records (
     kind text NOT NULL,
     id text NOT NULL,
     org_id text NOT NULL,
     data jsonb NOT NULL,
     seq bigint GENERATED ALWAYS AS IDENTITY,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (kind, id)
   )`,
  `CREATE INDEX IF NOT EXISTS records_kind_org ON vp.records (kind, org_id, seq)`,
  `CREATE INDEX IF NOT EXISTS records_data ON vp.records USING gin (data jsonb_path_ops)`,
];

const UPSERT = `INSERT INTO vp.records (kind, id, org_id, data) VALUES ($1, $2, $3, $4::text::jsonb)
  ON CONFLICT (kind, id) DO UPDATE SET data = excluded.data, org_id = excluded.org_id, updated_at = now()`;

function pgSession(q: Pick<SqlRunner, "query">): Session {
  return {
    async get(kind, id, forUpdate) {
      const rows = await q.query<{ data: any }>(`SELECT data FROM vp.records WHERE kind = $1 AND id = $2${forUpdate ? " FOR UPDATE" : ""}`, [kind, id]);
      return rows[0]?.data ?? null;
    },
    async list(kind, orgId, match) {
      const where = ["kind = $1"];
      const params: unknown[] = [kind];
      if (orgId) { params.push(orgId); where.push(`org_id = $${params.length}`); }
      if (match) { params.push(JSON.stringify(match)); where.push(`data @> $${params.length}::text::jsonb`); }
      const rows = await q.query<{ data: any }>(`SELECT data FROM vp.records WHERE ${where.join(" AND ")} ORDER BY seq`, params);
      return rows.map((r) => r.data);
    },
    async put(kind, rec) {
      await q.query(UPSERT, [kind, rec.id, rec.orgId, JSON.stringify(rec)]);
      return rec;
    },
    async del(kind, id) {
      await q.query(`DELETE FROM vp.records WHERE kind = $1 AND id = $2`, [kind, id]);
    },
    async clear() {
      await q.query(`DELETE FROM vp.records`);
      await seedInto(pgSession(q));
    },
  };
}

async function seedInto(s: Session) {
  for (const p of SEED_PLAYBOOKS) await s.put("playbook", structuredClone(p));
  for (const sc of SEED_SCENARIOS) await s.put("scenario", structuredClone(sc));
}

function pgBackend(runner: () => SqlRunner): Backend {
  let ready: Promise<void> | null = null;
  const init = () =>
    (ready ??= runner()
      .begin(async (tx) => {
        // One instance at a time creates the schema and seeds (several serverless instances may start together).
        await tx.query(`SELECT pg_advisory_xact_lock(724501)`);
        for (const stmt of SCHEMA_SQL) await tx.query(stmt);
        const [{ n }] = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM vp.records WHERE kind = 'playbook'`);
        if (n === 0) await seedInto(pgSession(tx));
      })
      .catch((e) => {
        ready = null; // try again on the next request
        throw e;
      }));
  return {
    read: async (fn) => {
      await init();
      return fn(pgSession(runner()));
    },
    write: async (fn) => {
      await init();
      return runner().begin((tx) => fn(pgSession(tx)));
    },
  };
}

let sqlClient: SqlRunner | null = null;
let testRunner: SqlRunner | null = null;
/** Tests plug in an in-process Postgres here; pass null to go back to the normal backend. */
export function __useSqlForTests(r: SqlRunner | null) {
  testRunner = r;
  backend = null;
}

function connect(): SqlRunner {
  if (testRunner) return testRunner;
  if (sqlClient) return sqlClient;
  const url = process.env.DATABASE_URL!;
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const sql = postgres(url, {
    prepare: false, // required by Supabase's transaction pooler (port 6543)
    max: Number(process.env.VP_DB_POOL || 3),
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: local ? false : "require",
    onnotice: () => {},
  });
  sqlClient = {
    query: (text, params = []) => sql.unsafe(text, params as any[]) as any,
    begin: (fn) => sql.begin((tx) => fn({ query: (text, params = []) => tx.unsafe(text, params as any[]) as any })) as any,
  };
  return sqlClient;
}

let backend: Backend | null = null;
function db(): Backend {
  if (backend) return backend;
  if (!testRunner && !process.env.DATABASE_URL && process.env.VERCEL) {
    // Vercel's file system is read-only and wiped between requests: refuse clearly instead of losing data.
    throw new Error("DATABASE_URL is not set. On Vercel the app needs the Supabase connection string (Transaction pooler, port 6543).");
  }
  backend = testRunner || process.env.DATABASE_URL ? pgBackend(connect) : fileBackend();
  return backend;
}

export function storeKind(): "postgres" | "file" | "missing" {
  if (testRunner || process.env.DATABASE_URL) return "postgres";
  return process.env.VERCEL ? "missing" : "file";
}

/* ------------------------------------------------------------------ */
/* Repo: what the app uses                                             */
/* ------------------------------------------------------------------ */

const now = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const repo = {
  // Playbooks
  listPlaybooks: (orgId: string) => db().read((s) => s.list<Playbook>("playbook", orgId)),
  getPlaybook: (id: string) => db().read((s) => s.get<Playbook>("playbook", id)),
  savePlaybook: (pb: Playbook) =>
    db().write(async (s) => {
      const old = await s.get<Playbook>("playbook", pb.id, true);
      return s.put("playbook", { ...pb, version: old ? old.version + 1 : 1, updatedAt: now() });
    }),

  // Scenarios
  listScenarios: (orgId: string, status?: Scenario["status"]) => db().read((s) => s.list<Scenario>("scenario", orgId, status ? { status } : undefined)),
  getScenario: (id: string) => db().read((s) => s.get<Scenario>("scenario", id)),
  insertScenarios: (list: Scenario[]) =>
    db().write(async (s) => {
      for (const sc of list) await s.put("scenario", sc);
      return list;
    }),
  /** Every edit bumps the scenario version; attempts keep the version they were played on. */
  updateScenario: (sc: Scenario) =>
    db().write(async (s) => {
      const old = await s.get<Scenario>("scenario", sc.id, true);
      if (!old) throw new Error("Scenario not found");
      return s.put("scenario", { ...sc, version: old.version + 1, updatedAt: now() });
    }),
  setScenarioStatus: (id: string, status: Scenario["status"]) =>
    db().write(async (s) => {
      const sc = await s.get<Scenario>("scenario", id, true);
      if (!sc) throw new Error("Scenario not found");
      const pb = await s.get<Playbook>("playbook", sc.playbookId);
      const next: Scenario = { ...sc, status, updatedAt: now(), ...(status === "published" && pb ? { playbookVersion: pb.version } : {}) };
      return s.put("scenario", next);
    }),

  // Sources (kept separate from published practice material)
  listSources: (orgId: string) => db().read((s) => s.list<Source>("source", orgId)),
  getSource: (id: string) => db().read((s) => s.get<Source>("source", id)),
  saveSource: (src: Source) => db().write((s) => s.put("source", src)),
  /** Deletes the transcript. Published scenarios survive and keep only a "source deleted" marker. */
  deleteSource: (id: string) =>
    db().write(async (s) => {
      await s.del("source", id);
      for (const sc of await s.list<Scenario>("scenario", undefined, { provenance: { sourceId: id } })) {
        await s.put("scenario", { ...sc, provenance: { ...sc.provenance, sourceId: `${id} (deleted)` } });
      }
      return true;
    }),

  // Sales attempts
  listAttempts: (orgId: string) => db().read((s) => s.list<Attempt>("attempt", orgId)),
  getAttempt: (id: string) => db().read((s) => s.get<Attempt>("attempt", id)),
  saveAttempt: (a: Attempt) => db().write((s) => s.put("attempt", a)),

  // Detailing attempts (MR practice)
  listDetailing: (orgId: string, match?: Partial<Pick<DetailingAttempt, "repName" | "brandId">>) =>
    db().read((s) => s.list<DetailingAttempt>("detailing", orgId, match && Object.keys(match).length ? match : undefined)),
  getDetailing: (id: string) => db().read((s) => s.get<DetailingAttempt>("detailing", id)),
  saveDetailing: (a: DetailingAttempt) =>
    db().write(async (s) => {
      await s.put("detailing", a);
      // Keep transcripts only for the latest 2 scored attempts per rep and brand; scores are always kept.
      if (a.status === "evaluated") {
        const mine = (await s.list<DetailingAttempt>("detailing", a.orgId, { repName: a.repName, brandId: a.brandId, status: "evaluated", transcriptKept: true }))
          .sort((x, y) => y.startedAt.localeCompare(x.startedAt));
        for (const old of mine.slice(2)) await s.put("detailing", { ...old, turns: [], transcriptKept: false });
      }
      return a;
    }),

  /** Removes an unscored practice session. Scored attempts are never deleted this way. */
  discardDetailing: (id: string) =>
    db().write(async (s) => {
      const a = await s.get<DetailingAttempt>("detailing", id, true);
      if (!a) return "missing" as const;
      if (a.evaluation) return "scored" as const;
      await s.del("detailing", id);
      return "deleted" as const;
    }),
  /** Clears an MR's leftover unscored sessions for a brand (closed tab, abandoned practice). */
  purgeUnscored: (orgId: string, repName: string, brandId: string) =>
    db().write(async (s) => {
      const mine = await s.list<DetailingAttempt>("detailing", orgId, { repName, brandId });
      let n = 0;
      for (const a of mine) if (!a.evaluation) { await s.del("detailing", a.id); n++; }
      return n;
    }),

  reset: () => db().write((s) => s.clear()),
};
