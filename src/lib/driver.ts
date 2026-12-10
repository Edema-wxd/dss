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
  /** Runs several reads and returns each one's rows, in order. On Neon that's one HTTP call (a
   *  read-only transaction, so every read sees the same moment); locally they run side by side. */
  many: (statements: [text: string, params?: unknown[]][]) => Promise<Row[][]>;
};

/**
 * One or more reads paired with what turns their rows into a value, so loaders from different
 * modules can share one round trip: `readAll(sql, [booksRead(true), generalRead])`.
 */
export type Read<T> = { stmts: [text: string, params?: unknown[]][]; map: (results: Row[][]) => T };

/** A single select and what to make of its rows. */
export const read = <T>(text: string, params: unknown[] | undefined, map: (rows: Row[]) => T): Read<T> => ({
  stmts: [[text, params]],
  map: ([rows]) => map(rows),
});

type Values<T extends readonly Read<unknown>[]> = { -readonly [K in keyof T]: T[K] extends Read<infer R> ? R : never };

/** Several reads made into one value, still sent together. */
export function combine<const T extends readonly Read<unknown>[], R>(reads: T, fn: (values: Values<T>) => R): Read<R> {
  return {
    stmts: reads.flatMap((r) => r.stmts),
    map: (results) => {
      let at = 0;
      const values = reads.map((r) => {
        const v = r.map(results.slice(at, at + r.stmts.length));
        at += r.stmts.length;
        return v;
      });
      return fn(values as Values<T>);
    },
  };
}

/** Runs the reads in one round trip and maps each result. */
export async function readAll<const T extends readonly Read<unknown>[]>(sql: Sql, reads: T): Promise<Values<T>> {
  const all = combine(reads, (v) => v);
  return all.map(await sql.many(all.stmts));
}

/** Runs one read (its statements still go together). */
export const readOne = async <T>(sql: Sql, r: Read<T>): Promise<T> => r.map(await sql.many(r.stmts));

/**
 * Gathers plain selects started at the same moment (the parallel loaders of one page render) and
 * sends them as one `many()`, so ten independent list reads cost one round trip instead of ten.
 * Writes and anything that isn't a select go straight through. If the shared call fails, each read
 * runs again on its own, so every caller gets its own result or its own error. Scope it to one
 * request: never share one across requests.
 */
export function coalescing(sql: Sql): Sql {
  type Waiting = { text: string; params?: unknown[]; resolve: (rows: Row[]) => void; reject: (e: unknown) => void };
  let queue: Waiting[] = [];
  const flush = async () => {
    const list = queue;
    queue = [];
    if (list.length === 1) {
      const [w] = list;
      return sql.query(w.text, w.params).then(w.resolve, w.reject);
    }
    try {
      const results = await sql.many(list.map((w): [string, unknown[] | undefined] => [w.text, w.params]));
      list.forEach((w, i) => w.resolve(results[i]));
    } catch {
      for (const w of list) sql.query(w.text, w.params).then(w.resolve, w.reject);
    }
  };
  return {
    ...sql,
    query: (text, params) => {
      if (!/^\s*select\b/i.test(text)) return sql.query(text, params);
      return new Promise<Row[]>((resolve, reject) => {
        if (!queue.length) setTimeout(flush, 0);
        queue.push({ text, params, resolve, reject });
      });
    },
  };
}

/** Runs statements one after another (the Workers build against a local Postgres). */
const inOrder = (query: Sql["query"]): Sql["batch"] => async (statements) => {
  for (const [text, params] of statements) await query(text, params);
};

/** Runs reads side by side (a local Postgres, where each is its own round trip anyway). */
const side = (query: Sql["query"]): Sql["many"] => (statements) => Promise.all(statements.map(([text, params]) => query(text, params)));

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
    return { query, batch: inOrder(query), many: side(query) };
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
    return { query, batch, many: side(query) };
  }
  return overNeon(neon(url));
}

/** The Neon HTTP driver as an Sql. Exported for the tests, which pass a stand-in. */
export function overNeon(run: Pick<ReturnType<typeof neon>, "query" | "transaction">): Sql {
  return {
    query: (text, params) => run.query(text, params) as Promise<Row[]>,
    batch: async (statements) => {
      if (statements.length) await run.transaction(statements.map(([text, params]) => run.query(text, params ?? [])));
    },
    many: async (statements) => {
      if (statements.length < 2) return Promise.all(statements.map(([text, params]) => run.query(text, params ?? []) as Promise<Row[]>));
      return (await run.transaction(
        statements.map(([text, params]) => run.query(text, params ?? [])),
        { readOnly: true },
      )) as Row[][];
    },
  };
}

/** Closes local connections so a script or test run can exit. */
export async function disconnect() {
  await Promise.all([...pools.values()].map((p) => p.end()));
  pools.clear();
}
