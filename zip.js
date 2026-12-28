'use strict';
// Opens a zip file such as .eds. The same code as in svgbml/raw-qpcr-viewer.
const MAX = 300e6; // refuse a part larger than this, so that a damaged file cannot fill the memory

const Zip = {
  table: Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; }),
  sum(bytes) { let c = -1; for (const b of bytes) c = Zip.table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; },
  // name in lower case with forward slashes -> function that returns the text
  open(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
    let end = bytes.length - 22;
    const low = Math.max(0, end - 65535);
    while (end >= low && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < low || end < 0) throw new Error('zip');
    let at = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0; n--) {
      if (at + 46 > bytes.length || v.getUint32(at, true) !== 0x02014b50) throw new Error('zip');
      const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), sum = v.getUint32(at + 16, true), packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true);
      const [a, b, c] = [28, 30, 32].map((o) => v.getUint16(at + o, true)), local = v.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + a)).replaceAll('\\', '/').toLowerCase();
      files.set(name, async () => {
        if (flags & 1 || size > MAX || local + 30 > bytes.length || v.getUint32(local, true) !== 0x04034b50) throw new Error('zip');
        const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        const part = bytes.subarray(from, from + packed);
        if (part.length < packed) throw new Error('zip');
        const text = (b) => { if (Zip.sum(b) !== sum) throw new Error('zip'); return new TextDecoder().decode(b); }; // a damaged part must not pass for data
        if (method === 0) return text(part);
        if (method !== 8) throw new Error('zip');
        const reader = new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), out = new Uint8Array(size);
        let done = 0;
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          if (done + r.value.length > size) throw new Error('zip');
          out.set(r.value, done);
          done += r.value.length;
        }
        if (done < size) throw new Error('zip');
        return text(out);
      });
      at += 46 + a + b + c;
    }
    return files;
  },
};
globalThis.Zip = Zip;
