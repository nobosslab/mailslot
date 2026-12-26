// Activated only by node site/serve.mjs --receive. The gas key never goes to the browser.
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { mainnet, receiver } from './receive.mjs';

function saveNew(path, value) {
    const fd = openSync(path, 'wx', 0o600);
    try { writeFileSync(fd, value + '\n'); fsyncSync(fd); }
    finally { closeSync(fd); }
}
export function localFiles(dir) {
    const key = join(dir, 'gas.key'), last = join(dir, 'forward.json');
    if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
    function privatePath(path, folder = false) {
        const f = lstatSync(path);
        if (!(folder ? f.isDirectory() : f.isFile()) || f.uid !== process.getuid() || (f.mode & 0o077))
            throw Error('Use a private receiver directory and files accessible only to your account.');
    }
    privatePath(dir, true);
    if (!existsSync(key)) {
        if (existsSync(last)) throw Error('Previous forward found but no gas key. Check forward.json and restore gas.key.');
        saveNew(key, generatePrivateKey());
    }
    privatePath(key);
    const account = privateKeyToAccount(readFileSync(key, 'utf8').trim());
    let prior = null;
    if (existsSync(last)) {
        privatePath(last);
        prior = JSON.parse(readFileSync(last, 'utf8'));
        if (!/^0x[0-9a-f]{64}$/i.test(prior.hash) || !/^0x[0-9a-f]{40}$/i.test(prior.slot))
            throw Error('Check the last forward manually. Receipt file incomplete.');
    }
    return { account, prior, record: tx => saveNew(last, JSON.stringify(tx)) };
}

export function endpoint(origin, watch) {
    const token = randomBytes(32).toString('hex');
    const url = origin + '/mailslot/#once=' + token;
    async function handle(req, res) {
        const send = (code, obj) => res.writeHead(code, { 'content-type': 'application/json',
            'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' }).end(JSON.stringify(obj));
        if (req.method !== 'POST' || req.headers.host !== new URL(origin).host || req.headers.origin !== origin ||
            req.headers.authorization !== 'Bearer ' + token || req.headers['content-type'] !== 'application/json')
            return send(403, { error: 'Use the private link from the receiver terminal.' });
        let input = '', message;
        try {
            for await (const part of req) {
                if (input.length + part.length > 4096) return send(413, { error: 'Message too long.' });
                input += part;
            }
            message = JSON.parse(input);
        } catch { return send(400, { error: 'Invalid message.' }); }
        const { action, data } = message || {};
        if (!['preview','arm','cancel','state'].includes(action)) return send(400, { error: 'Unknown action.' });
        try { return send(200, await watch[action](data)); }
        catch {
            // No provider error object or account details escape through this endpoint.
            const status = watch.state();
            return send(409, { error: status.reason || 'Could not change the watch. Check the addresses, the receiver and its latest status.' });
        }
    }
    return { url, handle };
}
export function start(port) {
    if (!process.getuid) throw Error('Use macOS or Linux for the private receiver directory.');
    const files = localFiles(join(homedir(), '.mailslot-receiver'));
    const watch = receiver(mainnet(files), files.prior);
    const api = endpoint('http://127.0.0.1:' + port, watch);
    let lastStep;
    const poll = async () => {
        await watch.tick();
        const { step, hash } = watch.state();
        if (step !== lastStep) console.log('Receiver:', step, hash || '');
        lastStep = step;
    };
    setInterval(() => poll().catch(() => console.error('Check receiver status before trying again.')), 12000).unref();
    console.log('Gas only (BNB Chain, 56):', files.account.address);
    console.log('Private files in ~/.mailslot-receiver. Never share gas.key or the private link.');
    if (files.prior) console.log('Previous attempt. This session can only check the receipt. See docs/receiver.md.');
    return api;
}
