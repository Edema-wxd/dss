import { describe, expect, it, vi } from "vitest";
import { type Row, type Sql, coalescing, combine, overNeon, read, readAll, readOne } from "./driver";

// A stand-in for Neon's HTTP driver: query() alone returns rows; inside transaction() each query
// is a marker that the transaction answers.
function fakeNeon(answer: (text: string, params: unknown[]) => Row[]) {
  const transaction = vi.fn(async (...args: [qs: { text: string; params: unknown[] }[], opts?: { readOnly?: boolean }]) =>
    args[0].map((q) => answer(q.text, q.params)),
  );
  const query = vi.fn((text: string, params: unknown[] = []) => Object.assign(Promise.resolve(answer(text, params)), { text, params }));
  return { sql: overNeon({ query, transaction } as never), query, transaction };
}

const answer = (text: string, params: unknown[]) => [{ text, n: params[0] ?? null }];

describe("reading several things in one round trip", () => {
  it("sends every read of a readAll to Neon as one read-only transaction", async () => {
    const { sql, transaction } = fakeNeon(answer);
    const [a, b, c] = await readAll(sql, [
      read("select a", [1], (rows) => rows[0].n as number),
      read("select b", undefined, (rows) => rows.length),
      combine([read("select c", [3], (r) => r[0].n as number), read("select d", [4], (r) => r[0].n as number)], ([x, y]) => x + y),
    ]);
    expect([a, b, c]).toEqual([1, 1, 7]);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0][0].map((q) => q.text)).toEqual(["select a", "select b", "select c", "select d"]);
    expect(transaction.mock.calls[0][1]).toEqual({ readOnly: true });
  });

  it("runs a single read without a transaction", async () => {
    const { sql, query, transaction } = fakeNeon(answer);
    expect(await readOne(sql, read("select one", [9], (rows) => rows[0].n))).toBe(9);
    expect(transaction).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("maps each part of a combined read from its own results", async () => {
    const sql: Sql = { query: async () => [], batch: async () => {}, many: async (st) => st.map(([text]) => [{ text }]) };
    const both = combine(
      [read("x", [], (r) => r[0].text), combine([read("y", [], (r) => r[0].text), read("z", [], (r) => r[0].text)], ([y, z]) => y + z)],
      ([x, yz]) => `${x}|${yz}`,
    );
    expect(both.stmts.map(([t]) => t)).toEqual(["x", "y", "z"]);
    expect(await readOne(sql, both)).toBe("x|yz");
  });
});

describe("coalescing reads started together", () => {
  const base = () => {
    const calls: string[] = [];
    let failMany = false;
    const sql: Sql = {
      query: vi.fn(async (text: string) => {
        calls.push(`q:${text}`);
        if (text.includes("bad")) throw new Error(`bad: ${text}`);
        return [{ text }];
      }),
      batch: async () => {},
      many: vi.fn(async (st: [string, unknown[]?][]) => {
        calls.push(`m:${st.map(([t]) => t).join(",")}`);
        if (failMany) throw new Error("one of them failed");
        return st.map(([text]) => [{ text }]);
      }),
    };
    return { sql, calls, failNext: () => (failMany = true) };
  };

  it("sends selects started at once as one call, and each caller gets its own rows", async () => {
    const { sql, calls } = base();
    const c = coalescing(sql);
    const [a, b] = await Promise.all([c.query("select 1"), c.query("select 2")]);
    expect([a[0].text, b[0].text]).toEqual(["select 1", "select 2"]);
    expect(calls).toEqual(["m:select 1,select 2"]);
  });

  it("sends writes straight through, and a lone select as a plain query", async () => {
    const { sql, calls } = base();
    const c = coalescing(sql);
    await Promise.all([c.query("update x set y = 1"), c.query("select 3")]);
    expect(calls).toEqual(["q:update x set y = 1", "q:select 3"]);
  });

  it("falls back to one call each when the shared call fails, so only the bad read errors", async () => {
    const { sql, calls, failNext } = base();
    failNext();
    const c = coalescing(sql);
    const [ok, bad] = await Promise.allSettled([c.query("select good"), c.query("select bad")]);
    expect(ok.status).toBe("fulfilled");
    expect(bad.status).toBe("rejected");
    expect(calls).toEqual(["m:select good,select bad", "q:select good", "q:select bad"]);
  });
});
