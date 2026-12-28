// Terms shared by the public rehearsal and the one-invoice receiver on localhost.
// Amounts used for consent are integers. The USD comparison is a display estimate only.
import { formatUnits, parseUnits } from 'viem';
export const GAS = 900000n, PRICE = 100000000n, MAX_GAS = GAS * PRICE;
export const WINDOW = 60 * 60 * 1000, REVIEW = 3 * 60 * 1000;
export const MAX_BNB = formatUnits(MAX_GAS, 18);
export function invoice(coin, text) {
  if (!['USDT', 'USDC'].includes(coin)) throw Error('Choose USDT or USDC.');
  if (typeof text !== 'string' || !/^[1-9]\d?(\.\d{1,6})?$/.test(text)) throw Error('Use 2 to 25, with up to six decimal places.');
  const amount = parseUnits(text, 18);
  if (amount < 2n * 10n ** 18n || amount > 25n * 10n ** 18n) throw Error('Choose an invoice between 2 and 25.');
  return { coin, text: formatUnits(amount, 18), amount: String(amount) };
}
function units(n) {
  if (typeof n !== 'string' || !/^\d{1,32}$/.test(n)) throw Error('The quote is missing an amount.');
  return BigInt(n);
}
export function terms(spec, q) {
  const amount = units(spec.amount), expected = units(q.amountOut), minimum = units(q.minAmountOut);
  const refund = units(q.refundFee), fee = units(q.withdrawFee);
  if (units(q.amountIn) !== amount || !expected || !minimum || minimum > expected ||
      minimum < expected * 98n / 100n || refund > amount / 50n)
    throw Error('The quote does not match the amount, slippage or refund limit.');
  const a = Number(q.amountInUsd), b = Number(q.amountOutUsd);
  if (![a, b].every(v => Number.isFinite(v) && v > 0) || b * (1 + Number(fee) / Number(expected)) < a * 0.985)
    throw Error('The quoted value is outside the contract limits. Try a new preview.');
  return { ...spec, minimum: String(minimum), floor: formatUnits(minimum, 8),
    expected: formatUnits(expected, 8), cost: (a - b).toFixed(2), refund: formatUnits(refund, 18),
    maxRefund: formatUnits(amount / 50n, 18), payoutFee: formatUnits(fee, 8) };
}
// Keep the preview floor fixed. Reserve part of its 2% for price changes before payment.
// Only the automatic receiver asks for the tighter 1% limit on the signed quote.
export const FORWARD_BPS = 100;
export function accept(spec, reply) {
  const t = terms(spec, reply.quote);
  if (BigInt(t.minimum) < BigInt(spec.minimum)) throw Error('The new quote pays less than your minimum. Check the slot.');
  if (reply.quoteRequest?.slippageTolerance !== FORWARD_BPS || reply.quoteRequest?.appFees?.length ||
      BigInt(t.minimum) < BigInt(reply.quote.amountOut) * BigInt(10000 - FORWARD_BPS) / 10000n)
    throw Error('Unexpected quote terms. Check the slot.');
  return t;
}
