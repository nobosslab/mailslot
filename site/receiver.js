// Public: a dry price and rehearsal. Only the private loopback link can start a receiver.
import { formatUnits, parseUnits } from 'viem';
import { invoice, MAX_BNB, MAX_GAS, terms } from './invoice.mjs';
import { OURS, ZERO, linked } from './addresses.mjs';
import { requestText } from './shop-state.mjs';

const utc = t => new Date(t).toISOString().slice(0,16).replace('T',' ') + ' UTC';
const deadline = v => Math.floor((v.until - 5 * 60000) / 60000) * 60000;
const ended = step => ['cancelled','stopped','expired'].includes(step);
const terminal = step => ['forwarded','reverted'].includes(step);
const labels = {
  pricing:'Checking a preview', opening:'Checking the empty slot and gas wallet',
  waiting:'Watching for payment', checking:'Checking the slot and quote',
  sent:'Transaction recorded. Checking for a receipt.',
  forwarded:'Forwarded on BNB Chain. Check delivery below.',
  reverted:'The transaction reverted.', cancelled:'Watch cancelled', expired:'Time ran out', stopped:'Receiver stopped',
};
const advice = {
  pricing:'Wait for the preview. If another tab is preparing it, return there. Do not share yet.',
  opening:'Wait for “Watching for payment” before sharing the customer request.',
  checking:'Wait for the balance and quote checks. If this takes several minutes, inspect the slot and the receiver terminal. Do not request another payment.',
  sent:'The recorded forward may still be pending or may never have reached the network. Check the transaction, gas wallet and slot. Do not send again.',
  forwarded:'Check the deposit and 1Click report below. Verify the customer and shielded note before delivery. No automatic retry.',
  reverted:'Gas may be spent. Check the slot, gas wallet and outgoing transfers. No automatic retry. Do not ask for a second payment.',
};
const late = 'The customer deadline has passed. Stop sharing. A payment may still arrive. Check the slot and do not request another transfer.';
const stopped = 'Check the slot, token, amount and outgoing transfers. Ask the customer for their transaction hash. Do not top up or pay again. If funds remain, check for pending activity before using the manual page or your backup.';
const lost = 'Contact lost. The watch may still be running. Reopen the private link and check the terminal. Do not share the slot or send again.';

export function setupReceiver({ $, el, getSlot, computeSlot, copy, askQuote, liveStatus, link, short }) {
  const match = location.hostname === '127.0.0.1' && /^#once=([a-f0-9]{64})$/.exec(location.hash);
  const local = !!match;
  const note = text => { $('once-message').textContent = text; };
  const error = text => { $('once-error').textContent = text; };
  const amount = () => invoice($('once-coin').value, $('once-amount').value.trim().replace(',', '.'));
  const kv = (key, value) => el('tr', {}, el('th', {}, key), el('td', {}, value));
  const hide = (ids, value=true) => { for (const id of ids) $(id).hidden=value; };
  let revision = 0, review = null, active = local, pending = false;
  let latest = null, acknowledged = false, serial = 0, connected = false;
  let poll, lease, cutoff, expires, repeat, gettingStatus = false;
  function reset() {
    revision++;
    clearTimeout(expires);
    review = null;
    $('once-agree').checked = false;
    $('once-arm').disabled = true;
    hide(['once-confirm','once-local','once-terms','once-rehearse','once-play']);
    if (!active) { error(''); note(''); }
  }
  async function send(action, data = {}) {
    if (!local) throw Error('Open the private receiver link from your terminal.');
    const start = Date.now();
    const r = await fetch('/mailslot/receiver', { method:'POST', credentials:'omit', cache:'no-store',
      headers:{ authorization:'Bearer '+match[1], 'content-type':'application/json' },
      body:JSON.stringify({ action, data }), signal:AbortSignal.timeout(action==='state'?6000:35000) });
    const v = await r.json();
    if (!r.ok) throw Error(v.error || 'Check the terminal and reopen its private link.');
    if (action==='state' && Date.now()-start>6000) throw Error('Status too old.');
    return v;
  }
  function show(b, identity, demo) {
    $('once-table').replaceChildren(
      kv('Invoice', b.text + ' ' + b.coin + (demo ? ' · Preview only, nothing sent' : ' on BNB Chain')),
      ...(!demo ? [
        kv('For', el('span', { class: 'addr' }, identity.ua)),
        kv('Slot', el('span', { class: 'addr' }, identity.slot)),
        kv('Backup', el('span', { class: 'addr' }, identity.backup)),
      ] : []),
      kv('Estimate after swap fees', el('span', { class: 'expected' }, b.expected + ' ZEC')),
      kv('Receiver minimum', b.floor + ' ZEC, up to 2% below the preview. At payment the receiver asks for a tighter 1% limit and checks your original minimum again. Only the receiver on your computer enforces this. Someone else can forward first at a lower rate under the contract’s rules.'),
      kv('Swap cost', 'About ' + b.cost + ' USD now, including a ' + b.payoutFee + ' ZEC payout fee. No service fee.'),
      kv('Gas cap', MAX_BNB + ' BNB from your gas wallet. Failed calls can cost gas.'),
      kv('If refunded', 'Back to this slot. ' + (demo ? '' : 'Fee now ' + b.refund + ' ' + b.coin + '. ') + 'Fee up to ' + b.maxRefund + ' ' + b.coin + ' instead of a payout.'),
      kv('Window', 'Checks must finish and submission must start within one hour. The swap can finish later.'));
    $('once-terms').hidden = false;
  }
  function setup(hidden) {
    hide(['once-inputs','once-identity','once-intro','once-first'],hidden);
    if (hidden) hide(['once-local']);
  }
  function noSharing() {
    clearTimeout(cutoff);
    hide(['once-share','once-copy','once-client']);
    $('once-request').textContent = '';
  }
  function suspend() {
    clearTimeout(lease);
    noSharing();
    hide(['once-next','once-cancel','once-refresh']);
  }
  function offline() {
    if (terminal(latest?.step)) return;
    suspend();
    connected = false;
    active = true;
    reset();
    setup(true);
    $('once-retry').hidden = false;
    $('once-connect').textContent = lost;
    if (latest?.slot) {
      $('once-tracking').hidden = false;
      $('once-target').textContent = latest.slot;
      lookups(latest);
    }
    $('once-stage').textContent = 'Last known invoice · status unknown';
    $('once-state').textContent = '';
    $('once-advice').textContent = 'Check the slot and gas wallet. A stopped command ends an unsent watch. Reopening the browser cannot cancel an attempt.';
  }
  function paymentRequest(v) {
    const due = deadline(v);
    if (!Number.isSafeInteger(due) || Date.now() >= due) {
      noSharing();
      $('once-advice').textContent = late;
      return;
    }
    $('once-advice').textContent = 'Customer deadline ' + utc(due) + '. Allow five blocks and a price check. Keep the command online. A partial payment can stop the watch.';
    $('once-request').textContent = requestText({...v.bill,slot:v.slot},utc(due));
    hide(['once-share','once-copy','once-client'],false);
    cutoff = setTimeout(()=>{ noSharing(); $('once-advice').textContent = late; },due-Date.now());
  }
  function render(v) {
    // Keep focus and a manual text selection on unchanged polls.
    if (connected && v.step==='waiting' && latest?.step==='waiting' && latest.slot===v.slot &&
        latest.until===v.until && latest.bill.amount===v.bill.amount && latest.bill.coin===v.bill.coin &&
        !$('once-share').hidden && Date.now()<deadline(v)) {
      clearTimeout(lease);
      lease = setTimeout(offline,8000);
      return;
    }
    suspend();
    if (v.step !== latest?.step || v.slot !== latest?.slot) acknowledged = false;
    latest = v;
    connected = true;
    $('once-connect').textContent = 'Connected to the receiver on this computer.';
    $('once-retry').hidden = true;
    active = !['idle','preview'].includes(v.step) && !(ended(v.step) && acknowledged);
    setup(active);
    $('once-tracking').hidden = !active;
    if (!active) {
      if (review && (review.id !== v.id || Date.now() >= review.reviewUntil)) {
        reset();
        note('The preview expired or changed. Check the addresses and preview again.');
      } else if (v.step === 'preview' && !review) {
        note('No consent here. Review the current addresses and preview again before opting in.');
      }
      return;
    }
    reset();
    note(v.reason || '');
    error('');
    $('once-stage').textContent = labels[v.step] || 'Check the receiver.';
    $('once-target').textContent = v.slot || 'Check your order record.';
    $('once-state').textContent = v.until && v.bill ?
      'Exactly ' + v.bill.text + ' ' + v.bill.coin + ' on BNB Smart Chain. Minimum quoted payout ' +
      v.bill.floor + ' ZEC. The receiver must start submission by ' + new Date(v.until).toUTCString() + '. Delivery can be later.' :
      v.cost ? 'Gas used ' + v.cost + ' BNB.' : '';
    $('once-advice').textContent = advice[v.step] || stopped;
    const tx = $('once-tx');
    tx.replaceChildren();
    if (v.hash) tx.append('Transaction ',link('https://bscscan.com/tx/'+v.hash,short(v.hash)));
    lookups(v);
    $('once-next').hidden = !ended(v.step);
    $('once-cancel').hidden = !['opening','waiting','checking'].includes(v.step);
    $('once-refresh').hidden = !['sent','forwarded'].includes(v.step);
    if (v.step === 'waiting') paymentRequest(v);
    if (!terminal(v.step) && !ended(v.step)) lease = setTimeout(offline,8000);
    if (v.step === 'forwarded') {
      $('once-state').textContent += ' Sent ' + v.paid + ' ' + v.coin + ' for a quoted minimum of ' + formatUnits(BigInt(v.minZatoshi),8) + ' ZEC.';
      const box = $('once-status');
      if (box.dataset.deposit !== v.deposit) {
        box.dataset.deposit = v.deposit;
        box.dataset.coin = v.coin;
        box.dataset.forward = v.hash;
        box.dataset.minimum = v.minZatoshi;
        box.hidden = false;
        delivery();
      }
    }
  }
  function lookups(v) {
    const links = $('once-links');
    links.replaceChildren('Check on BscScan ');
    for (const [address,label] of [[v.slot,'Slot transfers'],[v.gas,'Gas wallet'],[v.deposit,'Deposit']]) {
      if (address) links.append(' · ',link('https://bscscan.com/address/'+address+(address===v.slot?'#tokentxns':''),label));
    }
  }
  async function delivery() {
    if (gettingStatus) return;
    clearTimeout(repeat);
    gettingStatus = true;
    const box = $('once-status'), line = $('once-delivery');
    $('once-refresh').disabled = true;
    line.textContent = 'Checking the deposit. Keep the order on hold.';
    try {
      const status = await liveStatus(box);
      if (['SUCCESS','FAILED','REFUNDED'].includes(status)) {
        line.textContent = status === 'SUCCESS' ?
          '1Click reports a payout. Check the shielded note in your wallet and verify who paid. Contact 1Click if the note is missing.' :
          status === 'REFUNDED' ? 'Check the refund in your slot. It may be less a fee. Hold the order. No second swap will start.' :
            'Hold the order. Check the deposit and contact 1Click. A refund is not guaranteed. No second swap will start.';
        if (status !== 'SUCCESS') {
          const path = status === 'REFUNDED' ? $('once-target').textContent : box.dataset.deposit;
          line.append(' ',link('https://bscscan.com/address/'+path,
            status === 'REFUNDED' ? 'Check slot balance on BscScan' : 'See deposit on BscScan'), ' · ',
            link('https://github.com/nobosslab/mailslot/blob/main/docs/receiver.md#where-the-payment-is','Recovery guide'));
        }
      } else {
        line.textContent = (status ? 'Waiting for 1Click.' : '1Click status unavailable.') +
          ' Check the deposit if delayed. Keep the order on hold and never pay twice. Checking every 15 seconds.';
        repeat = setTimeout(delivery,15000);
      }
    } finally { gettingStatus = false; $('once-refresh').disabled = false; }
  }
  function queue() {
    clearTimeout(poll);
    if (!terminal(latest?.step)) poll = setTimeout(()=>sync(),4000);
  }
  async function sync(button) {
    if (pending) return;
    clearTimeout(poll);
    const turn = ++serial;
    const prior = latest;
    if (button) suspend();
    try {
      const v = await send('state');
      if (serial !== turn || pending) return;
      if (navigator.onLine===false && !terminal(v.step)) return offline();
      render(v);
      // A stale tab may now see another invoice. A copy click cannot transfer to that new order.
      if (button && v.step==='waiting' && prior?.step==='waiting' && !button.hidden &&
          v.until===prior.until && v.slot===prior.slot && v.bill?.amount===prior.bill?.amount && v.bill?.coin===prior.bill?.coin) {
        copy(button);
      }
    } catch { if (serial===turn) offline(); }
    finally { if (serial===turn) queue(); }
  }
  function reviewTerms(v) {
    if (Date.now() >= v.reviewUntil) throw Error('Preview expired. Preview again.');
    review = v;
    $('once-gas').textContent = v.gas;
    $('once-local').hidden = false;
    show(v.bill,v.bill,false);
    const shortfall = MAX_GAS - parseUnits(v.balance,18);
    $('once-funds').textContent = 'Gas wallet balance at preview ' + v.balance + ' BNB. ' +
      (shortfall > 0n ? 'After matching the terminal, add ' + formatUnits(shortfall,18) + ' BNB to this gas wallet. Allow for transfer fees.' :
        'Enough for one attempt. Do not send more.') + ' Watch checks again. Preview expires at ' +
      new Date(v.reviewUntil).toISOString().slice(11,19) + ' UTC.';
    $('once-confirm').hidden = false;
    $('once-arm').disabled = true;
    note('Check all three addresses, payout and fees. No watch yet.');
    expires = setTimeout(()=>{
      if (review===v) {
        reset();
        note('Preview expired. Check the addresses and preview again. Do not fund the same gas wallet twice.');
      }
    }, v.reviewUntil-Date.now());
  }
  async function preview(sample) {
    if (pending || active) return;
    reset(); pending = true;
    let run = revision;
    if (local) { serial++; clearTimeout(poll); }
    try {
      const spec = amount();
      if (local && !$('backup').value.trim()) throw Error('Enter a backup address you control, then preview again.');
      let s = sample ? OURS : getSlot();
      if (local && !sample && !s) {
        const job = computeSlot(); // clears the previous slot synchronously
        run = revision;
        note('Checking the slot. Nothing has been sent.');
        s = await job;
        if (run !== revision) return;
        if (!s || getSlot() !== s) throw Error('Check the shielded address, backup and connection, then preview again.');
      }
      if (!s) throw Error('Compute your slot first.');
      note('Checking the quote. Nothing has been sent.');
      if (local) {
        if (sample || linked(s.ua,OURS.ua) || s.backup===ZERO || s.backup===OURS.backup)
          throw Error('Choose your own shielded address and backup first.');
        const v = await send('preview',{ ...s, coin:spec.coin, text:spec.text });
        if (run !== revision) return;
        if (v.step!=='preview') return render(v);
        if (s.slot!==v.bill.slot || s.ua!==v.bill.ua || s.backup!==v.bill.backup ||
            v.bill.coin!==spec.coin || v.bill.amount!==spec.amount) throw Error('Invoice changed. Review the current addresses and preview again.');
        latest = v;
        reviewTerms(v);
      } else {
        const a = await askQuote({ dry:true, coin:spec.coin, amount:BigInt(spec.amount), s });
        if (run !== revision) return;
        const b = terms(spec,a.quote);
        show(b,s,sample || s.ua===OURS.ua);
        $('once-due').textContent = b.text+' '+b.coin;
        $('once-rehearse').hidden = false;
        note('Preview only. Nothing reserved or sent.');
      }
      $('once-terms').focus({preventScroll:true});
      $('once-terms').scrollIntoView({block:'start'});
    } catch (e) {
      if (run === revision) {
        reset(); error(e.message); $('once-error').scrollIntoView({block:'nearest'});
      }
    } finally {
      pending = false;
      if (local) queue();
    }
  }
  async function change(action) {
    if (pending || !connected) return;
    let data;
    if (action==='arm') {
      const s = getSlot(), b = review?.bill;
      let spec;
      try { spec = amount(); } catch { /* a restored or invalid field needs review */ }
      if (!b || !s || s.slot!==b.slot || s.ua!==b.ua || s.backup!==b.backup ||
        spec?.coin!==b.coin || spec?.amount!==b.amount || !review.id ||
        Date.now() >= review.reviewUntil || !$('once-agree').checked) {
        reset(); error('Review the current invoice and costs again.'); return;
      }
      data = {id:review.id,agree:true};
    }
    pending = true;
    clearTimeout(poll);
    serial++;
    suspend();reset();setup(true);
    note('Checking the receiver. Wait before sharing any address.');
    try {
      render(await send(action,data));
      $('receive').scrollIntoView();
    } catch (e) {
      offline();
      note('');
      error(e.message+' Confirm the latest status in the private link before any action.');
    } finally { pending = false; queue(); }
  }
  $('once-amount').addEventListener('input',reset);
  $('once-coin').addEventListener('change',reset);
  $('once-preview').addEventListener('click',()=>preview(false));
  $('once-sample').addEventListener('click',()=>preview(true));
  $('once-rehearse').addEventListener('click',()=>{
    $('once-play').hidden = false; $('once-play').scrollIntoView({block:'nearest'});
  });
  if (!local && location.hostname==='127.0.0.1') $('once-resume').hidden=false;
  if (local) {
    history.replaceState(null,'','#receive');
    document.body.classList.add('automatic');
    $('invoice-title').textContent = 'One automatic invoice';
    $('once-intro').textContent = 'Keep this Mac or Linux computer online for up to an hour. This program holds an unencrypted gas key. Your browser can close.';
    $('once-identity').append($('slot-form'),$('slot-err'));
    $('once-amount').value = '10';
    $('once-preview').textContent = 'Check addresses and preview';
    $('once-preview').classList.remove('ghost');
    hide(['slot-btn','compare','once-setup','once-sample']);
    $('once-live').hidden = false;
    setup(true);
    $('once-agree').addEventListener('change',()=>{
      $('once-arm').disabled = !connected || !review || Date.now() >= review.reviewUntil || !$('once-agree').checked;
    });
    $('once-arm').addEventListener('click',()=>change('arm'));
    $('once-cancel').addEventListener('click',()=>change('cancel'));
    $('once-retry').addEventListener('click',()=>sync());
    $('once-next').addEventListener('click',()=>{
      if (!connected || !ended(latest?.step)) return;
      acknowledged = true;
      render(latest);
      reset();
      note('For another invoice, enter fresh addresses. Check the old slot first.');
    });
    for (const id of ['once-copy','once-client']) $(id).addEventListener('click',()=>{
      if (connected && !$(id).hidden && !$(id).disabled) sync($(id));
    });
    $('once-refresh').addEventListener('click',()=>latest?.step==='forwarded'?delivery():sync());
    window.addEventListener('offline',offline);
    window.addEventListener('online',()=>{ if (!terminal(latest?.step)) sync(); });
    document.addEventListener('visibilitychange',()=>{
      if (document.visibilityState==='visible' && !terminal(latest?.step)) {
        suspend(); sync();
      }
    });
    $('receive').scrollIntoView();
    sync();
  }
  return reset;
}
