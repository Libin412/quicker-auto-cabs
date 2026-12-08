-- ==============================================================================
-- Quicker Auto Cabs - Sample Seed Data (Kozhinjampara, Palakkad, Kerala)
-- 10 km hyperlocal coverage: Kozhinjampara, Nattukal, Athikode, Athani Hospital
-- Includes 3 Approved Drivers + 1 Pending Driver + Initial Wallet Logs
-- ==============================================================================

INSERT INTO system_settings (id, search_radius_km, daily_deduction_cost, base_fare, per_km_fare)
VALUES (1, 10.0, 15, 30, 15)
ON CONFLICT (id) DO UPDATE SET search_radius_km = 10.0;

INSERT INTO drivers (
  id, name, phone, auto_number, license_url, rc_url,
  approval_status, duty_status, wallet_points, last_deduction_date,
  current_lat, current_lng
) VALUES
  (
    '11111111-1111-4111-8111-111111111101',
    'Ramesh Kumar',
    '919845011101',
    'KL-70-B-4412',
    'https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2019004412',
    'https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-B-4412',
    'APPROVED',
    'ON_DUTY',
    120,
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'),
    10.7402,
    76.8346
  ),
  (
    '11111111-1111-4111-8111-111111111102',
    'Suresh Babu',
    '919845011102',
    'KL-70-C-8829',
    'https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2020008829',
    'https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-C-8829',
    'APPROVED',
    'ON_DUTY',
    85,
    TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'),
    10.7383,
    76.8169
  ),
  (
    '11111111-1111-4111-8111-111111111103',
    'Manoj Nair',
    '919845011103',
    'KL-70-A-1904',
    'https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2021001904',
    'https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-A-1904',
    'APPROVED',
    'OFF_DUTY',
    30,
    NULL,
    10.7518,
    76.8176
  ),
  (
    '11111111-1111-4111-8111-111111111104',
    'Imran Hakkim',
    '919845011104',
    'KL-70-D-7731',
    'https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2023007731',
    'https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-D-7731',
    'PENDING',
    'OFF_DUTY',
    0,
    NULL,
    10.7458,
    76.8148
  )
ON CONFLICT (phone) DO NOTHING;

INSERT INTO wallet_transactions (driver_id, points_change, type, note)
VALUES
  ('11111111-1111-4111-8111-111111111101', 135, 'ADMIN_TOPUP', 'Initial UPI Weekly + Bonus Pack'),
  ('11111111-1111-4111-8111-111111111101', -15, 'DAILY_DEDUCTION', 'Daily On-Duty Pass'),
  ('11111111-1111-4111-8111-111111111102', 100, 'ADMIN_TOPUP', 'Weekly Pack via UPI QR'),
  ('11111111-1111-4111-8111-111111111102', -15, 'DAILY_DEDUCTION', 'Daily On-Duty Pass'),
  ('11111111-1111-4111-8111-111111111103', 30, 'ADMIN_TOPUP', '2-Day Starter Balance')
ON CONFLICT DO NOTHING;
