// Run with node --experimental-vm-modules --test site/watch.test.mjs. No package install or signer.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { SourceTextModule, SyntheticModule,createContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

const read = f=>readFileSync(new URL(f,import.meta.url),'utf8');
const use = n=>'0x'+n.repeat(40);
const slot=use('1'),gas=use('2'),backup=use('3'),deposit=use('4'),hash='0x'+'5'.repeat(64);
const start=Date.UTC(2026,11,27,23,11,35);
const coin='USDT',text='10';
const bill={slot,coin,text,amount:'10000000000000000000',floor:'0.012',ua:'u1shop',backup};
const waiting={step:'waiting',slot,gas,bill,until:start+3600000};
const preview={step:'preview',slot,gas,bill,id:'draft',balance:'0.00009',reviewUntil:start+180000};
const sent={step:'sent',slot,gas,hash,reason:'Receipt unknown.'};
const cell=()=>({
  hidden:false,disabled:false,textContent:'',value:'',children:[],dataset:{},events:{},classList:{add(){},remove(){}},
  addEventListener(type,fn){this.events[type]=fn;},replaceChildren(...kids){this.children=kids;this.textContent=kids.join('');},
  append(...kids){this.children.push(...kids);this.textContent+=kids.join('');},
  focus(){},scrollIntoView(){},select(){},setAttribute(){},removeAttribute(){}
});
async function page(first=waiting,hashFragment='#once='+'0'.repeat(64)) {
  const els={},timers=new Map(),event={};
  let seq=0,clock=start;
  for(const [,attrs,id] of read('index.html').matchAll(/<\w+\s+([^>]*?\bid="([^"]+)"[^>]*)>/g))
    els[id]=Object.assign(cell(),{hidden:/\bhidden\b/.test(attrs),disabled:/\bdisabled\b/.test(attrs)});
  const $=id=>els[id];
  $('once-coin').value=coin;
  $('backup').value=backup;
  const s={reply:first,sends:[],copies:[],status:null};
  const fetch=async(url,{body})=>{
    assert.equal(url,'/mailslot/receiver');
    const req=JSON.parse(body);
    s.sends.push(req);
    if(!s.reply)throw Error('offline');
    const v=await (typeof s.reply==='function'?s.reply(req):s.reply);
    return {ok:true,json:async()=>v};
  };
  class Now extends Date { static now(){return clock;} }
  const context=createContext({
    location:{hostname:'127.0.0.1',hash:hashFragment},history:{replaceState(){}},
    window:{addEventListener:(e,fn)=>{event[e]=fn;}},
    document:{body:cell(),visibilityState:'visible',addEventListener:(e,fn)=>{event[e]=fn;}},
    navigator:{clipboard:{writeText:async t=>s.copies.push(t)}},fetch,AbortSignal,Date:Now,
    setTimeout(fn,delay){timers.set(++seq,{fn,at:clock+delay});return seq;},clearTimeout:id=>timers.delete(id),
  });
  const units={formatUnits:(n,k)=>String(Number(n)*10**(-k)),parseUnits:v=>BigInt(Math.round(Number(v)*1e18))};
  const invoice={invoice:(coin,text)=>({coin,text,amount:bill.amount}),MAX_BNB:'0.00009',MAX_GAS:90000000000000n,terms:v=>v};
  const addresses={linked:(a,b)=>a===b,ZERO:use('0'),OURS:{ua:'demo',backup:use('a')}};
  const cache=new Map();
  function load(name) {
    if(cache.has(name))return cache.get(name);
    const stub=name==='viem'?units:name==='./addresses.mjs'?addresses:name==='./invoice.mjs'?invoice:null;
    const mod=stub?new SyntheticModule(Object.keys(stub),function(){
      for(const [k,v] of Object.entries(stub))this.setExport(k,v);
    },{context}):new SourceTextModule(read(name),{context,identifier:name});
    cache.set(name,mod);
    return mod;
  }
  const m=load('./receiver.js');await m.link(load);await m.evaluate();
  const copy=btn=>s.copies.push($(btn.dataset.copy).textContent);
  const el=(name,attrs,...kids)=>kids.join('');
  for(const [id,target] of [['once-copy','once-target'],['once-client','once-request']])if($(id))$(id).dataset.copy=target;
  const reset=m.namespace.setupReceiver({$,el,copy,link:(a,b)=>b+' '+a,short:x=>x,getSlot:()=>s.slot,
    computeSlot:async()=>{reset();return s.slot=bill;},liveStatus:async()=>s.status});
  const advance=async ms=>{
    clock+=ms;
    for(const [id,{at,fn}] of [...timers].sort((a,b)=>a[1].at-b[1].at)){
      if(at<=clock&&timers.delete(id))fn();
    }
    await setImmediate();
  };
  const act=async(id,type='click')=>{
    assert.equal(typeof $(id)?.events[type],'function',id);
    $(id).events[type]();
    await setImmediate();
  };
  await setImmediate();
  return {s,$,advance,act,event};
}

test('lost contact retires the old Copy and Cancel actions until a confirmed watch',async()=>{
  const {$,s,advance}=await page();
  assert.ok(!$('once-copy').hidden);
  assert.ok(!$('once-cancel').hidden);
  s.reply=null;
  await advance(4000);
  assert.ok($('once-copy').hidden,'stale copy');
  assert.ok($('once-cancel').hidden,'stale cancel');
  assert.equal($('once-target').textContent,slot);
  assert.match($('once-connect').textContent,/lost/i);
  assert.doesNotMatch($('once-stage').textContent,/Watching/);
  s.reply=waiting;
  await advance(4000);
  assert.ok(!$('once-copy').hidden);
});
test('a reload cannot infer private access or imply that the watch stopped',async()=>{
  for(const fragment of ['#receive','','#once=invalid']){
    const {$,s}=await page(waiting,fragment);
    assert.ok($('once-resume')&&!$('once-resume').hidden);
    assert.match(read('index.html'),/watch may still be running.*terminal link/i);
    assert.ok($('once-tracking').hidden);
    assert.ok($('once-local').hidden);
    assert.ok($('once-arm').disabled);
    assert.deepEqual(s.sends,[]);
  }
});
test('a stopped, cancelled or expired watch keeps a recovery card and full slot',async()=>{
  for(const step of ['stopped','expired','cancelled']){
    const {$}=await page({slot,gas,step,reason:'sample reason'});
    assert.ok(!$('once-tracking').hidden,step+' lost the slot');
    assert.equal($('once-target').textContent,slot);
    assert.ok($('once-copy').hidden&&$('once-cancel').hidden);
    assert.match($('once-message').textContent,/sample reason/);
    assert.ok($('once-links').textContent.includes(slot+'#tokentxns'));
    assert.match($('once-advice').textContent,/check|verify/i);
    assert.match($('once-advice').textContent,/again|top up|second/i);
  }
});
test('an overnight customer deadline is earlier, in UTC, and the message contains one address',async()=>{
  const {$,s,act}=await page();
  await act('once-client');
  assert.equal(s.copies.length,1);
  const text=s.copies[0];
  for(const wanted of [slot,'10 USDT','BNB Smart Chain','56','2026-12-28 00:06 UTC','one transfer'])assert.ok(text.includes(wanted),wanted);
  for(const privateText of [gas,backup,'#once=',bill.ua,'localhost','http'])assert.ok(!text.includes(privateText),privateText);
  assert.equal(text.match(/0x/g).length,1);
  assert.ok(text.split('\n').includes(slot));
  assert.equal(s.sends.at(-1).action,'state');
  s.reply=sent;
  await act('once-copy');
  assert.equal(s.copies.length,1);
  assert.ok($('once-client').hidden);
  assert.ok($('once-tx').textContent.includes(hash));
  assert.match($('once-advice').textContent,/never|do not/i);
});
test('no sharing after the client cutoff, during checking or on a stalled connection',async()=>{
  const {$,s,advance,act,event}=await page();
  await advance(55*60e3);
  assert.ok($('once-copy').hidden&&$('once-client').hidden);
  assert.match($('once-advice').textContent,/deadline/i);
  await act('once-copy');
  assert.deepEqual(s.copies,[]);
  const b=await page();
  b.s.reply={...waiting,step:'checking'};
  await b.advance(4000);
  assert.ok(b.$('once-copy').hidden);
  assert.match(b.$('once-advice').textContent,/wait/i);
  const c=await page();
  c.s.reply=()=>new Promise(()=>{});
  await c.advance(4000);await c.advance(5000);
  assert.ok(c.$('once-copy').hidden);
  assert.ok(c.$('once-cancel').hidden);
  assert.doesNotMatch(c.$('once-stage').textContent,/Watching/);
  event.offline();
  assert.ok($('once-client').hidden);
});
test('one preview computes the slot. Edited or expired terms cannot arm a watch',async()=>{
  const {s,$,act,advance}=await page({step:'idle',gas});
  assert.ok($('once-identity')?.children.includes($('slot-form')));
  s.reply=preview;
  await act('once-preview');
  assert.equal(s.sends.at(-1).action,'preview');
  assert.ok(!$('once-confirm').hidden);
  assert.ok($('once-arm').disabled);
  $('once-agree').checked=true;await act('once-agree','change');
  assert.equal($('once-arm').disabled,false);
  await act('once-coin','change');
  assert.ok($('once-confirm').hidden&&$('once-arm').disabled);
  await act('once-preview');
  $('once-agree').checked=true;await act('once-agree','change');
  await advance(180001);
  assert.ok($('once-confirm').hidden&&$('once-arm').disabled);
  assert.equal(s.sends.filter(x=>x.action==='arm').length,0);
});
test('a receipt, refund, failed or pending swap and payout all name the next check',async()=>{
  for(const step of ['sent','reverted']){
    const {$}=await page({...sent,step});
    assert.ok($('once-tx').textContent.includes(hash));
    assert.ok($('once-links').textContent.includes(slot));
    assert.ok($('once-copy').hidden&&$('once-cancel').hidden);
    assert.match($('once-advice').textContent,/gas|receipt|slot/i);
  }
  const v={...sent,step:'forwarded',coin,paid:'10',deposit,minZatoshi:'1000000'};
  for(const [status,advice] of [[null,/1Click/],['PROCESSING',/hold|wait/i],['REFUNDED',/refund in your slot/],['FAILED',/contact 1Click/],['SUCCESS',/shielded note/]]){
    const {$,s,act}=await page(v);
    s.status=status;await act('once-refresh');
    assert.ok($('once-links').textContent.includes(deposit));
    assert.match($('once-delivery').textContent,advice);
    assert.ok($('once-client').hidden&&$('once-copy').hidden);
  }
});

test('agreeing is separate from preview and a lost arm reply cannot silently rearm',async()=>{
  const {$,s,act}=await page({step:'idle',gas});
  s.reply={...preview,balance:'0'};
  await act('once-preview');
  assert.match($('once-funds').textContent,/add .*BNB/);
  assert.equal(s.sends.filter(x=>x.action==='arm').length,0);
  $('once-agree').checked=true;await act('once-agree','change');
  s.reply=null;
  await act('once-arm');
  assert.ok($('once-confirm').hidden&&$('once-copy').hidden);
  assert.equal($('once-target').textContent,slot);
  s.reply=waiting;
  await act('once-retry');
  assert.equal($('once-share').hidden,false);
  assert.equal(s.sends.filter(x=>x.action==='arm').length,1);
  assert.deepEqual(s.sends.find(x=>x.action==='arm').data,{id:'draft',agree:true});
});
test('a late poll cannot revive a cancelled or different watch',async()=>{
  const {$,s,act,advance}=await page();
  let resolve;
  s.reply=()=>new Promise(r=>{resolve=r;});
  await advance(4000);
  s.reply={step:'cancelled',gas,slot};
  await act('once-cancel');
  resolve(waiting);
  await setImmediate();
  assert.ok($('once-client').hidden);
  assert.ok(!$('once-next').hidden);
  await act('once-next');
  assert.equal($('once-identity').hidden,false);
  assert.equal(s.sends.filter(x=>x.action==='arm').length,0);
  const a=await page();
  a.s.reply={...waiting,slot:use('7'),until:waiting.until+30000};
  await a.act('once-client');
  assert.equal(a.s.copies.length,0);
});
test('an unreported form edit, competing preview or replaced destination invalidates consent',async()=>{
  for(const which of ['amount','slot','tab']){
    const {$,s,act,advance}=await page({step:'idle',gas});
    s.reply=preview;
    await act('once-preview');
    $('once-agree').checked=true;await act('once-agree','change');
    if(which==='amount')$('once-coin').value='USDC';
    if(which==='slot')s.slot={...bill,ua:'u1changed'};
    if(which==='tab'){s.reply={...preview,id:'other'};await advance(4000);}
    await act('once-arm');
    assert.equal(s.sends.filter(x=>x.action==='arm').length,0);
    assert.ok($('once-arm').disabled);
  }
});
