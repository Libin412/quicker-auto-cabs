"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  BarChart3,
  CheckCircle,
  Coins,
  Download,
  ExternalLink,
  History,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Users,
  XCircle,
} from "lucide-react";
import MapView from "./MapView";
import type { PublicMapDriver } from "@/lib/privacy";
import { STAND_PRESETS } from "@/lib/stands";
import type {
  AnalyticsSummary,
  ApprovalStatus,
  Driver,
  RideStatus,
  RideWithDriver,
  SystemSettings,
  WalletTransaction,
  WhatsAppLog,
} from "@/lib/types";

interface AdminDashboardClientProps {
  initiallyAuthenticated: boolean;
}

type AdminTab =
  | "live"
  | "analytics"
  | "drivers"
  | "wallet"
  | "settings"
  | "whatsapp";

export default function AdminDashboardClient({
  initiallyAuthenticated,
}: AdminDashboardClientProps) {
  const [authenticated, setAuthenticated] = useState(initiallyAuthenticated);
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<AdminTab>("live");
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [rides, setRides] = useState<RideWithDriver[]>([]);
  const [rideFilter, setRideFilter] = useState<RideStatus | "ALL">("ALL");
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsAppLog[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [analyticsDays, setAnalyticsDays] = useState<number>(30);
  const [settings, setSettings] = useState<SystemSettings>({
    id: 1,
    search_radius_km: 10,
    daily_deduction_cost: 15,
    base_fare: 30,
    per_km_fare: 15,
    whatsapp_alerts_enabled: false,
    show_fare_to_customer: true,
    updated_at: "",
  });

  const [toast, setToast] = useState<string | null>(null);

  // Custom Wallet top-up state
  const [customPoints, setCustomPoints] = useState<Record<string, string>>({});
  const [customNotes, setCustomNotes] = useState<Record<string, string>>({});
  const [walletBusyDriverId, setWalletBusyDriverId] = useState<string | null>(
    null
  );

  // Add driver modal state
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newAuto, setNewAuto] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newDl, setNewDl] = useState("");
  const [newRc, setNewRc] = useState("");
  const [pinDrafts, setPinDrafts] = useState<Record<string, string>>({});

  // QR generator state
  const [qrMode, setQrMode] = useState<"default" | "stand">("default");
  const [qrStandCode, setQrStandCode] = useState("1");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrTargetUrl, setQrTargetUrl] = useState<string>("");

  // WhatsApp simulator state
  const [simPhone, setSimPhone] = useState("919845011103");
  const [simCommand, setSimCommand] = useState("ON");

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const fetchAllAdminData = useCallback(async () => {
    if (!authenticated) return;
    try {
      const [dRes, rRes, tRes, sRes, wRes, aRes] = await Promise.all([
        fetch("/api/drivers", { cache: "no-store" }),
        fetch("/api/rides?limit=100", { cache: "no-store" }),
        fetch("/api/admin/transactions?limit=100", { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
        fetch("/api/whatsapp/logs?limit=60", { cache: "no-store" }),
        fetch(`/api/admin/analytics?days=${analyticsDays}`, {
          cache: "no-store",
        }),
      ]);
      if (dRes.ok) setDrivers((await dRes.json()).drivers || []);
      if (rRes.ok) setRides((await rRes.json()).rides || []);
      if (tRes.ok) setTransactions((await tRes.json()).transactions || []);
      if (sRes.ok) {
        const s = (await sRes.json()).settings;
        if (s) setSettings(s);
      }
      if (wRes.ok) setWhatsappLogs((await wRes.json()).logs || []);
      if (aRes.ok) setAnalytics((await aRes.json()).summary || null);
    } catch {
      // ignore transient error
    }
  }, [authenticated, analyticsDays]);

  useEffect(() => {
    if (!authenticated) return;
    fetchAllAdminData();

    const es = new EventSource("/api/events/stream?role=admin");
    const refresh = () => fetchAllAdminData();
    const handleDriverLocation = (e: MessageEvent) => {
      try {
        const evt = JSON.parse(e.data);
        const loc = evt?.data as PublicMapDriver | undefined;
        if (!loc?.id) return;
        setDrivers((prev) =>
          prev.map((d) =>
            d.id === loc.id
              ? {
                  ...d,
                  current_lat: loc.current_lat,
                  current_lng: loc.current_lng,
                  duty_status: loc.duty_status,
                  approval_status: loc.approval_status,
                }
              : d
          )
        );
      } catch {
        // ignore
      }
    };
    es.addEventListener("ride:created", refresh);
    es.addEventListener("ride:accepted", refresh);
    es.addEventListener("ride:driver_arrived", refresh);
    es.addEventListener("ride:cancelled", refresh);
    es.addEventListener("ride:completed", refresh);
    es.addEventListener("ride:searching", refresh);
    es.addEventListener("driver:updated", refresh);
    es.addEventListener("driver:location", handleDriverLocation);
    es.addEventListener("whatsapp:logged", refresh);

    return () => es.close();
  }, [authenticated, fetchAllAdminData]);

  // Generate Default Universal QR or Short Stand QR Code (optimized for old/low-cost cameras)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const origin = window.location.origin;
    const url =
      qrMode === "default" ? origin : `${origin}/q/${encodeURIComponent(qrStandCode)}`;
    setQrTargetUrl(url);
    QRCode.toDataURL(url, {
      width: 600,
      margin: 4,
      errorCorrectionLevel: "M",
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [qrMode, qrStandCode]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch("/api/admin/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      setAuthenticated(true);
      setPassword("");
    } else {
      setAuthError("Incorrect admin password.");
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/auth", { method: "DELETE" });
    setAuthenticated(false);
  };

  const handleApprovalChange = async (
    driverId: string,
    status: ApprovalStatus
  ) => {
    const res = await fetch(`/api/drivers/${driverId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approval_status: status }),
    });
    if (res.ok) {
      showToast(`Driver status updated to ${status}`);
      fetchAllAdminData();
    }
  };

  const handleSetDriverPin = async (driverId: string) => {
    const pin = (pinDrafts[driverId] || "").trim();
    if (!/^\d{4,6}$/.test(pin)) {
      showToast("PIN must be 4 to 6 digits");
      return;
    }
    const res = await fetch(`/api/drivers/${driverId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast(`Driver PIN updated for ${data.driver?.name || "driver"}`);
      setPinDrafts((p) => ({ ...p, [driverId]: "" }));
      fetchAllAdminData();
    } else {
      showToast(data.error || "Failed to update PIN");
    }
  };

  const handleWalletAdjust = async (
    driverId: string,
    points: number,
    note: string
  ) => {
    if (walletBusyDriverId === driverId) return;
    setWalletBusyDriverId(driverId);
    try {
      const res = await fetch(`/api/drivers/${driverId}/wallet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ points_change: points, note }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast(
          `${points > 0 ? "+" : ""}${points} pts applied to ${data.driver.name}`
        );
        setCustomPoints((p) => ({ ...p, [driverId]: "" }));
        setCustomNotes((n) => ({ ...n, [driverId]: "" }));
        fetchAllAdminData();
      } else {
        showToast(data.error || "Wallet update failed");
      }
    } finally {
      setWalletBusyDriverId(null);
    }
  };

  const handleAddDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/drivers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: newName,
        phone: newPhone,
        auto_number: newAuto,
        pin: newPin,
        license_url: newDl,
        rc_url: newRc,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast(`Driver ${data.driver.name} added (Pending Approval)`);
      setNewName("");
      setNewPhone("");
      setNewAuto("");
      setNewPin("");
      setNewDl("");
      setNewRc("");
      fetchAllAdminData();
    } else {
      showToast(data.error || "Failed to add driver");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        search_radius_km: Number(settings.search_radius_km),
        daily_deduction_cost: Number(settings.daily_deduction_cost),
        base_fare: Number(settings.base_fare),
        per_km_fare: Number(settings.per_km_fare),
        whatsapp_alerts_enabled: Boolean(settings.whatsapp_alerts_enabled),
        show_fare_to_customer: Boolean(settings.show_fare_to_customer),
      }),
    });
    if (res.ok) {
      showToast("System settings saved!");
      fetchAllAdminData();
    }
  };

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    const isInteractive =
      simCommand.startsWith("ACCEPT_RIDE:") ||
      simCommand === "GO_ON_DUTY" ||
      simCommand === "GO_OFF_DUTY";

    const payload = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "SIMULATOR",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                messages: [
                  isInteractive
                    ? {
                        from: simPhone,
                        id: `sim_${Date.now()}`,
                        type: "interactive",
                        interactive: {
                          type: "button_reply",
                          button_reply: {
                            id: simCommand,
                            title: simCommand.slice(0, 20),
                          },
                        },
                      }
                    : {
                        from: simPhone,
                        id: `sim_${Date.now()}`,
                        type: "text",
                        text: { body: simCommand },
                      },
                ],
              },
            },
          ],
        },
      ],
    };

    const res = await fetch("/api/whatsapp/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    showToast(
      `Webhook processed: ${
        data.actions?.[0]?.outcome || data.status || "Done"
      }`
    );
    fetchAllAdminData();
  };

  if (!authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-6 text-white shadow-xl"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-autoYellow-400 text-slate-950">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold">Quicker Auto Admin</h1>
              <p className="text-xs text-slate-400">
                Operations, Verification &amp; Point Wallet
              </p>
            </div>
          </div>

          <label className="mt-5 block text-xs font-bold text-slate-300">
            Admin Password
          </label>
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter password (default: admin123)"
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-autoYellow-400 focus:outline-none"
          />

          {authError && (
            <p className="mt-2 text-xs font-semibold text-red-400">
              {authError}
            </p>
          )}

          <button
            type="submit"
            className="mt-4 w-full rounded-xl bg-autoYellow-400 py-3 text-sm font-extrabold text-slate-950 hover:bg-autoYellow-500"
          >
            Unlock Dashboard
          </button>

          <div className="mt-4 flex justify-between text-xs text-slate-400">
            <Link href="/" className="hover:text-white">
              ← Customer Booking
            </Link>
            <Link href="/driver" className="hover:text-white">
              Driver Portal →
            </Link>
          </div>
        </form>
      </div>
    );
  }

  const onDutyDrivers = drivers.filter((d) => d.duty_status === "ON_DUTY");
  const searchingCount = rides.filter((r) => r.status === "SEARCHING").length;
  const acceptedCount = rides.filter((r) => r.status === "ACCEPTED").length;
  const completedCount = rides.filter((r) => r.status === "COMPLETED").length;

  const filteredRides =
    rideFilter === "ALL" ? rides : rides.filter((r) => r.status === rideFilter);

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950 px-4 py-3 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">🛺</span>
            <div>
              <h1 className="text-base font-extrabold text-autoYellow-400">
                Quicker Auto Cabs — Admin Control
              </h1>
              <p className="text-[11px] text-slate-400">
                Verification • Manual Point Wallet • Live Dispatch Map
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold">
            <Link
              href="/"
              className="rounded-lg bg-slate-800 px-3 py-1.5 hover:bg-slate-700"
            >
              Customer App
            </Link>
            <Link
              href="/driver"
              className="rounded-lg bg-slate-800 px-3 py-1.5 hover:bg-slate-700"
            >
              Driver Portal
            </Link>
            <button
              type="button"
              onClick={fetchAllAdminData}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 hover:bg-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 rounded-lg bg-red-600/80 px-3 py-1.5 hover:bg-red-600"
            >
              <LogOut className="h-3.5 w-3.5" />
              Lock
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="fixed bottom-4 right-4 z-50 rounded-xl bg-slate-950 px-4 py-3 text-xs font-bold text-autoYellow-400 shadow-xl">
          {toast}
        </div>
      )}

      <main className="mx-auto max-w-6xl space-y-5 px-4 pt-5">
        {/* KPI Row */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">
              On-Duty Autos
            </p>
            <p className="mt-1 text-2xl font-black text-green-600">
              {onDutyDrivers.length}{" "}
              <span className="text-xs font-medium text-slate-400">
                / {drivers.length}
              </span>
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">
              Searching Rides
            </p>
            <p className="mt-1 text-2xl font-black text-amber-600">
              {searchingCount}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">
              Accepted / Active
            </p>
            <p className="mt-1 text-2xl font-black text-blue-600">
              {acceptedCount}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold text-slate-500">
              Completed Rides
            </p>
            <p className="mt-1 text-2xl font-black text-slate-900">
              {completedCount}
            </p>
          </div>
        </section>

        {/* Navigation Tabs */}
        <nav className="flex flex-wrap gap-2">
          {[
            { id: "live", label: "Live Map & Rides", icon: MapPin },
            { id: "analytics", label: "Analytics", icon: BarChart3 },
            { id: "drivers", label: "Driver Verification", icon: Users },
            { id: "wallet", label: "Point Wallet Manager", icon: Coins },
            { id: "settings", label: "Settings & Stand QR", icon: Settings },
            {
              id: "whatsapp",
              label: "WhatsApp Logs & Simulator",
              icon: MessageSquare,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as AdminTab)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold transition ${
                  active
                    ? "bg-slate-950 text-autoYellow-400 shadow-sm"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* TAB 1: LIVE MAP & RIDES */}
        {tab === "live" && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800">
                  Live Fleet &amp; Active Ride Map (Yellow = On-Duty, Blue R =
                  Ride)
                </span>
                <span className="text-slate-500">
                  Search Radius: {settings.search_radius_km} km
                </span>
              </div>
              <MapView
                center={[10.742, 76.826]}
                zoom={13}
                drivers={drivers
                  .filter((d) => d.current_lat != null && d.current_lng != null)
                  .map((d) => ({
                    id: d.id,
                    name: d.name,
                    auto_number: d.auto_number,
                    lat: d.current_lat!,
                    lng: d.current_lng!,
                    duty_status: d.duty_status,
                    wallet_points: d.wallet_points,
                  }))}
                rides={rides
                  .filter(
                    (r) => r.status === "SEARCHING" || r.status === "ACCEPTED"
                  )
                  .map((r) => ({
                    id: r.id,
                    pickup_lat: r.pickup_lat,
                    pickup_lng: r.pickup_lng,
                    drop_lat: r.drop_lat,
                    drop_lng: r.drop_lng,
                    status: r.status,
                    customer_name: r.customer_name,
                  }))}
                className="h-72 w-full rounded-xl"
              />
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">
                  Ride History &amp; Live Dispatch Feed
                </h2>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      "ALL",
                      "SEARCHING",
                      "ACCEPTED",
                      "COMPLETED",
                      "CANCELLED",
                    ] as const
                  ).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setRideFilter(st)}
                      className={`rounded-lg px-2.5 py-1 font-semibold ${
                        rideFilter === st
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Customer</th>
                      <th className="py-2 pr-3">Route</th>
                      <th className="py-2 pr-3">Est. Fare</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Assigned Driver</th>
                      <th className="py-2">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRides.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-6 text-center text-slate-400"
                        >
                          No rides matching filter yet. Book a ride from the
                          Customer page!
                        </td>
                      </tr>
                    ) : (
                      filteredRides.map((r) => (
                        <tr key={r.id} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">
                            {r.customer_name || "Customer"}
                            {r.customer_phone && (
                              <div className="text-[11px] font-normal text-slate-500">
                                +{r.customer_phone}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-slate-800">
                              {r.pickup_address}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              → {r.drop_address} ({r.distance_km} km)
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 font-bold text-green-700">
                            ₹{r.estimated_fare}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                r.status === "ACCEPTED"
                                  ? "bg-blue-100 text-blue-800"
                                  : r.status === "SEARCHING"
                                  ? "bg-amber-100 text-amber-800"
                                  : r.status === "COMPLETED"
                                  ? "bg-green-100 text-green-800"
                                  : "bg-slate-200 text-slate-700"
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3">
                            {r.assigned_driver ? (
                              <div>
                                <div className="font-semibold">
                                  {r.assigned_driver.name}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {r.assigned_driver.auto_number}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400">
                                Alerted: {r.notified_driver_ids.length}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 text-[11px] text-slate-500">
                            {new Date(r.created_at).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB: ANALYTICS DASHBOARD */}
        {tab === "analytics" && analytics && (
          <div className="space-y-4">
            {/* Filter Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  Fleet, Install &amp; Touchpoint Analytics
                </h2>
                <p className="text-[11px] text-slate-500">
                  Live database metrics + visitor/install touchpoints over the
                  last {analytics.days} days
                </p>
              </div>
              <div className="flex gap-1.5 text-xs">
                {[7, 30, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setAnalyticsDays(d)}
                    className={`rounded-lg px-3 py-1.5 font-bold ${
                      analyticsDays === d
                        ? "bg-slate-950 text-autoYellow-400"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>

            {/* Row 1: Fleet Status (On-Duty vs Off-Duty) & Installs & Visitors */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* Fleet Duty Breakdown */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500">
                  <Users className="h-3.5 w-3.5 text-slate-700" />
                  Auto Fleet Status
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <p className="text-[11px] font-semibold text-emerald-700">
                      On-Duty
                    </p>
                    <p className="text-2xl font-black text-emerald-700">
                      {analytics.fleet.onDutyDrivers}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-100 p-3">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Off-Duty
                    </p>
                    <p className="text-2xl font-black text-slate-800">
                      {analytics.fleet.offDutyDrivers}
                    </p>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Approved / Pending / Rejected</span>
                    <strong className="text-slate-900">
                      {analytics.fleet.approvedDrivers} /{" "}
                      {analytics.fleet.pendingDrivers} /{" "}
                      {analytics.fleet.rejectedDrivers}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Background Push Enabled</span>
                    <strong className="text-emerald-700">
                      {analytics.fleet.pushEnabledDrivers} drivers
                    </strong>
                  </div>
                </div>
              </div>

              {/* App Installs */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500">
                  <Smartphone className="h-3.5 w-3.5 text-slate-700" />
                  App Installs (PWA)
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-amber-50 p-3">
                    <p className="text-[11px] font-semibold text-amber-800">
                      Customer App
                    </p>
                    <p className="text-2xl font-black text-amber-900">
                      {analytics.installs.customerInstalls}
                    </p>
                  </div>
                  <div className="rounded-xl bg-blue-50 p-3">
                    <p className="text-[11px] font-semibold text-blue-800">
                      Driver App
                    </p>
                    <p className="text-2xl font-black text-blue-900">
                      {analytics.installs.driverInstalls}
                    </p>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Customer App Opens (Standalone)</span>
                    <strong className="text-slate-900">
                      {analytics.installs.customerStandaloneOpens}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Driver App Opens (Standalone)</span>
                    <strong className="text-slate-900">
                      {analytics.installs.driverStandaloneOpens}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Visitors & Traffic */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500">
                  <BarChart3 className="h-3.5 w-3.5 text-slate-700" />
                  Visitors ({analytics.days}d)
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Customer Visits
                    </p>
                    <p className="text-2xl font-black text-slate-900">
                      {analytics.visitors.totalCustomerVisits}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {analytics.visitors.uniqueCustomerVisitors} unique •{" "}
                      {analytics.visitors.todayCustomerVisits} today
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <p className="text-[11px] font-semibold text-slate-600">
                      Driver Visits
                    </p>
                    <p className="text-2xl font-black text-slate-900">
                      {analytics.visitors.totalDriverVisits}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {analytics.visitors.uniqueDriverVisitors} unique
                    </p>
                  </div>
                </div>
                <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>Total Rides Booked</span>
                    <strong className="text-slate-900">
                      {analytics.rides.totalRides}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Completion Rate</span>
                    <strong className="text-emerald-700">
                      {analytics.rides.completionRatePct}% (
                      {analytics.rides.completedRides} done /{" "}
                      {analytics.rides.cancelledRides} cancelled)
                    </strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Row 2: Touchpoints & Entry Sources */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                  User &amp; Driver Touchpoints
                </h3>
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-slate-500">Stand QR Code Scans</p>
                    <p className="mt-0.5 text-xl font-black text-slate-900">
                      {analytics.touchpoints.qrScans}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-slate-500">&quot;Use My GPS&quot; Taps</p>
                    <p className="mt-0.5 text-xl font-black text-emerald-700">
                      {analytics.touchpoints.gpsUsed}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-slate-500">Quick Stand Chip Taps</p>
                    <p className="mt-0.5 text-xl font-black text-slate-900">
                      {analytics.touchpoints.standChipsUsed}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-slate-500">Driver Push Opt-Ins</p>
                    <p className="mt-0.5 text-xl font-black text-blue-700">
                      {analytics.touchpoints.pushOptIns}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-slate-500">Driver Declines (Rejects)</p>
                    <p className="mt-0.5 text-xl font-black text-amber-700">
                      {analytics.touchpoints.driverRejects}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                    <p className="text-slate-500">Driver Arrival Pings</p>
                    <p className="mt-0.5 text-xl font-black text-slate-900">
                      {analytics.touchpoints.driverArrivedPings}
                    </p>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                  Top Entry Sources &amp; QR Locations
                </h3>
                {analytics.touchpoints.bySource.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    No visitor touchpoints recorded yet. Open the Customer or
                    Driver page to see live data here.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {analytics.touchpoints.bySource.map((src) => {
                      const maxCount = Math.max(
                        1,
                        ...analytics.touchpoints.bySource.map((s) => s.count)
                      );
                      const pct = Math.round((src.count / maxCount) * 100);
                      return (
                        <div key={src.touchpoint} className="text-xs">
                          <div className="mb-1 flex justify-between font-semibold text-slate-700">
                            <span className="truncate pr-2">
                              {src.touchpoint}
                            </span>
                            <span className="text-slate-900">{src.count}</span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-autoYellow-400"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Row 3: 7-Day Trend + Wallet Totals */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:col-span-2">
                <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                  Last 7 Days Activity (IST)
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">Customer Visits</th>
                        <th className="py-2 pr-3">Rides Booked</th>
                        <th className="py-2">App Installs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.dailyTrend.map((day) => (
                        <tr key={day.date} className="border-b border-slate-100">
                          <td className="py-2 pr-3 font-semibold text-slate-800">
                            {day.date}
                          </td>
                          <td className="py-2 pr-3">{day.customerVisits}</td>
                          <td className="py-2 pr-3 font-bold text-emerald-700">
                            {day.ridesBooked}
                          </td>
                          <td className="py-2 font-bold text-blue-700">
                            {day.installs}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                  Trip &amp; Wallet Totals
                </h3>
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-600">Total Trip Distance</span>
                    <strong className="text-slate-900">
                      {analytics.rides.totalDistanceKm} km
                    </strong>
                  </div>
                  <div className="flex justify-between rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-600">Est. Ride Value</span>
                    <strong className="text-emerald-700">
                      ₹{analytics.rides.totalEstimatedFareValue}
                    </strong>
                  </div>
                  <div className="flex justify-between rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-600">Wallet Top-Ups</span>
                    <strong className="text-slate-900">
                      +{analytics.wallet.totalTopupPoints} pts
                    </strong>
                  </div>
                  <div className="flex justify-between rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-600">Daily Passes Used</span>
                    <strong className="text-amber-700">
                      -{analytics.wallet.totalDailyPassPoints} pts
                    </strong>
                  </div>
                  <div className="flex justify-between rounded-xl bg-slate-50 p-3">
                    <span className="text-slate-600">Current Fleet Wallet</span>
                    <strong className="text-slate-900">
                      {analytics.wallet.totalBalancePoints} pts
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DRIVER ONBOARDING & VERIFICATION */}
        {tab === "drivers" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-green-600" />
                Driver Document Verification (DL &amp; RC Book)
              </h2>
              <div className="space-y-3">
                {drivers.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 p-3.5 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-900">
                          {d.name}
                        </span>
                        <span className="rounded bg-autoYellow-400 px-1.5 py-0.5 text-[11px] font-black text-slate-950">
                          {d.auto_number}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            d.approval_status === "APPROVED"
                              ? "bg-green-100 text-green-800"
                              : d.approval_status === "PENDING"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-red-100 text-red-800"
                          }`}
                        >
                          {d.approval_status}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        +{d.phone} • Duty:{" "}
                        <strong>{d.duty_status}</strong> • Wallet:{" "}
                        <strong>{d.wallet_points} pts</strong> •{" "}
                        <span
                          className={
                            d.has_pin
                              ? "font-semibold text-green-700"
                              : "font-semibold text-amber-600"
                          }
                        >
                          {d.has_pin ? "PIN Set" : "No PIN Yet"}
                        </span>
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={pinDrafts[d.id] || ""}
                          onChange={(e) =>
                            setPinDrafts((p) => ({
                              ...p,
                              [d.id]: e.target.value,
                            }))
                          }
                          placeholder="Set 4-digit PIN"
                          className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => handleSetDriverPin(d.id)}
                          className="rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-bold text-autoYellow-400 hover:bg-slate-800"
                        >
                          {d.has_pin ? "Reset PIN" : "Set PIN"}
                        </button>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-3 text-xs">
                        {d.license_url ? (
                          <a
                            href={d.license_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-blue-600 underline"
                          >
                            View Driving License{" "}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">No DL uploaded</span>
                        )}
                        {d.rc_url ? (
                          <a
                            href={d.rc_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-blue-600 underline"
                          >
                            View RC Book <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">No RC uploaded</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleApprovalChange(d.id, "APPROVED")}
                        className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-green-700"
                      >
                        <CheckCircle className="h-3.5 w-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApprovalChange(d.id, "REJECTED")}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-100 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-200"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={handleAddDriver}
              className="h-fit space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                <Plus className="h-4 w-4" /> Onboard New Driver
              </h3>
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Driver Full Name"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                required
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="WhatsApp Phone (e.g. 9845011199)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                required
                value={newAuto}
                onChange={(e) => setNewAuto(e.target.value)}
                placeholder="Auto Reg No (KL-70-B-9999)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                required
                type="text"
                inputMode="numeric"
                pattern="\d{4,6}"
                maxLength={6}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="4-digit Driver Login PIN (e.g. 4829)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                value={newDl}
                onChange={(e) => setNewDl(e.target.value)}
                placeholder="Driving License Image URL"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                value={newRc}
                onChange={(e) => setNewRc(e.target.value)}
                placeholder="RC Book Image URL"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="w-full rounded-xl bg-slate-950 py-2.5 text-xs font-extrabold text-autoYellow-400"
              >
                Register Driver
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: MANUAL POINT WALLET MANAGER */}
        {tab === "wallet" && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-sm font-extrabold text-slate-900">
                Manual Point Wallet Manager (1 Point = ₹1 • Zero Payment
                Gateway)
              </h2>
              <div className="space-y-3">
                {drivers.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3.5 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-slate-900">
                          {d.name}
                        </span>
                        <span className="text-xs text-slate-500">
                          ({d.auto_number})
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">
                        Balance:{" "}
                        <strong className="text-base text-green-700">
                          {d.wallet_points} pts
                        </strong>{" "}
                        • Last Daily Pass:{" "}
                        <span>{d.last_deduction_date || "Never"}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={walletBusyDriverId === d.id}
                        onClick={() =>
                          handleWalletAdjust(
                            d.id,
                            100,
                            "Weekly Pack (+100 Pts via UPI QR)"
                          )
                        }
                        className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-green-700 disabled:opacity-50"
                      >
                        +100 Pts
                      </button>
                      <button
                        type="button"
                        disabled={walletBusyDriverId === d.id}
                        onClick={() =>
                          handleWalletAdjust(
                            d.id,
                            15,
                            "Daily Pack (+15 Pts via UPI/Cash)"
                          )
                        }
                        className="rounded-lg bg-autoYellow-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-autoYellow-500 disabled:opacity-50"
                      >
                        +15 Pts
                      </button>
                      <button
                        type="button"
                        disabled={
                          walletBusyDriverId === d.id || d.wallet_points < 15
                        }
                        onClick={() =>
                          handleWalletAdjust(
                            d.id,
                            -15,
                            "Manual Deduction (-15 Pts)"
                          )
                        }
                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-40"
                      >
                        -15 Pts
                      </button>
                      <button
                        type="button"
                        disabled={
                          walletBusyDriverId === d.id || d.wallet_points < 100
                        }
                        onClick={() =>
                          handleWalletAdjust(
                            d.id,
                            -100,
                            "Undo Duplicate Top-up (-100 Pts)"
                          )
                        }
                        className="rounded-lg border border-red-300 bg-red-100 px-2.5 py-1.5 text-xs font-bold text-red-800 hover:bg-red-200 disabled:opacity-40"
                      >
                        -100 Pts (Undo)
                      </button>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="1"
                          value={customPoints[d.id] || ""}
                          onChange={(e) =>
                            setCustomPoints((p) => ({
                              ...p,
                              [d.id]: e.target.value,
                            }))
                          }
                          placeholder="Pts"
                          className="w-16 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={customNotes[d.id] || ""}
                          onChange={(e) =>
                            setCustomNotes((n) => ({
                              ...n,
                              [d.id]: e.target.value,
                            }))
                          }
                          placeholder="Note / Ref"
                          className="w-28 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={walletBusyDriverId === d.id}
                          onClick={() => {
                            const pts = Math.abs(Number(customPoints[d.id]));
                            if (!pts) return;
                            handleWalletAdjust(
                              d.id,
                              pts,
                              customNotes[d.id] || "Custom Admin Top-up"
                            );
                          }}
                          className="rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          + Add
                        </button>
                        <button
                          type="button"
                          disabled={walletBusyDriverId === d.id}
                          onClick={() => {
                            const pts = Math.abs(Number(customPoints[d.id]));
                            if (!pts) return;
                            handleWalletAdjust(
                              d.id,
                              -pts,
                              customNotes[d.id] || "Custom Admin Reduction"
                            );
                          }}
                          className="rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          - Reduce
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Transaction Ledger */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                <History className="h-4 w-4" />
                Wallet Transaction Ledger
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Driver</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Points</th>
                      <th className="py-2 pr-3">Admin Note</th>
                      <th className="py-2">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((tx) => (
                      <tr key={tx.id} className="border-b border-slate-100">
                        <td className="py-2 pr-3 font-semibold">
                          {tx.driver_name}{" "}
                          <span className="text-slate-400">
                            ({tx.auto_number})
                          </span>
                        </td>
                        <td className="py-2 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              tx.type === "ADMIN_TOPUP"
                                ? "bg-green-100 text-green-800"
                                : tx.type === "DAILY_DEDUCTION"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-red-100 text-red-800"
                            }`}
                          >
                            {tx.type}
                          </span>
                        </td>
                        <td
                          className={`py-2 pr-3 font-extrabold ${
                            tx.points_change >= 0
                              ? "text-green-700"
                              : "text-red-600"
                          }`}
                        >
                          {tx.points_change >= 0
                            ? `+${tx.points_change}`
                            : tx.points_change}
                        </td>
                        <td className="py-2 pr-3 text-slate-600">{tx.note}</td>
                        <td className="py-2 text-slate-400">
                          {new Date(tx.created_at).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: SYSTEM SETTINGS & QR GENERATOR */}
        {tab === "settings" && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <form
              onSubmit={handleSaveSettings}
              className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <h2 className="text-sm font-extrabold text-slate-900">
                System Dispatch &amp; Pricing Settings
              </h2>
              <div>
                <label className="text-xs font-bold text-slate-700">
                  Search Radius (km)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={settings.search_radius_km}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      search_radius_km: Number(e.target.value),
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700">
                  Daily Deduction Cost (Points / ₹ per active day)
                </label>
                <input
                  type="number"
                  min="0"
                  value={settings.daily_deduction_cost}
                  onChange={(e) =>
                    setSettings((s) => ({
                      ...s,
                      daily_deduction_cost: Number(e.target.value),
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Base Fare (₹, first 1.5 km)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={settings.base_fare}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        base_fare: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">
                    Per-km Fare (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={settings.per_km_fare}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        per_km_fare: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-slate-800">
                      Show Estimated Fare to Customers
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Turn OFF if fares are fixed/agreed directly with the
                      driver (only distance &amp; time will be shown)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.show_fare_to_customer)}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        show_fare_to_customer: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-green-600"
                  />
                </label>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-slate-800">
                      WhatsApp Outbound Ride Alerts (Paid Meta API)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      OFF = ₹0 Cost (Free Driver Web Audio + Browser Push Only)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.whatsapp_alerts_enabled)}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        whatsapp_alerts_enabled: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-green-600"
                  />
                </label>
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-slate-950 py-3 text-xs font-extrabold text-autoYellow-400"
              >
                Save Settings
              </button>
            </form>

            {/* Auto Stand QR Generator */}
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
                <QrCode className="h-4 w-4" />
                Auto-Stand QR Code Generator (Old-Phone Friendly)
              </h2>

              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setQrMode("default")}
                  className={`rounded-lg px-3 py-2 transition ${
                    qrMode === "default"
                      ? "bg-slate-950 text-autoYellow-400 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Universal Default QR
                </button>
                <button
                  type="button"
                  onClick={() => setQrMode("stand")}
                  className={`rounded-lg px-3 py-2 transition ${
                    qrMode === "stand"
                      ? "bg-slate-950 text-autoYellow-400 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Short Stand QR (/q/1..)
                </button>
              </div>

              {qrMode === "default" ? (
                <p className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-800">
                  <strong>Recommended for all locations &amp; budget phones:</strong>{" "}
                  Encodes only your short base URL so the QR squares stay large
                  and scan fast. Customers tap their stand or GPS on the page.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {STAND_PRESETS.map((preset) => (
                    <button
                      key={preset.code}
                      type="button"
                      onClick={() => setQrStandCode(preset.code)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                        qrStandCode === preset.code
                          ? "border-slate-900 bg-autoYellow-400 text-slate-950"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-yellow-50"
                      }`}
                    >
                      /q/{preset.code} — {preset.shortLabel}
                    </button>
                  ))}
                </div>
              )}

              {qrDataUrl && (
                <div className="flex flex-col items-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrDataUrl}
                    alt="Stand QR Code"
                    className="h-52 w-52 rounded-lg border border-slate-200 bg-white p-2"
                  />
                  <p className="mt-2 max-w-full break-all text-center text-xs font-bold text-slate-700">
                    {qrTargetUrl}
                  </p>
                  <a
                    href={qrDataUrl}
                    download={
                      qrMode === "default"
                        ? "qr-quicker-auto-default.png"
                        : `qr-stand-${qrStandCode}.png`
                    }
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-autoYellow-400 px-4 py-2 text-xs font-bold text-slate-950"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download High-Contrast Printable QR
                  </a>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 5: WHATSAPP SIMULATOR & LOGS */}
        {tab === "whatsapp" && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <form
              onSubmit={handleSimulateWebhook}
              className="h-fit space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <h2 className="text-sm font-extrabold text-slate-900">
                WhatsApp Webhook Simulator
              </h2>
              <p className="text-xs text-slate-500">
                Simulate an inbound 1-on-1 driver WhatsApp reply directly into{" "}
                <code>/api/whatsapp/webhook</code>.
              </p>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  Driver Phone
                </label>
                <select
                  value={simPhone}
                  onChange={(e) => setSimPhone(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                >
                  {drivers.map((d) => (
                    <option key={d.id} value={d.phone}>
                      {d.name} (+{d.phone}) — {d.wallet_points} pts
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  Text or Button Payload
                </label>
                <input
                  value={simCommand}
                  onChange={(e) => setSimCommand(e.target.value)}
                  placeholder="ON, OFF, STATUS, ACCEPT_RIDE:<id>"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {["ON", "OFF", "STATUS"].map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => setSimCommand(cmd)}
                      className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                    >
                      {cmd}
                    </button>
                  ))}
                  {rides
                    .filter((r) => r.status === "SEARCHING")
                    .slice(0, 2)
                    .map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSimCommand(`ACCEPT_RIDE:${r.id}`)}
                        className="rounded-md bg-green-100 px-2 py-1 text-[11px] font-semibold text-green-800"
                      >
                        ACCEPT_RIDE:{r.id.slice(0, 6)}...
                      </button>
                    ))}
                </div>
              </div>

              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-green-600 py-2.5 text-xs font-extrabold text-white hover:bg-green-700"
              >
                <Send className="h-3.5 w-3.5" />
                Send Simulated Webhook
              </button>
            </form>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
              <h3 className="mb-3 text-sm font-extrabold text-slate-900">
                1-on-1 WhatsApp Cloud API Message Logs
              </h3>
              <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
                {whatsappLogs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    No WhatsApp messages logged yet. Toggle a driver On-Duty or
                    book a ride to inspect live payloads.
                  </p>
                ) : (
                  whatsappLogs.map((log) => (
                    <div
                      key={log.id}
                      className={`rounded-xl border p-3 text-xs ${
                        log.direction === "OUTBOUND"
                          ? "border-green-200 bg-green-50/50"
                          : "border-blue-200 bg-blue-50/50"
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold">
                          {log.direction === "OUTBOUND"
                            ? "📤 OUTBOUND →"
                            : "📥 INBOUND ←"}{" "}
                          +{log.recipient_phone} ({log.message_type})
                        </span>
                        <span className="text-slate-400">
                          {new Date(log.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                      <pre className="mt-1.5 whitespace-pre-wrap font-sans text-slate-800">
                        {log.content}
                      </pre>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
