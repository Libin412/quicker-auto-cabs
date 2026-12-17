"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Crosshair,
  Download,
  Loader2,
  LocateFixed,
  MapPin,
  Mic,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import MapView, { type MapDriverMarker } from "./MapView";
import { trackAnalyticsEvent, trackInstallOnce } from "@/lib/analytics-client";
import { calculateEstimatedFare, haversineDistanceKm } from "@/lib/geo";
import type { PublicMapDriver } from "@/lib/privacy";
import { STAND_PRESETS } from "@/lib/stands";
import type { RideWithDriver, SystemSettings } from "@/lib/types";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface SearchResult {
  label: string;
  lat: number;
  lng: number;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onstart: ((ev: Event) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((ev: Event) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function cleanVoiceDestination(raw: string): string {
  return raw
    .trim()
    .replace(
      /^(go to|take me to|drop me at|drop at|destination is|destination)\s+/i,
      ""
    )
    .replace(/[.!?,]+$/, "")
    .trim();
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
  const [mapFitCounter, setMapFitCounter] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [gpsLocked, setGpsLocked] = useState(false);
  const [isListeningVoice, setIsListeningVoice] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);

  // PWA Install
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [isIosBrowser, setIsIosBrowser] = useState(false);
  const [isStandalone, setIsStandalone] = useState(true);

  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const visitTrackedRef = useRef(false);

  const showFare = settings.show_fare_to_customer !== false;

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
      const drivers: PublicMapDriver[] = data.drivers || [];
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

    const driverPoll = setInterval(() => {
      fetchOnDutyDrivers();
    }, 5000);
    return () => clearInterval(driverPoll);
  }, [fetchOnDutyDrivers]);

  const nearestDriverKm = useMemo(() => {
    if (nearbyDrivers.length === 0) return null;
    return Math.min(
      ...nearbyDrivers.map((d) =>
        haversineDistanceKm(pickupCoords[0], pickupCoords[1], d.lat, d.lng)
      )
    );
  }, [nearbyDrivers, pickupCoords]);

  const assignedDriverCoords = useMemo<[number, number] | null>(() => {
    if (!activeRide || activeRide.status !== "ACCEPTED" || !activeRide.assigned_driver) {
      return null;
    }
    const liveMatch = nearbyDrivers.find(
      (d) => d.id === activeRide.assigned_driver?.id
    );
    if (liveMatch) return [liveMatch.lat, liveMatch.lng];
    if (
      activeRide.assigned_driver.current_lat != null &&
      activeRide.assigned_driver.current_lng != null
    ) {
      return [
        activeRide.assigned_driver.current_lat,
        activeRide.assigned_driver.current_lng,
      ];
    }
    return null;
  }, [activeRide, nearbyDrivers]);

  const assignedDistanceToPickupKm = useMemo(() => {
    if (!activeRide || !assignedDriverCoords) return null;
    return haversineDistanceKm(
      assignedDriverCoords[0],
      assignedDriverCoords[1],
      activeRide.pickup_lat,
      activeRide.pickup_lng
    );
  }, [activeRide, assignedDriverCoords]);

  const assignedDistanceToDropKm = useMemo(() => {
    if (!activeRide || !assignedDriverCoords) return null;
    return haversineDistanceKm(
      assignedDriverCoords[0],
      assignedDriverCoords[1],
      activeRide.drop_lat,
      activeRide.drop_lng
    );
  }, [activeRide, assignedDriverCoords]);

  const activeMapDrivers = useMemo<MapDriverMarker[]>(() => {
    if (
      activeRide?.status === "ACCEPTED" &&
      activeRide.assigned_driver &&
      assignedDriverCoords
    ) {
      return [
        {
          id: activeRide.assigned_driver.id,
          name: activeRide.assigned_driver.name,
          auto_number: activeRide.assigned_driver.auto_number,
          lat: assignedDriverCoords[0],
          lng: assignedDriverCoords[1],
          duty_status: "ON_DUTY",
        },
      ];
    }
    return nearbyDrivers;
  }, [activeRide, assignedDriverCoords, nearbyDrivers]);

  const activeApproachLine = useMemo<[number, number][] | undefined>(() => {
    if (!activeRide || activeRide.status !== "ACCEPTED" || !assignedDriverCoords) {
      return undefined;
    }
    const target: [number, number] = activeRide.driver_arrived_at
      ? [activeRide.drop_lat, activeRide.drop_lng]
      : [activeRide.pickup_lat, activeRide.pickup_lng];
    return [assignedDriverCoords, target];
  }, [activeRide, assignedDriverCoords]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    const standalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandalone(standalone);

    const ua = window.navigator.userAgent || "";
    const ios = /iPhone|iPad|iPod/i.test(ua);
    setIsIosBrowser(ios && !standalone);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      trackInstallOnce("customer");
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    if (!visitTrackedRef.current) {
      visitTrackedRef.current = true;
      const source = initialStand
        ? `QR: ${initialStand}`
        : standalone
        ? "Installed App"
        : "Direct Browser";
      trackAnalyticsEvent("customer_visit", "customer", source);
      if (initialStand) {
        trackAnalyticsEvent("qr_scan", "customer", initialStand);
      }
      if (standalone) {
        trackAnalyticsEvent("customer_standalone_open", "customer", "pwa");
      }
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
      recognitionRef.current?.abort();
    };
  }, [initialStand]);

  useEffect(() => {
    if (activeRide && recognitionRef.current) {
      recognitionRef.current.abort();
      recognitionRef.current = null;
      setIsListeningVoice(false);
    }
  }, [activeRide]);

  const handleInstallCustomerApp = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        trackInstallOnce("customer");
        setInstallPrompt(null);
        setShowInstallHelp(false);
      }
      return;
    }
    setShowInstallHelp((v) => !v);
  };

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

  const handleDetectGps = () => {
    if (!("geolocation" in navigator)) {
      setGpsStatus("GPS unavailable on this device. Drag the green pin.");
      return;
    }
    setGpsStatus("Getting your location...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLocked(true);
        setGpsStatus("Current location set");
        trackAnalyticsEvent("gps_used", "customer", "gps_button");
        reverseGeocodePickup(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setGpsStatus("Location access denied. Select a stand or drag pin.");
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const selectDropPlace = useCallback((place: SearchResult) => {
    setDropCoords([place.lat, place.lng]);
    setDropAddress(place.label);
    setDropQuery(place.label);
    setSearchResults([]);
    setVoiceStatus(null);
  }, []);

  const searchDropPlaces = useCallback(
    async (
      query: string,
      options?: { autoSelectSingle?: boolean; fromVoice?: boolean }
    ) => {
      const trimmed = query.trim();
      if (trimmed.length < 2) {
        setSearchResults([]);
        if (options?.fromVoice) {
          setVoiceStatus("Didn't catch a destination name. Please try again.");
        }
        return;
      }
      setIsSearchingPlace(true);
      try {
        const res = await fetch(
          `/api/geocode?mode=search&q=${encodeURIComponent(trimmed)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        const results: SearchResult[] = data.results || [];
        if (options?.autoSelectSingle && results.length === 1) {
          selectDropPlace(results[0]);
          if (options.fromVoice) {
            setVoiceStatus(`Destination set: ${results[0].label}`);
          }
          return;
        }
        setSearchResults(results);
        if (options?.fromVoice) {
          setVoiceStatus(
            results.length > 0
              ? `Heard "${trimmed}" — tap a matching destination`
              : `No places found for "${trimmed}". Try typing or tap a popular spot.`
          );
        }
      } catch {
        if (options?.fromVoice) {
          setVoiceStatus("Could not search destination. Please try again.");
        }
      } finally {
        setIsSearchingPlace(false);
      }
    },
    [selectDropPlace]
  );

  const handleDropSearchChange = (val: string) => {
    if (recognitionRef.current) {
      recognitionRef.current.abort();
      recognitionRef.current = null;
      setIsListeningVoice(false);
    }
    setVoiceStatus(null);
    setDropQuery(val);
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    if (val.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    searchTimeoutRef.current = setTimeout(() => {
      void searchDropPlaces(val);
    }, 350);
  };

  const handleVoiceDestination = () => {
    if (isListeningVoice && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListeningVoice(false);
      setVoiceStatus(null);
      return;
    }

    const SpeechRecognitionClass = getSpeechRecognitionCtor();
    if (!SpeechRecognitionClass) {
      setVoiceStatus(
        "Voice input is not supported in this browser. Please type your destination."
      );
      return;
    }

    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    recognitionRef.current?.abort();

    const recognition = new SpeechRecognitionClass();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;
    recognitionRef.current = recognition;

    let finalTranscript = "";
    let latestTranscript = "";
    let searchTriggered = false;

    recognition.onstart = () => {
      setIsListeningVoice(true);
      setErrorMsg(null);
      setVoiceStatus("Listening... say your destination");
    };

    recognition.onresult = (event) => {
      let combined = "";
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        combined += `${res?.[0]?.transcript || ""} `;
        if (res?.isFinal) hasFinal = true;
      }

      const cleaned = cleanVoiceDestination(combined);
      if (!cleaned) return;
      latestTranscript = cleaned;
      setDropQuery(cleaned);

      if (hasFinal && !searchTriggered) {
        finalTranscript = cleaned;
        searchTriggered = true;
        void searchDropPlaces(cleaned, {
          autoSelectSingle: true,
          fromVoice: true,
        });
      }
    };

    recognition.onerror = (event) => {
      setIsListeningVoice(false);
      recognitionRef.current = null;
      switch (event.error) {
        case "aborted":
          setVoiceStatus(null);
          break;
        case "no-speech":
          setVoiceStatus("Didn't catch that. Tap Speak and try again.");
          break;
        case "audio-capture":
          setVoiceStatus("No microphone found on this device.");
          break;
        case "not-allowed":
        case "service-not-allowed":
          setVoiceStatus(
            "Microphone permission denied. Allow mic access or type destination."
          );
          break;
        case "network":
          setVoiceStatus("Voice search needs an internet connection.");
          break;
        default:
          setVoiceStatus("Could not recognize speech. Please try again.");
      }
    };

    recognition.onend = () => {
      setIsListeningVoice(false);
      recognitionRef.current = null;
      if (!searchTriggered && !finalTranscript && latestTranscript) {
        searchTriggered = true;
        void searchDropPlaces(latestTranscript, {
          autoSelectSingle: true,
          fromVoice: true,
        });
      }
    };

    try {
      recognition.start();
    } catch {
      setIsListeningVoice(false);
      recognitionRef.current = null;
      setVoiceStatus("Could not start microphone. Please try again.");
    }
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

  // Subscribe to SSE for live driver locations & active ride updates + 4s polling fallback
  const activeRideId = activeRide?.id ?? null;
  useEffect(() => {
    const streamUrl = activeRideId
      ? `/api/events/stream?role=customer&rideId=${encodeURIComponent(activeRideId)}`
      : "/api/events/stream?role=customer";
    const es = new EventSource(streamUrl);

    const handleDriverLocation = (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(e.data);
        const loc = parsed?.data as PublicMapDriver | undefined;
        if (!loc?.id) return;

        setNearbyDrivers((prev) => {
          const isVisible =
            loc.approval_status === "APPROVED" &&
            loc.duty_status === "ON_DUTY" &&
            loc.current_lat != null &&
            loc.current_lng != null;
          if (!isVisible) {
            return prev.filter((d) => d.id !== loc.id);
          }
          const updatedMarker: MapDriverMarker = {
            id: loc.id,
            name: loc.name,
            auto_number: loc.auto_number,
            lat: loc.current_lat!,
            lng: loc.current_lng!,
            duty_status: loc.duty_status,
          };
          const exists = prev.some((d) => d.id === loc.id);
          return exists
            ? prev.map((d) => (d.id === loc.id ? updatedMarker : d))
            : [...prev, updatedMarker];
        });

        setActiveRide((prev) => {
          if (
            !prev ||
            prev.assigned_driver_id !== loc.id ||
            !prev.assigned_driver ||
            loc.current_lat == null ||
            loc.current_lng == null
          ) {
            return prev;
          }
          return {
            ...prev,
            assigned_driver: {
              ...prev.assigned_driver,
              current_lat: loc.current_lat,
              current_lng: loc.current_lng,
            },
          };
        });
      } catch {
        // ignore
      }
    };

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

    es.addEventListener("driver:location", handleDriverLocation);
    if (activeRideId) {
      es.addEventListener("ride:accepted", handleRideUpdate);
      es.addEventListener("ride:driver_arrived", handleRideUpdate);
      es.addEventListener("ride:searching", handleRideUpdate);
      es.addEventListener("ride:cancelled", handleRideUpdate);
      es.addEventListener("ride:completed", handleRideUpdate);
    }

    const poll = activeRideId
      ? setInterval(async () => {
          try {
            const res = await fetch(`/api/rides/${activeRideId}`, {
              cache: "no-store",
            });
            if (res.ok) {
              const data = await res.json();
              if (data.ride) setActiveRide(data.ride);
            }
          } catch {
            // ignore
          }
        }, 4000)
      : null;

    return () => {
      es.close();
      if (poll) clearInterval(poll);
    };
  }, [activeRideId]);

  const handleBookAuto = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!dropCoords) {
      setErrorMsg("Please select your destination.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/rides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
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
        setErrorMsg(data.error || "Could not book auto. Please try again.");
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
    <div className="min-h-screen bg-slate-100 pb-8">
      {/* Clean Mobile Header */}
      <header className="sticky top-0 z-30 border-b border-yellow-500/20 bg-autoYellow-400 px-4 py-2.5 shadow-sm">
        <div className="mx-auto flex max-w-lg items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-sm font-black text-autoYellow-400 shadow-sm">
              Q
            </div>
            <div>
              <h1 className="text-base font-extrabold leading-tight tracking-tight text-slate-950">
                Quicker Auto
              </h1>
              <p className="text-[11px] font-medium text-slate-800">
                Kozhinjampara &amp; Nearby
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1.5 text-xs font-semibold">
            {!isStandalone && (
              <button
                type="button"
                onClick={handleInstallCustomerApp}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-950 px-2.5 py-1.5 text-autoYellow-400 shadow-sm hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                Install
              </button>
            )}
            <Link
              href="/driver"
              className="rounded-lg bg-slate-900/10 px-2.5 py-1.5 text-slate-950 hover:bg-slate-900/15"
            >
              Driver
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-lg px-3.5 pt-3">
        {showInstallHelp && !isStandalone && (
          <div className="mb-3 rounded-xl border border-amber-200 bg-white px-3.5 py-2.5 text-xs text-slate-700 shadow-sm">
            {isIosBrowser ? (
              <span>
                To install on iPhone: tap the <strong>Share</strong> button in
                Safari and select <strong>Add to Home Screen</strong>.
              </span>
            ) : (
              <span>
                To install on Android: open your browser <strong>⋮</strong>{" "}
                menu (top-right) and tap <strong>Add to Home screen</strong> or{" "}
                <strong>Install app</strong>. If opened inside a QR scanner,
                choose <strong>Open in Chrome</strong> first.
              </span>
            )}
          </div>
        )}

        {initialStand && !activeRide && (
          <div className="mb-2.5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <span>
              Pickup point: <strong className="text-slate-900">{initialStand}</strong>
            </span>
          </div>
        )}

        {activeRide ? (
          /* ACTIVE RIDE STATUS */
          <section className="space-y-3">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                  {activeRide.status === "ACCEPTED" &&
                  activeRide.assigned_driver ? (
                    assignedDistanceToPickupKm != null ? (
                      activeRide.driver_arrived_at ? (
                        <span>
                          Arrived •{" "}
                          <strong className="text-slate-900">
                            {assignedDistanceToDropKm?.toFixed(1)} km
                          </strong>{" "}
                          to drop (~
                          {Math.max(
                            1,
                            Math.round((assignedDistanceToDropKm ?? 0) * 3)
                          )}{" "}
                          min)
                        </span>
                      ) : assignedDistanceToPickupKm <= 0.1 ? (
                        <span className="text-emerald-700">
                          Auto is arriving near pickup (&lt; 100 m)
                        </span>
                      ) : (
                        <span>
                          Auto is{" "}
                          <strong className="text-slate-900">
                            {assignedDistanceToPickupKm.toFixed(1)} km
                          </strong>{" "}
                          away (~
                          {Math.max(
                            1,
                            Math.round(assignedDistanceToPickupKm * 3)
                          )}{" "}
                          min)
                        </span>
                      )
                    ) : (
                      <span>Live tracking {activeRide.assigned_driver.auto_number}</span>
                    )
                  ) : (
                    <span>
                      {nearbyDrivers.length} auto
                      {nearbyDrivers.length === 1 ? "" : "s"} nearby
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setMapFitCounter((c) => c + 1)}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                >
                  <LocateFixed className="h-3 w-3" />
                  Center
                </button>
              </div>
              <MapView
                center={pickupCoords}
                pickup={[activeRide.pickup_lat, activeRide.pickup_lng]}
                drop={[activeRide.drop_lat, activeRide.drop_lng]}
                polyline={polyline}
                approachLine={activeApproachLine}
                drivers={activeMapDrivers}
                highlightedDriverId={activeRide.assigned_driver_id}
                fitKey={`${activeRide.id}-${activeRide.status}-${activeRide.driver_arrived_at ? "arrived" : "enroute"}-${mapFitCounter}`}
                className="h-56 w-full"
              />
            </div>

            {activeRide.status === "SEARCHING" && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm">
                <div className="relative mx-auto mb-4 flex h-20 w-20 items-center justify-center">
                  <span className="absolute inset-0 animate-radar-ping rounded-full bg-autoYellow-400/50" />
                  <span
                    className="absolute inset-2 animate-radar-ping rounded-full bg-emerald-400/35"
                    style={{ animationDelay: "0.6s" }}
                  />
                  <div className="relative flex h-12 w-12 items-center justify-center rounded-full bg-slate-950 text-autoYellow-400 shadow-md">
                    <Navigation className="h-5 w-5" />
                  </div>
                </div>

                <h2 className="text-base font-bold text-slate-900">
                  {activeRide.notified_driver_ids.length > 0
                    ? "Connecting to nearest auto..."
                    : "No drivers available right now"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {activeRide.notified_driver_ids.length > 0
                    ? "Checking with the closest driver first. Automatically tries the next auto in 20s if busy."
                    : `No free drivers responded within ${settings.search_radius_km} km.`}
                </p>

                <div className="mt-4 space-y-2 rounded-xl bg-slate-50 p-3.5 text-left text-xs">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                    <span className="font-medium text-slate-800">
                      {activeRide.pickup_address}
                    </span>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1 h-2 w-2 shrink-0 rounded-sm bg-rose-500" />
                    <span className="font-medium text-slate-800">
                      {activeRide.drop_address}
                    </span>
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-[11px] text-slate-600">
                    <span>Distance: {activeRide.distance_km} km</span>
                    {showFare && (
                      <strong className="text-emerald-700">
                        Est. ₹{activeRide.estimated_fare}
                      </strong>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCancelOrRematch("rematch")}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Try Again
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCancelOrRematch("cancel")}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-50 px-4 py-3 text-xs font-bold text-red-700 hover:bg-red-100"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {activeRide.status === "ACCEPTED" && activeRide.assigned_driver && (
              <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Auto Confirmed
                  </span>
                  {showFare ? (
                    <span className="text-sm font-extrabold text-slate-900">
                      Est. ₹{activeRide.estimated_fare}
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-slate-500">
                      {activeRide.distance_km} km trip
                    </span>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between rounded-xl bg-slate-50 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-autoYellow-400">
                      {activeRide.assigned_driver.name
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                    <div>
                      <p className="text-[11px] font-medium text-slate-500">
                        Your Driver
                      </p>
                      <h2 className="text-base font-extrabold text-slate-900">
                        {activeRide.assigned_driver.name}
                      </h2>
                    </div>
                  </div>
                  <div className="rounded-lg border-2 border-slate-900 bg-autoYellow-400 px-2.5 py-1 text-xs font-black tracking-wide text-slate-950">
                    {activeRide.assigned_driver.auto_number}
                  </div>
                </div>

                {activeRide.driver_arrived_at ? (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
                    <span className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      Your driver has arrived at the pickup point.
                    </span>
                    {assignedDistanceToDropKm != null && (
                      <span className="shrink-0 text-[11px] font-semibold text-emerald-700">
                        {assignedDistanceToDropKm.toFixed(1)} km to drop
                      </span>
                    )}
                  </div>
                ) : (
                  assignedDistanceToPickupKm != null && (
                    <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-slate-800">
                      <span className="flex items-center gap-2 font-semibold">
                        <Navigation className="h-4 w-4 shrink-0 text-emerald-600" />
                        {assignedDistanceToPickupKm <= 0.1
                          ? "Auto is right near your pickup"
                          : `Auto is ${assignedDistanceToPickupKm.toFixed(1)} km away`}
                      </span>
                      <span className="shrink-0 font-bold text-emerald-700">
                        ~{Math.max(1, Math.round(assignedDistanceToPickupKm * 3))} min
                      </span>
                    </div>
                  )
                )}

                {settings.whatsapp_alerts_enabled &&
                  activeRide.customer_phone && (
                    <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700">
                      <ShieldCheck className="h-4 w-4 shrink-0" />
                      Booking details sent to your WhatsApp
                    </p>
                  )}

                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <a
                    href={`tel:+${activeRide.assigned_driver.phone}`}
                    className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
                  >
                    <Phone className="h-4 w-4" />
                    Call Driver
                  </a>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleCancelOrRematch("rematch")}
                    className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Find Another Auto
                  </button>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleCancelOrRematch("cancel")}
                  className="mt-2.5 w-full rounded-xl py-2 text-xs font-semibold text-slate-400 hover:bg-slate-50 hover:text-red-600"
                >
                  Cancel Ride
                </button>
              </div>
            )}

            {(activeRide.status === "CANCELLED" ||
              activeRide.status === "COMPLETED") && (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                <h2 className="text-lg font-bold text-slate-900">
                  {activeRide.status === "COMPLETED"
                    ? "Ride Completed"
                    : "Ride Cancelled"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {activeRide.status === "COMPLETED"
                    ? showFare
                      ? `Trip distance: ${activeRide.distance_km} km • Est. ₹${activeRide.estimated_fare}`
                      : `Thank you for riding with Quicker Auto (${activeRide.distance_km} km).`
                    : "Your ride request has been cancelled."}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveRide(null)}
                  className="mt-4 w-full rounded-xl bg-slate-950 px-4 py-3.5 text-sm font-bold text-autoYellow-400 hover:bg-slate-900"
                >
                  Book Another Ride
                </button>
              </div>
            )}
          </section>
        ) : (
          /* BOOKING SCREEN */
          <section className="space-y-3">
            {/* Map with clean floating controls */}
            <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                  <span>
                    {nearbyDrivers.length} auto
                    {nearbyDrivers.length === 1 ? "" : "s"} nearby
                    {nearestDriverKm != null
                      ? ` • Nearest ${nearestDriverKm.toFixed(1)} km`
                      : ""}
                  </span>
                </div>
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setMapSelectMode("pickup")}
                    className={`rounded-md px-2.5 py-1 transition ${
                      mapSelectMode === "pickup"
                        ? "bg-white text-emerald-700 shadow-sm"
                        : "text-slate-500"
                    }`}
                  >
                    Pin Pickup
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapSelectMode("drop")}
                    className={`rounded-md px-2.5 py-1 transition ${
                      mapSelectMode === "drop"
                        ? "bg-white text-rose-600 shadow-sm"
                        : "text-slate-500"
                    }`}
                  >
                    Pin Drop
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
                className="h-52 w-full sm:h-60"
              />
            </div>

            <form
              onSubmit={handleBookAuto}
              className="space-y-3.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              {/* Route Card (Pickup + Drop connected cleanly) */}
              <div className="space-y-3">
                {/* Pickup */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      Pickup
                    </span>
                    <button
                      type="button"
                      onClick={handleDetectGps}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                        gpsLocked
                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300"
                          : "animate-pulse bg-emerald-600 text-white shadow-sm ring-4 ring-emerald-400/40 hover:bg-emerald-700"
                      }`}
                    >
                      {!gpsLocked && (
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-yellow-300 opacity-90" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-yellow-300" />
                        </span>
                      )}
                      <Crosshair className="h-3 w-3" />
                      {gpsLocked ? "GPS Set" : "Use My GPS"}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={pickupAddress}
                    onChange={(e) => setPickupAddress(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                    placeholder="Pickup location"
                  />
                  {gpsStatus && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {gpsStatus}
                    </p>
                  )}
                  <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {STAND_PRESETS.map((st) => (
                      <button
                        key={st.code}
                        type="button"
                        onClick={() => {
                          setPickupCoords([st.lat, st.lng]);
                          setPickupAddress(st.name);
                          setGpsStatus(`Pickup: ${st.name}`);
                          trackAnalyticsEvent("stand_selected", "customer", st.name);
                        }}
                        className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-slate-400 hover:bg-slate-100"
                      >
                        {st.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Drop */}
                <div className="relative border-t border-slate-100 pt-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                      <span className="h-2.5 w-2.5 rounded-sm bg-rose-500" />
                      Destination
                    </span>
                    <button
                      type="button"
                      onClick={handleVoiceDestination}
                      aria-pressed={isListeningVoice}
                      aria-label={
                        isListeningVoice
                          ? "Stop voice destination input"
                          : "Speak destination location"
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                        isListeningVoice
                          ? "animate-pulse bg-rose-600 text-white shadow-sm ring-4 ring-rose-400/40"
                          : "bg-slate-950 text-autoYellow-400 shadow-sm hover:bg-slate-800"
                      }`}
                    >
                      {isListeningVoice && (
                        <span className="relative flex h-2 w-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-90" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                        </span>
                      )}
                      <Mic className="h-3 w-3" />
                      {isListeningVoice ? "Listening..." : "Speak"}
                    </button>
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={dropQuery}
                      onChange={(e) => handleDropSearchChange(e.target.value)}
                      placeholder={
                        isListeningVoice
                          ? "Listening... say destination"
                          : "Where are you going?"
                      }
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-9 text-sm font-medium text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                    />
                    {isSearchingPlace && (
                      <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-slate-400" />
                    )}
                  </div>
                  {voiceStatus && (
                    <p
                      className={`mt-1 text-[11px] ${
                        isListeningVoice
                          ? "font-medium text-rose-600"
                          : "text-slate-500"
                      }`}
                    >
                      {voiceStatus}
                    </p>
                  )}

                  {searchResults.length > 0 && (
                    <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                      {searchResults.map((item, idx) => (
                        <li key={idx}>
                          <button
                            type="button"
                            onClick={() => selectDropPlace(item)}
                            className="flex w-full items-start gap-2 border-b border-slate-100 px-3 py-2.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                          >
                            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                            <span>{item.label}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {POPULAR_DROPS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => selectDropPlace(p)}
                        className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-slate-400 hover:bg-slate-50"
                      >
                        {p.label.split(",")[0]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Distance & Optional Fare Summary */}
              {dropCoords && (
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-slate-700">
                    <Clock className="h-4 w-4 text-slate-500" />
                    <span>
                      <strong className="text-slate-900">
                        {distanceKm.toFixed(1)} km
                      </strong>{" "}
                      • ~{durationMin} mins
                    </span>
                  </div>
                  {showFare && (
                    <div className="text-right">
                      <span className="text-[11px] text-slate-500">
                        Est. Fare{" "}
                      </span>
                      <span className="text-base font-extrabold text-emerald-700">
                        ₹{estimatedFare}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-5 py-4 text-base font-bold text-autoYellow-400 shadow-sm transition hover:bg-slate-900 disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Finding Auto...
                  </>
                ) : (
                  "Book Auto"
                )}
              </button>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
