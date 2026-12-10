import assert from "node:assert/strict";
import test from "node:test";
import {
  hashDriverPin,
  signDriverToken,
  verifyDriverPin,
  verifyDriverToken,
} from "../src/lib/auth";
import { createDbAdapter, seedInitialData } from "../src/lib/db";
import { getTodayIST } from "../src/lib/geo";
import {
  sanitizeDriverForPublicMap,
  sanitizeRideForNonAdmin,
} from "../src/lib/privacy";
import {
  createAndBroadcastRide,
  escalateRideToNextDriver,
  handleAcceptRide,
  handleCancelOrRebroadcastRide,
} from "../src/lib/services/dispatch";
import {
  handleDriverGoOffDuty,
  handleDriverGoOnDuty,
} from "../src/lib/services/duty";
import { getStandByCode } from "../src/lib/stands";
import { processWhatsAppWebhookPayload } from "../src/lib/services/webhook";

async function setupFreshTestDb() {
  const db = createDbAdapter(":memory:");
  await seedInitialData(db);
  return db;
}

test("Daily 15-point deduction: enforces approval, minimum balance, and once-per-day rule", async () => {
  const db = await setupFreshTestDb();

  // 1. Pending driver cannot go ON_DUTY
  const pendingDriver = await db.getDriverByPhone("919845011104");
  assert.ok(pendingDriver);
  const pendingAttempt = await handleDriverGoOnDuty(db, pendingDriver.id, true);
  assert.equal(pendingAttempt.ok, false);
  assert.equal(pendingAttempt.reason, "NOT_APPROVED");

  // 2. Approved driver with 30 points (Manoj) goes ON_DUTY -> deducts 15 pts once
  const manoj = await db.getDriverByPhone("919845011103");
  assert.ok(manoj);
  assert.equal(manoj.wallet_points, 30);

  const firstOn = await handleDriverGoOnDuty(db, manoj.id, true);
  assert.equal(firstOn.ok, true);
  assert.equal(firstOn.deductedPoints, 15);
  assert.equal(firstOn.alreadyDeductedToday, false);
  assert.equal(firstOn.driver?.wallet_points, 15);
  assert.equal(firstOn.driver?.duty_status, "ON_DUTY");
  assert.equal(firstOn.driver?.last_deduction_date, getTodayIST());

  // 3. Go OFF_DUTY and back ON_DUTY same day -> 0 extra points deducted
  const off = await handleDriverGoOffDuty(db, manoj.id, true);
  assert.equal(off.driver?.duty_status, "OFF_DUTY");

  const secondOn = await handleDriverGoOnDuty(db, manoj.id, true);
  assert.equal(secondOn.ok, true);
  assert.equal(secondOn.deductedPoints, 0);
  assert.equal(secondOn.alreadyDeductedToday, true);
  assert.equal(secondOn.driver?.wallet_points, 15);

  // 4. Driver with < 15 points and no pass today gets INSUFFICIENT_BALANCE + WhatsApp warning
  const lowBalanceDriver = await db.createDriver({
    name: "Low Balance Driver",
    phone: "919999000011",
    auto_number: "KL-70-Z-0011",
    approval_status: "APPROVED",
    wallet_points: 10,
    current_lat: 10.7402,
    current_lng: 76.8346,
  });

  const lowAttempt = await handleDriverGoOnDuty(db, lowBalanceDriver.id, true);
  assert.equal(lowAttempt.ok, false);
  assert.equal(lowAttempt.reason, "INSUFFICIENT_BALANCE");
  assert.match(lowAttempt.message, /Insufficient balance/i);
});

test("Atomic First-Come-First-Serve concurrency lock prevents double-accept", async () => {
  const db = await setupFreshTestDb();
  await db.updateSettings({ whatsapp_alerts_enabled: true });

  // Ramesh & Suresh are both APPROVED and ON_DUTY near Indiranagar/MG Road
  const ramesh = await db.getDriverByPhone("919845011101");
  const suresh = await db.getDriverByPhone("919845011102");
  assert.ok(ramesh && suresh);

  const { ride, notifiedDrivers } = await createAndBroadcastRide(db, {
    customer_name: "Ananya",
    customer_phone: "9880011223",
    pickup_address: "Kozhinjampara Bus Stand",
    pickup_lat: 10.7402,
    pickup_lng: 76.8346,
    drop_address: "Athani Hospital, Nattukal",
    drop_lat: 10.7458,
    drop_lng: 76.8148,
  });

  assert.equal(ride.status, "SEARCHING");
  // Closest-first sequential dispatch alerts ONLY the #1 closest driver first
  assert.equal(notifiedDrivers.length, 1);
  assert.equal(notifiedDrivers[0].id, ramesh.id);

  // Simulate both drivers clicking Accept Ride concurrently
  const [res1, res2] = await Promise.all([
    handleAcceptRide(db, ride.id, ramesh.id),
    handleAcceptRide(db, ride.id, suresh.id),
  ]);

  const successes = [res1, res2].filter((r) => r.ok);
  const failures = [res1, res2].filter((r) => !r.ok);

  assert.equal(successes.length, 1, "Exactly one driver must win the lock");
  assert.equal(failures.length, 1, "Second driver must fail atomically");
  assert.equal(failures[0].reason, "ALREADY_TAKEN");

  const finalRide = await db.getRideById(ride.id);
  assert.equal(finalRide?.status, "ACCEPTED");
  assert.equal(finalRide?.assigned_driver_id, successes[0].driver?.id);

  // Verify losing driver received "Ride already taken" WhatsApp log
  const logs = await db.listWhatsAppLogs(20);
  const takenAlert = logs.find((l) =>
    l.content.includes("Ride already taken by another driver")
  );
  assert.ok(takenAlert, "Losing driver must get WhatsApp ride-taken alert");
});

test("WhatsApp Cloud API webhook handles ON/OFF text and interactive ACCEPT_RIDE button", async () => {
  const db = await setupFreshTestDb();

  // Manjunath sends "ON" via WhatsApp webhook
  const onResult = await processWhatsAppWebhookPayload(db, {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  from: "919845011103",
                  type: "text",
                  text: { body: "ON" },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(onResult.processedMessages, 1);
  assert.equal(onResult.actions[0].outcome, "ON_DUTY_DEDUCTED_15");

  // Book a ride near Manoj (Athikode, within 10 km radius)
  const { ride } = await createAndBroadcastRide(db, {
    customer_name: "Karthik",
    customer_phone: "9880099887",
    pickup_address: "Athikode Junction",
    pickup_lat: 10.7518,
    pickup_lng: 76.8176,
    drop_address: "Kozhinjampara Hospital",
    drop_lat: 10.7382,
    drop_lng: 76.8349,
  });

  // Manjunath taps interactive button "[✅ Accept Ride]"
  const acceptWebhook = await processWhatsAppWebhookPayload(db, {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              messages: [
                {
                  from: "919845011103",
                  type: "interactive",
                  interactive: {
                    type: "button_reply",
                    button_reply: {
                      id: `ACCEPT_RIDE:${ride.id}`,
                      title: "✅ Accept Ride",
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });

  assert.equal(acceptWebhook.actions[0].outcome, "RIDE_ACCEPTED");

  // Customer taps "Cancel / Look for Another Rider" (rematch excludes Manjunath)
  const rematch = await handleCancelOrRebroadcastRide(db, ride.id, "rematch");
  assert.equal(rematch.ride?.status, "SEARCHING");
  assert.equal(rematch.ride?.assigned_driver_id, null);
  assert.ok(rematch.ride?.excluded_driver_ids.includes("11111111-1111-4111-8111-111111111103"));
});

test("Driver PIN auth, customer phone redaction, arrival ping, and short QR codes", async () => {
  const db = await setupFreshTestDb();

  // Seeded driver has default PIN 1234 and never leaks pin hash
  const authRecord = await db.getDriverAuthByPhone("919845011101");
  assert.ok(authRecord);
  assert.equal(authRecord.driver.has_pin, true);
  assert.equal(verifyDriverPin("1234", authRecord.pinHash), true);
  assert.equal(verifyDriverPin("9999", authRecord.pinHash), false);

  // Admin can update driver PIN
  const newHash = hashDriverPin("5678");
  const updatedDriver = await db.updateDriverPinHash(authRecord.driver.id, newHash);
  assert.equal(updatedDriver?.has_pin, true);
  const rechecked = await db.getDriverAuthByPhone("919845011101");
  assert.equal(verifyDriverPin("5678", rechecked?.pinHash), true);
  assert.equal(verifyDriverPin("1234", rechecked?.pinHash), false);

  // Driver session token signs and verifies exact driver ID
  const token = signDriverToken(authRecord.driver.id);
  assert.equal(verifyDriverToken(token), authRecord.driver.id);
  assert.equal(verifyDriverToken(`${token}tamper`), null);

  // Public map driver sanitizer strips phone, wallet, and document URLs
  const publicMarker = sanitizeDriverForPublicMap(authRecord.driver);
  assert.equal("phone" in publicMarker, false);
  assert.equal("wallet_points" in publicMarker, false);
  assert.equal(publicMarker.auto_number, "KL-70-B-4412");

  // Customer phone is hidden from non-admin ride payloads and arrival ping works
  const { ride } = await createAndBroadcastRide(db, {
    customer_name: "Meera",
    customer_phone: "9876543210",
    pickup_address: "Kozhinjampara Bus Stand",
    pickup_lat: 10.7402,
    pickup_lng: 76.8346,
    drop_address: "Athani Hospital",
    drop_lat: 10.7458,
    drop_lng: 76.8148,
  });
  // Customer phone is hidden before accept, but visible to the winning driver after accept
  const sanitizedBeforeAccept = sanitizeRideForNonAdmin(ride);
  assert.equal(sanitizedBeforeAccept.customer_phone, "");
  const accepted = await handleAcceptRide(db, ride.id, authRecord.driver.id);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.ride?.customer_phone, "919876543210");

  const arrived = await db.markDriverArrived(ride.id, authRecord.driver.id);
  assert.ok(arrived?.driver_arrived_at);

  // Short stand QR code resolves cleanly
  assert.equal(getStandByCode("1")?.name, "Kozhinjampara Bus Stand");
  assert.equal(getStandByCode("2")?.name, "Athani Hospital");
});

test("Closest-first sequential dispatch escalates to next nearby driver on reject or timeout", async () => {
  const db = await setupFreshTestDb();
  const ramesh = await db.getDriverByPhone("919845011101");
  const suresh = await db.getDriverByPhone("919845011102");
  assert.ok(ramesh && suresh);

  const { ride, notifiedDrivers } = await createAndBroadcastRide(db, {
    customer_name: "Priya",
    customer_phone: "9876500001",
    pickup_address: "Kozhinjampara Bus Stand",
    pickup_lat: 10.7402,
    pickup_lng: 76.8346,
    drop_address: "Nattukal Junction",
    drop_lat: 10.7383,
    drop_lng: 76.8169,
  });

  // Only #1 closest (Ramesh at Kozhinjampara Stand) is alerted first; Suresh is not alerted yet
  assert.equal(notifiedDrivers.length, 1);
  assert.equal(ride.notified_driver_ids.includes(ramesh.id), true);
  assert.equal(ride.notified_driver_ids.includes(suresh.id), false);

  // When Ramesh rejects, escalating immediately notifies #2 closest (Suresh)
  const afterReject = await db.rejectRideByDriver(ride.id, ramesh.id);
  assert.ok(afterReject);
  assert.equal(afterReject.excluded_driver_ids.includes(ramesh.id), true);

  const escalated = await escalateRideToNextDriver(db, ride.id);
  assert.ok(escalated);
  assert.equal(escalated.status, "SEARCHING");
  assert.deepEqual(escalated.notified_driver_ids, [suresh.id]);
  assert.equal(escalated.excluded_driver_ids.includes(ramesh.id), true);

  // Timeout escalation moves Suresh out when no more candidates remain
  const timedOut = await escalateRideToNextDriver(db, ride.id, {
    onlyIfTimedOut: true,
    timeoutMs: 0,
  });
  assert.ok(timedOut);
  assert.deepEqual(timedOut.notified_driver_ids, []);
  assert.equal(timedOut.excluded_driver_ids.includes(suresh.id), true);
});

test("VAPID keys persist and driver push subscriptions save, list, and delete cleanly", async () => {
  const db = await setupFreshTestDb();
  const ramesh = await db.getDriverByPhone("919845011101");
  assert.ok(ramesh);

  const keys1 = await db.getOrCreateVapidKeys();
  const keys2 = await db.getOrCreateVapidKeys();
  assert.ok(keys1.publicKey.length > 20);
  assert.ok(keys1.privateKey.length > 20);
  assert.equal(keys1.publicKey, keys2.publicKey);
  assert.equal(keys1.privateKey, keys2.privateKey);

  const endpoint = "https://fcm.googleapis.com/fcm/send/test-endpoint-123";
  await db.saveDriverPushSubscription(ramesh.id, {
    endpoint,
    p256dh: "test-p256dh-key",
    auth: "test-auth-secret",
  });

  const subs = await db.listDriverPushSubscriptions([ramesh.id]);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].endpoint, endpoint);

  await db.deletePushSubscriptionByEndpoint(endpoint);
  const afterDelete = await db.listDriverPushSubscriptions([ramesh.id]);
  assert.equal(afterDelete.length, 0);

  // Admin can turn off customer fare display
  const initialSettings = await db.getSettings();
  assert.equal(initialSettings.show_fare_to_customer, true);
  const updatedSettings = await db.updateSettings({
    show_fare_to_customer: false,
  });
  assert.equal(updatedSettings.show_fare_to_customer, false);
});
