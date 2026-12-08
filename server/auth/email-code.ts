import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { AuthError } from "../errors/auth.js";
import type { AuthRepository, EmailPurpose } from "./types.js";

function digest(id: string, email: string, purpose: EmailPurpose, code: string) {
  return createHash("sha256").update([id, email, purpose, code].join(":")).digest("hex");
}

export function newEmailCode(email: string, purpose: EmailPurpose, userId: string | null, ipAddress: string, now: Date, ttl: number) {
  const id = randomUUID();
  const code = randomInt(1_000_000).toString().padStart(6, "0");
  return { code, row: { id, email, purpose, userId, ipAddress, createdAt: now, consumedAt: null,
    codeHash: digest(id, email, purpose, code), expiresAt: new Date(now.getTime() + ttl * 1000) } };
}

class WrongCodeAttempt extends AuthError {}

// Failed guesses are committed too, so concurrent attempts cannot bypass the counter.
export async function withCodeTransaction<T>(repository: AuthRepository, work: (tx: AuthRepository) => Promise<T>) {
  const result = await repository.transaction(async tx => {
    try { return await work(tx); }
    catch (error) {
      if (error instanceof WrongCodeAttempt) return error;
      throw error;
    }
  });
  if (result instanceof WrongCodeAttempt) throw result;
  return result;
}

export function requireEmailCode(input: unknown) {
  if (input != null && typeof input !== "string") throw new AuthError("INVALID_EMAIL_CODE");
  const code = input?.trim();
  if (!code) throw new AuthError("EMAIL_CODE_REQUIRED");
  return code;
}

export async function consumeEmailCode(tx: AuthRepository, email: string, purpose: EmailPurpose, userId: string | null, input: unknown, now: Date) {
  const code = requireEmailCode(input);
  await tx.lockEmail(email, purpose);
  const row = await tx.latestCode(email, purpose);
  if (!row || row.consumedAt || row.userId !== userId) throw new AuthError("INVALID_EMAIL_CODE");
  const matched = /^\d{6}$/.test(code) &&
    timingSafeEqual(Buffer.from(digest(row.id, email, purpose, code), "hex"), Buffer.from(row.codeHash, "hex"));
  if (matched && row.expiresAt <= now) throw new AuthError("EMAIL_CODE_EXPIRED");
  await tx.recordAttempt(row.id, matched, now);
  if (!matched) throw new WrongCodeAttempt("INVALID_EMAIL_CODE");
}

export function normalizedEmail(raw: unknown) {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError("INVALID_AUTH_INPUT");
  return email;
}

export function validPassword(raw: unknown) {
  if (typeof raw !== "string" || [...raw].length < 8 || [...raw].length > 128) throw new AuthError("INVALID_AUTH_INPUT");
  return raw;
}
