-- ==============================================================================
-- Quicker Auto Cabs - PostgreSQL Schema with Geospatial Indexing
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "cube";
CREATE EXTENSION IF NOT EXISTS "earthdistance";

CREATE TABLE IF NOT EXISTS drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  auto_number TEXT NOT NULL,
  license_url TEXT DEFAULT '',
  rc_url TEXT DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (approval_status IN ('PENDING', 'APPROVED', 'REJECTED')),
  duty_status TEXT NOT NULL DEFAULT 'OFF_DUTY'
    CHECK (duty_status IN ('ON_DUTY', 'OFF_DUTY')),
  wallet_points INTEGER NOT NULL DEFAULT 0 CHECK (wallet_points >= 0),
  last_deduction_date TEXT DEFAULT NULL, -- YYYY-MM-DD in Asia/Kolkata
  last_ride_at TIMESTAMPTZ DEFAULT NULL,
  current_lat DOUBLE PRECISION DEFAULT NULL,
  current_lng DOUBLE PRECISION DEFAULT NULL,
  fcm_token TEXT DEFAULT NULL,
  pin_hash TEXT DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Geospatial GiST index for fast radius queries via earthdistance
CREATE INDEX IF NOT EXISTS idx_drivers_geo_earth
  ON drivers USING GIST (ll_to_earth(current_lat, current_lng))
  WHERE approval_status = 'APPROVED' AND duty_status = 'ON_DUTY'
    AND current_lat IS NOT NULL AND current_lng IS NOT NULL;

-- Composite bounding-box index for fast fallback filtering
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
  status TEXT NOT NULL DEFAULT 'SEARCHING'
    CHECK (status IN ('SEARCHING', 'ACCEPTED', 'COMPLETED', 'CANCELLED')),
  assigned_driver_id UUID REFERENCES drivers(id) ON DELETE SET NULL,
  notified_driver_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  excluded_driver_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_alerted_at TIMESTAMPTZ DEFAULT NOW(),
  accepted_at TIMESTAMPTZ DEFAULT NULL,
  driver_arrived_at TIMESTAMPTZ DEFAULT NULL,
  completed_at TIMESTAMPTZ DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_rides_status_created ON rides (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rides_driver ON rides (assigned_driver_id, status);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  points_change INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('ADMIN_TOPUP', 'DAILY_DEDUCTION', 'ADMIN_DEDUCTION')),
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_driver ON wallet_transactions (driver_id, created_at DESC);

CREATE TABLE IF NOT EXISTS system_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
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

INSERT INTO system_settings (id, search_radius_km, daily_deduction_cost, base_fare, per_km_fare, whatsapp_alerts_enabled, show_fare_to_customer)
VALUES (1, 10.0, 15, 30, 15, FALSE, TRUE)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subs_driver ON push_subscriptions (driver_id);

CREATE TABLE IF NOT EXISTS whatsapp_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  recipient_phone TEXT NOT NULL,
  message_type TEXT NOT NULL,
  content TEXT NOT NULL,
  payload_json JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_logs_created ON whatsapp_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS analytics_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  portal TEXT NOT NULL,
  touchpoint TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_type_created ON analytics_events (event_type, created_at DESC);
