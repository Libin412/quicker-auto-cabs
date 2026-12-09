import { NextResponse } from "next/server";
import { getAuthenticatedDriverId } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { publishRealtimeEvent } from "@/lib/events";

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
  const updatedRide = await db.rejectRideByDriver(id, authedDriverId);

  if (!updatedRide) {
    return NextResponse.json(
      { error: "Ride is no longer available to reject" },
      { status: 404 }
    );
  }

  publishRealtimeEvent({
    type: "ride:searching",
    targetRideId: updatedRide.id,
    data: updatedRide,
  });

  return NextResponse.json({
    ok: true,
    rideId: updatedRide.id,
    remainingNotifiedCount: updatedRide.notified_driver_ids.length,
  });
}
