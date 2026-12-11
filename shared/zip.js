// Phase 6 zip export (owner decision 48, item 1): a minimal zip writer. Stored entries (no compression), CRC-32,
// UTF-8 names, one directory entry per folder. Pure: no chrome.*, no DOM, no dependency (CON-02).

let table = null;

/** Phase 6 zip export: CRC-32 (IEEE 802.3, the zip checksum) of a byte array. */
export function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const BAD_CHARS = new Set(['<', '>', ':', '"', '|', '?', '*']);

function cleanSegment(seg) {
  let s = '';
  for (const ch of seg) if (ch.charCodeAt(0) >= 32 && !BAD_CHARS.has(ch)) s += ch;
  s = s.trim().replace(/[. ]+$/, '');
  if (!s || s === '.' || s === '..') return '';
  return RESERVED.test(s) ? `_${s}` : s;
}

/**
 * Phase 6 zip export: a path that stays inside the archive folder on every system. Backslashes become slashes;
 * drive letters, leading slashes, `.` and `..` segments, control characters and characters Windows refuses are
 * dropped; Windows device names (`con`, `nul.txt`) get a leading `_`. Returns '' when nothing usable is left.
 * @param {string} path
 */
export function safeZipPath(path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/');
  if (parts.length && /^[A-Za-z]:$/.test(parts[0].trim())) parts.shift();
  return parts.map(cleanSegment).filter(Boolean).join('/');
}

function dosDateTime(d) {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * Phase 6 zip export: build a zip archive from text or byte entries. Each folder a path names gets its own
 * directory entry. Paths must already be safe (`safeZipPath`) and unique, ignoring case; otherwise this throws.
 * @param {{path:string, data:string|Uint8Array}[]} entries
 * @param {{date?:Date}} [opts] modification time of every entry (default now)
 * @returns {Uint8Array}
 */
export function zipFiles(entries, opts = {}) {
  const enc = new TextEncoder();
  const { time, date } = dosDateTime(opts.date || new Date());
  const seen = new Set();
  const items = [];
  const add = (path, data, dir) => {
    const key = path.toLowerCase();
    if (seen.has(key)) {
      if (dir) return;
      throw new Error(`Duplicate path in zip: ${path}`);
    }
    seen.add(key);
    items.push({ name: enc.encode(path), data, dir });
  };
  for (const e of entries) {
    const path = String(e.path || '');
    if (!path || safeZipPath(path) !== path) throw new Error(`Unsafe path in zip: ${path}`);
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) add(`${parts.slice(0, i).join('/')}/`, new Uint8Array(0), true);
    add(path, typeof e.data === 'string' ? enc.encode(e.data) : e.data, false);
  }
  if (items.length > 0xffff) throw new Error('Too many files for one zip.');

  const chunks = [];
  const central = [];
  let offset = 0;
  for (const it of items) {
    const crc = crc32(it.data);
    const size = it.data.length;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, it.name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), it.name, it.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true); // made by (MS-DOS attributes)
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, size, true);
    cd.setUint32(24, size, true);
    cd.setUint16(28, it.name.length, true);
    cd.setUint32(38, it.dir ? 0x10 : 0, true); // external attributes: directory flag
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), it.name);
    offset += 30 + it.name.length + size;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  if (offset + cdSize > 0xffffffff) throw new Error('The files are too large for one zip.');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, items.length, true);
  end.setUint16(10, items.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);

  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}
