import "server-only";

import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * Staff PIN hashing (CLAUDE.md §3.4): Node's built-in scrypt, per-user random
 * 16-byte salt, one self-describing string `scrypt$N$r$p$saltB64$hashB64`,
 * constant-time comparison. No native modules.
 */

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

// Upper bounds when *reading* a stored hash, so a corrupted or hostile row
// cannot make verification allocate unbounded memory / CPU.
const MAX_N = 1 << 17;
const MAX_R = 16;
const MAX_P = 4;

const PIN_PATTERN = /^[0-9]{4}$/;

function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

function scryptOptions(n: number, r: number, p: number): ScryptOptions {
  // scrypt needs ~128*N*r bytes; Node's default maxmem (32 MiB) is too small
  // for the larger parameters a stored hash may legally carry, so size it.
  return { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 };
}

/** True for exactly four ASCII digits. */
export function isPinFormat(pin: string): boolean {
  return PIN_PATTERN.test(pin);
}

/**
 * Trivial PINs are rejected for real tenants (the demo seed is exempt):
 * all-same digits (`0000`, `7777`) and ascending/descending runs
 * (`1234`, `0123`, `4321`, `9876`).
 */
export function isTrivialPin(pin: string): boolean {
  if (!isPinFormat(pin)) return false;
  const digits = [...pin].map(Number);
  if (digits.every((digit) => digit === digits[0])) return true;
  const steps = digits.slice(1).map((digit, index) => digit - digits[index]);
  return steps.every((step) => step === 1) || steps.every((step) => step === -1);
}

export async function hashPin(pin: string): Promise<string> {
  if (!isPinFormat(pin)) throw new Error("PIN must be exactly 4 digits.");
  const salt = randomBytes(SALT_LENGTH);
  const hash = await scrypt(pin, salt, KEY_LENGTH, scryptOptions(SCRYPT_N, SCRYPT_R, SCRYPT_P));
  return ["scrypt", SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString("base64"), hash.toString("base64")].join("$");
}

interface ParsedHash {
  n: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [n, r, p] = parts.slice(1, 4).map((part) => (/^[0-9]{1,7}$/.test(part) ? Number(part) : NaN));
  if (!Number.isInteger(n) || n < 2 || n > MAX_N || (n & (n - 1)) !== 0) return null;
  if (!Number.isInteger(r) || r < 1 || r > MAX_R) return null;
  if (!Number.isInteger(p) || p < 1 || p > MAX_P) return null;
  const salt = Buffer.from(parts[4], "base64");
  const hash = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || hash.length < 16 || hash.length > 64) return null;
  return { n, r, p, salt, hash };
}

/** Constant-time check of a PIN against a stored hash. Malformed hashes never match. */
export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  if (!isPinFormat(pin)) return false;
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const candidate = await scrypt(pin, parsed.salt, parsed.hash.length, scryptOptions(parsed.n, parsed.r, parsed.p));
  return timingSafeEqual(candidate, parsed.hash);
}

/**
 * Returns the id of the first entry whose hash matches `pin`, or null.
 * All hashes are verified (in parallel) so timing does not reveal the position.
 * Used both for login and for the PIN-uniqueness rule.
 */
export async function findPinMatch<T extends { id: string; pin_hash: string }>(
  pin: string,
  candidates: readonly T[],
): Promise<T | null> {
  const results = await Promise.all(candidates.map((candidate) => verifyPin(pin, candidate.pin_hash)));
  const index = results.indexOf(true);
  return index === -1 ? null : candidates[index];
}
