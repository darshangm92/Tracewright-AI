// Test helper for the Phase 6 zip export: reads a stored-only zip back and checks its structure strictly (end
// record, central directory, matching local headers, offsets, sizes and CRC-32 against Node's zlib). Used by the unit
// tests and the E2E download check. Not a general zip reader.
import { crc32 as zlibCrc32 } from 'node:zlib';

/**
 * @param {Uint8Array} bytes
 * @returns {{path:string, dir:boolean, flags:number, method:number, crc:number, time:number, date:number,
 *   externalAttrs:number, data:Uint8Array, text:string}[]}
 */
export function readZip(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const fail = (msg) => { throw new Error(`Bad zip: ${msg}`); };
  const endAt = buf.length - 22;
  if (endAt < 0 || dv.getUint32(endAt, true) !== 0x06054b50) fail('no end of central directory record at the end');
  const count = dv.getUint16(endAt + 10, true);
  if (dv.getUint16(endAt + 8, true) !== count) fail('entry counts differ');
  const cdSize = dv.getUint32(endAt + 12, true);
  const cdOffset = dv.getUint32(endAt + 16, true);
  if (cdOffset + cdSize !== endAt) fail('central directory does not end where the end record starts');
  const dec = new TextDecoder('utf-8', { fatal: true }); // names must be valid UTF-8
  const lenient = new TextDecoder('utf-8');
  const out = [];
  let p = cdOffset;
  let expectLocal = 0;
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) fail(`central header ${i} signature`);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const time = dv.getUint16(p + 12, true);
    const date = dv.getUint16(p + 14, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const externalAttrs = dv.getUint32(p + 38, true);
    const local = dv.getUint32(p + 42, true);
    const name = buf.subarray(p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (local !== expectLocal) fail(`entry ${i} local header offset ${local}, expected ${expectLocal}`);
    if (dv.getUint32(local, true) !== 0x04034b50) fail(`local header ${i} signature`);
    const lnlen = dv.getUint16(local + 26, true);
    const lxlen = dv.getUint16(local + 28, true);
    if (dv.getUint16(local + 6, true) !== flags || dv.getUint16(local + 8, true) !== method) fail(`entry ${i} flags or method differ`);
    if (dv.getUint32(local + 14, true) !== crc || dv.getUint32(local + 18, true) !== csize || dv.getUint32(local + 22, true) !== usize) fail(`entry ${i} sizes or CRC differ`);
    if (lnlen !== nlen || Buffer.compare(Buffer.from(buf.subarray(local + 30, local + 30 + lnlen)), Buffer.from(name)) !== 0) fail(`entry ${i} names differ`);
    if (method !== 0 || csize !== usize) fail(`entry ${i} is not stored`);
    const start = local + 30 + lnlen + lxlen;
    const data = buf.subarray(start, start + usize);
    if (zlibCrc32(data) !== crc) fail(`entry ${i} CRC mismatch`);
    expectLocal = start + usize;
    const path = dec.decode(name);
    out.push({ path, dir: path.endsWith('/'), flags, method, crc, time, date, externalAttrs, data, text: lenient.decode(data) });
  }
  if (expectLocal !== cdOffset) fail('data does not end where the central directory starts');
  if (p !== endAt) fail('central directory size');
  return out;
}
