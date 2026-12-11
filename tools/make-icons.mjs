// Generates icons/icon{16,32,48,128}.png: a dotted trace path ending in a pointer cursor (owner decision #1).
// No dependencies: a tiny supersampling rasterizer and PNG encoder (node:zlib).
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BG = [67, 56, 202]; // #4338ca
const FG = [255, 255, 255];
const DOT = [199, 210, 254]; // #c7d2fe

// Pointer cursor polygon, tip at (0,0), unit size about 1.
const CURSOR = [[0, 0], [0, 1.0], [0.25, 0.77], [0.42, 1.12], [0.57, 1.05], [0.41, 0.72], [0.74, 0.72]];

function inPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inRoundRect(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function quad(p0, p1, p2, t) {
  const a = (1 - t) ** 2;
  const b = 2 * (1 - t) * t;
  const c = t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]];
}

function design(size) {
  const small = size <= 16;
  const tip = small ? [0.47, 0.17] : [0.48, 0.2];
  const scale = small ? 0.5 : 0.44;
  const cursor = CURSOR.map(([x, y]) => [tip[0] + x * scale, tip[1] + y * scale]);
  // Outline: the same polygon grown slightly, drawn in the background color for contrast at large sizes.
  const p0 = [0.17, 0.83];
  const p1 = [0.22, 0.5];
  const p2 = [0.4, 0.3];
  const ts = small ? [0, 0.62] : [0, 0.45, 0.86];
  const r = small ? 0.1 : 0.068;
  const dots = ts.map((t) => quad(p0, p1, p2, t));
  return { cursor, dots, r, corner: small ? 0.18 : 0.22 };
}

function shade(x, y, d) {
  if (!inRoundRect(x, y, d.corner)) return null;
  if (inPoly(x, y, d.cursor)) return FG;
  for (const [cx, cy] of d.dots) if ((x - cx) ** 2 + (y - cy) ** 2 <= d.r * d.r) return DOT;
  return BG;
}

function render(size) {
  const d = design(size);
  const ss = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = shade((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size, d);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
        }
      }
      const i = (y * size + x) * 4;
      const n = ss * ss;
      px[i] = a ? Math.round(r / a) : 0;
      px[i + 1] = a ? Math.round(g / a) : 0;
      px[i + 2] = a ? Math.round(b / a) : 0;
      px[i + 3] = Math.round((a / n) * 255);
    }
  }
  return png(size, size, px);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(path.join(root, 'icons'), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  writeFileSync(path.join(root, 'icons', `icon${size}.png`), render(size));
  console.log(`icons/icon${size}.png`);
}
