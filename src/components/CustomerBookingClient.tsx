"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Crosshair,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import MapView, { type MapDriverMarker } from "./MapView";
import { calculateEstimatedFare, haversineDistanceKm } from "@/lib/geo";
import { STAND_PRESETS } from "@/lib/stands";
import type { Driver, RideWithDriver, SystemSettings } from "@/lib/types";

interface SearchResult {
  label: string;
  lat: number;
  lng: number;
}

interface CustomerBookingClientProps {
  initialStand?: string;
  initialLat?: number;
  initialLng?: number;
  initialSettings: SystemSettings;
}

const POPULAR_DROPS: SearchResult[] = [
  { label: "Athani Hospital, Nattukal", lat: 10.7458, lng: 76.8148 },
  { label: "Kozhinjampara Hospital", lat: 10.7382, lng: 76.8349 },
  { label: "Kozhinjampara Bus Stand", lat: 10.7402, lng: 76.8346 },
  { label: "Nattukal Junction", lat: 10.7383, lng: 76.8169 },
  { label: "Athikode Junction", lat: 10.7518, lng: 76.8176 },
  { label: "Gopalapuram", lat: 10.739, lng: 76.866 },
];

export default function CustomerBookingClient({
  initialStand,
  initialLat,
  initialLng,
  initialSettings,
}: CustomerBookingClientProps) {
  const defaultLat = initialLat ?? 10.7402;
  const defaultLng = initialLng ?? 76.8346;

  const [settings, setSettings] = useState<SystemSettings>(initialSettings);
  const [nearbyDrivers, setNearbyDrivers] = useState<MapDriverMarker[]>([]);

  // Customer info (no login required)
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [useOtp, setUseOtp] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [otpVerified, setOtpVerified] = useState(false);

  // Location & map state
  const [pickupCoords, setPickupCoords] = useState<[number, number]>([
    defaultLat,
    defaultLng,
  ]);
  const [pickupAddress, setPickupAddress] = useState(
    initialStand || "Kozhinjampara Bus Stand, Palakkad"
  );
  const [dropCoords, setDropCoords] = useState<[number, number] | null>(null);
  const [dropAddress, setDropAddress] = useState("");
  const [dropQuery, setDropQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearchingPlace, setIsSearchingPlace] = useState(false);
  const [mapSelectMode, setMapSelectMode] = useState<"pickup" | "drop">("drop");

  // Route & fare
  const [distanceKm, setDistanceKm] = useState<number>(0);
  const [durationMin, setDurationMin] = useState<number>(0);
  const [polyline, setPolyline] = useState<[number, number][]>([]);

  // Booking / Active Ride
  const [activeRide, setActiveRide] = useState<RideWithDriver | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [gpsLocked, setGpsLocked] = useState(false);

  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const estimatedFare = useMemo(() => {
    if (!dropCoords || distanceKm <= 0) return 0;
    return calculateEstimatedFare(
      distanceKm,
      settings.base_fare,
      settings.per_km_fare
    );
  }, [dropCoords, distanceKm, settings.base_fare, settings.per_km_fare]);

  const fetchOnDutyDrivers = useCallback(async () => {
    try {
      const res = await fetch("/api/drivers", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const drivers: Driver[] = data.drivers || [];
      setNearbyDrivers(
        drivers
          .filter(
            (d) =>
              d.approval_status === "APPROVED" &&
              d.duty_status === "ON_DUTY" &&
              d.current_lat != null &&
              d.current_lng != null
          )
          .map((d) => ({
            id: d.id,
            name: d.name,
            auto_number: d.auto_number,
            lat: d.current_lat!,
            lng: d.current_lng!,
            duty_status: d.duty_status,
          }))
      );
    } catch {
      // ignore transient network error
    }
  }, []);

  useEffect(() => {
    fetchOnDutyDrivers();
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => d.settings && setSettings(d.settings))
      .catch(() => {});
  }, [fetchOnDutyDrivers]);

  // Reverse geocode pickup when dragged or clicked
  const reverseGeocodePickup = useCallback(async (lat: number, lng: number) => {
    setPickupCoords([lat, lng]);
    try {
      const res = await fetch(`/api/geocode?mode=reverse&lat=${lat}&lng=${lng}`);
      if (res.ok) {
        const data = await res.json();
        if (data.address) setPickupAddress(data.address);
      }
    } catch {
      setPickupAddress(`Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
    }
  }, []);

  // Compute route when both pickup and drop exist
  useEffect(() => {
    if (!dropCoords) return;
    let cancelled = false;

    async function computeRoute() {
      const [pLat, pLng] = pickupCoords;
      const [dLat, dLng] = dropCoords!;
      try {
        const res = await fetch(
          `/api/geocode?mode=route&pLat=${pLat}&pLng=${pLng}&dLat=${dLat}&dLng=${dLng}`
        );
        if (!cancelled && res.ok) {
          const data = await res.json();
          setDistanceKm(data.distance_km);
          setDurationMin(data.duration_min);
          setPolyline(data.polyline || []);
          return;
        }
      } catch {
        // fallback below
      }
      if (!cancelled) {
        const d = haversineDistanceKm(pLat, pLng, dLat, dLng);
        setDistanceKm(d);
        setDurationMin(Math.max(2, Math.round(d * 3)));
        setPolyline([pickupCoords, dropCoords!]);
      }
    }

    computeRoute();
    return () => {
      cancelled = true;
    };
  }, [pickupCoords, dropCoords]);

  // Auto-detect GPS button
  const handleDetectGps = () => {
    if (!("geolocation" in navigator)) {
      setGpsStatus("GPS not supported on this device. Drag the green P pin.");
      return;
    }
    setGpsStatus("Detecting GPS...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocked(true);
        setGpsStatus("GPS locked!");
        reverseGeocodePickup(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setGpsStatus("GPS permission denied. Drag the green P pin on map.");
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  // Destination autocomplete search
  const handleDropSearchChange = (val: string) => {
    setDropQuery(val);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    if (val.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    searchTimeoutRef.current = setTimeout(async () => {
      setIsSearchingPlace(true);
      try {
        const res = await fetch(
          `/api/geocode?mode=search&q=${encodeURIComponent(val)}`
        );
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.results || []);
        }
      } finally {
        setIsSearchingPlace(false);
      }
    }, 350);
  };

  const selectDropPlace = (place: SearchResult) => {
    setDropCoords([place.lat, place.lng]);
    setDropAddress(place.label);
    setDropQuery(place.label);
    setSearchResults([]);
  };

  const handleMapClick = async (lat: number, lng: number) => {
    if (activeRide) return;
    if (mapSelectMode === "pickup") {
      await reverseGeocodePickup(lat, lng);
    } else {
      setDropCoords([lat, lng]);
      try {
        const res = await fetch(
          `/api/geocode?mode=reverse&lat=${lat}&lng=${lng}`
        );
        const data = await res.json();
        const label =
          data.address || `Drop Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        setDropAddress(label);
        setDropQuery(label);
      } catch {
        const label = `Drop Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        setDropAddress(label);
        setDropQuery(label);
      }
    }
  };

  // Subscribe to SSE for active ride updates + polling fallback
  useEffect(() => {
    if (!activeRide) return;
    const rideId = activeRide.id;

    const es = new EventSource(
      `/api/events/stream?role=customer&rideId=${encodeURIComponent(rideId)}`
    );

    const handleRideUpdate = (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(e.data);
        if (parsed?.data) {
          setActiveRide(parsed.data as RideWithDriver);
        }
      } catch {
        // ignore
      }
    };

    es.addEventListener("ride:accepted", handleRideUpdate);
    es.addEventListener("ride:driver_arrived", handleRideUpdate);
    es.addEventListener("ride:searching", handleRideUpdate);
    es.addEventListener("ride:cancelled", handleRideUpdate);
    es.addEventListener("ride:completed", handleRideUpdate);

    // Lightweight 4s fallback poll in case proxy buffers SSE
    const poll = setInterval(async () => {
      try {
        const res = await fetch(`/api/rides/${rideId}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data.ride) setActiveRide(data.ride);
        }
      } catch {
        // ignore
      }
    }, 4000);

    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [activeRide?.id]);

  const handleBookAuto = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!customerName.trim()) {
      setErrorMsg("Please enter your name.");
      return;
    }
    if (customerPhone.replace(/\D/g, "").length < 10) {
      setErrorMsg("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (useOtp && !otpVerified) {
      setErrorMsg("Please verify the 4-digit OTP (demo code: 1234).");
      return;
    }
    if (!dropCoords) {
      setErrorMsg("Please select a destination on the search box or map.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/rides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          pickup_address: pickupAddress,
          pickup_lat: pickupCoords[0],
          pickup_lng: pickupCoords[1],
          drop_address: dropAddress || dropQuery,
          drop_lat: dropCoords[0],
          drop_lng: dropCoords[1],
          distance_km: distanceKm,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not book auto.");
        return;
      }
      setActiveRide(data.ride);
    } catch {
      setErrorMsg("Network error. Please retry.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrRematch = async (mode: "cancel" | "rematch") => {
    if (!activeRide) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/rides/${activeRide.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (res.ok && data.ride) {
        setActiveRide(data.ride);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-10">
      {/* Mobile-First Top Bar */}
      <header className="sticky top-0 z-30 border-b border-yellow-500/30 bg-autoYellow-400 px-4 py-3 shadow-sm">
        <div className="mx-auto flex max-w-xl items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-2xl">🛺</span>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-slate-950">
                Quicker Auto Cabs
              </h1>
              <p className="text-[11px] font-medium text-slate-800">
                QR Auto Booking • Zero App
              </p>
            </div>
          </div>
          <nav className="flex items-center gap-1.5 text-xs font-semibold">
            <Link
              href="/driver"
              className="rounded-lg bg-slate-900/10 px-2.5 py-1.5 text-slate-900 hover:bg-slate-900/20"
            >
              Driver
            </Link>
            <Link
              href="/admin"
              className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-white hover:bg-slate-800"
            >
              Admin
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-xl px-4 pt-4">
        {initialStand && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs font-medium text-green-800">
            <MapPin className="h-4 w-4 shrink-0 text-green-600" />
            <span>
              QR Stand Detected: <strong>{initialStand}</strong>
            </span>
          </div>
        )}

        {/* Active Ride Flow: SEARCHING / ACCEPTED / COMPLETED / CANCELLED */}
        {activeRide ? (
          <section className="space-y-4">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <MapView
                center={pickupCoords}
                pickup={[activeRide.pickup_lat, activeRide.pickup_lng]}
                drop={[activeRide.drop_lat, activeRide.drop_lng]}
                polyline={polyline}
                drivers={nearbyDrivers}
                className="h-56 w-full"
              />
            </div>

            {activeRide.status === "SEARCHING" && (
              <div className="rounded-2xl border border-yellow-300 bg-white p-6 text-center shadow-sm">
                <div className="relative mx-auto mb-5 flex h-24 w-24 items-center justify-center">
                  <span className="absolute inset-0 animate-radar-ping rounded-full bg-yellow-400/50" />
                  <span
                    className="absolute inset-2 animate-radar-ping rounded-full bg-green-400/40"
                    style={{ animationDelay: "0.6s" }}
                  />
                  <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-autoYellow-400 text-3xl shadow-md">
                    🛺
                  </div>
                </div>
                <h2 className="text-lg font-bold text-slate-900">
                  Searching for nearest auto...
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {activeRide.notified_driver_ids.length > 0 ? (
                    <>
                      Alerted{" "}
                      <strong className="text-slate-900">nearest</strong> On-Duty
                      driver (auto-moves to next nearby auto in 20s if not
                      accepted).
                    </>
                  ) : (
                    <>
                      No unassigned drivers left in {settings.search_radius_km}{" "}
                      km right now. Tap Re-Ping Nearby to retry.
                    </>
                  )}
                </p>
                <div className="mt-4 rounded-xl bg-slate-50 p-3 text-left text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Pickup:</span>
                    <strong className="text-slate-900">
                      {activeRide.pickup_address}
                    </strong>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <span>Drop:</span>
                    <strong className="text-slate-900">
                      {activeRide.drop_address}
                    </strong>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <span>Est. Fare:</span>
                    <strong className="text-green-700">
                      ₹{activeRide.estimated_fare} ({activeRide.distance_km} km)
                    </strong>
                  </div>
                </div>

                {activeRide.notified_driver_ids.length === 0 && (
                  <p className="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
                    No On-Duty drivers available right now. Tap Re-Ping Nearby
                    or retry in a moment.
                  </p>
                )}

                <div className="mt-5 flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCancelOrRematch("rematch")}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Re-Ping Nearby
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCancelOrRematch("cancel")}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700 hover:bg-red-100"
                  >
                    <XCircle className="h-4 w-4" />
                    Cancel Ride
                  </button>
                </div>
              </div>
            )}

            {activeRide.status === "ACCEPTED" && activeRide.assigned_driver && (
              <div className="rounded-2xl border-2 border-green-500 bg-white p-5 shadow-md">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-3 py-1 text-xs font-bold text-green-800">
                    <CheckCircle2 className="h-4 w-4" />
                    AUTO CONFIRMED — ON THE WAY
                  </span>
                  <span className="text-sm font-extrabold text-slate-900">
                    Est. ₹{activeRide.estimated_fare}
                  </span>
                </div>

                <div className="mt-4 flex items-center justify-between rounded-xl bg-slate-50 p-4">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                      Your Driver
                    </p>
                    <h2 className="text-xl font-extrabold text-slate-900">
                      {activeRide.assigned_driver.name}
                    </h2>
                    <div className="mt-1.5 inline-block rounded-md border-2 border-slate-900 bg-autoYellow-400 px-2.5 py-0.5 text-sm font-black tracking-wider text-slate-950">
                      {activeRide.assigned_driver.auto_number}
                    </div>
                  </div>
                  <div className="text-4xl">🛺</div>
                </div>

                {activeRide.driver_arrived_at && (
                  <div className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
                    🛺 Your Auto ({activeRide.assigned_driver.auto_number}) has
                    arrived at the pickup point!
                  </div>
                )}

                {settings.whatsapp_alerts_enabled && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-green-700">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    WhatsApp confirmation sent to your mobile number
                  </p>
                )}

                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <a
                    href={`tel:+${activeRide.assigned_driver.phone}`}
                    className="flex items-center justify-center gap-2 rounded-xl bg-autoGreen-500 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-autoGreen-600"
                  >
                    <Phone className="h-4 w-4" />
                    Call Driver (+{activeRide.assigned_driver.phone})
                  </a>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCancelOrRematch("rematch")}
                    className="flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-sm font-bold text-amber-900 hover:bg-amber-100"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Cancel / Look for Another Rider
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleCancelOrRematch("cancel")}
                  className="mt-2.5 w-full rounded-xl py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-red-600"
                >
                  Cancel Trip Completely
                </button>
              </div>
            )}

            {(activeRide.status === "CANCELLED" ||
              activeRide.status === "COMPLETED") && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                <h2 className="text-lg font-bold text-slate-900">
                  {activeRide.status === "COMPLETED"
                    ? "🎉 Ride Completed!"
                    : "Ride Cancelled"}
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  {activeRide.status === "COMPLETED"
                    ? `Hope you had a smooth ride (${activeRide.distance_km} km • Est. ₹${activeRide.estimated_fare}).`
                    : "Your ride request has been cancelled."}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveRide(null)}
                  className="mt-4 w-full rounded-xl bg-autoYellow-400 px-4 py-3 text-sm font-bold text-slate-950 hover:bg-autoYellow-500"
                >
                  Book Another Auto
                </button>
              </div>
            )}
          </section>
        ) : (
          /* Booking Form + Live Map */
          <section className="space-y-4">
            {/* Map Card */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-green-500" />
                  <span>{nearbyDrivers.length} Autos On-Duty Nearby</span>
                </div>
                <div className="flex rounded-lg bg-slate-100 p-0.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => setMapSelectMode("pickup")}
                    className={`rounded-md px-2 py-1 ${
                      mapSelectMode === "pickup"
                        ? "bg-white text-green-700 shadow-sm"
                        : "text-slate-600"
                    }`}
                  >
                    Set Pickup
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapSelectMode("drop")}
                    className={`rounded-md px-2 py-1 ${
                      mapSelectMode === "drop"
                        ? "bg-white text-red-600 shadow-sm"
                        : "text-slate-600"
                    }`}
                  >
                    Set Drop
                  </button>
                </div>
              </div>

              <MapView
                center={pickupCoords}
                pickup={pickupCoords}
                drop={dropCoords}
                polyline={polyline}
                drivers={nearbyDrivers}
                draggablePickup={true}
                onPickupDragEnd={reverseGeocodePickup}
                onMapClick={handleMapClick}
                className="h-64 w-full"
              />
            </div>

            <form
              onSubmit={handleBookAuto}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              {/* Pickup Row */}
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wide text-green-700">
                    Pickup Location (Drag Green P Pin)
                  </label>
                  <button
                    type="button"
                    onClick={handleDetectGps}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                      gpsLocked
                        ? "bg-green-100 text-green-800 ring-1 ring-green-300 hover:bg-green-200"
                        : "animate-pulse bg-green-600 text-white shadow-md ring-4 ring-green-400/50 hover:bg-green-700"
                    }`}
                  >
                    {!gpsLocked && (
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-yellow-300 opacity-90" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-yellow-300" />
                      </span>
                    )}
                    <Crosshair className="h-3.5 w-3.5" />
                    {gpsLocked ? "GPS Locked ✓" : "Use My GPS"}
                  </button>
                </div>
                <input
                  type="text"
                  value={pickupAddress}
                  onChange={(e) => setPickupAddress(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-green-500 focus:outline-none"
                  placeholder="Enter pickup landmark"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {STAND_PRESETS.map((st) => (
                    <button
                      key={st.code}
                      type="button"
                      onClick={() => {
                        setPickupCoords([st.lat, st.lng]);
                        setPickupAddress(st.name);
                        setGpsStatus(`Pickup set to ${st.name}`);
                      }}
                      className="rounded-full border border-green-200 bg-green-50/70 px-2.5 py-1 text-[11px] font-medium text-green-800 hover:border-green-400 hover:bg-green-100"
                    >
                      📍 {st.shortLabel}
                    </button>
                  ))}
                </div>
                {gpsStatus && (
                  <p className="mt-1 text-[11px] text-slate-500">{gpsStatus}</p>
                )}
              </div>

              {/* Destination Search */}
              <div className="relative">
                <label className="text-xs font-bold uppercase tracking-wide text-red-600">
                  Destination (Search or Tap Map)
                </label>
                <div className="relative mt-1.5">
                  <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={dropQuery}
                    onChange={(e) => handleDropSearchChange(e.target.value)}
                    placeholder="Where do you want to go?"
                    className="w-full rounded-xl border border-slate-300 py-2.5 pl-9 pr-9 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                  {isSearchingPlace && (
                    <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-slate-400" />
                  )}
                </div>

                {searchResults.length > 0 && (
                  <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                    {searchResults.map((item, idx) => (
                      <li key={idx}>
                        <button
                          type="button"
                          onClick={() => selectDropPlace(item)}
                          className="flex w-full items-start gap-2 border-b border-slate-100 px-3 py-2.5 text-left text-xs text-slate-700 hover:bg-yellow-50"
                        >
                          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                          <span>{item.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Quick Pop Chips */}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {POPULAR_DROPS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => selectDropPlace(p)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-yellow-400 hover:bg-yellow-50"
                    >
                      {p.label.split(",")[0]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Fare Estimate Strip */}
              {dropCoords && (
                <div className="flex items-center justify-between rounded-xl border border-yellow-300 bg-yellow-50 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <Navigation className="h-5 w-5 text-slate-800" />
                    <div>
                      <p className="text-xs font-semibold text-slate-600">
                        Est. Distance &amp; Time
                      </p>
                      <p className="text-sm font-bold text-slate-900">
                        {distanceKm.toFixed(1)} km • ~{durationMin} mins
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-semibold text-slate-600">
                      Approx. Fare
                    </p>
                    <p className="text-xl font-black text-green-700">
                      ₹{estimatedFare}
                    </p>
                  </div>
                </div>
              )}

              {/* Quick Rider Details */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="e.g. Ananya"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Mobile Number (WhatsApp)
                  </label>
                  <input
                    type="tel"
                    required
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="10-digit mobile"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              {/* Optional Simple OTP Verification */}
              <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <label className="flex cursor-pointer items-center justify-between">
                  <span className="font-medium text-slate-700">
                    Verify Mobile via Simple OTP (Optional)
                  </span>
                  <input
                    type="checkbox"
                    checked={useOtp}
                    onChange={(e) => {
                      setUseOtp(e.target.checked);
                      setOtpVerified(false);
                      setOtpSent(false);
                    }}
                    className="h-4 w-4 accent-green-600"
                  />
                </label>
                {useOtp && (
                  <div className="mt-2 flex items-center gap-2">
                    {!otpSent ? (
                      <button
                        type="button"
                        onClick={() => setOtpSent(true)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white"
                      >
                        Send OTP
                      </button>
                    ) : otpVerified ? (
                      <span className="font-bold text-green-700">
                        ✓ Mobile Verified
                      </span>
                    ) : (
                      <>
                        <input
                          type="text"
                          value={otpInput}
                          onChange={(e) => setOtpInput(e.target.value)}
                          placeholder="Enter 1234"
                          className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (otpInput.trim() === "1234") {
                              setOtpVerified(true);
                            } else {
                              setErrorMsg("Demo OTP is 1234");
                            }
                          }}
                          className="rounded-lg bg-green-600 px-3 py-1.5 font-semibold text-white"
                        >
                          Verify
                        </button>
                        <span className="text-[11px] text-slate-500">
                          Demo OTP: 1234
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-5 py-4 text-base font-extrabold text-autoYellow-400 shadow-md transition hover:bg-slate-900 disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Broadcasting to Nearby Autos...
                  </>
                ) : (
                  <>🛺 Book Auto Now</>
                )}
              </button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
