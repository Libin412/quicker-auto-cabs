import { EventEmitter } from "node:events";

export type RealtimeEventType =
  | "ride:created"
  | "ride:searching"
  | "ride:accepted"
  | "ride:driver_arrived"
  | "ride:cancelled"
  | "ride:completed"
  | "driver:updated"
  | "driver:location"
  | "driver:ride_alert"
  | "driver:ride_taken"
  | "whatsapp:logged";

export interface RealtimeEventPayload {
  type: RealtimeEventType;
  targetRideId?: string;
  targetDriverIds?: string[];
  data: unknown;
  timestamp: string;
}

const globalForEvents = globalThis as unknown as {
  __quickerAutoEmitter?: EventEmitter;
};

function getEmitter(): EventEmitter {
  if (!globalForEvents.__quickerAutoEmitter) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    globalForEvents.__quickerAutoEmitter = emitter;
  }
  return globalForEvents.__quickerAutoEmitter;
}

export function publishRealtimeEvent(
  event: Omit<RealtimeEventPayload, "timestamp">
): void {
  const fullEvent: RealtimeEventPayload = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  getEmitter().emit("event", fullEvent);
}

export function subscribeRealtimeEvents(
  listener: (event: RealtimeEventPayload) => void
): () => void {
  const emitter = getEmitter();
  emitter.on("event", listener);
  return () => {
    emitter.off("event", listener);
  };
}
