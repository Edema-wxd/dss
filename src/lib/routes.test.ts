import { describe, expect, it } from "vitest";
import { isHqHost, loginFor, movedFrom, onHqHost, safeNext } from "./routes";

describe("HQ and its desks", () => {
  it("moves old /admin addresses to their new home", () => {
    expect(movedFrom("/admin")).toBe("/savvy-hq");
    expect(movedFrom("/admin/tasks")).toBe("/savvy-hq/tasks");
    expect(movedFrom("/admin/act/abc.def")).toBe("/savvy-hq/act/abc.def");
    expect(movedFrom("/admin/login")).toBe("/savvy-hq/login");
    expect(movedFrom("/admin/sessions")).toBe("/session-desk");
  });

  it("sends each area to its own sign-in page", () => {
    expect(loginFor("/session-desk")).toBe("/session-desk/login");
    expect(loginFor("/session-desk/anything")).toBe("/session-desk/login");
    expect(loginFor("/savvy-hq/tasks")).toBe("/savvy-hq/login");
    expect(loginFor("/calling-desk")).toBe("/calling-desk/login");
    expect(loginFor("/session-desks")).toBe("/savvy-hq/login");
  });

  it("only goes back to one of the areas after signing in", () => {
    expect(safeNext("/session-desk")).toBe("/session-desk");
    expect(safeNext("/savvy-hq/tasks")).toBe("/savvy-hq/tasks");
    expect(safeNext("/calling-desk")).toBe("/calling-desk");
    expect(safeNext("/session-desk/login")).toBe("/session-desk");
    expect(safeNext("https://example.test")).toBe("/savvy-hq");
    expect(safeNext("//example.test")).toBe("/savvy-hq");
    expect(safeNext("/savvy-hq//example.test")).toBe("/savvy-hq");
    expect(safeNext(null)).toBe("/savvy-hq");
  });

  it("opens HQ on its own address, leaving full paths and files alone", () => {
    expect(isHqHost("savvy-hq.digitalsavvystudios.com")).toBe(true);
    expect(isHqHost("savvy-hq.localhost:3000")).toBe(true);
    expect(isHqHost("savvyhq.digitalsavvystudios.com")).toBe(false);
    expect(isHqHost("www.digitalsavvystudios.com")).toBe(false);
    expect(isHqHost(null)).toBe(false);
    expect(onHqHost("/")).toBe("/savvy-hq");
    expect(onHqHost("/crm")).toBe("/savvy-hq/crm");
    expect(onHqHost("/login")).toBe("/savvy-hq/login");
    expect(onHqHost("/savvy-hq/finance")).toBe("/savvy-hq/finance");
    expect(onHqHost("/session-desk")).toBe("/session-desk");
    expect(onHqHost("/calling-desk")).toBe("/calling-desk");
    expect(onHqHost("/api/cron/notifications")).toBe("/api/cron/notifications");
    expect(onHqHost("/savvy-hq-sw.js")).toBe("/savvy-hq-sw.js");
    expect(onHqHost("/hq.webmanifest")).toBe("/hq.webmanifest");
  });
});
