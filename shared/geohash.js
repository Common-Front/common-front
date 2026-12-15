// SPDX-License-Identifier: AGPL-3.0-or-later
// Geohash helpers shared by browser and server. Used to snap locations to coarse
// cells ON THE DEVICE so precise coordinates are never transmitted.

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function encode(lat, lon, precision = 6) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('bad coordinates');
  let latR = [-90, 90], lonR = [-180, 180];
  let hash = '', bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    const r = even ? lonR : latR;
    const v = even ? lon : lat;
    const mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch = ch << 1; r[1] = mid; }
    even = !even;
    if (++bit === 5) { hash += BASE32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

export function bounds(hash) {
  let latR = [-90, 90], lonR = [-180, 180], even = true;
  for (const c of hash) {
    const idx = BASE32.indexOf(c);
    if (idx < 0) throw new Error('bad geohash');
    for (let n = 4; n >= 0; n--) {
      const b = (idx >> n) & 1;
      const r = even ? lonR : latR;
      r[b ? 0 : 1] = (r[0] + r[1]) / 2;
      even = !even;
    }
  }
  return { south: latR[0], north: latR[1], west: lonR[0], east: lonR[1] };
}

export function center(hash) {
  const b = bounds(hash);
  return { lat: (b.south + b.north) / 2, lon: (b.west + b.east) / 2 };
}

export function isValid(hash, precision) {
  return typeof hash === 'string' && (!precision || hash.length === precision) && /^[0-9b-hjkmnp-z]+$/.test(hash);
}

/** Truncating a geohash coarsens it. */
export function coarsen(hash, precision) {
  return hash.slice(0, precision);
}

/** The cell itself plus its 8 neighbours. */
export function neighbourhood(hash) {
  const b = bounds(hash);
  const dLat = b.north - b.south, dLon = b.east - b.west;
  const c = center(hash);
  const out = new Set();
  for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
    const lat = Math.max(-89.999, Math.min(89.999, c.lat + i * dLat));
    let lon = c.lon + j * dLon;
    if (lon > 180) lon -= 360; if (lon < -180) lon += 360;
    out.add(encode(lat, lon, hash.length));
  }
  return [...out];
}

/** Default watched-radius, in km. A circle of this radius around the (coarsened) point. */
export const WATCH_RADIUS_KM = 10;

/**
 * A circular watched area of about `radiusKm` (default 10 km) around the point: every ~5 km
 * cell whose centre falls within the radius. Returns { cells, lat, lon, radiusKm } where
 * lat/lon is the centre of the point's own cell — coarse (~5 km), never the exact GPS fix —
 * so the circle can be drawn without keeping a precise location. Runs on the device.
 */
export function areaAround(lat, lon, { radiusKm = WATCH_RADIUS_KM, precision = 5 } = {}) {
  const cell = encode(lat, lon, precision);
  const b = bounds(cell);
  const dLat = b.north - b.south, dLon = b.east - b.west;
  const cellH = dLat * 110.57, cellW = dLon * 111.32 * Math.cos((lat * Math.PI) / 180) || dLon * 111.32;
  const rows = Math.ceil(radiusKm / cellH) + 1, cols = Math.ceil(radiusKm / cellW) + 1;
  const c = center(cell);
  const kmPerLon = 111.32 * Math.cos((c.lat * Math.PI) / 180);
  const out = [];
  for (let r = -rows; r <= rows; r++) for (let k = -cols; k <= cols; k++) {
    const la = Math.max(-89.999, Math.min(89.999, c.lat + r * dLat));
    let lo = c.lon + k * dLon; if (lo > 180) lo -= 360; if (lo < -180) lo += 360;
    const dy = (la - c.lat) * 110.57, dx = (lo - c.lon) * kmPerLon;
    if (Math.hypot(dx, dy) <= radiusKm) out.push(encode(la, lo, precision));
  }
  if (!out.length) out.push(cell);
  return { cells: out, lat: c.lat, lon: c.lon, radiusKm };
}
