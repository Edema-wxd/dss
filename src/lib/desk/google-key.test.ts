import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { googleKeyPem } from "./google-key";

// A key made up for the test, in every shape people paste one.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const der = (k: string) => createPrivateKey(k).export({ type: "pkcs8", format: "der" }).toString("base64");
const want = der(pem);

describe("reading the Google private key however it was pasted", () => {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const shapes: Record<string, string> = {
    "the PEM as it is": pem,
    "with literal \\n, as in the JSON file": pem.replace(/\n/g, "\\n"),
    "wrapped in quotes": `"${pem.replace(/\n/g, "\\n")}"`,
    "with Windows line ends": pem.replace(/\n/g, "\r\n"),
    "only the body, without its BEGIN and END lines": body,
    "the body with literal \\n but no BEGIN and END lines": body.match(/.{1,64}/g)!.join("\\n"),
    "the whole service account JSON file": JSON.stringify({ type: "service_account", client_email: "x@example.test", private_key: pem }),
  };
  for (const [name, raw] of Object.entries(shapes))
    it(name, () => {
      const out = googleKeyPem(raw);
      expect(out).not.toBeNull();
      expect(der(out!)).toBe(want);
    });

  it("gives up on something that isn't a key", () => {
    expect(googleKeyPem("not a key at all!")).toBeNull();
    expect(googleKeyPem("")).toBeNull();
  });
});
