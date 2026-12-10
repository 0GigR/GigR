export interface ResolvedCoordinates {
  lat: number
  lng: number
  source: 'listing' | 'poster'
}

export function isValidCoordinatePair(
  lat: number | null | undefined,
  lng: number | null | undefined,
): boolean {
  if (lat == null || lng == null) return false
  const latNum = Number(lat)
  const lngNum = Number(lng)
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return false
  if (Math.abs(latNum) > 90 || Math.abs(lngNum) > 180) return false
  // Never place a listing at (0, 0).
  if (latNum === 0 && lngNum === 0) return false
  return true
}

/**
 * Resolve map pin coordinates for a job or service listing in strict order:
 * 1. The listing's own coordinates, if valid and not (0, 0).
 * 2. The poster's last known live coordinates (read at render time, never persisted to listing).
 * 3. null — listing stays in the list with no pin and increments the unplaced count.
 */
export function resolveListingCoordinates(
  listing: {
    latitude?: number | null
    longitude?: number | null
    poster_latitude?: number | null
    poster_longitude?: number | null
  },
  ownerLiveLocation?: { location_lat?: number | null; location_lng?: number | null } | null,
): ResolvedCoordinates | null {
  if (isValidCoordinatePair(listing.latitude, listing.longitude)) {
    return {
      lat: Number(listing.latitude),
      lng: Number(listing.longitude),
      source: 'listing',
    }
  }
  const posterLat = ownerLiveLocation?.location_lat ?? listing.poster_latitude
  const posterLng = ownerLiveLocation?.location_lng ?? listing.poster_longitude
  if (isValidCoordinatePair(posterLat, posterLng)) {
    return {
      lat: Number(posterLat),
      lng: Number(posterLng),
      source: 'poster',
    }
  }
  return null
}

/**
 * Straight-line distance on the client — one implementation.
 *
 * This maths was copy-pasted into JobsPage, PublicProfilePage and
 * ServiceDetailPage. The geo endpoints now return a server-computed
 * `distance_km` wherever they can, so this is only for the cases where two
 * arbitrary points are already in hand (e.g. a public profile's distance from
 * the viewer).
 *
 * Returns `null` when any coordinate is missing, so callers can distinguish
 * "unknown" from "zero km away". Note the explicit `== null` checks: a
 * coordinate of 0 is a real place (the equator / prime meridian).
 */
export function haversineKm(
  lat1: number | null | undefined,
  lon1: number | null | undefined,
  lat2: number | null | undefined,
  lon2: number | null | undefined,
): number | null {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null

  const earthRadiusKm = 6371.0088
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}
