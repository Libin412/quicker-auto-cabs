import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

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
  return NextResponse.json({ ride });
}
