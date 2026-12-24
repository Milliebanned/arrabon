import { MAX_I128, TOKEN_DECIMALS } from "./constants.js";
import { AmountCapError, ConfigError, ValidationError } from "./errors.js";

const SCALE = 10n ** BigInt(TOKEN_DECIMALS);

/** Parse a decimal token amount ("1.5") into smallest units (15000000n). Must be positive, at most 7 decimals. */
export function parseAmount(text: string | number): bigint {
  const s = String(text).trim();
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s);
  if (!m) throw new ValidationError(`Invalid amount "${s}": use a positive decimal number with at most ${TOKEN_DECIMALS} decimals, e.g. "1.5".`);
  const whole = BigInt(m[1]!);
  const frac = BigInt((m[2] ?? "").padEnd(TOKEN_DECIMALS, "0") || "0");
  const v = whole * SCALE + frac;
  if (v <= 0n) throw new ValidationError("Amount must be greater than zero.");
  if (v > MAX_I128) throw new ValidationError("Amount is larger than the contract can hold.");
  return v;
}

/** Format smallest units as a decimal string with 7 decimals ("1.5000000"). */
export function formatAmount(units: bigint): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(TOKEN_DECIMALS, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/** Per-bond spending cap from BOND_MAX_AMOUNT (decimal tokens), or undefined when it is not set. Never derived from the repo's own rules. */
export function resolveCap(maxAmountEnv: string | undefined): bigint | undefined {
  if (maxAmountEnv === undefined || maxAmountEnv.trim() === "") return undefined;
  try {
    return parseAmount(maxAmountEnv);
  } catch {
    throw new ConfigError(`BOND_MAX_AMOUNT "${maxAmountEnv}" is not a valid amount; refusing to spend without a valid cap.`);
  }
}

/** Throw AmountCapError if amount exceeds cap. */
export function enforceCap(amount: bigint, cap: bigint): void {
  if (amount > cap) {
    throw new AmountCapError(
      `Refusing to post ${formatAmount(amount)}: it exceeds the spending cap of ${formatAmount(cap)} (BOND_MAX_AMOUNT). Only the person who set this limit may raise it.`,
    );
  }
}

/** `1209600` -> `14 days`: the largest unit that divides it evenly. */
export function formatDuration(secs: bigint): string {
  for (const [size, name] of [[86_400n, "day"], [3_600n, "hour"], [60n, "minute"]] as const)
    if (secs >= size && secs % size === 0n) return `${secs / size} ${name}${secs === size ? "" : "s"}`;
  return `${secs} seconds`;
}

/** Parse a duration such as "86400", "90s", "30m", "24h" or "7d" into seconds. */
export function parseDuration(text: string): bigint {
  const m = /^(\d+)([smhd]?)$/.exec(text.trim());
  if (!m) throw new ValidationError(`Invalid duration "${text}": use seconds or a suffix s/m/h/d, e.g. "7d".`);
  const mult = { "": 1n, s: 1n, m: 60n, h: 3600n, d: 86400n }[m[2] as "" | "s" | "m" | "h" | "d"];
  return BigInt(m[1]!) * mult;
}
