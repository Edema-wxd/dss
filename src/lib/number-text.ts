// The rules behind NumberInput: what someone may type into a number field, how it reads with
// thousands commas, and where the caret goes once commas move. Pure, so it can be tested.

export type NumberRules = { decimals: boolean; negative: boolean };

/** Keeps only what a number can hold: digits, one leading minus (if allowed), one point (if allowed). */
export function cleanNumber(text: string, rules: NumberRules): string {
  let out = "";
  let point = false;
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (ch === "-" && rules.negative && out === "") out = "-";
    else if (ch === "." && rules.decimals && !point) {
      point = true;
      out += ".";
    }
  }
  return out;
}

/** 1234567.5 reads as 1,234,567.5. Anything half typed ("-", "12.") stays as it is. */
export function groupNumber(raw: string): string {
  const neg = raw.startsWith("-") ? "-" : "";
  const body = neg ? raw.slice(1) : raw;
  const dot = body.indexOf(".");
  const whole = dot < 0 ? body : body.slice(0, dot);
  const rest = dot < 0 ? "" : body.slice(dot);
  return neg + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + rest;
}

/** A value from state (string or number) as the raw text the field holds. */
export function rawNumber(v: unknown, rules: NumberRules): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? cleanNumber(String(v), { decimals: true, negative: true }) : "";
  return cleanNumber(String(v), rules);
}

/** How many characters that count (digits, point, minus) sit before a caret position. */
export const countKept = (text: string) => text.replace(/[^\d.-]/g, "").length;

/** The caret position in the commas version that has `kept` counting characters before it. */
export function caretAfter(shown: string, kept: number): number {
  if (kept <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < shown.length; i++) {
    if (shown[i] !== ",") seen++;
    if (seen === kept) return i + 1;
  }
  return shown.length;
}

/** Whether two raw values are the same number, so a parent's 12 doesn't wipe a half typed "12." */
export const sameNumber = (a: string, b: string) => a === b || (a !== "" && b !== "" && Number(a) === Number(b));
