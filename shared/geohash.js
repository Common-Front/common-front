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

/**
 * A watched area of about `widthKm` × `heightKm` (default 10 × 20 km): a block of ~5 km
 * cells, sized for the latitude (cells get narrower away from the equator) and placed so
 * the point is as close to its centre as the grid allows. Runs on the device; the point
 * itself is discarded.
 */
export function areaAround(lat, lon, { widthKm = 10, heightKm = 20, precision = 5 } = {}) {
  const cell = encode(lat, lon, precision);
  const b = bounds(cell);
  const dLat = b.north - b.south, dLon = b.east - b.west;
  const cellW = dLon * 111.32 * Math.cos((lat * Math.PI) / 180), cellH = dLat * 110.57;
  const cols = Math.max(1, Math.round(widthKm / cellW)), rows = Math.max(1, Math.round(heightKm / cellH));
  const fy = (lat - b.south) / dLat, fx = (lon - b.west) / dLon; // where the point sits inside its cell
  // Offset of the block's first column/row from the point's cell, chosen to centre the point.
  const startCol = -Math.floor((cols - 1) / 2) - (cols % 2 === 0 && fx < 0.5 ? 1 : 0);
  const startRow = -Math.floor((rows - 1) / 2) - (rows % 2 === 0 && fy < 0.5 ? 1 : 0);
  const c = center(cell);
  const out = [];
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const la = Math.max(-89.999, Math.min(89.999, c.lat + (startRow + r) * dLat));
    let lo = c.lon + (startCol + k) * dLon; if (lo > 180) lo -= 360; if (lo < -180) lo += 360;
    out.push(encode(la, lo, precision));
  }
  return out;
}
