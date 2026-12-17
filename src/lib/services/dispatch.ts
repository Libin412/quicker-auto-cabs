import type { AcceptRideResult, DatabaseAdapter } from "../db/types";
import { publishRealtimeEvent } from "../events";
import {
  calculateEstimatedFare,
  getTodayIST,
  haversineDistanceKm,
} from "../geo";
import type { DriverWithDistance, RideWithDriver } from "../types";
import { sendDriverRideWebPush, sendRideTakenWebPush } from "../push";
import {
  sendCustomerConfirmationWhatsApp,
  sendDriverRideAlertWhatsApp,
  sendRideTakenAlertWhatsApp,
  sendWhatsAppText,
  sendWinningDriverDetailsWhatsApp,
} from "../whatsapp";

export const DRIVER_ALERT_TIMEOUT_MS = 20_000;

const globalForTimers = globalThis as unknown as {
  __quickerEscalationTimers?: Map<string, ReturnType<typeof setTimeout>>;
};

function getEscalationTimers(): Map<string, ReturnType<typeof setTimeout>> {
  if (!globalForTimers.__quickerEscalationTimers) {
    globalForTimers.__quickerEscalationTimers = new Map();
  }
  return globalForTimers.__quickerEscalationTimers;
}

export function clearRideEscalationTimer(rideId: string): void {
  const timers = getEscalationTimers();
  const existing = timers.get(rideId);
  if (existing) {
    clearTimeout(existing);
    timers.delete(rideId);
  }
}

export function scheduleRideEscalation(
  db: DatabaseAdapter,
  rideId: string,
  timeoutMs = DRIVER_ALERT_TIMEOUT_MS
): void {
  clearRideEscalationTimer(rideId);
  const timer = setTimeout(() => {
    getEscalationTimers().delete(rideId);
    void escalateRideToNextDriver(db, rideId, {
      onlyIfTimedOut: true,
      timeoutMs,
    }).catch(() => {});
  }, timeoutMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  getEscalationTimers().set(rideId, timer);
}

export interface BookRidePayload {
  customer_name?: string;
  customer_phone?: string;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  drop_address: string;
  drop_lat: number;
  drop_lng: number;
  distance_km?: number;
}

export async function createAndBroadcastRide(
  db: DatabaseAdapter,
  input: BookRidePayload
): Promise<{
  ride: RideWithDriver;
  notifiedDrivers: DriverWithDistance[];
}> {
  const settings = await db.getSettings();
  const todayIST = getTodayIST();

  const distanceKm =
    input.distance_km && input.distance_km > 0
      ? Math.round(input.distance_km * 100) / 100
      : haversineDistanceKm(
          input.pickup_lat,
          input.pickup_lng,
          input.drop_lat,
          input.drop_lng
        );

  const estimatedFare = calculateEstimatedFare(
    distanceKm,
    settings.base_fare,
    settings.per_km_fare
  );

  const nearbyDrivers = await db.findEligibleNearbyDrivers(
    input.pickup_lat,
    input.pickup_lng,
    settings.search_radius_km,
    settings.daily_deduction_cost,
    todayIST
  );

  // Closest-first sequential dispatch: alert ONLY the #1 nearest driver first
  const firstBatch = nearbyDrivers.slice(0, 1);

  const ride = await db.createRide({
    ...input,
    customer_name: input.customer_name?.trim() || "Customer",
    customer_phone: input.customer_phone?.trim() || "",
    distance_km: distanceKm,
    estimated_fare: estimatedFare,
    notified_driver_ids: firstBatch.map((d) => d.id),
  });

  await broadcastRideToDrivers(db, ride, firstBatch);
  if (firstBatch.length > 0) {
    scheduleRideEscalation(db, ride.id);
  }

  publishRealtimeEvent({
    type: "ride:created",
    targetRideId: ride.id,
    data: ride,
  });

  return { ride, notifiedDrivers: firstBatch };
}

export async function escalateRideToNextDriver(
  db: DatabaseAdapter,
  rideId: string,
  options?: { onlyIfTimedOut?: boolean; timeoutMs?: number }
): Promise<RideWithDriver | null> {
  const existing = await db.getRideById(rideId);
  if (!existing || existing.status !== "SEARCHING") {
    clearRideEscalationTimer(rideId);
    return existing;
  }

  const timeoutMs = options?.timeoutMs ?? DRIVER_ALERT_TIMEOUT_MS;
  let cutoffIso: string | undefined;

  if (options?.onlyIfTimedOut) {
    const lastAlertedMs = new Date(
      existing.last_alerted_at || existing.created_at
    ).getTime();
    if (Date.now() - lastAlertedMs < timeoutMs) {
      return existing;
    }
    cutoffIso = new Date(Date.now() - timeoutMs).toISOString();
  }

  const settings = await db.getSettings();
  const todayIST = getTodayIST();
  const excludeSet = new Set([
    ...existing.excluded_driver_ids,
    ...existing.notified_driver_ids,
  ]);

  const candidates = await db.findEligibleNearbyDrivers(
    existing.pickup_lat,
    existing.pickup_lng,
    settings.search_radius_km,
    settings.daily_deduction_cost,
    todayIST,
    Array.from(excludeSet)
  );

  const nextBatch = candidates.slice(0, 1);
  const res = await db.escalateRideAtomic(
    rideId,
    nextBatch.map((d) => d.id),
    cutoffIso
  );

  if (!res.escalated || !res.ride) {
    return res.ride;
  }

  if (res.timedOutDriverIds.length > 0) {
    publishRealtimeEvent({
      type: "driver:ride_taken",
      targetRideId: rideId,
      targetDriverIds: res.timedOutDriverIds,
      data: { rideId, reason: "TIMED_OUT" },
    });
    await sendRideTakenWebPush(db, res.timedOutDriverIds, rideId).catch(
      () => {}
    );
  }

  if (nextBatch.length > 0) {
    await broadcastRideToDrivers(db, res.ride, nextBatch);
    scheduleRideEscalation(db, rideId, timeoutMs);
  } else {
    clearRideEscalationTimer(rideId);
  }

  publishRealtimeEvent({
    type: "ride:searching",
    targetRideId: res.ride.id,
    data: res.ride,
  });

  return res.ride;
}

async function broadcastRideToDrivers(
  db: DatabaseAdapter,
  ride: RideWithDriver,
  drivers: DriverWithDistance[]
): Promise<void> {
  if (drivers.length === 0) return;

  // 1. Always broadcast instant zero-cost Audio + Browser Push alert via SSE to Driver Web Portal
  publishRealtimeEvent({
    type: "driver:ride_alert",
    targetRideId: ride.id,
    targetDriverIds: drivers.map((d) => d.id),
    data: {
      ride,
      driverDistances: Object.fromEntries(
        drivers.map((d) => [d.id, d.distance_km])
      ),
    },
  });

  // 2. Send ₹0 Background Web Push (works even when screen is off or browser is closed)
  await sendDriverRideWebPush(db, drivers, ride).catch(() => {});

  // 3. Optionally send 1-on-1 Meta WhatsApp alerts only if enabled in System Settings
  const settings = await db.getSettings();
  if (settings.whatsapp_alerts_enabled) {
    await Promise.allSettled(
      drivers.map((driver) =>
        sendDriverRideAlertWhatsApp(db, driver, ride, driver.distance_km)
      )
    );
  }
}

export async function handleAcceptRide(
  db: DatabaseAdapter,
  rideId: string,
  driverId: string
): Promise<AcceptRideResult> {
  const result = await db.acceptRideAtomic(rideId, driverId);
  const settings = await db.getSettings();

  if (!result.ok || !result.ride || !result.driver) {
    if (result.driver && settings.whatsapp_alerts_enabled) {
      if (result.reason === "ALREADY_TAKEN") {
        await sendRideTakenAlertWhatsApp(db, result.driver.phone);
      } else if (result.reason === "RIDE_CANCELLED") {
        await sendWhatsAppText(
          db,
          result.driver.phone,
          "⚠️ This ride was cancelled by the customer."
        );
      } else if (result.reason === "DRIVER_NOT_ELIGIBLE") {
        await sendWhatsAppText(
          db,
          result.driver.phone,
          "⛔ You must be Approved and ON-DUTY to accept rides."
        );
      }
    }
    return result;
  }

  const winningDriver = result.driver;
  const ride = result.ride;
  clearRideEscalationTimer(ride.id);

  // 1. Real-time SSE update to Customer radar screen + Admin live monitor
  publishRealtimeEvent({
    type: "ride:accepted",
    targetRideId: ride.id,
    data: ride,
  });

  // 2. Notify losing drivers via SSE + dismiss their background push notification
  const losingDriverIds = ride.notified_driver_ids.filter(
    (id) => id !== winningDriver.id
  );
  if (losingDriverIds.length > 0) {
    publishRealtimeEvent({
      type: "driver:ride_taken",
      targetRideId: ride.id,
      targetDriverIds: losingDriverIds,
      data: { rideId: ride.id, winnerDriverId: winningDriver.id },
    });
    await sendRideTakenWebPush(db, losingDriverIds, ride.id).catch(() => {});
  }

  // 3. Send WhatsApp notifications only if WhatsApp alerts are enabled in Settings
  if (settings.whatsapp_alerts_enabled) {
    const notifications: Promise<unknown>[] = [
      sendWinningDriverDetailsWhatsApp(db, winningDriver, ride),
      ...(ride.customer_phone
        ? [sendCustomerConfirmationWhatsApp(db, ride, winningDriver)]
        : []),
    ];

    for (const loserId of losingDriverIds) {
      notifications.push(
        db.getDriverById(loserId).then((loser) => {
          if (loser) {
            return sendRideTakenAlertWhatsApp(db, loser.phone);
          }
          return null;
        })
      );
    }

    await Promise.allSettled(notifications);
  }

  return result;
}

export async function handleCancelOrRebroadcastRide(
  db: DatabaseAdapter,
  rideId: string,
  mode: "cancel" | "rematch"
): Promise<{
  ride: RideWithDriver | null;
  notifiedDrivers: DriverWithDistance[];
}> {
  const existing = await db.getRideById(rideId);
  if (!existing) return { ride: null, notifiedDrivers: [] };
  const settings = await db.getSettings();

  if (mode === "cancel") {
    clearRideEscalationTimer(rideId);
    const cancelled = await db.cancelRide(rideId);
    if (cancelled) {
      publishRealtimeEvent({
        type: "ride:cancelled",
        targetRideId: cancelled.id,
        targetDriverIds: cancelled.notified_driver_ids,
        data: cancelled,
      });

      if (existing.assigned_driver && settings.whatsapp_alerts_enabled) {
        await sendWhatsAppText(
          db,
          existing.assigned_driver.phone,
          `⚠️ Ride from ${existing.pickup_address} was cancelled by the customer.`
        );
      }
    }
    return { ride: cancelled, notifiedDrivers: [] };
  }

  // mode === "rematch": Exclude the previously assigned driver (if any) and re-search.
  // If all drivers already passed/timed out while SEARCHING, reset excluded list to retry from closest.
  const todayIST = getTodayIST();
  const shouldResetExcluded =
    existing.status === "SEARCHING" && existing.notified_driver_ids.length === 0;
  const excludeIds = shouldResetExcluded
    ? []
    : [...existing.excluded_driver_ids];
  if (
    existing.assigned_driver_id &&
    !excludeIds.includes(existing.assigned_driver_id)
  ) {
    excludeIds.push(existing.assigned_driver_id);
  }

  if (existing.assigned_driver && settings.whatsapp_alerts_enabled) {
    await sendWhatsAppText(
      db,
      existing.assigned_driver.phone,
      `⚠️ Customer chose to look for another auto for pickup at ${existing.pickup_address}.`
    );
  }

  const nearbyDrivers = await db.findEligibleNearbyDrivers(
    existing.pickup_lat,
    existing.pickup_lng,
    settings.search_radius_km,
    settings.daily_deduction_cost,
    todayIST,
    excludeIds
  );

  const firstBatch = nearbyDrivers.slice(0, 1);

  const reopened = await db.reopenRideSearch(
    rideId,
    existing.assigned_driver_id,
    firstBatch.map((d) => d.id),
    shouldResetExcluded
  );

  if (reopened) {
    await broadcastRideToDrivers(db, reopened, firstBatch);
    if (firstBatch.length > 0) {
      scheduleRideEscalation(db, reopened.id);
    } else {
      clearRideEscalationTimer(reopened.id);
    }
    publishRealtimeEvent({
      type: "ride:searching",
      targetRideId: reopened.id,
      data: reopened,
    });
  }

  return { ride: reopened, notifiedDrivers: firstBatch };
}
