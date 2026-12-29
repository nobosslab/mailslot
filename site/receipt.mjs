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
  try { report(id,'match',await inspect(facts)); return true; }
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
  ua:'u14ge5mznr48tz36fhlhcjdn8vdlhy4f2xp872hwua4mfqcflj6qm4tarqq6ga22k0rfcrrk7tjtnj2pffkcqu5vnskwf5c43grtwp6444ymss2uephx7wgg0y9z7dz9haxfqs769yv4du0tfyv3dzveruadlymgna7fcqtpjmrv8wvane',
  paidBlock:141884804, sentBlock:141884854, paidAt:1798416116, sentAt:1798416138,
  paidGas:46803, paidPrice:100000000,
  sentGas:642122, sentPrice:50000000, zecHeight:3722526, zecAt:1798416224,
  outcome:'219116', gross:'251116', network:'10000', pool:'231116', remainder:'12000',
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

// Attempt 7, Dec 28, 2026. A second pair of roles played by the Lab.
// The receiver had permission for one forward. Records establish value, order
// and timing. Who clicked and who saw the shielded credit are local observations.
export const AUTO = Object.freeze({
  coin:'USDT', amount:'5000000000000000000', slot:'0x9cbfA83BF2c75E1BA02453Aa06faB9C92EF49224',
  start:'142074447',
  ua:'u1nrk6wnltx6n5a37hqz70crrjzcm7dt0fsv9wz2372pqy4rkeljn2waw0p86jthuz36s7my23wp0waah70qq9effc4dejgkhcxd8w2669jcdgpd9uer5pz3qup49jktan0f4v6vmhrfjpe9l4l733j24jx8saknew773jpl7j4q32rq63',
  paidBlock:142074448, sentBlock:142074480, paidAt:1798501632, sentAt:1798501647,
  paidGas:46803, paidPrice:100000000,
  sentGas:637153, sentPrice:100000000, zecHeight:3725944, zecAt:1798501743,
  outcome:'573447', gross:'605447', network:'15000', pool:'580447', remainder:'7000',
  paidBlockHash:'0xef8f15b9a645b7cfd4b6cd8c0abd79f07e75af575d87733a93604a9ee63816e0',
  hash:'0xa501433e24c9bf26f4d942443cf2a507e47d5ef62b66b28cb6e85cb26b1baae6',
  forwardBlockHash:'0x1c16aa6b41abbf9a3d18d2e4f8932fe94802762464138f310a5c99dd6fac8af7',
  gas:'0x745925196178e711B8f6C6E3DF38871851FdFACe',
  attempt:Object.freeze({
    paidHash:'0xb2c1cba731f5e9cbf3955420cd9a7ce6d618172b1a24c56836c7f1e2f10eddbb',
    payer:'0x7b8421aa1c8fc5bdb7200168173cf54be4be8e43',
    deposit:'0x41DD065997C467152737F308458B977Ca0769A93', quoted:'573312', minimum:'567578',
  }),
  zcash:'16d2b95874cc8e58986d30b43d9e470747b94e184676972980ba83a41c38aa93',
  zcashBlockHash:'0000000000c58ebf9cbabf15c62d4ed7706a75fe1b403a75b80a95e5e0d43def',
  near:'AU3KAcA8tUEjLBvNcRYqDNcKkajwy2rQsajr7Qkh62Ef',
  verification:'Ddy2HAt3ycXXf4rA7VAmk91WinNZL1kAGe5MQJKcbddk',
});

// Public chain and swap records only. The seller confirms any credit separately.
export const OUTSIDE = Object.freeze({
  coin:"USDT",
  amount:"2000000000000000000",
  slot:"0xb11DFF01f4596aA9335cc21Cfb5761349Bd1E0f4",
  start:"142196060",
  paidBlock:142196061,
  sentBlock:142196099,
  paidAt:1798556412,
  sentAt:1798556429,
  paidGas:51603,
  paidPrice:50000000,
  sentGas:638166,
  sentPrice:100000000,
  zecHeight:3728138,
  zecAt:1798556511,
  outcome:"204465",
  gross:"236465",
  network:"15000",
  pool:"211465",
  remainder:"7000",
  paidBlockHash:"0x9678f668859c274903a405ef199936b80169f5a8060d4c684544b561eec5a0bd",
  hash:"0xfab86183dccb5561ec4f5ce5a1ad1b5d060c6b8790ccede8ee22879e40b1b798",
  forwardBlockHash:"0x4aaf836bf4893a797c33a8b3ee530dcd2a5d8d6d6c54cdfea5785f23947f6bba",
  gas:"0xb6289d537db53b2fe97832e0550351dd8708a246",
  attempt:Object.freeze({"deposit":"0x7Ef5e9807a268B6C1a7f680750B4D7c047d936fA","quoted":"204457","minimum":"202412","paidHash":"0x59fbde4f0a1301c8455b6cc9aa318fb80cd40c9a48e4b9e9026d270ab885b3c7","payer":"0x8b784a12a7B09DE8b730b51a2ba07faBc9a5F000"}),
  zcash:"030e5dabb315a1cd840d450be4c0118cae0f0446034503bd1619771c7fe3126c",
  zcashBlockHash:"00000000004be5cb632ea0aa1d6f11b6d21a9b177a081ff6e0365badf744c349",
  near:"5kdDttyXUNXoaVByHpVB6tLgzSPQaUTZ5QQfX6aomBQJ",
  verification:"5qjkUGE7dduzMkm56W7ct4PQesMab4XPfJPjr89ZViA8",
  uaSha256:"c2a10c374be830937a58775467b929ed1bee9bb525e90ddb997cd539cefe882f",
});

const utc = seconds=>new Date(seconds*1000).toISOString().slice(11,19)+' UTC';
const zecAmount = zats=>'0.'+zats.padStart(8,'0')+' ZEC';
const commas = n=>Number(n).toLocaleString('en-US');
const label = b=>String(BigInt(b.amount)/10n**18n)+' USDT';

async function readShop(rpc,b) {
  const receipt = h=>rpc('eth_getTransactionReceipt',[h],RECEIPTS);
  const header = n=>rpc('eth_getBlockByNumber',['0x'+n.toString(16),false],RECEIPTS);
  const [chain,paid,sent,first,last] = await Promise.all([rpc('eth_chainId',[],RECEIPTS),
    receipt(b.attempt.paidHash),receipt(b.hash),header(b.paidBlock),header(b.sentBlock)]);
  need(paid && sent && first && last,'Missing receipt or block.');
  return {chain,paid,sent,first,last};
}

export function verifyShopBnb({chain,paid,sent,first,last},b=SHOP) {
  need(quantity(chain)===56n,'Different BNB network.');
  for (const [r,h,hash,time] of [[paid,first,b.paidBlockHash,b.paidAt],[sent,last,b.forwardBlockHash,b.sentAt]]) {
    need(same(r?.blockHash,hash) && same(h?.hash,hash) && quantity(h.number)===quantity(r.blockNumber) &&
      quantity(h.timestamp)===BigInt(time),'Different BNB block or timestamp.');
  }
  const transfer=payment(paid,b,b.attempt.paidHash,quantity(sent.blockNumber));
  need(transfer.block===BigInt(b.paidBlock) && same(transfer.payer,b.attempt.payer) &&
    same(paid.from,b.attempt.payer) && same(paid.to,TOKEN.USDT),'Different payer, token or payment block.');
  const out=forwarded(sent,b);
  need(out.block===BigInt(b.sentBlock) && quantity(sent.gasUsed)===BigInt(b.sentGas) &&
    quantity(sent.effectiveGasPrice)===BigInt(b.sentPrice) && quantity(paid.gasUsed)===BigInt(b.paidGas) &&
    quantity(paid.effectiveGasPrice)===BigInt(b.paidPrice),'Different forward block or gas cost.');
  const gas=[paid,sent].reduce((n,r)=>n+quantity(r.gasUsed)*quantity(r.effectiveGasPrice),0n);
  const fee='0.'+gas.toString().padStart(18,'0').replace(/0+$/,'');
  return label(b)+' paid at '+utc(b.paidAt)+'. The slot forwarded all '+label(b)+' to the recorded deposit '+
    (b.sentAt-b.paidAt)+' seconds later. The two transactions cost '+fee+' BNB in gas.';
}

export function verifyShopStatus(s,b=SHOP) {
  const r=s?.quoteResponse?.quoteRequest, q=s?.quoteResponse?.quote, tx=s?.swapDetails;
  const {attempt:a,slot,amount,hash,zcash}=b;
  need(s?.status==='SUCCESS' && r && q && tx && r.dry===false && r.swapType==='EXACT_INPUT',
    'Missing or incomplete 1Click report.');
  need(r.originAsset===ASSET.USDT && r.destinationAsset===ZEC && r.amount===amount && q.amountIn===amount &&
    same(r.refundTo,slot) && typeof b.ua==='string' && r.recipient===b.ua && same(q.depositAddress,a.deposit) && q.amountOut===a.quoted &&
    q.minAmountOut===a.minimum && tx.depositedAmount===amount && tx.amountIn===amount &&
    tx.refundedAmount==='0' && tx.amountOut===b.outcome &&
    Array.isArray(tx.nearTxHashes) && tx.nearTxHashes.at(-1)===b.near &&
    q.withdrawFee==='32000' && tx.withdrawFee===q.withdrawFee &&
    tx.originChainTxHashes?.length===1 && same(tx.originChainTxHashes[0]?.hash,hash) &&
    tx.destinationChainTxHashes?.length===1 && same(tx.destinationChainTxHashes[0]?.hash,zcash),
    'The swap amount, address, quote or transaction link differs.');
  return '1Click links the forward to this Zcash transaction and reports '+zecAmount(b.outcome)+
    '. This quote promised at least '+zecAmount(a.minimum)+'.';
}

export function verifyShopZcash(z,b=SHOP) {
  shielded(z,b,String(b.zecHeight),String(b.zecAt),'-'+b.pool);
  return 'ZecBlock shows '+zecAmount(b.pool)+' entering the shielded pool in block '+
    commas(b.zecHeight)+' at '+utc(b.zecAt)+'. BNB Chain and 1Click show the intended destination address. '+
    'The pool movement alone cannot show who received the money.';
}

async function readBridge(hash) {
  const response=await fetch('https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash='+hash,
    {cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw Error('Bridge lookup unavailable.');
  return response.json();
}

// Compare the same named withdrawal on three public records. Values are in zats.
// Never use a pool movement alone to conclude which private wallet got paid.
export function verifyShopFees([status,zec,bridge],b=SHOP) {
  verifyShopStatus(status,b);
  verifyShopZcash(zec,b);
  const a=bridge?.transfers?.[0], meta=a?.utxo_meta, final=a?.finalised;
  need(Array.isArray(bridge?.transfers) && bridge.transfers.length===1 && a?.status==='Settled' &&
    a.origin_chain==='Near' && a.destination_chain==='Zcash' && a.sender==='near:intents.near' &&
    a.token_id==='near:zec.omft.near' && a.recipient==='zcash:'+b.ua &&
    a.initialised?.transaction_hash===b.near && a.verified?.transaction_hash===b.verification &&
    final?.transaction_hash===b.zcash && final.details?.block_hash===b.zcashBlockHash &&
    final.details.block_height===b.zecHeight && a.utxo_winning_tx_hash===b.zcash &&
    meta?.pending_sign_id===b.zcash && meta.chain==='Zcash','Different or missing bridge withdrawal.');
  let cap;
  try { cap=JSON.parse(a.msg).MaxGasFee; } catch {}
  need(a.amount===b.gross && cap==='22000' && a.fee==='0' && a.native_fee==='0' &&
    meta.protocol_fee==='0' && meta.relayer_fee==='10000' && zec.data.feeZat===b.network,
    'The withdrawal amount, fee limit or charges differ.');
  const allowance=BigInt(status.swapDetails.withdrawFee), relay=BigInt(meta.relayer_fee);
  const out=BigInt(status.swapDetails.amountOut), gross=BigInt(a.amount), fee=BigInt(zec.data.feeZat);
  const pool=-BigInt(zec.data.valueBalanceZat);
  need(gross-out===allowance && allowance===relay+BigInt(cap) && gross-relay-fee===pool &&
    pool-out===BigInt(b.remainder), 'The public fee records do not balance.');
  return 'Of '+commas(gross)+' zats, 1Click allowed 32,000 for withdrawal. The relayer took 10,000. '+
    'Zcash used '+commas(fee)+' of its 22,000 cap. The remaining '+commas(pool)+' zats entered the pool.';
}

// Check the public destination without distributing another copy of the receiving
// address. A digest does not make an address on BNB Chain private.
async function destination(s,b) {
  if (!b.uaSha256) return b;
  const ua=s?.quoteResponse?.quoteRequest?.recipient;
  need(typeof ua==='string' && /^u1[a-z0-9]{98,998}$/.test(ua),'Missing Zcash address in the swap report.');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ua));
  const digest=Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
  need(digest===b.uaSha256,'Different Zcash address in the swap report.');
  return {...b,ua};
}

export async function checkShop({rpc,status,zcash,bridge},report,b=SHOP) {
  const sale=Promise.resolve().then(()=>status(b.attempt.deposit));
  const zec=Promise.resolve().then(()=>zcash(b.zcash));
  const done=await Promise.all([
    comparePart(report,'bnb',()=>readShop(rpc,b),r=>verifyShopBnb(r,b)),
    comparePart(report,'status',()=>sale,async r=>verifyShopStatus(r,await destination(r,b))),
    comparePart(report,'zcash',()=>zec,r=>verifyShopZcash(r,b)),
    comparePart(report,'bridge',()=>Promise.all([sale,zec,bridge(b.near)]),async r=>verifyShopFees(r,await destination(r[0],b))),
  ]);
  return done.every(Boolean);
}

export function setupShopReceipt({$,rpc,status,zcash=readZcash,bridge=readBridge},b=SHOP) {
  const name=b===AUTO?'auto':b===OUTSIDE?'outside':'shop';
  const button=$('verify-'+name),result=$(name+'-result'),summary=$(name+'-summary');
  button.addEventListener('click',async()=>{
    if(button.disabled)return;
    button.disabled=true;
    const report=(id,outcome,text)=>{
      const row=$(name+'-'+id);
      row.dataset.outcome=outcome;
      row.textContent=text;
    };
    result.hidden=false;
    summary.textContent='Reading public records. No wallet access.';
    summary.dataset.outcome='pending';
    for(const id of ['bnb','status','zcash','bridge'])report(id,'pending','Checking…');
    button.scrollIntoView({block:'start'});
    let ok=false;
    try { ok=await checkShop({rpc,status,zcash,bridge},report,b); }
    finally {
      summary.dataset.outcome=ok?'match':'incomplete';
      summary.textContent=ok?'Public records match this invoice and its fees. '+(b.zecAt-b.paidAt)+
        ' seconds between payment and Zcash blocks.':
        'Check incomplete. Review the rows and retry. A missing response does not mean payment failed.';
      button.disabled=false;
      button.textContent=b===OUTSIDE?'Check the report payment again':'Check the '+label(b)+' invoice again';
    }
  });
}
