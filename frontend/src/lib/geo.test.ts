import { describe, it, expect } from 'vitest'
import { isValidCoordinatePair, resolveListingCoordinates } from '@/lib/geo'

describe('coordinate validation and pin resolution', () => {
  it('rejects null, NaN, out-of-range, and (0, 0) coordinates', () => {
    expect(isValidCoordinatePair(0, 0)).toBe(false)
    expect(isValidCoordinatePair(null, 3.3792)).toBe(false)
    expect(isValidCoordinatePair(6.5244, undefined)).toBe(false)
    expect(isValidCoordinatePair(95, 3.3792)).toBe(false)
    expect(isValidCoordinatePair(6.5244, -181)).toBe(false)
    expect(isValidCoordinatePair(6.5244, 3.3792)).toBe(true)
  })

  it('prefers the listing own coordinates over the poster live location', () => {
    const listing = {
      latitude: 6.5244,
      longitude: 3.3792,
      poster_latitude: 6.6018,
      poster_longitude: 3.3515,
    }
    expect(resolveListingCoordinates(listing, { location_lat: 6.45, location_lng: 3.40 })).toEqual({
      lat: 6.5244,
      lng: 3.3792,
      source: 'listing',
    })
  })

  it('falls back to the poster live location at render time when listing has none', () => {
    const listing: {
      latitude: number | null
      longitude: number | null
      poster_latitude: number | null
      poster_longitude: number | null
    } = {
      latitude: null,
      longitude: null,
      poster_latitude: 6.4541,
      poster_longitude: 3.3947,
    }
    const resolvedFirst = resolveListingCoordinates(listing)
    expect(resolvedFirst).toEqual({ lat: 6.4541, lng: 3.3947, source: 'poster' })
    // Listing itself stays unlocated; when the poster moves, the next render picks up the new position.
    expect(listing.latitude).toBeNull()
    expect(listing.longitude).toBeNull()

    const moved = resolveListingCoordinates(listing, { location_lat: 6.5999, location_lng: 3.3499 })
    expect(moved).toEqual({ lat: 6.5999, lng: 3.3499, source: 'poster' })
  })

  it('returns null when neither listing nor poster has valid coordinates (never places at 0,0)', () => {
    expect(
      resolveListingCoordinates(
        { latitude: 0, longitude: 0, poster_latitude: null, poster_longitude: null },
        { location_lat: 0, location_lng: 0 },
      ),
    ).toBeNull()
  })
})
