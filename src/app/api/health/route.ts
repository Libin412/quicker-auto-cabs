import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET() {
  const db = await getDb();
  const settings = await db.getSettings();
  const driverCount = await db.countDrivers();
  return NextResponse.json({
    ok: true,
    service: "Quicker Auto Cabs",
    driverCount,
    settings,
    timestamp: new Date().toISOString(),
  });
}
