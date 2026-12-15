import { NextResponse } from "next/server";
import { getAuthenticatedDriverId, isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { publishRealtimeEvent } from "@/lib/events";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const isAdmin = await isAdminAuthenticated();
  const authedDriverId = await getAuthenticatedDriverId();
  if (!isAdmin && !authedDriverId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const db = await getDb();
  const existing = await db.getRideById(id);
  if (!existing) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }
  if (!isAdmin && existing.assigned_driver_id !== authedDriverId) {
    return NextResponse.json(
      { error: "Only the assigned driver or Admin can complete this ride" },
      { status: 403 }
    );
  }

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
    targetDriverIds: ride.assigned_driver_id
      ? [ride.assigned_driver_id]
      : undefined,
    data: ride,
  });

  return NextResponse.json({
    ride: isAdmin ? ride : sanitizeRideForNonAdmin(ride),
  });
}
