/**
 * Geospatial, Distance & Fare Utilities
 * Supports OpenStreetMap (Nominatim + OSRM) by default with Google Maps toggle.
 */

import type { DriverWithDistance } from "./types";

const EARTH_RADIUS_KM = 6371;
export const FAIR_ROTATION_ZONE_KM = 2.5;
export const FAIR_ROTATION_SPREAD_KM = 1.5;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Haversine great-circle distance in kilometers
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Compute approximate auto-rickshaw fare in INR
 */
export function calculateEstimatedFare(
  distanceKm: number,
  baseFare = 30,
  perKmFare = 15
): number {
  if (distanceKm <= 1.5) {
    return baseFare;
  }
  const extraKm = Math.max(0, distanceKm - 1.5);
  return Math.round(baseFare + extraKm * perKmFare);
}

/**
 * Build Google Maps navigation link for driver WhatsApp alerts
 */
export function googleMapsPinLink(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * Normalize Indian/international phone numbers to digits-only format (e.g. 919845011101)
 */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

/**
 * Return current calendar date YYYY-MM-DD in Asia/Kolkata (IST)
 */
export function getTodayIST(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Compute bounding box for fast SQL pre-filtering before exact Haversine check
 */
export function getBoundingBox(lat: number, lng: number, radiusKm: number) {
  const latDelta = radiusKm / 111.32;
  const lngDelta = radiusKm / (111.32 * Math.max(0.1, Math.cos(toRadians(lat))));
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLng: lng - lngDelta,
    maxLng: lng + lngDelta,
  };
}

function getLastRideTimestampMs(lastRideAt?: string | null): number {
  if (!lastRideAt) return 0;
  const ms = Date.parse(lastRideAt);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Rank nearby eligible drivers using local fair rotation:
 * Drivers in the local pickup zone (within max(2.5 km, closest + 1.5 km))
 * are ordered by who has waited longest since their last ride (never-served first,
 * then oldest last_ride_at), breaking ties by closest distance.
 * Drivers outside the local zone are grouped in 2.5 km bands after local drivers.
 */
export function rankDriversForFairDispatch(
  drivers: DriverWithDistance[]
): DriverWithDistance[] {
  if (drivers.length <= 1) return [...drivers];

  const minDistance = Math.min(...drivers.map((d) => d.distance_km));
  const localZoneKm = Math.max(
    FAIR_ROTATION_ZONE_KM,
    minDistance + FAIR_ROTATION_SPREAD_KM
  );

  return [...drivers].sort((a, b) => {
    const aTier =
      a.distance_km <= localZoneKm
        ? 0
        : 1 + Math.floor((a.distance_km - localZoneKm) / FAIR_ROTATION_ZONE_KM);
    const bTier =
      b.distance_km <= localZoneKm
        ? 0
        : 1 + Math.floor((b.distance_km - localZoneKm) / FAIR_ROTATION_ZONE_KM);

    if (aTier !== bTier) return aTier - bTier;

    const aLastMs = getLastRideTimestampMs(a.last_ride_at);
    const bLastMs = getLastRideTimestampMs(b.last_ride_at);
    if (aLastMs !== bLastMs) return aLastMs - bLastMs;

    return a.distance_km - b.distance_km;
  });
}
