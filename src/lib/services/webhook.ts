import type { DatabaseAdapter } from "../db/types";
import { publishRealtimeEvent } from "../events";
import { normalizePhone } from "../geo";
import { sanitizeDriverForPublicMap } from "../privacy";
import { sendDriverDutyMenuWhatsApp, sendWhatsAppText } from "../whatsapp";
import { handleAcceptRide } from "./dispatch";
import { handleDriverGoOffDuty, handleDriverGoOnDuty } from "./duty";

export interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        metadata?: {
          display_phone_number?: string;
          phone_number_id?: string;
        };
        contacts?: Array<{
          profile?: { name?: string };
          wa_id?: string;
        }>;
        messages?: Array<{
          from?: string;
          id?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
          button?: { payload?: string; text?: string };
          interactive?: {
            type?: string;
            button_reply?: { id?: string; title?: string };
            list_reply?: { id?: string; title?: string };
          };
          location?: {
            latitude?: number;
            longitude?: number;
            name?: string;
            address?: string;
          };
        }>;
      };
    }>;
  }>;
}

export interface WebhookProcessResult {
  processedMessages: number;
  actions: Array<{
    from: string;
    command: string;
    outcome: string;
  }>;
}

export async function processWhatsAppWebhookPayload(
  db: DatabaseAdapter,
  payload: MetaWebhookPayload
): Promise<WebhookProcessResult> {
  const actions: WebhookProcessResult["actions"] = [];
  let processedMessages = 0;

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const messages = change.value?.messages ?? [];
      for (const msg of messages) {
        if (!msg.from) continue;
        processedMessages++;
        const fromPhone = normalizePhone(msg.from);

        // Extract command from text, interactive button_reply, list_reply, or legacy button
        let rawCommand = "";
        if (msg.type === "text" && msg.text?.body) {
          rawCommand = msg.text.body.trim();
        } else if (msg.type === "interactive") {
          rawCommand =
            msg.interactive?.button_reply?.id ||
            msg.interactive?.list_reply?.id ||
            msg.interactive?.button_reply?.title ||
            "";
        } else if (msg.type === "button" && msg.button?.payload) {
          rawCommand = msg.button.payload;
        } else if (msg.type === "location" && msg.location) {
          rawCommand = `LOCATION:${msg.location.latitude},${msg.location.longitude}`;
        }

        const inboundLog = await db.insertWhatsAppLog({
          direction: "INBOUND",
          recipient_phone: fromPhone,
          message_type: msg.type || "unknown",
          content: rawCommand || `[${msg.type}]`,
          payload_json: msg as unknown as Record<string, unknown>,
        });

        publishRealtimeEvent({
          type: "whatsapp:logged",
          data: inboundLog,
        });

        const driver = await db.getDriverByPhone(fromPhone);
        if (!driver) {
          await sendWhatsAppText(
            db,
            fromPhone,
            "Namaste! This number is not registered as a Quicker Auto Cabs driver. Please contact Admin for onboarding."
          );
          actions.push({
            from: fromPhone,
            command: rawCommand,
            outcome: "UNREGISTERED_DRIVER",
          });
          continue;
        }

        // Location sharing over WhatsApp updates driver's live GPS
        if (msg.type === "location" && msg.location?.latitude != null && msg.location?.longitude != null) {
          const updatedLoc = await db.updateDriverLocation(
            driver.id,
            msg.location.latitude,
            msg.location.longitude
          );
          if (updatedLoc) {
            publishRealtimeEvent({
              type: "driver:location",
              targetDriverIds: [updatedLoc.id],
              data: sanitizeDriverForPublicMap(updatedLoc),
            });
          }
          await sendWhatsAppText(
            db,
            fromPhone,
            `📍 Location updated! You are ${driver.duty_status === "ON_DUTY" ? "ON-DUTY" : "OFF-DUTY"}.`
          );
          actions.push({
            from: fromPhone,
            command: rawCommand,
            outcome: "LOCATION_UPDATED",
          });
          continue;
        }

        const upper = rawCommand.trim().toUpperCase();

        // 1. Go On-Duty ("ON" or interactive button "GO_ON_DUTY")
        if (
          upper === "ON" ||
          upper === "GO_ON_DUTY" ||
          upper === "ON DUTY" ||
          upper === "ON_DUTY"
        ) {
          const dutyRes = await handleDriverGoOnDuty(db, driver.id, true);
          actions.push({
            from: fromPhone,
            command: rawCommand,
            outcome: dutyRes.ok
              ? `ON_DUTY_DEDUCTED_${dutyRes.deductedPoints}`
              : dutyRes.reason || "DUTY_FAILED",
          });
          continue;
        }

        // 2. Go Off-Duty ("OFF" or interactive button "GO_OFF_DUTY")
        if (
          upper === "OFF" ||
          upper === "GO_OFF_DUTY" ||
          upper === "OFF DUTY" ||
          upper === "OFF_DUTY"
        ) {
          await handleDriverGoOffDuty(db, driver.id, true);
          actions.push({
            from: fromPhone,
            command: rawCommand,
            outcome: "OFF_DUTY",
          });
          continue;
        }

        // 3. Accept Ride interactive button ("ACCEPT_RIDE:<rideId>")
        if (rawCommand.startsWith("ACCEPT_RIDE:")) {
          const rideId = rawCommand.slice("ACCEPT_RIDE:".length).trim();
          const acceptRes = await handleAcceptRide(db, rideId, driver.id);
          actions.push({
            from: fromPhone,
            command: rawCommand,
            outcome: acceptRes.ok
              ? "RIDE_ACCEPTED"
              : acceptRes.reason || "ACCEPT_FAILED",
          });
          continue;
        }

        // 4. Wallet / Status / Menu
        if (upper === "BALANCE" || upper === "STATUS" || upper === "MENU" || upper === "HI" || upper === "HELLO") {
          await sendDriverDutyMenuWhatsApp(db, driver);
          actions.push({
            from: fromPhone,
            command: rawCommand,
            outcome: "MENU_SENT",
          });
          continue;
        }

        // Default fallback menu
        await sendDriverDutyMenuWhatsApp(db, driver);
        actions.push({
          from: fromPhone,
          command: rawCommand,
          outcome: "FALLBACK_MENU_SENT",
        });
      }
    }
  }

  return { processedMessages, actions };
}
