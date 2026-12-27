// Playwright. Check the browser bundle with public facts and simulated RPC replies only.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAVED } from './receipt.mjs';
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
    let f=sample(SAVED),offline=false,denied=false;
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
          if(q.method==='eth_getTransactionReceipt'){
            if(denied)return r.fulfill({status:403,body:''});
            assert.ok([SAVED.hash,SAVED.attempt.paidHash].includes(q.params[0]));
            return answer(q.params[0]===SAVED.hash?f.sent:f.paid);
          }
        }
      }
      if(u.hostname==='1click.chaindefuser.com'&&u.pathname==='/v0/status'&&method==='GET'){
        calls.push('status');
        assert.equal(u.searchParams.get('depositAddress'),SAVED.attempt.deposit);
        return reply(f.status);
      }
      if(u.hostname==='api.zecblock.com'&&method==='GET'){
        calls.push('zcash');
        assert.equal(u.pathname,'/v1/transactions/'+SAVED.zcash);
        return offline?r.abort():reply(f.zec);
      }
      errors.push(method+' '+u.origin+u.pathname);return r.abort();
    });
    await pg.goto(home);
    assert.deepEqual(calls,[]);
    const within=()=>pg.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
    const first=await pg.evaluate(()=>[...document.querySelectorAll('button')].filter(e=>e.checkVisibility()&&e.getBoundingClientRect().top<innerHeight).map(e=>e.id));
    const bottom=await pg.$eval('#once-sample',e=>e.getBoundingClientRect().bottom);
    assert.ok(await within(),width+'px first screen');
    assert.deepEqual(first,['once-sample']);
    assert.ok(bottom<=height,width+'px preview ends at '+bottom);
    await pg.screenshot({path:join(shots,'home-'+width+'.png')});
    await pg.click('a[href="#verify"]');
    assert.deepEqual(calls,[],'no silent lookups');
    await pg.fill('#ua','keep-this');
    await pg.fill('#backup','keep-this-too');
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
    await pg.locator('#verify').screenshot({path:join(shots,'receipt-'+width+'.png')});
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
    await pg.locator('#verify').screenshot({path:join(shots,'no-zcash-'+width+'.png')});
    offline=false;
    await run('match');
    await pg.close();
    console.log('PASS '+width+'px receipt, changed payment, unavailable nodes, recovery. Preview ends at '+Math.ceil(bottom)+'px.');
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
