// Run from site/build.sh once both source maps have been checked for licences.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pack } from './package.mjs';

const dist = new URL('./dist/', import.meta.url);
const file = name => new URL(name, dist);
const code = readFileSync(file('launcher.js'), 'utf8');
const marker = 'MAILSLOT_STATIC_RELEASE';
if (code.split(marker).length !== 2) throw Error('Unexpected launcher. Missing or duplicate release marker.');
const body = '// Mailslot. Run with Node 22+. Sources and licences at github.com/nobosslab/mailslot\n' +
  code.replace(marker, pack(name => readFileSync(file(name))));
writeFileSync(file('mailslot.mjs'), body);
writeFileSync(file('mailslot.sha256.txt'), createHash('sha256').update(body).digest('hex') + '  mailslot.mjs\n');
