import CustomerBookingClient from "@/components/CustomerBookingClient";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ stand?: string; lat?: string; lng?: string }>;
}) {
  const params = await searchParams;
  const db = await getDb();
  const settings = await db.getSettings();

  const latNum = params.lat ? Number(params.lat) : undefined;
  const lngNum = params.lng ? Number(params.lng) : undefined;

  return (
    <CustomerBookingClient
      initialStand={params.stand}
      initialLat={latNum && !Number.isNaN(latNum) ? latNum : undefined}
      initialLng={lngNum && !Number.isNaN(lngNum) ? lngNum : undefined}
      initialSettings={settings}
    />
  );
}
