import { NextResponse } from "next/server";
import { isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { publishRealtimeEvent } from "@/lib/events";
import type { WalletTxType } from "@/lib/types";
import { sendWhatsAppText } from "@/lib/whatsapp";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const authed = await isAdminAuthenticated();
  if (!authed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const pointsChange = Number(body?.points_change);
  const note = String(body?.note || "").trim();

  if (!Number.isFinite(pointsChange) || pointsChange === 0) {
    return NextResponse.json(
      { error: "points_change must be a non-zero integer" },
      { status: 400 }
    );
  }

  const rounded = Math.round(pointsChange);
  const txType: WalletTxType =
    rounded > 0 ? "ADMIN_TOPUP" : "ADMIN_DEDUCTION";

  const db = await getDb();
  try {
    const { driver, transaction } = await db.adjustDriverWalletAtomic(
      id,
      rounded,
      txType,
      note || (rounded > 0 ? "Manual Admin Recharge" : "Manual Admin Adjustment")
    );

    publishRealtimeEvent({
      type: "driver:updated",
      targetDriverIds: [driver.id],
      data: driver,
    });

    if (rounded > 0) {
      await sendWhatsAppText(
        db,
        driver.phone,
        `💰 *Wallet Recharged!* +${rounded} points added by Admin (${transaction.note}).\nNew Balance: *${driver.wallet_points} pts*. Send *ON* to go On-Duty!`
      );
    }

    return NextResponse.json({ driver, transaction });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to update wallet";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
