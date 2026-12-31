/**
 * userLocation.ts — Module 1
 *
 * Validation + normalization for the structured user location collected at
 * registration and editable in profile settings.
 *
 * PRIVACY RULES (enforced here and by every consumer):
 *  - Coarse administrative geography only. No GPS coordinates, no device
 *    location permission, no IP geolocation.
 *  - `country` is a 2-letter ISO code; province/district/sector/city are
 *    short free-text labels (dependent dropdowns on the client, plain text
 *    fields for other countries).
 *  - The location is stored on the user's own record, exposed only to
 *    (a) the user themselves, (b) authorized staff endpoints, and
 *    (c) server-side platform features (advertising targeting/reporting,
 *    monetization eligibility) that legitimately need it. Public profiles
 *    never include it.
 */

export interface SanitizedUserLocation {
  country: string;
  province?: string;
  district?: string;
  sector?: string;
  city?: string;
}

const ISO_2_RE = /^[A-Za-z]{2}$/;

function label(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim().replace(/\s+/g, " ").slice(0, maxLen);
  return clean || undefined;
}

/**
 * Normalizes a raw location object. Returns null when the input carries no
 * usable country (location is optional at registration).
 */
export function sanitizeUserLocation(raw: unknown): SanitizedUserLocation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const country = typeof r.country === "string" ? r.country.trim().toUpperCase() : "";
  if (!country || !ISO_2_RE.test(country)) return null;
  return {
    country,
    province: label(r.province, 64),
    district: label(r.district, 64),
    sector: label(r.sector, 64),
    city: label(r.city, 64),
  };
}

/** Shapes the location for the user's OWN profile / authorized views. */
export function publicOwnLocation(location?: { country?: string; province?: string; district?: string; sector?: string; city?: string } | null) {
  if (!location?.country) return null;
  return {
    country: location.country,
    province: location.province ?? null,
    district: location.district ?? null,
    sector: location.sector ?? null,
    city: location.city ?? null,
  };
}
