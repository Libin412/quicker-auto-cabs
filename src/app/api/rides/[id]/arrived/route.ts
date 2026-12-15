import { NextResponse } from "next/server";
import { getAuthenticatedDriverId } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { publishRealtimeEvent } from "@/lib/events";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authedDriverId = await getAuthenticatedDriverId();
  if (!authedDriverId) {
    return NextResponse.json(
      { error: "Driver login required" },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const db = await getDb();
  const ride = await db.markDriverArrived(id, authedDriverId);
  if (!ride) {
    return NextResponse.json(
      { error: "Active ride not found for this driver" },
      { status: 404 }
    );
  }

  publishRealtimeEvent({
    type: "ride:driver_arrived",
    targetRideId: ride.id,
    targetDriverIds: [authedDriverId],
    data: ride,
  });

  await db
    .recordAnalyticsEvent({
      event_type: "driver_arrived_ping",
      portal: "driver",
      session_id: authedDriverId,
    })
    .catch(() => {});

  return NextResponse.json({ ride });
}
