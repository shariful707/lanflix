// Generates the PWA PNG icons (no dependencies): rounded dark tile, red "L", white play triangle.
// node scripts/make-icons.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'web', 'public');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// shape tests in a 512x512 design space
const inRoundRect = (x, y, r = 112) => {
  const cx = Math.min(Math.max(x, r), 512 - r);
  const cy = Math.min(Math.max(y, r), 512 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const inL = (x, y) => (x >= 152 && x <= 216 && y >= 112 && y <= 400) || (x >= 152 && x <= 360 && y >= 344 && y <= 400);
const inTri = (x, y) => x >= 300 && y >= 168 + ((x - 300) * 56) / 92 && y <= 280 - ((x - 300) * 56) / 92;

function render(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 4; // supersampling
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          let x = ((px + (sx + 0.5) / ss) / size) * 512;
          let y = ((py + (sy + 0.5) / ss) / size) * 512;
          if (maskable) { x = (x - 256) / 0.8 + 256; y = (y - 256) / 0.8 + 256; }
          const bg = maskable || inRoundRect(x, y);
          if (!bg) continue;
          let c = [11, 11, 15];
          if (inL(x, y)) {
            const t = (x + y) / 1024;
            c = [255 + (161 - 255) * t, 59 + (6 - 59) * t, 71 + (15 - 71) * t];
          } else if (inTri(x, y)) c = [245, 245, 247];
          r += c[0]; g += c[1]; b += c[2]; a += 255;
        }
      }
      const n = ss * ss;
      const i = (py * size + px) * 4;
      const cov = a / n;
      buf[i] = cov ? r / (a / 255) : 0;
      buf[i + 1] = cov ? g / (a / 255) : 0;
      buf[i + 2] = cov ? b / (a / 255) : 0;
      buf[i + 3] = cov;
    }
  }
  return png(size, size, buf);
}

fs.writeFileSync(path.join(out, 'icon-192.png'), render(192));
fs.writeFileSync(path.join(out, 'icon-512.png'), render(512));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), render(512, true));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), render(180, true));
// favicon.ico for Windows shortcuts / tray: ICO container holding PNG frames (supported since Vista)
function ico(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = 6 + 16 * frames.length;
  const entries = frames.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bpp
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...frames.map((f) => f.data)]);
}
fs.writeFileSync(path.join(out, 'favicon.ico'), ico([16, 32, 48, 256].map((size) => ({ size, data: render(size) }))));
console.log('icons written to', out);
