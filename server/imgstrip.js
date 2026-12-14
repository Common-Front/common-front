// SPDX-License-Identifier: AGPL-3.0-or-later
// Dependency-free, server-side image metadata stripping for JPEG, PNG and WebP.
//
// The client already re-encodes photos through a canvas (public/js/media.js),
// which drops metadata — but the server must not take that on trust. A modified
// or buggy client could upload a file with GPS/EXIF intact, and until now the
// server stored images as-is and simply believed the X-Metadata-Stripped header.
// This module strips EXIF/GPS, XMP, IPTC, ICC and comment/text blocks from the
// container itself, without re-encoding pixels, and THROWS on anything it can't
// confidently strip — so the caller fails closed rather than storing a file whose
// hidden data it can't guarantee is gone. Mirrors the fail-closed A/V path.

/** JPEG: keep SOI, SOF/DHT/DQT/SOS + scan data; drop APP1..APP15 (EXIF/XMP/IPTC/ICC) and COM. */
function stripJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  const out = [buf.subarray(0, 2)]; // SOI
  let i = 2;
  while (i + 1 < buf.length) {
    if (buf[i] !== 0xff) throw new Error('bad JPEG marker');
    // Skip optional 0xFF fill bytes before the marker code.
    let j = i;
    while (j + 1 < buf.length && buf[j + 1] === 0xff) j++;
    const marker = buf[j + 1];
    i = j;
    if (marker === 0xd9) { out.push(buf.subarray(i, i + 2)); break; }      // EOI
    if (marker === 0xda) {
      // SOS: copy the scan header, then the entropy-coded data up to (but not including) the
      // next real marker. 0xFF00 is byte-stuffing and 0xFFD0..D7 are restart markers inside the
      // scan; the first other marker (EOI, or DHT/SOS of a later progressive scan) ends it. This
      // never copies past the end-of-image, so data appended after EOI is dropped.
      if (i + 4 > buf.length) throw new Error('truncated JPEG SOS');
      const segLen = buf.readUInt16BE(i + 2);
      if (segLen < 2 || i + 2 + segLen > buf.length) throw new Error('bad JPEG SOS length');
      let k = i + 2 + segLen;
      while (k < buf.length) {
        if (buf[k] === 0xff && k + 1 < buf.length) {
          const nb = buf[k + 1];
          if (nb === 0x00 || (nb >= 0xd0 && nb <= 0xd7)) { k += 2; continue; } // stuffing / RSTn
          if (nb === 0xff) { k += 1; continue; }                              // fill byte
          break;                                                              // next real marker
        }
        k += 1;
      }
      out.push(buf.subarray(i, k));
      i = k;
      continue;
    }
    if (marker >= 0xd0 && marker <= 0xd7) { out.push(buf.subarray(i, i + 2)); i += 2; continue; } // RSTn (no length)
    if (i + 4 > buf.length) throw new Error('truncated JPEG segment');
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error('bad JPEG segment length');
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;    // APP1..APP15, COM
    if (!drop) out.push(buf.subarray(i, i + 2 + len));                     // keep APP0/JFIF and the rest
    i += 2 + len;
  }
  return Buffer.concat(out);
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Allow-list: keep only image-structure and rendering chunks; drop metadata (eXIf/tEXt/zTXt/
// iTXt/tIME), ICC profiles (iCCP) and anything unknown or private, which a deny-list would keep.
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'bKGD', 'pHYs', 'sBIT', 'hIST', 'acTL', 'fcTL', 'fdAT']);
/** PNG: copy only allow-listed chunks (keeps IHDR/PLTE/IDAT/IEND + rendering chunks, drops the rest). */
function stripPng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('not a PNG');
  const out = [buf.subarray(0, 8)];
  let i = 8, sawIEND = false;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    if (len > 0x7fffffff) throw new Error('bad PNG chunk length');
    const type = buf.subarray(i + 4, i + 8).toString('latin1');
    const end = i + 12 + len; // 4 len + 4 type + data + 4 crc
    if (end > buf.length) throw new Error('truncated PNG chunk');
    if (PNG_KEEP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') { sawIEND = true; break; }
  }
  if (!sawIEND) throw new Error('PNG missing IEND');
  return Buffer.concat(out);
}

// Allow-list: keep only image/structure chunks; drop EXIF, XMP, ICCP and anything unknown.
const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF']);
/** WebP (RIFF): copy only allow-listed chunks and clear the VP8X EXIF/XMP/ICC flag bits. */
function stripWebp(buf) {
  if (buf.length < 12 || buf.subarray(0, 4).toString('latin1') !== 'RIFF' || buf.subarray(8, 12).toString('latin1') !== 'WEBP') {
    throw new Error('not a WebP');
  }
  const kept = [];
  let i = 12, vp8xIdx = -1;
  while (i + 8 <= buf.length) {
    const fourcc = buf.subarray(i, i + 4).toString('latin1');
    const size = buf.readUInt32LE(i + 4);
    const dataEnd = i + 8 + size;
    if (size > 0x7fffffff || dataEnd > buf.length) throw new Error('bad WebP chunk');
    if (WEBP_KEEP.has(fourcc)) {
      kept.push({ fourcc, data: buf.subarray(i + 8, dataEnd) });
      if (fourcc === 'VP8X') vp8xIdx = kept.length - 1;
    }
    i = dataEnd + (size & 1); // chunks are padded to an even length
  }
  if (!kept.length) throw new Error('no WebP chunks');
  // VP8X flags byte 0 (MSB→LSB): Rsv Rsv ICC(0x20) Alpha Exif(0x08) XMP(0x04) Anim Rsv.
  // The chunk removal above is the real guarantee; clearing ICC/Exif/XMP flags keeps strict decoders happy.
  if (vp8xIdx >= 0 && kept[vp8xIdx].data.length >= 1) {
    const d = Buffer.from(kept[vp8xIdx].data);
    d[0] &= ~0x2c;
    kept[vp8xIdx].data = d;
  }
  const parts = [];
  for (const c of kept) {
    const hdr = Buffer.alloc(8);
    hdr.write(c.fourcc, 0, 'latin1');
    hdr.writeUInt32LE(c.data.length, 4);
    parts.push(hdr, c.data);
    if (c.data.length & 1) parts.push(Buffer.from([0])); // re-pad to even
  }
  const body = Buffer.concat(parts);
  const out = Buffer.alloc(12 + body.length);
  out.write('RIFF', 0, 'latin1');
  out.writeUInt32LE(4 + body.length, 4); // size covers 'WEBP' + all chunks
  out.write('WEBP', 8, 'latin1');
  body.copy(out, 12);
  return out;
}

/**
 * Strip all metadata from an accepted image. Returns a new Buffer, or throws if the
 * format is unsupported or the bytes are malformed (caller should fail closed).
 */
export function stripImageMetadata(buf, mime) {
  switch (mime) {
    case 'image/jpeg': return stripJpeg(buf);
    case 'image/png': return stripPng(buf);
    case 'image/webp': return stripWebp(buf);
    default: throw new Error('unsupported image type: ' + mime);
  }
}
