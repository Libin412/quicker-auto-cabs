import DriverPortalClient from "@/components/DriverPortalClient";
import { getAuthenticatedDriverId } from "@/lib/auth";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DriverPage() {
  const authedDriverId = await getAuthenticatedDriverId();
  let initialDriver = null;

  if (authedDriverId) {
    const db = await getDb();
    initialDriver = await db.getDriverById(authedDriverId);
  }

  return <DriverPortalClient initialDriver={initialDriver} />;
}
