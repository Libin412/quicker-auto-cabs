import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = await getDb();
  const ride = await db.getRideById(id);
  if (!ride) {
    return NextResponse.json({ error: "Ride not found" }, { status: 404 });
  }
  const isAdmin = await isAdminAuthenticated();
  return NextResponse.json({
    ride: isAdmin ? ride : sanitizeRideForNonAdmin(ride),
  });
}
