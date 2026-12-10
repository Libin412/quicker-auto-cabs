"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Coins,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Power,
  ShieldAlert,
  UserPlus,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { getTodayIST, googleMapsPinLink } from "@/lib/geo";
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
  const [notifPermission, setNotifPermission] = useState<string>("default");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [ringMuted, setRingMuted] = useState(false);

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

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setNotifPermission(Notification.permission);
    }
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
    };
  }, []);

  // Synthesize a loud, unmistakable multi-tone auto alert via Web Audio API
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

  // Repeat loud siren every 3s while an incoming ride alert is waiting
  useEffect(() => {
    if (!pendingRideAlert || ringMuted) return;
    const timer = setInterval(() => {
      playLoudAlertSound();
    }, 3000);
    return () => clearInterval(timer);
  }, [pendingRideAlert, ringMuted, playLoudAlertSound]);

  // Auto-scroll to top immediately when a new ride alert pops in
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
      setNotifPermission(perm);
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
      // Wake lock optional on unsupported browsers
    }

    const pushOk = perm === "granted" ? await subscribeToBackgroundPush() : false;
    setStatusBanner({
      type: pushOk ? "success" : "info",
      text: pushOk
        ? "Background Push + Siren Active! You will get alerts even when screen is off or browser is closed."
        : "Audio Siren enabled! Allow browser Notifications to also receive alerts when screen is off.",
    });
  };

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setInstallPrompt(null);
    }
  };

  const driverId = driver?.id || "";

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
          text: "New Ride Request! Accept or Reject below.",
        });
        playLoudAlertSound();

        if (
          typeof window !== "undefined" &&
          "Notification" in window &&
          Notification.permission === "granted"
        ) {
          new Notification("🛺 New Quicker Auto Ride!", {
            body: `Pickup: ${ride.pickup_address} • Est. ₹${ride.estimated_fare}`,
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
              ? "Ride offer timed out (20s) — sent to the next nearby auto."
              : "Ride already accepted by another nearby driver.",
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

    // Lightweight 5s poll fallback in case proxy buffers SSE
    const poll = setInterval(() => {
      refreshDriverAndActiveRide();
    }, 5000);

    // Sync Service Worker push subscription if permission is already granted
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
          text: data.error || "Login failed. Check your phone number and PIN.",
        });
        return;
      }
      setDriver(data.driver);
      setLoginPin("");
      setStatusBanner({
        type: "success",
        text: `Signed in securely as ${data.driver.name}`,
      });
    } catch {
      setStatusBanner({ type: "error", text: "Network error during login" });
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
          text: data.error || "Registration failed",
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
        text: "Registration submitted! Status is PENDING until Admin approves your DL & RC.",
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
      setStatusBanner({
        type: res.ok ? "success" : "error",
        text: data.message || data.error || "Status updated",
      });
    } catch {
      setStatusBanner({ type: "error", text: "Network error toggling shift" });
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
        setStatusBanner({
          type: "success",
          text: "Ride locked! Call customer or navigate to pickup.",
        });
      } else {
        setPendingRideAlert(null);
        setStatusBanner({
          type: "warning",
          text:
            data.reason === "ALREADY_TAKEN"
              ? "Ride already taken by another driver."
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
        text: "Ride declined. Listening for other nearby requests.",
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
          text: "Customer notified that your auto has arrived at pickup!",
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
          text: "Ride marked completed! Ready for next booking.",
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
        const res = await fetch(`/api/drivers/${driver.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            current_lat: pos.coords.latitude,
            current_lng: pos.coords.longitude,
          }),
        });
        const data = await res.json();
        if (res.ok && data.driver) {
          setDriver(data.driver);
          setStatusBanner({
            type: "success",
            text: `GPS updated (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`,
          });
        }
      },
      () => {
        setStatusBanner({
          type: "warning",
          text: "Browser GPS blocked. Using registered stand coordinates.",
        });
      }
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
        text: `Stand updated to ${label} (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      });
    }
  };

  const todayIST = getTodayIST();

  return (
    <div className="min-h-screen bg-slate-50 pb-12 text-slate-900">
      {/* Bright Yellow Top Bar matching Customer & Admin branding */}
      <header className="sticky top-0 z-30 border-b border-yellow-500/30 bg-autoYellow-400 px-4 py-3 shadow-sm">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-2xl">🛺</span>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-slate-950">
                Quicker Auto — Driver Portal
              </h1>
              <p className="text-[11px] font-semibold text-slate-800">
                {driver
                  ? `${driver.name} • ${driver.auto_number}`
                  : "Verified Driver Sign-In"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {driver && (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-white shadow-sm hover:bg-red-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                Log Out
              </button>
            )}
            <Link
              href="/"
              className="rounded-lg bg-slate-900/10 px-2.5 py-1.5 text-slate-900 hover:bg-slate-900/20"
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

      <main className="mx-auto max-w-xl space-y-4 px-4 pt-4">
        {/* LOGGED-OUT VIEW: Clean Light Driver Sign-In + Self-Registration */}
        {!driver ? (
          <section className="space-y-4">
            <form
              onSubmit={handleLogin}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-autoYellow-400 text-slate-950 shadow-sm">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">
                    Driver Login
                  </h2>
                  <p className="text-xs text-slate-500">
                    Enter your registered phone &amp; 4-digit secret PIN
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Registered Mobile Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={loginPhone}
                    onChange={(e) => setLoginPhone(e.target.value)}
                    placeholder="10-digit mobile (e.g. 9845011101)"
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    4-Digit Secret PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={loginPin}
                    onChange={(e) => setLoginPin(e.target.value)}
                    placeholder="•••• (Ask Admin if you don't have a PIN yet)"
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm tracking-widest text-slate-900 placeholder-slate-400 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              {statusBanner && (
                <div
                  className={`mt-3 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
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
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 py-3.5 text-sm font-extrabold text-autoYellow-400 shadow-sm hover:bg-slate-900 disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                Log In to My Driver Account
              </button>

              <div className="mt-4 border-t border-slate-100 pt-3 text-center">
                <button
                  type="button"
                  onClick={() => setShowRegister((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-slate-950 hover:underline"
                >
                  <UserPlus className="h-3.5 w-3.5 text-amber-600" />
                  {showRegister
                    ? "Hide Registration Form"
                    : "New Driver? Register Your Auto Here"}
                </button>
              </div>
            </form>

            {showRegister && (
              <form
                onSubmit={handleRegisterDriver}
                className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-xs shadow-sm"
              >
                <p className="text-sm font-extrabold text-slate-900">
                  Driver Self-Onboarding (Requires Admin Approval)
                </p>
                <input
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Full Name"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="10-digit WhatsApp No"
                    className="rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900"
                  />
                  <input
                    required
                    value={regAuto}
                    onChange={(e) => setRegAuto(e.target.value)}
                    placeholder="Auto No (KL-70-B-1234)"
                    className="rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900"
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
                  placeholder="Create 4-digit Secret PIN (keep private!)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900"
                />
                <input
                  value={regDl}
                  onChange={(e) => setRegDl(e.target.value)}
                  placeholder="Driving License URL (optional)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900"
                />
                <input
                  value={regRc}
                  onChange={(e) => setRegRc(e.target.value)}
                  placeholder="RC Book URL (optional)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-slate-900"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-autoYellow-400 py-3 text-sm font-extrabold text-slate-950 hover:bg-autoYellow-500"
                >
                  Submit for Verification
                </button>
              </form>
            )}
          </section>
        ) : (
          /* LOGGED-IN VIEW: URGENT ALERTS & ACTIVE RIDE ALWAYS AT TOP */
          <>
            {/* 1. TOPMOST: Incoming Ride Alert Card (Accept / Reject / Silence) */}
            {pendingRideAlert && (
              <section className="rounded-2xl border-2 border-amber-400 bg-white p-5 shadow-xl ring-4 ring-amber-300/30">
                <div className="flex items-center justify-between">
                  <span className="inline-flex animate-pulse items-center gap-1.5 rounded-full bg-autoYellow-400 px-3 py-1 text-xs font-black text-slate-950">
                    <Bell className="h-3.5 w-3.5" />
                    NEW RIDE REQUEST
                  </span>
                  <span className="text-xl font-black text-green-700">
                    ₹{pendingRideAlert.ride.estimated_fare}
                  </span>
                </div>

                <div className="mt-3.5 space-y-2.5 rounded-xl bg-slate-50 p-3.5 text-sm">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 text-green-600">📍</span>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Pickup Area
                      </p>
                      <p className="font-bold text-slate-900">
                        {pendingRideAlert.ride.pickup_address}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 text-red-500">🏁</span>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        Drop Area
                      </p>
                      <p className="font-bold text-slate-900">
                        {pendingRideAlert.ride.drop_address}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-xs text-slate-700">
                    <span>
                      Trip:{" "}
                      <strong>{pendingRideAlert.ride.distance_km} km</strong>
                    </span>
                    {pendingRideAlert.distanceKm != null && (
                      <span>
                        Pickup:{" "}
                        <strong>
                          {pendingRideAlert.distanceKm.toFixed(1)} km away
                        </strong>
                      </span>
                    )}
                    <a
                      href={googleMapsPinLink(
                        pendingRideAlert.ride.pickup_lat,
                        pendingRideAlert.ride.pickup_lng
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-blue-600 underline"
                    >
                      Maps <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                {/* Primary Accept & Reject Controls */}
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRejectRide(pendingRideAlert.ride.id)}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 py-3.5 text-sm font-extrabold text-red-700 hover:bg-red-100 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" />
                    Reject
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAcceptRide(pendingRideAlert.ride.id)}
                    className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-green-600 py-3.5 text-base font-black text-white shadow-md hover:bg-green-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-5 w-5" />
                    ACCEPT RIDE
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setRingMuted((m) => !m)}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  <VolumeX className="h-3.5 w-3.5 text-amber-600" />
                  {ringMuted ? "Unmute Siren" : "Silence Siren Sound"}
                </button>
              </section>
            )}

            {/* 2. TOPMOST: Active Assigned Ride Card */}
            {activeRide && (
              <section className="rounded-2xl border-2 border-green-500 bg-white p-5 shadow-md">
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-extrabold text-green-800">
                    ACTIVE RIDE — PICKUP CUSTOMER
                  </span>
                  <span className="text-lg font-black text-green-700">
                    ₹{activeRide.estimated_fare}
                  </span>
                </div>

                <div className="mt-3.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Customer
                  </p>
                  <p className="text-lg font-extrabold text-slate-900">
                    {activeRide.customer_name}
                  </p>
                  {activeRide.customer_phone && (
                    <p className="mt-0.5 text-sm font-bold text-green-700">
                      +{activeRide.customer_phone}
                    </p>
                  )}
                  <p className="mt-2 text-xs font-medium text-slate-700">
                    📍 {activeRide.pickup_address}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    🏁 {activeRide.drop_address} ({activeRide.distance_km} km)
                  </p>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <a
                    href={`tel:+${activeRide.customer_phone}`}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-green-600 py-3 text-xs font-bold text-white shadow-sm hover:bg-green-700"
                  >
                    <Phone className="h-4 w-4" />
                    Call Customer
                  </a>
                  <a
                    href={googleMapsPinLink(
                      activeRide.pickup_lat,
                      activeRide.pickup_lng
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-3 text-xs font-bold text-white shadow-sm hover:bg-blue-700"
                  >
                    <Navigation className="h-4 w-4" />
                    Navigate Pickup
                  </a>
                </div>

                <button
                  type="button"
                  disabled={busy || Boolean(activeRide.driver_arrived_at)}
                  onClick={handleDriverArrived}
                  className={`mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-bold ${
                    activeRide.driver_arrived_at
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-emerald-300 bg-emerald-50/60 text-emerald-800 hover:bg-emerald-100"
                  }`}
                >
                  <Bell className="h-4 w-4" />
                  {activeRide.driver_arrived_at
                    ? "✓ Customer Notified: You Arrived"
                    : "📍 Tap: I've Reached Pickup"}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCompleteRide}
                  className="mt-2.5 w-full rounded-xl bg-slate-950 py-3.5 text-sm font-extrabold text-autoYellow-400 shadow-sm hover:bg-slate-900"
                >
                  🏁 Mark Ride Completed
                </button>
              </section>
            )}

            {statusBanner && (
              <div
                className={`rounded-xl border px-4 py-3 text-xs font-semibold ${
                  statusBanner.type === "success"
                    ? "border-green-200 bg-green-50 text-green-800"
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

            {/* 3. Listening Indicator when On-Duty */}
            {!pendingRideAlert &&
              !activeRide &&
              driver.duty_status === "ON_DUTY" && (
                <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed border-green-300 bg-green-50 p-4 text-center text-xs font-semibold text-green-800">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  <span>
                    On-Duty &amp; Listening — nearby ride requests will pop up
                    right here at the top!
                  </span>
                </div>
              )}

            {/* 4. Wallet, Duty Toggle & GPS Card */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-extrabold text-slate-900">
                      {driver.name}
                    </h2>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        driver.approval_status === "APPROVED"
                          ? "bg-green-100 text-green-800"
                          : driver.approval_status === "PENDING"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      {driver.approval_status}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">
                    <span className="rounded bg-autoYellow-400 px-1.5 py-0.5 font-black text-slate-950">
                      {driver.auto_number}
                    </span>{" "}
                    • +{driver.phone}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-right">
                  <div className="flex items-center justify-end gap-1 text-[11px] font-semibold text-slate-500">
                    <Coins className="h-3.5 w-3.5 text-amber-500" />
                    Wallet (1 Pt = ₹1)
                  </div>
                  <div className="text-xl font-black text-slate-900">
                    {driver.wallet_points} pts
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <span className="font-medium text-slate-600">
                  Daily Pass ({todayIST}):
                </span>
                {driver.last_deduction_date === todayIST ? (
                  <span className="font-bold text-green-700">
                    ✓ Active Today (₹0 extra per ride)
                  </span>
                ) : (
                  <span className="font-semibold text-amber-700">
                    15 pts deducted on first On-Duty
                  </span>
                )}
              </div>

              {driver.approval_status !== "APPROVED" && (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-red-600" />
                  <span>
                    Verification is {driver.approval_status}. Admin must approve
                    your DL &amp; RC before you can go On-Duty.
                  </span>
                </div>
              )}

              {/* Big Go On-Duty / Off-Duty Toggle */}
              <button
                type="button"
                disabled={busy || driver.approval_status !== "APPROVED"}
                onClick={handleDutyToggle}
                className={`mt-4 flex w-full items-center justify-center gap-2 rounded-2xl py-4 text-base font-black shadow-sm transition disabled:opacity-50 ${
                  driver.duty_status === "ON_DUTY"
                    ? "bg-green-600 text-white hover:bg-green-700"
                    : "bg-autoYellow-400 text-slate-950 hover:bg-autoYellow-500"
                }`}
              >
                {busy ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Power className="h-5 w-5" />
                )}
                {driver.duty_status === "ON_DUTY"
                  ? "🟢 ON-DUTY (Tap to Go Off-Duty)"
                  : "🔴 OFF-DUTY (Tap to Go On-Duty)"}
              </button>

              {/* Audio Alert & GPS Row */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={enableAlerts}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold ${
                    pushSubscribed || audioEnabled
                      ? "border-green-300 bg-green-50 text-green-800"
                      : "animate-pulse border-amber-400 bg-amber-100 text-amber-950"
                  }`}
                >
                  <Volume2 className="h-4 w-4 shrink-0" />
                  {pushSubscribed
                    ? `Push + Siren Ready${wakeLockActive ? " • Awake" : ""}`
                    : audioEnabled
                    ? `Audio Ready (${notifPermission})`
                    : "Enable Push & Siren"}
                </button>
                <button
                  type="button"
                  onClick={handleUpdateGps}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <MapPin className="h-4 w-4 text-green-600" />
                  Update Live GPS
                </button>
              </div>

              {!pushSubscribed && (
                <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                  Tap <strong>Enable Push &amp; Siren</strong> once and allow
                  Notifications so ride alerts still ring even when your screen
                  is off or browser is closed.
                </p>
              )}

              {installPrompt && (
                <button
                  type="button"
                  onClick={handleInstallApp}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-900 py-2.5 text-xs font-bold text-autoYellow-400 hover:bg-slate-800"
                >
                  📲 Install Quicker Driver App to Home Screen
                </button>
              )}

              {/* Quick Kozhinjampara Stand Presets */}
              <div className="mt-3">
                <p className="mb-1.5 text-[11px] font-semibold text-slate-500">
                  Quick Stand Location (Used to match nearby customers):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {STAND_PRESETS.map((st) => (
                    <button
                      key={st.code}
                      type="button"
                      onClick={() =>
                        handleSetStandLocation(st.shortLabel, st.lat, st.lng)
                      }
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-amber-400 hover:bg-yellow-50"
                    >
                      📍 {st.shortLabel}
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
