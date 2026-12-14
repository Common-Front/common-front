// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { stripImageMetadata } from '../server/imgstrip.js';

const crc32 = (() => {
  const T = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  return (buf) => { let c = 0xffffffff; for (const b of buf) c = T[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
})();
function pngChunk(type, data) {
  const t = Buffer.from(type, 'latin1');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

test('PNG: metadata (tEXt/iTXt/eXIf) stripped, image chunks kept', () => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const idat = zlib.deflateSync(Buffer.from([0, 0, 0, 0])); // one filtered RGB pixel
  const png = Buffer.concat([
    sig, pngChunk('IHDR', ihdr),
    pngChunk('tEXt', Buffer.from('Comment\0CF_SECRET', 'latin1')),
    pngChunk('eXIf', Buffer.from('CF_SECRET_EXIF', 'latin1')),
    pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.ok(png.includes(Buffer.from('CF_SECRET')));
  const out = stripImageMetadata(png, 'image/png');
  assert.ok(!out.includes(Buffer.from('CF_SECRET')), 'secret metadata removed');
  assert.ok(out.subarray(0, 8).equals(sig), 'signature preserved');
  assert.ok(out.includes(Buffer.from('IHDR')) && out.includes(Buffer.from('IDAT')) && out.includes(Buffer.from('IEND')), 'image chunks preserved');
});

test('JPEG: APP1 (EXIF) and COM dropped, APP0 and scan data preserved', () => {
  const seg = (marker, payload) => {
    const len = Buffer.alloc(2); len.writeUInt16BE(payload.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), len, payload]);
  };
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),                                  // SOI
    seg(0xe0, Buffer.from('JFIF\0\u0001\u0001\0\0\u0001\0\u0001\0\0', 'latin1')), // APP0 (keep)
    seg(0xe1, Buffer.from('Exif\0\0CF_SECRET_EXIF', 'latin1')), // APP1 EXIF (drop)
    seg(0xfe, Buffer.from('CF_SECRET_COMMENT', 'latin1')),      // COM (drop)
    Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]), // SOS header
    Buffer.from([0x12, 0x34, 0x56]),                            // entropy-coded scan data
    Buffer.from([0xff, 0xd9]),                                  // EOI
  ]);
  const out = stripImageMetadata(jpeg, 'image/jpeg');
  assert.ok(out[0] === 0xff && out[1] === 0xd8, 'SOI preserved (magic intact)');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_EXIF')), 'EXIF removed');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_COMMENT')), 'comment removed');
  assert.ok(out.includes(Buffer.from('JFIF', 'latin1')), 'APP0/JFIF kept');
  assert.ok(out.includes(Buffer.from([0x12, 0x34, 0x56])), 'scan data preserved');
  assert.ok(out[out.length - 2] === 0xff && out[out.length - 1] === 0xd9, 'EOI preserved');
});

test('fails closed on malformed or unsupported input', () => {
  assert.throws(() => stripImageMetadata(Buffer.from('nope'), 'image/jpeg'));
  assert.throws(() => stripImageMetadata(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40]), 'image/jpeg')); // truncated segment
  assert.throws(() => stripImageMetadata(Buffer.from('nope'), 'image/gif')); // unsupported type
});

test('JPEG: data appended after the EOI marker is dropped (M1)', () => {
  const seg = (marker, payload) => {
    const len = Buffer.alloc(2); len.writeUInt16BE(payload.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), len, payload]);
  };
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\u0001\u0001\0\0\u0001\0\u0001\0\0', 'latin1')),
    Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]),
    Buffer.from([0x12, 0x34, 0x56]),
    Buffer.from([0xff, 0xd9]),                       // EOI
    Buffer.from('CF_SECRET_APPENDED', 'latin1'),     // trailing data a viewer would ignore
  ]);
  assert.ok(jpeg.includes(Buffer.from('CF_SECRET_APPENDED')));
  const out = stripImageMetadata(jpeg, 'image/jpeg');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_APPENDED')), 'trailing data after EOI dropped');
  assert.ok(out[out.length - 2] === 0xff && out[out.length - 1] === 0xd9, 'output ends exactly at EOI');
  assert.ok(out.includes(Buffer.from([0x12, 0x34, 0x56])), 'scan data kept');
});

test('PNG: unknown and iCCP chunks dropped by the allow-list (M1)', () => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  const idat = zlib.deflateSync(Buffer.from([0, 0, 0, 0]));
  const png = Buffer.concat([
    sig, pngChunk('IHDR', ihdr),
    pngChunk('iCCP', Buffer.from('profile\0\0CF_SECRET_ICC', 'latin1')),
    pngChunk('prVt', Buffer.from('CF_SECRET_PRIV', 'latin1')),
    pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0)),
  ]);
  const out = stripImageMetadata(png, 'image/png');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_ICC')), 'iCCP (ICC profile) removed');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_PRIV')), 'unknown private chunk removed');
  assert.ok(out.includes(Buffer.from('IHDR')) && out.includes(Buffer.from('IDAT')) && out.includes(Buffer.from('IEND')), 'image chunks kept');
});

test('WebP: EXIF and unknown chunks dropped, VP8 kept, VP8X flags cleared (M1)', () => {
  const chunk = (fourcc, data) => {
    const h = Buffer.alloc(8); h.write(fourcc, 0, 'latin1'); h.writeUInt32LE(data.length, 4);
    return Buffer.concat([h, data, data.length & 1 ? Buffer.from([0]) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10); vp8x[0] = 0x08 | 0x20; // EXIF + ICC flags set
  const body = Buffer.concat([
    chunk('VP8X', vp8x),
    chunk('EXIF', Buffer.from('CF_SECRET_EXIF', 'latin1')),
    chunk('prVt', Buffer.from('CF_SECRET_PRIV', 'latin1')),
    chunk('VP8 ', Buffer.from([0x00, 0x01, 0x02, 0x03])),
  ]);
  const img = Buffer.alloc(12 + body.length);
  img.write('RIFF', 0, 'latin1'); img.writeUInt32LE(4 + body.length, 4); img.write('WEBP', 8, 'latin1'); body.copy(img, 12);
  const out = stripImageMetadata(img, 'image/webp');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_EXIF')), 'EXIF removed');
  assert.ok(!out.includes(Buffer.from('CF_SECRET_PRIV')), 'unknown chunk removed');
  assert.ok(out.includes(Buffer.from('VP8 ', 'latin1')), 'VP8 image data kept');
  assert.equal(out.subarray(0, 4).toString('latin1'), 'RIFF');
  assert.equal(out.subarray(8, 12).toString('latin1'), 'WEBP');
  const vi = out.indexOf(Buffer.from('VP8X', 'latin1'));
  assert.equal(out[vi + 8] & 0x2c, 0, 'EXIF/XMP/ICC flag bits cleared');
});
