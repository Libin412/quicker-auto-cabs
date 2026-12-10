import * as webpush from "web-push";
import type { DatabaseAdapter } from "./db/types";
import type { DriverWithDistance, RideWithDriver } from "./types";

async function getConfiguredWebPush(db: DatabaseAdapter) {
  const keys = await db.getOrCreateVapidKeys();
  webpush.setVapidDetails(
    "mailto:support@quickerautocabs.local",
    keys.publicKey,
    keys.privateKey
  );
  return keys;
}

function getPushStatusCode(err: unknown): number | undefined {
  if (err && typeof err === "object" && "statusCode" in err) {
    return Number((err as { statusCode?: unknown }).statusCode);
  }
  return undefined;
}

export async function sendDriverRideWebPush(
  db: DatabaseAdapter,
  drivers: DriverWithDistance[],
  ride: RideWithDriver
): Promise<number> {
  if (drivers.length === 0) return 0;

  const subs = await db.listDriverPushSubscriptions(drivers.map((d) => d.id));
  if (subs.length === 0) return 0;

  await getConfiguredWebPush(db);
  const distByDriver = new Map(drivers.map((d) => [d.id, d.distance_km]));

  let sentCount = 0;
  await Promise.allSettled(
    subs.map(async (sub) => {
      const dist = distByDriver.get(sub.driver_id);
      const distLabel = dist != null ? ` (${dist.toFixed(1)} km away)` : "";
      const payload = JSON.stringify({
        type: "ride_alert",
        rideId: ride.id,
        title: `🛺 New Auto Ride — Est. ₹${ride.estimated_fare}`,
        body: `Pickup: ${ride.pickup_address}${distLabel} → Drop: ${ride.drop_address}`,
        url: "/driver",
      });

      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: 120, urgency: "high" }
        );
        sentCount += 1;
      } catch (err) {
        const code = getPushStatusCode(err);
        if (code === 404 || code === 410) {
          await db.deletePushSubscriptionByEndpoint(sub.endpoint);
        }
      }
    })
  );

  return sentCount;
}

export async function sendRideTakenWebPush(
  db: DatabaseAdapter,
  driverIds: string[],
  rideId: string
): Promise<void> {
  if (driverIds.length === 0) return;
  const subs = await db.listDriverPushSubscriptions(driverIds);
  if (subs.length === 0) return;

  await getConfiguredWebPush(db);
  const payload = JSON.stringify({
    type: "ride_taken",
    rideId,
  });

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: 30 }
        );
      } catch (err) {
        const code = getPushStatusCode(err);
        if (code === 404 || code === 410) {
          await db.deletePushSubscriptionByEndpoint(sub.endpoint);
        }
      }
    })
  );
}
