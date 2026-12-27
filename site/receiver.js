// Public: a dry price and rehearsal. Only the private loopback link can start a receiver.
import { formatUnits } from 'viem';
import { invoice, MAX_BNB, terms } from './invoice.mjs';
import { OURS, ZERO, linked } from './addresses.mjs';

export function setupReceiver({ $, el, getSlot, askQuote, liveStatus, link, short }) {
  const match = location.hostname === '127.0.0.1' && /^#once=([a-f0-9]{64})$/.exec(location.hash);
  const local = !!match;
  const note = text => { $('once-message').textContent = text; };
  const error = text => { $('once-error').textContent = text; };
  const when = t => new Date(t).toLocaleTimeString();
  const amount = () => invoice($('once-coin').value, $('once-amount').value.trim().replace(',', '.'));
  const kv = (key, value) => el('tr', {}, el('th', {}, key), el('td', {}, value));
  let revision = 0, review = null, active = false, pending = false;
  function reset() {
    revision++;
    review = null;
    $('once-agree').checked = false;
    $('once-confirm').hidden = $('once-terms').hidden = $('once-rehearse').hidden = true;
    $('once-play').hidden = true;
    if (!active) { error(''); note(''); }
  }
  async function send(action, data = {}) {
    if (!local) throw Error('Open the private receiver link from your terminal.');
    const r = await fetch('/mailslot/receiver', { method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { authorization: 'Bearer ' + match[1], 'content-type': 'application/json' },
      body: JSON.stringify({ action, data }), signal: AbortSignal.timeout(35000) });
    const v = await r.json();
    if (!r.ok) throw Error(v.error || 'Check the terminal and reopen its private link.');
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
      kv('Estimate', el('span', { class: 'expected' }, b.expected + ' ZEC')),
      kv('Receiver minimum', b.floor + ' ZEC after 2% slippage. Only the receiver on your computer enforces this. Someone else can forward first at a lower rate under the contract’s rules.'),
      kv('Swap cost', 'About ' + b.cost + ' USD now, including a ' + b.payoutFee + ' ZEC payout fee. No service fee.'),
      kv('Gas cap', MAX_BNB + ' BNB from your gas wallet. Failed calls can cost gas.'),
      kv('If refunded', 'Back to this slot. ' + (demo ? '' : 'Fee now ' + b.refund + ' ' + b.coin + '. ') + 'Fee up to ' + b.maxRefund + ' ' + b.coin + ' instead of a payout.'),
      kv('Window', 'Checks must finish and submission must start within one hour. The swap can finish later.'));
    $('once-terms').hidden = false;
  }
  function address(v) {
    $('once-gas').textContent = v.gas;
    $('once-local').hidden = false;
  }
  function render(v) {
    address(v);
    active = ['waiting','checking','opening','sent','forwarded','reverted'].includes(v.step);
    for (const id of ['once-inputs','once-local','once-intro','once-first','once-help']) $(id).hidden = active;
    $('once-copy').hidden = v.step !== 'waiting';
    $('once-cancel').hidden = !['opening','waiting','checking'].includes(v.step);
    if (active || ['cancelled','stopped','expired'].includes(v.step)) reset();
    const card = $('once-tracking');
    card.hidden = !active;
    if (!active) {
      if (v.reason) note(v.reason);
      return;
    }
    const label = {
      opening: 'Checking the empty slot and gas wallet. Wait before sharing.',
      waiting: 'Watching for payment', checking: 'Checking the slot and quote',
      sent: 'Transaction recorded. Checking for a receipt.',
      forwarded: 'Forwarded on BNB Chain. Check delivery below.',
      reverted: 'The transaction reverted. Check the slot. There is no automatic retry.',
    };
    $('once-stage').textContent = label[v.step] || 'Check the receiver.';
    if ($('once-target').textContent !== v.slot) $('once-target').textContent = v.slot;
    $('once-state').textContent = v.until ? 'Exactly ' + v.bill.text + ' ' + v.bill.coin + ' on BNB Chain. Minimum quoted payout ' +
      v.bill.floor + ' ZEC. Submit by ' + when(v.until) + ' local time. Give the payer an earlier deadline with a time zone. Leave time for five blocks and a price check. Keep the terminal running. Reopen its private link to check later.' :
      v.cost ? 'Gas used ' + v.cost + ' BNB.' : 'Keep the terminal running. Do not start a second transfer.';
    const tx = $('once-tx');
    tx.replaceChildren();
    if (v.hash) tx.append('Transaction ', link('https://bscscan.com/tx/' + v.hash, short(v.hash)));
    note(v.reason || '');
    if (v.step === 'forwarded') {
      $('once-state').textContent += ' Sent ' + v.paid + ' ' + v.coin + ' for a quoted minimum of ' + formatUnits(BigInt(v.minZatoshi),8) + ' ZEC.';
      const box = $('once-status');
      if (box.dataset.deposit !== v.deposit) {
        box.dataset.deposit = v.deposit;
        box.dataset.coin = v.coin;
        box.hidden = false;
        delivery(box);
      }
    }
  }
  async function delivery(box) {
    const status = await liveStatus(box);
    if (['SUCCESS','FAILED','REFUNDED'].includes(status)) {
      $('once-delivery').textContent = status === 'SUCCESS' ? '1Click reports a payout. Check the shielded note in your wallet.' :
        status === 'REFUNDED' ? 'Check the refund in your slot. No second swap will start.' : 'Check the deposit and contact 1Click. No second swap will start.';
      if (status !== 'SUCCESS') {
        const slot = $('once-target').textContent;
        const path = status === 'REFUNDED' ? slot : box.dataset.deposit;
        $('once-delivery').append(' ', link('https://bscscan.com/address/' + path,
          status === 'REFUNDED' ? 'Check slot balance on BscScan' : 'See deposit on BscScan'), ' · ',
          link('https://github.com/nobosslab/mailslot/blob/main/docs/receiver.md#where-the-payment-is', 'Recovery guide'));
      }
    } else setTimeout(() => delivery(box), 15000);
  }
  async function sync() {
    if (!pending) {
      try {
        const before = revision;
        const v = await send('state');
        if (before === revision && !pending) {
          if (review && (review.id !== v.id || Date.now() >= review.reviewUntil)) reset();
          render(v);
          $('once-connect').textContent = 'Connected to the receiver on this computer.';
          if (['reverted','forwarded'].includes(v.step)) return;
        }
      } catch {
        $('once-connect').textContent = 'Contact lost. The watch may still be running. Reopen the private link and check the terminal before trying again.';
      }
    }
    setTimeout(sync, 4000);
  }
  async function preview(sample) {
    if (pending || active) return;
    reset(); pending = true;
    const run = revision;
    try {
      const spec = amount(), s = sample ? OURS : getSlot();
      if (!s) throw Error('Compute your slot first.');
      note('Checking the quote. Nothing has been sent.');
      if (local) {
        if (sample || linked(s.ua, OURS.ua) || s.backup === ZERO || s.backup === OURS.backup)
          throw Error('Choose your own shielded address and backup first.');
        const v = await send('preview', { ...s, coin: spec.coin, text: spec.text });
        if (run !== revision) return;
        if (v.step !== 'preview') return render(v);
        review = v;
        address(v);
        show(v.bill, v.bill, false);
        $('once-confirm').hidden = false;
        $('once-arm').disabled = true;
        note('Gas wallet balance ' + v.balance + ' BNB. Confirm before ' + when(v.reviewUntil) + '.');
      } else {
        const a = await askQuote({ dry: true, coin: spec.coin, amount: BigInt(spec.amount), s });
        if (run !== revision) return;
        const b = terms(spec, a.quote);
        show(b, s, sample || s.ua === OURS.ua);
        $('once-due').textContent = b.text + ' ' + b.coin;
        $('once-rehearse').hidden = false;
        note('Preview only. Nothing reserved or sent.');
        $('once-terms').focus({ preventScroll: true });
        $('once-terms').scrollIntoView({ block: 'start' });
      }
    } catch (e) {
      if (run === revision) { note(''); error(e.message); }
    } finally { pending = false; }
  }
  async function change(action) {
    if (pending) return;
    let data;
    if (action === 'arm') {
      const s = getSlot(), b = review?.bill;
      if (!b || !s || s.slot !== b.slot || amount().coin !== b.coin || amount().amount !== b.amount ||
        !review.id || Date.now() >= review.reviewUntil || !$('once-agree').checked) {
        reset(); error('Review the current invoice and costs again.'); return;
      }
      data = { id: review.id, agree: true };
    }
    pending = true;
    reset();
    note('Checking the receiver. Wait before sharing any address.');
    try {
      render(await send(action, data));
      $('receive').scrollIntoView();
    }
    catch (e) { note(''); error(e.message + ' Confirm the latest status in the private link before any action.'); }
    finally { pending = false; }
  }
  $('once-amount').addEventListener('input', reset);
  $('once-coin').addEventListener('change', reset);
  $('once-preview').addEventListener('click', () => preview(false));
  $('once-sample').addEventListener('click', () => preview(true));
  $('once-rehearse').addEventListener('click', () => { $('once-play').hidden = false; $('once-play').scrollIntoView({ block: 'nearest' }); });
  if (local) {
    history.replaceState(null, '', '#receive');
    $('once-amount').value = '10';
    $('compare').hidden = true;
    $('once-setup').hidden = $('once-sample').hidden = true;
    $('once-live').hidden = false;
    $('once-agree').addEventListener('change', () => { $('once-arm').disabled = !$('once-agree').checked; });
    $('once-arm').addEventListener('click', () => change('arm'));
    $('once-cancel').addEventListener('click', () => change('cancel'));
    $('receive').scrollIntoView();
    sync();
  }
  return reset;
}
