// Public files only. The receiver directory is never a build input.
import { gzipSync, gunzipSync } from 'node:zlib';

export const pages = ['index.html', 'shop.html', 'proof.html', 'checks.html', 'setup.html', 'app.js', 'style.css', 'card.png', 'clip.jpg', 'clip.mp4', 'licenses.txt'];
export function pack(read) {
  const data = Object.fromEntries(pages.map(name => {
    const body = read(name);
    if (!body?.length) throw Error('Empty release asset: '+name);
    return [name,body.toString('base64')];
  }));
  return gzipSync(JSON.stringify(data), { level: 9 }).toString('hex');
}
export function unpack(packed) {
  const data = JSON.parse(gunzipSync(Buffer.from(packed, 'hex')).toString());
  const files = new Map();
  for (const name of pages) {
    const body = Buffer.from(data[name] || '', 'base64');
    if (!body.length) throw Error('Missing local page: '+name);
    files.set(name,body);
  }
  return name => {
    if (!files.has(name)) throw Error('Missing local page');
    return files.get(name);
  };
}
