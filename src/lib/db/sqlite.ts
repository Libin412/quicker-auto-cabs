import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import * as webpush from "web-push";
import { buildAnalyticsSummary, type RawAnalyticsEventRow } from "../analytics-summary";
import { getBoundingBox, getTodayIST, haversineDistanceKm, normalizePhone, rankDriversForFairDispatch } from "../geo";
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
import type {
  AcceptRideResult,
  CreateDriverInput,
  CreateRideInput,
  DatabaseAdapter,
  DutyToggleResult,
  EscalateRideResult,
} from "./types";

const require = createRequire(import.meta.url);

interface SqliteDB {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
    get(...params: unknown[]): Record<string, unknown> | undefined;
    all(...params: unknown[]): Record<string, unknown>[];
  };
}

function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseJsonObj(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || !raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function mapDriver(row: Record<string, unknown>): Driver {
  return {
    id: String(row.id),
    name: String(row.name),
    phone: String(row.phone),
    auto_number: String(row.auto_number),
    license_url: String(row.license_url ?? ""),
    rc_url: String(row.rc_url ?? ""),
    approval_status: row.approval_status as Driver["approval_status"],
    duty_status: row.duty_status as Driver["duty_status"],
    wallet_points: Number(row.wallet_points),
    last_deduction_date:
      row.last_deduction_date == null ? null : String(row.last_deduction_date),
    last_ride_at:
      row.last_ride_at == null ? null : String(row.last_ride_at),
    current_lat: row.current_lat == null ? null : Number(row.current_lat),
    current_lng: row.current_lng == null ? null : Number(row.current_lng),
    fcm_token: row.fcm_token == null ? null : String(row.fcm_token),
    has_pin: Boolean(row.pin_hash),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapRide(row: Record<string, unknown>): Ride {
  return {
    id: String(row.id),
    customer_name: String(row.customer_name),
    customer_phone: String(row.customer_phone),
    pickup_address: String(row.pickup_address),
    pickup_lat: Number(row.pickup_lat),
    pickup_lng: Number(row.pickup_lng),
    drop_address: String(row.drop_address),
    drop_lat: Number(row.drop_lat),
    drop_lng: Number(row.drop_lng),
    distance_km: Number(row.distance_km),
    estimated_fare: Number(row.estimated_fare),
    status: row.status as RideStatus,
    assigned_driver_id:
      row.assigned_driver_id == null ? null : String(row.assigned_driver_id),
    notified_driver_ids: parseJsonArray(row.notified_driver_ids),
    excluded_driver_ids: parseJsonArray(row.excluded_driver_ids),
    created_at: String(row.created_at),
    last_alerted_at:
      row.last_alerted_at == null ? null : String(row.last_alerted_at),
    accepted_at: row.accepted_at == null ? null : String(row.accepted_at),
    driver_arrived_at:
      row.driver_arrived_at == null ? null : String(row.driver_arrived_at),
    completed_at: row.completed_at == null ? null : String(row.completed_at),
  };
}

export class SqliteDatabaseAdapter implements DatabaseAdapter {
  private db: SqliteDB;
  private initialized = false;

  constructor(dbFilePath: string) {
    if (dbFilePath !== ":memory:") {
      const dir = path.dirname(dbFilePath);
      fs.mkdirSync(dir, { recursive: true });
    }
    const { DatabaseSync } = require("node:sqlite") as {
      DatabaseSync: new (path: string) => SqliteDB;
    };
    this.db = new DatabaseSync(dbFilePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
  }

  private runTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS drivers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL UNIQUE,
        auto_number TEXT NOT NULL,
        license_url TEXT DEFAULT '',
        rc_url TEXT DEFAULT '',
        approval_status TEXT NOT NULL DEFAULT 'PENDING',
        duty_status TEXT NOT NULL DEFAULT 'OFF_DUTY',
        wallet_points INTEGER NOT NULL DEFAULT 0,
        last_deduction_date TEXT DEFAULT NULL,
        last_ride_at TEXT DEFAULT NULL,
        current_lat REAL DEFAULT NULL,
        current_lng REAL DEFAULT NULL,
        fcm_token TEXT DEFAULT NULL,
        pin_hash TEXT DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_drivers_active_coords
        ON drivers (approval_status, duty_status, current_lat, current_lng);

      CREATE TABLE IF NOT EXISTS rides (
        id TEXT PRIMARY KEY,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        pickup_address TEXT NOT NULL,
        pickup_lat REAL NOT NULL,
        pickup_lng REAL NOT NULL,
        drop_address TEXT NOT NULL,
        drop_lat REAL NOT NULL,
        drop_lng REAL NOT NULL,
        distance_km REAL NOT NULL DEFAULT 0,
        estimated_fare INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'SEARCHING',
        assigned_driver_id TEXT DEFAULT NULL REFERENCES drivers(id) ON DELETE SET NULL,
        notified_driver_ids TEXT NOT NULL DEFAULT '[]',
        excluded_driver_ids TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        last_alerted_at TEXT DEFAULT NULL,
        accepted_at TEXT DEFAULT NULL,
        driver_arrived_at TEXT DEFAULT NULL,
        completed_at TEXT DEFAULT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rides_status_created
        ON rides (status, created_at DESC);

      CREATE TABLE IF NOT EXISTS wallet_transactions (
        id TEXT PRIMARY KEY,
        driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
        points_change INTEGER NOT NULL,
        type TEXT NOT NULL,
        note TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_wallet_tx_driver
        ON wallet_transactions (driver_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS system_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        search_radius_km REAL NOT NULL DEFAULT 10.0,
        daily_deduction_cost INTEGER NOT NULL DEFAULT 15,
        base_fare INTEGER NOT NULL DEFAULT 30,
        per_km_fare INTEGER NOT NULL DEFAULT 15,
        whatsapp_alerts_enabled INTEGER NOT NULL DEFAULT 0,
        show_fare_to_customer INTEGER NOT NULL DEFAULT 1,
        vapid_public_key TEXT DEFAULT NULL,
        vapid_private_key TEXT DEFAULT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_push_subs_driver
        ON push_subscriptions (driver_id);

      CREATE TABLE IF NOT EXISTS whatsapp_logs (
        id TEXT PRIMARY KEY,
        direction TEXT NOT NULL,
        recipient_phone TEXT NOT NULL,
        message_type TEXT NOT NULL,
        content TEXT NOT NULL,
        payload_json TEXT DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS analytics_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        portal TEXT NOT NULL,
        touchpoint TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_analytics_created
        ON analytics_events (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_analytics_type_created
        ON analytics_events (event_type, created_at DESC);
    `);

    try {
      this.db.exec(
        "ALTER TABLE system_settings ADD COLUMN whatsapp_alerts_enabled INTEGER NOT NULL DEFAULT 0;"
      );
    } catch {
      // column already exists
    }
    try {
      this.db.exec("ALTER TABLE drivers ADD COLUMN pin_hash TEXT DEFAULT NULL;");
    } catch {
      // column already exists
    }
    try {
      this.db.exec("ALTER TABLE drivers ADD COLUMN last_ride_at TEXT DEFAULT NULL;");
    } catch {
      // column already exists
    }
    try {
      this.db.exec(
        "ALTER TABLE rides ADD COLUMN driver_arrived_at TEXT DEFAULT NULL;"
      );
    } catch {
      // column already exists
    }
    try {
      this.db.exec(
        "ALTER TABLE rides ADD COLUMN last_alerted_at TEXT DEFAULT NULL;"
      );
    } catch {
      // column already exists
    }
    try {
      this.db.exec(
        "ALTER TABLE system_settings ADD COLUMN vapid_public_key TEXT DEFAULT NULL;"
      );
    } catch {
      // column already exists
    }
    try {
      this.db.exec(
        "ALTER TABLE system_settings ADD COLUMN vapid_private_key TEXT DEFAULT NULL;"
      );
    } catch {
      // column already exists
    }
    try {
      this.db.exec(
        "ALTER TABLE system_settings ADD COLUMN show_fare_to_customer INTEGER NOT NULL DEFAULT 1;"
      );
    } catch {
      // column already exists
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO system_settings (id, search_radius_km, daily_deduction_cost, base_fare, per_km_fare, whatsapp_alerts_enabled, updated_at)
         VALUES (1, 10.0, 15, 30, 15, 0, ?)`
      )
      .run(now);
    this.initialized = true;
  }

  async getSettings(): Promise<SystemSettings> {
    await this.init();
    const row = this.db
      .prepare("SELECT * FROM system_settings WHERE id = 1")
      .get();
    return {
      id: 1,
      search_radius_km: Number(row?.search_radius_km ?? 10.0),
      daily_deduction_cost: Number(row?.daily_deduction_cost ?? 15),
      base_fare: Number(row?.base_fare ?? 30),
      per_km_fare: Number(row?.per_km_fare ?? 15),
      whatsapp_alerts_enabled: Boolean(row?.whatsapp_alerts_enabled ?? 0),
      show_fare_to_customer: Boolean(row?.show_fare_to_customer ?? 1),
      updated_at: String(row?.updated_at ?? new Date().toISOString()),
    };
  }

  async updateSettings(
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
  ): Promise<SystemSettings> {
    const current = await this.getSettings();
    const next = {
      search_radius_km: patch.search_radius_km ?? current.search_radius_km,
      daily_deduction_cost:
        patch.daily_deduction_cost ?? current.daily_deduction_cost,
      base_fare: patch.base_fare ?? current.base_fare,
      per_km_fare: patch.per_km_fare ?? current.per_km_fare,
      whatsapp_alerts_enabled:
        patch.whatsapp_alerts_enabled ?? current.whatsapp_alerts_enabled,
      show_fare_to_customer:
        patch.show_fare_to_customer ?? current.show_fare_to_customer,
      updated_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        `UPDATE system_settings
         SET search_radius_km = ?, daily_deduction_cost = ?, base_fare = ?, per_km_fare = ?, whatsapp_alerts_enabled = ?, show_fare_to_customer = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(
        next.search_radius_km,
        next.daily_deduction_cost,
        next.base_fare,
        next.per_km_fare,
        next.whatsapp_alerts_enabled ? 1 : 0,
        next.show_fare_to_customer ? 1 : 0,
        next.updated_at
      );
    return { id: 1, ...next };
  }

  async listDrivers(): Promise<Driver[]> {
    await this.init();
    const rows = this.db
      .prepare("SELECT * FROM drivers ORDER BY created_at ASC")
      .all();
    return rows.map(mapDriver);
  }

  async getDriverById(id: string): Promise<Driver | null> {
    await this.init();
    const row = this.db.prepare("SELECT * FROM drivers WHERE id = ?").get(id);
    return row ? mapDriver(row) : null;
  }

  async getDriverByPhone(phone: string): Promise<Driver | null> {
    await this.init();
    const normalized = normalizePhone(phone);
    const row = this.db
      .prepare("SELECT * FROM drivers WHERE phone = ?")
      .get(normalized);
    return row ? mapDriver(row) : null;
  }

  async getDriverAuthByPhone(
    phone: string
  ): Promise<{ driver: Driver; pinHash: string | null } | null> {
    await this.init();
    const normalized = normalizePhone(phone);
    const row = this.db
      .prepare("SELECT * FROM drivers WHERE phone = ?")
      .get(normalized);
    if (!row) return null;
    return {
      driver: mapDriver(row),
      pinHash: row.pin_hash == null ? null : String(row.pin_hash),
    };
  }

  async createDriver(input: CreateDriverInput): Promise<Driver> {
    await this.init();
    const id = input.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const normalizedPhone = normalizePhone(input.phone);

    this.db
      .prepare(
        `INSERT INTO drivers (
          id, name, phone, auto_number, license_url, rc_url,
          approval_status, duty_status, wallet_points, last_deduction_date,
          current_lat, current_lng, fcm_token, pin_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        normalizedPhone,
        input.auto_number.trim().toUpperCase(),
        input.license_url ?? "",
        input.rc_url ?? "",
        input.approval_status ?? "PENDING",
        input.duty_status ?? "OFF_DUTY",
        input.wallet_points ?? 0,
        input.last_deduction_date ?? null,
        input.current_lat ?? null,
        input.current_lng ?? null,
        input.pin_hash ?? null,
        now,
        now
      );

    const created = await this.getDriverById(id);
    if (!created) throw new Error("Failed to create driver");
    return created;
  }

  async updateDriverPinHash(
    id: string,
    pinHash: string
  ): Promise<Driver | null> {
    await this.init();
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE drivers SET pin_hash = ?, updated_at = ? WHERE id = ?")
      .run(pinHash, now, id);
    return this.getDriverById(id);
  }

  async updateDriverApproval(
    id: string,
    status: ApprovalStatus
  ): Promise<Driver | null> {
    await this.init();
    const now = new Date().toISOString();
    const forceOffDuty = status !== "APPROVED";
    if (forceOffDuty) {
      this.db
        .prepare(
          `UPDATE drivers SET approval_status = ?, duty_status = 'OFF_DUTY', updated_at = ? WHERE id = ?`
        )
        .run(status, now, id);
    } else {
      this.db
        .prepare(
          `UPDATE drivers SET approval_status = ?, updated_at = ? WHERE id = ?`
        )
        .run(status, now, id);
    }
    return this.getDriverById(id);
  }

  async updateDriverDocuments(
    id: string,
    licenseUrl: string,
    rcUrl: string
  ): Promise<Driver | null> {
    await this.init();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE drivers SET license_url = ?, rc_url = ?, updated_at = ? WHERE id = ?`
      )
      .run(licenseUrl, rcUrl, now, id);
    return this.getDriverById(id);
  }

  async updateDriverLocation(
    id: string,
    lat: number,
    lng: number,
    fcmToken?: string | null
  ): Promise<Driver | null> {
    await this.init();
    const now = new Date().toISOString();
    if (fcmToken !== undefined) {
      this.db
        .prepare(
          `UPDATE drivers SET current_lat = ?, current_lng = ?, fcm_token = ?, updated_at = ? WHERE id = ?`
        )
        .run(lat, lng, fcmToken, now, id);
    } else {
      this.db
        .prepare(
          `UPDATE drivers SET current_lat = ?, current_lng = ?, updated_at = ? WHERE id = ?`
        )
        .run(lat, lng, now, id);
    }
    return this.getDriverById(id);
  }

  async goOnDutyWithDailyDeductionAtomic(
    driverId: string,
    todayIST: string,
    dailyCost: number
  ): Promise<DutyToggleResult> {
    await this.init();
    return this.runTransaction(() => {
      const row = this.db
        .prepare("SELECT * FROM drivers WHERE id = ?")
        .get(driverId);
      if (!row) {
        return {
          ok: false,
          reason: "NOT_FOUND",
          deductedPoints: 0,
          alreadyDeductedToday: false,
          driver: null,
        };
      }
      const driver = mapDriver(row);
      if (driver.approval_status !== "APPROVED") {
        return {
          ok: false,
          reason: "NOT_APPROVED",
          deductedPoints: 0,
          alreadyDeductedToday: false,
          driver,
        };
      }

      const now = new Date().toISOString();
      if (driver.last_deduction_date === todayIST) {
        this.db
          .prepare(
            `UPDATE drivers SET duty_status = 'ON_DUTY', updated_at = ? WHERE id = ?`
          )
          .run(now, driverId);
        const updated = mapDriver(
          this.db.prepare("SELECT * FROM drivers WHERE id = ?").get(driverId)!
        );
        return {
          ok: true,
          deductedPoints: 0,
          alreadyDeductedToday: true,
          driver: updated,
        };
      }

      if (driver.wallet_points < dailyCost) {
        return {
          ok: false,
          reason: "INSUFFICIENT_BALANCE",
          deductedPoints: 0,
          alreadyDeductedToday: false,
          requiredPoints: dailyCost,
          driver,
        };
      }

      const txId = crypto.randomUUID();
      this.db
        .prepare(
          `UPDATE drivers
           SET wallet_points = wallet_points - ?,
               last_deduction_date = ?,
               duty_status = 'ON_DUTY',
               updated_at = ?
           WHERE id = ? AND wallet_points >= ?`
        )
        .run(dailyCost, todayIST, now, driverId, dailyCost);

      this.db
        .prepare(
          `INSERT INTO wallet_transactions (id, driver_id, points_change, type, note, created_at)
           VALUES (?, ?, ?, 'DAILY_DEDUCTION', ?, ?)`
        )
        .run(
          txId,
          driverId,
          -dailyCost,
          `Daily On-Duty Pass (${todayIST})`,
          now
        );

      const updated = mapDriver(
        this.db.prepare("SELECT * FROM drivers WHERE id = ?").get(driverId)!
      );
      return {
        ok: true,
        deductedPoints: dailyCost,
        alreadyDeductedToday: false,
        driver: updated,
      };
    });
  }

  async goOffDuty(driverId: string): Promise<Driver | null> {
    await this.init();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE drivers SET duty_status = 'OFF_DUTY', updated_at = ? WHERE id = ?`
      )
      .run(now, driverId);
    return this.getDriverById(driverId);
  }

  async adjustDriverWalletAtomic(
    driverId: string,
    pointsChange: number,
    type: WalletTxType,
    note: string
  ): Promise<{ driver: Driver; transaction: WalletTransaction }> {
    await this.init();
    return this.runTransaction(() => {
      const row = this.db
        .prepare("SELECT * FROM drivers WHERE id = ?")
        .get(driverId);
      if (!row) throw new Error("Driver not found");
      const current = mapDriver(row);
      if (current.wallet_points + pointsChange < 0) {
        throw new Error("Wallet balance cannot go below zero");
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE drivers SET wallet_points = wallet_points + ?, updated_at = ? WHERE id = ?`
        )
        .run(pointsChange, now, driverId);

      const txId = crypto.randomUUID();
      this.db
        .prepare(
          `INSERT INTO wallet_transactions (id, driver_id, points_change, type, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(txId, driverId, pointsChange, type, note, now);

      const updated = mapDriver(
        this.db.prepare("SELECT * FROM drivers WHERE id = ?").get(driverId)!
      );
      return {
        driver: updated,
        transaction: {
          id: txId,
          driver_id: driverId,
          driver_name: updated.name,
          driver_phone: updated.phone,
          auto_number: updated.auto_number,
          points_change: pointsChange,
          type,
          note,
          created_at: now,
        },
      };
    });
  }

  async listWalletTransactions(
    driverId?: string,
    limit = 100
  ): Promise<WalletTransaction[]> {
    await this.init();
    const sql = driverId
      ? `SELECT wt.*, d.name AS driver_name, d.phone AS driver_phone, d.auto_number
         FROM wallet_transactions wt
         JOIN drivers d ON d.id = wt.driver_id
         WHERE wt.driver_id = ?
         ORDER BY wt.created_at DESC
         LIMIT ?`
      : `SELECT wt.*, d.name AS driver_name, d.phone AS driver_phone, d.auto_number
         FROM wallet_transactions wt
         JOIN drivers d ON d.id = wt.driver_id
         ORDER BY wt.created_at DESC
         LIMIT ?`;
    const rows = driverId
      ? this.db.prepare(sql).all(driverId, limit)
      : this.db.prepare(sql).all(limit);

    return rows.map((r) => ({
      id: String(r.id),
      driver_id: String(r.driver_id),
      driver_name: r.driver_name ? String(r.driver_name) : undefined,
      driver_phone: r.driver_phone ? String(r.driver_phone) : undefined,
      auto_number: r.auto_number ? String(r.auto_number) : undefined,
      points_change: Number(r.points_change),
      type: r.type as WalletTxType,
      note: String(r.note ?? ""),
      created_at: String(r.created_at),
    }));
  }

  async findEligibleNearbyDrivers(
    pickupLat: number,
    pickupLng: number,
    radiusKm: number,
    dailyCost: number,
    todayIST: string,
    excludeDriverIds: string[] = []
  ): Promise<DriverWithDistance[]> {
    await this.init();
    const box = getBoundingBox(pickupLat, pickupLng, radiusKm);
    const rows = this.db
      .prepare(
        `SELECT * FROM drivers
         WHERE approval_status = 'APPROVED'
           AND duty_status = 'ON_DUTY'
           AND current_lat IS NOT NULL
           AND current_lng IS NOT NULL
           AND current_lat BETWEEN ? AND ?
           AND current_lng BETWEEN ? AND ?
           AND (last_deduction_date = ? OR wallet_points >= ?)
           AND id NOT IN (
             SELECT assigned_driver_id FROM rides
             WHERE status = 'ACCEPTED' AND assigned_driver_id IS NOT NULL
           )`
      )
      .all(
        box.minLat,
        box.maxLat,
        box.minLng,
        box.maxLng,
        todayIST,
        dailyCost
      );

    const excluded = new Set(excludeDriverIds);
    const results: DriverWithDistance[] = [];
    for (const row of rows) {
      const driver = mapDriver(row);
      if (excluded.has(driver.id)) continue;
      if (driver.current_lat == null || driver.current_lng == null) continue;
      const dist = haversineDistanceKm(
        pickupLat,
        pickupLng,
        driver.current_lat,
        driver.current_lng
      );
      if (dist <= radiusKm) {
        results.push({ ...driver, distance_km: dist });
      }
    }

    return rankDriversForFairDispatch(results);
  }

  private hydrateRide(row: Record<string, unknown>): RideWithDriver {
    const ride = mapRide(row);
    let assigned_driver: RideWithDriver["assigned_driver"] = null;
    if (ride.assigned_driver_id) {
      const dRow = this.db
        .prepare("SELECT * FROM drivers WHERE id = ?")
        .get(ride.assigned_driver_id);
      if (dRow) {
        const d = mapDriver(dRow);
        assigned_driver = {
          id: d.id,
          name: d.name,
          phone: d.phone,
          auto_number: d.auto_number,
          current_lat: d.current_lat,
          current_lng: d.current_lng,
        };
      }
    }
    return { ...ride, assigned_driver };
  }

  async createRide(input: CreateRideInput): Promise<RideWithDriver> {
    await this.init();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO rides (
          id, customer_name, customer_phone,
          pickup_address, pickup_lat, pickup_lng,
          drop_address, drop_lat, drop_lng,
          distance_km, estimated_fare, status,
          assigned_driver_id, notified_driver_ids, excluded_driver_ids,
          created_at, last_alerted_at, accepted_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SEARCHING', NULL, ?, '[]', ?, ?, NULL, NULL)`
      )
      .run(
        id,
        input.customer_name.trim(),
        normalizePhone(input.customer_phone),
        input.pickup_address.trim(),
        input.pickup_lat,
        input.pickup_lng,
        input.drop_address.trim(),
        input.drop_lat,
        input.drop_lng,
        input.distance_km,
        input.estimated_fare,
        JSON.stringify(input.notified_driver_ids ?? []),
        now,
        now
      );
    const created = await this.getRideById(id);
    if (!created) throw new Error("Failed to create ride");
    return created;
  }

  async getRideById(id: string): Promise<RideWithDriver | null> {
    await this.init();
    const row = this.db.prepare("SELECT * FROM rides WHERE id = ?").get(id);
    return row ? this.hydrateRide(row) : null;
  }

  async listRides(status?: RideStatus, limit = 100): Promise<RideWithDriver[]> {
    await this.init();
    const rows = status
      ? this.db
          .prepare(
            "SELECT * FROM rides WHERE status = ? ORDER BY created_at DESC LIMIT ?"
          )
          .all(status, limit)
      : this.db
          .prepare("SELECT * FROM rides ORDER BY created_at DESC LIMIT ?")
          .all(limit);
    return rows.map((r) => this.hydrateRide(r));
  }

  async updateRideNotifiedDrivers(
    rideId: string,
    driverIds: string[]
  ): Promise<RideWithDriver | null> {
    await this.init();
    this.db
      .prepare("UPDATE rides SET notified_driver_ids = ? WHERE id = ?")
      .run(JSON.stringify(driverIds), rideId);
    return this.getRideById(rideId);
  }

  async acceptRideAtomic(
    rideId: string,
    driverId: string
  ): Promise<AcceptRideResult> {
    await this.init();
    return this.runTransaction(() => {
      const driverRow = this.db
        .prepare("SELECT * FROM drivers WHERE id = ?")
        .get(driverId);
      if (!driverRow) {
        return {
          ok: false,
          reason: "DRIVER_NOT_FOUND",
          ride: null,
          driver: null,
        };
      }
      const driver = mapDriver(driverRow);
      if (
        driver.approval_status !== "APPROVED" ||
        driver.duty_status !== "ON_DUTY"
      ) {
        return {
          ok: false,
          reason: "DRIVER_NOT_ELIGIBLE",
          ride: null,
          driver,
        };
      }

      const now = new Date().toISOString();
      const result = this.db
        .prepare(
          `UPDATE rides
           SET status = 'ACCEPTED', assigned_driver_id = ?, accepted_at = ?
           WHERE id = ? AND status = 'SEARCHING'`
        )
        .run(driverId, now, rideId);

      if (result.changes > 0) {
        this.db
          .prepare(
            `UPDATE drivers SET last_ride_at = ?, updated_at = ? WHERE id = ?`
          )
          .run(now, now, driverId);
      }

      const rideRow = this.db
        .prepare("SELECT * FROM rides WHERE id = ?")
        .get(rideId);
      if (!rideRow) {
        return {
          ok: false,
          reason: "RIDE_NOT_FOUND",
          ride: null,
          driver,
        };
      }

      const hydrated = this.hydrateRide(rideRow);
      if (result.changes === 0) {
        const reason =
          hydrated.status === "CANCELLED"
            ? "RIDE_CANCELLED"
            : hydrated.status === "COMPLETED"
            ? "RIDE_COMPLETED"
            : "ALREADY_TAKEN";
        return {
          ok: false,
          reason,
          ride: hydrated,
          driver,
        };
      }

      return {
        ok: true,
        ride: hydrated,
        driver,
      };
    });
  }

  async rejectRideByDriver(
    rideId: string,
    driverId: string
  ): Promise<RideWithDriver | null> {
    await this.init();
    let updated = false;
    this.runTransaction(() => {
      const row = this.db
        .prepare("SELECT * FROM rides WHERE id = ?")
        .get(rideId);
      if (!row || row.status !== "SEARCHING") return;

      const notified = parseJsonArray(row.notified_driver_ids).filter(
        (id) => id !== driverId
      );
      const excluded = parseJsonArray(row.excluded_driver_ids);
      if (!excluded.includes(driverId)) {
        excluded.push(driverId);
      }

      this.db
        .prepare(
          `UPDATE rides
           SET notified_driver_ids = ?, excluded_driver_ids = ?
           WHERE id = ? AND status = 'SEARCHING'`
        )
        .run(JSON.stringify(notified), JSON.stringify(excluded), rideId);
      updated = true;
    });
    return updated ? this.getRideById(rideId) : null;
  }

  async escalateRideAtomic(
    rideId: string,
    nextDriverIds: string[],
    onlyIfAlertedBeforeIso?: string
  ): Promise<EscalateRideResult> {
    await this.init();
    return this.runTransaction(() => {
      const row = this.db
        .prepare("SELECT * FROM rides WHERE id = ?")
        .get(rideId);
      if (!row || row.status !== "SEARCHING") {
        return { escalated: false, timedOutDriverIds: [], ride: null };
      }
      const lastAlerted = String(row.last_alerted_at || row.created_at);
      if (onlyIfAlertedBeforeIso && lastAlerted > onlyIfAlertedBeforeIso) {
        return {
          escalated: false,
          timedOutDriverIds: [],
          ride: this.hydrateRide(row),
        };
      }

      const timedOutDriverIds = parseJsonArray(row.notified_driver_ids);
      const excluded = new Set(parseJsonArray(row.excluded_driver_ids));
      for (const id of timedOutDriverIds) {
        excluded.add(id);
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE rides
           SET notified_driver_ids = ?,
               excluded_driver_ids = ?,
               last_alerted_at = ?
           WHERE id = ? AND status = 'SEARCHING'`
        )
        .run(
          JSON.stringify(nextDriverIds),
          JSON.stringify(Array.from(excluded)),
          now,
          rideId
        );
      return {
        escalated: true,
        timedOutDriverIds,
        ride: this.getRideByIdSync(rideId),
      };
    });
  }

  private getRideByIdSync(id: string): RideWithDriver | null {
    const row = this.db.prepare("SELECT * FROM rides WHERE id = ?").get(id);
    return row ? this.hydrateRide(row) : null;
  }

  async cancelRide(rideId: string): Promise<RideWithDriver | null> {
    await this.init();
    this.db
      .prepare(
        `UPDATE rides SET status = 'CANCELLED' WHERE id = ? AND status IN ('SEARCHING', 'ACCEPTED')`
      )
      .run(rideId);
    return this.getRideById(rideId);
  }

  async reopenRideSearch(
    rideId: string,
    excludeDriverId: string | null,
    notifiedDriverIds: string[],
    resetExcluded = false
  ): Promise<RideWithDriver | null> {
    await this.init();
    this.runTransaction(() => {
      const row = this.db
        .prepare("SELECT * FROM rides WHERE id = ?")
        .get(rideId);
      if (!row) return;
      const excluded = resetExcluded
        ? []
        : parseJsonArray(row.excluded_driver_ids);
      if (excludeDriverId && !excluded.includes(excludeDriverId)) {
        excluded.push(excludeDriverId);
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE rides
           SET status = 'SEARCHING',
               assigned_driver_id = NULL,
               accepted_at = NULL,
               driver_arrived_at = NULL,
               last_alerted_at = ?,
               excluded_driver_ids = ?,
               notified_driver_ids = ?
           WHERE id = ?`
        )
        .run(
          now,
          JSON.stringify(excluded),
          JSON.stringify(notifiedDriverIds),
          rideId
        );
    });
    return this.getRideById(rideId);
  }

  async markDriverArrived(
    rideId: string,
    driverId: string
  ): Promise<RideWithDriver | null> {
    await this.init();
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE rides
         SET driver_arrived_at = COALESCE(driver_arrived_at, ?)
         WHERE id = ? AND status = 'ACCEPTED' AND assigned_driver_id = ?`
      )
      .run(now, rideId, driverId);
    if (res.changes === 0) return null;
    return this.getRideById(rideId);
  }

  async completeRide(rideId: string): Promise<RideWithDriver | null> {
    await this.init();
    const now = new Date().toISOString();
    this.runTransaction(() => {
      const row = this.db
        .prepare(
          "SELECT assigned_driver_id FROM rides WHERE id = ? AND status = 'ACCEPTED'"
        )
        .get(rideId);
      const res = this.db
        .prepare(
          `UPDATE rides SET status = 'COMPLETED', completed_at = ? WHERE id = ? AND status = 'ACCEPTED'`
        )
        .run(now, rideId);
      if (res.changes > 0 && row?.assigned_driver_id) {
        this.db
          .prepare(
            `UPDATE drivers SET last_ride_at = ?, updated_at = ? WHERE id = ?`
          )
          .run(now, now, String(row.assigned_driver_id));
      }
    });
    return this.getRideById(rideId);
  }

  async insertWhatsAppLog(entry: {
    direction: "OUTBOUND" | "INBOUND";
    recipient_phone: string;
    message_type: string;
    content: string;
    payload_json?: Record<string, unknown>;
  }): Promise<WhatsAppLog> {
    await this.init();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const payload = entry.payload_json ?? {};
    this.db
      .prepare(
        `INSERT INTO whatsapp_logs (id, direction, recipient_phone, message_type, content, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.direction,
        normalizePhone(entry.recipient_phone),
        entry.message_type,
        entry.content,
        JSON.stringify(payload),
        now
      );
    return {
      id,
      direction: entry.direction,
      recipient_phone: normalizePhone(entry.recipient_phone),
      message_type: entry.message_type,
      content: entry.content,
      payload_json: payload,
      created_at: now,
    };
  }

  async listWhatsAppLogs(limit = 50): Promise<WhatsAppLog[]> {
    await this.init();
    const rows = this.db
      .prepare("SELECT * FROM whatsapp_logs ORDER BY created_at DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      direction: r.direction as "OUTBOUND" | "INBOUND",
      recipient_phone: String(r.recipient_phone),
      message_type: String(r.message_type),
      content: String(r.content),
      payload_json: parseJsonObj(r.payload_json),
      created_at: String(r.created_at),
    }));
  }

  async getOrCreateVapidKeys(): Promise<VapidKeyPair> {
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      return {
        publicKey: process.env.VAPID_PUBLIC_KEY,
        privateKey: process.env.VAPID_PRIVATE_KEY,
      };
    }
    await this.init();
    const row = this.db
      .prepare(
        "SELECT vapid_public_key, vapid_private_key FROM system_settings WHERE id = 1"
      )
      .get();
    if (row?.vapid_public_key && row?.vapid_private_key) {
      return {
        publicKey: String(row.vapid_public_key),
        privateKey: String(row.vapid_private_key),
      };
    }
    const keys = webpush.generateVAPIDKeys();
    this.db
      .prepare(
        "UPDATE system_settings SET vapid_public_key = ?, vapid_private_key = ? WHERE id = 1"
      )
      .run(keys.publicKey, keys.privateKey);
    return keys;
  }

  async saveDriverPushSubscription(
    driverId: string,
    sub: { endpoint: string; p256dh: string; auth: string }
  ): Promise<void> {
    await this.init();
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (id, driver_id, endpoint, p256dh, auth, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           driver_id = excluded.driver_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           updated_at = excluded.updated_at`
      )
      .run(id, driverId, sub.endpoint, sub.p256dh, sub.auth, now, now);
  }

  async listDriverPushSubscriptions(
    driverIds: string[]
  ): Promise<DriverPushSubscription[]> {
    if (driverIds.length === 0) return [];
    await this.init();
    const placeholders = driverIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT * FROM push_subscriptions WHERE driver_id IN (${placeholders})`
      )
      .all(...driverIds);
    return rows.map((r) => ({
      id: String(r.id),
      driver_id: String(r.driver_id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      created_at: String(r.created_at),
    }));
  }

  async deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    await this.init();
    this.db
      .prepare("DELETE FROM push_subscriptions WHERE endpoint = ?")
      .run(endpoint);
  }

  async recordAnalyticsEvent(entry: {
    event_type: AnalyticsEventType;
    portal: AnalyticsPortal;
    touchpoint?: string;
    session_id?: string;
  }): Promise<void> {
    await this.init();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO analytics_events (id, event_type, portal, touchpoint, session_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.event_type,
        entry.portal,
        String(entry.touchpoint || "").slice(0, 120),
        String(entry.session_id || "").slice(0, 80),
        now
      );
  }

  async getAnalyticsSummary(
    days = 30,
    todayIST = getTodayIST()
  ): Promise<AnalyticsSummary> {
    await this.init();
    const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
    const [drivers, rides, walletTransactions] = await Promise.all([
      this.listDrivers(),
      this.listRides(undefined, 5000),
      this.listWalletTransactions(undefined, 5000),
    ]);
    const pushCountRow = this.db
      .prepare("SELECT COUNT(DISTINCT driver_id) AS cnt FROM push_subscriptions")
      .get();
    const eventRows = this.db
      .prepare(
        "SELECT event_type, portal, touchpoint, session_id, created_at FROM analytics_events WHERE created_at >= ? ORDER BY created_at DESC"
      )
      .all(cutoffIso);

    const events: RawAnalyticsEventRow[] = eventRows.map((r) => ({
      event_type: String(r.event_type) as AnalyticsEventType,
      portal: String(r.portal),
      touchpoint: String(r.touchpoint ?? ""),
      session_id: String(r.session_id ?? ""),
      created_at: String(r.created_at),
    }));

    return buildAnalyticsSummary({
      days,
      todayIST,
      drivers,
      pushEnabledDrivers: Number(pushCountRow?.cnt ?? 0),
      rides,
      walletTransactions,
      events,
    });
  }

  async countDrivers(): Promise<number> {
    await this.init();
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM drivers").get();
    return Number(row?.cnt ?? 0);
  }
}
