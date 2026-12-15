import type { DatabaseAdapter, DutyToggleResult } from "../db/types";
import { publishRealtimeEvent } from "../events";
import { getTodayIST } from "../geo";
import { sanitizeDriverForPublicMap } from "../privacy";
import type { Driver } from "../types";
import { sendWhatsAppButtons, sendWhatsAppText } from "../whatsapp";

export async function handleDriverGoOnDuty(
  db: DatabaseAdapter,
  driverId: string,
  notifyWhatsApp = true
): Promise<DutyToggleResult & { message: string }> {
  const settings = await db.getSettings();
  const todayIST = getTodayIST();
  const dailyCost = settings.daily_deduction_cost;

  const result = await db.goOnDutyWithDailyDeductionAtomic(
    driverId,
    todayIST,
    dailyCost
  );

  if (!result.ok || !result.driver) {
    if (result.reason === "NOT_FOUND") {
      return { ...result, message: "Driver account not found." };
    }
    if (result.reason === "NOT_APPROVED" && result.driver) {
      const msg =
        "Your driver verification is pending or rejected. Contact Admin to get approved before going On-Duty.";
      if (notifyWhatsApp) {
        await sendWhatsAppText(db, result.driver.phone, `⛔ ${msg}`);
      }
      return { ...result, message: msg };
    }
    if (result.reason === "INSUFFICIENT_BALANCE" && result.driver) {
      const msg = `Insufficient balance (Minimum ${dailyCost} points required). Contact Admin to recharge.`;
      if (notifyWhatsApp) {
        await sendWhatsAppText(db, result.driver.phone, `⚠️ ${msg}`);
      }
      return { ...result, message: msg };
    }
    return { ...result, message: "Unable to go On-Duty." };
  }

  const msg = result.alreadyDeductedToday
    ? `🟢 You are back ON-DUTY! (₹0 extra deducted — daily pass already active for ${todayIST}). Balance: ${result.driver.wallet_points} pts.`
    : `🟢 You are now ON-DUTY! ${result.deductedPoints} points deducted for today (${todayIST}). Unlimited rides until midnight! Balance: ${result.driver.wallet_points} pts.`;

  if (notifyWhatsApp) {
    await sendWhatsAppButtons(
      db,
      result.driver.phone,
      "🟢 Shift Active — ON-DUTY",
      msg,
      "Tap below anytime to pause ride alerts",
      [{ id: "GO_OFF_DUTY", title: "🔴 Go Off-Duty" }]
    );
  }

  publishRealtimeEvent({
    type: "driver:updated",
    targetDriverIds: [result.driver.id],
    data: result.driver,
  });
  publishRealtimeEvent({
    type: "driver:location",
    targetDriverIds: [result.driver.id],
    data: sanitizeDriverForPublicMap(result.driver),
  });

  return { ...result, message: msg };
}

export async function handleDriverGoOffDuty(
  db: DatabaseAdapter,
  driverId: string,
  notifyWhatsApp = true
): Promise<{ ok: boolean; driver: Driver | null; message: string }> {
  const driver = await db.goOffDuty(driverId);
  if (!driver) {
    return { ok: false, driver: null, message: "Driver not found." };
  }

  const msg = `🔴 You are now OFF-DUTY. Ride alerts are paused. Balance: ${driver.wallet_points} pts.`;

  if (notifyWhatsApp) {
    await sendWhatsAppButtons(
      db,
      driver.phone,
      "🔴 Shift Paused — OFF-DUTY",
      msg,
      "Tap below when ready for rides",
      [{ id: "GO_ON_DUTY", title: "🟢 Go On-Duty" }]
    );
  }

  publishRealtimeEvent({
    type: "driver:updated",
    targetDriverIds: [driver.id],
    data: driver,
  });
  publishRealtimeEvent({
    type: "driver:location",
    targetDriverIds: [driver.id],
    data: sanitizeDriverForPublicMap(driver),
  });

  return { ok: true, driver, message: msg };
}
