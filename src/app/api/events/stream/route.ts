import { subscribeRealtimeEvents, type RealtimeEventPayload } from "@/lib/events";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const role = searchParams.get("role") || "admin";
  const rideId = searchParams.get("rideId");
  const driverId = searchParams.get("driverId");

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

      send("connected", { role, rideId, driverId, ok: true });

      const unsubscribe = subscribeRealtimeEvents(
        (evt: RealtimeEventPayload) => {
          if (role === "customer" && rideId) {
            if (evt.targetRideId !== rideId) return;
          } else if (role === "driver" && driverId) {
            const targetedToDriver = evt.targetDriverIds?.includes(driverId);
            const isDriverGlobalRideEvent =
              evt.type === "ride:accepted" || evt.type === "ride:cancelled";
            if (!targetedToDriver && !isDriverGlobalRideEvent) return;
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
