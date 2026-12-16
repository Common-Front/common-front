import fs from 'node:fs';

const base = process.argv[2];
const outPath = process.argv[3];
const TOL = Number(process.argv[4] || 0.01);

const shp = fs.readFileSync(base + '.shp');
const dbf = fs.readFileSync(base + '.dbf');

function readDbf(buf) {
  const nRec = buf.readUInt32LE(4);
  const hSize = buf.readUInt16LE(8);
  const rSize = buf.readUInt16LE(10);
  const fields = [];
  let pos = 32;
  while (buf[pos] !== 0x0d) {
    const name = buf.toString('latin1', pos, pos + 11).replace(/\0.*$/, '');
    const type = String.fromCharCode(buf[pos + 11]);
    const len = buf[pos + 16];
    fields.push({ name, type, len });
    pos += 32;
  }
  const recs = [];
  for (let i = 0; i < nRec; i++) {
    const start = hSize + i * rSize;
    if (buf[start] === 0x2a) { recs.push(null); continue; }
    let off = start + 1;
    const row = {};
    for (const f of fields) {
      row[f.name] = buf.toString('latin1', off, off + f.len).replace(/\u0000/g, '').trim();
      off += f.len;
    }
    recs.push(row);
  }
  return recs;
}

function readShpPolys(buf) {
  const out = [];
  let pos = 100;
  const total = buf.length;
  while (pos + 8 <= total) {
    const contentLen = buf.readInt32BE(pos + 4) * 2;
    const cStart = pos + 8;
    const shapeType = buf.readInt32LE(cStart);
    if (shapeType === 5) {
      let p = cStart + 4 + 32;
      const numParts = buf.readInt32LE(p); p += 4;
      const numPoints = buf.readInt32LE(p); p += 4;
      const parts = [];
      for (let i = 0; i < numParts; i++) { parts.push(buf.readInt32LE(p)); p += 4; }
      const ptsStart = p;
      const rings = [];
      for (let i = 0; i < numParts; i++) {
        const s = parts[i];
        const e = (i + 1 < numParts) ? parts[i + 1] : numPoints;
        const ring = [];
        for (let k = s; k < e; k++) {
          const x = buf.readDoubleLE(ptsStart + k * 16);
          const y = buf.readDoubleLE(ptsStart + k * 16 + 8);
          ring.push([x, y]);
        }
        rings.push(ring);
      }
      out.push(rings);
    } else {
      out.push(null);
    }
    pos = cStart + contentLen;
  }
  return out;
}

function simplify(points, tol) {
  if (points.length <= 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1; keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const sq = (a) => a * a;
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = -1, idx = -1;
    const [ax, ay] = points[a], [bx, by] = points[b];
    const dx = bx - ax, dy = by - ay;
    const den = dx * dx + dy * dy || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const t = ((px - ax) * dx + (py - ay) * dy) / den;
      const cx = ax + t * dx, cy = ay + t * dy;
      const d = sq(px - cx) + sq(py - cy);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol * tol && idx > a) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

const dbfRecs = readDbf(dbf);
const shpRecs = readShpPolys(shp);
if (dbfRecs.length !== shpRecs.length) console.error(`WARN: dbf ${dbfRecs.length} != shp ${shpRecs.length}`);

const TERRITORIES = new Set(['PR', 'VI', 'GU', 'AS', 'MP', 'UM']);
const byPostal = {};
let kept = 0, srcPts = 0, outPts = 0;
for (let i = 0; i < shpRecs.length; i++) {
  const row = dbfRecs[i], rings = shpRecs[i];
  if (!row || !rings) continue;
  if (row.admin !== 'United States of America') continue;
  const postal = row.postal;
  if (!postal || postal.length !== 2 || TERRITORIES.has(postal)) continue;
  const simp = [];
  for (const ring of rings) {
    srcPts += ring.length;
    const s = simplify(ring, TOL);
    if (s.length >= 4) { simp.push(s.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5])); outPts += s.length; }
  }
  if (!simp.length) continue;
  const entry = byPostal[postal] || (byPostal[postal] = { name: row.name, rings: [] });
  entry.rings.push(...simp);
  kept++;
}

const states = {};
for (const [postal, e] of Object.entries(byPostal)) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of e.rings) for (const [x, y] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  states[postal] = { name: e.name, bbox: [minX, minY, maxX, maxY], rings: e.rings };
}

const payload = { source: 'Natural Earth 10m admin-1 states/provinces (public domain)', tolDeg: TOL, generated: new Date().toISOString().slice(0, 10), states };
fs.writeFileSync(outPath, JSON.stringify(payload));
const bytes = fs.statSync(outPath).size;
console.log(`states=${Object.keys(states).length} recordsMerged=${kept} srcPts=${srcPts} outPts=${outPts} size=${(bytes / 1024).toFixed(0)}KB`);
console.log('postals:', Object.keys(states).sort().join(' '));
