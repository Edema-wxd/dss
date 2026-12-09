import { neon } from "@neondatabase/serverless";
import pg from "pg";

// One way to run SQL, whichever database DATABASE_URL points at.
// Neon (production and dev branches) is reached over HTTP with the serverless driver.
// A local Postgres (development, CI and the browser tests) is reached with node-postgres,
// because the HTTP driver only speaks to Neon.
//
// No "server-only" import here: the import script and the tests run this file directly in Node.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;
export type Sql = {
  query: (text: string, params?: unknown[]) => Promise<Row[]>;
  /** Runs several statements in order, in one transaction (one after another when trying the
   *  Workers build locally). On Neon that's a single HTTP call, which matters on Cloudflare's free
   *  plan: a request may make at most 50 outgoing calls. */
  batch: (statements: [text: string, params?: unknown[]][]) => Promise<void>;
};

/** Runs statements one after another (the Workers build against a local Postgres). */
const inOrder = (query: Sql["query"]): Sql["batch"] => async (statements) => {
  for (const [text, params] of statements) await query(text, params);
};

const LOCAL_HOST = /@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//;

/** True for a Postgres on this machine (a host name of localhost, or a Unix socket). */
export const isLocalUrl = (url: string) => LOCAL_HOST.test(url) || /[?&]host=\//.test(url);

/** The host and database name, for messages. Never the password. */
export function describeUrl(url: string) {
  try {
    const u = new URL(url);
    return `${u.hostname || u.searchParams.get("host") || "local socket"}${u.pathname}`;
  } catch {
    return "an unreadable DATABASE_URL";
  }
}

const pools = new Map<string, pg.Pool>();

/** Running inside Cloudflare Workers (the admin build), where a socket can't outlive its request. */
export const inWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

export function connect(url: string): Sql {
  if (isLocalUrl(url) && inWorkers) {
    // trying the Workers build locally: one short connection per query, never a shared pool
    const query: Sql["query"] = async (text, params) => {
      const c = new pg.Client({ connectionString: url });
      await c.connect();
      try {
        return (await c.query(text, params)).rows;
      } finally {
        await c.end();
      }
    };
    return { query, batch: inOrder(query) };
  }
  if (isLocalUrl(url)) {
    let pool = pools.get(url);
    if (!pool) {
      pool = new pg.Pool({ connectionString: url, max: 5 });
      pools.set(url, pool);
    }
    const p = pool;
    const query: Sql["query"] = async (text, params) => (await p.query(text, params)).rows;
    const batch: Sql["batch"] = async (statements) => {
      const c = await p.connect();
      try {
        await c.query("begin");
        for (const [text, params] of statements) await c.query(text, params);
        await c.query("commit");
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    };
    return { query, batch };
  }
  const run = neon(url);
  return {
    query: (text, params) => run.query(text, params) as Promise<Row[]>,
    batch: async (statements) => {
      if (statements.length) await run.transaction(statements.map(([text, params]) => run.query(text, params ?? [])));
    },
  };
}

/** Closes local connections so a script or test run can exit. */
export async function disconnect() {
  await Promise.all([...pools.values()].map((p) => p.end()));
  pools.clear();
}
