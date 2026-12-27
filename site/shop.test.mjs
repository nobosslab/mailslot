// Node built-ins only. No package install, browser wallet, network or signing key.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
test('the download opens the invoice, without a second wallet or automatic authorization', () => {
  assert.ok(read('portable.mjs').includes("'shop.html'"), 'missing collect-later entry point');
  const html = read('shop.html');
  for (const id of ['shop-form','review','save','request','find','transfer','approve','progress','reconcile'])
    assert.ok(html.includes('id="' + id + '"'), id);
  assert.match(html, /existing BNB wallet/);
  assert.match(html, /No automatic/);
  assert.match(html, /can withdraw/);
  assert.match(html, /same browser/);
  assert.match(html, /public/);
  assert.ok(!html.includes('/run'));
  assert.ok(!html.includes('unsafe-inline'));
  assert.match(read('index.html'), /node mailslot\.mjs<\/code>/);
});

const address = digit => '0x' + digit.repeat(40);
const tx = digit => '0x' + digit.repeat(64);
const bill = { coin:'USDT', text:'10', amount:'10000000000000000000', ua:'u1-test', slot:address('1'), backup:address('2') };
const gas = address('3'), payer = address('4'), deposit = address('5');
const hash = tx('6'), paidHash = tx('7'), blockHash = tx('8');
const when = 1798135000000;
const draft = { ...bill, start:'100', gas, created:when };
const order = { paidHash, payer, deposit, quoted:'1000000', minimum:'980000' };
const ready = { ...draft, attempt:order };
const word = v => (typeof v === 'string' && v.startsWith('0x') ? v.slice(2) : BigInt(v).toString(16)).padStart(64,'0');
const topic = v => '0x' + word(v);
async function sample(coin = 'USDT') {
  const { TOKEN, TRANSFER, FORWARDED, FACTORY } = await import('./records.mjs');
  const receipt = (id, from, to, block, logs) => ({
    from, to, status:'0x1', transactionHash:id, blockNumber:block, blockHash, transactionIndex:'0x1',
    logs:logs.map(([address, topics, data],i)=>({address, topics, data, transactionHash:id, blockNumber:block, blockHash,
      transactionIndex:'0x1', logIndex:'0x'+i, removed:false })),
  });
  const transfer = (from,to)=>[TOKEN[coin], [TRANSFER, topic(from), topic(to)], topic(bill.amount)];
  const event = [bill.slot, [FORWARDED, topic(TOKEN[coin]), topic(deposit)], '0x' + [bill.amount,order.quoted,order.minimum].map(word).join('')];
  return { incoming:receipt(paidHash,address('c'),address('d'),'0x65',[transfer(payer,bill.slot)]),
    outgoing:receipt(hash,gas,FACTORY,'0x74',[transfer(bill.slot,deposit),event]) };
}

for (const coin of ['USDT','USDC']) test(coin + ' needs one confirmed transfer into this fresh slot, and both forward events', async () => {
  const { payment, forwarded } = await import('./records.mjs');
  const { incoming, outgoing } = await sample(coin);
  assert.equal(payment(incoming,{...draft,coin},paidHash,106n).payer,payer, 'direct token sender, not transaction relayer');
  assert.equal(forwarded(outgoing,{...ready,coin,hash}).deposit,deposit);
  assert.throws(()=>payment(incoming,{...draft,coin},paidHash,105n),/five blocks/i);
  assert.throws(()=>payment(incoming,{...draft,coin,start:'101'},paidHash,106n),/before/i);
  assert.throws(()=>payment(incoming,{...draft,coin,amount:String(BigInt(bill.amount)-1n)},paidHash,106n),/amount/i);
});

test('reject unrelated, ambiguous, malformed, removed, reverted or mismatched records', async () => {
  const { payment, forwarded } = await import('./records.mjs');
  const { incoming, outgoing } = await sample();
  for (const change of [
    r=>r.status='0x0', r=>r.transactionHash=tx('a'), r=>r.logs[0].address=address('a'),
    r=>r.logs[0].removed=true, r=>r.logs[0].blockHash=tx('0'), r=>r.logs[0].transactionHash=hash,
    r=>r.logs[0].topics[1]=topic(0), r=>r.logs[0].topics[2]=topic(payer), r=>r.logs[0].data='0x1',
    r=>r.logs.push(r.logs[0]),
  ]) { const r = structuredClone(incoming); change(r); assert.throws(()=>payment(r,draft,paidHash,120n), String(change)); }
  for (const change of [
    r=>r.status='0x0', r=>r.from=payer, r=>r.to=address('0'), r=>r.logs[1].address=gas, r=>r.logs[1].removed=true,
    r=>r.logs[0].topics[2]=topic(gas), r=>r.logs[1].topics[2]=topic(gas), r=>r.logs[1].data+='00',
    r=>r.logs[1].data=topic(bill.amount)+word(order.quoted)+word(1), r=>r.logs.shift(), r=>r.logs.pop(),
  ]) { const r = structuredClone(outgoing); change(r); assert.throws(()=>forwarded(r,{...ready,hash}), String(change)); }
});

test('the request includes one address and no local data, even when the shop goes offline', async () => {
  const { requestText } = await import('./shop-state.mjs');
  const s = requestText(draft);
  for (const text of ['10 USDT','one transfer','BNB Smart Chain','56',bill.slot,'transaction hash']) assert.ok(s.includes(text),text);
  for (const text of [gas,bill.ua,bill.backup,'localhost','http','#once=']) assert.ok(!s.includes(text),text);
  assert.equal(s.match(/0x/g).length,1);
  assert.ok(s.split('\n').includes(bill.slot),'the address needs its own line without punctuation');
});

async function journalFixture() {
  const { journal } = await import('./shop-state.mjs');
  let text = null, locked = false;
  const store = { getItem:()=>text, setItem:(key,v)=>{text=v;}, removeItem:()=>{text=null;} };
  const locks = { async request(name,opts,fn) {
    if (locked) return fn(null);
    locked = true; try { return await fn({ name }); } finally { locked=false; }
  } };
  const open = () => journal(store,locks,r => { assert.equal(r.ua,bill.ua); });
  return { store, open };
}

test('a saved transfer cannot be replaced by another tab or used on a different attempt',async()=>{
  const {open}=await journalFixture();
  const a=open(), b=open();
  await a.create(draft);
  const v=await a.paid(draft,order);
  assert.deepEqual(v.payment,{payer,paidHash});
  await assert.rejects(b.paid(draft,{paidHash:hash,payer}));
  await assert.rejects(b.paid(v,{paidHash:hash,payer}));
  let sends=0;
  for(const changed of [{paidHash:hash},{payer:gas}])
    await assert.rejects(b.send(v,{...order,...changed},async()=>{sends++;return hash;}));
  assert.equal(sends,0);
  assert.deepEqual(open().read(),v);
});

test('two tabs and a lost wallet reply still allow only one submission, including after reload', async () => {
  const { open } = await journalFixture();
  const a = open(), b = open();
  await a.create(draft);
  assert.deepEqual(b.read(),draft);
  await assert.rejects(b.create(draft));
  let attempts = 0;
  await assert.rejects(a.send(draft,order,async()=>{
    attempts++;
    assert.deepEqual(b.read(),ready,'record before wallet request');
    await assert.rejects(b.send(draft,order,async()=>{ attempts++; }));
    throw Error('wallet timed out');
  }),/unknown/i);
  assert.deepEqual(open().read(),ready);
  await assert.rejects(open().send(draft,order,async()=>{ attempts++; }));
  assert.equal(attempts,1);
  await open().remember(ready,hash);
  assert.deepEqual(open().read(),{...ready,hash});
  await assert.rejects(open().remember(ready,tx('0')));
});

test('write failure, malformed reply and explicit decline have different recovery paths', async () => {
  for (const mode of ['storage','decline','lost','success']) {
    const {open,store} = await journalFixture();
    const j = open(); await j.create(draft);
    let attempts=0;
    if (mode==='storage') store.setItem=()=>{throw Error('disabled')};
    const run=j.send(draft,order,async()=>{
      attempts++;
      if (mode==='decline') throw Object.assign(Error('no'),{code:4001});
      return mode==='lost' ? 'unknown' : hash;
    });
    if (mode==='success') { await run; assert.equal(j.read().hash,hash); }
    else { await assert.rejects(run); assert.deepEqual(j.read(),mode==='lost'?ready:draft); }
    assert.equal(attempts, mode==='storage'?0:1);
  }
});

async function marketFixture() {
  const { shopChain } = await import('./shop-chain.mjs');
  const { FACTORY, TOKEN, ASSET, ZEC, RECEIPTS } = await import('./records.mjs');
  const { incoming } = await sample();
  const { open } = await journalFixture();
  const book = open();
  const state = { head:100n, held:0n, balance:90000000000000n, gasPrice:100000000n, code:'0x', chain:'0x38',
    account:gas, receipt:incoming, clock:when, quoteEdit:()=>{}, sends:[], asks:[], sims:[], hashes:[{transactionHash:paidHash}] };
  const n = v => '0x'+v.toString(16);
  const eth = { async request({method,params}) {
    if (method === 'eth_accounts') return [state.account];
    if (method === 'eth_chainId') return state.chain;
    if (method === 'eth_sendTransaction') { assert.deepEqual(book.read(),ready); state.sends.push(params[0]); return hash; }
    throw Error('unexpected wallet method ' + method);
  }};
  const io = { gasLimit:900000n,price:100000000n,now:()=>state.clock,wallet:()=>eth,
    async rpc(method,params,server) {
      switch (method) {
        case 'eth_chainId': return server ? state.archive || '0x38' : state.chain;
        case 'eth_blockNumber': return n(state.head);
        case 'eth_getCode': return state.code;
        case 'eth_call':
          assert.equal(params[0].to,TOKEN.USDT);
          assert.equal(params[0].data,'0x70a08231'+word(bill.slot));
          return topic(params[1]==='latest' ? state.held : state.earlier ?? state.held);
        case 'eth_getBalance': return n(state.balance);
        case 'eth_gasPrice': return n(state.gasPrice);
        case 'eth_getTransactionCount': return params[1]==='pending' && state.pending ? '0x2':'0x1';
        case 'eth_getLogs': return state.hashes;
        case 'eth_getTransactionReceipt':
          assert.equal(server,RECEIPTS);
          assert.deepEqual(params,[paidHash]);
          return state.receipt;
      }
      throw Error('unexpected RPC '+method);
    },
    slotOf: async (ua,backup)=> { assert.equal(ua,bill.ua); assert.equal(backup,bill.backup); return state.slot ?? bill.slot; },
    askQuote: async options => {
      state.asks.push(options);
      const data = {quoteRequest:{ dry:options.dry, swapType:'EXACT_INPUT', originAsset:ASSET.USDT,
        destinationAsset:ZEC, amount:bill.amount, refundTo:bill.slot, recipient:bill.ua,
        depositType:'ORIGIN_CHAIN', recipientType:'DESTINATION_CHAIN', refundType:'ORIGIN_CHAIN',slippageTolerance:200 },
        quote:{amountIn:bill.amount, amountOut:order.quoted, minAmountOut:order.minimum, depositAddress:deposit,
          deadline:new Date(when+3600000).toISOString(),timestamp:new Date(when).toISOString()}, signature:'ed25519:12345'};
      state.quoteEdit(data);
      return data;
    },
    terms:(v,q)=>({minimum:q.minAmountOut}),
    toQuote:({quote})=>quote,
    simulate:async (v,coin,q,opt)=> {
      state.sims.push(opt); return {ok:!state.refuse,text:'test refusal',data:state.data || '0x1234'};
    },
  };
  const chain=shopChain(io);
  const connect=async()=>gas;
  async function enroll() {
    const preview=await chain.create(bill,connect);
    const v=await chain.fresh(preview.bill);
    assert.deepEqual(v,draft);
    await book.create(v);
    assert.deepEqual(state.sends,[]);
    state.head=106n; state.held=BigInt(v.amount);
    assert.equal(state.asks.length,1); assert.equal(state.asks[0].dry,true);
    return v;
  }
  return {state,book,chain,connect,enroll,FACTORY};
}

test('collect after going offline: dry first, exact transfer sender to 1Click, fresh simulation, one zero-value call',async()=>{
  const {state,book,chain,connect,enroll,FACTORY}=await marketFixture();
  const v=await enroll();
  state.hashes=[]; state.head=350000n;
  await assert.rejects(chain.review(v,'',connect), /transfer hash/);
  const quote=await chain.review(v,paidHash,connect);
  assert.deepEqual(state.asks[1].connectedWallets,[payer]);
  assert.equal(state.asks[1].dry,false);
  assert.equal(state.sends.length,0);
  await chain.approve(book,quote);
  assert.equal(state.sims.length,2);
  assert.equal(state.sends.length,1);
  assert.deepEqual(state.sends[0],{to:FACTORY,from:gas,data:'0x1234',value:'0x0',gas:'0xdbba0',gasPrice:'0x5f5e100',chainId:'0x38'});
  assert.equal(book.read().hash,hash);
  await assert.rejects(chain.approve(book,quote));
  assert.equal(state.sends.length,1);
});

test('no client request for the wrong factory result, an open slot, existing funds or missing gas',async()=>{
  for (const edit of [{slot:gas},{chain:'0x1'},{code:'0x12'},{held:1n},{balance:89999999999999n},{pending:true},{gasPrice:100000001n}]) {
    const {state,book,chain,connect}=await marketFixture();
    Object.assign(state,edit);
    await assert.rejects(chain.create(bill,connect));
    assert.equal(book.read(),null);
    assert.deepEqual(state.asks,[]);
  }
});

test('after review, any changed wallet, chain, balance, code, receipt, gas, calldata, refusal or old quote stops before the wallet',async()=>{
  for (const edit of [{account:payer},{chain:'0x1'},{archive:'0x1'},{held:0n},{held:BigInt(bill.amount)+1n},{earlier:1n},
    {code:'0x01'},{receipt:null},{pending:true},{balance:0n},{gasPrice:100000001n},{data:'0xdead'},{refuse:true},{clock:when+120001}]) {
    const {state,book,chain,connect,enroll}=await marketFixture();
    const v=await enroll(), review=await chain.review(v,'',connect);
    Object.assign(state,edit);
    await assert.rejects(chain.approve(book,review));
    assert.deepEqual(state.sends,[]);
    assert.deepEqual(book.read(),draft);
  }
});

test('wrong amounts, refund, destination, chain asset, fees, deposit and stale signatures never reach a prompt',async()=>{
  for (const edit of [
    r=>r.quote.amountIn='1',r=>r.quoteRequest.refundTo=gas,r=>r.quoteRequest.recipient='u1-other',
    r=>r.quoteRequest.originAsset='fake',r=>r.quoteRequest.appFees=[{}],r=>r.quote.depositAddress=bill.slot,
    r=>r.signature='',r=>r.quote.timestamp='bad',r=>r.quote.deadline=new Date(when+890000).toISOString(),
  ]) {
    const {state,book,chain,connect,enroll}=await marketFixture();
    const v=await enroll();
    state.quoteEdit=edit;
    await assert.rejects(chain.review(v,'',connect));
    assert.deepEqual(state.sends,[]);
    assert.deepEqual(book.read(),draft);
  }
});
