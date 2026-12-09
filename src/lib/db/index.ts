import path from "node:path";
import { hashDriverPin } from "../auth";
import { getTodayIST } from "../geo";
import { PostgresDatabaseAdapter } from "./postgres";
import { SqliteDatabaseAdapter } from "./sqlite";
import type { DatabaseAdapter } from "./types";

const globalForDb = globalThis as unknown as {
  __quickerDb?: DatabaseAdapter;
  __quickerSeeded?: Promise<void>;
};

export function createDbAdapter(databaseUrl?: string): DatabaseAdapter {
  const url = databaseUrl || process.env.DATABASE_URL || "file:./data/quicker-auto.db";
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    return new PostgresDatabaseAdapter(url);
  }
  const filePath = url.startsWith("file:") ? url.replace(/^file:/, "") : url;
  const resolved =
    filePath === ":memory:" ? ":memory:" : path.resolve(process.cwd(), filePath);
  return new SqliteDatabaseAdapter(resolved);
}

export async function seedInitialData(db: DatabaseAdapter): Promise<void> {
  await db.init();
  const count = await db.countDrivers();
  if (count > 0) return;

  const today = getTodayIST();
  const demoPinHash = hashDriverPin("1234");

  // 3 Approved Drivers around Kozhinjampara / Nattukal / Athikode, Palakkad + 1 Pending Driver at Athani Hospital
  const d1 = await db.createDriver({
    id: "11111111-1111-4111-8111-111111111101",
    name: "Ramesh Kumar",
    phone: "919845011101",
    auto_number: "KL-70-B-4412",
    license_url: "https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2019004412",
    rc_url: "https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-B-4412",
    approval_status: "APPROVED",
    duty_status: "ON_DUTY",
    wallet_points: 120,
    last_deduction_date: today,
    current_lat: 10.7402,
    current_lng: 76.8346,
    pin_hash: demoPinHash,
  });

  const d2 = await db.createDriver({
    id: "11111111-1111-4111-8111-111111111102",
    name: "Suresh Babu",
    phone: "919845011102",
    auto_number: "KL-70-C-8829",
    license_url: "https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2020008829",
    rc_url: "https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-C-8829",
    approval_status: "APPROVED",
    duty_status: "ON_DUTY",
    wallet_points: 85,
    last_deduction_date: today,
    current_lat: 10.7383,
    current_lng: 76.8169,
    pin_hash: demoPinHash,
  });

  const d3 = await db.createDriver({
    id: "11111111-1111-4111-8111-111111111103",
    name: "Manoj Nair",
    phone: "919845011103",
    auto_number: "KL-70-A-1904",
    license_url: "https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2021001904",
    rc_url: "https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-A-1904",
    approval_status: "APPROVED",
    duty_status: "OFF_DUTY",
    wallet_points: 30,
    last_deduction_date: null,
    current_lat: 10.7518,
    current_lng: 76.8176,
    pin_hash: demoPinHash,
  });

  await db.createDriver({
    id: "11111111-1111-4111-8111-111111111104",
    name: "Imran Hakkim",
    phone: "919845011104",
    auto_number: "KL-70-D-7731",
    license_url: "https://placehold.co/600x380/fef08a/1f2937?text=DL+KL70-2023007731",
    rc_url: "https://placehold.co/600x380/dcfce7/1f2937?text=RC+KL-70-D-7731",
    approval_status: "PENDING",
    duty_status: "OFF_DUTY",
    wallet_points: 0,
    last_deduction_date: null,
    current_lat: 10.7458,
    current_lng: 76.8148,
    pin_hash: demoPinHash,
  });

  // Seed sample wallet ledger entries
  await db.adjustDriverWalletAtomic(d1.id, 0, "ADMIN_TOPUP", "Initial balance verified (120 pts)");
  await db.adjustDriverWalletAtomic(d2.id, 0, "ADMIN_TOPUP", "Weekly pack credited (85 pts)");
  await db.adjustDriverWalletAtomic(d3.id, 0, "ADMIN_TOPUP", "2-Day starter pack (30 pts)");
}

export async function getDb(): Promise<DatabaseAdapter> {
  if (!globalForDb.__quickerDb) {
    globalForDb.__quickerDb = createDbAdapter();
  }
  if (!globalForDb.__quickerSeeded) {
    globalForDb.__quickerSeeded = seedInitialData(globalForDb.__quickerDb);
  }
  await globalForDb.__quickerSeeded;
  return globalForDb.__quickerDb;
}
