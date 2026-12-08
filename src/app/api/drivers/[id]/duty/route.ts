import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { handleDriverGoOffDuty, handleDriverGoOnDuty } from "@/lib/services/duty";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const action = String(body?.action || "").toUpperCase();

  if (action !== "ON" && action !== "OFF") {
    return NextResponse.json(
      { error: "action must be 'ON' or 'OFF'" },
      { status: 400 }
    );
  }

  const db = await getDb();

  if (action === "ON") {
    const result = await handleDriverGoOnDuty(db, id, true);
    if (!result.ok) {
      const statusCode =
        result.reason === "NOT_FOUND"
          ? 404
          : result.reason === "NOT_APPROVED"
          ? 403
          : 402;
      return NextResponse.json(result, { status: statusCode });
    }
    return NextResponse.json(result);
  }

  const offRes = await handleDriverGoOffDuty(db, id, true);
  if (!offRes.ok) {
    return NextResponse.json(offRes, { status: 404 });
  }
  return NextResponse.json(offRes);
}
