export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";
export type DutyStatus = "ON_DUTY" | "OFF_DUTY";
export type RideStatus = "SEARCHING" | "ACCEPTED" | "COMPLETED" | "CANCELLED";
export type WalletTxType = "ADMIN_TOPUP" | "DAILY_DEDUCTION" | "ADMIN_DEDUCTION";

export interface Driver {
  id: string;
  name: string;
  phone: string;
  auto_number: string;
  license_url: string;
  rc_url: string;
  approval_status: ApprovalStatus;
  duty_status: DutyStatus;
  wallet_points: number;
  last_deduction_date: string | null;
  last_ride_at?: string | null;
  current_lat: number | null;
  current_lng: number | null;
  fcm_token: string | null;
  has_pin?: boolean;
  created_at: string;
  updated_at: string;
}

export interface DriverWithDistance extends Driver {
  distance_km: number;
}

export interface Ride {
  id: string;
  customer_name: string;
  customer_phone: string;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  drop_address: string;
  drop_lat: number;
  drop_lng: number;
  distance_km: number;
  estimated_fare: number;
  status: RideStatus;
  assigned_driver_id: string | null;
  notified_driver_ids: string[];
  excluded_driver_ids: string[];
  created_at: string;
  last_alerted_at?: string | null;
  accepted_at: string | null;
  driver_arrived_at?: string | null;
  completed_at: string | null;
}

export interface RideWithDriver extends Ride {
  assigned_driver?: Pick<
    Driver,
    "id" | "name" | "phone" | "auto_number" | "current_lat" | "current_lng"
  > | null;
}

export interface WalletTransaction {
  id: string;
  driver_id: string;
  driver_name?: string;
  driver_phone?: string;
  auto_number?: string;
  points_change: number;
  type: WalletTxType;
  note: string;
  created_at: string;
}

export interface SystemSettings {
  id: number;
  search_radius_km: number;
  daily_deduction_cost: number;
  base_fare: number;
  per_km_fare: number;
  whatsapp_alerts_enabled: boolean;
  show_fare_to_customer: boolean;
  updated_at: string;
}

export interface WhatsAppLog {
  id: string;
  direction: "OUTBOUND" | "INBOUND";
  recipient_phone: string;
  message_type: string;
  content: string;
  payload_json: Record<string, unknown>;
  created_at: string;
}

export interface DriverPushSubscription {
  id: string;
  driver_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
}

export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

export type AnalyticsPortal = "customer" | "driver" | "admin";

export type AnalyticsEventType =
  | "customer_visit"
  | "driver_visit"
  | "customer_install"
  | "driver_install"
  | "customer_standalone_open"
  | "driver_standalone_open"
  | "qr_scan"
  | "gps_used"
  | "stand_selected"
  | "ride_booked"
  | "driver_push_enabled"
  | "driver_ride_rejected"
  | "driver_arrived_ping";

export interface AnalyticsSummary {
  days: number;
  fleet: {
    totalDrivers: number;
    onDutyDrivers: number;
    offDutyDrivers: number;
    approvedDrivers: number;
    pendingDrivers: number;
    rejectedDrivers: number;
    pushEnabledDrivers: number;
  };
  installs: {
    customerInstalls: number;
    driverInstalls: number;
    customerStandaloneOpens: number;
    driverStandaloneOpens: number;
  };
  visitors: {
    totalCustomerVisits: number;
    uniqueCustomerVisitors: number;
    todayCustomerVisits: number;
    totalDriverVisits: number;
    uniqueDriverVisitors: number;
  };
  rides: {
    totalRides: number;
    searchingRides: number;
    acceptedRides: number;
    completedRides: number;
    cancelledRides: number;
    completionRatePct: number;
    totalDistanceKm: number;
    totalEstimatedFareValue: number;
  };
  wallet: {
    totalTopupPoints: number;
    totalDailyPassPoints: number;
    totalBalancePoints: number;
  };
  touchpoints: {
    qrScans: number;
    gpsUsed: number;
    standChipsUsed: number;
    pushOptIns: number;
    driverRejects: number;
    driverArrivedPings: number;
    bySource: Array<{ touchpoint: string; count: number }>;
  };
  dailyTrend: Array<{
    date: string;
    customerVisits: number;
    ridesBooked: number;
    installs: number;
  }>;
}
