import crypto from "node:crypto";
import type { DatabaseAdapter } from "./db/types";
import { publishRealtimeEvent } from "./events";
import { googleMapsPinLink, normalizePhone } from "./geo";
import type { Driver, RideWithDriver } from "./types";

export interface WhatsAppButton {
  id: string;
  title: string;
}

function isMockMode(): boolean {
  const token = process.env.WHATSAPP_ACCESS_TOKEN || "";
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  if (process.env.WHATSAPP_MOCK_MODE === "true") return true;
  if (!token || token.startsWith("mock") || token.includes("xxxx")) return true;
  if (!phoneId || phoneId.startsWith("mock") || phoneId === "123456789012345") {
    return true;
  }
  return false;
}

export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): boolean {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) {
    // Allow local testing when WHATSAPP_APP_SECRET is not configured
    return true;
  }
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const provided = signatureHeader.slice("sha256=".length);
  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");

  try {
    return crypto.timingSafeEqual(
      Buffer.from(provided, "hex"),
      Buffer.from(expected, "hex")
    );
  } catch {
    return false;
  }
}

async function dispatchWhatsAppGraphApi(
  db: DatabaseAdapter,
  recipientPhone: string,
  messageType: string,
  summaryText: string,
  payload: Record<string, unknown>
): Promise<{ sent: boolean; mocked: boolean; error?: string }> {
  const to = normalizePhone(recipientPhone);
  const mocked = isMockMode();

  const logEntry = await db.insertWhatsAppLog({
    direction: "OUTBOUND",
    recipient_phone: to,
    message_type: messageType,
    content: summaryText,
    payload_json: { ...payload, mocked },
  });

  publishRealtimeEvent({
    type: "whatsapp:logged",
    data: logEntry,
  });

  if (mocked) {
    return { sent: true, mocked: true };
  }

  const version = process.env.WHATSAPP_API_VERSION || "v21.0";
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID!;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN!;

  try {
    const res = await fetch(
      `https://graph.facebook.com/${version}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      console.error("[WhatsApp Cloud API Error]", res.status, errText);
      return { sent: false, mocked: false, error: errText };
    }
    return { sent: true, mocked: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network error";
    console.error("[WhatsApp Cloud API Exception]", message);
    return { sent: false, mocked: false, error: message };
  }
}

export async function sendWhatsAppText(
  db: DatabaseAdapter,
  toPhone: string,
  body: string
) {
  const to = normalizePhone(toPhone);
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: {
      preview_url: true,
      body,
    },
  };
  return dispatchWhatsAppGraphApi(db, to, "text", body, payload);
}

export async function sendWhatsAppButtons(
  db: DatabaseAdapter,
  toPhone: string,
  headerText: string,
  bodyText: string,
  footerText: string,
  buttons: WhatsAppButton[]
) {
  const to = normalizePhone(toPhone);
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "interactive",
    interactive: {
      type: "button",
      header: { type: "text", text: headerText.slice(0, 60) },
      body: { text: bodyText.slice(0, 1024) },
      footer: { text: footerText.slice(0, 60) },
      action: {
        buttons: buttons.slice(0, 3).map((b) => ({
          type: "reply",
          reply: {
            id: b.id,
            title: b.title.slice(0, 20),
          },
        })),
      },
    },
  };
  return dispatchWhatsAppGraphApi(
    db,
    to,
    "interactive_button",
    `${headerText}\n${bodyText}`,
    payload
  );
}

export async function sendDriverRideAlertWhatsApp(
  db: DatabaseAdapter,
  driver: Driver,
  ride: RideWithDriver,
  distanceToPickupKm: number
) {
  const mapsLink = googleMapsPinLink(ride.pickup_lat, ride.pickup_lng);
  const body = [
    `📍 *Pickup:* ${ride.pickup_address} (${distanceToPickupKm.toFixed(1)} km away)`,
    `🗺️ *Map:* ${mapsLink}`,
    `🏁 *Drop:* ${ride.drop_address}`,
    `📏 *Trip Distance:* ${ride.distance_km.toFixed(1)} km | *Est. Fare:* ₹${ride.estimated_fare}`,
  ].join("\n");

  return sendWhatsAppButtons(
    db,
    driver.phone,
    "🛺 New Auto Ride Request!",
    body,
    "First driver to accept locks the ride",
    [{ id: `ACCEPT_RIDE:${ride.id}`, title: "✅ Accept Ride" }]
  );
}

export async function sendWinningDriverDetailsWhatsApp(
  db: DatabaseAdapter,
  driver: Driver,
  ride: RideWithDriver
) {
  const mapsLink = googleMapsPinLink(ride.pickup_lat, ride.pickup_lng);
  const body = [
    `✅ *Ride Confirmed! You got the booking.*`,
    `👤 *Customer:* ${ride.customer_name || "Customer"}`,
    ...(ride.customer_phone
      ? [`📞 *Call Customer:* +${ride.customer_phone}`]
      : []),
    `📍 *Exact Pickup:* ${ride.pickup_address}`,
    `🗺️ *Pickup Pin:* ${mapsLink}`,
    `🏁 *Drop:* ${ride.drop_address}`,
    `💰 *Est. Fare:* ₹${ride.estimated_fare} (${ride.distance_km.toFixed(1)} km)`,
  ].join("\n");

  return sendWhatsAppText(db, driver.phone, body);
}

export async function sendCustomerConfirmationWhatsApp(
  db: DatabaseAdapter,
  ride: RideWithDriver,
  driver: Driver
) {
  if (!ride.customer_phone) {
    return { sent: false, mocked: false, error: "No customer phone" };
  }
  const body = [
    `🛺 *Quicker Auto Cabs — Auto Confirmed!*`,
    `Namaste ${ride.customer_name || "Customer"}, your auto is on the way!`,
    ``,
    `👨‍✈️ *Driver:* ${driver.name}`,
    `🔢 *Auto No:* ${driver.auto_number}`,
    `📞 *Driver Phone:* +${driver.phone}`,
    `📍 *Pickup:* ${ride.pickup_address}`,
    `💰 *Est. Fare:* ₹${ride.estimated_fare}`,
  ].join("\n");

  return sendWhatsAppText(db, ride.customer_phone, body);
}

export async function sendRideTakenAlertWhatsApp(
  db: DatabaseAdapter,
  driverPhone: string
) {
  return sendWhatsAppText(
    db,
    driverPhone,
    "⚠️ Ride already taken by another driver."
  );
}

export async function sendDriverDutyMenuWhatsApp(
  db: DatabaseAdapter,
  driver: Driver
) {
  const statusLabel =
    driver.duty_status === "ON_DUTY" ? "🟢 ON-DUTY" : "🔴 OFF-DUTY";
  return sendWhatsAppButtons(
    db,
    driver.phone,
    "Quicker Auto Cabs — Shift Control",
    `Hi ${driver.name} (${driver.auto_number})\nStatus: ${statusLabel}\nWallet Balance: ${driver.wallet_points} pts`,
    "1 Point = ₹1 | ₹15/day unlimited rides",
    [
      { id: "GO_ON_DUTY", title: "🟢 Go On-Duty" },
      { id: "GO_OFF_DUTY", title: "🔴 Go Off-Duty" },
    ]
  );
}
