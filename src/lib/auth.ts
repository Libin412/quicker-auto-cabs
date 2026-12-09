import crypto from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "quicker_admin_session";
export const DRIVER_COOKIE_NAME = "quicker_driver_session";

const DRIVER_PIN_REGEX = /^\d{4,6}$/;

function getSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    "quicker-auto-cabs-dev-secret-change-in-prod"
  );
}

export function isValidDriverPin(pin: string): boolean {
  return DRIVER_PIN_REGEX.test(pin.trim());
}

export function hashDriverPin(pin: string): string {
  const clean = pin.trim();
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .scryptSync(clean, `${salt}:${getSecret()}`, 32)
    .toString("hex");
  return `${salt}:${hash}`;
}

export function verifyDriverPin(
  pin: string,
  storedHash: string | null | undefined
): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  const actualBuf = crypto.scryptSync(
    pin.trim(),
    `${salt}:${getSecret()}`,
    32
  );
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  try {
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function getExpectedAdminPassword(): string {
  return process.env.ADMIN_PASSWORD || "admin123";
}

export function signAdminToken(timestamp = Date.now()): string {
  const payload = `admin:${timestamp}`;
  const sig = crypto
    .createHmac("sha256", getSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyAdminToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const lastDot = token.lastIndexOf(".");
  if (lastDot === -1) return false;
  const payload = token.slice(0, lastDot);
  const sig = token.slice(lastDot + 1);
  if (!payload.startsWith("admin:")) return false;
  if (!/^[0-9a-f]{64}$/i.test(sig)) return false;

  const expectedSig = crypto
    .createHmac("sha256", getSecret())
    .update(payload)
    .digest("hex");

  try {
    return crypto.timingSafeEqual(
      Buffer.from(sig, "hex"),
      Buffer.from(expectedSig, "hex")
    );
  } catch {
    return false;
  }
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminToken(token);
}

export function signDriverToken(
  driverId: string,
  timestamp = Date.now()
): string {
  const payload = `driver:${driverId}:${timestamp}`;
  const sig = crypto
    .createHmac("sha256", getSecret())
    .update(payload)
    .digest("hex");
  return `${payload}.${sig}`;
}

export function verifyDriverToken(
  token: string | undefined | null
): string | null {
  if (!token) return null;
  const lastDot = token.lastIndexOf(".");
  if (lastDot === -1) return null;
  const payload = token.slice(0, lastDot);
  const sig = token.slice(lastDot + 1);
  if (!payload.startsWith("driver:")) return null;
  if (!/^[0-9a-f]{64}$/i.test(sig)) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSecret())
    .update(payload)
    .digest("hex");

  try {
    const valid = crypto.timingSafeEqual(
      Buffer.from(sig, "hex"),
      Buffer.from(expectedSig, "hex")
    );
    if (!valid) return null;
    const parts = payload.split(":");
    return parts[1] || null;
  } catch {
    return null;
  }
}

export async function getAuthenticatedDriverId(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(DRIVER_COOKIE_NAME)?.value;
  return verifyDriverToken(token);
}
