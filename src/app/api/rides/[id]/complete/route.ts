import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { publishRealtimeEvent } from "@/lib/events";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = await getDb();
  const ride = await db.completeRide(id);
  if (!ride) {
    return NextResponse.json(
      { error: "Ride not found or not in ACCEPTED state" },
      { status: 404 }
    );
  }

  publishRealtimeEvent({
    type: "ride:completed",
    targetRideId: ride.id,
    data: ride,
  });

  return NextResponse.json({ ride });
}
