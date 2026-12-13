// データ層: DATABASE_URL があれば Supabase(Postgres)、無ければ組み込み PGlite（.data/pglite）
// どちらも同じ SQL マイグレーション（db/migrations）で構築する。
import "server-only";
import fs from "node:fs";
import path from "node:path";
import { seedIfEmpty } from "./seed";

type Row = Record<string, any>;
interface Driver {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
  exec(text: string): Promise<void>;
  kind: "pglite" | "postgres";
}

const g = globalThis as unknown as { __socialDb?: Promise<Driver> };

async function createDriver(): Promise<Driver> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: postgres } = await import("postgres");
    const client = postgres(url, { max: 5, prepare: false });
    return {
      kind: "postgres",
      async query(text, params = []) { return (await client.unsafe(text, params as any[])) as any; },
      async exec(text) { await client.unsafe(text); },
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(process.cwd(), ".data", "pglite");
  fs.mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir);
  await db.waitReady;
  const driver: Driver = {
    kind: "pglite",
    async query(text, params = []) { return (await db.query(text, params as any[])).rows as any; },
    async exec(text) { await db.exec(text); },
  };
  await migrateLocal(driver);
  return driver;
}

// ローカルのみ自動マイグレーション。Supabase へは supabase CLI / MCP で適用する。
async function migrateLocal(d: Driver) {
  await d.exec("create table if not exists public._migrations (name text primary key, applied_at timestamptz default now())");
  const done = new Set((await d.query<{ name: string }>("select name from public._migrations")).map((r) => r.name));
  const root = path.join(process.cwd(), "db");
  if (!done.has("local-auth-shim")) {
    await d.exec(fs.readFileSync(path.join(root, "local-auth-shim.sql"), "utf8"));
    await d.query("insert into public._migrations(name) values ($1)", ["local-auth-shim"]);
  }
  for (const f of fs.readdirSync(path.join(root, "migrations")).sort()) {
    if (done.has(f)) continue;
    await d.exec(fs.readFileSync(path.join(root, "migrations", f), "utf8"));
    await d.query("insert into public._migrations(name) values ($1)", [f]);
  }
}

async function driver(): Promise<Driver> {
  if (!g.__socialDb) {
    g.__socialDb = (async () => {
      const d = await createDriver();
      await seedIfEmpty(d);
      return d;
    })();
    g.__socialDb.catch(() => { g.__socialDb = undefined; });
  }
  return g.__socialDb;
}

export async function q<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await driver()).query<T>(text, params);
}
export async function one<T = Row>(text: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(text, params))[0] ?? null;
}
export async function dbKind() { return (await driver()).kind; }
export const json = (v: unknown) => JSON.stringify(v ?? null);
