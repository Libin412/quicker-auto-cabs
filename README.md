# Quicker Auto Cabs — Hyperlocal Auto-Rickshaw Booking Platform (MVP)

Mobile-first QR-to-Web auto-rickshaw booking platform powered by **Next.js (App Router)**, **OpenStreetMap (Leaflet + Nominatim + OSRM)**, **Server-Sent Events (SSE)**, **PostgreSQL** (with zero-setup SQLite local dev adapter), and a **Single Meta WhatsApp Business Cloud API Number** (1-on-1 driver/customer messaging only).

---

## 1. Project Folder Structure

```text
.
├── .env.example                    # Meta WhatsApp Cloud API, PostgreSQL, Admin & Maps config
├── .env.local                      # Pre-configured local dev env (SQLite + WhatsApp Mock Mode)
├── db/
│   ├── schema.sql                  # PostgreSQL DDL with cube/earthdistance GiST geospatial index
│   └── seed.sql                    # Sample seed SQL (3 approved drivers + 1 pending driver)
├── src/
│   ├── app/
│   │   ├── page.tsx                # Customer QR Booking Page (/?stand=...&lat=...&lng=...)
│   │   ├── book/page.tsx           # Alias route for QR stand links
│   │   ├── driver/page.tsx         # Driver Companion Web App (Duty toggle + Loud Audio Alerts)
│   │   ├── admin/page.tsx          # Password-protected Admin Dashboard
│   │   └── api/
│   │       ├── admin/auth/route.ts
│   │       ├── admin/transactions/route.ts
│   │       ├── drivers/route.ts
│   │       ├── drivers/[id]/route.ts
│   │       ├── drivers/[id]/duty/route.ts
│   │       ├── drivers/[id]/wallet/route.ts
│   │       ├── events/stream/route.ts
│   │       ├── geocode/route.ts
│   │       ├── health/route.ts
│   │       ├── rides/route.ts
│   │       ├── rides/[id]/route.ts
│   │       ├── rides/[id]/accept/route.ts
│   │       ├── rides/[id]/cancel/route.ts
│   │       ├── rides/[id]/complete/route.ts
│   │       ├── settings/route.ts
│   │       ├── whatsapp/logs/route.ts
│   │       └── whatsapp/webhook/route.ts
│   ├── components/
│   │   ├── AdminDashboardClient.tsx
│   │   ├── CustomerBookingClient.tsx
│   │   ├── DriverPortalClient.tsx
│   │   └── MapView.tsx
│   └── lib/
│       ├── auth.ts                 # HMAC-SHA256 Admin cookie auth
│       ├── events.ts               # Real-time SSE pub/sub bus
│       ├── geo.ts                  # Haversine, bounding box, fare calculation, IST date
│       ├── types.ts
│       ├── whatsapp.ts             # Meta WhatsApp Cloud API client + interactive buttons
│       ├── db/
│       │   ├── index.ts            # Auto-selects PostgreSQL or local SQLite
│       │   ├── postgres.ts         # PostgreSQL adapter (FOR UPDATE / atomic row lock)
│       │   ├── sqlite.ts           # SQLite adapter (BEGIN IMMEDIATE atomic lock)
│       │   ├── seed.ts             # Programmatic idempotent seed script
│       │   └── types.ts
│       └── services/
│           ├── dispatch.ts         # Ride broadcast & atomic FCFS acceptance
│           ├── duty.ts             # Daily 15-point deduction check
│           └── webhook.ts          # Meta WhatsApp Cloud API webhook processor
└── tests/
    └── core-flows.test.ts          # Automated integration tests
```

---

## 2. Quickstart (Zero-Setup Local Dev)

```bash
npm install
npm run db:seed
npm run dev
```

Open:
- **Customer QR Booking:** `http://localhost:3000/?stand=Kozhinjampara+Bus+Stand&lat=10.7402&lng=76.8346`
- **Driver Portal (Audio Alerts):** `http://localhost:3000/driver`
- **Admin Dashboard:** `http://localhost:3000/admin` (Default password: `admin123`)

---

## 3. PostgreSQL Production Setup

1. Create a PostgreSQL database and apply the schema + seed:
   ```bash
   psql -U postgres -d quicker_auto_cabs -f db/schema.sql
   psql -U postgres -d quicker_auto_cabs -f db/seed.sql
   ```
2. Update `DATABASE_URL` in `.env` / `.env.local`:
   ```env
   DATABASE_URL="postgresql://postgres:password@localhost:5432/quicker_auto_cabs?schema=public"
   ```

---

## 4. Meta WhatsApp Cloud API Setup

1. Go to **Meta for Developers** → Create an App → Add **WhatsApp** product.
2. Under **WhatsApp → API Setup**, copy:
   - **Phone Number ID** → `WHATSAPP_PHONE_NUMBER_ID`
   - **WhatsApp Business Account ID** → `WHATSAPP_BUSINESS_ACCOUNT_ID`
   - Generate a permanent **System User Access Token** (with `whatsapp_business_messaging` permission) → `WHATSAPP_ACCESS_TOKEN`
3. Under **App Settings → Basic**, copy **App Secret** → `WHATSAPP_APP_SECRET` (used to verify `X-Hub-Signature-256`).
4. Under **WhatsApp → Configuration → Webhook**:
   - **Callback URL:** `https://your-domain.com/api/whatsapp/webhook`
   - **Verify Token:** Same value as `WHATSAPP_VERIFY_TOKEN`
   - Subscribe to the **`messages`** webhook field.
5. Set `WHATSAPP_MOCK_MODE="false"` in `.env` when ready to send real WhatsApp messages.
   (While `WHATSAPP_MOCK_MODE="true"`, all 1-on-1 outbound/inbound messages are logged in the Admin **WhatsApp Logs & Simulator** tab.)

---

## 5. Run Tests & Production Build

```bash
npm test
npm run build
```
