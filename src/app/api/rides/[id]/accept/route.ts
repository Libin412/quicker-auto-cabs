import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { handleAcceptRide } from "@/lib/services/dispatch";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const driverId = String(body?.driverId || "").trim();

  if (!driverId) {
    return NextResponse.json(
      { error: "driverId is required" },
      { status: 400 }
    );
  }

  const db = await getDb();
  const result = await handleAcceptRide(db, id, driverId);

  if (!result.ok) {
    const status =
      result.reason === "RIDE_NOT_FOUND" || result.reason === "DRIVER_NOT_FOUND"
        ? 404
        : result.reason === "ALREADY_TAKEN"
        ? 409
        : 400;
    return NextResponse.json(result, { status });
  }

  return NextResponse.json(result);
}
