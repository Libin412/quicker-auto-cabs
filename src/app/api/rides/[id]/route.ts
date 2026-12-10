import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";
import { escalateRideToNextDriver } from "@/lib/services/dispatch";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = await getDb();
  let ride = await db.getRideById(id);
  if (!ride) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }
  if (ride.status === "SEARCHING" && ride.notified_driver_ids.length > 0) {
    ride =
      (await escalateRideToNextDriver(db, id, { onlyIfTimedOut: true })) ??
      ride;
  }
  const isAdmin = await isAdminAuthenticated();
  return NextResponse.json({
    ride: isAdmin ? ride : sanitizeRideForNonAdmin(ride),
  });
}
