import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { createAndBroadcastRide } from "@/lib/services/dispatch";
import type { RideStatus } from "@/lib/types";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status")?.toUpperCase() as
    | RideStatus
    | undefined;
  const limit = Number(searchParams.get("limit") || 100);

  const db = await getDb();
  const rides = await db.listRides(statusParam, limit);
  return NextResponse.json({ rides });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (
    !body ||
    !body.customer_name ||
    !body.customer_phone ||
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
          "customer_name, customer_phone, pickup_address/lat/lng, and drop_address/lat/lng are required",
      },
      { status: 400 }
    );
  }

  const db = await getDb();
  const { ride, notifiedDrivers } = await createAndBroadcastRide(db, {
    customer_name: String(body.customer_name),
    customer_phone: String(body.customer_phone),
    pickup_address: String(body.pickup_address),
    pickup_lat: body.pickup_lat,
    pickup_lng: body.pickup_lng,
    drop_address: String(body.drop_address),
    drop_lat: body.drop_lat,
    drop_lng: body.drop_lng,
    distance_km:
      typeof body.distance_km === "number" ? body.distance_km : undefined,
  });

  return NextResponse.json(
    {
      ride,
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
