import { describe, expect, it } from "vitest";
import { caretAfter, cleanNumber, countKept, groupNumber, rawNumber, sameNumber } from "./number-text";

const whole = { decimals: false, negative: false };
const any = { decimals: true, negative: true };

describe("number fields with commas", () => {
  it("groups thousands, keeping decimals and a minus", () => {
    expect(groupNumber("450100")).toBe("450,100");
    expect(groupNumber("20000000")).toBe("20,000,000");
    expect(groupNumber("999")).toBe("999");
    expect(groupNumber("-1234567.505")).toBe("-1,234,567.505");
    expect(groupNumber("1234.")).toBe("1,234.");
    expect(groupNumber("")).toBe("");
    expect(groupNumber("-")).toBe("-");
  });

  it("keeps only what the field allows", () => {
    expect(cleanNumber("450,100", whole)).toBe("450100");
    expect(cleanNumber("₦ 1,200.50", whole)).toBe("120050");
    expect(cleanNumber("₦ 1,200.50", any)).toBe("1200.50");
    expect(cleanNumber("-12", whole)).toBe("12");
    expect(cleanNumber("-1-2", any)).toBe("-12");
    expect(cleanNumber("1.2.3", any)).toBe("1.23");
    expect(cleanNumber("abc", any)).toBe("");
  });

  it("reads state values, numbers or text", () => {
    expect(rawNumber(450100, whole)).toBe("450100");
    expect(rawNumber(0, whole)).toBe("0");
    expect(rawNumber(-2.5, whole)).toBe("-2.5");
    expect(rawNumber(null, whole)).toBe("");
    expect(rawNumber(Number.NaN, whole)).toBe("");
    expect(rawNumber("1,000", whole)).toBe("1000");
  });

  it("puts the caret back after the same digit when commas move", () => {
    // typing a 5th digit at the end: "1,234" + "5" -> "12,345", caret at the end
    expect(caretAfter("12,345", countKept("1,2345"))).toBe(6);
    // typing "9" after the first digit of "1,234" -> "19,234", caret after the 9
    expect(caretAfter("19,234", countKept("19"))).toBe(2);
    // deleting the comma's neighbour keeps the caret where the digit was
    expect(caretAfter("1,000", countKept("1,0"))).toBe(3);
    expect(caretAfter("1,000", 0)).toBe(0);
  });

  it("knows a parent's number matches a half typed value", () => {
    expect(sameNumber("12.", "12")).toBe(true);
    expect(sameNumber("12.0", "12")).toBe(true);
    expect(sameNumber("", "0")).toBe(false);
    expect(sameNumber("13", "12")).toBe(false);
  });
});
