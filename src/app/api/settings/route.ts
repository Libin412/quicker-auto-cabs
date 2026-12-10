import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const db = await getDb();
  const settings = await db.getSettings();
  return NextResponse.json({ settings });
}

export async function PATCH(request: Request) {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const patch: {
    search_radius_km?: number;
    daily_deduction_cost?: number;
    base_fare?: number;
    per_km_fare?: number;
    whatsapp_alerts_enabled?: boolean;
    show_fare_to_customer?: boolean;
  } = {};

  if (typeof body.search_radius_km === "number" && body.search_radius_km > 0) {
    patch.search_radius_km = Number(body.search_radius_km);
  }
  if (
    typeof body.daily_deduction_cost === "number" &&
    body.daily_deduction_cost >= 0
  ) {
    patch.daily_deduction_cost = Math.round(body.daily_deduction_cost);
  }
  if (typeof body.base_fare === "number" && body.base_fare >= 0) {
    patch.base_fare = Math.round(body.base_fare);
  }
  if (typeof body.per_km_fare === "number" && body.per_km_fare >= 0) {
    patch.per_km_fare = Math.round(body.per_km_fare);
  }
  if (typeof body.whatsapp_alerts_enabled === "boolean") {
    patch.whatsapp_alerts_enabled = body.whatsapp_alerts_enabled;
  }
  if (typeof body.show_fare_to_customer === "boolean") {
    patch.show_fare_to_customer = body.show_fare_to_customer;
  }

  const db = await getDb();
  const settings = await db.updateSettings(patch);
  return NextResponse.json({ settings });
}
