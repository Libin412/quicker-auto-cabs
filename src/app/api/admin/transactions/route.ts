import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET(request: Request) {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const driverId = searchParams.get("driverId") || undefined;
  const limit = Number(searchParams.get("limit") || 100);

  const db = await getDb();
  const transactions = await db.listWalletTransactions(driverId, limit);
  return NextResponse.json({ transactions });
}
