// Asks NEAR Intents' 1Click for a signed quote and turns it into the contract's Quote.
import { createHash } from 'node:crypto';
export const ASSET = { USDT: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near', USDC: 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near', BNB: 'nep141:bnb.omdep.near' };
export const TOKEN = { USDT: '0x55d398326f99059fF775485246999027B3197955', USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', BNB: '0x0000000000000000000000000000000000000000' };
const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function unbase58(s, size) { let n = 0n; for (const c of s) n = n * 58n + BigInt(ABC.indexOf(c)); return `0x${n.toString(16).padStart(size * 2, '0')}`; }

// connectedWallets: the addresses that paid the slot. 1Click screens them; its signature does not cover the field, so the contract needs nothing.
// appFees: [{ recipient: NEAR Intents account, fee: basis points }], a forwarder's reward. Not signed either, but the contract's value rule counts it.
export async function ask({ coin, amount, slot, zcashAddress, dry = false, connectedWallets = [], appFees = [], slippageTolerance = 200 }) {
    if (slippageTolerance !== 100 && slippageTolerance !== 200) throw Error('Unsupported slippage limit.');
    const r = await fetch('https://1click.chaindefuser.com/v0/quote', { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dry, swapType: 'EXACT_INPUT', slippageTolerance, originAsset: ASSET[coin], depositType: 'ORIGIN_CHAIN', destinationAsset: 'nep141:zec.omft.near', amount: String(amount), recipient: zcashAddress, recipientType: 'DESTINATION_CHAIN', refundTo: slot.toLowerCase(), refundType: 'ORIGIN_CHAIN', deadline: new Date(Date.now() + 20 * 60e3).toISOString(), ...(connectedWallets.length ? { connectedWallets } : {}), ...(appFees.length ? { appFees } : {}) }) });
    const t = await r.json();
    if (!r.ok) throw new Error(t.message ?? r.status);
    return t;
}
export function toQuote(a) {
    const q = a.quote; const sig = unbase58(a.signature.replace('ed25519:', ''), 64);
    return { amount: q.amountIn, amountOut: q.amountOut, minAmountOut: q.minAmountOut, refundFee: q.refundFee, withdrawFee: q.withdrawFee, slippageBps: a.quoteRequest.slippageTolerance, timeEstimate: q.timeEstimate, depositAddress: q.depositAddress, amountInFormatted: q.amountInFormatted, amountInUsd: q.amountInUsd, amountOutFormatted: q.amountOutFormatted, amountOutUsd: q.amountOutUsd, deadline: q.deadline, timeWhenInactive: q.timeWhenInactive, timestamp: a.timestamp, r: sig.slice(0, 66), s: `0x${sig.slice(66)}` };
}
