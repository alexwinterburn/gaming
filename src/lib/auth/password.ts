import bcrypt from "bcryptjs";

const ROUNDS = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, ROUNDS);
}

export async function verifyPassword(plain: string, hash: string | null): Promise<boolean> {
  // Always run a hash comparison so a missing-account path takes the same time
  // as a wrong-password path. Otherwise response timing enumerates accounts.
  const target = hash ?? "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
  const ok = await bcrypt.compare(plain, target);
  return hash ? ok : false;
}

export type PasswordStrength = {
  ok: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  issues: string[];
};

const COMMON = new Set([
  "password", "12345678", "qwerty123", "letmein1", "iloveyou", "admin123",
  "welcome1", "password1", "gaming123", "valorant",
]);

export function checkPasswordStrength(pw: string): PasswordStrength {
  const issues: string[] = [];
  if (pw.length < 10) issues.push("Use at least 10 characters.");
  if (!/[a-z]/.test(pw)) issues.push("Add a lowercase letter.");
  if (!/[A-Z]/.test(pw)) issues.push("Add an uppercase letter.");
  if (!/[0-9]/.test(pw)) issues.push("Add a number.");
  if (COMMON.has(pw.toLowerCase())) issues.push("That password is too common.");

  const variety =
    Number(/[a-z]/.test(pw)) +
    Number(/[A-Z]/.test(pw)) +
    Number(/[0-9]/.test(pw)) +
    Number(/[^A-Za-z0-9]/.test(pw));
  const lengthScore = pw.length >= 16 ? 2 : pw.length >= 12 ? 1 : 0;
  const score = Math.min(4, Math.max(0, variety - 1 + lengthScore)) as 0 | 1 | 2 | 3 | 4;

  return { ok: issues.length === 0, score, issues };
}
