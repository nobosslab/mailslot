// Run the built page with Node alone. Only --receive loads the separate gas signer.
import { readFile } from 'node:fs/promises';
import { serve } from './loopback.mjs';

const dist = new URL('./dist/', import.meta.url);
serve(name => readFile(new URL(name, dist)), async port => (await import('../script/local-receiver.mjs')).start(port));
