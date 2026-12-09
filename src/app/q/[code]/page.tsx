import CustomerBookingClient from "@/components/CustomerBookingClient";
import { getDb } from "@/lib/db";
import { getStandByCode, STAND_PRESETS } from "@/lib/stands";

export const dynamic = "force-dynamic";

export default async function ShortQrStandPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const stand = getStandByCode(code) ?? STAND_PRESETS[0];
  const db = await getDb();
  const settings = await db.getSettings();

  return (
    <CustomerBookingClient
      initialStand={stand.name}
      initialLat={stand.lat}
      initialLng={stand.lng}
      initialSettings={settings}
    />
  );
}
