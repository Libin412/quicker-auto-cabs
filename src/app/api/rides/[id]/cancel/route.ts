import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";
import { handleCancelOrRebroadcastRide } from "@/lib/services/dispatch";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const mode = body?.mode === "rematch" ? "rematch" : "cancel";

  const db = await getDb();
  const res = await handleCancelOrRebroadcastRide(db, id, mode);
  if (!res.ride) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }

  const isAdmin = await isAdminAuthenticated();
  return NextResponse.json({
    ride: isAdmin ? res.ride : sanitizeRideForNonAdmin(res.ride),
    notifiedCount: res.notifiedDrivers.length,
  });
}
