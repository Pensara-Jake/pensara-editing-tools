// png.js - tiny dependency-free PNG writer for UXP (no canvas available).
// Writes 8-bit RGBA PNGs. Rows identical to the row above use the "Up"
// filter (all zeros), and the deflate stream encodes runs with distance-4
// back-references, so mostly-transparent overlays stay a few hundred KB.

"use strict";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes, crc = 0xffffffff) {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

class ByteSink {
  constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.len = 0; }
  push(b) {
    if (this.len === this.buf.length) {
      const n = new Uint8Array(this.buf.length * 2); n.set(this.buf); this.buf = n;
    }
    this.buf[this.len++] = b;
  }
  bytes() { return this.buf.subarray(0, this.len); }
}

class BitWriter {
  constructor(sink) { this.sink = sink; this.acc = 0; this.n = 0; }
  // Write `count` bits of `value`, least significant first.
  bits(value, count) {
    for (let i = 0; i < count; i++) {
      this.acc |= ((value >>> i) & 1) << this.n;
      if (++this.n === 8) { this.sink.push(this.acc); this.acc = 0; this.n = 0; }
    }
  }
  // Huffman codes are stored most significant bit first.
  code(value, count) {
    for (let i = count - 1; i >= 0; i--) this.bits((value >>> i) & 1, 1);
  }
  flush() { if (this.n > 0) { this.sink.push(this.acc); this.acc = 0; this.n = 0; } }
}

// Fixed-Huffman deflate length codes: [code, base, extraBits]
const LEN_TABLE = [];
(() => {
  const bases = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const extra = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  for (let i = 0; i < bases.length; i++) LEN_TABLE.push([257 + i, bases[i], extra[i]]);
})();

function writeLitLen(bw, sym) {
  if (sym <= 143) bw.code(0x30 + sym, 8);
  else if (sym <= 255) bw.code(0x190 + sym - 144, 9);
  else if (sym <= 279) bw.code(sym - 256, 7);
  else bw.code(0xc0 + sym - 280, 8);
}

function writeMatch(bw, length) {
  let entry = LEN_TABLE[0];
  for (const e of LEN_TABLE) { if (e[1] <= length) entry = e; else break; }
  if (length === 258) entry = LEN_TABLE[LEN_TABLE.length - 1];
  writeLitLen(bw, entry[0]);
  if (entry[2]) bw.bits(length - entry[1], entry[2]);
  bw.code(3, 5); // distance code 3 = distance 4, no extra bits
}

class Deflater {
  constructor(sink) {
    this.bw = new BitWriter(sink);
    this.bw.bits(1, 1); // BFINAL
    this.bw.bits(1, 2); // BTYPE = fixed Huffman
    this.hist = [0, 0, 0, 0]; // last 4 bytes, ring
    this.total = 0;
    this.run = 0;       // pending match length (distance 4)
    this.runBytes = []; // the bytes of the pending match, for short runs
    this.a = 1; this.b = 0; // adler32
  }
  _flushRun() {
    if (this.run >= 3) writeMatch(this.bw, this.run);
    else for (const v of this.runBytes) writeLitLen(this.bw, v);
    this.run = 0; this.runBytes.length = 0;
  }
  push(v) {
    this.a = (this.a + v) % 65521; this.b = (this.b + this.a) % 65521;
    const back = this.hist[this.total & 3];
    if (this.total >= 4 && v === back) {
      this.run++; this.runBytes.push(v);
      if (this.run === 258) this._flushRun();
    } else {
      this._flushRun();
      writeLitLen(this.bw, v);
    }
    this.hist[this.total & 3] = v;
    this.total++;
  }
  pushArray(arr) { for (let i = 0; i < arr.length; i++) this.push(arr[i]); }
  finish() {
    this._flushRun();
    writeLitLen(this.bw, 256);
    this.bw.flush();
    return ((this.b << 16) | this.a) >>> 0;
  }
}

function chunk(out, type, data) {
  const len = data.length;
  out.push((len >>> 24) & 255); out.push((len >>> 16) & 255); out.push((len >>> 8) & 255); out.push(len & 255);
  const typeBytes = [...type].map((c) => c.charCodeAt(0));
  let crc = crc32(typeBytes);
  crc = crc32(data, crc);
  for (const b of typeBytes) out.push(b);
  for (let i = 0; i < len; i++) out.push(data[i]);
  crc = (crc ^ 0xffffffff) >>> 0;
  out.push((crc >>> 24) & 255); out.push((crc >>> 16) & 255); out.push((crc >>> 8) & 255); out.push(crc & 255);
}

/**
 * Encode an RGBA image as PNG.
 * @param {number} width
 * @param {number} height
 * @param {(y:number, row:Uint8Array)=>void} fillRow  fills row y (width*4 bytes)
 * @returns {Uint8Array}
 */
function encodePNG(width, height, fillRow) {
  const idat = new ByteSink(1 << 18);
  idat.push(0x78); idat.push(0x01); // zlib header, no compression level hint
  const def = new Deflater(idat);
  let prev = new Uint8Array(width * 4);
  let cur = new Uint8Array(width * 4);
  const zero = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    cur.fill(0);
    fillRow(y, cur);
    let same = y > 0;
    if (same) for (let i = 0; i < cur.length; i++) if (cur[i] !== prev[i]) { same = false; break; }
    if (same) { def.push(2); def.pushArray(zero); }   // Up filter: all zeros
    else { def.push(0); def.pushArray(cur); }          // no filter
    const t = prev; prev = cur; cur = t;
  }
  const adler = def.finish();
  idat.push((adler >>> 24) & 255); idat.push((adler >>> 16) & 255); idat.push((adler >>> 8) & 255); idat.push(adler & 255);

  const out = new ByteSink(idat.len + 1024);
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].forEach((b) => out.push(b));
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA
  chunk(out, "IHDR", ihdr);
  chunk(out, "IDAT", idat.bytes());
  chunk(out, "IEND", new Uint8Array(0));
  return out.bytes().slice();
}

module.exports = { encodePNG };
