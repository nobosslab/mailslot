import { encodeAbiParameters, getContractAddress, concatHex, toHex, isAddress, getAddress } from 'viem';
import { blake2b } from '@noble/hashes/blake2';

const FACTORY = '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7'; // v2, Dec 22. v1 was 0xb78c046421307cb799e809eaa98ef7708bb801d1
const IMPLEMENTATION = '0x0678bcd89Fe14537CCC18648B70a780AfC5499D7'; // what every slot is a clone of, MailslotFactory.implementation()
const ZERO = '0x0000000000000000000000000000000000000000';

// The slot of the first screen (attempts 4 and 5). The address and the backup are public: they are in the call data of
// 0xd80dcad7f7fbd567a5d32bcb8553074c9f3a4a5eeb1a08d85b658225456e5b96, and the USDT of 0x39a51f0f... went to this slot.
const OURS = { ua: 'u17qjvajj92xxqpysr5z0prngalesetqe9mw8yc8zgphsxc3fulmemqqtndw337cuwdckuke8gtpwj6pz8lsrjymmywjvwtwvlguwkm2f850k5r77xjlm74vegmmv6mdasqgdmvcv0jx93u7mc4sngy04787z067f86h99sqhhyc4z7ztf', backup: '0x1342bb5C65DeC9585db87cc9571cc8b3E6dBb9D6', slot: '0x228Ad8306884C4fE019DcAb68827F283B8909672' };

const factoryAbi = [{ type: 'function', name: 'slotOf', stateMutability: 'view', inputs: [{ name: 'zcashAddress', type: 'string' }, { name: 'backup', type: 'address' }], outputs: [{ name: '', type: 'address' }] }];
const quoteFields = [['amount', 'uint256'], ['amountOut', 'uint256'], ['minAmountOut', 'uint256'], ['refundFee', 'uint256'], ['withdrawFee', 'uint256'], ['slippageBps', 'uint256'], ['timeEstimate', 'uint256'], ['depositAddress', 'address'], ['amountInFormatted', 'string'], ['amountInUsd', 'string'], ['amountOutFormatted', 'string'], ['amountOutUsd', 'string'], ['deadline', 'string'], ['timeWhenInactive', 'string'], ['timestamp', 'string'], ['r', 'bytes32'], ['s', 'bytes32']];
const errNames = ['NotShielded', 'Stale', 'BadPrice', 'BadAmount', 'AlreadyUsed', 'NotSigned', 'BadCharacter', 'UnknownToken', 'NotBackup', 'TransferFailed', 'ETHTransferFailed'];
const forwardAbi = [
  { type: 'function', name: 'openAndForward', stateMutability: 'nonpayable', inputs: [{ name: 'zcashAddress', type: 'string' }, { name: 'backup', type: 'address' }, { name: 'token', type: 'address' }, { name: 'q', type: 'tuple', components: quoteFields.map(([name, type]) => ({ name, type })) }], outputs: [{ name: 'slot', type: 'address' }] },
  ...errNames.map((name) => ({ type: 'error', name, inputs: [] })),
];

// The factory's answer comes through one public node, and people pay to it. So the page works the address out itself too:
// CREATE2 over solady's clone, whose arguments are the u1 address and the backup (the formula of test/ReviewV2.t.sol).
function computeAddress(ua, backup) {
  const args = encodeAbiParameters([{ type: 'string' }, { type: 'address' }], [ua, backup]);
  const bytecode = concatHex(['0x61', toHex(0x2d + (args.length - 2) / 2, { size: 2 }), '0x3d81600a3d39f3363d3d373d3d3d363d73', IMPLEMENTATION, '0x5af43d82803e903d91602b57fd5bf3', args]);
  return getContractAddress({ opcode: 'CREATE2', from: FACTORY, salt: toHex(0, { size: 32 }), bytecode });
}

// ---------- validation ----------
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32mOk(s) {
  const p = s.lastIndexOf('1');
  const hrp = s.slice(0, p);
  const data = [...s.slice(p + 1)].map((c) => CHARSET.indexOf(c));
  if (data.some((d) => d < 0)) return false;
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let c = 1;
  for (const x of [...[...hrp].map((ch) => ch.charCodeAt(0) >> 5), 0, ...[...hrp].map((ch) => ch.charCodeAt(0) & 31), ...data]) {
    const b = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ x;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) c ^= G[i];
  }
  return c >>> 0 === 0x2bc830a3;
}
function checkUa(raw) {
  const s = raw.replace(/\s+/g, '').toLowerCase();
  if (!s) return { err: 'Paste a unified address. It starts with u1.' };
  if (/^t[13m]/.test(s) || s.startsWith('tex1')) return { err: 'This is a transparent address (t...). Everything sent to it is public. Use a shielded unified address, u1...' };
  if (s.startsWith('zs1')) return { err: 'This is a Sapling address (zs1...). Mailslot takes unified addresses only. Your wallet can show one, it starts with u1.' };
  if (s.startsWith('utest1')) return { err: 'This is a testnet address. Mailslot runs on mainnet: u1...' };
  if (!s.startsWith('u1')) return { err: 'A unified Zcash address starts with u1.' };
  if (!/^[a-z0-9]+$/.test(s)) return { err: 'Only letters and digits are allowed.' };
  if (s.length < 100) return { err: `Too short: ${s.length} characters. A unified address has at least 100.` };
  if (s.length > 1000) return { err: `Too long: ${s.length} characters.` };
  if (!bech32mOk(s)) return { err: 'The checksum does not match. Check for a typo or a missing part.' };
  return { ua: s };
}
// Which receivers a unified address holds (ZIP 316): bech32m data, F4Jumble undone, then type-length-value items.
function uaItems(ua) {
  const p = ua.lastIndexOf('1');
  const words = [...ua.slice(p + 1, -6)].map((c) => CHARSET.indexOf(c));
  const bytes = []; let acc = 0; let bits = 0;
  for (const w of words) { acc = (acc << 5) | w; bits += 5; if (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 255); } }
  const m = Uint8Array.from(bytes);
  const lL = Math.min(64, m.length >> 1); const lR = m.length - lL;
  const pers = (tag, i, j = -1) => { const b = new Uint8Array(16); b.set(new TextEncoder().encode(tag)); b[13] = i; if (j >= 0) { b[14] = j & 255; b[15] = j >> 8; } return b; };
  const H = (i, u) => blake2b(u, { dkLen: lL, personalization: pers('UA_F4Jumble_H', i) });
  const G = (i, u) => { const out = new Uint8Array(lR); for (let j = 0; j * 64 < lR; j++) out.set(blake2b(u, { dkLen: 64, personalization: pers('UA_F4Jumble_G', i, j) }).slice(0, lR - j * 64), j * 64); return out; };
  const xor = (a, b) => a.map((v, k) => v ^ b[k]);
  const y = xor(m.slice(0, lL), H(1, m.slice(lL)));
  const x = xor(m.slice(lL), G(1, y));
  const a = xor(y, H(0, x));
  const raw = Uint8Array.from([...a, ...xor(x, G(0, a))]);
  const pad = raw.slice(-16);
  if (pad[0] !== 0x75 || pad.slice(1).some((v) => v)) return null; // must end in "u" and zeros
  const names = { 0: 'transparent', 1: 'transparent', 2: 'Sapling', 3: 'Orchard' };
  const found = [];
  for (let k = 0; k < raw.length - 16;) {
    const t = raw[k]; const len = raw[k + 1];
    if (t >= 0xfd || len >= 0xfd) break; // receivers we know have small codes and lengths
    found.push({ name: names[t] || `type ${t}`, hex: toHex(raw.slice(k + 2, k + 2 + len)) }); k += 2 + len;
  }
  return found;
}
const uaReceivers = (ua) => uaItems(ua)?.map((r) => r.name) ?? null;
// The same address, or one that shares a receiver with it: anybody who sees both can tell they belong together.
const linked = (a, b) => a === b || (uaItems(a) ?? []).some((x) => uaItems(b)?.some((y) => y.hex === x.hex));
function checkBackup(raw) {
  const s = raw.trim();
  if (!s) return { backup: ZERO, note: 'You can leave it empty. But without a backup, money in the slot can never leave it if 1Click stops working. Nobody can help then, not even us.', warn: 'This slot has no backup. If 1Click ever stops working, money in it can never leave it. Nobody can help, not even us.' };
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return { err: 'A BNB address is 0x followed by 40 hex characters.' };
  if (!isAddress(s)) return { err: 'The upper and lower case letters do not match the address checksum. Check for a typo.' };
  if (s.toLowerCase() === ZERO) return { backup: ZERO, warn: 'The zero address means no backup: no way out if 1Click stops working.' };
  return { backup: getAddress(s) };
}
export { FACTORY, ZERO, OURS, factoryAbi, forwardAbi, computeAddress, uaItems, uaReceivers, linked, checkUa, checkBackup };
