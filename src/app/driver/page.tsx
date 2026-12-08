import DriverPortalClient from "@/components/DriverPortalClient";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DriverPage() {
  const db = await getDb();
  const drivers = await db.listDrivers();
  return <DriverPortalClient initialDrivers={drivers} />;
}
