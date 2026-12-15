import { Pool, type PoolClient } from "pg";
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
    last_ride_at: row.last_ride_at
      ? new Date(String(row.last_ride_at)).toISOString()
      : null,
    current_lat: row.current_lat == null ? null : Number(row.current_lat),
    current_lng: row.current_lng == null ? null : Number(row.current_lng),
    fcm_token: row.fcm_token == null ? null : String(row.fcm_token),
    has_pin: Boolean(row.pin_hash),
    created_at: new Date(String(row.created_at)).toISOString(),
    updated_at: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapRide(row: Record<string, unknown>): Ride {
  const notified = Array.isArray(row.notified_driver_ids)
    ? row.notified_driver_ids.map(String)
    : [];
  const excluded = Array.isArray(row.excluded_driver_ids)
    ? row.excluded_driver_ids.map(String)
    : [];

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
    notified_driver_ids: notified,
    excluded_driver_ids: excluded,
    created_at: new Date(String(row.created_at)).toISOString(),
    last_alerted_at: row.last_alerted_at
      ? new Date(String(row.last_alerted_at)).toISOString()
      : null,
    accepted_at: row.accepted_at
      ? new Date(String(row.accepted_at)).toISOString()
      : null,
    driver_arrived_at: row.driver_arrived_at
      ? new Date(String(row.driver_arrived_at)).toISOString()
      : null,
    completed_at: row.completed_at
      ? new Date(String(row.completed_at)).toISOString()
      : null,
  };
}

export class PostgresDatabaseAdapter implements DatabaseAdapter {
  private pool: Pool;
  private initialized = false;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  private async withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.pool.query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";
      CREATE TABLE IF NOT EXISTS drivers (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL,
        phone TEXT NOT NULL UNIQUE,
        auto_number TEXT NOT NULL,
        license_url TEXT DEFAULT '',
        rc_url TEXT DEFAULT '',
        approval_status TEXT NOT NULL DEFAULT 'PENDING',
        duty_status TEXT NOT NULL DEFAULT 'OFF_DUTY',
        wallet_points INTEGER NOT NULL DEFAULT 0 CHECK (wallet_points >= 0),
        last_deduction_date TEXT DEFAULT NULL,
        last_ride_at TIMESTAMPTZ DEFAULT NULL,
        current_lat DOUBLE PRECISION DEFAULT NULL,
        current_lng DOUBLE PRECISION DEFAULT NULL,
        fcm_token TEXT DEFAULT NULL,
        pin_hash TEXT DEFAULT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE drivers ADD COLUMN IF NOT EXISTS pin_hash TEXT DEFAULT NULL;
      ALTER TABLE drivers ADD COLUMN IF NOT EXISTS last_ride_at TIMESTAMPTZ DEFAULT NULL;
      CREATE INDEX IF NOT EXISTS idx_drivers_active_coords
        ON drivers (approval_status, duty_status, current_lat, current_lng);

      CREATE TABLE IF NOT EXISTS rides (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        pickup_address TEXT NOT NULL,
        pickup_lat DOUBLE PRECISION NOT NULL,
        pickup_lng DOUBLE PRECISION NOT NULL,
        drop_address TEXT NOT NULL,
        drop_lat DOUBLE PRECISION NOT NULL,
        drop_lng DOUBLE PRECISION NOT NULL,
        distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
        estimated_fare INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'SEARCHING',
        assigned_driver_id UUID REFERENCES drivers(id) ON DELETE SET NULL,
        notified_driver_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        excluded_driver_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_alerted_at TIMESTAMPTZ DEFAULT NOW(),
        accepted_at TIMESTAMPTZ DEFAULT NULL,
        driver_arrived_at TIMESTAMPTZ DEFAULT NULL,
        completed_at TIMESTAMPTZ DEFAULT NULL
      );
      ALTER TABLE rides ADD COLUMN IF NOT EXISTS driver_arrived_at TIMESTAMPTZ DEFAULT NULL;
      ALTER TABLE rides ADD COLUMN IF NOT EXISTS last_alerted_at TIMESTAMPTZ DEFAULT NOW();

      CREATE TABLE IF NOT EXISTS wallet_transactions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
        points_change INTEGER NOT NULL,
        type TEXT NOT NULL,
        note TEXT DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS system_settings (
        id INTEGER PRIMARY KEY DEFAULT 1,
        search_radius_km DOUBLE PRECISION NOT NULL DEFAULT 10.0,
        daily_deduction_cost INTEGER NOT NULL DEFAULT 15,
        base_fare INTEGER NOT NULL DEFAULT 30,
        per_km_fare INTEGER NOT NULL DEFAULT 15,
        whatsapp_alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        show_fare_to_customer BOOLEAN NOT NULL DEFAULT TRUE,
        vapid_public_key TEXT DEFAULT NULL,
        vapid_private_key TEXT DEFAULT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS whatsapp_alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS show_fare_to_customer BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS vapid_public_key TEXT DEFAULT NULL;
      ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS vapid_private_key TEXT DEFAULT NULL;
      INSERT INTO system_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        driver_id UUID NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_push_subs_driver
        ON push_subscriptions (driver_id);

      CREATE TABLE IF NOT EXISTS whatsapp_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        direction TEXT NOT NULL,
        recipient_phone TEXT NOT NULL,
        message_type TEXT NOT NULL,
        content TEXT NOT NULL,
        payload_json JSONB DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS analytics_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        event_type TEXT NOT NULL,
        portal TEXT NOT NULL,
        touchpoint TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_analytics_created
        ON analytics_events (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_analytics_type_created
        ON analytics_events (event_type, created_at DESC);
    `);
    this.initialized = true;
  }

  async getSettings(): Promise<SystemSettings> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM system_settings WHERE id = 1"
    );
    const r = rows[0];
    return {
      id: 1,
      search_radius_km: Number(r.search_radius_km),
      daily_deduction_cost: Number(r.daily_deduction_cost),
      base_fare: Number(r.base_fare),
      per_km_fare: Number(r.per_km_fare),
      whatsapp_alerts_enabled: Boolean(r.whatsapp_alerts_enabled ?? false),
      show_fare_to_customer: Boolean(r.show_fare_to_customer ?? true),
      updated_at: new Date(String(r.updated_at)).toISOString(),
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
    const cur = await this.getSettings();
    const { rows } = await this.pool.query(
      `UPDATE system_settings
       SET search_radius_km = $1, daily_deduction_cost = $2, base_fare = $3, per_km_fare = $4, whatsapp_alerts_enabled = $5, show_fare_to_customer = $6, updated_at = NOW()
       WHERE id = 1 RETURNING *`,
      [
        patch.search_radius_km ?? cur.search_radius_km,
        patch.daily_deduction_cost ?? cur.daily_deduction_cost,
        patch.base_fare ?? cur.base_fare,
        patch.per_km_fare ?? cur.per_km_fare,
        patch.whatsapp_alerts_enabled ?? cur.whatsapp_alerts_enabled,
        patch.show_fare_to_customer ?? cur.show_fare_to_customer,
      ]
    );
    const r = rows[0];
    return {
      id: 1,
      search_radius_km: Number(r.search_radius_km),
      daily_deduction_cost: Number(r.daily_deduction_cost),
      base_fare: Number(r.base_fare),
      per_km_fare: Number(r.per_km_fare),
      whatsapp_alerts_enabled: Boolean(r.whatsapp_alerts_enabled ?? false),
      show_fare_to_customer: Boolean(r.show_fare_to_customer ?? true),
      updated_at: new Date(String(r.updated_at)).toISOString(),
    };
  }

  async listDrivers(): Promise<Driver[]> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM drivers ORDER BY created_at ASC"
    );
    return rows.map(mapDriver);
  }

  async getDriverById(id: string): Promise<Driver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM drivers WHERE id = $1",
      [id]
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async getDriverByPhone(phone: string): Promise<Driver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM drivers WHERE phone = $1",
      [normalizePhone(phone)]
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async getDriverAuthByPhone(
    phone: string
  ): Promise<{ driver: Driver; pinHash: string | null } | null> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM drivers WHERE phone = $1",
      [normalizePhone(phone)]
    );
    if (!rows[0]) return null;
    return {
      driver: mapDriver(rows[0]),
      pinHash: rows[0].pin_hash == null ? null : String(rows[0].pin_hash),
    };
  }

  async createDriver(input: CreateDriverInput): Promise<Driver> {
    await this.init();
    const { rows } = await this.pool.query(
      `INSERT INTO drivers (
        id, name, phone, auto_number, license_url, rc_url,
        approval_status, duty_status, wallet_points, last_deduction_date,
        current_lat, current_lng, pin_hash
      ) VALUES (
        COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11, $12, $13
      ) RETURNING *`,
      [
        input.id ?? null,
        input.name.trim(),
        normalizePhone(input.phone),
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
      ]
    );
    return mapDriver(rows[0]);
  }

  async updateDriverPinHash(
    id: string,
    pinHash: string
  ): Promise<Driver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      "UPDATE drivers SET pin_hash = $1, updated_at = NOW() WHERE id = $2 RETURNING *",
      [pinHash, id]
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async updateDriverApproval(
    id: string,
    status: ApprovalStatus
  ): Promise<Driver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      status !== "APPROVED"
        ? `UPDATE drivers SET approval_status = $1, duty_status = 'OFF_DUTY', updated_at = NOW() WHERE id = $2 RETURNING *`
        : `UPDATE drivers SET approval_status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
      [status, id]
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async updateDriverDocuments(
    id: string,
    licenseUrl: string,
    rcUrl: string
  ): Promise<Driver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      `UPDATE drivers SET license_url = $1, rc_url = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
      [licenseUrl, rcUrl, id]
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async updateDriverLocation(
    id: string,
    lat: number,
    lng: number,
    fcmToken?: string | null
  ): Promise<Driver | null> {
    await this.init();
    const { rows } =
      fcmToken !== undefined
        ? await this.pool.query(
            `UPDATE drivers SET current_lat = $1, current_lng = $2, fcm_token = $3, updated_at = NOW() WHERE id = $4 RETURNING *`,
            [lat, lng, fcmToken, id]
          )
        : await this.pool.query(
            `UPDATE drivers SET current_lat = $1, current_lng = $2, updated_at = NOW() WHERE id = $3 RETURNING *`,
            [lat, lng, id]
          );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async goOnDutyWithDailyDeductionAtomic(
    driverId: string,
    todayIST: string,
    dailyCost: number
  ): Promise<DutyToggleResult> {
    await this.init();
    return this.withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM drivers WHERE id = $1 FOR UPDATE",
        [driverId]
      );
      if (!rows[0]) {
        return {
          ok: false,
          reason: "NOT_FOUND",
          deductedPoints: 0,
          alreadyDeductedToday: false,
          driver: null,
        };
      }
      const driver = mapDriver(rows[0]);
      if (driver.approval_status !== "APPROVED") {
        return {
          ok: false,
          reason: "NOT_APPROVED",
          deductedPoints: 0,
          alreadyDeductedToday: false,
          driver,
        };
      }

      if (driver.last_deduction_date === todayIST) {
        const upd = await client.query(
          `UPDATE drivers SET duty_status = 'ON_DUTY', updated_at = NOW() WHERE id = $1 RETURNING *`,
          [driverId]
        );
        return {
          ok: true,
          deductedPoints: 0,
          alreadyDeductedToday: true,
          driver: mapDriver(upd.rows[0]),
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

      const upd = await client.query(
        `UPDATE drivers
         SET wallet_points = wallet_points - $1,
             last_deduction_date = $2,
             duty_status = 'ON_DUTY',
             updated_at = NOW()
         WHERE id = $3 AND wallet_points >= $1
         RETURNING *`,
        [dailyCost, todayIST, driverId]
      );

      await client.query(
        `INSERT INTO wallet_transactions (driver_id, points_change, type, note)
         VALUES ($1, $2, 'DAILY_DEDUCTION', $3)`,
        [driverId, -dailyCost, `Daily On-Duty Pass (${todayIST})`]
      );

      return {
        ok: true,
        deductedPoints: dailyCost,
        alreadyDeductedToday: false,
        driver: mapDriver(upd.rows[0]),
      };
    });
  }

  async goOffDuty(driverId: string): Promise<Driver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      `UPDATE drivers SET duty_status = 'OFF_DUTY', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [driverId]
    );
    return rows[0] ? mapDriver(rows[0]) : null;
  }

  async adjustDriverWalletAtomic(
    driverId: string,
    pointsChange: number,
    type: WalletTxType,
    note: string
  ): Promise<{ driver: Driver; transaction: WalletTransaction }> {
    await this.init();
    return this.withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM drivers WHERE id = $1 FOR UPDATE",
        [driverId]
      );
      if (!rows[0]) throw new Error("Driver not found");
      const current = mapDriver(rows[0]);
      if (current.wallet_points + pointsChange < 0) {
        throw new Error("Wallet balance cannot go below zero");
      }
      const upd = await client.query(
        `UPDATE drivers SET wallet_points = wallet_points + $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [pointsChange, driverId]
      );
      const txRes = await client.query(
        `INSERT INTO wallet_transactions (driver_id, points_change, type, note)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [driverId, pointsChange, type, note]
      );
      const updated = mapDriver(upd.rows[0]);
      const tx = txRes.rows[0];
      return {
        driver: updated,
        transaction: {
          id: String(tx.id),
          driver_id: driverId,
          driver_name: updated.name,
          driver_phone: updated.phone,
          auto_number: updated.auto_number,
          points_change: Number(tx.points_change),
          type: tx.type as WalletTxType,
          note: String(tx.note ?? ""),
          created_at: new Date(String(tx.created_at)).toISOString(),
        },
      };
    });
  }

  async listWalletTransactions(
    driverId?: string,
    limit = 100
  ): Promise<WalletTransaction[]> {
    await this.init();
    const { rows } = driverId
      ? await this.pool.query(
          `SELECT wt.*, d.name AS driver_name, d.phone AS driver_phone, d.auto_number
           FROM wallet_transactions wt
           JOIN drivers d ON d.id = wt.driver_id
           WHERE wt.driver_id = $1
           ORDER BY wt.created_at DESC LIMIT $2`,
          [driverId, limit]
        )
      : await this.pool.query(
          `SELECT wt.*, d.name AS driver_name, d.phone AS driver_phone, d.auto_number
           FROM wallet_transactions wt
           JOIN drivers d ON d.id = wt.driver_id
           ORDER BY wt.created_at DESC LIMIT $1`,
          [limit]
        );
    return rows.map((r) => ({
      id: String(r.id),
      driver_id: String(r.driver_id),
      driver_name: String(r.driver_name),
      driver_phone: String(r.driver_phone),
      auto_number: String(r.auto_number),
      points_change: Number(r.points_change),
      type: r.type as WalletTxType,
      note: String(r.note ?? ""),
      created_at: new Date(String(r.created_at)).toISOString(),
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
    const { rows } = await this.pool.query(
      `SELECT * FROM drivers
       WHERE approval_status = 'APPROVED'
         AND duty_status = 'ON_DUTY'
         AND current_lat IS NOT NULL
         AND current_lng IS NOT NULL
         AND current_lat BETWEEN $1 AND $2
         AND current_lng BETWEEN $3 AND $4
         AND (last_deduction_date = $5 OR wallet_points >= $6)
         AND id NOT IN (
           SELECT assigned_driver_id FROM rides
           WHERE status = 'ACCEPTED' AND assigned_driver_id IS NOT NULL
         )`,
      [box.minLat, box.maxLat, box.minLng, box.maxLng, todayIST, dailyCost]
    );
    const excluded = new Set(excludeDriverIds);
    const out: DriverWithDistance[] = [];
    for (const row of rows) {
      const d = mapDriver(row);
      if (excluded.has(d.id) || d.current_lat == null || d.current_lng == null)
        continue;
      const dist = haversineDistanceKm(
        pickupLat,
        pickupLng,
        d.current_lat,
        d.current_lng
      );
      if (dist <= radiusKm) out.push({ ...d, distance_km: dist });
    }
    return rankDriversForFairDispatch(out);
  }

  private async hydrateRide(
    row: Record<string, unknown>
  ): Promise<RideWithDriver> {
    const ride = mapRide(row);
    let assigned_driver: RideWithDriver["assigned_driver"] = null;
    if (ride.assigned_driver_id) {
      const d = await this.getDriverById(ride.assigned_driver_id);
      if (d) {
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
    const { rows } = await this.pool.query(
      `INSERT INTO rides (
        customer_name, customer_phone, pickup_address, pickup_lat, pickup_lng,
        drop_address, drop_lat, drop_lng, distance_km, estimated_fare,
        status, notified_driver_ids, last_alerted_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'SEARCHING', $11::jsonb, NOW())
      RETURNING *`,
      [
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
      ]
    );
    return this.hydrateRide(rows[0]);
  }

  async getRideById(id: string): Promise<RideWithDriver | null> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM rides WHERE id = $1",
      [id]
    );
    return rows[0] ? this.hydrateRide(rows[0]) : null;
  }

  async listRides(status?: RideStatus, limit = 100): Promise<RideWithDriver[]> {
    await this.init();
    const { rows } = status
      ? await this.pool.query(
          "SELECT * FROM rides WHERE status = $1 ORDER BY created_at DESC LIMIT $2",
          [status, limit]
        )
      : await this.pool.query(
          "SELECT * FROM rides ORDER BY created_at DESC LIMIT $1",
          [limit]
        );
    return Promise.all(rows.map((r) => this.hydrateRide(r)));
  }

  async updateRideNotifiedDrivers(
    rideId: string,
    driverIds: string[]
  ): Promise<RideWithDriver | null> {
    await this.init();
    await this.pool.query(
      "UPDATE rides SET notified_driver_ids = $1::jsonb WHERE id = $2",
      [JSON.stringify(driverIds), rideId]
    );
    return this.getRideById(rideId);
  }

  async acceptRideAtomic(
    rideId: string,
    driverId: string
  ): Promise<AcceptRideResult> {
    await this.init();
    return this.withTx(async (client) => {
      const dRes = await client.query("SELECT * FROM drivers WHERE id = $1", [
        driverId,
      ]);
      if (!dRes.rows[0]) {
        return {
          ok: false,
          reason: "DRIVER_NOT_FOUND",
          ride: null,
          driver: null,
        };
      }
      const driver = mapDriver(dRes.rows[0]);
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

      const upd = await client.query(
        `UPDATE rides
         SET status = 'ACCEPTED', assigned_driver_id = $1, accepted_at = NOW()
         WHERE id = $2 AND status = 'SEARCHING'
         RETURNING *`,
        [driverId, rideId]
      );

      if (upd.rowCount === 0) {
        const curRes = await client.query("SELECT * FROM rides WHERE id = $1", [
          rideId,
        ]);
        if (!curRes.rows[0]) {
          return {
            ok: false,
            reason: "RIDE_NOT_FOUND",
            ride: null,
            driver,
          };
        }
        const hydrated = await this.hydrateRide(curRes.rows[0]);
        const reason =
          hydrated.status === "CANCELLED"
            ? "RIDE_CANCELLED"
            : hydrated.status === "COMPLETED"
            ? "RIDE_COMPLETED"
            : "ALREADY_TAKEN";
        return { ok: false, reason, ride: hydrated, driver };
      }

      await client.query(
        `UPDATE drivers SET last_ride_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [driverId]
      );

      return {
        ok: true,
        ride: await this.hydrateRide(upd.rows[0]),
        driver,
      };
    });
  }

  async rejectRideByDriver(
    rideId: string,
    driverId: string
  ): Promise<RideWithDriver | null> {
    await this.init();
    const updated = await this.withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM rides WHERE id = $1 FOR UPDATE",
        [rideId]
      );
      if (!rows[0] || rows[0].status !== "SEARCHING") return false;

      const ride = mapRide(rows[0]);
      const notified = ride.notified_driver_ids.filter(
        (id) => id !== driverId
      );
      const excluded = [...ride.excluded_driver_ids];
      if (!excluded.includes(driverId)) {
        excluded.push(driverId);
      }

      await client.query(
        `UPDATE rides
         SET notified_driver_ids = $1::jsonb, excluded_driver_ids = $2::jsonb
         WHERE id = $3 AND status = 'SEARCHING'`,
        [JSON.stringify(notified), JSON.stringify(excluded), rideId]
      );
      return true;
    });
    return updated ? this.getRideById(rideId) : null;
  }

  async escalateRideAtomic(
    rideId: string,
    nextDriverIds: string[],
    onlyIfAlertedBeforeIso?: string
  ): Promise<EscalateRideResult> {
    await this.init();
    return this.withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM rides WHERE id = $1 FOR UPDATE",
        [rideId]
      );
      if (!rows[0] || rows[0].status !== "SEARCHING") {
        return { escalated: false, timedOutDriverIds: [], ride: null };
      }

      const current = mapRide(rows[0]);
      const lastAlerted = current.last_alerted_at || current.created_at;
      if (onlyIfAlertedBeforeIso && lastAlerted > onlyIfAlertedBeforeIso) {
        return {
          escalated: false,
          timedOutDriverIds: [],
          ride: await this.hydrateRide(rows[0]),
        };
      }

      const timedOutDriverIds = [...current.notified_driver_ids];
      const excluded = new Set(current.excluded_driver_ids);
      for (const id of timedOutDriverIds) {
        excluded.add(id);
      }

      const upd = await client.query(
        `UPDATE rides
         SET notified_driver_ids = $1::jsonb,
             excluded_driver_ids = $2::jsonb,
             last_alerted_at = NOW()
         WHERE id = $3 AND status = 'SEARCHING'
         RETURNING *`,
        [
          JSON.stringify(nextDriverIds),
          JSON.stringify(Array.from(excluded)),
          rideId,
        ]
      );
      return {
        escalated: true,
        timedOutDriverIds,
        ride: upd.rows[0] ? await this.hydrateRide(upd.rows[0]) : null,
      };
    });
  }

  async cancelRide(rideId: string): Promise<RideWithDriver | null> {
    await this.init();
    await this.pool.query(
      `UPDATE rides SET status = 'CANCELLED' WHERE id = $1 AND status IN ('SEARCHING', 'ACCEPTED')`,
      [rideId]
    );
    return this.getRideById(rideId);
  }

  async reopenRideSearch(
    rideId: string,
    excludeDriverId: string | null,
    notifiedDriverIds: string[],
    resetExcluded = false
  ): Promise<RideWithDriver | null> {
    await this.init();
    await this.withTx(async (client) => {
      const { rows } = await client.query(
        "SELECT * FROM rides WHERE id = $1 FOR UPDATE",
        [rideId]
      );
      if (!rows[0]) return;
      const current = mapRide(rows[0]);
      const excluded = resetExcluded ? [] : [...current.excluded_driver_ids];
      if (excludeDriverId && !excluded.includes(excludeDriverId)) {
        excluded.push(excludeDriverId);
      }
      await client.query(
        `UPDATE rides
         SET status = 'SEARCHING',
             assigned_driver_id = NULL,
             accepted_at = NULL,
             driver_arrived_at = NULL,
             last_alerted_at = NOW(),
             excluded_driver_ids = $1::jsonb,
             notified_driver_ids = $2::jsonb
         WHERE id = $3`,
        [JSON.stringify(excluded), JSON.stringify(notifiedDriverIds), rideId]
      );
    });
    return this.getRideById(rideId);
  }

  async markDriverArrived(
    rideId: string,
    driverId: string
  ): Promise<RideWithDriver | null> {
    await this.init();
    const { rowCount } = await this.pool.query(
      `UPDATE rides
       SET driver_arrived_at = COALESCE(driver_arrived_at, NOW())
       WHERE id = $1 AND status = 'ACCEPTED' AND assigned_driver_id = $2`,
      [rideId, driverId]
    );
    if (!rowCount) return null;
    return this.getRideById(rideId);
  }

  async completeRide(rideId: string): Promise<RideWithDriver | null> {
    await this.init();
    await this.withTx(async (client) => {
      const upd = await client.query(
        `UPDATE rides SET status = 'COMPLETED', completed_at = NOW() WHERE id = $1 AND status = 'ACCEPTED' RETURNING assigned_driver_id`,
        [rideId]
      );
      if (upd.rows[0]?.assigned_driver_id) {
        await client.query(
          `UPDATE drivers SET last_ride_at = NOW(), updated_at = NOW() WHERE id = $1`,
          [upd.rows[0].assigned_driver_id]
        );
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
    const { rows } = await this.pool.query(
      `INSERT INTO whatsapp_logs (direction, recipient_phone, message_type, content, payload_json)
       VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
      [
        entry.direction,
        normalizePhone(entry.recipient_phone),
        entry.message_type,
        entry.content,
        JSON.stringify(entry.payload_json ?? {}),
      ]
    );
    const r = rows[0];
    return {
      id: String(r.id),
      direction: r.direction as "OUTBOUND" | "INBOUND",
      recipient_phone: String(r.recipient_phone),
      message_type: String(r.message_type),
      content: String(r.content),
      payload_json: (r.payload_json as Record<string, unknown>) ?? {},
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }

  async listWhatsAppLogs(limit = 50): Promise<WhatsAppLog[]> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM whatsapp_logs ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      direction: r.direction as "OUTBOUND" | "INBOUND",
      recipient_phone: String(r.recipient_phone),
      message_type: String(r.message_type),
      content: String(r.content),
      payload_json: (r.payload_json as Record<string, unknown>) ?? {},
      created_at: new Date(String(r.created_at)).toISOString(),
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
    const { rows } = await this.pool.query(
      "SELECT vapid_public_key, vapid_private_key FROM system_settings WHERE id = 1"
    );
    if (rows[0]?.vapid_public_key && rows[0]?.vapid_private_key) {
      return {
        publicKey: String(rows[0].vapid_public_key),
        privateKey: String(rows[0].vapid_private_key),
      };
    }
    const keys = webpush.generateVAPIDKeys();
    await this.pool.query(
      `UPDATE system_settings
       SET vapid_public_key = COALESCE(vapid_public_key, $1),
           vapid_private_key = COALESCE(vapid_private_key, $2)
       WHERE id = 1`,
      [keys.publicKey, keys.privateKey]
    );
    const check = await this.pool.query(
      "SELECT vapid_public_key, vapid_private_key FROM system_settings WHERE id = 1"
    );
    return {
      publicKey: String(check.rows[0]?.vapid_public_key || keys.publicKey),
      privateKey: String(check.rows[0]?.vapid_private_key || keys.privateKey),
    };
  }

  async saveDriverPushSubscription(
    driverId: string,
    sub: { endpoint: string; p256dh: string; auth: string }
  ): Promise<void> {
    await this.init();
    await this.pool.query(
      `INSERT INTO push_subscriptions (driver_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE SET
         driver_id = EXCLUDED.driver_id,
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         updated_at = NOW()`,
      [driverId, sub.endpoint, sub.p256dh, sub.auth]
    );
  }

  async listDriverPushSubscriptions(
    driverIds: string[]
  ): Promise<DriverPushSubscription[]> {
    if (driverIds.length === 0) return [];
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT * FROM push_subscriptions WHERE driver_id = ANY($1::uuid[])",
      [driverIds]
    );
    return rows.map((r) => ({
      id: String(r.id),
      driver_id: String(r.driver_id),
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));
  }

  async deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    await this.init();
    await this.pool.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [
      endpoint,
    ]);
  }

  async recordAnalyticsEvent(entry: {
    event_type: AnalyticsEventType;
    portal: AnalyticsPortal;
    touchpoint?: string;
    session_id?: string;
  }): Promise<void> {
    await this.init();
    await this.pool.query(
      `INSERT INTO analytics_events (event_type, portal, touchpoint, session_id)
       VALUES ($1, $2, $3, $4)`,
      [
        entry.event_type,
        entry.portal,
        String(entry.touchpoint || "").slice(0, 120),
        String(entry.session_id || "").slice(0, 80),
      ]
    );
  }

  async getAnalyticsSummary(
    days = 30,
    todayIST = getTodayIST()
  ): Promise<AnalyticsSummary> {
    await this.init();
    const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
    const [drivers, rides, walletTransactions, pushRes, eventRes] =
      await Promise.all([
        this.listDrivers(),
        this.listRides(undefined, 5000),
        this.listWalletTransactions(undefined, 5000),
        this.pool.query(
          "SELECT COUNT(DISTINCT driver_id)::int AS cnt FROM push_subscriptions"
        ),
        this.pool.query(
          "SELECT event_type, portal, touchpoint, session_id, created_at FROM analytics_events WHERE created_at >= $1 ORDER BY created_at DESC",
          [cutoffIso]
        ),
      ]);

    const events: RawAnalyticsEventRow[] = eventRes.rows.map((r) => ({
      event_type: String(r.event_type) as AnalyticsEventType,
      portal: String(r.portal),
      touchpoint: String(r.touchpoint ?? ""),
      session_id: String(r.session_id ?? ""),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));

    return buildAnalyticsSummary({
      days,
      todayIST,
      drivers,
      pushEnabledDrivers: Number(pushRes.rows[0]?.cnt ?? 0),
      rides,
      walletTransactions,
      events,
    });
  }

  async countDrivers(): Promise<number> {
    await this.init();
    const { rows } = await this.pool.query(
      "SELECT COUNT(*)::int AS cnt FROM drivers"
    );
    return Number(rows[0]?.cnt ?? 0);
  }
}
