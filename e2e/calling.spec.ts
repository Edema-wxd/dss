import { randomBytes, scryptSync } from "node:crypto";
import { type Page, expect, test } from "@playwright/test";
import { E2E_DATABASE_URL } from "../playwright.config";
import { connect, disconnect } from "../src/lib/driver";
import { fakeXlsx } from "../src/lib/hq/xlsx-fixture";

// The Calling Desk, start to finish: a lead adds a list from a spreadsheet, a Cold Caller takes a
// prospect, writes, rings and asks for a session, and the lead confirms it. Everyone is made up.

test.describe.configure({ mode: "serial" });

const PASSWORD = "calling-pass-123";
const LEAD = { name: "Lee Lead", email: "lee.lead@example.test", roles: ["Sales"] };
const CALLER = { name: "Cal Caller", email: "cal.caller@example.test", roles: ["Cold Caller"] };
const OTHER = { name: "Oz Caller", email: "oz.caller@example.test", roles: ["Cold Caller"] };

test.beforeAll(async ({ request }) => {
  await request.get("/calling-desk/login"); // the first page makes the tables
  const salt = randomBytes(16);
  const hash = `scrypt$${salt.toString("hex")}$${scryptSync(PASSWORD, salt, 64).toString("hex")}`;
  const sql = connect(E2E_DATABASE_URL);
  for (const u of [LEAD, CALLER, OTHER])
    await sql.query(`insert into desk_users (name, email, role, roles, password_hash) values ($1, $2, 'team', $3, $4) on conflict (email) do update set roles = excluded.roles, password_hash = excluded.password_hash`, [u.name, u.email, u.roles, hash]);
  await disconnect();
});

async function signIn(page: Page, who: { email: string }) {
  await page.context().clearCookies();
  await page.goto("/calling-desk");
  await expect(page).toHaveURL(/\/calling-desk\/login$/);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Cold calling", level: 1 })).toBeVisible();
}
const tab = (page: Page, name: RegExp | string) => page.getByRole("navigation", { name: "Calling Desk views" }).getByRole("button", { name });
const panel = (page: Page) => page.getByRole("dialog");

const LIST = [
  ["Rank", "Studio", "Area", "Score /25", "Tier", "Deck plan", "Decision maker", "First channel", "Verified contact", "Suggested opener (USD)", "Opening hook", "Stage", "Next action date"],
  [1, "Made Up Interiors", "SoMa", 18, "A: Reach now", "Send deck", "Kemi Ade (founder)", "Email", "hi@madeup.test; 415 555 0100", "USD 750/month", "Your site still says coming soon.", "Ready to send", 46344],
  [2, "Second Studio", "Bayview", 12, "B: Worth a call", "Do not send", "Principal (to find)", "Instagram DM", "@secondstudio; 415 555 0101", "n/a", null, "Ready to send", 46344],
  [3, "Leave Alone Ltd", "SoMa", 4, "E: Remove", "Do not send", "n/a", "n/a", "415 555 0102", "n/a", null, "Do not contact", null],
];
const MESSAGES = [
  ["No.", "Studio", "Subject (emails only)", "Touch 1: first message", "Touch 2: follow-up"],
  [1, "Made Up Interiors", "your coming soon page", "Hi Kemi, first message.", "Hi Kemi, second message."],
];

test("a lead adds prospects from a spreadsheet, and adding it again adds nobody twice", async ({ page }) => {
  await signIn(page, LEAD);
  await tab(page, "Add a list").click();
  const file = { name: "prospects.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(fakeXlsx({ "San Francisco Studios": LIST, "SF First Outreach": MESSAGES })) };
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect(page.getByText("3 new. 1 have messages written.")).toBeVisible();
  await expect(page.getByLabel("Market")).toHaveValue("sanfrancisco");
  await page.getByRole("button", { name: "Add to the desk" }).click();
  await expect(page.getByText("3 prospects added.")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(file);
  await expect(page.getByText("0 new, 3 already here.")).toBeVisible();
  await page.getByRole("button", { name: "Add to the desk" }).click();
  await expect(page.getByText("0 prospects added, 3 already here")).toBeVisible();
  // a file that isn't a spreadsheet says so
  await page.locator('input[type="file"]').setInputFiles({ name: "x.xlsx", mimeType: "text/plain", buffer: Buffer.from("not a spreadsheet, just some text") });
  await expect(page.getByText("That isn't an Excel file")).toBeVisible();
});

test("a Cold Caller has the desk and the basics, and nothing else", async ({ page }) => {
  await signIn(page, CALLER);
  await expect(tab(page, "Add a list")).toHaveCount(0);
  await tab(page, "Prospects").click();
  await page.getByLabel("Whose").selectOption("");
  await page.getByLabel("Stage").selectOption("");
  await expect(page.getByRole("button", { name: /Second Studio/ })).toBeVisible();
  // a prospect marked Do not contact never reaches a caller, not even in the page's data
  expect(await (await page.request.get("/calling-desk")).text()).not.toContain("Leave Alone Ltd");
  for (const path of ["/savvy-hq/crm", "/savvy-hq/clients", "/savvy-hq/finance", "/savvy-hq/team", "/session-desk"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/savvy-hq\/today$/);
  }
});

test("a caller takes the next prospect, marks a touch, rings, and asks for a session", async ({ page }) => {
  await signIn(page, CALLER);
  await page.getByRole("button", { name: "Take the next prospect" }).click();
  const p = panel(page);
  await expect(p.getByRole("heading", { name: "Made Up Interiors" })).toBeVisible();
  await expect(p.getByText("Hi Kemi, first message.").first()).toBeVisible();
  await expect(p.getByText("USD 750/month")).toBeVisible();
  await p.getByRole("button", { name: "I've sent it" }).click();
  await expect(p.getByText("Touch 1 sent by Email")).toBeVisible();
  await expect(p.getByRole("heading", { name: "Touch 2 of 6" })).toBeVisible();

  await p.getByRole("button", { name: "No answer" }).click();
  await p.getByRole("button", { name: "Log the call" }).click();
  await expect(p.getByText("Called: no answer")).toBeVisible();
  await expect(p.getByText(/1 call so far, ring again/)).toBeVisible();

  await p.getByRole("button", { name: "Ask for a Visibility Session" }).click();
  await p.getByLabel("Times that suit them").fill("Any Tuesday, 10am Pacific");
  await p.getByRole("button", { name: "Send to the team" }).click();
  await expect(p.getByText("Visibility Session to confirm")).toBeVisible();
  // callers ask; only a lead confirms
  await expect(p.getByRole("button", { name: "Confirm session" })).toHaveCount(0);
});

test("another caller can't see a prospect someone has taken", async ({ page }) => {
  await signIn(page, OTHER);
  const html = await (await page.request.get("/calling-desk")).text();
  expect(html).toContain("Second Studio");
  expect(html).not.toContain("Made Up Interiors");
});

test("the lead confirms the session, which lands on the Session Desk and in the CRM", async ({ page }) => {
  await signIn(page, LEAD);
  await tab(page, /Session requests/).click();
  await page.getByRole("button", { name: /Made Up Interiors/ }).click();
  const p = panel(page);
  const day = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
  await p.getByLabel("Date", { exact: true }).fill(day);
  await p.getByLabel("Time in Lagos").fill("18:00");
  await p.getByRole("button", { name: "Confirm session" }).click();
  await expect(p.getByText("Session booked", { exact: true })).toBeVisible();

  const sql = connect(E2E_DATABASE_URL);
  const [c] = await sql.query(`select c.name, c.stage, c.source, c.value, a.status, a.session_time, to_char(a.session_date, 'YYYY-MM-DD') as day from hq_contacts c join vs_applications a on a.id = c.application_id where c.company = 'Made Up Interiors'`);
  await disconnect();
  expect(c).toMatchObject({ name: "Kemi Ade", stage: "discovery", source: "Cold outreach", value: null, status: "Booked", session_time: "18:00", day });

  await page.goto("/savvy-hq/crm");
  await page.getByRole("button", { name: /Made Up Interiors/ }).first().click();
  // what happened on the Calling Desk is in the contact's history
  await expect(page.getByRole("dialog").getByText("Touch 1 sent by Email")).toBeVisible();
});

test("someone who asks not to be contacted is closed, and nobody can call them again", async ({ page }) => {
  await signIn(page, CALLER);
  await page.getByRole("button", { name: "Take the next prospect" }).click();
  const p = panel(page);
  await expect(p.getByRole("heading", { name: "Second Studio" })).toBeVisible();
  await p.getByRole("button", { name: "Asked not to be contacted" }).click();
  await p.getByRole("button", { name: "Log the call" }).click();
  await expect(p.getByText("Do not contact", { exact: true })).toBeVisible();
  await expect(p.getByRole("link", { name: /^Call/ })).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Log the call" })).toHaveCount(0);
  await expect(p.getByLabel("Move them to")).toHaveCount(0);
});
