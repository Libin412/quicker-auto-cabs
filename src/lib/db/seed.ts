import { createDbAdapter, seedInitialData } from "./index";

async function main() {
  const db = createDbAdapter();
  await seedInitialData(db);
  const drivers = await db.listDrivers();
  console.log(`Seed complete. Total drivers in database: ${drivers.length}`);
  for (const d of drivers) {
    console.log(
      ` - ${d.name} (${d.auto_number}) | ${d.approval_status} | ${d.duty_status} | ${d.wallet_points} pts | (${d.current_lat}, ${d.current_lng})`
    );
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
