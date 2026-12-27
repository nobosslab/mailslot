// Public facts from attempt 5, Dec 24 2026. A keeper, not either new invoice path.
// The BNB receipts and Zcash transaction are separate observations. 1Click reports the link.
import { OURS, RECEIPTS, payment, forwarded, matchSwap, need, quantity, same } from './records.mjs';

export const SAVED = Object.freeze({
  ...OURS, coin:'USDT',amount:'8091354190617729032',
  start:'141262037', // block immediately before this payment, for the shared transfer check
  paidBlockHash:'0xb970c57b714929aa0f85b06fc70d0432f213190ef5147b300597895dd8491f96',
  hash:'0x5985eb152d94837ade3ade3ffc61e2f6352349755156e0e273eb007b7d10e134',
  forwardBlockHash:'0xd9cb140f3b497abd44058313c02f258920a48dddade5848b15dbbab39a28b290',
  gas:'0xe60be24bfc3f66ff390260506792f7a8ce2e3347',
  attempt:Object.freeze({
    paidHash:'0x39a51f0f75c7c34394863943edf68175376d64b912eba21829b973c2c449030c',
    payer:'0x073c8a225c8cf9d3f9157f5c1a1dbe02407f5720',
    deposit:'0xEFA90d20f95B607658f6890104e4f3F19CaeB537', quoted:'1000523', minimum:'980512',
  }),
  zcash:'c6abd2c027b999b4078ab194f0b55cc8f5c9818d231c5c511212848a762558f9',
  zcashBlockHash:'0000000000b3087fc8b4385ee99cef9e99debf6a1613b9ec0375c4c4722a23a8',
});
export const ROUNDED = '8091354000000000000';

export function verifyBnb({chain,slot,paid,sent}, amount = SAVED.amount) {
  const b = {...SAVED,amount};
  need(quantity(chain)===56n && same(slot,b.slot), 'Check network 56 and the slot.');
  need(same(paid?.blockHash,b.paidBlockHash) && same(sent?.blockHash,b.forwardBlockHash),
    'The BNB block hashes differ from the saved payment.');
  const incoming = payment(paid,b,b.attempt.paidHash,quantity(sent.blockNumber));
  need(same(incoming.payer,b.attempt.payer) && incoming.block===141262038n,'Different token sender or payment block.');
  const out = forwarded(sent,b);
  need(out.block===141262068n && quantity(sent.gasUsed)===478465n && quantity(sent.effectiveGasPrice)===50000000n,
    'Different forward block or gas cost.');
  return {paid:incoming.block,sent:out.block,gas:quantity(sent.gasUsed)*quantity(sent.effectiveGasPrice)};
}
export function verifyStatus(s) {
  need(s?.status==='SUCCESS','1Click does not report a successful swap.');
  const out = matchSwap(s,SAVED);
  need(same(out.zcash,SAVED.zcash) && out.amount==='999362','The reported payout differs from the saved record.');
  return out;
}
export function verifyZcash(z) {
  const t = z?.data;
  need(same(t?.txid,SAVED.zcash) && t.blockHeight==='3711310' && same(t.blockHash,SAVED.zcashBlockHash) &&
    t.blockTime==='1798135834' && t.isCanonical===true && t.status==='confirmed' &&
    Number.isSafeInteger(t.confirmations) && t.confirmations>0,'Missing or different confirmed Zcash transaction.');
  need(t.hasIronwood===true && t.ironwoodActions===1 && t.valueBalanceIronwoodZat==='-1006362' &&
    t.valueBalanceZat==='-1006362','Different shielded pool movement.');
  return String(-BigInt(t.valueBalanceIronwoodZat));
}

async function bnb({rpc,slotOf}) {
  const read = hash=>rpc('eth_getTransactionReceipt',[hash],RECEIPTS);
  const [chain,slot,paid,sent] = await Promise.all([rpc('eth_chainId',[],RECEIPTS),
    slotOf(SAVED.ua,SAVED.backup),read(SAVED.attempt.paidHash),read(SAVED.hash)]);
  need(paid && sent,'No receipt available.');
  return {chain,slot,paid,sent};
}

// Fetch each source once. Only an amount mismatch from the very same checker and receipts
// qualifies as a rejection. A missing record or an unrelated exception is never a successful test.
export async function check(api,report) {
  async function part(id,fetchFacts,inspect) {
    let facts;
    try { facts = await fetchFacts(); }
    catch {
      report(id,'unavailable','Could not read this source. Retry or open the linked record.');
      return false;
    }
    try { report(id,'match',inspect(facts)); return true; }
    catch (e) {
      report(id,'mismatch',e.message || 'Different or incomplete data.');
      return false;
    }
  }
  async function both() {
    let receipts;
    const ok = await part('bnb',()=>bnb(api),facts=>{
      receipts=facts;
      const r=verifyBnb(facts);
      return 'Both receipts match. Block '+r.paid+' paid the slot 8.091354190617729032 USDT. Block '+r.sent+
        ' moved it all to the signed deposit. The slot event records a 0.00980512 ZEC minimum.';
    });
    if (!ok) {
      report('control','skipped','Check the real payment first.');
      return false;
    }
    try { verifyBnb(receipts,ROUNDED); }
    catch (e) {
      if (e.code==='TRANSFER_AMOUNT') {
        const delta=(BigInt(SAVED.amount)-BigInt(ROUNDED)).toLocaleString('en-US');
        report('control','rejected','Rejected as expected. The same transfer exceeds 8.091354 USDT by '+delta+' token units (18 decimals).');
        return true;
      }
    }
    report('control','mismatch','The comparison did not reject the changed amount as expected.');
    return false;
  }
  const done=await Promise.all([
    both(),
    part('status',()=>api.status(SAVED.attempt.deposit),s=>{
      verifyStatus(s);
      return '1Click links that deposit and forward to this Zcash transaction and reports 0.00999362 ZEC.';
    }),
    part('zcash',()=>api.zcash(SAVED.zcash),z=>{
      verifyZcash(z);
      return 'ZecBlock reports block 3711310 confirmed. One Ironwood action, 0.01006362 ZEC net into the shielded pool.';
    }),
  ]);
  return done.every(Boolean);
}

async function readZcash(hash) {
  const response=await fetch('https://api.zecblock.com/v1/transactions/'+hash,
    {cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error('Zcash lookup unavailable.');
  return response.json();
}

export function setupReceipt({$,rpc,slotOf,status,zcash=readZcash}) {
  const button = $('verify-receipt'), result = $('verify-result'), summary = $('verify-summary');
  button.addEventListener('click',async()=>{
    if (button.disabled) return;
    button.disabled = true;
    function report(id,outcome,text) {
      const row = $('verify-'+id);
      row.dataset.outcome = outcome;
      row.textContent = text;
    }
    result.hidden=false;
    summary.textContent='Reading public records. No wallet access.';
    summary.dataset.outcome='pending';
    for (const id of ['bnb','control','status','zcash']) report(id,'pending','Checking…');
    result.scrollIntoView({block:'nearest'});
    let ok=false;
    try { ok=await check({rpc,slotOf,status,zcash},report); }
    finally {
      summary.dataset.outcome=ok?'match':'incomplete';
      summary.textContent=ok?'Public records match. The rounded invoice fails.':
        'Check incomplete. Review the rows and retry. A missing response does not mean payment failed.';
      button.disabled=false;
      button.textContent='Check these records again';
    }
  });
}
