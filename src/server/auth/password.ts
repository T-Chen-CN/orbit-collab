import bcrypt from "bcryptjs";
import { assertServerOnly } from "@/server/guard";
import { AppError } from "./types";

assertServerOnly("@/server/auth/password");

export const BCRYPT_COST = 12;
export const MAX_PASSWORD_UTF8_BYTES = 72;

export const FORBIDDEN_WEAK_PASSWORDS = new Set([
  "orbit123",
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "password123",
  "admin123",
  "admin123456",
  "qwerty123",
  "qwertyui",
  "replace_with_strong_admin_password",
]);

// Valid bcrypt cost-12 hash used to equalize login timing when a user email does not exist
const DUMMY_BCRYPT_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKxGhu6P6zN5W5l7H4P4g8N7V9l9O4xN7k2W.";

export function assertValidPassword(
  password: string,
  options?: { fieldLabel?: string; allowDemoWeakInNonProd?: boolean }
): void {
  const label = options?.fieldLabel ?? "密码";
  if (!password || password.length < 8) {
    throw new AppError(`${label}长度至少需要 8 位字符。`, 400, "WEAK_PASSWORD");
  }
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_UTF8_BYTES) {
    throw new AppError(
      `${label}长度不能超过 ${MAX_PASSWORD_UTF8_BYTES} 字节（UTF-8）。`,
      400,
      "WEAK_PASSWORD"
    );
  }
  const allowWeak =
    options?.allowDemoWeakInNonProd &&
    process.env.NODE_ENV !== "production" &&
    process.env.ORBIT_ENFORCE_PASSWORD_POLICY !== "true";
  if (!allowWeak && FORBIDDEN_WEAK_PASSWORDS.has(password.toLowerCase())) {
    throw new AppError(`请勿使用常见弱密码或示例占位密码。`, 400, "WEAK_PASSWORD");
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function verifyDummyPassword(password: string): Promise<void> {
  await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
}
