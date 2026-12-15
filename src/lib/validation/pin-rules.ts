/**
 * PIN rules shared by the server (src/lib/auth/pin.ts) and forms in the
 * browser, so client hints and server checks never disagree. Pure.
 */

const PIN_PATTERN = /^[0-9]{4}$/;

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
