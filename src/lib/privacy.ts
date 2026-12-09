import type { Driver, RideWithDriver } from "./types";

export interface PublicMapDriver {
  id: string;
  name: string;
  auto_number: string;
  approval_status: Driver["approval_status"];
  duty_status: Driver["duty_status"];
  current_lat: number | null;
  current_lng: number | null;
}

/**
 * Strip phone, wallet, and document URLs when serving public customer map markers.
 */
export function sanitizeDriverForPublicMap(driver: Driver): PublicMapDriver {
  return {
    id: driver.id,
    name: driver.name,
    auto_number: driver.auto_number,
    approval_status: driver.approval_status,
    duty_status: driver.duty_status,
    current_lat: driver.current_lat,
    current_lng: driver.current_lng,
  };
}

/**
 * Hide customer mobile number from driver-facing payloads and non-admin callers.
 */
export function sanitizeRideForNonAdmin(ride: RideWithDriver): RideWithDriver {
  return {
    ...ride,
    customer_phone: "",
  };
}
