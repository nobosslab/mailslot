// Entry for the one-file download. Bundle for Node, then embed the static release (release.mjs).
import { serve } from './loopback.mjs';
import { unpack } from './package.mjs';

const read = unpack('MAILSLOT_STATIC_RELEASE');
const load = () => import('../script/local-receiver.mjs');
if (process.argv[2] === '--check' && process.argv.length === 3) {
  if (!read('index.html').length || !read('app.js').length || typeof (await load()).start !== 'function')
    throw Error('Incomplete download.');
  console.log('Page and receiver loaded. No gas wallet opened.');
} else serve(read, async port => (await load()).start(port), 'shop.html');
