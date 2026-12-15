import type { AnalyticsEventType, AnalyticsPortal } from "./types";

const VISITOR_KEY = "quicker_visitor_id";

function getOrCreateVisitorId(): string {
  if (typeof window === "undefined") return "";
  try {
    let id = window.localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `v_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

export function trackAnalyticsEvent(
  event_type: AnalyticsEventType,
  portal: AnalyticsPortal,
  touchpoint = ""
): void {
  if (typeof window === "undefined") return;
  const session_id = getOrCreateVisitorId();
  void fetch("/api/analytics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    body: JSON.stringify({
      event_type,
      portal,
      touchpoint,
      session_id,
    }),
  }).catch(() => {});
}

export function trackInstallOnce(portal: "customer" | "driver"): void {
  if (typeof window === "undefined") return;
  const flagKey = `quicker_installed_${portal}`;
  try {
    if (window.localStorage.getItem(flagKey) === "1") return;
    window.localStorage.setItem(flagKey, "1");
  } catch {
    // proceed even if localStorage blocked
  }
  trackAnalyticsEvent(
    portal === "customer" ? "customer_install" : "driver_install",
    portal,
    "pwa_install"
  );
}
