import { NextResponse } from "next/server";
import { getAuthenticatedDriverId } from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function GET() {
  const authedDriverId = await getAuthenticatedDriverId();
  if (!authedDriverId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const db = await getDb();
  const keys = await db.getOrCreateVapidKeys();
  return NextResponse.json({ publicKey: keys.publicKey });
}

export async function POST(request: Request) {
  const authedDriverId = await getAuthenticatedDriverId();
  if (!authedDriverId) {
    return NextResponse.json(
      { error: "Driver login required to enable background push" },
      { status: 401 }
    );
  }

  const body = await request.json().catch(() => null);
  const sub = body?.subscription;
  const endpoint = String(sub?.endpoint || "").trim();
  const p256dh = String(sub?.keys?.p256dh || "").trim();
  const auth = String(sub?.keys?.auth || "").trim();

  if (!endpoint || !p256dh || !auth) {
    return NextResponse.json(
      { error: "Valid PushSubscription (endpoint, p256dh, auth) is required" },
      { status: 400 }
    );
  }

  const db = await getDb();
  await db.saveDriverPushSubscription(authedDriverId, {
    endpoint,
    p256dh,
    auth,
  });
  await db
    .recordAnalyticsEvent({
      event_type: "driver_push_enabled",
      portal: "driver",
      session_id: authedDriverId,
    })
    .catch(() => {});

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const authedDriverId = await getAuthenticatedDriverId();
  if (!authedDriverId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const endpoint = String(body?.endpoint || "").trim();
  if (endpoint) {
    const db = await getDb();
    await db.deletePushSubscriptionByEndpoint(endpoint);
  }
  return NextResponse.json({ ok: true });
}
