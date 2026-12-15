import { NextResponse } from "next/server";
import { getAuthenticatedDriverId } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { escalateRideToNextDriver } from "@/lib/services/dispatch";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authedDriverId = await getAuthenticatedDriverId();
  if (!authedDriverId) {
    return NextResponse.json(
      { error: "Driver login required to reject rides" },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const db = await getDb();
  const rejected = await db.rejectRideByDriver(id, authedDriverId);

  if (!rejected) {
    return NextResponse.json(
      { error: "Ride is no longer available to reject" },
      { status: 404 }
    );
  }

  // Immediately escalate to the next closest eligible driver without waiting 20s
  const escalated = await escalateRideToNextDriver(db, id);
  const current = escalated ?? rejected;

  await db
    .recordAnalyticsEvent({
      event_type: "driver_ride_rejected",
      portal: "driver",
      session_id: authedDriverId,
    })
    .catch(() => {});

  return NextResponse.json({
    ok: true,
    rideId: current.id,
    remainingNotifiedCount: current.notified_driver_ids.length,
  });
}
