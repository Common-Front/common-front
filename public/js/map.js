// SPDX-License-Identifier: AGPL-3.0-or-later
// Dependency-free canvas map. Reports are drawn as coarse geohash cells, never as points,
// so a sighting can't be pinned to a person. Fixed infrastructure that is already public —
// a node's home base, a surveillance camera's location — may be drawn as a point.
// Basemap tiles are optional and come only from the operator's TILE_URL
// (self-hosting is recommended: any tile server learns which area you view).

import { bounds, encode } from '/shared/geohash.js';

const TILE = 256;
const lon2x = (lon, z) => ((lon + 180) / 360) * TILE * 2 ** z;
const lat2y = (lat, z) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};
const x2lon = (x, z) => (x / (TILE * 2 ** z)) * 360 - 180;
const y2lat = (y, z) => { const n = Math.PI - (2 * Math.PI * y) / (TILE * 2 ** z); return (180 / Math.PI) * Math.atan(Math.sinh(n)); };

export function createMap(container, { tileUrl = '', home = null } = {}) {
  container.innerHTML = `
    <div class="map-wrap">
      <canvas aria-label="Map of coarse areas. Use the list below for the same information." role="img"></canvas>
      <div class="map-controls"><button type="button" data-z="1" aria-label="Zoom in">+</button><button type="button" data-z="-1" aria-label="Zoom out">−</button></div>
      <div class="map-legend"></div>
      <div class="map-attrib">${tileUrl ? '© OpenStreetMap contributors · © OpenMapTiles' : 'No basemap configured'}</div>
    </div>`;
  const canvas = container.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const legend = container.querySelector('.map-legend');
  const st = { lat: 39.5, lon: -98.35, z: 4, layers: [], onClick: null, onMove: null };
  const tiles = new Map();
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  function size() {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return r;
  }
  function draw() {
    const { width: w, height: h } = size();
    const cx = lon2x(st.lon, st.z) - w / 2, cy = lat2y(st.lat, st.z) - h / 2;
    ctx.fillStyle = css('--wash'); ctx.fillRect(0, 0, w, h);

    if (tileUrl) {
      const n = 2 ** st.z;
      for (let tx = Math.floor(cx / TILE); tx <= Math.floor((cx + w) / TILE); tx++) {
        for (let ty = Math.max(0, Math.floor(cy / TILE)); ty <= Math.min(n - 1, Math.floor((cy + h) / TILE)); ty++) {
          const wx = ((tx % n) + n) % n;
          const url = tileUrl.replace('{z}', st.z).replace('{x}', wx).replace('{y}', ty);
          let img = tiles.get(url);
          if (!img) { img = new Image(); img.referrerPolicy = 'no-referrer'; img.onload = draw; img.src = url; tiles.set(url, img); if (tiles.size > 300) tiles.delete(tiles.keys().next().value); }
          if (img.complete && img.naturalWidth) ctx.drawImage(img, tx * TILE - cx, ty * TILE - cy, TILE, TILE);
        }
      }
    } else {
      // graticule so the map is still usable without a tile server
      ctx.strokeStyle = css('--hair'); ctx.fillStyle = css('--muted'); ctx.lineWidth = 1; ctx.font = '11px system-ui';
      const step = st.z >= 9 ? 0.1 : st.z >= 7 ? 0.5 : st.z >= 5 ? 2 : 10;
      const lonA = x2lon(cx, st.z), lonB = x2lon(cx + w, st.z), latA = y2lat(cy + h, st.z), latB = y2lat(cy, st.z);
      for (let lo = Math.ceil(lonA / step) * step; lo < lonB; lo += step) {
        const x = lon2x(lo, st.z) - cx; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
      }
      for (let la = Math.ceil(latA / step) * step; la < latB; la += step) {
        const y = lat2y(la, st.z) - cy; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      }
    }

    for (const layer of st.layers) {
      for (const item of layer.items) {
        // A watched area is drawn as a circle of radiusKm around a (coarse) centre.
        if (item.circle) {
          const { lat, lon, radiusKm } = item.circle;
          const px = lon2x(lon, st.z) - cx, py = lat2y(lat, st.z) - cy;
          const dlon = radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180));
          const rpx = Math.max(6, Math.abs(lon2x(lon + dlon, st.z) - lon2x(lon, st.z)));
          const col = css(item.color || layer.color);
          ctx.globalAlpha = layer.fill ?? 0.35; ctx.fillStyle = col;
          ctx.beginPath(); ctx.arc(px, py, rpx, 0, 2 * Math.PI); ctx.fill();
          ctx.globalAlpha = 1; ctx.strokeStyle = layer.stroke ? css(layer.stroke) : col; ctx.lineWidth = layer.dashed ? 1.5 : 2;
          ctx.setLineDash(layer.dashed ? [5, 4] : []); ctx.beginPath(); ctx.arc(px, py, rpx, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
          if (item.label) { ctx.font = '600 12px system-ui'; ctx.fillStyle = css('--ink'); ctx.fillText(item.label, px - rpx + 6, py - rpx + 16, Math.max(30, rpx * 2 - 10)); }
          continue;
        }
        // A node's home base is a gold star at a point — one per running Common Front server.
        if (item.star) {
          const px = lon2x(item.star.lon, st.z) - cx, py = lat2y(item.star.lat, st.z) - cy;
          const rO = 11, rI = rO * 0.42;
          ctx.beginPath();
          for (let i = 0; i < 10; i++) {
            const ang = -Math.PI / 2 + (i * Math.PI) / 5, rad = i % 2 === 0 ? rO : rI;
            const X = px + Math.cos(ang) * rad, Y = py + Math.sin(ang) * rad;
            i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
          }
          ctx.closePath();
          ctx.globalAlpha = 1; ctx.fillStyle = css(item.color || layer.color || '--live'); ctx.fill();
          ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.strokeStyle = css(layer.stroke || '--ink'); ctx.stroke();
          if (item.label) { ctx.font = '600 12px system-ui'; ctx.fillStyle = css('--ink'); ctx.fillText(item.label, px + rO + 5, py + 4, 140); }
          continue;
        }
        // A fixed, already-public point (a surveillance camera). Drawn as a small coloured dot
        // with a halo so it reads on any basemap; a hollow dot marks an unverified point.
        if (item.point) {
          const px = lon2x(item.point.lon, st.z) - cx, py = lat2y(item.point.lat, st.z) - cy;
          const col = (item.color || '').startsWith('--') ? css(item.color) : (item.color || css(layer.color));
          ctx.beginPath(); ctx.arc(px, py, 5, 0, 2 * Math.PI);
          ctx.globalAlpha = item.hollow ? 0.45 : 1; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1;
          ctx.lineWidth = 3; ctx.strokeStyle = css('--wash'); ctx.stroke();
          ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.stroke();
          continue;
        }
        // An item is a geohash cell, or a box [south, west, north, east] for whole service areas.
        const b = item.box ? { south: item.box[0], west: item.box[1], north: item.box[2], east: item.box[3] } : bounds(item.cell);
        const x1 = lon2x(b.west, st.z) - cx, x2 = lon2x(b.east, st.z) - cx;
        const y1 = lat2y(b.north, st.z) - cy, y2 = lat2y(b.south, st.z) - cy;
        const color = css(item.color || layer.color);
        ctx.globalAlpha = item.fill ?? layer.fill ?? 0.35; ctx.fillStyle = color; ctx.fillRect(x1, y1, Math.max(3, x2 - x1), Math.max(3, y2 - y1));
        ctx.globalAlpha = 1; ctx.strokeStyle = layer.stroke ? css(layer.stroke) : color; ctx.lineWidth = layer.dashed ? 1.5 : 2;
        ctx.setLineDash(layer.dashed ? [5, 4] : []); ctx.strokeRect(x1, y1, Math.max(3, x2 - x1), Math.max(3, y2 - y1)); ctx.setLineDash([]);
        if (item.label && x2 - x1 > 30) {
          ctx.font = '600 12px system-ui'; ctx.fillStyle = css('--ink');
          ctx.fillText(item.label, x1 + 4, y1 + 15, Math.max(30, x2 - x1 - 8));
        }
      }
    }
    legend.innerHTML = st.layers.filter((l) => l.legend).map((l) => `<span><i style="background:${css(l.color)};opacity:${l.fill ?? 0.35 < 0.5 ? 0.6 : 1};border:2px ${l.dashed ? 'dashed' : 'solid'} ${css(l.stroke || l.color)}"></i>${l.legend}</span>`).join('');
  }

  // --- interaction
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    st.lon = x2lon(lon2x(st.lon, st.z) - dx, st.z); st.lat = y2lat(lat2y(st.lat, st.z) - dy, st.z);
    drag.x = e.clientX; drag.y = e.clientY; draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved && st.onClick) {
      const r = canvas.getBoundingClientRect();
      const x = lon2x(st.lon, st.z) - r.width / 2 + (e.clientX - r.left);
      const y = lat2y(st.lat, st.z) - r.height / 2 + (e.clientY - r.top);
      st.onClick({ lat: y2lat(y, st.z), lon: x2lon(x, st.z), cellAt: (p) => encode(y2lat(y, st.z), x2lon(x, st.z), p) });
    }
    if (drag && drag.moved && st.onMove) st.onMove();
    drag = null;
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  container.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => zoom(Number(b.dataset.z))));
  function zoom(d) { st.z = Math.max(2, Math.min(14, st.z + d)); draw(); if (st.onMove) st.onMove(); }
  new ResizeObserver(draw).observe(canvas);

  function fitBounds([s, w, n, e]) {
    st.lat = (s + n) / 2; st.lon = (w + e) / 2;
    const r = canvas.getBoundingClientRect();
    let z = 14;
    while (z > 2 && (lon2x(e, z) - lon2x(w, z) > (r.width || 400) || lat2y(s, z) - lat2y(n, z) > (r.height || 380))) z--;
    st.z = z;
  }
  if (home) fitBounds(home);
  return {
    fitBounds(b) { fitBounds(b); draw(); if (st.onMove) st.onMove(); },
    setLayers(layers) { st.layers = layers; draw(); },
    onClick(fn) { st.onClick = fn; },
    onMove(fn) { st.onMove = fn; },
    // Current viewport as [south, west, north, east] — used to fetch map points by area.
    bounds() {
      const r = canvas.getBoundingClientRect();
      const cx = lon2x(st.lon, st.z) - r.width / 2, cy = lat2y(st.lat, st.z) - r.height / 2;
      return [y2lat(cy + r.height, st.z), x2lon(cx, st.z), y2lat(cy, st.z), x2lon(cx + r.width, st.z)];
    },
    fitBoxes(boxes) {
      if (!boxes.length) { if (home) fitBounds(home); return draw(); }
      const all = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
      fitBounds(all); draw(); if (st.onMove) st.onMove();
    },
    fitCells(cells) {
      if (!cells.length) { if (home) fitBounds(home); return draw(); }
      let s = 90, n = -90, w = 180, e = -180;
      for (const c of cells) { const b = bounds(c); s = Math.min(s, b.south); n = Math.max(n, b.north); w = Math.min(w, b.west); e = Math.max(e, b.east); }
      st.lat = (s + n) / 2; st.lon = (w + e) / 2;
      const r = canvas.getBoundingClientRect();
      let z = 14;
      while (z > 2 && (lon2x(e, z) - lon2x(w, z) > r.width * 0.8 || lat2y(s, z) - lat2y(n, z) > r.height * 0.8)) z--;
      st.z = z; draw(); if (st.onMove) st.onMove();
    },
    redraw: draw,
  };
}
