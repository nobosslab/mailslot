# Why the pool gained more than 1Click reported

Our shop’s NoirWallet showed **0.002311 ZEC** after the 2 USDT invoice on December 28, 2026. We recorded that shielded balance to six decimal places. The public Zcash transaction shows **0.00231116 ZEC** entering the pool. Our earlier note left the difference from 1Click open. Matching the bridge records explains it.

[Verify the manual invoice](https://nobosslab.com/mailslot/#verify-shop) asks for public records. It makes no payment and has no access to the shop’s wallet. We played both sides. BNB Chain and 1Click make the intended Zcash address public. A reader can audit the flow into the pool. Only the wallet holder can confirm their own credit without sharing more data.

## December 28 · 5 USDT automatic invoice

The shop received 0.005804 ZEC at the wallet’s six-place display precision. Its transaction link matched the [Zcash record](https://cipherscan.app/tx/16d2b95874cc8e58986d30b43d9e470747b94e184676972980ba83a41c38aa93). The public pool gained 580,447 zats. The [wallet display](../site/invoice-credit.png) is our own observation. We ran both wallets.

The bridge started with 605,447 zats. The 1Click report took off the full allowance of 32,000, leaving 573,447. Of the 32,000, the relayer took 10,000 and the network used 15,000. The unused 7,000 explain the difference. At 1Click’s historical rate of 822.64 USD per ZEC, the provider amount and public pool gain were worth 4.72 and 4.77 USD. Our wallet showed 4.74 USD at its own price. The 0.0000683956 BNB paid for the two BNB Chain transactions was extra.

## Follow one withdrawal

One ZEC is 100 million zats. For the December 28 manual payment the arithmetic in zats is as follows.

| Record | Amount | How to check |
|---|---:|---|
| Withdrawal on NEAR | 251,116 | In the bridge record match the last NEAR transaction from 1Click to the Zcash transaction. |
| 1Click allowance | 32,000 | The swap record gives `withdrawFee`. The bridge message caps gas at 22,000, plus a separate 10,000 relay charge. |
| 1Click reported payout | 219,116 | 251,116 − 32,000. Use `swapDetails.amountOut` for the completed swap. |
| Bridge settlement | 241,116 | 251,116 − 10,000 to the relayer. The connector burned this amount on NEAR. Zero protocol fee and zero refund. |
| Zcash network fee | 10,000 | The explorer gives `feeZat`. |
| Into the shielded pool | 231,116 | 241,116 − 10,000. The negative of `valueBalanceIronwoodZat` agrees. |

The network used 12,000 zats less than its cap. That 0.00012000 ZEC entered the pool in the same transaction. The 1Click status still reports 219,116. The $1.74 and $1.84 comparisons use the same 794.36 USD per ZEC. NoirWallet’s own estimate was $1.83. BNB gas was extra.

## Check three dates

All four payments were our own on mainnet. Each had a 32,000-zat allowance, a 22,000-zat network fee cap and a 10,000-zat relayer charge. These measurements apply to the individual payments. Future fees can differ.

| Date in 2026 | 1Click reported | Withdrawal | Network fee | Pool gain | Above report | Public evidence |
|---|---:|---:|---:|---:|---:|---|
| Dec 28, automatic | 573,447 | 605,447 | 15,000 | 580,447 | 7,000 | [1Click](https://1click.chaindefuser.com/v0/status?depositAddress=0x41DD065997C467152737F308458B977Ca0769A93) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=AU3KAcA8tUEjLBvNcRYqDNcKkajwy2rQsajr7Qkh62Ef) · [NEAR](https://nearblocks.io/txns/AU3KAcA8tUEjLBvNcRYqDNcKkajwy2rQsajr7Qkh62Ef) · [Settlement](https://nearblocks.io/txns/Ddy2HAt3ycXXf4rA7VAmk91WinNZL1kAGe5MQJKcbddk) · [Zcash](https://api.zecblock.com/v1/transactions/16d2b95874cc8e58986d30b43d9e470747b94e184676972980ba83a41c38aa93) |
| Dec 28, manual | 219,116 | 251,116 | 10,000 | 231,116 | 12,000 | [1Click](https://1click.chaindefuser.com/v0/status?depositAddress=0x5D9f7eFcD5cdad353782673E4B36b9af280e9881) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=RMj7krmS9NAqEYiJKB4MkcM6j6mkCgFjfi3fD3SeRni) · [NEAR](https://nearblocks.io/txns/RMj7krmS9NAqEYiJKB4MkcM6j6mkCgFjfi3fD3SeRni) · [Settlement](https://nearblocks.io/txns/QGUJeuj4BUdP5YYR9Z7tk7CZaB3vkAAf6xX1enN2tyw) · [Zcash](https://api.zecblock.com/v1/transactions/ebe7a6a770e357ee0b063f021fdeb16a5b85570a587e8d8a42f2fd7620fe52ec) |
| Dec 24 | 999,362 | 1,031,362 | 15,000 | 1,006,362 | 7,000 | [1Click](https://1click.chaindefuser.com/v0/status?depositAddress=0xEFA90d20f95B607658f6890104e4f3F19CaeB537) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=82N1zZHwzNe9MGanu2bQA4VL7ZfC2QbZioHLLe6bhquT) · [NEAR](https://nearblocks.io/txns/82N1zZHwzNe9MGanu2bQA4VL7ZfC2QbZioHLLe6bhquT) · [Settlement](https://nearblocks.io/txns/5B41wnDS2Ys3Ne83yUrp1T3VNZXY6CjbiRChRvWKximC) · [Zcash](https://api.zecblock.com/v1/transactions/c6abd2c027b999b4078ab194f0b55cc8f5c9818d231c5c511212848a762558f9) |
| Dec 23 | 209,628 | 241,628 | 15,000 | 216,628 | 7,000 | [1Click](https://1click.chaindefuser.com/v0/status?depositAddress=0x049107DEfAD350904EC1809Ec2a9bE204Fffa7eE) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=5w1DWJ6RM66NZdeQes6f7T1iW7Trojcjz8Nb84xCAAgV) · [NEAR](https://nearblocks.io/txns/5w1DWJ6RM66NZdeQes6f7T1iW7Trojcjz8Nb84xCAAgV) · [Settlement](https://nearblocks.io/txns/A4oHTmMzxxpfhqm2B5LLpmjXcLzjkM8jBvwwozoBnMXG) · [Zcash](https://api.zecblock.com/v1/transactions/83d17c00a7d3dbac1b0223bd85a8c5147a4b800f80c01fda606a8197345cbb24) |

1. In each 1Click row open `swapDetails`. Take the last `nearTxHashes` entry and the sole `destinationChainTxHashes` entry. Match the first to `initialised.transaction_hash` and the second to `finalised.transaction_hash` of one settled bridge transfer. Check the recipient, the Zcash block hash and the amount as well.
2. In the bridge response check `amount`, `msg`, `utxo_meta.relayer_fee` and `utxo_meta.protocol_fee`. The [browser code](../site/receipt.mjs) performs this calculation for December 28 and checks the named settlement transaction. An unavailable source leaves the check incomplete.
3. For a separate check of the underlying events, look up the NEAR withdrawal and settlement using the bridge hashes. The withdrawal has `ft_withdraw` and `InitTransferEvent`. The settlement has `verify_withdraw_details` from `zcash-connector.bridge.near`. Match the relayer fee, burned amount, zero protocol fee and zero refund. The NEAR token events show the corresponding transfer and burn.
4. Inspect the confirmed Zcash transaction. Its public inputs less public outputs equal the burned amount. Subtract the network fee. The result agrees with the movement into the shielded pool. No viewing key or private wallet data is needed.

This command reads the December 28 connector event from an archival NEAR node. It needs curl and jq.

```sh
curl -fsS https://archival-rpc.mainnet.near.org -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":"receipt","method":"tx","params":{"tx_hash":"QGUJeuj4BUdP5YYR9Z7tk7CZaB3vkAAf6xX1enN2tyw","sender_account_id":"omni-relayer.bridge.near","wait_until":"FINAL"}}' |
  jq -e '.result.receipts_outcome[].outcome | select(.executor_id=="zcash-connector.bridge.near") | .logs[] | select(startswith("EVENT_JSON:")) | ltrimstr("EVENT_JSON:") | fromjson | select(.event=="verify_withdraw_details") | .data[] | select(.success==true)'
```
