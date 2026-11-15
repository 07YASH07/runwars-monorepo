/**
 * Server-side activity verification (Phase 6).
 *
 * Every new activity gets a status computed from its own GPS route:
 *   verified   - timing present, speeds plausible for the activity type
 *   unverified - not enough information to judge (too few points, no timing,
 *                long GPS gaps)
 *   flagged    - looks implausible (too fast on average, or GPS jumps)
 *   rejected   - only ever set by an admin after review
 *
 * The thresholds match the existing zone-claim speed limits so the two never
 * disagree. Rankings are NOT changed by this (that rule arrives with XP and
 * seasons in Phase 8); this records the facts for review.
 */
export type VerificationStatus = 'verified' | 'unverified' | 'flagged';

export interface VerificationFlag {
  code: 'too_few_points' | 'no_timing' | 'gps_gap' | 'avg_speed_exceeded' | 'gps_jump';
  severity: 'unverified' | 'flagged';
  detail: string;
}

export interface VerificationResult {
  status: VerificationStatus;
  flags: VerificationFlag[];
  durationS: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
}

interface Point {
  latitude: number;
  longitude: number;
  timestamp: number;
}

/** Average-speed limits (km/h), identical to the zone-claim limits. */
export const AVG_SPEED_LIMITS: Record<string, number> = { run: 40, walk: 10, cycle: 70 };
/** A single segment faster than this, over a real distance, is a GPS jump. */
const JUMP_SPEED_KMH: Record<string, number> = { run: 60, walk: 30, cycle: 110 };
const JUMP_MIN_METERS = 100; // ignore jitter between nearby fixes
const MAX_SPEED_MIN_METERS = 10; // ignore jitter when reporting max speed
const GAP_SECONDS = 300; // no GPS fix for 5 minutes

function haversine(a: Point, b: Point): number {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLng = ((b.longitude - a.longitude) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.latitude * Math.PI) / 180) * Math.cos((b.latitude * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** `route` must already be sanitised (finite coordinates, sorted by timestamp). */
export function verifyRoute(route: Point[], activityType: string): VerificationResult {
  const activity = AVG_SPEED_LIMITS[activityType] ? activityType : 'run';
  const flags: VerificationFlag[] = [];
  if (route.length < 2) {
    flags.push({ code: 'too_few_points', severity: 'unverified', detail: `Only ${route.length} GPS point(s).` });
    return { status: 'unverified', flags, durationS: 0, avgSpeedKmh: 0, maxSpeedKmh: 0 };
  }

  const durationS = Math.max(0, Math.round((route[route.length - 1].timestamp - route[0].timestamp) / 1000));
  let distance = 0;
  let maxSpeed = 0;
  let jumps = 0;
  let worstJump = 0;
  let longestGap = 0;
  for (let i = 1; i < route.length; i++) {
    const d = haversine(route[i - 1], route[i]);
    const dt = (route[i].timestamp - route[i - 1].timestamp) / 1000;
    distance += d;
    if (dt > longestGap) longestGap = dt;
    if (dt <= 0) continue;
    const kmh = (d / dt) * 3.6;
    if (d >= MAX_SPEED_MIN_METERS && kmh > maxSpeed) maxSpeed = kmh;
    if (d >= JUMP_MIN_METERS && kmh > JUMP_SPEED_KMH[activity]) {
      jumps++;
      if (kmh > worstJump) worstJump = kmh;
    }
  }

  if (durationS <= 0) {
    flags.push({ code: 'no_timing', severity: 'unverified', detail: 'The GPS points have no usable timestamps.' });
  }
  const avgSpeedKmh = durationS > 0 ? (distance / durationS) * 3.6 : 0;
  if (durationS > 0 && avgSpeedKmh > AVG_SPEED_LIMITS[activity]) {
    flags.push({
      code: 'avg_speed_exceeded',
      severity: 'flagged',
      detail: `Average ${round1(avgSpeedKmh)} km/h is above the ${AVG_SPEED_LIMITS[activity]} km/h limit for a ${activity}.`,
    });
  }
  if (jumps > 0) {
    flags.push({
      code: 'gps_jump',
      severity: 'flagged',
      detail: `${jumps} GPS jump(s); fastest ${round1(worstJump)} km/h over at least ${JUMP_MIN_METERS} m.`,
    });
  }
  if (longestGap > GAP_SECONDS) {
    flags.push({ code: 'gps_gap', severity: 'unverified', detail: `No GPS fix for ${Math.round(longestGap / 60)} minutes.` });
  }

  const status: VerificationStatus = flags.some((f) => f.severity === 'flagged')
    ? 'flagged'
    : flags.length
      ? 'unverified'
      : 'verified';
  return { status, flags, durationS, avgSpeedKmh: round1(avgSpeedKmh), maxSpeedKmh: round1(maxSpeed) };
}

/** Bounding box of a zone outline. */
export function boundsOf(points: { latitude: number; longitude: number }[]) {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of points) {
    if (p.latitude < minLat) minLat = p.latitude;
    if (p.latitude > maxLat) maxLat = p.latitude;
    if (p.longitude < minLng) minLng = p.longitude;
    if (p.longitude > maxLng) maxLng = p.longitude;
  }
  return { minLat, maxLat, minLng, maxLng };
}
