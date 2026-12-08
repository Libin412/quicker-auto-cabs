import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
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

  return NextResponse.json({
    ride: res.ride,
    notifiedCount: res.notifiedDrivers.length,
  });
}
