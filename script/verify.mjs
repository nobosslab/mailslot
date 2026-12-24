// Source verification on Sourcify (BNB Chain, 56) for the v2 factory and the slot contract it created.
//   node script/verify.mjs          checks only, sends nothing: the sources on disk are the ones the build used, and the
//                                   build is byte for byte what runs on BNB Chain
//   node script/verify.mjs input F  the same checks, then writes what would be sent into the file F
//   node script/verify.mjs submit   the same checks, then hands the sources to Sourcify, which makes them public, and waits
// Needs out/ (npx forge build). The page's "Source" line asks Sourcify itself, so nothing has to be edited afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { keccak256, toHex } from 'viem';
const root = new URL('../', import.meta.url); const RPC = process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com';
const SOURCIFY = 'https://sourcify.dev/server/v2/';
const FACTORY = '0xca1129d38742fa3c7fca4a8ef8d69be74bea05b7';
const CREATED_IN = '0x11b6c848304e5cc65f9c56a841a4814dc196f5aaae8e543c34ccc328a0113aa6';
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const rpc = async (method, params) => { const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
const state = async (address) => (await (await fetch(`${SOURCIFY}contract/56/${address}`)).json()).match ?? 'not verified';

const implementation = `0x${(await rpc('eth_call', [{ to: FACTORY, data: '0x5c60da1b' }, 'latest'])).slice(26)}`; // implementation()
const jobs = [{ name: 'MailslotFactory', address: FACTORY, creationTransactionHash: CREATED_IN }, { name: 'Mailslot', address: implementation }];
for (const job of jobs) {
  const a = JSON.parse(read(`out/Mailslot.sol/${job.name}.json`)); const m = a.metadata;
  // The compiler's own metadata names every source it used, with its hash, and every setting.
  const sources = {};
  for (const [path, s] of Object.entries(m.sources)) {
    sources[path] = { content: read(path) };
    if (keccak256(toHex(sources[path].content)) !== s.keccak256) throw new Error(`${path} changed since the build, run npx forge build`);
  }
  const { compilationTarget, ...settings } = m.settings;
  job.body = { stdJsonInput: { language: m.language, sources, settings: { ...settings, outputSelection: { '*': { '*': ['abi', 'metadata', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } } }, compilerVersion: m.compiler.version, contractIdentifier: `src/Mailslot.sol:${job.name}`, ...(job.creationTransactionHash ? { creationTransactionHash: job.creationTransactionHash } : {}) };
  // The factory keeps the implementation's address as an immutable: zeros in the build, filled in on chain.
  let built = a.deployedBytecode.object.slice(2);
  for (const { start, length } of Object.values(a.deployedBytecode.immutableReferences ?? {}).flat()) built = built.slice(0, start * 2) + implementation.slice(2).padStart(length * 2, '0') + built.slice((start + length) * 2);
  const same = `0x${built}` === await rpc('eth_getCode', [job.address, 'latest']);
  console.log(`${job.name} ${job.address}: ${Object.keys(sources).length} sources, solc ${m.compiler.version}, ${same ? 'same bytecode as on BNB Chain' : 'DIFFERENT bytecode'}, Sourcify now: ${await state(job.address)}`);
  if (!same) process.exit(1);
}
if (process.argv[2] === 'input') { writeFileSync(process.argv[3], JSON.stringify(jobs.map((j) => j.body))); process.exit(); } // what would be sent, into a file
if (process.argv[2] !== 'submit') { console.log('Nothing was sent. To publish the sources on Sourcify: node script/verify.mjs submit'); process.exit(); }
let failed = false;
for (const job of jobs) {
  const r = await fetch(`${SOURCIFY}verify/56/${job.address}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job.body) }); const j = await r.json();
  if (!j.verificationId) { console.log(job.name, r.status, j.customCode, j.message); failed ||= j.customCode !== 'already_verified'; continue; }
  let v; do { await new Promise((ok) => setTimeout(ok, 3000)); v = await (await fetch(`${SOURCIFY}verify/${j.verificationId}`)).json(); } while (!v.isJobCompleted);
  console.log(job.name, v.contract?.match ?? 'no match', v.error?.message ?? '', `https://repo.sourcify.dev/56/${job.address}`); failed ||= !v.contract?.match;
}
process.exit(failed ? 1 : 0);
