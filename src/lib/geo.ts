/**
 * Geospatial, Distance & Fare Utilities
 * Supports OpenStreetMap (Nominatim + OSRM) by default with Google Maps toggle.
 */

const EARTH_RADIUS_KM = 6371;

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
