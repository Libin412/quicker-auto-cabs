import type {
  AnalyticsEventType,
  AnalyticsPortal,
  AnalyticsSummary,
  ApprovalStatus,
  Driver,
  DriverPushSubscription,
  DriverWithDistance,
  Ride,
  RideStatus,
  RideWithDriver,
  SystemSettings,
  VapidKeyPair,
  WalletTransaction,
  WalletTxType,
  WhatsAppLog,
} from "../types";

export interface DutyToggleResult {
  ok: boolean;
  reason?: "NOT_FOUND" | "NOT_APPROVED" | "INSUFFICIENT_BALANCE";
  deductedPoints: number;
  alreadyDeductedToday: boolean;
  requiredPoints?: number;
  driver: Driver | null;
}

export interface EscalateRideResult {
  escalated: boolean;
  timedOutDriverIds: string[];
  ride: RideWithDriver | null;
}

export interface AcceptRideResult {
  ok: boolean;
  reason?:
    | "RIDE_NOT_FOUND"
    | "DRIVER_NOT_FOUND"
    | "DRIVER_NOT_ELIGIBLE"
    | "ALREADY_TAKEN"
    | "RIDE_CANCELLED"
    | "RIDE_COMPLETED";
  ride: RideWithDriver | null;
  driver: Driver | null;
}

export interface CreateDriverInput {
  id?: string;
  name: string;
  phone: string;
  auto_number: string;
  license_url?: string;
  rc_url?: string;
  approval_status?: ApprovalStatus;
  duty_status?: "ON_DUTY" | "OFF_DUTY";
  wallet_points?: number;
  last_deduction_date?: string | null;
  current_lat?: number | null;
  current_lng?: number | null;
  pin_hash?: string | null;
}

export interface CreateRideInput {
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
  notified_driver_ids?: string[];
}

export interface DatabaseAdapter {
  init(): Promise<void>;
  getSettings(): Promise<SystemSettings>;
  updateSettings(
    patch: Partial<
      Pick<
        SystemSettings,
        | "search_radius_km"
        | "daily_deduction_cost"
        | "base_fare"
        | "per_km_fare"
        | "whatsapp_alerts_enabled"
        | "show_fare_to_customer"
      >
    >
  ): Promise<SystemSettings>;

  listDrivers(): Promise<Driver[]>;
  getDriverById(id: string): Promise<Driver | null>;
  getDriverByPhone(phone: string): Promise<Driver | null>;
  getDriverAuthByPhone(
    phone: string
  ): Promise<{ driver: Driver; pinHash: string | null } | null>;
  createDriver(input: CreateDriverInput): Promise<Driver>;
  updateDriverApproval(
    id: string,
    status: ApprovalStatus
  ): Promise<Driver | null>;
  updateDriverPinHash(id: string, pinHash: string): Promise<Driver | null>;
  updateDriverDocuments(
    id: string,
    licenseUrl: string,
    rcUrl: string
  ): Promise<Driver | null>;
  updateDriverLocation(
    id: string,
    lat: number,
    lng: number,
    fcmToken?: string | null
  ): Promise<Driver | null>;

  goOnDutyWithDailyDeductionAtomic(
    driverId: string,
    todayIST: string,
    dailyCost: number
  ): Promise<DutyToggleResult>;
  goOffDuty(driverId: string): Promise<Driver | null>;

  adjustDriverWalletAtomic(
    driverId: string,
    pointsChange: number,
    type: WalletTxType,
    note: string
  ): Promise<{ driver: Driver; transaction: WalletTransaction }>;
  listWalletTransactions(
    driverId?: string,
    limit?: number
  ): Promise<WalletTransaction[]>;

  findEligibleNearbyDrivers(
    pickupLat: number,
    pickupLng: number,
    radiusKm: number,
    dailyCost: number,
    todayIST: string,
    excludeDriverIds?: string[]
  ): Promise<DriverWithDistance[]>;

  createRide(input: CreateRideInput): Promise<RideWithDriver>;
  getRideById(id: string): Promise<RideWithDriver | null>;
  listRides(status?: RideStatus, limit?: number): Promise<RideWithDriver[]>;
  updateRideNotifiedDrivers(
    rideId: string,
    driverIds: string[]
  ): Promise<RideWithDriver | null>;
  acceptRideAtomic(rideId: string, driverId: string): Promise<AcceptRideResult>;
  rejectRideByDriver(
    rideId: string,
    driverId: string
  ): Promise<RideWithDriver | null>;
  escalateRideAtomic(
    rideId: string,
    nextDriverIds: string[],
    onlyIfAlertedBeforeIso?: string
  ): Promise<EscalateRideResult>;
  cancelRide(rideId: string): Promise<RideWithDriver | null>;
  reopenRideSearch(
    rideId: string,
    excludeDriverId: string | null,
    notifiedDriverIds: string[],
    resetExcluded?: boolean
  ): Promise<RideWithDriver | null>;
  markDriverArrived(
    rideId: string,
    driverId: string
  ): Promise<RideWithDriver | null>;
  completeRide(rideId: string): Promise<RideWithDriver | null>;

  insertWhatsAppLog(entry: {
    direction: "OUTBOUND" | "INBOUND";
    recipient_phone: string;
    message_type: string;
    content: string;
    payload_json?: Record<string, unknown>;
  }): Promise<WhatsAppLog>;
  listWhatsAppLogs(limit?: number): Promise<WhatsAppLog[]>;

  getOrCreateVapidKeys(): Promise<VapidKeyPair>;
  saveDriverPushSubscription(
    driverId: string,
    sub: { endpoint: string; p256dh: string; auth: string }
  ): Promise<void>;
  listDriverPushSubscriptions(
    driverIds: string[]
  ): Promise<DriverPushSubscription[]>;
  deletePushSubscriptionByEndpoint(endpoint: string): Promise<void>;

  recordAnalyticsEvent(entry: {
    event_type: AnalyticsEventType;
    portal: AnalyticsPortal;
    touchpoint?: string;
    session_id?: string;
  }): Promise<void>;
  getAnalyticsSummary(days?: number, todayIST?: string): Promise<AnalyticsSummary>;

  countDrivers(): Promise<number>;
}
