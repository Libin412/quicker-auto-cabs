"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  CheckCircle2,
  Coins,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Power,
  Radio,
  ShieldAlert,
  UserPlus,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { trackAnalyticsEvent, trackInstallOnce } from "@/lib/analytics-client";
import { getTodayIST, googleMapsPinLink, haversineDistanceKm } from "@/lib/geo";
import { STAND_PRESETS } from "@/lib/stands";
import type { Driver, RideWithDriver } from "@/lib/types";

interface DriverPortalClientProps {
  initialDriver: Driver | null;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function DriverPortalClient({
  initialDriver,
}: DriverPortalClientProps) {
  const [driver, setDriver] = useState<Driver | null>(initialDriver);

  // Login form state
  const [loginPhone, setLoginPhone] = useState("");
  const [loginPin, setLoginPin] = useState("");

  // Onboarding form state
  const [showRegister, setShowRegister] = useState(false);
  const [regName, setRegName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regAuto, setRegAuto] = useState("");
  const [regPin, setRegPin] = useState("");
  const [regDl, setRegDl] = useState("");
  const [regRc, setRegRc] = useState("");

  const [audioEnabled, setAudioEnabled] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [isStandalone, setIsStandalone] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [ringMuted, setRingMuted] = useState(false);
  const [liveGpsActive, setLiveGpsActive] = useState(false);

  const [pendingRideAlert, setPendingRideAlert] = useState<{
    ride: RideWithDriver;
    distanceKm?: number;
  } | null>(null);
  const [activeRide, setActiveRide] = useState<RideWithDriver | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    type: "info" | "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const visitTrackedRef = useRef(false);
  const lastGpsSentRef = useRef<{ lat: number; lng: number; at: number } | null>(
    null
  );

  useEffect(() => {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandalone(standalone);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      trackInstallOnce("driver");
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    if (!visitTrackedRef.current) {
      visitTrackedRef.current = true;
      trackAnalyticsEvent(
        "driver_visit",
        "driver",
        standalone ? "Installed App" : "Browser"
      );
      if (standalone) {
        trackAnalyticsEvent("driver_standalone_open", "driver", "pwa");
      }
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  // Multi-tone alert sound via Web Audio API
  const playLoudAlertSound = useCallback(() => {
    try {
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        navigator.vibrate([300, 150, 300, 150, 400]);
      }
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        ctx.resume();
      }

      const now = ctx.currentTime;
      const pulses = [0, 0.28, 0.56, 0.84];
      pulses.forEach((offset, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx % 2 === 0 ? "square" : "sawtooth";
        osc.frequency.setValueAtTime(idx % 2 === 0 ? 880 : 1174, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.35, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.24);
      });
    } catch {
      // ignore audio error if blocked
    }
  }, []);

  useEffect(() => {
    if (!pendingRideAlert || ringMuted) return;
    const timer = setInterval(() => {
      playLoudAlertSound();
    }, 3000);
    return () => clearInterval(timer);
  }, [pendingRideAlert, ringMuted, playLoudAlertSound]);

  useEffect(() => {
    if (pendingRideAlert && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [pendingRideAlert?.ride.id]);

  const subscribeToBackgroundPush = useCallback(async (): Promise<boolean> => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      return false;
    }
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const keyRes = await fetch("/api/driver/push", { cache: "no-store" });
        if (!keyRes.ok) return false;
        const { publicKey } = await keyRes.json();
        if (!publicKey) return false;
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
      }

      const saveRes = await fetch("/api/driver/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
      if (saveRes.ok) {
        setPushSubscribed(true);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  const enableAlerts = async () => {
    setAudioEnabled(true);
    playLoudAlertSound();
    let perm: NotificationPermission = "default";
    if (typeof window !== "undefined" && "Notification" in window) {
      perm = await Notification.requestPermission();
    }
    try {
      const nav = navigator as Navigator & {
        wakeLock?: {
          request: (type: "screen") => Promise<{ release: () => Promise<void> }>;
        };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
        setWakeLockActive(true);
      }
    } catch {
      // Wake lock optional
    }

    const pushOk = perm === "granted" ? await subscribeToBackgroundPush() : false;
    setStatusBanner({
      type: pushOk ? "success" : "info",
      text: pushOk
        ? "Sound & background notifications are now active."
        : "Sound alert turned on. Allow browser notifications to receive alerts when screen is off.",
    });
  };

  const handleInstallApp = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        trackInstallOnce("driver");
        setInstallPrompt(null);
        setShowInstallHelp(false);
      }
      return;
    }
    setShowInstallHelp((v) => !v);
  };

  const driverId = driver?.id || "";
  const isTrackingNeeded = Boolean(
    driver && (driver.duty_status === "ON_DUTY" || activeRide)
  );

  // Auto-enable continuous GPS tracking if geolocation permission is already granted
  useEffect(() => {
    if (!driverId || !isTrackingNeeded) {
      setLiveGpsActive(false);
      return;
    }
    if (
      typeof navigator !== "undefined" &&
      "permissions" in navigator &&
      typeof navigator.permissions.query === "function"
    ) {
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((perm) => {
          if (perm.state === "granted") {
            setLiveGpsActive(true);
          }
        })
        .catch(() => {});
    }
  }, [driverId, isTrackingNeeded]);

  // Continuous live GPS watch while ON_DUTY or on an active ride
  useEffect(() => {
    if (
      !driverId ||
      !isTrackingNeeded ||
      !liveGpsActive ||
      typeof navigator === "undefined" ||
      !("geolocation" in navigator)
    ) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const now = Date.now();
        const last = lastGpsSentRef.current;

        if (last) {
          const elapsedMs = now - last.at;
          if (elapsedMs < 5000) return;
          const movedKm = haversineDistanceKm(last.lat, last.lng, lat, lng);
          if (movedKm < 0.015 && elapsedMs < 20000) return;
        }

        lastGpsSentRef.current = { lat, lng, at: now };
        try {
          const res = await fetch(`/api/drivers/${driverId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ current_lat: lat, current_lng: lng }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.driver) setDriver(data.driver);
          }
        } catch {
          // ignore transient error
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setLiveGpsActive(false);
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [driverId, isTrackingNeeded, liveGpsActive]);

  const refreshDriverAndActiveRide = useCallback(async () => {
    if (!driverId) return;
    try {
      const [authRes, rRes] = await Promise.all([
        fetch("/api/driver/auth", { cache: "no-store" }),
        fetch("/api/rides?limit=25", { cache: "no-store" }),
      ]);
      if (authRes.ok) {
        const authData = await authRes.json();
        if (authData.driver) {
          setDriver(authData.driver);
        }
      }
      if (rRes.ok) {
        const rData = await rRes.json();
        const allRides: RideWithDriver[] = rData.rides || [];
        const mine = allRides.find(
          (r) => r.assigned_driver_id === driverId && r.status === "ACCEPTED"
        );
        setActiveRide(mine || null);

        const searchingForMe = allRides.find(
          (r) =>
            r.status === "SEARCHING" && r.notified_driver_ids.includes(driverId)
        );
        if (searchingForMe && !mine) {
          setPendingRideAlert((prev) =>
            prev?.ride.id === searchingForMe.id
              ? prev
              : { ride: searchingForMe }
          );
        } else {
          setPendingRideAlert(null);
        }
      }
    } catch {
      // ignore transient network error
    }
  }, [driverId]);

  useEffect(() => {
    if (!driverId) return;
    refreshDriverAndActiveRide();

    const es = new EventSource("/api/events/stream?role=driver");

    es.addEventListener("driver:updated", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const updated: Driver = evt.data;
        if (updated?.id === driverId) {
          setDriver(updated);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener("driver:location", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const loc = evt.data as Partial<Driver> | undefined;
        if (loc?.id === driverId) {
          setDriver((prev) =>
            prev
              ? {
                  ...prev,
                  current_lat:
                    loc.current_lat !== undefined
                      ? loc.current_lat
                      : prev.current_lat,
                  current_lng:
                    loc.current_lng !== undefined
                      ? loc.current_lng
                      : prev.current_lng,
                }
              : prev
          );
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener("driver:ride_alert", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const ride: RideWithDriver = evt.data?.ride;
        const dist = evt.data?.driverDistances?.[driverId];
        if (!ride) return;
        setRingMuted(false);
        setPendingRideAlert({ ride, distanceKm: dist });
        setStatusBanner({
          type: "info",
          text: "New ride request received.",
        });
        playLoudAlertSound();

        if (
          typeof window !== "undefined" &&
          "Notification" in window &&
          Notification.permission === "granted"
        ) {
          new Notification("New Quicker Auto Ride", {
            body: `Pickup: ${ride.pickup_address}`,
          });
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener("driver:ride_taken", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        setPendingRideAlert((prev) =>
          prev?.ride.id === evt.data?.rideId ? null : prev
        );
        setStatusBanner({
          type: "warning",
          text:
            evt.data?.reason === "TIMED_OUT"
              ? "Request timed out and moved to the next nearby driver."
              : "Ride already accepted by another driver.",
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener("ride:accepted", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const ride: RideWithDriver = evt.data;
        if (ride.assigned_driver_id === driverId) {
          setPendingRideAlert(null);
          setActiveRide(ride);
        } else {
          setPendingRideAlert((prev) =>
            prev?.ride.id === ride.id ? null : prev
          );
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener("ride:driver_arrived", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const ride: RideWithDriver = evt.data;
        if (ride.assigned_driver_id === driverId) {
          setActiveRide(ride);
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener("ride:cancelled", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const ride: RideWithDriver = evt.data;
        setPendingRideAlert((prev) =>
          prev?.ride.id === ride.id ? null : prev
        );
        setActiveRide((prev) => (prev?.id === ride.id ? null : prev));
        setStatusBanner({
          type: "warning",
          text: "Ride was cancelled by the customer.",
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener("ride:completed", (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const ride: RideWithDriver = evt.data;
        setActiveRide((prev) => {
          if (prev?.id !== ride.id) return prev;
          setStatusBanner({
            type: "success",
            text: "Trip completed. Ready for your next ride.",
          });
          return null;
        });
      } catch {
        // ignore
      }
    });

    const poll = setInterval(() => {
      refreshDriverAndActiveRide();
    }, 5000);

    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      subscribeToBackgroundPush();
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "PUSH_RIDE_ALERT") {
        refreshDriverAndActiveRide();
        playLoudAlertSound();
      }
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
    }

    return () => {
      es.close();
      clearInterval(poll);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      }
    };
  }, [
    driverId,
    playLoudAlertSound,
    refreshDriverAndActiveRide,
    subscribeToBackgroundPush,
  ]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/driver/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: loginPhone.trim(),
          pin: loginPin.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusBanner({
          type: "error",
          text: data.error || "Incorrect phone number or PIN.",
        });
        return;
      }
      setDriver(data.driver);
      setLoginPin("");
      setStatusBanner({
        type: "success",
        text: `Welcome back, ${data.driver.name}.`,
      });
    } catch {
      setStatusBanner({ type: "error", text: "Network error during login." });
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/driver/auth", { method: "DELETE" });
    setDriver(null);
    setPendingRideAlert(null);
    setActiveRide(null);
    setStatusBanner(null);
  };

  const handleRegisterDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/drivers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: regName,
          phone: regPhone,
          auto_number: regAuto,
          pin: regPin,
          license_url: regDl,
          rc_url: regRc,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusBanner({
          type: "error",
          text: data.error || "Registration failed.",
        });
        return;
      }
      setDriver(data.driver);
      setShowRegister(false);
      setRegName("");
      setRegPhone("");
      setRegAuto("");
      setRegPin("");
      setRegDl("");
      setRegRc("");
      setStatusBanner({
        type: "info",
        text: "Submitted for verification. Admin will approve your account shortly.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDutyToggle = async () => {
    if (!driver) return;
    setBusy(true);
    setStatusBanner(null);
    const action = driver.duty_status === "ON_DUTY" ? "OFF" : "ON";

    try {
      const res = await fetch(`/api/drivers/${driver.id}/duty`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (data.driver) {
        setDriver(data.driver);
      }
      if (res.ok && action === "ON") {
        setLiveGpsActive(true);
      } else if (action === "OFF") {
        setLiveGpsActive(false);
      }
      setStatusBanner({
        type: res.ok ? "success" : "error",
        text: data.message || data.error || "Duty status updated.",
      });
    } catch {
      setStatusBanner({ type: "error", text: "Network error toggling shift." });
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptRide = async (rideId: string) => {
    if (!driver) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/rides/${rideId}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driverId: driver.id }),
      });
      const data = await res.json();
      if (res.ok && data.ride) {
        setPendingRideAlert(null);
        setActiveRide(data.ride);
        setLiveGpsActive(true);
        setStatusBanner({
          type: "success",
          text: "Ride confirmed. Head to the pickup point.",
        });
      } else {
        setPendingRideAlert(null);
        setStatusBanner({
          type: "warning",
          text:
            data.reason === "ALREADY_TAKEN"
              ? "Ride already accepted by another driver."
              : data.error || "Could not accept ride.",
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRejectRide = async (rideId: string) => {
    setBusy(true);
    setRingMuted(true);
    try {
      await fetch(`/api/rides/${rideId}/reject`, {
        method: "POST",
      });
      setPendingRideAlert(null);
      setStatusBanner({
        type: "info",
        text: "Ride declined. Listening for next request.",
      });
    } catch {
      setPendingRideAlert(null);
    } finally {
      setBusy(false);
    }
  };

  const handleDriverArrived = async () => {
    if (!activeRide) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/rides/${activeRide.id}/arrived`, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok && data.ride) {
        setActiveRide(data.ride);
        setStatusBanner({
          type: "success",
          text: "Customer notified that you have arrived.",
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteRide = async () => {
    if (!activeRide) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/rides/${activeRide.id}/complete`, {
        method: "POST",
      });
      if (res.ok) {
        setActiveRide(null);
        setStatusBanner({
          type: "success",
          text: "Trip completed. Ready for your next ride.",
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateGps = () => {
    if (!driver || !("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        lastGpsSentRef.current = { lat, lng, at: Date.now() };
        const res = await fetch(`/api/drivers/${driver.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            current_lat: lat,
            current_lng: lng,
          }),
        });
        const data = await res.json();
        if (res.ok && data.driver) {
          setDriver(data.driver);
          setLiveGpsActive(true);
          setStatusBanner({
            type: "success",
            text: "Live GPS tracking active. Location updated.",
          });
        }
      },
      () => {
        setLiveGpsActive(false);
        setStatusBanner({
          type: "warning",
          text: "GPS permission blocked. Tap a stand below to set location.",
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSetStandLocation = async (
    label: string,
    lat: number,
    lng: number
  ) => {
    if (!driver) return;
    const res = await fetch(`/api/drivers/${driver.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ current_lat: lat, current_lng: lng }),
    });
    const data = await res.json();
    if (res.ok && data.driver) {
      setDriver(data.driver);
      setStatusBanner({
        type: "success",
        text: `Stand set to ${label}.`,
      });
    }
  };

  const todayIST = getTodayIST();

  return (
    <div className="min-h-screen bg-slate-100 pb-10 text-slate-900">
      {/* Clean Mobile Header */}
      <header className="sticky top-0 z-30 border-b border-yellow-500/20 bg-autoYellow-400 px-4 py-2.5 shadow-sm">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-sm font-black text-autoYellow-400 shadow-sm">
              Q
            </div>
            <div>
              <h1 className="text-base font-extrabold leading-tight tracking-tight text-slate-950">
                Quicker Driver
              </h1>
              <p className="text-[11px] font-medium text-slate-800">
                {driver
                  ? `${driver.name} • ${driver.auto_number}`
                  : "Driver Sign-In"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {driver && (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 rounded-lg bg-white/90 px-2.5 py-1.5 text-red-700 shadow-sm hover:bg-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
            <Link
              href="/"
              className="rounded-lg bg-slate-900/10 px-2.5 py-1.5 text-slate-950 hover:bg-slate-900/15"
            >
              Book
            </Link>
            <Link
              href="/admin"
              className="rounded-lg bg-slate-950 px-2.5 py-1.5 text-white hover:bg-slate-800"
            >
              Admin
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-lg space-y-3.5 px-3.5 pt-3.5">
        {!driver ? (
          /* LOGGED-OUT VIEW */
          <section className="space-y-3.5">
            <form
              onSubmit={handleLogin}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-autoYellow-400 text-slate-950">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">
                    Driver Login
                  </h2>
                  <p className="text-xs text-slate-500">
                    Sign in with your registered mobile and PIN
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700">
                    Mobile Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={loginPhone}
                    onChange={(e) => setLoginPhone(e.target.value)}
                    placeholder="10-digit mobile number"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">
                    Secret PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={loginPin}
                    onChange={(e) => setLoginPin(e.target.value)}
                    placeholder="4-digit PIN"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm tracking-widest text-slate-900 placeholder-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {statusBanner && (
                <div
                  className={`mt-3 rounded-xl border px-3 py-2.5 text-xs font-medium ${
                    statusBanner.type === "error"
                      ? "border-red-200 bg-red-50 text-red-700"
                      : "border-blue-200 bg-blue-50 text-blue-700"
                  }`}
                >
                  {statusBanner.text}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 py-3.5 text-sm font-bold text-autoYellow-400 shadow-sm hover:bg-slate-900 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                Sign In
              </button>

              <div className="mt-4 border-t border-slate-100 pt-3 text-center">
                <button
                  type="button"
                  onClick={() => setShowRegister((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-slate-950"
                >
                  <UserPlus className="h-3.5 w-3.5 text-amber-600" />
                  {showRegister
                    ? "Close Registration"
                    : "New Driver? Register Auto"}
                </button>
              </div>
            </form>

            {showRegister && (
              <form
                onSubmit={handleRegisterDriver}
                className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-sm"
              >
                <p className="text-sm font-bold text-slate-900">
                  Register New Driver
                </p>
                <input
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:bg-white focus:outline-none"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="10-digit Mobile"
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:bg-white focus:outline-none"
                  />
                  <input
                    required
                    value={regAuto}
                    onChange={(e) => setRegAuto(e.target.value)}
                    placeholder="Auto No (KL-70-B-1234)"
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:bg-white focus:outline-none"
                  />
                </div>
                <input
                  required
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  maxLength={6}
                  value={regPin}
                  onChange={(e) => setRegPin(e.target.value)}
                  placeholder="Create 4-digit PIN"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:bg-white focus:outline-none"
                />
                <input
                  value={regDl}
                  onChange={(e) => setRegDl(e.target.value)}
                  placeholder="Driving License link (optional)"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:bg-white focus:outline-none"
                />
                <input
                  value={regRc}
                  onChange={(e) => setRegRc(e.target.value)}
                  placeholder="RC Book link (optional)"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-autoYellow-400 py-3 text-sm font-bold text-slate-950 hover:bg-autoYellow-500"
                >
                  Submit Registration
                </button>
              </form>
            )}
          </section>
        ) : (
          /* LOGGED-IN VIEW */
          <>
            {/* 1. TOPMOST: Incoming Ride Alert Card */}
            {pendingRideAlert && (
              <section className="rounded-2xl border-2 border-amber-400 bg-white p-4 shadow-xl ring-4 ring-amber-300/25">
                <div className="flex items-center justify-between">
                  <span className="inline-flex animate-pulse items-center gap-1.5 rounded-full bg-autoYellow-400 px-3 py-1 text-xs font-extrabold text-slate-950">
                    <Bell className="h-3.5 w-3.5" />
                    New Ride Request
                  </span>
                  <span className="text-sm font-extrabold text-emerald-700">
                    {pendingRideAlert.ride.distance_km} km
                    {pendingRideAlert.ride.estimated_fare > 0 &&
                      ` • Est. ₹${pendingRideAlert.ride.estimated_fare}`}
                  </span>
                </div>

                <div className="mt-3 space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-sm">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" />
                    <div>
                      <p className="text-[11px] font-semibold text-slate-500">
                        Pickup
                      </p>
                      <p className="font-bold text-slate-900">
                        {pendingRideAlert.ride.pickup_address}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm bg-rose-500" />
                    <div>
                      <p className="text-[11px] font-semibold text-slate-500">
                        Drop
                      </p>
                      <p className="font-bold text-slate-900">
                        {pendingRideAlert.ride.drop_address}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-xs text-slate-600">
                    {pendingRideAlert.distanceKm != null ? (
                      <span>
                        Distance from you:{" "}
                        <strong className="text-slate-900">
                          {pendingRideAlert.distanceKm.toFixed(1)} km
                        </strong>
                      </span>
                    ) : (
                      <span>Nearby pickup</span>
                    )}
                    <a
                      href={googleMapsPinLink(
                        pendingRideAlert.ride.pickup_lat,
                        pendingRideAlert.ride.pickup_lng
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-blue-600 hover:underline"
                    >
                      Open Map <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                <div className="mt-3.5 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRejectRide(pendingRideAlert.ride.id)}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 py-3.5 text-sm font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" />
                    Decline
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAcceptRide(pendingRideAlert.ride.id)}
                    className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3.5 text-base font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-5 w-5" />
                    Accept Ride
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setRingMuted((m) => !m)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-50"
                >
                  <VolumeX className="h-3.5 w-3.5" />
                  {ringMuted ? "Unmute sound" : "Mute sound"}
                </button>
              </section>
            )}

            {/* 2. TOPMOST: Active Assigned Ride Card */}
            {activeRide && (
              <section className="rounded-2xl border border-emerald-300 bg-white p-4 shadow-md">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Active Ride
                  </span>
                  <span className="text-sm font-bold text-slate-700">
                    {activeRide.distance_km} km
                  </span>
                </div>

                <div className="mt-3 rounded-xl bg-slate-50 p-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11px] font-medium text-slate-500">
                        Customer
                      </p>
                      <p className="text-base font-extrabold text-slate-900">
                        {activeRide.customer_name || "Customer"}
                      </p>
                    </div>
                    {activeRide.customer_phone && (
                      <span className="text-xs font-bold text-emerald-700">
                        +{activeRide.customer_phone}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 space-y-2 border-t border-slate-200 pt-2.5 text-xs">
                    <div className="flex items-start gap-2">
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                      <span className="font-medium text-slate-800">
                        {activeRide.pickup_address}
                      </span>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-rose-500" />
                      <span className="text-slate-600">
                        {activeRide.drop_address}
                      </span>
                    </div>
                  </div>
                </div>

                <div
                  className={`mt-3 grid gap-2 ${
                    activeRide.customer_phone ? "grid-cols-2" : "grid-cols-1"
                  }`}
                >
                  {activeRide.customer_phone && (
                    <a
                      href={`tel:+${activeRide.customer_phone}`}
                      className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-3 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <Phone className="h-4 w-4" />
                      Call Customer
                    </a>
                  )}
                  <a
                    href={googleMapsPinLink(
                      activeRide.driver_arrived_at
                        ? activeRide.drop_lat
                        : activeRide.pickup_lat,
                      activeRide.driver_arrived_at
                        ? activeRide.drop_lng
                        : activeRide.pickup_lng
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-3 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    <Navigation className="h-4 w-4" />
                    {activeRide.driver_arrived_at
                      ? "Navigate Drop"
                      : "Navigate Pickup"}
                  </a>
                </div>

                <button
                  type="button"
                  disabled={busy || Boolean(activeRide.driver_arrived_at)}
                  onClick={handleDriverArrived}
                  className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-bold ${
                    activeRide.driver_arrived_at
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                  {activeRide.driver_arrived_at
                    ? "Arrival Sent to Customer"
                    : "I've Arrived at Pickup"}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCompleteRide}
                  className="mt-2.5 w-full rounded-xl bg-slate-950 py-3.5 text-sm font-bold text-autoYellow-400 hover:bg-slate-900"
                >
                  Complete Ride
                </button>
              </section>
            )}

            {statusBanner && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  statusBanner.type === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : statusBanner.type === "warning"
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : statusBanner.type === "error"
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-blue-200 bg-blue-50 text-blue-800"
                }`}
              >
                {statusBanner.text}
              </div>
            )}

            {/* 3. Online Listening Status */}
            {!pendingRideAlert &&
              !activeRide &&
              driver.duty_status === "ON_DUTY" && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs font-semibold text-emerald-800">
                  <div className="flex items-center gap-2">
                    <Radio className="h-4 w-4 animate-pulse text-emerald-600" />
                    <span>You are online and ready for nearby rides</span>
                  </div>
                  {liveGpsActive && (
                    <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                      Live GPS
                    </span>
                  )}
                </div>
              )}

            {/* 4. Driver Profile, Wallet & Controls */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-extrabold text-slate-900">
                      {driver.name}
                    </h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        driver.approval_status === "APPROVED"
                          ? "bg-emerald-50 text-emerald-700"
                          : driver.approval_status === "PENDING"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-red-50 text-red-700"
                      }`}
                    >
                      {driver.approval_status === "APPROVED"
                        ? "Verified"
                        : driver.approval_status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                    <span className="rounded bg-autoYellow-400 px-1.5 py-0.5 font-extrabold text-slate-950">
                      {driver.auto_number}
                    </span>
                    <span>+{driver.phone}</span>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 px-3 py-2 text-right">
                  <div className="flex items-center justify-end gap-1 text-[11px] text-slate-500">
                    <Coins className="h-3.5 w-3.5 text-amber-500" />
                    Balance
                  </div>
                  <div className="text-lg font-black text-slate-900">
                    {driver.wallet_points} pts
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <span className="text-slate-600">Daily Pass ({todayIST})</span>
                {driver.last_deduction_date === todayIST ? (
                  <span className="font-bold text-emerald-700">
                    Active Today
                  </span>
                ) : (
                  <span className="font-semibold text-amber-700">
                    15 pts on Go Online
                  </span>
                )}
              </div>

              {driver.approval_status !== "APPROVED" && (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" />
                  <span>
                    Account status is {driver.approval_status}. Admin approval is
                    required before going online.
                  </span>
                </div>
              )}

              {/* Primary Online / Offline Button */}
              <button
                type="button"
                disabled={busy || driver.approval_status !== "APPROVED"}
                onClick={handleDutyToggle}
                className={`mt-4 flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-base font-extrabold shadow-sm transition disabled:opacity-50 ${
                  driver.duty_status === "ON_DUTY"
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "bg-slate-950 text-autoYellow-400 hover:bg-slate-900"
                }`}
              >
                {busy ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Power className="h-5 w-5" />
                )}
                {driver.duty_status === "ON_DUTY"
                  ? "Online — Tap to Go Offline"
                  : "Offline — Tap to Go Online"}
              </button>

              {/* Sound & GPS Row */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={enableAlerts}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold ${
                    pushSubscribed || audioEnabled
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "animate-pulse border-amber-300 bg-amber-50 text-amber-900"
                  }`}
                >
                  <Volume2 className="h-4 w-4 shrink-0" />
                  {pushSubscribed
                    ? `Alerts On${wakeLockActive ? " • Awake" : ""}`
                    : audioEnabled
                    ? "Sound On"
                    : "Turn On Alerts"}
                </button>
                <button
                  type="button"
                  onClick={handleUpdateGps}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <MapPin className="h-4 w-4 text-emerald-600" />
                  Update GPS
                </button>
              </div>

              {!pushSubscribed && (
                <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  Tap <strong>Turn On Alerts</strong> once and allow
                  notifications so ride requests still ring when your screen is
                  off.
                </p>
              )}

              {!isStandalone && (
                <>
                  <button
                    type="button"
                    onClick={handleInstallApp}
                    className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Install Driver App
                  </button>
                  {showInstallHelp && (
                    <p className="mt-1.5 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      Open browser <strong>⋮</strong> menu (or Safari{" "}
                      <strong>Share</strong>) and tap{" "}
                      <strong>Add to Home screen</strong> /{" "}
                      <strong>Install app</strong>.
                    </p>
                  )}
                </>
              )}

              {/* Stand Selector */}
              <div className="mt-3.5 border-t border-slate-100 pt-3">
                <p className="mb-1.5 text-[11px] font-medium text-slate-500">
                  Quick Stand Location
                </p>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {STAND_PRESETS.map((st) => (
                    <button
                      key={st.code}
                      type="button"
                      onClick={() =>
                        handleSetStandLocation(st.shortLabel, st.lat, st.lng)
                      }
                      className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-100"
                    >
                      {st.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
