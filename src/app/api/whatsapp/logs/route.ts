import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Number(searchParams.get("limit") || 50);
  const db = await getDb();
  const logs = await db.listWhatsAppLogs(limit);
  return NextResponse.json({ logs });
}
