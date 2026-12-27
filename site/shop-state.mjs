// An invoice and the public facts needed to reconcile one attempt. No signed data, quote or key.
import { isAccount, isHash, need, same } from './records.mjs';

export const BOOK = 'mailslot.invoice.v1';
// Wallets say no in different ways. Anything else may have sent the transaction.
export const userSaidNo = e => [4001,5000,'ACTION_REJECTED'].includes(e?.code) ||
  /\buser (has )?(rejected|denied|declined|cancell?ed the unlock)\b/i.test(String(e?.message || e));
export function requestText({ text, coin, slot }, before) {
  return 'Please send exactly ' + text + ' ' + coin + ' in one transfer on BNB Smart Chain (BEP-20, network 56)' +
    (before ? ' before ' + before : '') + ' to\n' + slot +
    '\nAllow for any withdrawal fee so the exact amount arrives. Send me the transaction hash. If delayed, contact me. Do not send twice.';
}

// A Web Lock covers the final check, write and wallet request across tabs. A lost answer leaves the
// attempt visible on restart. An old tab cannot turn its copy of a waiting invoice into a new request.
export function journal(store, locks, validate) {
  function check(v) {
    validate(v);
    need(isAccount(v.gas) && /^[1-9]\d{0,15}$/.test(v.start) && Number.isSafeInteger(v.created) && v.created > 0, 'Invalid invoice record.');
    if (v.payment) need(isHash(v.payment.paidHash) && isAccount(v.payment.payer), 'Invalid payment record.');
    if (v.attempt) {
      const t = v.attempt;
      if (v.payment) need(same(t.paidHash,v.payment.paidHash) && same(t.payer,v.payment.payer), 'Different payment on this attempt.');
      need(isHash(t.paidHash) && isAccount(t.payer) && isAccount(t.deposit) && /^[1-9]\d{0,31}$/.test(t.quoted) &&
        /^[1-9]\d{0,31}$/.test(t.minimum) && BigInt(t.minimum) <= BigInt(t.quoted), 'Invalid forward record.');
    }
    need(v.hash === undefined || (v.attempt && isHash(v.hash)), 'Missing forward record.');
    return v;
  }
  function read() {
    try {
      const text = store.getItem(BOOK);
      return text === null ? null : check(JSON.parse(text));
    } catch { throw Error('Cannot read this browser’s invoice. Check your wallet history and slot before doing anything else.'); }
  }
  function write(v) {
    if (v) check(v);
    try {
      if (v) store.setItem(BOOK,JSON.stringify(v));
      else store.removeItem(BOOK);
      need(JSON.stringify(read()) === JSON.stringify(v), 'Write was not saved.');
    } catch { throw Error('Cannot save the invoice in this browser. Check storage and the last wallet activity.'); }
  }
  function exclusive(before, work) {
    need(locks?.request, 'Open the local link in a browser with Web Locks support.');
    return locks.request(BOOK,{ifAvailable:true},async lock => {
      need(lock && JSON.stringify(read()) === JSON.stringify(before), 'Invoice changed or busy in another tab. Reopen this page.');
      return work();
    });
  }
  return {
    read,
    create: v => exclusive(null,() => write(v)),
    paid: (v,{paidHash,payer}) => exclusive(v,() => {
      need(!v.payment && !v.attempt, 'Check the existing payment record.');
      const saved = {...v,payment:{paidHash,payer}};
      write(saved);
      return saved;
    }),
    remember: (v,hash) => exclusive(v,() => {
      need(v.attempt && isHash(hash) && !same(hash,v.hash), 'Check which transaction the wallet sent.');
      write({...v,hash});
    }),
    // Back to the confirmed payment. Only after the wallet declined, or a fresh look at the slot and the gas wallet.
    // A second forward of the same money cannot succeed. The contract moves only the whole balance.
    release: v => exclusive(v,() => {
      need(v.attempt && !v.hash, 'A forward is recorded. Check its receipt.');
      const { attempt, ...kept } = v;
      write(kept);
    }),
    close: v => exclusive(v,() => write(null)),
    send: (v,attempt,send) => exclusive(v,async () => {
      need(!v.attempt && !v.hash, 'A forward may already exist. Check the wallet history.');
      const pending = { ...v, attempt };
      write(pending);
      let hash;
      try { hash = await send(); }
      catch (e) {
        if (userSaidNo(e)) {
          write(v);
          throw Error('Your wallet declined. Check the payment again when ready.');
        }
      }
      need(isHash(hash), 'Send status unknown. Do not retry. Find the forward in your gas wallet history.');
      try { write({ ...pending, hash }); }
      catch { throw Error('Save this hash now and check it in your wallet. Local storage failed. ' + hash); }
      return hash;
    }),
  };
}
