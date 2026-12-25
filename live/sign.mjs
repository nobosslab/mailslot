// Signs the payments that live/server.mjs may send: 2 USDT each, from the payer to our own slot, one per nonce. Offline apart
// from reading the nonce. The payer's key stays on this machine, only the signed transactions go to the server.
//   PRIVATE_KEY=0x... node live/sign.mjs COUNT > signed.json
import { createPublicClient, encodeFunctionData, erc20Abi, http, parseUnits } from 'viem';
import { bsc } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
import { TOKEN } from '../script/quote.mjs';
const SLOT = '0x228Ad8306884C4fE019DcAb68827F283B8909672'; const amount = parseUnits('2', 18);
const account = privateKeyToAccount(process.env.PRIVATE_KEY); const count = Number(process.argv[2]);
if (!(count >= 1 && count <= 40)) throw new Error('COUNT: 1 to 40');
const first = process.env.FIRST ? Number(process.env.FIRST) : await createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC_URL ?? 'https://bsc-rpc.publicnode.com') }).getTransactionCount({ address: account.address });
const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SLOT, amount] }); const raw = {}; const gasPrice = 100000000n; // 0.1 gwei, twice what the network wants on Dec 25. If it wants more, the server closes and these are signed anew
for (let nonce = first; nonce < first + count; nonce++) raw[nonce] = await account.signTransaction({ chainId: 56, type: 'legacy', to: TOKEN.USDT, data, nonce, gas: 60000n, gasPrice });
console.log(JSON.stringify({ payer: account.address, to: SLOT, amount: String(amount), gasPrice: String(gasPrice), raw }));
