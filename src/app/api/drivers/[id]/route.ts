import { NextResponse } from "next/server";
import {
  getAuthenticatedDriverId,
  hashDriverPin,
  isAdminAuthenticated,
  isValidDriverPin,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import { publishRealtimeEvent } from "@/lib/events";
import { sanitizeDriverForPublicMap } from "@/lib/privacy";
import type { ApprovalStatus } from "@/lib/types";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const isAdmin = await isAdminAuthenticated();
  const authedDriverId = await getAuthenticatedDriverId();
  if (!isAdmin && authedDriverId !== id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = await getDb();
  const driver = await db.getDriverById(id);
  if (!driver) {
    return NextResponse.json({ error: "Driver not found" }, { status: 404 });
  }
  return NextResponse.json({ driver });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const isAdmin = await isAdminAuthenticated();
  const authedDriverId = await getAuthenticatedDriverId();
  if (!isAdmin && authedDriverId !== id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const db = await getDb();
  let updated = await db.getDriverById(id);
  if (!updated) {
    return NextResponse.json({ error: "Driver not found" }, { status: 404 });
  }

  let profileChanged = false;
  let locationChanged = false;

  if (body.approval_status) {
    if (!isAdmin) {
      return NextResponse.json(
        { error: "Admin authentication required to approve/reject drivers" },
        { status: 401 }
      );
    }
    const status = String(body.approval_status).toUpperCase() as ApprovalStatus;
    if (!["PENDING", "APPROVED", "REJECTED"].includes(status)) {
      return NextResponse.json(
        { error: "Invalid approval_status" },
        { status: 400 }
      );
    }
    updated = await db.updateDriverApproval(id, status);
    profileChanged = true;
  }

  if (body.pin !== undefined) {
    if (!isAdmin) {
      return NextResponse.json(
        { error: "Admin authentication required to reset driver PIN" },
        { status: 401 }
      );
    }
    const pin = String(body.pin || "").trim();
    if (!isValidDriverPin(pin)) {
      return NextResponse.json(
        { error: "PIN must be 4 to 6 digits" },
        { status: 400 }
      );
    }
    updated = await db.updateDriverPinHash(id, hashDriverPin(pin));
    profileChanged = true;
  }

  if (
    typeof body.license_url === "string" ||
    typeof body.rc_url === "string"
  ) {
    updated = await db.updateDriverDocuments(
      id,
      typeof body.license_url === "string"
        ? body.license_url
        : updated?.license_url ?? "",
      typeof body.rc_url === "string" ? body.rc_url : updated?.rc_url ?? ""
    );
    profileChanged = true;
  }

  if (
    typeof body.current_lat === "number" &&
    typeof body.current_lng === "number"
  ) {
    updated = await db.updateDriverLocation(
      id,
      body.current_lat,
      body.current_lng,
      body.fcm_token
    );
    locationChanged = true;
  }

  if (updated) {
    if (profileChanged) {
      publishRealtimeEvent({
        type: "driver:updated",
        targetDriverIds: [updated.id],
        data: updated,
      });
    }
    if (profileChanged || locationChanged) {
      publishRealtimeEvent({
        type: "driver:location",
        targetDriverIds: [updated.id],
        data: sanitizeDriverForPublicMap(updated),
      });
    }
  }

  return NextResponse.json({ driver: updated });
}
