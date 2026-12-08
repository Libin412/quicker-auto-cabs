import { NextResponse } from "next/server";
import { haversineDistanceKm } from "@/lib/geo";

/**
 * Location & Routing Proxy:
 * - Default: OpenStreetMap Nominatim (search + reverse) and OSRM (route distance)
 * - Toggleable via NEXT_PUBLIC_MAP_PROVIDER=google + NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode") || "search";
  const provider = process.env.NEXT_PUBLIC_MAP_PROVIDER || "osm";
  const googleKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

  // 1. Route Distance & Polyline Calculation
  if (mode === "route") {
    const pLat = Number(searchParams.get("pLat"));
    const pLng = Number(searchParams.get("pLng"));
    const dLat = Number(searchParams.get("dLat"));
    const dLng = Number(searchParams.get("dLng"));
    if ([pLat, pLng, dLat, dLng].some((v) => Number.isNaN(v))) {
      return NextResponse.json(
        { error: "Invalid route coordinates" },
        { status: 400 }
      );
    }

    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${pLng},${pLat};${dLng},${dLat}?overview=full&geometries=geojson`;
      const res = await fetch(osrmUrl, {
        headers: { "User-Agent": "QuickerAutoCabsMVP/1.0" },
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const data = await res.json();
        const route = data?.routes?.[0];
        if (route) {
          const distanceKm = Math.round((route.distance / 1000) * 100) / 100;
          const durationMin = Math.max(1, Math.round(route.duration / 60));
          const coords: [number, number][] = (
            route.geometry?.coordinates || []
          ).map((c: [number, number]) => [c[1], c[0]]);
          return NextResponse.json({
            provider: "osrm",
            distance_km: distanceKm,
            duration_min: durationMin,
            polyline: coords,
          });
        }
      }
    } catch {
      // Fallback to straight-line * 1.25 road factor
    }

    const straight = haversineDistanceKm(pLat, pLng, dLat, dLng);
    const roadEst = Math.round(straight * 1.25 * 100) / 100;
    return NextResponse.json({
      provider: "haversine-fallback",
      distance_km: roadEst,
      duration_min: Math.max(2, Math.round(roadEst * 3)),
      polyline: [
        [pLat, pLng],
        [dLat, dLng],
      ],
    });
  }

  // 2. Reverse Geocode (lat/lng -> human address)
  if (mode === "reverse") {
    const lat = Number(searchParams.get("lat"));
    const lng = Number(searchParams.get("lng"));
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      return NextResponse.json({ error: "Invalid lat/lng" }, { status: 400 });
    }

    try {
      if (provider === "google" && googleKey) {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${googleKey}`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (gRes.ok) {
          const gData = await gRes.json();
          const formatted = gData?.results?.[0]?.formatted_address;
          if (formatted) {
            return NextResponse.json({ address: formatted, provider: "google" });
          }
        }
      }

      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`;
      const res = await fetch(nomUrl, {
        headers: { "User-Agent": "QuickerAutoCabsMVP/1.0" },
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const data = await res.json();
        const label =
          data.name ||
          data.display_name?.split(",").slice(0, 3).join(", ") ||
          `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        return NextResponse.json({ address: label, provider: "nominatim" });
      }
    } catch {
      // Fallback
    }

    return NextResponse.json({
      address: `Pinned Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      provider: "fallback",
    });
  }

  // 3. Forward Search (query -> list of places, prioritized for Kozhinjampara / Palakkad)
  const q = (searchParams.get("q") || "").trim();
  if (!q) {
    return NextResponse.json({ results: [] });
  }

  const kozhinjamparaLandmarks = [
    { label: "Kozhinjampara Bus Stand, Palakkad", lat: 10.7402, lng: 76.8346 },
    { label: "Kozhinjampara Hospital (CHC), Palakkad", lat: 10.7382, lng: 76.8349 },
    { label: "Athani Hospital, Nattukal–Athikode Rd", lat: 10.7458, lng: 76.8148 },
    { label: "Nattukal Junction, Kozhinjampara", lat: 10.7383, lng: 76.8169 },
    { label: "Athikode Junction, Kozhinjampara", lat: 10.7518, lng: 76.8176 },
    { label: "Gopalapuram Checkpost, Palakkad", lat: 10.739, lng: 76.866 },
    { label: "Menonpara, Kozhinjampara", lat: 10.7685, lng: 76.837 },
    { label: "Velanthavalam, Kozhinjampara", lat: 10.779, lng: 76.872 },
    { label: "Chittur Town Bus Stand, Palakkad", lat: 10.7005, lng: 76.7395 },
    { label: "Nallepilly Junction, Palakkad", lat: 10.744, lng: 76.792 },
  ];

  const matchedLocal = kozhinjamparaLandmarks.filter((p) =>
    p.label.toLowerCase().includes(q.toLowerCase())
  );

  try {
    if (provider === "google" && googleKey) {
      const gRes = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
          `${q}, Palakkad, Kerala`
        )}&region=in&key=${googleKey}`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (gRes.ok) {
        const gData = await gRes.json();
        const results = (gData.results || []).slice(0, 5).map(
          (r: {
            formatted_address: string;
            geometry: { location: { lat: number; lng: number } };
          }) => ({
            label: r.formatted_address,
            lat: r.geometry.location.lat,
            lng: r.geometry.location.lng,
          })
        );
        return NextResponse.json({
          results: [...matchedLocal, ...results].slice(0, 6),
          provider: "google",
        });
      }
    }

    // Bias OpenStreetMap Nominatim search to Palakkad / Kozhinjampara 10-15 km viewbox
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
      q
    )}&countrycodes=in&viewbox=76.70,10.86,76.95,10.64&bounded=0&limit=5`;
    const res = await fetch(nomUrl, {
      headers: { "User-Agent": "QuickerAutoCabsMVP/1.0" },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = await res.json();
      const remoteResults = (data || []).map(
        (item: { display_name: string; lat: string; lon: string }) => ({
          label: item.display_name.split(",").slice(0, 3).join(", "),
          lat: Number(item.lat),
          lng: Number(item.lon),
        })
      );
      const merged = [...matchedLocal, ...remoteResults].slice(0, 6);
      return NextResponse.json({ results: merged, provider: "nominatim" });
    }
  } catch {
    // Fallback presets if offline
  }

  return NextResponse.json({
    results: matchedLocal.length > 0 ? matchedLocal : kozhinjamparaLandmarks.slice(0, 5),
    provider: "kozhinjampara-presets",
  });
}
