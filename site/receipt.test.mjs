// No network, signer, third-party packages or captured swap response.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {sample} from './saved-fixture.mjs';
import {RECEIPTS} from './records.mjs';
const read = f=>readFileSync(new URL(f,import.meta.url),'utf8');

test('a separate read-only check on the first page, also linked from the payment log',()=>{
  const html=read('index.html');
  for(const id of ['verify-receipt','verify-bnb','verify-control','verify-status','verify-zcash','verify-result'])
    assert.ok(html.includes('id="'+id+'"'),'missing '+id);
  assert.ok(html.includes('href="#verify"'));
  assert.ok(read('proof.html').includes('index.html#verify'));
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
