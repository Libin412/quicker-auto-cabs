# Hosting Step-by-Step Guide (₹0 Free on Render.com)

## Can we host Quicker Auto Cabs on Render for FREE?
**Yes!** You can run it for **₹0/month** on Render's Free tier, with two small rules to keep in mind:
1. **Sleep after 15 minutes of inactivity:** Render's Free Web Service goes to sleep if nobody visits for 15 minutes (~50 sec wake-up delay). Keeping a free UptimeRobot monitor pinging `https://your-app.onrender.com/api/health` every 10 minutes keeps it awake during operating hours.
2. **Free Database Expiry:** Render's built-in Free PostgreSQL expires after **30 days**.
   - **For quick testing (30 days):** Use `render.yaml` as-is (₹0, zero extra setup).
   - **For permanent free hosting (no 30-day expiry):** Create a free PostgreSQL database at **Neon.tech** or **Supabase.com** and paste its connection string into `DATABASE_URL` on Render.

---

## Step-by-Step: Host on Render for Free (10 Minutes)

### Step 1: Put Your Code on GitHub
1. Create a free account at **github.com** and create a new repository named `quicker-auto-cabs`.
2. Open PowerShell in `d:\New folder (5)` and run:
   ```powershell
   git init
   git add .
   git commit -m "Quicker Auto Cabs Kozhinjampara MVP"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/quicker-auto-cabs.git
   git push -u origin main
   ```

### Step 2: Deploy on Render.com (No Credit Card Needed)
1. Sign up free at **render.com** (log in with GitHub).
2. Click **New +** → **Blueprint**.
3. Select your `quicker-auto-cabs` GitHub repository.
4. Render reads `render.yaml` (`plan: free`) and asks for two values:
   - **`ADMIN_PASSWORD`**: Type your own secret admin password (e.g. `Kozhinjampara@2026`).
   - **`NEXT_PUBLIC_APP_URL`**: Type `https://quicker-auto-cabs.onrender.com` (or whatever URL Render assigns).
5. Click **Apply** and wait ~3–4 minutes for the build to finish.

### Step 3: Open Your Live Site
Once Render says **Live**, your URLs are:
- **Customer QR Page:** `https://your-app.onrender.com/?stand=Kozhinjampara+Bus+Stand&lat=10.7402&lng=76.8346`
- **Driver Portal (Audio Alerts):** `https://your-app.onrender.com/driver`
- **Admin Dashboard:** `https://your-app.onrender.com/admin`

On the very first visit, the app automatically creates all PostgreSQL tables and seeds your Kozhinjampara data.

### Step 4: (Recommended) Keep Render Awake + Permanent Free DB
- **Permanent Free DB:** If you want to avoid Render's 30-day free DB expiry, create a free project at **neon.tech**, copy its `postgresql://...` connection string, open your Render Web Service → **Environment** → replace `DATABASE_URL` → **Save Changes**.
- **No Sleep Delay:** Create a free account at **uptimerobot.com** → **Add New Monitor (HTTP)** → `https://your-app.onrender.com/api/health` every 10 minutes.
