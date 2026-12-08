import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  processWhatsAppWebhookPayload,
  type MetaWebhookPayload,
} from "@/lib/services/webhook";
import { verifyMetaWebhookSignature } from "@/lib/whatsapp";

/**
 * Meta WhatsApp Cloud API Webhook Verification (GET)
 * Meta calls: GET /api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const expectedToken =
    process.env.WHATSAPP_VERIFY_TOKEN || "quicker_auto_webhook_secret_2026";

  if (mode === "subscribe" && token === expectedToken && challenge) {
    return new Response(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return NextResponse.json(
    { error: "Webhook verification failed" },
    { status: 403 }
  );
}

/**
 * Meta WhatsApp Cloud API Webhook Event Handler (POST)
 * Handles 1-on-1 driver messages:
 *  - Text: "ON", "OFF", "STATUS", "BALANCE"
 *  - Interactive button replies: "GO_ON_DUTY", "GO_OFF_DUTY", "ACCEPT_RIDE:<rideId>"
 *  - Live location shares
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");

  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    return NextResponse.json(
      { error: "Invalid X-Hub-Signature-256" },
      { status: 401 }
    );
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as MetaWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const db = await getDb();
  const result = await processWhatsAppWebhookPayload(db, payload);

  return NextResponse.json({ status: "EVENT_RECEIVED", ...result });
}
