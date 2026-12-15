import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import type { AnalyticsEventType, AnalyticsPortal } from "@/lib/types";

const ALLOWED_EVENTS = new Set<AnalyticsEventType>([
  "customer_visit",
  "driver_visit",
  "customer_install",
  "driver_install",
  "customer_standalone_open",
  "driver_standalone_open",
  "qr_scan",
  "gps_used",
  "stand_selected",
  "ride_booked",
  "driver_push_enabled",
  "driver_ride_rejected",
  "driver_arrived_ping",
]);

const ALLOWED_PORTALS = new Set<AnalyticsPortal>([
  "customer",
  "driver",
  "admin",
]);

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const eventType = String(body?.event_type || "") as AnalyticsEventType;
  const portal = String(body?.portal || "") as AnalyticsPortal;

  if (!ALLOWED_EVENTS.has(eventType) || !ALLOWED_PORTALS.has(portal)) {
    return NextResponse.json(
      { error: "Invalid analytics event" },
      { status: 400 }
    );
  }

  const db = await getDb();
  await db.recordAnalyticsEvent({
    event_type: eventType,
    portal,
    touchpoint: typeof body?.touchpoint === "string" ? body.touchpoint : "",
    session_id: typeof body?.session_id === "string" ? body.session_id : "",
  });

  return NextResponse.json({ ok: true });
}
