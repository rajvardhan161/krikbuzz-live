// Draws the PNG app icons (a cricket ball) without an image library. Run once: node scripts/icons.ts
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

for (const size of [192, 512]) {
  const rows = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0];
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) { // 4 samples: smooth edges
      const u = ((x + ox) / size) * 64 - 32, v = ((y + oy) / size) * 64 - 32;
      const seam = Math.abs(Math.abs(u) - (1.4 + (v * v) / 90)) < 1 && Math.abs(v) < 19 && ((v + 40) % 5.4) < 3.2;
      const colour = Math.hypot(u, v) > 20 ? [18, 15, 20] : seam ? [255, 255, 255] : [220, 38, 38];
      colour.forEach((c, i) => { sum[i] += c / 4; });
    }
    sum.forEach((c, i) => { rows[y * (size * 3 + 1) + 1 + x * 3 + i] = Math.round(c); });
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  writeFileSync(new URL(`../web/public/icon-${size}.png`, import.meta.url), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
