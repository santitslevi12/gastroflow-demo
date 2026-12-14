/**
 * PIN hashing (CLAUDE.md §3.4): scrypt, self-describing format, per-user salt,
 * constant-time verify, trivial-PIN rule.
 */
import { describe, expect, it } from "vitest";
import { findPinMatch, hashPin, isPinFormat, isTrivialPin, verifyPin } from "@/lib/auth/pin";

describe("hashPin / verifyPin", () => {
  it("produces the self-describing scrypt$N$r$p$salt$hash format", async () => {
    const hash = await hashPin("5823");
    const parts = hash.split("$");
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(["scrypt", "16384", "8", "1"]);
    expect(Buffer.from(parts[4], "base64")).toHaveLength(16);
    expect(Buffer.from(parts[5], "base64")).toHaveLength(32);
    expect(hash).not.toContain("5823");
  });

  it("round-trips the right PIN and rejects a wrong one", async () => {
    const hash = await hashPin("5823");
    expect(await verifyPin("5823", hash)).toBe(true);
    expect(await verifyPin("5824", hash)).toBe(false);
    expect(await verifyPin("3285", hash)).toBe(false);
  });

  it("uses a random salt per hash", async () => {
    const [a, b] = await Promise.all([hashPin("5823"), hashPin("5823")]);
    expect(a).not.toBe(b);
    expect(await verifyPin("5823", a)).toBe(true);
    expect(await verifyPin("5823", b)).toBe(true);
  });

  it("refuses to hash a malformed PIN", async () => {
    for (const pin of ["", "123", "12345", "12a4", " 123", "١٢٣٤"]) {
      await expect(hashPin(pin)).rejects.toThrow();
    }
  });

  it("never matches a malformed PIN or a malformed/hostile stored hash", async () => {
    const hash = await hashPin("5823");
    expect(await verifyPin("582", hash)).toBe(false);
    expect(await verifyPin("58233", hash)).toBe(false);
    const [, , , , salt, digest] = hash.split("$");
    for (const stored of [
      "",
      "scrypt$test",
      `bcrypt$16384$8$1$${salt}$${digest}`,
      `scrypt$16384$8$1$${salt}`,
      `scrypt$12345$8$1$${salt}$${digest}`, // N not a power of two
      `scrypt$1073741824$8$1$${salt}$${digest}`, // N far above the bound (DoS guard)
      `scrypt$16384$64$1$${salt}$${digest}`,
      `scrypt$16384$8$9$${salt}$${digest}`,
      `scrypt$16384$8$1$$${digest}`,
      `scrypt$16384$8$1$${salt}$`,
    ]) {
      expect(await verifyPin("5823", stored)).toBe(false);
    }
  });
});

describe("isPinFormat", () => {
  it.each(["0000", "5823", "9999"])("accepts %s", (pin) => expect(isPinFormat(pin)).toBe(true));
  it.each(["", "123", "12345", "12 4", "abcd", "12.4"])("rejects %j", (pin) => expect(isPinFormat(pin)).toBe(false));
});

describe("isTrivialPin", () => {
  it.each(["0000", "1111", "7777", "1234", "0123", "6789", "4321", "9876", "3210"])("%s is trivial", (pin) => {
    expect(isTrivialPin(pin)).toBe(true);
  });
  it.each(["5823", "1235", "1122", "2580", "1212", "9870"])("%s is not trivial", (pin) => {
    expect(isTrivialPin(pin)).toBe(false);
  });
});

describe("findPinMatch", () => {
  it("returns the matching entry or null", async () => {
    const candidates = [
      { id: "a", pin_hash: await hashPin("5823") },
      { id: "b", pin_hash: await hashPin("7391") },
      { id: "c", pin_hash: "scrypt$broken" },
    ];
    expect((await findPinMatch("7391", candidates))?.id).toBe("b");
    expect(await findPinMatch("1111", candidates)).toBeNull();
    expect(await findPinMatch("7391", [])).toBeNull();
  });
});
