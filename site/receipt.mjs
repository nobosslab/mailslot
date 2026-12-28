// Public facts from attempt 5, Dec 24 2026. A keeper, not either new invoice path.
// The BNB receipts and Zcash transaction are separate observations. 1Click reports the link.
import { OURS, RECEIPTS, TOKEN, ASSET, ZEC, payment, forwarded, matchSwap, need, quantity, same } from './records.mjs';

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
function shielded(z,record,height,time,pool) {
  const t = z?.data;
  need(same(t?.txid,record.zcash) && t.blockHeight===height && same(t.blockHash,record.zcashBlockHash) &&
    t.blockTime===time && t.isCanonical===true && t.status==='confirmed' &&
    Number.isSafeInteger(t.confirmations) && t.confirmations>0,'Missing or different confirmed Zcash transaction.');
  need(t.hasIronwood===true && t.ironwoodActions===1 && t.valueBalanceIronwoodZat===pool &&
    t.valueBalanceZat===pool,'Different shielded pool movement.');
  return String(-BigInt(t.valueBalanceIronwoodZat));
}

export function verifyZcash(z) {
  return shielded(z,SAVED,'3711310','1798135834','-1006362');
}

async function bnb({rpc,slotOf}) {
  const read = hash=>rpc('eth_getTransactionReceipt',[hash],RECEIPTS);
  const [chain,slot,paid,sent] = await Promise.all([rpc('eth_chainId',[],RECEIPTS),
    slotOf(SAVED.ua,SAVED.backup),read(SAVED.attempt.paidHash),read(SAVED.hash)]);
  need(paid && sent,'No receipt available.');
  return {chain,slot,paid,sent};
}

async function comparePart(report,id,fetchFacts,inspect) {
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

// Fetch each source once. Only an amount mismatch from the very same checker and receipts
// qualifies as a rejection. A missing record or an unrelated exception is never a successful test.
export async function check(api,report) {
  const part = (id,read,inspect) => comparePart(report,id,read,inspect);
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


// Attempt 6, Dec 28, 2026. A shop invoice between two Lab wallets.
// Use only the published slot and public records. Receiving an amount in a
// particular wallet is a separate observation, outside this browser check.
export const SHOP = Object.freeze({
  coin:'USDT', amount:'2000000000000000000', slot:'0x793ca14890fa6ad9f8fbd824757d3c30279b36d6',
  start:'141884803', // one block before the payment
  paidBlockHash:'0xae68f79bfa7337cefc9cfea9e32a0dba2c4e8fc7cba68ea599262a982eb2b0ba',
  hash:'0x8df4c7f5dd8b32ecee260cd836ebe42acb39d981268fae384b196831afc9c9a6',
  forwardBlockHash:'0xb0619163bd641b13968eb2f482e28a0a3a28c7c2d7dc6f1766612be223aabcd9',
  gas:'0x679aabfd672ac02f11f33423c7a24e7a0ed8c53a',
  attempt:Object.freeze({
    paidHash:'0x9ff7d36669f08353c9d958dc6e2100fad5648b49d17ce23ad52fff39b2da1012',
    payer:'0x7b8421aa1c8fc5bdb7200168173cf54be4be8e43',
    deposit:'0x5D9f7eFcD5cdad353782673E4B36b9af280e9881', quoted:'219101', minimum:'214718',
  }),
  zcash:'ebe7a6a770e357ee0b063f021fdeb16a5b85570a587e8d8a42f2fd7620fe52ec',
  zcashBlockHash:'0000000000796eecedf5ca3d55fc977aed0c6507e8c9492801754eee8058970e',
  near:'RMj7krmS9NAqEYiJKB4MkcM6j6mkCgFjfi3fD3SeRni',
  verification:'QGUJeuj4BUdP5YYR9Z7tk7CZaB3vkAAf6xX1enN2tyw',
});

async function readShop(rpc) {
  const receipt = h=>rpc('eth_getTransactionReceipt',[h],RECEIPTS);
  const header = n=>rpc('eth_getBlockByNumber',['0x'+n.toString(16),false],RECEIPTS);
  const [chain,paid,sent,first,last] = await Promise.all([rpc('eth_chainId',[],RECEIPTS),
    receipt(SHOP.attempt.paidHash),receipt(SHOP.hash),header(141884804),header(141884854)]);
  need(paid && sent && first && last,'Missing receipt or block.');
  return {chain,paid,sent,first,last};
}

export function verifyShopBnb({chain,paid,sent,first,last}) {
  const b=SHOP;
  need(quantity(chain)===56n,'Different BNB network.');
  for (const [r,h,hash,time] of [[paid,first,b.paidBlockHash,1798416116n],[sent,last,b.forwardBlockHash,1798416138n]]) {
    need(same(r?.blockHash,hash) && same(h?.hash,hash) && quantity(h.number)===quantity(r.blockNumber) &&
      quantity(h.timestamp)===time,'Different BNB block or timestamp.');
  }
  const transfer=payment(paid,b,b.attempt.paidHash,quantity(sent.blockNumber));
  need(transfer.block===141884804n && same(transfer.payer,b.attempt.payer) &&
    same(paid.from,b.attempt.payer) && same(paid.to,TOKEN.USDT),'Different payer, token or payment block.');
  const out=forwarded(sent,b);
  need(out.block===141884854n && quantity(sent.gasUsed)===642122n && quantity(sent.effectiveGasPrice)===50000000n &&
    quantity(paid.gasUsed)===46803n && quantity(paid.effectiveGasPrice)===100000000n,'Different forward block or gas cost.');
  return '2 USDT paid at 00:01:56 UTC. The slot forwarded all 2 USDT to the recorded deposit 22 seconds later. The two transactions cost 0.0000367864 BNB in gas.';
}

export function verifyShopStatus(s) {
  const r=s?.quoteResponse?.quoteRequest, q=s?.quoteResponse?.quote, tx=s?.swapDetails;
  const {attempt:a,slot,amount,hash,zcash}=SHOP;
  need(s?.status==='SUCCESS' && r && q && tx && r.dry===false && r.swapType==='EXACT_INPUT',
    'Missing or incomplete 1Click report.');
  need(r.originAsset===ASSET.USDT && r.destinationAsset===ZEC && r.amount===amount && q.amountIn===amount &&
    same(r.refundTo,slot) && same(q.depositAddress,a.deposit) && q.amountOut===a.quoted && q.minAmountOut===a.minimum &&
    tx.depositedAmount===amount && tx.amountIn===amount && tx.refundedAmount==='0' && tx.amountOut==='219116' &&
    Array.isArray(tx.nearTxHashes) && tx.nearTxHashes.at(-1)===SHOP.near &&
    q.withdrawFee==='32000' && tx.withdrawFee===q.withdrawFee &&
    tx.originChainTxHashes?.length===1 && same(tx.originChainTxHashes[0]?.hash,hash) &&
    tx.destinationChainTxHashes?.length===1 && same(tx.destinationChainTxHashes[0]?.hash,zcash),
    'The swap amount, deposit, quote or transaction link differs.');
  return '1Click links the forward to this Zcash transaction and reports 0.00219116 ZEC. The slot required at least 0.00214718 ZEC.';
}

export function verifyShopZcash(z) {
  shielded(z,SHOP,'3722526','1798416224','-231116');
  return 'ZecBlock shows 0.00231116 ZEC entering the shielded pool in block 3,722,526 at 00:03:44 UTC. BNB Chain and 1Click show the intended destination address. The pool movement alone cannot show who received the money.';
}

async function readBridge(hash) {
  const response=await fetch('https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash='+hash,
    {cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw Error('Bridge lookup unavailable.');
  return response.json();
}

// Compare the same named withdrawal on three public records. Values are in zats.
// Never use a pool movement alone to conclude which private wallet got paid.
export function verifyShopFees([status,zec,bridge]) {
  verifyShopStatus(status);
  verifyShopZcash(zec);
  const a=bridge?.transfers?.[0], meta=a?.utxo_meta, final=a?.finalised;
  const target=status.quoteResponse.quoteRequest.recipient;
  need(Array.isArray(bridge?.transfers) && bridge.transfers.length===1 && a?.status==='Settled' &&
    a.origin_chain==='Near' && a.destination_chain==='Zcash' && a.sender==='near:intents.near' &&
    a.token_id==='near:zec.omft.near' && typeof target==='string' && target.startsWith('u1') &&
    a.recipient==='zcash:'+target && a.initialised?.transaction_hash===SHOP.near &&
    a.verified?.transaction_hash===SHOP.verification && final?.transaction_hash===SHOP.zcash &&
    final.details?.block_hash===SHOP.zcashBlockHash && final.details.block_height===3722526 &&
    a.utxo_winning_tx_hash===SHOP.zcash && meta?.pending_sign_id===SHOP.zcash &&
    meta.chain==='Zcash', 'Different or missing bridge withdrawal.');
  let cap;
  try { cap=JSON.parse(a.msg).MaxGasFee; } catch {}
  need(a.amount==='251116' && cap==='22000' && a.fee==='0' && a.native_fee==='0' &&
    meta.protocol_fee==='0' && meta.relayer_fee==='10000' && zec.data.feeZat==='10000',
    'The withdrawal amount, fee limit or charges differ.');
  const allowance=BigInt(status.swapDetails.withdrawFee), relay=BigInt(meta.relayer_fee);
  const out=BigInt(status.swapDetails.amountOut), gross=BigInt(a.amount), fee=BigInt(zec.data.feeZat);
  const pool=-BigInt(zec.data.valueBalanceZat);
  need(gross-out===allowance && allowance===relay+BigInt(cap) && gross-relay-fee===pool &&
    pool-out===12000n, 'The public fee records do not balance.');
  return 'Of 251,116 zats, 1Click allowed 32,000 for withdrawal. The relayer took 10,000. Zcash used 10,000 of its 22,000 cap. The remaining 231,116 zats entered the pool.';
}

export async function checkShop({rpc,status,zcash,bridge},report) {
  const sale=Promise.resolve().then(()=>status(SHOP.attempt.deposit));
  const zec=Promise.resolve().then(()=>zcash(SHOP.zcash));
  const done=await Promise.all([
    comparePart(report,'bnb',()=>readShop(rpc),verifyShopBnb),
    comparePart(report,'status',()=>sale,verifyShopStatus),
    comparePart(report,'zcash',()=>zec,verifyShopZcash),
    comparePart(report,'bridge',()=>Promise.all([sale,zec,bridge(SHOP.near)]),verifyShopFees),
  ]);
  return done.every(Boolean);
}

export function setupShopReceipt({$,rpc,status,zcash=readZcash,bridge=readBridge}) {
  const button=$('verify-shop'),result=$('shop-result'),summary=$('shop-summary');
  button.addEventListener('click',async()=>{
    if(button.disabled)return;
    button.disabled=true;
    const report=(id,outcome,text)=>{
      const row=$('shop-'+id);
      row.dataset.outcome=outcome;
      row.textContent=text;
    };
    result.hidden=false;
    summary.textContent='Reading public records. No wallet access.';
    summary.dataset.outcome='pending';
    for(const id of ['bnb','status','zcash','bridge'])report(id,'pending','Checking…');
    button.scrollIntoView({block:'start'});
    let ok=false;
    try { ok=await checkShop({rpc,status,zcash,bridge},report); }
    finally {
      summary.dataset.outcome=ok?'match':'incomplete';
      summary.textContent=ok?'Public records match this invoice and its fees. 108 seconds between payment and Zcash blocks.':
        'Check incomplete. Review the rows and retry. A missing response does not mean payment failed.';
      button.disabled=false;
      button.textContent='Check the 2 USDT invoice again';
    }
  });
}
