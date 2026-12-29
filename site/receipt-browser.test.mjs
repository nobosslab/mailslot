// Playwright. Check the browser bundle with public facts and simulated RPC replies only.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAVED, SHOP, AUTO, OUTSIDE } from './receipt.mjs';
import { RECEIPTS, FACTORY } from './records.mjs';
import { sample } from './saved-fixture.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const dist = fileURLToPath(new URL('./dist/',import.meta.url));
const shots = process.env.SHOTS || join(dist,'../shots');
mkdirSync(shots,{recursive:true});
const home='https://mailslot.test/mailslot/';
const browser = await chromium.launch({executablePath:process.env.CHROME || undefined});
const errors=[];
try {
  for(const [width,height] of [[320,740],[390,660],[402,687],[1280,720]]){
    const pg=await browser.newPage({viewport:{width,height},colorScheme:width>400?'dark':'light'});
    pg.setDefaultTimeout(7500);
    const calls=[];
    let f=sample(AUTO),record=AUTO,offline=false,denied=false;
    await pg.addInitScript(()=>{
      window.requests=[];
      const request=async e=>{window.requests.push(e.method);throw Error('No wallet in this test');};
      window.ethereum={request};
      window.noirwallet={isNoirWallet:true,zcash:{request,connect:request}};
    });
    pg.on('pageerror',e=>errors.push(String(e)));
    await pg.route('**/*',async r=>{
      const req=r.request(),u=new URL(req.url()),method=req.method();
      const reply=json=>r.fulfill({json,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type'}});
      if(req.url().startsWith(home) && method==='GET'){
        const name=u.pathname.split('/').pop()||'index.html';
        if(/^[\w.-]+$/.test(name))return r.fulfill({path:join(dist,name)});
      }
      if(method==='OPTIONS')return reply({});
      if(u.hostname==='mailslot.nobosslab.com' && method==='GET')return reply({open:false,now:Date.now()});
      if((u.hostname==='bsc-rpc.publicnode.com'||u.origin===RECEIPTS)&&method==='POST'){
        const q=req.postDataJSON();
        const answer=result=>reply({jsonrpc:'2.0',id:q.id,result});
        calls.push(q.method);
        if(u.hostname==='bsc-rpc.publicnode.com'&&q.method==='eth_call'){
          assert.equal(q.params[0].to,FACTORY);
          assert.equal(q.params[1],'latest');
          assert.equal(q.params.length,2);
          return answer('0x'+f.slot.slice(2).padStart(64,'0'));
        }
        if(u.origin===RECEIPTS){
          if(q.method==='eth_chainId')return answer(f.chain);
          if(q.method==='eth_getBlockByNumber'){
            assert.ok(record===SHOP || record===AUTO || record===OUTSIDE);
            assert.equal(q.params[1],false);
            assert.ok([f.first.number,f.last.number].includes(q.params[0]));
            return answer(q.params[0]===f.first.number?f.first:f.last);
          }
          if(q.method==='eth_getTransactionReceipt'){
            if(denied)return r.fulfill({status:403,body:''});
            assert.ok([record.hash,record.attempt.paidHash].includes(q.params[0]));
            return answer(q.params[0]===record.hash?f.sent:f.paid);
          }
        }
      }
      if(u.hostname==='1click.chaindefuser.com'&&u.pathname==='/v0/status'&&method==='GET'){
        calls.push('status');
        assert.equal(u.searchParams.get('depositAddress'),record.attempt.deposit);
        return reply(f.status);
      }
      if(u.hostname==='mainnet.api.bridge.nearone.org'&&method==='GET'){
        assert.ok(record===SHOP || record===AUTO || record===OUTSIDE);
        assert.equal(u.pathname,'/api/v4/transfers/transfer');
        assert.equal(u.search,'?transaction_hash='+record.near);
        calls.push('bridge');
        return reply(f.bridge);
      }
      if(u.hostname==='api.zecblock.com'&&method==='GET'){
        calls.push('zcash');
        assert.equal(u.pathname,'/v1/transactions/'+record.zcash);
        return offline?r.abort():reply(f.zec);
      }
      errors.push(method+' '+u.origin+u.pathname);return r.abort();
    });
    await pg.goto(home);
    assert.deepEqual(calls,[]);
    const within=()=>pg.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    const first=await pg.evaluate(()=>[...document.querySelectorAll('button')].filter(e=>e.checkVisibility()&&e.getBoundingClientRect().top<innerHeight).map(e=>e.id));
    const bottom=await pg.$eval('#verify-auto',e=>e.getBoundingClientRect().bottom);
    assert.ok(await within(),width+'px first screen');
    assert.deepEqual(first,['verify-auto']);
    assert.ok(await pg.$eval('#shop-start',e=>e.getBoundingClientRect().top)>bottom);
    assert.ok(await pg.isVisible('#once-sample'));
    assert.equal(await pg.innerText('.proof-paths a[href="#receive"]'),'Preview an invoice without a wallet');
    assert.ok(await pg.evaluate(()=>{
      const box=id=>document.getElementById(id).getBoundingClientRect();
      return box('verify-auto').bottom<box('once-sample').top &&
        box('once-sample').bottom<box('shop-start').top &&
        box('once-sample').bottom-box('receive').top<innerHeight;
    }));
    assert.equal(await pg.locator('#verify-auto').isEnabled(),true);
    assert.ok(bottom<=height,width+'px proof ends at '+bottom);
    await pg.screenshot({path:join(shots,'home-'+width+'.png')});
    assert.equal(await pg.locator('#proceeds tbody tr').count(),3);
    assert.deepEqual(await pg.locator('#proceeds tbody td:last-child').allTextContents(),['1.68 USD','4.66 USD','24.51 USD']);
    assert.match(await pg.innerText('#estimate-method'),/100 USDT.*98[.]94 USD.*outside/);
    assert.match(await pg.innerText('#proceeds'),/12:30 UTC.*24[.]43 USD/);
    assert.match(await pg.innerText('#proceeds'),/lower minimum/);
    assert.deepEqual(await pg.locator('#ten-payments dd').allTextContents(),['0.02138575 ZEC','0.02218575 ZEC','0.00080000 ZEC']);
    for (const id of ['proceeds','ten-payments']) {
      assert.equal(await pg.getAttribute('.proof-paths a[href="#'+id+'"]','href'),'#'+id);
      await pg.locator('#'+id).screenshot({path:join(shots,id+'-'+width+'.png')});
      assert.ok(await within(),width+'px '+id);
    }
    await pg.evaluate(()=>window.scrollTo(0,0));
    await pg.click('a[href="#verify"]');
    assert.deepEqual(calls,[],'no silent lookups');
    await pg.fill('#ua','keep-this');
    await pg.fill('#backup','keep-this-too');
    assert.ok(!await pg.isVisible('#verify-shop'));
    assert.equal(await pg.locator('#invoice-movie').getAttribute('src'),null);
    const checkAuto=async expected=>{
      await pg.click('#verify-auto');
      await pg.waitForFunction(()=>!document.getElementById('verify-auto').disabled);
      assert.equal(await pg.getAttribute('#auto-summary','data-outcome'),expected);
      assert.ok(await pg.isHidden('#shop-result') && await pg.isHidden('#verify-result'));
      assert.deepEqual(await pg.evaluate(()=>window.requests),[]);
      assert.equal(await pg.inputValue('#ua'),'keep-this');
      assert.equal(await pg.inputValue('#backup'),'keep-this-too');
      assert.ok(await within(),width+'px automatic receipt');
    };
    await checkAuto('match');
    assert.deepEqual(calls.splice(0).sort(),['eth_chainId','eth_getTransactionReceipt','eth_getTransactionReceipt',
      'eth_getBlockByNumber','eth_getBlockByNumber','status','zcash','bridge'].sort());
    assert.match(await pg.innerText('#auto-bnb'),/5 USDT.*15 seconds.*0\.0000683956/);
    assert.match(await pg.innerText('#auto-summary'),/111 seconds/);
    assert.match(await pg.innerText('#auto-status'),/0\.00573447/);
    assert.match(await pg.innerText('#auto-zcash'),/0\.00580447.*3,725,944/);
    assert.match(await pg.innerText('#auto-bridge'),/605,447.*15,000.*580,447/);
    assert.match(await pg.innerText('#auto-limits'),/cannot establish.*wallet balance/);
    assert.ok(await pg.locator('#auto-limits').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
    await pg.locator('#verify').screenshot({path:join(shots,'auto-receipt-'+width+'.png')});
    f.status.swapDetails.amountOut='580447';
    await checkAuto('incomplete');
    assert.equal(await pg.getAttribute('#auto-status','data-outcome'),'mismatch');
    assert.equal(await pg.getAttribute('#auto-bridge','data-outcome'),'mismatch');
    f=sample(AUTO);offline=true;
    await checkAuto('incomplete');
    assert.equal(await pg.getAttribute('#auto-zcash','data-outcome'),'unavailable');
    offline=false;await checkAuto('match');
    await pg.click('#manual-invoice summary');
    f=sample(SHOP);record=SHOP;calls.length=0;
    const checkShop=async expected=>{
      await pg.click('#verify-shop');
      await pg.waitForFunction(()=>!document.getElementById('verify-shop').disabled);
      assert.equal(await pg.getAttribute('#shop-summary','data-outcome'),expected);
      assert.equal(await pg.isHidden('#verify-result'),true);
      assert.deepEqual(await pg.evaluate(()=>window.requests),[]);
      assert.equal(await pg.inputValue('#ua'),'keep-this');
      assert.equal(await pg.inputValue('#backup'),'keep-this-too');
      assert.ok(await within(),width+'px shop receipt');
    };
    await checkShop('match');
    assert.deepEqual(calls.splice(0).sort(),['eth_chainId','eth_getTransactionReceipt','eth_getTransactionReceipt',
      'eth_getBlockByNumber','eth_getBlockByNumber','status','zcash','bridge'].sort());
    assert.match(await pg.innerText('#shop-bnb'),/2 USDT.*22 seconds/);
    assert.match(await pg.innerText('#shop-summary'),/108 seconds/);
    const limits = pg.locator('#shop-summary + #shop-limits');
    assert.ok(await limits.isVisible());
    assert.match(await limits.innerText(),/NoirWallet showed 0\.002311 ZEC.*0\.00012000 ZEC.*network fee/);
    assert.match(await pg.innerText('#shop-result'),/BNB Chain and 1Click publish the Zcash address/);
    assert.match(await pg.innerText('#shop-bridge'),/251,116.*32,000.*10,000.*22,000.*231,116/);
    assert.equal(await pg.getAttribute('#shop-bridge','data-outcome'),'match');
    assert.ok(await limits.evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
    assert.match(await pg.innerText('#verify .comparison'),/1\.74 USD.*1\.84 USD.*1\.83 USD/);
    assert.match(await pg.innerText('#shop-zcash'),/0\.00231116.*intended destination address.*pool movement alone cannot show who received/);
    assert.match(await pg.innerText('#shop-status'),/0\.00219116/);
    await pg.locator('#verify').screenshot({path:join(shots,'shop-receipt-'+width+'.png')});
    f.bridge.transfers[0].utxo_meta.relayer_fee='22000';
    await checkShop('incomplete');
    assert.equal(await pg.getAttribute('#shop-bridge','data-outcome'),'mismatch');
    assert.equal(await pg.getAttribute('#shop-zcash','data-outcome'),'match');
    assert.doesNotMatch(await pg.innerText('#shop-summary'),/records match/);
    f=sample(SHOP);
    f.last.timestamp='0x0';
    await checkShop('incomplete');
    assert.equal(await pg.getAttribute('#shop-bnb','data-outcome'),'mismatch');
    f=sample(SHOP);offline=true;
    await checkShop('incomplete');
    assert.equal(await pg.getAttribute('#shop-zcash','data-outcome'),'unavailable');
    assert.doesNotMatch(await pg.innerText('#shop-summary'),/Public records match/);
    offline=false;await checkShop('match');
    // Test a substituted address in both sources without shipping the recipient's
    // address in the fixture. A live read of the saved records is a separate check.
    record=OUTSIDE;f=sample({...OUTSIDE,ua:AUTO.ua});calls.length=0;
    await pg.click('.proof-paths a[href="#report"]');
    assert.equal(await pg.isVisible('#verify-outside'),true);
    assert.deepEqual(calls,[]);
    const checkOutside=async () => {
      await pg.click('#verify-outside');
      await pg.waitForFunction(()=>!document.getElementById('verify-outside').disabled);
      assert.equal(await pg.getAttribute('#outside-summary','data-outcome'),'incomplete');
      assert.deepEqual(await pg.evaluate(()=>window.requests),[]);
      assert.equal(await pg.inputValue('#ua'),'keep-this');
      assert.equal(await pg.inputValue('#backup'),'keep-this-too');
      assert.ok(await within(),width+'px report receipt');
    };
    await pg.locator('#report').screenshot({path:join(shots,'report-'+width+'.png')});
    await checkOutside();
    assert.deepEqual(calls.splice(0).sort(),['eth_chainId','eth_getTransactionReceipt','eth_getTransactionReceipt',
      'eth_getBlockByNumber','eth_getBlockByNumber','status','zcash','bridge'].sort());
    assert.equal(await pg.getAttribute('#outside-bnb','data-outcome'),'match');
    assert.equal(await pg.getAttribute('#outside-zcash','data-outcome'),'match');
    assert.equal(await pg.getAttribute('#outside-status','data-outcome'),'mismatch');
    assert.equal(await pg.getAttribute('#outside-bridge','data-outcome'),'mismatch');
    assert.match(await pg.innerText('#outside-status'),/Different Zcash address/);
    assert.ok(await pg.isVisible('#outside-limits'));
    f.paid.effectiveGasPrice='0x0';
    await checkOutside();
    assert.equal(await pg.getAttribute('#outside-bnb','data-outcome'),'mismatch');
    f=sample(SAVED);record=SAVED;calls.length=0;
    await pg.click('a[href="#rounding"]');
    const run=async expected=>{
      await pg.click('#verify-receipt');
      await pg.waitForFunction(()=>!document.getElementById('verify-receipt').disabled);
      assert.equal(await pg.getAttribute('#verify-summary','data-outcome'),expected);
      assert.deepEqual(await pg.evaluate(()=>window.requests),[]);
      assert.equal(await pg.inputValue('#ua'),'keep-this');
      assert.equal(await pg.inputValue('#backup'),'keep-this-too');
      assert.ok(await within(),width+'px receipt');
    };
    await run('match');
    assert.equal(await pg.getAttribute('#verify-control','data-outcome'),'rejected');
    assert.match(await pg.innerText('#verify-control'),/190,617,729,032/);
    assert.match(await pg.innerText('#verify-zcash'),/0\.01006362/);
    assert.match(await pg.innerText('#verify-status'),/0\.00999362/);
    assert.deepEqual(calls.sort(),['eth_call','eth_chainId','eth_getTransactionReceipt','eth_getTransactionReceipt','status','zcash'].sort());
    await pg.locator('#rounding').screenshot({path:join(shots,'receipt-'+width+'.png')});
    f.paid.logs[0].data='0x'+'0'.repeat(64);
    await run('incomplete');
    assert.equal(await pg.getAttribute('#verify-bnb','data-outcome'),'mismatch');
    assert.equal(await pg.getAttribute('#verify-control','data-outcome'),'skipped');
    f=sample(SAVED);denied=true;
    await run('incomplete');
    assert.equal(await pg.getAttribute('#verify-bnb','data-outcome'),'unavailable');
    assert.doesNotMatch(await pg.innerText('#verify-result'),/Rejected as expected/);
    denied=false;offline=true;
    await run('incomplete');
    assert.equal(await pg.getAttribute('#verify-zcash','data-outcome'),'unavailable');
    await pg.locator('#rounding').screenshot({path:join(shots,'no-zcash-'+width+'.png')});
    offline=false;
    await run('match');
    await pg.close();
    console.log('PASS '+width+'px shop and rounding, changed payment, unavailable nodes, recovery. Proof ends at '+Math.ceil(bottom)+'px.');
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
