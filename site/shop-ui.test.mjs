// Exercise our actual invoice views with no packages or browser. The browser test uses real address parsing.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { TOKEN, TRANSFER, FORWARDED, FACTORY } from './records.mjs';
import { BOOK } from './shop-state.mjs';

const read = f => readFileSync(new URL(f,import.meta.url),'utf8');
const use = n => '0x'+n.repeat(40);
const slot=use('1'), gas=use('2'), backup=use('3'), payer=use('4'), deposit=use('5');
const paid='0x'+'6'.repeat(64), sent='0x'+'7'.repeat(64), zcash='8'.repeat(64);
const input=10n*10n**18n;
const word=n=>'0x'+BigInt(n).toString(16).padStart(64,'0');
function mined(out) {
  const blockHash=word(123), transactionHash=out?sent:paid, blockNumber=out?'0x71':'0x65';
  const base={transactionHash,transactionIndex:'0x0',blockHash,blockNumber};
  const event=(address,topics,data,logIndex)=>({...base,logIndex,removed:false,address,topics,data});
  const logs=[event(TOKEN.USDT,[TRANSFER,word(out?slot:payer),word(out?deposit:slot)],word(input),'0x1')];
  if(out) logs.push(event(slot,[FORWARDED,word(TOKEN.USDT),word(deposit)],word(input)+word(1234500).slice(2)+word(1209810).slice(2),'0x2'));
  return {...base,status:'0x1',from:out?gas:payer,to:out?FACTORY:TOKEN.USDT,logs};
}
function node() {
  const attrs={};
  return { hidden:false, textContent:'',value:'',children:[],events:{},
    append(...items){this.children.push(...items);},
    replaceChildren(...items){this.children=items;},
    addEventListener(type,fn){this.events[type]=fn;},
    setAttribute(k,v){attrs[k]=v;}, removeAttribute(k){delete attrs[k];},
    focus(){},scrollIntoView(){},select(){this.selected=true;},reset(){} };
}
async function shop(s={}) {
  const nodes={};
  for (const [,tag,id] of read('shop.html').matchAll(/<\w+\s+([^>]*?\bid="([^"]+)"[^>]*)>/g))
    nodes[id]=Object.assign(node(),{hidden:/\bhidden\b/.test(tag),disabled:/\bdisabled\b/.test(tag)});
  const $=id=>nodes[id];
  $('journey').children=Array.from({length:4},node);
  $('destination').value='u1shop'; $('spare').value=backup; $('asset').value='USDT'; $('price').value='10';
  const storage={
    getItem:k=>s[k]??null, setItem:(k,v)=>{if(s.full) throw Error();s[k]=v;},removeItem:k=>{delete s[k];}
  };
  const timeouts=new Map(),event={};
  const context=createContext({
    localStorage:storage, location:{hostname:s.public?'site.test':'localhost'},
    navigator:{locks:{request:(key,opts,fn)=>fn({})},clipboard:{async writeText(txt){if(s.deny)throw Error();s.clip=txt;}}},
    document:{querySelectorAll:()=>[]},
    setTimeout:(fn,delay)=>{timeouts.set(fn,delay);return fn;},clearTimeout:fn=>timeouts.delete(fn),
    window:{addEventListener:(name,fn)=>{event[name]=fn;},ethereum:{async request({method,params}){
      if(method==='eth_accounts')return [s.account||gas];
      if(method==='eth_chainId')return '0x38';
      assert.equal(method,'eth_sendTransaction');
      assert.ok(JSON.parse(s[BOOK]).attempt);
      s.sends=(s.sends||0)+1;
      assert.equal(params[0].to,FACTORY);
      if(s.lost)throw Error();
      if(s.silent)return new Promise(()=>{});
      if(s.refuse)throw Object.assign(Error(s.refuse.message||'no'),s.refuse);
      if(s.later)return s.later;
      return s.first||sent;
    }}}
  });
  const units={
    parseUnits:(v,n)=>BigInt(v.split('.')[0]+(v.split('.')[1]||'').padEnd(n,'0')),
    formatUnits:(v,n)=>{ const x=String(v).padStart(n+1,'0');return (x.slice(0,-n)+'.'+x.slice(-n)).replace(/0+$/,'').replace(/\.$/,''); }
  };
  const addresses={linked:(a,b)=>a===b,checkBackup:backup=>({backup}),checkUa:ua=>({ua}),computeAddress:()=>slot,
    uaItems:()=>[{name:'Orchard',hex:'a'.repeat(88)}]};
  const modules=new Map();
  function load(name) {
    if(modules.has(name))return modules.get(name);
    const stub=name==='viem'?units:name==='./addresses.mjs'?addresses:null;
    const mod=stub?new SyntheticModule(Object.keys(stub),function(){
      for(const [k,v] of Object.entries(stub))this.setExport(k,v);
    },{context}):new SourceTextModule(read(name),{context,identifier:name});
    modules.set(name,mod);
    return mod;
  }
  const main=load('./shop.js');
  await main.link(load);await main.evaluate();
  const rpc=async(method,params)=>{
    if(s.offline)throw Error('Network unavailable.');
    if(method==='eth_call')return word(s.held||0);
    if(method==='eth_getTransactionReceipt')return params[0]===paid?mined(false):params[0]===sent?{...mined(true),...(s.reverted?{status:'0x0',logs:[]}:{})}:null;
    return {eth_chainId:'0x38',eth_getCode:'0x',eth_getBalance:'0x51dac207a000',eth_gasPrice:'0x1',eth_getTransactionCount:params[1]==='pending'&&s.pending?'0x1':'0x0',
      eth_blockNumber:s.held?'0x72':'0x64',eth_getLogs:[{transactionHash:paid}]}[method];
  };
  const askQuote=async({s:bill,dry})=>{
    if (!dry && s.noPrice) throw Error('no price');
    const quoteRequest={dry,amount:bill.amount,recipient:bill.ua,refundTo:slot,originAsset:'nep141:bnb-'+TOKEN.USDT.toLowerCase()+'.omdep.near',
      destinationAsset:'nep141:zec.omft.near',swapType:'EXACT_INPUT',slippageTolerance:200,depositType:'ORIGIN_CHAIN',recipientType:'DESTINATION_CHAIN',refundType:'ORIGIN_CHAIN'};
    const quote={amountIn:bill.amount,amountOut:'1234500',minAmountOut:'1209810',amountInUsd:'10',amountOutUsd:'9.71',refundFee:'0',withdrawFee:'32000',
      depositAddress:deposit,timestamp:new Date().toISOString(),deadline:new Date(Date.now()+1200000).toISOString()};
    s.reply={quoteRequest,quote,signature:'ed25519:1111'};return s.reply;
  };
  main.namespace.setupShop({$, el:node,link:(a,b)=>b, local:!s.public,rpc,slotOf:async()=>slot,askQuote,
    toQuote:r=>r.quote,simulate:async()=>({ok:true,data:'0xaabb'}),bscAccount:async()=>s.blocked?new Promise(()=>{}):gas,
    status:async()=>({status:s.status||'SUCCESS',quoteResponse:s.reply,swapDetails:{amountOut:'1234500',depositedAmount:String(input),
      originChainTxHashes:[{hash:sent}],destinationChainTxHashes:[{hash:zcash}]}})});
  const action=async(id,type='click')=>{
    assert.equal(typeof $(id)?.events[type],'function',id+' needs a handler');
    if(type==='change') $(id).checked=true;
    $(id).events[type]({preventDefault(){}});
    await setImmediate();
  };
  const advance=async()=>{
    for(const [fn] of [...timeouts]){ timeouts.delete(fn);fn(); }
    await setImmediate();
  };
  const enter=async()=>{
    await action('shop-form','submit');
    assert.equal($('review').hidden,false,$('notice').textContent);
    await action('save');
  };
  const pay=async()=>{
    await enter();
    s.held=input;
    await action('find');
    assert.equal($('forward').hidden,false,$('notice').textContent);
    assert.ok($('approve').disabled);
    await action('recognize','change');await action('approve');
  };
  await setImmediate();
  return {s,$,action,advance,enter,pay,event};
}

test('public view cannot submit. Storage or gas changes block a request. Manual copy works',async()=>{
  for(const s of [{public:true},{[BOOK]:'corrupt'}]){
    const {$}=await shop(s);
    assert.ok($('write').hidden);
    assert.equal($('shop-form').events.submit,undefined);
  }
  for(const s of [{full:true},{account:backup}]){
    const state=await shop({full:s.full});
    await state.action('shop-form','submit');
    if(s.account)state.s.account=backup;
    await state.action('save');
    assert.ok(state.$('payment').hidden);
    assert.equal(state.s.clip,undefined);
    assert.equal(state.s[BOOK],undefined);
  }
  const {$,enter}=await shop({deny:true});await enter();
  assert.ok($('request').selected);
  assert.match($('notice').textContent,/by hand/);
});

test('restart opens check payment, never a stale request. Recheck before copying it again',async()=>{
  const first=await shop();await first.enter();
  assert.ok(first.s.clip.includes(slot));
  const {$,s,action}=await shop(first.s);
  assert.equal($('payment').hidden,false);
  assert.ok($('share').hidden);
  assert.equal($('request').value,'');
  await action('reshare');
  assert.equal($('request').value,first.s.clip);
  s.held=1n;s.clip='';
  await action('copy-request');
  assert.ok($('share').hidden);
  assert.equal(s.clip,'');
  assert.match($('notice').textContent,/balance/);
});

test('a normal, lost or stalled wallet reply is reconciled on the same saved invoice',async()=>{
  for(const scenario of [{},{lost:true},{silent:true}]){
    const first=await shop(scenario);await first.pay();
    if(scenario.silent)await first.advance();
    assert.equal(first.$('progress').hidden,false,first.$('notice').textContent);
    if(scenario.silent||scenario.lost)assert.equal(first.$('reconcile').hidden,false);
    const {$,action,s}=await shop(scenario);
    if(s.silent||s.lost){
      assert.ok($('forward').hidden);
      $('forward-id').value=paid;await action('refresh');
      assert.equal(JSON.parse(s[BOOK]).hash,undefined);
      $('forward-id').value=sent;await action('refresh');
    }
    assert.equal(JSON.parse(s[BOOK]).hash,sent);
    assert.match($('stage').textContent,/ZEC/);
    assert.match($('advice').textContent,/shielded note/);
    s.offline=true;await action('refresh');
    assert.doesNotMatch($('stage').textContent,/ZEC/);
    assert.match($('notice').textContent,/Network/);
    assert.equal(s.sends,1);
  }
});

test('an expired preview or signed quote drops consent and needs a fresh review',async()=>{
  const {$,s,action,advance,enter}=await shop();
  await action('shop-form','submit');await advance();
  assert.ok($('review').hidden);
  await enter();s.held=input;
  await action('find');await action('recognize','change');
  await advance();
  assert.ok($('approve').disabled);
  await action('again');
  assert.ok($('approve').disabled);
  assert.equal($('recognize').checked,false);
  assert.equal(s.sends,undefined);
});

test('returning with browser Back reopens the record without a fresh copy or stale consent',async()=>{
  const {$,s,enter,action,event}=await shop();
  await enter();
  assert.ok(!$('share').hidden);
  event.pageshow({persisted:true});
  assert.ok($('share').hidden);
  s.held=input;
  await action('find');await action('recognize','change');
  assert.equal($('approve').disabled,false);
  event.pageshow({persisted:true});
  assert.ok($('approve').disabled&&$('forward').hidden);
  assert.ok(!$('payment').hidden);
  assert.equal(s.sends,undefined);
});

test('a stalled wallet connection returns to the form without creating a payable order',async()=>{
  const {$,s,action,advance}=await shop({blocked:true});
  await action('shop-form','submit');
  await advance();
  assert.match($('notice').textContent,/wallet did not respond/i);
  assert.equal(s[BOOK],undefined);assert.equal(s.clip,undefined);
  s.blocked=false;await action('shop-form','submit');
  assert.equal($('review').hidden,false);
});

test('a confirmed transfer survives a quote outage and a decision to come back later',async()=>{
  const first=await shop();
  await first.enter();
  first.s.held=input;
  first.s.noPrice=true;
  await first.action('find');
  const found=JSON.parse(first.s[BOOK]);
  assert.equal(found.payment?.paidHash,paid);
  assert.equal(found.payment?.payer,payer);
  assert.equal(found.attempt,undefined);
  assert.ok(first.$('share').hidden&&first.$('not-shared').hidden);
  assert.match(first.$('notice').textContent,/no price/);
  first.s.noPrice=false;
  const {$,s,action}=await shop(first.s);
  assert.equal($('transfer').value,paid);
  assert.equal($('transfer').readOnly,true);
  await action('find');await action('recognize','change');
  await action('hold');
  assert.ok($('forward').hidden&&$('share').hidden);
  assert.equal($('payment').hidden,false);
  assert.equal($('transfer').value,paid);
  assert.equal(s.sends,undefined);
  assert.equal(JSON.parse(s[BOOK]).attempt,undefined);
});

// The page stops waiting after 90 seconds. A hardware wallet, or a careful reader, can take longer.
test('a wallet prompt answered after the page gave up is recorded, or frees the invoice',async()=>{
  for(const answer of ['sent','declined']){
    let settle;
    const later=new Promise((yes,no)=>{settle=answer==='sent'?()=>yes(sent):()=>no(Object.assign(Error('no'),{code:4001}));});
    later.catch(()=>{});
    const {$,s,pay,advance}=await shop({later});
    await pay();await advance();
    assert.equal($('reconcile').hidden,false);
    assert.equal(JSON.parse(s[BOOK]).hash,undefined);
    settle();for(let i=0;i<4;i++)await setImmediate();
    const v=JSON.parse(s[BOOK]);
    if(answer==='sent')assert.equal(v.hash,sent);
    else {
      assert.equal(v.attempt,undefined);
      assert.equal(v.payment.paidHash,paid);
      assert.equal($('payment').hidden,false);
      assert.match($('notice').textContent,/declined/);
    }
    assert.equal(s.sends,1);
  }
});
test('every way a wallet says no frees the invoice. An unclear error keeps it locked',async()=>{
  for(const [refuse,free] of [[{code:4001},true],[{code:5000},true],[{code:'ACTION_REJECTED'},true],
    [{code:-32603,message:'User rejected the request.'},true],[{code:-32603,message:'Internal error'},false],[{code:-32000},false]]){
    const {$,s,pay}=await shop({refuse});await pay();
    assert.equal(!JSON.parse(s[BOOK]).attempt,free,JSON.stringify(refuse));
    assert.equal($('payment').hidden,!free);
  }
});
test('an attempt that never left can be released, only while the whole payment is still in the slot',async()=>{
  for(const [change,free] of [[{},true],[{held:0n},false],[{held:input-1n},false],[{pending:true},false],[{offline:true},false]]){
    const first=await shop({silent:true});await first.pay();await first.advance();
    const {$,s,action}=await shop(Object.assign(first.s,{silent:false}));
    assert.ok($('release').disabled);
    Object.assign(s,change);
    await action('nothing-sent','change');await action('release');
    assert.equal(!JSON.parse(s[BOOK]).attempt,free,JSON.stringify(change,(k,v)=>typeof v==='bigint'?String(v):v));
    assert.equal($('payment').hidden,!free);
    if(!free)continue;
    await action('find');await action('recognize','change');await action('approve');
    assert.equal(JSON.parse(s[BOOK]).hash,sent);
  }
});
test('a wallet that replaced its transaction can be followed with the new hash',async()=>{
  const {$,s,pay,action}=await shop({first:'0x'+'9'.repeat(64)});await pay();
  assert.match($('stage').textContent,/No mined receipt/);
  assert.equal($('reconcile').hidden,false);
  assert.ok($('nothing-sent-row').hidden);
  $('forward-id').value=paid;await action('refresh');
  assert.equal(JSON.parse(s[BOOK]).hash,'0x'+'9'.repeat(64));
  $('forward-id').value=sent;await action('refresh');
  assert.equal(JSON.parse(s[BOOK]).hash,sent);
  assert.match($('stage').textContent,/ZEC/);
});
test('money left in the slot always comes with the way to move it',async()=>{
  assert.match(read('shop.html'),/id="left"[\s\S]*Money still in the slot[\s\S]*href="index.html#slot"/);
  for(const held of [input-1n,2n*input]){
    const {$,s,enter,action}=await shop();await enter();
    s.held=held;await action('find');
    assert.match($('notice').textContent,/“Money still in the slot”/);
  }
  const back=await shop({reverted:true});await back.pay();
  assert.match(back.$('stage').textContent+back.$('advice').textContent+back.$('notice').textContent,/reverted[\s\S]*“Money still in the slot”/);
  const refund=await shop({status:'REFUNDED'});await refund.pay();
  assert.match(refund.$('advice').textContent,/“Money still in the slot”/);
});
test('a saved invoice this version cannot read is shown, not hidden',async()=>{
  const {$}=await shop({[BOOK]:'{"slot":"'+slot+'"}'});
  assert.match($('notice').textContent,new RegExp(slot));
  const empty=await shop();
  assert.match(empty.$('notice').textContent,/same browser.*port/i);
});
