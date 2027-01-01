// No network, signer, third-party packages or captured swap response.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {sample} from './saved-fixture.mjs';
import {RECEIPTS} from './records.mjs';
const read = f=>readFileSync(new URL(f,import.meta.url),'utf8');

test('a read-only check on its own page, linked from the invoice and payment log',()=>{
  const html=read('checks.html');
  for(const id of ['verify-receipt','verify-bnb','verify-control','verify-status','verify-zcash','verify-result'])
    assert.ok(html.includes('id="'+id+'"'),'missing '+id);
  assert.ok(html.includes('href="./#verify"'));
  assert.ok(read('index.html').includes('href="checks.html#rounding"'));
  assert.ok(read('proof.html').includes('checks.html#rounding'));
  assert.ok(html.includes('id="try-ours"'),'keep the separate quote check');
  assert.match(html,/0\.00007 ZEC/);
  assert.ok(!html.includes('unsafe-inline'));
  const check=read('receipt.mjs');
  for(const s of ['eth_send','eth_requestAccounts','localStorage','/run','/quote','window.ethereum','saved-fixture'])
    assert.ok(!check.includes(s),s);
});

test('same receipt, same checker. The unrounded amount matches and the six-place invoice fails on amount',async()=>{
  const {SAVED,ROUNDED,verifyBnb,verifyStatus,verifyZcash}=await import('./receipt.mjs');
  const facts=sample(SAVED);
  assert.equal(SAVED.amount,'8091354190617729032');
  assert.equal(ROUNDED,'8091354000000000000');
  assert.equal(BigInt(SAVED.amount)-BigInt(ROUNDED),190617729032n);
  assert.deepEqual(verifyBnb(facts),{paid:141262038n,sent:141262068n,gas:23923250000000n});
  for(const amount of [ROUNDED,'8091354190617729033','8091354190617729031'])
    assert.throws(()=>verifyBnb(facts,amount),e=>e.code==='TRANSFER_AMOUNT');
  assert.equal(verifyStatus(facts.status).zcash,SAVED.zcash);
  assert.equal(verifyZcash(facts.zec),'1006362');
});

test('an unrelated chain, slot, block, payer, forward, token movement, gas charge or event cannot pass',async()=>{
  const {SAVED,verifyBnb}=await import('./receipt.mjs');
  for(const change of [
    f=>f.chain='0x1', f=>f.slot=SAVED.gas, f=>f.paid=null, f=>f.sent=null,
    f=>f.paid.status='0x0',f=>f.sent.status='0x0',f=>f.paid.transactionHash=f.sent.transactionHash,
    f=>f.paid.logs[0].topics[1]=f.paid.logs[0].topics[2],f=>f.paid.logs[0].removed=true,
    f=>f.paid.logs[0].topics[1]=f.sent.logs[0].topics[2],f=>f.sent.logs[0].address=SAVED.slot,
    f=>f.sent.logs[1].address=SAVED.gas,f=>f.sent.logs.splice(0,1),f=>f.sent.logs.pop(),
    f=>f.sent.gasUsed='0x74d02',f=>f.sent.effectiveGasPrice='0x0',f=>f.sent.to=SAVED.slot,
    f=>{f.sent.blockHash=SAVED.paidBlockHash; for(const l of f.sent.logs)l.blockHash=SAVED.paidBlockHash;},
    f=>{f.paid.blockNumber='0x86b7cd7';for(const l of f.paid.logs)l.blockNumber=f.paid.blockNumber;},
  ]){
    const facts=sample(SAVED);change(facts);assert.throws(()=>verifyBnb(facts),String(change));
  }
});

test('provider reports must name the same forward, deposit, payout and destination',async()=>{
  const {SAVED,verifyStatus}=await import('./receipt.mjs');
  for(const change of [
    s=>s.status='FAILED',s=>s.status='REFUNDED',s=>s.quoteResponse.quoteRequest.recipient='u1changed',
    s=>s.quoteResponse.quoteRequest.refundTo=SAVED.gas,s=>s.quoteResponse.quote.depositAddress=SAVED.slot,
    s=>s.swapDetails.amountOut='1006362',s=>s.swapDetails.depositedAmount='8091354000000000000',
    s=>s.swapDetails.originChainTxHashes[0].hash=SAVED.attempt.paidHash,
    s=>s.swapDetails.destinationChainTxHashes[0].hash='0'.repeat(64),
  ]){
    const {status}=sample(SAVED);change(status);assert.throws(()=>verifyStatus(status),String(change));
  }
});

test('a Zcash explorer must return that canonical transaction, block, confirmation and pool movement',async()=>{
  const {SAVED,verifyZcash}=await import('./receipt.mjs');
  for(const change of [{txid:'f'.repeat(64)},{blockHash:'0'.repeat(64)},{blockHeight:'3711311'},{confirmations:0},
    {isCanonical:false},{status:'pending'},{valueBalanceZat:'1006362'},{hasIronwood:false},{ironwoodActions:0},
    {valueBalanceIronwoodZat:'-999362'},{blockTime:'0'}]){
    const {zec}=sample(SAVED);Object.assign(zec.data,change);
    assert.throws(()=>verifyZcash(zec),JSON.stringify(change));
  }
});

function mock(b, f, calls=[]) {
  return {
    slotOf:async(ua,backup)=>{assert.equal(ua,b.ua);assert.equal(backup,b.backup);calls.push('slot');return f.slot;},
    rpc:async(method,params,provider)=>{
      assert.equal(provider,RECEIPTS);calls.push(method);
      if(method==='eth_chainId')return f.chain;
      assert.equal(method,'eth_getTransactionReceipt');
      assert.ok([b.hash,b.attempt.paidHash].includes(params[0]));
      return params[0]===b.hash?f.sent:f.paid;
    },
    status:async dep=>{assert.equal(dep,b.attempt.deposit);calls.push('status');return f.status;},
    zcash:async hash=>{assert.equal(hash,b.zcash);calls.push('zcash');return f.zec;}
  };
}
test('incomplete reads never earn a full match. An unrelated error never counts as a rejected control',async()=>{
  const {SAVED,check}=await import('./receipt.mjs');
  const calls=[],updates={};
  assert.ok(await check(mock(SAVED,sample(SAVED),calls),(id,outcome,text)=>{updates[id]={outcome,text};}));
  assert.deepEqual(calls.sort(),['slot','eth_chainId','eth_getTransactionReceipt','eth_getTransactionReceipt','status','zcash'].sort());
  assert.equal(updates.control.outcome,'rejected');
  assert.match(updates.control.text,/190,617,729,032/);
  for(const key of ['slotOf','rpc','status','zcash']){
    const api=mock(SAVED,sample(SAVED));
    api[key]=async()=>{throw Error('offline');};
    const state={};
    assert.equal(await check(api,(id,result)=>{state[id]=result;}),false);
    assert.ok(Object.values(state).includes('unavailable'));
    if(['slotOf','rpc'].includes(key))assert.equal(state.control,'skipped');
  }
  for(const bad of [null,'0x0',undefined]){
    const f=sample(SAVED);f.paid.status=bad;
    const state={};
    assert.equal(await check(mock(SAVED,f),(id,result)=>{state[id]=result;}),false);
    assert.equal(state.bnb,'mismatch');
    assert.equal(state.control,'skipped');
  }
});

test('the button clears stale results and cannot start another check mid-read',async()=>{
  const {SAVED,setupReceipt}=await import('./receipt.mjs');
  const facts=sample(SAVED);
  const elements={};
  const $=id=>elements[id]??={dataset:{},hidden:true,scrollIntoView(){},addEventListener(e,fn){this[e]=fn;}};
  const calls=[];
  let resolve;
  const api=mock(SAVED,facts,calls);
  setupReceipt({$,...api});
  const run=$('verify-receipt').click;
  await run();
  assert.equal($('verify-summary').dataset.outcome,'match');
  assert.equal($('verify-result').hidden,false);
  assert.equal($('verify-control').dataset.outcome,'rejected');
  const before=calls.length;
  facts.paid=new Promise(r=>{resolve=r;});
  const next=run();
  assert.equal($('verify-summary').dataset.outcome,'pending');
  assert.equal($('verify-control').dataset.outcome,'pending');
  assert.equal($('verify-receipt').disabled,true);
  await run();
  resolve(null);await next;
  assert.equal(calls.length-before,before);
  assert.equal($('verify-summary').dataset.outcome,'incomplete');
  assert.equal($('verify-control').dataset.outcome,'skipped');
  assert.equal($('verify-receipt').disabled,false);
  assert.doesNotMatch($('verify-control').textContent,/Rejected as expected/);
});

test('the manual invoice and rounding tests remain distinct and accessible',()=>{
  const text=read('checks.html');
  for(const id of ['verify-shop','shop-bnb','shop-status','shop-bridge','shop-zcash','shop-result','shop-summary','shop-limits','rounding'])
    assert.equal(text.split('id="'+id+'"').length,2,id);
  assert.ok(text.indexOf('id="verify-shop"')<text.indexOf('id="verify-receipt"'));
  assert.ok(text.includes('id="manual-invoice" open'));
  for(const snippet of ['108 seconds','paying ourselves','$1.74','$1.84','Gas cost extra',
    'Separate payout','5 USDT','id="rounding"','href="proof.html#invoice-amounts"'])assert.ok(text.includes(snippet),snippet);
  const proof=read('proof.html');
  for(const snippet of ['checks.html#verify-shop','checks.html#rounding','135 seconds','0.00012000 ZEC',
    '$1.83','$794.36','0.0000321061 BNB','id="invoice-amounts"'])assert.ok(proof.includes(snippet),snippet);
});

test('both BNB blocks, exact transfers, amounts, fees, dates and public pool movement must match',async()=>{
  const {SHOP,verifyShopBnb,verifyShopStatus,verifyShopZcash}=await import('./receipt.mjs');
  const facts=sample(SHOP);
  assert.match(verifyShopBnb(facts),/0.0000367864 BNB/);
  assert.match(verifyShopStatus(facts.status),/0.00219116 ZEC/);
  assert.match(verifyShopZcash(facts.zec),/0.00231116 ZEC/);
  const delta=Number(facts.zec.data.blockTime)-Number(facts.first.timestamp);
  assert.equal(delta,108);
  assert.equal(Number(facts.last.timestamp)-Number(facts.first.timestamp),22);
  for (const change of [
    f=>f.chain='0x61', f=>f.first.hash=f.last.hash, f=>f.last.timestamp='0x0',
    f=>f.first.number=f.last.number, f=>f.paid.from=SHOP.slot, f=>f.paid.to=SHOP.attempt.payer,
    f=>f.paid.gasUsed='0x0',f=>f.sent.effectiveGasPrice='0x1',f=>f.sent.gasUsed='0x01',
    f=>f.paid.logs[0].removed=true, f=>f.sent.logs.pop(), f=>f.paid.logs[0].data='0x'+'0'.repeat(64),
    f=>f.sent.logs[1].topics[2]=f.paid.logs[0].topics[2],
  ]) { const f=sample(SHOP);change(f);assert.throws(()=>verifyShopBnb(f)); }
  for(const change of [
    s=>s.status='FAILED',s=>s.quoteResponse.quoteRequest.dry=true,
    s=>s.quoteResponse.quoteRequest.refundTo=SHOP.attempt.payer, s=>s.quoteResponse.quote.depositAddress=SHOP.slot,
    s=>s.quoteResponse.quote.minAmountOut='1', s=>s.swapDetails.amountIn='0',s=>s.swapDetails.amountOut='231116',
    s=>s.swapDetails.refundedAmount='1',s=>s.swapDetails.originChainTxHashes=[],
    s=>s.swapDetails.destinationChainTxHashes[0].hash='0'.repeat(64),
  ]) {const s=sample(SHOP).status;change(s);assert.throws(()=>verifyShopStatus(s)); }
  for(const change of [
    z=>z.data.blockHeight='0',z=>z.data.isCanonical=false,z=>z.data.confirmations=0,
    z=>z.data.valueBalanceZat='-219116',z=>z.data.ironwoodActions=2,z=>z.data.blockTime='0',
  ]) {const z=sample(SHOP).zec;change(z);assert.throws(()=>verifyShopZcash(z));}
});

test('an absent or mismatched shop record cannot give a complete result',async()=>{
  const {SHOP,checkShop}=await import('./receipt.mjs');
  const f=sample(SHOP);
  const rpc=async(method,params,provider)=>{
    assert.equal(provider,RECEIPTS);
    if(method==='eth_chainId')return f.chain;
    if(method==='eth_getTransactionReceipt')return params[0]===SHOP.hash?f.sent:f.paid;
    if(method==='eth_getBlockByNumber')return params[0]===f.first.number?f.first:f.last;
    assert.fail('Unexpected RPC');
  };
  const rows={},report=(id,result)=>{rows[id]=result;};
  const api={rpc,zcash:async h=>{assert.equal(h,SHOP.zcash);return f.zec;},
    bridge:async h=>{assert.equal(h,SHOP.near);return f.bridge;},
    status:async d=>{assert.equal(d,SHOP.attempt.deposit);return f.status;}};
  assert.equal(await checkShop(api,report),true);
  assert.deepEqual(rows,{bnb:'match',status:'match',zcash:'match',bridge:'match'});
  const fail=async()=>{throw Error('offline');};
  for(const [name,id] of [['rpc','bnb'],['zcash','zcash'],['status','status'],['bridge','bridge']]){
    assert.equal(await checkShop({...api,[name]:fail},report),false);
    assert.equal(rows[id],'unavailable');
  }
  f.status.swapDetails.amountOut='0';
  assert.equal(await checkShop(api,report),false);
  assert.deepEqual(rows,{bnb:'match',status:'mismatch',zcash:'match',bridge:'mismatch'});
});

test('the 12,000 zats depend on one particular withdrawal, allowance, relay and network fee',async()=>{
  const {SHOP,verifyShopFees}=await import('./receipt.mjs');
  const read=f=>verifyShopFees([f.status,f.zec,f.bridge]);
  assert.match(read(sample(SHOP)),/251,116.*32,000.*10,000.*10,000.*22,000.*231,116/);
  for(const change of [
    (f,t)=>t.status='Pending', (f,t)=>t.amount='251117', (f,t)=>t.fee='1', (f,t)=>t.native_fee='1',
    (f,t)=>t.initialised.transaction_hash=SHOP.verification, (f,t)=>t.verified.transaction_hash=SHOP.near,
    (f,t)=>t.recipient='zcash:u1other', (f,t)=>t.finalised.transaction_hash='0'.repeat(64),
    (f,t)=>t.finalised.details.block_height++, (f,t)=>t.utxo_meta.relayer_fee='22000',
    (f,t)=>t.utxo_meta.protocol_fee='1', (f,t)=>t.utxo_meta.pending_sign_id='0'.repeat(64),
    (f,t)=>t.msg='bad', (f,t)=>t.msg=JSON.stringify({MaxGasFee:'23000'}),
    f=>f.status.swapDetails.nearTxHashes=[], f=>f.status.swapDetails.withdrawFee='32001',
    f=>f.status.quoteResponse.quote.withdrawFee='32001', f=>f.zec.data.feeZat='12000',
    f=>f.zec.data.valueBalanceIronwoodZat='-219116', f=>f.bridge.transfers.push({}),
    f=>f.status.quoteResponse.quoteRequest.recipient='u1other', f=>f.status.status='PENDING',
  ]) {
    const f=sample(SHOP);change(f,f.bridge.transfers[0]);assert.throws(()=>read(f));
  }
});

test('the 5 USDT automatic invoice is first, with manual and rounding checks still accessible',()=>{
  const text=read('index.html');
  for(const id of ['verify-auto','auto-bnb','auto-status','auto-bridge','auto-zcash','auto-result',
                   'auto-summary','auto-limits','auto-watch','auto-film'])
    assert.equal(text.split('id="'+id+'"').length,2,id);
  assert.ok(text.indexOf('id="verify-auto"')<text.indexOf('href="checks.html#manual-invoice"'));
  assert.ok(text.indexOf('id="verify-auto"')<text.indexOf('download="mailslot.mjs"'));
  for(const snippet of ['15 seconds','111 seconds','$4.74','0.005804 ZEC','0.00007 ZEC',
    'invoice.mp4','invoice-credit.png','proof.html#attempt-7'])assert.ok(text.includes(snippet),snippet);
  const proof=read('proof.html');
  for(const snippet of ['id="attempt-7"','0.00580447 ZEC','605,447','22,000 − 15,000','$822.64',
    '0.0000637153 BNB','invoice-balance.png','23:49:03','We removed the local date'])assert.ok(proof.includes(snippet),snippet);
  for (const page of [text,proof]) {
    assert.doesNotMatch(page,/UTC\s*[+−-]\s*\d|\d{2}:\d{2}:\d{2}\s*[+−-]\d{2}:?\d{2}/i);
    for(const asset of ['invoice.mp4','invoice-credit.png']) assert.ok(page.includes(asset+'?v=2'));
  }
  assert.ok(!text.includes('has only run with simulated funds'));
});

test('the automatic invoice reconciles both gas charges, the shielded pool and 7,000 unused zats',async()=>{
  const {AUTO,SHOP,verifyShopBnb,verifyShopStatus,verifyShopZcash,verifyShopFees}=await import('./receipt.mjs');
  const f=sample(AUTO),g=sample(SHOP);
  assert.match(verifyShopBnb(f,AUTO),/5 USDT.*23:47:12 UTC.*15 seconds.*0\.0000683956 BNB/);
  assert.match(verifyShopStatus(f.status,AUTO),/0\.00573447 ZEC.*0\.00567578 ZEC/);
  assert.match(verifyShopZcash(f.zec,AUTO),/0\.00580447 ZEC.*3,725,944.*23:49:03 UTC/);
  const verify=h=>verifyShopFees([h.status,h.zec,h.bridge],AUTO);
  assert.match(verify(f),/605,447.*32,000.*10,000.*15,000.*22,000.*580,447/);
  assert.equal(Number(f.zec.data.blockTime)-Number(f.first.timestamp),111);
  assert.equal(Number(f.last.timestamp)-Number(f.first.timestamp),15);
  for(const key of ['sent','paid','first','last']){
    assert.throws(()=>verifyShopBnb({...f,[key]:g[key]},AUTO));
    assert.throws(()=>verifyShopBnb({...g,[key]:f[key]},SHOP));
  }
  for(const key of ['status','bridge','zec']){
    assert.throws(()=>verify({...f,[key]:g[key]}));
    const r={...g,[key]:f[key]};
    assert.throws(()=>verifyShopFees([r.status,r.zec,r.bridge],SHOP));
  }
  for(const change of [
    x=>x.status.swapDetails.originChainTxHashes[0].hash=SHOP.hash,
    x=>x.status.swapDetails.destinationChainTxHashes[0].hash=SHOP.zcash,
    x=>x.status.quoteResponse.quote.minAmountOut='560765',
    x=>x.status.swapDetails.amountOut='580447',x=>x.status.swapDetails.refundedAmount='1',
    x=>x.zec.data.blockTime='1798501744',x=>x.zec.data.feeZat='22000',
    x=>x.zec.data.valueBalanceIronwoodZat='-573447',x=>x.zec.data.valueBalanceZat='-573447',
    x=>x.bridge.transfers[0].amount='605448',x=>x.bridge.transfers[0].utxo_meta.relayer_fee='17000',
    x=>x.bridge.transfers[0].finalised.details.block_height=3722526,
    x=>{x.status.quoteResponse.quoteRequest.recipient=SHOP.ua;x.bridge.transfers[0].recipient='zcash:'+SHOP.ua},
  ]) {const x=sample(AUTO);change(x);assert.throws(()=>verify(x))}
  for(const change of [
    x=>x.sent.gasUsed='0x9b8e2',x=>x.sent.effectiveGasPrice='0x2faf080',x=>x.last.timestamp='0x0',
    x=>x.paid.logs[0].removed=true,x=>x.paid.logs[0].data=g.paid.logs[0].data,x=>x.sent.logs.pop(),
  ]) {const x=sample(AUTO);change(x);assert.throws(()=>verifyShopBnb(x,AUTO))}
});

test('the two Dec 28 payment fees stay exact and a different fee requires its own record',async()=>{
  const {SHOP,AUTO,verifyShopBnb}=await import('./receipt.mjs');
  for (const b of [SHOP,AUTO]) {
    const f=sample(b);
    assert.deepEqual([b.paidGas,b.paidPrice],[46803,100000000]);
    f.paid.effectiveGasPrice='0x2faf080';
    assert.throws(()=>verifyShopBnb(f,b));
    assert.match(verifyShopBnb(f,{...b,paidPrice:50000000}),/BNB in gas/);
    f.paid.gasUsed='0xb6d4';
    assert.throws(()=>verifyShopBnb(f,{...b,paidPrice:50000000}));
  }
});

test('the swap and withdrawal must both name the address committed to by the saved digest',async()=>{
  const {SHOP,AUTO,checkShop}=await import('./receipt.mjs');
  const {createHash}=await import('node:crypto');
  const {ua,...record}=SHOP;
  const b={...record,uaSha256:createHash('sha256').update(ua).digest('hex')};
  const f=sample(SHOP);
  const api={
    rpc:async (method,params)=>{
      if(method==='eth_chainId')return f.chain;
      if(method==='eth_getTransactionReceipt')return params[0]===b.hash?f.sent:f.paid;
      if(method==='eth_getBlockByNumber')return params[0]===f.first.number?f.first:f.last;
      throw Error('unexpected method');
    },
    status:async()=>f.status, zcash:async()=>f.zec, bridge:async()=>f.bridge
  };
  const state={};
  const run=()=>checkShop(api,(key,result)=>{state[key]=result;},b);
  assert.equal(await run(),true);
  f.bridge.transfers[0].recipient='zcash:'+AUTO.ua;
  assert.equal(await run(),false);
  assert.equal(state.status,'match');assert.equal(state.bridge,'mismatch');
  f.status.quoteResponse.quoteRequest.recipient=AUTO.ua;
  assert.equal(await run(),false);
  assert.equal(state.status,'mismatch');assert.equal(state.bridge,'mismatch');
  delete f.status.quoteResponse.quoteRequest.recipient;
  assert.equal(await run(),false);
  assert.equal(state.status,'mismatch');
});

test('the replay repeats the saved Dec 28 record and keeps its limits in sight',async()=>{
  const {AUTO}=await import('./receipt.mjs');
  const text=read('index.html'), from=text.indexOf('<section id="replay"'), part=text.slice(from,text.indexOf('</section>',from));
  assert.ok(from>0 && from<text.indexOf('<section id="verify"'));
  for(const id of ['practice-start','practice-card','practice-line','replay','replay-start','replay-stage','replay-back','replay-toggle','replay-next','replay-clock','replay-wallet','not-ready','report','why-noir','page-head'])
    assert.equal(text.split('id="'+id+'"').length,2,id);
  for(const tx of ['bscscan.com/tx/'+AUTO.attempt.paidHash,'bscscan.com/tx/'+AUTO.hash,'cipherscan.app/tx/'+AUTO.zcash,'bscscan.com/address/'+AUTO.slot])
    assert.ok(part.includes(tx),tx);
  const utc=s=>new Date(s*1000).toISOString().slice(11,19), zec=z=>(Number(z)/1e8).toFixed(8);
  for(const fact of [utc(AUTO.paidAt),utc(AUTO.sentAt),(AUTO.zecAt-AUTO.paidAt)+' seconds',zec(AUTO.pool)+' ZEC',zec(AUTO.attempt.minimum)+' ZEC',
    AUTO.zecHeight.toLocaleString('en-US'),AUTO.ua.slice(0,6)+'...'+AUTO.ua.slice(-6),'0.005804 ZEC'])assert.ok(part.includes(fact),fact);
  for(const said of ['Invented example','We paid ourselves 5 USDT','Unaudited demo','Use only your own money',
    'BNB Chain and 1Click publish it','if you use a slot twice'])assert.ok(part.includes(said),said);
  assert.ok(text.includes('We invited the seller'));
  assert.ok(text.includes('For freelancers'));
  assert.ok(part.includes('reveal your Zcash address') && part.includes('shielded balance stays private'));
  assert.ok(part.indexOf('Unaudited demo')<part.indexOf('id="practice-start"'));
  assert.ok(part.indexOf('id="practice-start"')<part.indexOf('id="replay-start"'));
  assert.ok(part.indexOf('Unaudited demo')<part.indexOf('id="replay-start"'));
  const app=read('app.js');
  assert.equal(AUTO.sentAt-AUTO.paidAt,15);
  assert.ok(app.includes('const after = { 2: 0, 3: 15, 4: 111 }'));
});
