import { getAuthenticatedDriverId, isAdminAuthenticated } from "@/lib/auth";
import { subscribeRealtimeEvents, type RealtimeEventPayload } from "@/lib/events";
import { sanitizeRideForNonAdmin } from "@/lib/privacy";
import type { RideWithDriver } from "@/lib/types";

export const dynamic = "force-dynamic";

function sanitizeEventForNonAdmin(
  evt: RealtimeEventPayload
): RealtimeEventPayload {
  if (!evt.data || typeof evt.data !== "object") return evt;
  const record = evt.data as Record<string, unknown>;
  if (typeof record.customer_phone === "string") {
    return {
      ...evt,
      data: sanitizeRideForNonAdmin(evt.data as RideWithDriver),
    };
  }
  if (
    record.ride &&
    typeof record.ride === "object" &&
    typeof (record.ride as Record<string, unknown>).customer_phone === "string"
  ) {
    return {
      ...evt,
      data: {
        ...record,
        ride: sanitizeRideForNonAdmin(record.ride as RideWithDriver),
      },
    };
  }
  return evt;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const role = searchParams.get("role") || "admin";
  const rideId = searchParams.get("rideId");

  const isAdmin = await isAdminAuthenticated();
  const authedDriverId = await getAuthenticatedDriverId();

  if (role === "admin" && !isAdmin) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (role === "driver" && !authedDriverId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // stream closed
        }
      };

      send("connected", {
        role,
        rideId,
        driverId: role === "driver" ? authedDriverId : null,
        ok: true,
      });

      const unsubscribe = subscribeRealtimeEvents(
        (evt: RealtimeEventPayload) => {
          if (role === "customer") {
            if (evt.type === "driver:location") {
              send(evt.type, evt);
              return;
            }
            if (rideId && evt.targetRideId === rideId) {
              send(evt.type, sanitizeEventForNonAdmin(evt));
            }
            return;
          }
          if (role === "driver" && authedDriverId) {
            const targetedToDriver =
              evt.targetDriverIds?.includes(authedDriverId);
            const isDriverGlobalRideEvent =
              evt.type === "ride:accepted" ||
              evt.type === "ride:cancelled" ||
              evt.type === "ride:driver_arrived";
            if (!targetedToDriver && !isDriverGlobalRideEvent) return;

            const rideData =
              evt.data && typeof evt.data === "object"
                ? (evt.data as Partial<RideWithDriver>)
                : null;
            const isAssignedToThisDriver =
              rideData?.assigned_driver_id === authedDriverId;

            send(
              evt.type,
              isAssignedToThisDriver ? evt : sanitizeEventForNonAdmin(evt)
            );
            return;
          }
          send(evt.type, evt);
        }
      );

      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          // ignore
        }
      }, 20000);

      cleanup = () => {
        unsubscribe();
        if (heartbeat) clearInterval(heartbeat);
      };

      request.signal.addEventListener("abort", () => {
        cleanup?.();
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      cleanup?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
