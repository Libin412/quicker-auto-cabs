import { NextResponse } from "next/server";
import { getAuthenticatedDriverId, isAdminAuthenticated } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";
import { createAndBroadcastRide } from "@/lib/services/dispatch";
import type { RideStatus } from "@/lib/types";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status")?.toUpperCase() as
    | RideStatus
    | undefined;
  const limit = Number(searchParams.get("limit") || 100);

  const isAdmin = await isAdminAuthenticated();
  const authedDriverId = await getAuthenticatedDriverId();

  if (!isAdmin && !authedDriverId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const db = await getDb();
  const rides = await db.listRides(statusParam, limit);

  if (isAdmin) {
    return NextResponse.json({ rides });
  }

  // Authenticated drivers see customer_phone ONLY for rides assigned to them (accepted);
  // SEARCHING broadcasts keep customer_phone hidden until accepted.
  const driverRides = rides
    .filter(
      (r) =>
        r.assigned_driver_id === authedDriverId ||
        (r.status === "SEARCHING" &&
          r.notified_driver_ids.includes(authedDriverId!))
    )
    .map((r) =>
      r.assigned_driver_id === authedDriverId ? r : sanitizeRideForNonAdmin(r)
    );

  return NextResponse.json({ rides: driverRides });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (
    !body ||
    !body.pickup_address ||
    !body.drop_address ||
    typeof body.pickup_lat !== "number" ||
    typeof body.pickup_lng !== "number" ||
    typeof body.drop_lat !== "number" ||
    typeof body.drop_lng !== "number"
  ) {
    return NextResponse.json(
      {
        error:
          "pickup_address/lat/lng and drop_address/lat/lng are required",
      },
      { status: 400 }
    );
  }

  const db = await getDb();
  const { ride, notifiedDrivers } = await createAndBroadcastRide(db, {
    customer_name:
      typeof body.customer_name === "string" && body.customer_name.trim()
        ? body.customer_name.trim()
        : "Customer",
    customer_phone:
      typeof body.customer_phone === "string" ? body.customer_phone.trim() : "",
    pickup_address: String(body.pickup_address),
    pickup_lat: body.pickup_lat,
    pickup_lng: body.pickup_lng,
    drop_address: String(body.drop_address),
    drop_lat: body.drop_lat,
    drop_lng: body.drop_lng,
    distance_km:
      typeof body.distance_km === "number" ? body.distance_km : undefined,
  });

  await db
    .recordAnalyticsEvent({
      event_type: "ride_booked",
      portal: "customer",
      touchpoint: String(body.pickup_address).slice(0, 80),
    })
    .catch(() => {});

  return NextResponse.json(
    {
      ride: sanitizeRideForNonAdmin(ride),
      notifiedCount: notifiedDrivers.length,
      notifiedDrivers: notifiedDrivers.map((d) => ({
        id: d.id,
        name: d.name,
        distance_km: d.distance_km,
      })),
    },
    { status: 201 }
  );
}
