import { NextResponse } from "next/server";
import { getAuthenticatedDriverId } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { handleAcceptRide } from "@/lib/services/dispatch";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authedDriverId = await getAuthenticatedDriverId();
  if (!authedDriverId) {
    return NextResponse.json(
      { error: "Driver login required to accept rides" },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const requestedDriverId = String(body?.driverId || "").trim();

  if (requestedDriverId && requestedDriverId !== authedDriverId) {
    return NextResponse.json(
      { error: "Cannot accept ride on behalf of another driver" },
      { status: 403 }
    );
  }

  const db = await getDb();
  const result = await handleAcceptRide(db, id, authedDriverId);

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
