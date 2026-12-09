import { NextResponse } from "next/server";
import {
  DRIVER_COOKIE_NAME,
  getAuthenticatedDriverId,
  signDriverToken,
  verifyDriverPin,
} from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const driverId = await getAuthenticatedDriverId();
  if (!driverId) {
    return NextResponse.json({ authenticated: false, driver: null });
  }
  const db = await getDb();
  const driver = await db.getDriverById(driverId);
  if (!driver) {
    return NextResponse.json({ authenticated: false, driver: null });
  }
  return NextResponse.json({ authenticated: true, driver });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const phone = String(body?.phone || "").trim();
  const pin = String(body?.pin || "").trim();

  if (!phone || !pin) {
    return NextResponse.json(
      { error: "Phone number and 4-digit PIN are required" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const record = await db.getDriverAuthByPhone(phone);
  if (!record) {
    return NextResponse.json(
      { error: "Invalid phone number or PIN" },
      { status: 401 }
    );
  }

  if (!record.pinHash) {
    return NextResponse.json(
      {
        error:
          "PIN is not set on this account yet. Please ask Admin to set your 4-digit PIN.",
      },
      { status: 403 }
    );
  }

  if (!verifyDriverPin(pin, record.pinHash)) {
    return NextResponse.json(
      { error: "Invalid phone number or PIN" },
      { status: 401 }
    );
  }

  const res = NextResponse.json({
    authenticated: true,
    driver: record.driver,
  });
  res.cookies.set(DRIVER_COOKIE_NAME, signDriverToken(record.driver.id), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ authenticated: false, driver: null });
  res.cookies.delete(DRIVER_COOKIE_NAME);
  return res;
}
