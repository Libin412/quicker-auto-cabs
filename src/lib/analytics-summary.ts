import { getTodayIST } from "./geo";
import type {
  AnalyticsEventType,
  AnalyticsSummary,
  Driver,
  RideWithDriver,
  WalletTransaction,
} from "./types";

export interface RawAnalyticsEventRow {
  event_type: AnalyticsEventType;
  portal: string;
  touchpoint: string;
  session_id: string;
  created_at: string;
}

export function buildAnalyticsSummary(params: {
  days: number;
  todayIST: string;
  drivers: Driver[];
  pushEnabledDrivers: number;
  rides: RideWithDriver[];
  walletTransactions: WalletTransaction[];
  events: RawAnalyticsEventRow[];
}): AnalyticsSummary {
  const {
    days,
    todayIST,
    drivers,
    pushEnabledDrivers,
    rides,
    walletTransactions,
    events,
  } = params;

  const onDutyDrivers = drivers.filter((d) => d.duty_status === "ON_DUTY").length;
  const approvedDrivers = drivers.filter(
    (d) => d.approval_status === "APPROVED"
  ).length;
  const pendingDrivers = drivers.filter(
    (d) => d.approval_status === "PENDING"
  ).length;
  const rejectedDrivers = drivers.filter(
    (d) => d.approval_status === "REJECTED"
  ).length;
  const totalBalancePoints = drivers.reduce(
    (sum, d) => sum + d.wallet_points,
    0
  );

  const searchingRides = rides.filter((r) => r.status === "SEARCHING").length;
  const acceptedRides = rides.filter((r) => r.status === "ACCEPTED").length;
  const completedRides = rides.filter((r) => r.status === "COMPLETED").length;
  const cancelledRides = rides.filter((r) => r.status === "CANCELLED").length;
  const settledCount = completedRides + cancelledRides;
  const completionRatePct =
    settledCount > 0 ? Math.round((completedRides / settledCount) * 100) : 0;
  const totalDistanceKm =
    Math.round(
      rides
        .filter((r) => r.status !== "CANCELLED")
        .reduce((sum, r) => sum + r.distance_km, 0) * 10
    ) / 10;
  const totalEstimatedFareValue = rides
    .filter((r) => r.status === "COMPLETED" || r.status === "ACCEPTED")
    .reduce((sum, r) => sum + r.estimated_fare, 0);

  const totalTopupPoints = walletTransactions
    .filter((tx) => tx.type === "ADMIN_TOPUP" && tx.points_change > 0)
    .reduce((sum, tx) => sum + tx.points_change, 0);
  const totalDailyPassPoints = walletTransactions
    .filter((tx) => tx.type === "DAILY_DEDUCTION")
    .reduce((sum, tx) => sum + Math.abs(tx.points_change), 0);

  let customerInstalls = 0;
  let driverInstalls = 0;
  let customerStandaloneOpens = 0;
  let driverStandaloneOpens = 0;
  let totalCustomerVisits = 0;
  let todayCustomerVisits = 0;
  let totalDriverVisits = 0;
  let qrScans = 0;
  let gpsUsed = 0;
  let standChipsUsed = 0;
  let pushOptIns = 0;
  let driverRejects = 0;
  let driverArrivedPings = 0;

  const customerSessions = new Set<string>();
  const driverSessions = new Set<string>();
  const touchpointCounts = new Map<string, number>();

  // Prepare last 7 IST dates
  const trendDates: string[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    trendDates.push(getTodayIST(new Date(Date.now() - i * 86_400_000)));
  }
  const trendMap = new Map<
    string,
    { customerVisits: number; ridesBooked: number; installs: number }
  >(
    trendDates.map((d) => [
      d,
      { customerVisits: 0, ridesBooked: 0, installs: 0 },
    ])
  );

  for (const ev of events) {
    const evDateIST = getTodayIST(new Date(ev.created_at));
    const trend = trendMap.get(evDateIST);

    switch (ev.event_type) {
      case "customer_visit":
        totalCustomerVisits += 1;
        if (evDateIST === todayIST) todayCustomerVisits += 1;
        if (ev.session_id) customerSessions.add(ev.session_id);
        if (trend) trend.customerVisits += 1;
        if (ev.touchpoint) {
          touchpointCounts.set(
            ev.touchpoint,
            (touchpointCounts.get(ev.touchpoint) || 0) + 1
          );
        }
        break;
      case "driver_visit":
        totalDriverVisits += 1;
        if (ev.session_id) driverSessions.add(ev.session_id);
        break;
      case "customer_install":
        customerInstalls += 1;
        if (trend) trend.installs += 1;
        break;
      case "driver_install":
        driverInstalls += 1;
        if (trend) trend.installs += 1;
        break;
      case "customer_standalone_open":
        customerStandaloneOpens += 1;
        break;
      case "driver_standalone_open":
        driverStandaloneOpens += 1;
        break;
      case "qr_scan":
        qrScans += 1;
        if (ev.touchpoint) {
          const label = `QR: ${ev.touchpoint}`;
          touchpointCounts.set(label, (touchpointCounts.get(label) || 0) + 1);
        }
        break;
      case "gps_used":
        gpsUsed += 1;
        break;
      case "stand_selected":
        standChipsUsed += 1;
        break;
      case "ride_booked":
        if (trend) trend.ridesBooked += 1;
        break;
      case "driver_push_enabled":
        pushOptIns += 1;
        break;
      case "driver_ride_rejected":
        driverRejects += 1;
        break;
      case "driver_arrived_ping":
        driverArrivedPings += 1;
        break;
    }
  }

  const bySource = Array.from(touchpointCounts.entries())
    .map(([touchpoint, count]) => ({ touchpoint, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  return {
    days,
    fleet: {
      totalDrivers: drivers.length,
      onDutyDrivers,
      offDutyDrivers: drivers.length - onDutyDrivers,
      approvedDrivers,
      pendingDrivers,
      rejectedDrivers,
      pushEnabledDrivers,
    },
    installs: {
      customerInstalls,
      driverInstalls,
      customerStandaloneOpens,
      driverStandaloneOpens,
    },
    visitors: {
      totalCustomerVisits,
      uniqueCustomerVisitors: customerSessions.size,
      todayCustomerVisits,
      totalDriverVisits,
      uniqueDriverVisitors: driverSessions.size,
    },
    rides: {
      totalRides: rides.length,
      searchingRides,
      acceptedRides,
      completedRides,
      cancelledRides,
      completionRatePct,
      totalDistanceKm,
      totalEstimatedFareValue,
    },
    wallet: {
      totalTopupPoints,
      totalDailyPassPoints,
      totalBalancePoints,
    },
    touchpoints: {
      qrScans,
      gpsUsed,
      standChipsUsed,
      pushOptIns,
      driverRejects,
      driverArrivedPings,
      bySource,
    },
    dailyTrend: trendDates.map((date) => ({
      date,
      ...trendMap.get(date)!,
    })),
  };
}
