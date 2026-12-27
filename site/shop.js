// UI for a single manual invoice. No background signer. A public copy stays inert.
import { formatUnits } from 'viem';
import { checkBackup, checkUa, computeAddress, uaItems, linked } from './addresses.mjs';
import { GAS, PRICE, MAX_BNB, REVIEW, invoice, terms } from './invoice.mjs';
import { FACTORY, OURS, ZERO, need, same, receipt, forwarded, matchSwap } from './records.mjs';
import { LEFT, shopChain, walletRead } from './shop-chain.mjs';
import { BOOK, journal, requestText } from './shop-state.mjs';

// The public demo, earlier receipt and payout example all belong to us.
const examples = [OURS.ua,
  'u1hlexptzsy8fuc73hhr9ynn059gyjjcjfyd72wqpjk5vnkmpnr6r95e4uuem4d7kvf8f0xvh09csq2cpmrmq5j746ky7qzdj4hsa6sm99',
  'u1vt585u0w8mxvfd4844962zv6jtjjt34nr44jp9x930hv3flta890qxr687j660zu9u3vlxzta6herj9rskhwg5jxnw4a86geeu7v88km'];
const backups = [OURS.backup, FACTORY, '0xE60BE24Bfc3f66ff390260506792F7A8Ce2E3347'];
const time = t => new Date(t).toISOString().slice(0,19).replace('T',' ') + ' UTC';
const scan = 'https://bscscan.com/';
function invoiceFor({ coin, text, ua, backup }) {
  const amount = invoice(coin,text);
  const u = checkUa(ua), b = checkBackup(backup);
  need(!u.err,u.err);
  need(uaItems(u.ua)?.some(i => ['Orchard','Sapling'].includes(i.name) && i.hex.length === 88),
    'Use a unified address with a shielded receiver.');
  need(!b.err && b.backup !== ZERO,b.err || 'Enter a backup address you control.');
  need(!examples.some(e => linked(u.ua,e)) && !backups.some(a => same(a,b.backup)),
    'Replace the example addresses with your own.');
  const slot = computeAddress(u.ua,b.backup);
  need(!same(slot,b.backup), 'The backup must be different from the slot.');
  return { ...amount, ua:u.ua, backup:b.backup, slot };
}
function validate(v) {
  const expected = invoiceFor(v);
  for (const k in expected) need(v[k] === expected[k], 'Check the saved slot and invoice.');
  need(!same(v.gas,v.slot), 'Check your gas wallet.');
}

export function setupShop({ $, el, link, local, rpc, slotOf, askQuote, toQuote, simulate, bscAccount, noirPair, status }) {
  const notice = $('notice');
  function say(message, error = false) {
    notice.textContent = message;
    notice.className = 'note' + (error ? ' problem' : '');
  }
  function focus() {
    notice.focus({preventScroll:true});
    notice.scrollIntoView({block:'nearest'});
  }
  if (!local || location.hostname !== 'localhost') {
    say('For your own invoice, run node mailslot.mjs and open the localhost link it prints. No wallet access here.');
    notice.append(' ',link('index.html#receive','Get Mailslot'));
    return;
  }
  let book;
  try {
    need(navigator.locks?.request, 'Web Locks required');
    book = journal(localStorage,navigator.locks,validate);
    book.read();
  } catch {
    let saved = null;
    try { saved = localStorage.getItem(BOOK); } catch { /* no storage at all */ }
    if (saved) {
      say('This version cannot read the invoice saved in this browser. It is not deleted. Copy this record, then check its slot and gas wallet on BscScan. ' + saved,true);
      return;
    }
    say('Cannot access the invoice safely. Use the same regular browser and local address with site storage and Web Locks enabled. Check any earlier payment before starting again.',true);
    return;
  }
  const chain = shopChain({rpc,slotOf,askQuote,toQuote,simulate,terms,wallet:()=>window.ethereum,gasLimit:GAS,price:PRICE});
  const lookup = (kind, what, label=what) => link(scan + kind + '/' + what,label);
  const addr = a => el('span',{class:'addr'},a);
  const row = (name,val) => el('tr',{},el('th',{scope:'row'},name),el('td',{},val));
  const where = b => [
    row('Invoice',b.text + ' ' + b.coin + ' on BNB Smart Chain (56)'),
    row('Shielded ZEC to',addr(b.ua)),row('Backup',addr(b.backup)),row('Invoice slot',link(scan+'address/'+b.slot+'#tokentxns',b.slot)),
    row('Gas wallet',lookup('address',b.gas)),
  ];
  const costs = (c, fresh) => [
    row('Estimate after fees',c.expected + ' ZEC'),
    row(fresh ? 'Quote minimum' : 'Preview minimum',c.floor + ' ZEC after 2% slippage' + (fresh ? ' for this quote only.' : '. Example only, price changes.')),
    row('Swap cost','About $' + c.cost + ', including the ' + c.payoutFee + ' ZEC payout fee. No service fee.'),
    row('Gas request','900,000 gas at 0.1 gwei, up to ' + MAX_BNB + ' BNB. Funding costs extra. Reject higher fees in the wallet.'),
    row('If refunded','Back to the slot. Fee now ' + c.refund + ' ' + c.coin + ', up to ' + c.maxRefund + ' ' + c.coin + '. A refund is not guaranteed.'),
  ];
  const form = () => ({ text:$('price').value.trim().replace(',','.'),coin:$('asset').value,
    ua:$('destination').value,backup:$('spare').value });
  const panels = ['write','review','payment','forward','progress'];
  let busy = false, draft = null, offer = null, current = null, timer, expiry, checks = 0, missing = false;
  function show(id, step) {
    for (const panel of panels) $(panel).hidden = panel !== id;
    $('journey').hidden = false;
    [...$('journey').children].forEach((item,i) => {
      if (i===step) item.setAttribute('aria-current','step');
      else item.removeAttribute('aria-current');
    });
    $('shop-intro').hidden = id !== 'write';
    $('record').hidden = !current;
    $('settled').checked = $('recognize').checked = $('nothing-sent').checked = false;
    $('close').disabled = $('approve').disabled = $('release').disabled = true;
    $('finish').open = false;
  }
  function record(v) {
    current = v;
    const paid = v.payment || v.attempt;
    $('details').replaceChildren(...where(v),row('Created',new Date(v.created).toUTCString()),
      ...(paid ? [row('Payment',lookup('tx',paid.paidHash)),row('Direct sender',lookup('address',paid.payer))] : []),
      ...(v.attempt ? [row('1Click deposit',lookup('address',v.attempt.deposit)),row('Quoted minimum',formatUnits(BigInt(v.attempt.minimum),8)+' ZEC')] : []),
      ...(v.hash ? [row('Forward',lookup('tx',v.hash))] : []));
  }
  // One field for a hash the wallet kept to itself, or for a replaced transaction. Going back needs an unknown attempt.
  function reconcile(show) {
    $('reconcile').hidden = !show;
    $('nothing-sent-row').hidden = !!current?.hash;
    if (!show) $('forward-id').value = '';
  }
  function load() {
    clearTimeout(timer); clearTimeout(expiry);
    draft = offer = null;
    current = book.read();
    if (!current?.hash) missing = false;
    if (!current) {
      show('write',0);
      say('Use a new slot for one customer. Keep your keys private. Expected a saved invoice? Use the same browser, profile and port.');
    } else {
      record(current);
      if (current.attempt) {
        show('progress',2);
        reconcile(!current.hash || missing);
        $('stage').textContent = current.hash ? 'Check the recorded forward' : 'Wallet reply unknown';
        $('advice').textContent = current.hash ? 'Check this receipt and confirm delivery in your wallet.' :
          'Finish or decline the prompt if it is still open. Then look in your gas wallet for a pending or completed transaction to the factory and paste its hash. If there is none, go back to the payment below.';
        $('evidence').replaceChildren();
        say('A wallet request was recorded. Do not send again.');
      } else {
        show('payment',1);
        $('request').value = '';
        $('share').hidden = true;
        $('not-shared').hidden = !!current.payment;
        $('transfer').readOnly = !!current.payment;
        if (current.payment) $('transfer').value = current.payment.paidHash;
        $('payment-title').textContent = current.text + ' ' + current.coin + ' · saved invoice';
        say(current.payment ? 'Payment hash saved. Check it again for a fresh price. Never request another payment.' :
          'Check the payment before taking any other action. Do not request it twice.');
      }
    }
  }
  function unchanged(v) {
    need(JSON.stringify(book.read()) === JSON.stringify(v), 'Another tab changed the invoice. Reload this page.');
  }
  function on(id, fn) { $(id).addEventListener('click',fn); }
  async function act(message, work) {
    if (busy) return;
    busy = true;
    clearTimeout(timer); clearTimeout(expiry);
    say(message);
    focus();
    const controls = [...document.querySelectorAll('button, input, select, textarea:not([readonly])')];
    for (const item of controls) item.disabled = true;
    try {
      await work();
    } catch (e) {
      try { load(); } catch { for (const p of [...panels,'record']) $(p).hidden=true; }
      say((e?.message || 'Check the connection and try a fresh check.') +
        (current ? ' Keep your record. Do not pay again.' : ' Nothing sent.'),true);
    } finally {
      busy = false;
      for (const item of controls) item.disabled = false;
      $('approve').disabled = !$('recognize').checked || !offer;
      $('close').disabled = !$('settled').checked;
      $('release').disabled = !$('nothing-sent').checked;
      focus();
    }
  }

  on('use-noir',()=>act('Check the connection in NoirWallet.',async()=>{
    const pair = await walletRead(noirPair());
    $('destination').value = pair.ua;
    $('spare').value = pair.backup;
    say('Check the shielded address and backup from your active NoirWallet account. No signature requested.');
  }));
  $('shop-form').addEventListener('submit',e=>{
    e.preventDefault();
    act('Check your wallet connection. Reading the slot, gas and dry price…',async()=>{
      unchanged(null);
      const values = form();
      const p = await chain.create(invoiceFor(values),bscAccount);
      unchanged(null);
      draft = { ...p, values:JSON.stringify(values), until:Date.now()+REVIEW };
      $('estimate').replaceChildren(...where(p.bill),...costs(p.cost,false));
      show('review',0);
      say('Nothing sent. Check the addresses and save by ' + time(draft.until) + '.');
      expiry = setTimeout(()=>{ if (!busy) { load(); say('Preview expired. Check gas and preview again.'); } },REVIEW);
    });
  });
  on('edit',()=>{ load(); $('price').focus(); });
  function displayRequest() {
    unchanged(current);
    need(current && !current.attempt && !current.payment, 'Check the current invoice.');
    $('request').value = requestText(current);
    $('share').hidden = false;
    $('not-shared').hidden = true;
    $('payment-title').textContent = 'One customer, one transfer';
  }
  async function copyRequest() {
    displayRequest();
    try {
      await navigator.clipboard.writeText($('request').value);
      say('Request copied. Check the slot after pasting. Give this message to one customer only.');
    } catch {
      $('request').focus();
      $('request').select();
      say('Copy the message below by hand. Check the slot before sending it.');
    }
  }
  on('save',()=>act('Checking the empty slot and gas account again…',async()=>{
    const p = draft;
    need(p && Date.now() < p.until && p.values === JSON.stringify(form()), 'Review this invoice again.');
    const v = await chain.fresh(p.bill);
    need(Date.now() < p.until && p.values === JSON.stringify(form()), 'The preview changed or expired. Review it again.');
    await book.create(v);
    load();
    await copyRequest();
  }));
  for (const id of ['copy-request','reshare']) on(id,()=>act('Checking the empty slot and gas wallet…',async()=>{
    unchanged(current);
    need(current && !current.attempt && !current.payment, 'Check the current invoice.');
    await chain.fresh(current);
    if (id === 'copy-request') await copyRequest();
    else {
      displayRequest();
      say('The slot was empty when checked. Share once only. Check with the customer if unsure.');
    }
  }));

  function reviewPayment() {
    act('Checking the transfer and sender. If asked, reconnect the same BNB wallet…',async()=>{
      const v = current;
      unchanged(v);
      need(v && !v.attempt, 'Check the current invoice.');
      const r = await chain.review(v,$('transfer').value.trim(),bscAccount,book.paid);
      unchanged(r.bill);
      record(r.bill);
      offer = r;
      const until = Date.parse(r.q.timestamp)+120000;
      $('transfer').value = r.attempt.paidHash;
      $('offer').replaceChildren(row('Payment',lookup('tx',r.attempt.paidHash)),
        row('Direct sender',lookup('address',r.attempt.payer)),...where(v),...costs(r.cost,true),
        row('Deposit',addr(r.attempt.deposit)),row('Wallet sends to',addr(FACTORY)),row('Review by',time(until)));
      show('forward',2);
      say('One exact transfer found. This is not proof of who paid. Check the customer and price before signing.');
      expiry = setTimeout(()=>{
        if (busy) return;
        offer = null;
        $('approve').disabled = true;
        say('Quote expired. Refresh the quote without asking for more money.');
      },Math.max(0,until-Date.now()));
    });
  }
  on('find',reviewPayment);
  on('again',reviewPayment);
  on('hold',()=>act('Keeping your payment record…',async()=>{
    unchanged(current);
    load();
    say('No wallet request. Come back for a fresh quote. Anyone may forward first. Check the slot before taking other action.');
  }));
  $('recognize').addEventListener('change',()=>{ $('approve').disabled = busy || !offer || !$('recognize').checked; });
  on('approve',()=>act('Rechecking the same quote and slot. Review one zero-value call in your wallet. If interrupted, check its history before any other action.',async()=>{
    const r = offer;
    need(r && $('recognize').checked, 'Verify the payer and quote first.');
    unchanged(r.bill);
    await chain.approve(book,r,hash=>answered({...r.bill,attempt:r.attempt},hash));
    load();
    checks = 0;
    await track();
  }));

  // The wallet answered after this page had stopped waiting.
  async function answered(open, hash, left = 60) {
    if (busy && left) return void setTimeout(()=>answered(open,hash,left-1),1000);
    try {
      if (hash) await book.remember(open,hash);
      else await book.release(open);
    } catch { return; } // already matched by hand, or another tab has it
    load();
    if (hash) refresh(true);
    else say('Your wallet declined. Check the payment again when ready.');
  }
  $('nothing-sent').addEventListener('change',()=>{ $('release').disabled = busy || !$('nothing-sent').checked; });
  on('release',()=>act('Checking that the payment is still in the slot and nothing is pending. If asked, reconnect the same BNB wallet…',async()=>{
    const v = current;
    need(v?.attempt && !v.hash && $('nothing-sent').checked, 'Check your gas wallet first.');
    unchanged(v);
    await chain.unsent(v,bscAccount);
    await book.release(v);
    load();
    say('The whole payment is still in the slot. Get a new quote when ready. Decline any old prompt in your wallet.');
  }));

  // The timer must not use a hash that somebody is still typing.
  async function track(manual = true) {
    let v = current;
    unchanged(v);
    need(v?.attempt, 'No forward to reconcile.');
    const typed = !manual || $('reconcile').hidden ? '' : $('forward-id').value.trim();
    const hash = typed || v.hash;
    const r = await receipt(rpc,hash);
    unchanged(v);
    if (!typed) missing = !r; // stays open after a wrong hash
    reconcile(!v.hash || missing);
    $('evidence').replaceChildren();
    function result(stage, advice, pending = false) {
      $('stage').textContent = stage;
      $('advice').textContent = advice;
      const repeat = pending && !!v.hash && checks++ < 20;
      say(repeat ? 'Checking again in 15 seconds. Do not send again.' : pending ?
        'Use Check status to look again. Do not send again.' : 'Check your records before releasing goods.');
      if (repeat) timer = setTimeout(()=>refresh(false),15000);
    }
    if (!r) return result('No mined receipt yet','Look up the forward in your gas wallet and on BscScan. A missing receipt is not a failed transfer. If the wallet sped up or replaced it, paste the new hash.',true);
    // An entered hash cannot replace the unknown attempt without matching the exact forward.
    if (v.hash && same(r.transactionHash,v.hash) && r.status === '0x0')
      return result('Forward reverted','Gas may be spent. Inspect the slot and outgoing transfers. No automatic retry.' + LEFT);
    forwarded(r,{ ...v, hash });
    if (!same(v.hash,hash)) {
      await book.remember(v,hash);
      v = book.read();
      record(v);
      missing = false;
      reconcile(false);
    }
    show('progress',3);
    result('Forward confirmed on BNB Chain','Looking up the deposit with 1Click…');
    const s = await status(v.attempt.deposit);
    unchanged(v);
    need(same(s?.quoteResponse?.quote?.depositAddress,v.attempt.deposit),
      'No matching deposit report yet. Check the forward and try Check status later.');
    if (s.status === 'REFUNDED')
      return result('1Click reports a refund','Check the refund in your slot, possibly less a fee. Do not release goods. No automatic retry.' + LEFT);
    if (s.status === 'FAILED')
      return result('1Click reports a failure','Check the deposit and contact 1Click with the forward hash. A refund is not guaranteed. Do not release goods.');
    if (s.status !== 'SUCCESS')
      return result('Waiting for 1Click','The slot forwarded. Check the deposit if delayed. A swap can take hours. Leave the order on hold.',true);
    const out = matchSwap(s,v);
    $('evidence').append(link('https://cipherscan.app/tx/'+out.zcash,'Zcash transaction'));
    result('1Click reports ' + formatUnits(BigInt(out.amount),8) + ' ZEC',
      'Confirm the shielded note in your Zcash wallet and match the customer before delivery. Contact 1Click if the note is missing.');
  }
  function refresh(manual) {
    if (manual) checks = 0;
    act('Checking the saved receipt. No new transaction…',()=>track(manual));
  }
  on('refresh',()=>refresh(true));
  $('settled').addEventListener('change',()=>{ $('close').disabled = busy || !$('settled').checked; });
  on('close',()=>act('Closing only this local record…',async()=>{
    need(current && $('settled').checked, 'Check that nothing is pending.');
    await book.close(current);
    $('shop-form').reset();
    $('transfer').value = $('forward-id').value = $('request').value = '';
    $('details').replaceChildren();
    load();
    say('Local record removed. Use fresh addresses. The previous address can still receive money.');
  }));
  window.addEventListener('storage',e=>{ if (!e.key || e.key===BOOK) location.reload(); });
  window.addEventListener('pageshow',e=>{
    if (!e.persisted || busy) return;
    // A browser history snapshot can contain an old request, quote or checked box.
    try { load(); }
    catch {
      for (const p of [...panels,'record']) $(p).hidden=true;
      say('Cannot read this saved invoice. Check the slot and gas wallet before continuing.',true);
      return;
    }
    if (current?.hash) refresh(false);
  });
  load();
  if (current?.hash) refresh(false);
}
