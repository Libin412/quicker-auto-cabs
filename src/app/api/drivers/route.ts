import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { normalizePhone } from "@/lib/geo";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const phone = searchParams.get("phone");
  const db = await getDb();

  if (phone) {
    const driver = await db.getDriverByPhone(phone);
    if (!driver) {
      return NextResponse.json({ error: "Driver not found" }, { status: 404 });
    }
    return NextResponse.json({ driver });
  }

  const drivers = await db.listDrivers();
  return NextResponse.json({ drivers });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || !body.name || !body.phone || !body.auto_number) {
    return NextResponse.json(
      { error: "name, phone, and auto_number are required" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const normalizedPhone = normalizePhone(String(body.phone));
  if (normalizedPhone.length < 10) {
    return NextResponse.json(
      { error: "Valid 10-digit mobile number is required" },
      { status: 400 }
    );
  }

  const existing = await db.getDriverByPhone(normalizedPhone);
  if (existing) {
    return NextResponse.json(
      { error: "A driver with this phone number already exists" },
      { status: 409 }
    );
  }

  const driver = await db.createDriver({
    name: String(body.name),
    phone: normalizedPhone,
    auto_number: String(body.auto_number),
    license_url: String(body.license_url || ""),
    rc_url: String(body.rc_url || ""),
    approval_status: "PENDING",
    duty_status: "OFF_DUTY",
    wallet_points: 0,
    current_lat:
      typeof body.current_lat === "number" ? body.current_lat : 10.7402,
    current_lng:
      typeof body.current_lng === "number" ? body.current_lng : 76.8346,
  });

  return NextResponse.json({ driver }, { status: 201 });
}
