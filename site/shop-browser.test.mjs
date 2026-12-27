// Playwright. No real wallet, RPC, status or quote request. Test the shipped browser bundle.
import { strict as assert } from 'node:assert';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData } from 'viem';
import { factoryAbi, forwardAbi } from './addresses.mjs';
import { FACTORY, OURS, RECEIPTS, TOKEN, TRANSFER, FORWARDED } from './records.mjs';
import { BOOK } from './shop-state.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const root = fileURLToPath(new URL('../',import.meta.url));
const shots = process.env.SHOTS || join(root,'site/shots');
mkdirSync(shots,{recursive:true});
const ua = readFileSync(join(root,'test/ua.txt'),'utf8').trim();
const slot = '0x81951798595cd39994BA24FE2d7D2C35a548772f';
const backup = '0x'+'1'.repeat(40), gas='0x'+'2'.repeat(40), payer='0x'+'3'.repeat(40), deposit='0x'+'4'.repeat(40);
const tx = '0x'+'5'.repeat(64), hash = '0x'+'6'.repeat(64), out='7'.repeat(64);
const units = '10000000000000000000';
const word = n => '0x'+BigInt(n).toString(16).padStart(64,'0');
const money = { amountIn:units, amountInFormatted:'10',amountInUsd:'10',amountOut:'1234500', amountOutFormatted:'0.012345',
  minAmountOut:'1209810',amountOutUsd:'9.71',refundFee:'10000000000000000',withdrawFee:'32000',timeEstimate:150 };
function receipt(forward) {
  const blockHash='0x'+'a'.repeat(64), transactionHash=forward ? hash : tx;
  const meta = {transactionHash, blockHash, blockNumber:forward?'0x72':'0x65',transactionIndex:'0x0'};
  const one = (address,topics,data,logIndex)=>({...meta,address,topics,data,logIndex,removed:false});
  const logs = [one(TOKEN.USDT,[TRANSFER,word(forward?slot:payer),word(forward?deposit:slot)],word(units),'0x1')];
  if (forward) logs.push(one(slot,[FORWARDED,word(TOKEN.USDT),word(deposit)],word(units)+word(1234500).slice(2)+word(1209810).slice(2),'0x2'));
  return {...meta,logs,status:'0x1',from:forward?gas:payer,to:forward?FACTORY:TOKEN.USDT};
}

const browser = await chromium.launch({executablePath:process.env.CHROME || undefined});
const errors=[];
async function tab(width, local, lost=false) {
  const pg = await browser.newPage({viewport:{width,height:800},colorScheme:width>400?'dark':'light'});
  pg.setDefaultTimeout(7500);
  pg.on('pageerror',e=>errors.push(String(e)));
  const base=(local?'http://localhost:8056':'https://mailslot.test')+'/mailslot/';
  const state={ held:0n, calls:[], shots:[], sends:[], stage:'SUCCESS', quote:null };
  await pg.exposeFunction('walletCall',async req=>{
    state.calls.push(req.method);
    if (req.method==='eth_requestAccounts'||req.method==='eth_accounts') return [gas];
    if (req.method==='eth_chainId') return '0x38';
    assert.equal(req.method,'eth_sendTransaction');
    state.sends.push(req.params[0]);
    if (lost) throw Error('wallet response lost');
    return hash;
  });
  await pg.addInitScript(()=>{ window.ethereum={request:req=>window.walletCall(req)}; });
  await pg.route('**/*',async r=>{
    const req=r.request(), u=new URL(req.url());
    const reply=json=>r.fulfill({ json,headers:{ 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type' } });
    if (req.url().startsWith(base) && req.method()==='GET') {
      const file=u.pathname.split('/').pop()||'index.html';
      if (/^[\w.-]+$/.test(file)) return r.fulfill({path:join(root,'site/dist',file)});
    }
    if (req.method()==='OPTIONS') return reply({});
    if (!local) { errors.push('nonlocal request '+u.origin); return r.abort(); }
    if (u.origin===RECEIPTS||u.hostname==='bsc-rpc.publicnode.com') {
      const b=req.postDataJSON();
      const answer=result=>reply({jsonrpc:'2.0',id:b.id,result});
      switch(b.method) {
        case 'eth_chainId': return answer('0x38');
        case 'eth_blockNumber':return answer(state.held?'0x71':'0x64');
        case 'eth_getCode':return answer('0x');
        case 'eth_call': {
          const m=b.params[0];
          if (m.data.startsWith('0x70a08231')) return answer(word(state.held));
          if (!m.from) {
            const call=decodeFunctionData({abi:factoryAbi,data:m.data});
            assert.equal(call.functionName,'slotOf');
            assert.deepEqual(call.args,[ua,backup]);
            return answer(word(slot));
          }
          assert.equal(m.from,gas);
          assert.equal(m.to,FACTORY);
          assert.equal(b.params.length,2);
          state.shots.push(m.data);
          return answer(word(slot));
        }
        case 'eth_getBalance':return answer('0x'+(90000000000000n).toString(16));
        case 'eth_gasPrice': return answer('0x5f5e100');
        case 'eth_getTransactionCount':return answer('0x0');
        case 'eth_getLogs':return answer([{transactionHash:tx}]);
        case 'eth_getTransactionReceipt':
          assert.ok([tx,hash].includes(b.params[0]));
          return answer(receipt(b.params[0]===hash));
      }
    }
    if (u.hostname==='1click.chaindefuser.com') {
      if (u.pathname.endsWith('/quote')) {
        const q=req.postDataJSON();
        assert.equal(q.amount,units); assert.equal(q.recipient,ua); assert.equal(q.refundTo,slot.toLowerCase());
        const quoteResponse={quoteRequest:q, timestamp:new Date().toISOString(), signature:'ed25519:'+'1'.repeat(64),
          quote:{...money,deadline:new Date(Date.now()+3600000).toISOString(),timeWhenInactive:new Date(Date.now()+3600000).toISOString(),
            ...(q.dry ? {} : {depositAddress:deposit})}};
        if (!q.dry) { assert.deepEqual(q.connectedWallets,[payer]); state.quote=quoteResponse; }
        return reply(quoteResponse);
      }
      if (u.pathname.endsWith('/status')) {
        assert.equal(u.searchParams.get('depositAddress'),deposit);
        return reply({status:state.stage,quoteResponse:state.quote,swapDetails:{amountOut:'1234500',depositedAmount:units,
          originChainTxHashes:[{hash}],destinationChainTxHashes:[{hash:out}]}});
      }
    }
    errors.push(req.method()+' '+u.origin); return r.abort();
  });
  await pg.goto(base+'shop.html');
  return {pg,state};
}
async function shot(pg,label) {
  assert.ok(await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label);
  await pg.screenshot({path:join(shots,label+'.png'),fullPage:true});
}
try {
  const pub=await tab(390,false);
  assert.ok(await pub.pg.isHidden('#write'));
  assert.ok(await pub.pg.isHidden('#approve'));
  assert.deepEqual(pub.state.calls,[]);
  await pub.pg.close();
  for (const width of [320,390,1280]) {
    const lost=width===390;
    const {pg,state}=await tab(width,true,lost);
    await pg.waitForSelector('#write');
    await shot(pg,'shop-new-'+width);
    await pg.fill('#destination',OURS.ua); await pg.fill('#spare',backup);
    await pg.click('#preview');
    await pg.waitForFunction(()=>document.querySelector('#notice').textContent.includes('example'));
    assert.equal(state.calls.length,0);
    await pg.fill('#destination',ua); await pg.click('#preview');
    await pg.waitForSelector('#review');
    assert.match(await pg.innerText('#estimate'),/0\.0120981 ZEC/);
    assert.equal(state.quote,null);
    await shot(pg,'shop-review-'+width);
    await pg.click('#save');
    await pg.waitForSelector('#payment');
    assert.equal(await pg.getAttribute('#details a[href$="#tokentxns"]','href'),'https://bscscan.com/address/'+slot+'#tokentxns');
    const text=await pg.inputValue('#request');
    assert.ok(text.includes(slot)&&text.includes('10 USDT')&&!text.includes(ua)&&!text.includes(backup)&&!text.includes(gas));
    await pg.reload();
    await pg.waitForSelector('#payment');
    assert.ok(await pg.isHidden('#share'));
    await pg.click('#reshare');
    await pg.waitForSelector('#share');
    assert.equal(await pg.inputValue('#request'),text);
    state.held=1n;
    await pg.click('#find');
    await pg.waitForFunction(()=>document.querySelector('#notice').textContent.includes('less'));
    assert.ok(await pg.isHidden('#share'));
    assert.equal(state.sends.length,0);
    state.held=BigInt(units);
    await pg.click('#find'); await pg.waitForSelector('#forward');
    assert.ok(await pg.isDisabled('#approve'));
    assert.ok((await pg.innerText('#offer')).includes(payer));
    await shot(pg,'shop-forward-'+width);
    if (width===320) {
      await pg.click('#hold');
      await pg.waitForSelector('#payment');
      await pg.reload();
      await pg.waitForSelector('#payment');
      assert.equal(await pg.inputValue('#transfer'),tx);
      assert.ok(await pg.isHidden('#not-shared'));
      assert.equal(state.sends.length,0);
      await pg.click('#find'); await pg.waitForSelector('#forward');
    }
    await pg.check('#recognize'); await pg.click('#approve');
    await pg.waitForSelector('#progress');
    const saved=await pg.evaluate(key=>JSON.parse(localStorage.getItem(key)),BOOK);
    assert.equal(saved.attempt.paidHash,tx); assert.equal(saved.attempt.deposit,deposit);
    assert.equal(state.sends.length,1); assert.equal(state.shots.length,width===320?3:2);
    const sent=state.sends[0];
    assert.equal(sent.data,state.shots.at(-1));
    assert.equal(sent.value,'0x0'); assert.equal(sent.to,FACTORY);
    const parsed=decodeFunctionData({abi:forwardAbi,data:sent.data});
    assert.equal(parsed.functionName,'openAndForward');
    assert.equal(parsed.args[0],ua); assert.equal(parsed.args[1],backup);
    assert.equal(parsed.args[2].toLowerCase(),TOKEN.USDT.toLowerCase());
    assert.equal(parsed.args[3].amount,BigInt(units));
    assert.equal(parsed.args[3].depositAddress,deposit);
    if (lost) {
      assert.equal(saved.hash,undefined);
      await pg.reload();
      await pg.waitForSelector('#reconcile');
      assert.ok(await pg.isHidden('#approve'));
      await pg.fill('#forward-id',hash); await pg.click('#refresh');
    }
    await pg.waitForFunction(()=>document.querySelector('#stage').textContent.includes('ZEC'));
    assert.match(await pg.innerText('#advice'),/shielded note/);
    await shot(pg,'shop-status-'+width);
    for (const [status,words] of [['REFUNDED','refund'],['FAILED','failure']]) {
      state.stage=status;
      await pg.reload();
      await pg.waitForFunction(t=>document.querySelector('#stage').textContent.includes(t),words);
    }
    assert.equal(state.sends.length,1);
    await pg.close();
    console.log('PASS local one-invoice path at '+width+'px'+(lost?', including a lost wallet reply':''));
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
