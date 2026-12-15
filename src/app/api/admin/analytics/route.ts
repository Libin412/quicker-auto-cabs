import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET(request: Request) {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const rawDays = Number(searchParams.get("days") || 30);
  const days = Number.isFinite(rawDays)
    ? Math.min(90, Math.max(1, Math.round(rawDays)))
    : 30;

  const db = await getDb();
  const summary = await db.getAnalyticsSummary(days);
  return NextResponse.json({ summary });
}
