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

## Ten payments

The [public demo](https://nobosslab.com/mailslot/#ten-payments) made ten separate 2 USDT payments from Dec 25 to Dec 29, 2026. **We funded both ends.** A server forwarded these payments. Our [automatic shop receiver](receiver.md#automatic-receiver) is a separate program. A visitor can start the demo, but the button cannot tell us their identity. These payments provide no evidence of sales.

**The ten notes held 0.02218575 ZEC.** At swap completion 1Click reported 0.02138575 ZEC in total. The unused network allowance went into the notes. For example, on payment 10 the report said 212,686 zats. The bridge reserved 22,000 zats for the network, which took 15,000. The remaining 7,000 brought the credit to 219,686 zats. The relayer took its separate 10,000 zats.

Each row links the records for one payment. Seconds run from the BNB Chain payment block to the Zcash block. The median was 138.5 seconds, with a range of 91 to 255. A wallet may take longer to confirm a payment. For run 10 the server reported success 152 seconds after the start, while the two blocks were 142 seconds apart.

| Run | BNB Chain | Withdrawal | Zcash | Report (zats) | Note (zats) | Extra (zats) |
|---:|---|---|---|---:|---:|---:|
| 1 | [Pay](https://bscscan.com/tx/0xc6428d498567e53f4e3717771de1d1c98cc7795f294b226d86e6adfd2fe1368a) · [Forward](https://bscscan.com/tx/0xadfb82f772dd9d55b6d1d1a8ae58b0590483f4e8741d6fd3262cd76625782cb4) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0xe95a0fc686015fdfa4aeb9637701e428b8ef73ce) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=HQGfWiiy1PDNfdzRfJg5CbagdRzonDr4dZhxSHUsmvHa) | [217 s](https://api.zecblock.com/v1/transactions/8b7dfe637d0b4ffc2f2a75d234b90de98c8942d68a64eb2f68d699e7c3be6bcf) | 215,493 | 222,493 | 7,000 |
| 2 | [Pay](https://bscscan.com/tx/0x2e478977c12a5965fa2b679a738c35a3384065e417819d0b651aef9b91f81bdd) · [Forward](https://bscscan.com/tx/0x445ec01233fe792971164e0bdfef13def871faa051b375a7b85847ed88057e71) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0x64278d4eb7231f616e9ab8644afbdab545b91ace) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=Ggx2mKYF4Ak9HWjBNzcx6AD5JkYVQwGeW4JmrcnteFLx) | [144 s](https://api.zecblock.com/v1/transactions/667a52d5751d44cdcb16ee65fac6ee9ad143505a424ca23bc1c4f26f050cfde7) | 215,802 | 222,802 | 7,000 |
| 3 | [Pay](https://bscscan.com/tx/0xa6d2bfc41f897bd397258c975b4074a436b769850872432b9b506937ba70ef5c) · [Forward](https://bscscan.com/tx/0x8adfcef30a6c043d4ffe37e4bf560c2bed600426c5d8f12903377a0320847edb) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0x09a89d04807bb5a4b923939f610999d7c2a515e0) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=HhbnGTVib9hUmKMNbASu55B4rzmnapmVWEAGTvRxnVkf) | [135 s](https://api.zecblock.com/v1/transactions/b81db3a796d4596052df2c8b09c8344655cfd045e406ef6d11e8b4e8beddfe7b) | 215,171 | 222,171 | 7,000 |
| 4 | [Pay](https://bscscan.com/tx/0xef3d670c10444593d727db4da66d4ffc2b44de828af45cf405d184fc7b1c7f9f) · [Forward](https://bscscan.com/tx/0x3680a7385295d6f76a0d1978b1dd8d08d494f64509499840c5847d476c401073) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0xfd7db7eac704077100698d378424e9225af6e822) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=HmkiNDzjBfKq1X7dcy3AY6ZXDbrmARotLEvwsmkeVUDM) | [97 s](https://api.zecblock.com/v1/transactions/b24d414f25b93cfa90bc8591c6f790f70ee7d14fb3dd82493efffab2ee41a832) | 210,972 | 222,972 | 12,000 |
| 5 | [Pay](https://bscscan.com/tx/0x65b7bf3efb5931fcfabac1ffabcdd193ecb0a4bab3254a5eca82b8c1e0f705e0) · [Forward](https://bscscan.com/tx/0xb9687331669436e3daf6fd21b14850e3cffa3b42a9ca5b68f78fc8750df9f239) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0xaa7667235fd17a1afa56654015c31e6a6340ef45) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=9v5QfJw5CYWVoc7BLqPUC5pbbHGzgci6HRbx3anwEKuv) | [103 s](https://api.zecblock.com/v1/transactions/04a936a3bbab97b4ea0abd8d964a5986856209a006d6a6c81ca4e6d9035be08f) | 212,164 | 224,164 | 12,000 |
| 6 | [Pay](https://bscscan.com/tx/0x54963c0a415fa4eef89909f0ee8b02272f6ccd38ec2a56a76426f1296baf4741) · [Forward](https://bscscan.com/tx/0xc5ca1ba242fa288ba79b7cdbc186563a9696093209ed09a0b610d3e47a5a4af9) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0x6c92cd68b62bd94ee1921e5813f96dc9714f72cb) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=13bHXksfAz8Hkhr2didgqWQz47AeyELM44mHv8Q1n7wE) | [113 s](https://api.zecblock.com/v1/transactions/9f933909b830d73cf29b1679d07bb31ac0c7149500aff28e59815ce65997648c) | 215,888 | 222,888 | 7,000 |
| 7 | [Pay](https://bscscan.com/tx/0xdc069e714770548dbd661e6a871db07b17b803824dad8c655498c861bebd0a52) · [Forward](https://bscscan.com/tx/0x7b388af512f9881a5f801a92025f225aba27490778b53ddf0bbfc8a8c2063a9c) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0x47a51ed14838e80e66d0488acacb4434b0aa803e) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=AZmjsv4mcLLApAnHWqPbC78aqK2eMRzruDuNJzaHdDxD) | [199 s](https://api.zecblock.com/v1/transactions/59b970d852372e59f97e850c102733999cda1b2d7e4612556481818100624edb) | 213,942 | 220,942 | 7,000 |
| 8 | [Pay](https://bscscan.com/tx/0xcbc94411ad9e75eba053b8e7e84420859d2b04522a692db3c38b6937d3e71afd) · [Forward](https://bscscan.com/tx/0xe9b6dcfb81189a201a011a17d8ea83c79a81541f8b6fb4785cfb82eb71e1d509) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0x29942f6811e176fbc9923b66e421769db105fee5) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=k54XHp87dPV5M5AUQL2vocfPitAYNv546s95MpG7cfd) | [91 s](https://api.zecblock.com/v1/transactions/c9348c0bebdc392e4ac47ec94d75797a6ea1cf3c2601e6eb9cfa73be4d064ebb) | 213,884 | 220,884 | 7,000 |
| 9 | [Pay](https://bscscan.com/tx/0x60060af0e2f1d9d949202ad47b49e1ae30f5d4c2a6ae638c1ee6cb885f6ccd15) · [Forward](https://bscscan.com/tx/0xeab70c3a5a3d506733b2d9080864398eaec0fd74b8d586da695def242b61bc24) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0xb2fc9f2cab23769546ec3a82c10957f44c66c47a) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=8kCq25dN6TgPdpzALgKQNxLJfS7owovSZvREJyoDUtiD) | [255 s](https://api.zecblock.com/v1/transactions/39b03ae9708e27f6eb7d2da6b9449a929851c57181a0c526d0893d1a384b1645) | 212,573 | 219,573 | 7,000 |
| 10 | [Pay](https://bscscan.com/tx/0x2e8a76886fdfb2f87d2a6bc5b688ceea73752d16be5f3ed5a97eebe821370b52) · [Forward](https://bscscan.com/tx/0x3126153ec65a1597efb3994246532f39ab3286b80f48b16807bdff80f4677e90) | [Swap](https://1click.chaindefuser.com/v0/status?depositAddress=0x7eed553f370944519ea78fdcfb868571d4c4ce4f) · [Bridge](https://mainnet.api.bridge.nearone.org/api/v4/transfers/transfer?transaction_hash=2W8o4xV1nyhfhErrFi2A6DvEAmbb9ZQiXkUdD8iTj4w5) | [142 s](https://api.zecblock.com/v1/transactions/b4e8c742237cb33280198a9f089b3cb7a9f07e3c743a9c6dc0282c9ae466625c) | 212,686 | 219,686 | 7,000 |
| **10 total** | **20 USDT** | | | **2,138,575** | **2,218,575** | **80,000** |

Payment and forwarding gas together cost 0.000311634585 BNB for the ten runs. The pool increase matched the note in each transaction. This equality alone cannot identify a payee. We used the **published incoming viewing key for this demo only** to verify who received each credit. A note proves receipt at that time. The recipient could have spent it since then.

### Recheck a row

1. On BNB Chain, match the 2 USDT payment into [our slot](https://bscscan.com/address/0x228Ad8306884C4fE019DcAb68827F283B8909672#tokentxns) to the next 2 USDT forward. Check the slot’s `Forwarded` event for the deposit, amount and minimum in zats. All ten runs used the same payer and slot. The next payment came after the previous Zcash block. For a real order use a fresh slot and verify the sender.
2. In the swap record match the origin transaction to that forward, the destination transaction to the Zcash link and the last NEAR transaction to the bridge. Check the recipient, zero refund and `swapDetails.amountOut`. Each reported amount met the minimum from its own forward.
3. In the bridge record match the final transaction, recipient and block height. Compare the 22,000 zat network allowance in `msg` to `feeZat` on Zcash. The fee was 10,000 twice and 15,000 eight times. The unused amount explains each difference.
4. For the private credit check, follow [Check that the ZEC arrived](../README.md#check-that-the-zec-arrived) with `zcash/uivk-noirwallet.txt`. We retrieved the raw transactions from a lightwallet server, compared their heights with ZecBlock, and used [this revision of Zcash’s test vectors](https://github.com/zcash/zcash-test-vectors/tree/f28fe910fd154a1d0018ddb25b147677b5dc2128). Each ID must match the bytes. Each transaction has one Ironwood action, with a note for address index 0 and a matching commitment.

To prepare all ten raw transactions from an indexed Zcash node, run this from the repository root with `zcash-cli` configured. It creates a new directory and will stop if it already exists. The last command needs [uv](https://docs.astral.sh/uv/) and the `ztv` checkout from the README.

```sh
python3 - <<'PYTHON'
from pathlib import Path
import re, subprocess

table = Path('docs/fees.md').read_text().split('## Ten payments\n', 1)[1].split('### Recheck', 1)[0]
ids = re.findall(r'api[.]zecblock[.]com/v1/transactions/([0-9a-f]{64})[)]', table)
if len(ids) != 10 or len(set(ids)) != 10:
    raise SystemExit('Expected ten distinct Zcash transactions')
folder = Path('demo-notes')
folder.mkdir()
for txid in ids:
    raw = subprocess.check_output(['zcash-cli', 'getrawtransaction', txid], text=True).strip()
    if not re.fullmatch(r'(?:[a-fA-F0-9]{2})+', raw):
        raise SystemExit('Missing transaction bytes for ' + txid)
    (folder / (txid + '.hex')).write_text(raw + '\n')
PYTHON
UIVK=$(cat zcash/uivk-noirwallet.txt) uv run --no-project --python 3.12 --with-requirements zcash/requirements.txt python zcash/received.py ztv demo-notes/*.hex
```

Look for ten lines with `1 action, 1 ours` and `total 0.02218575 ZEC`. Check each amount separately. The viewing key is specific to this published demo. Never send anyone a private viewing key or recovery words.

## Invoice estimates

These are dry quotes, separate from the payments above. Around 12:08 UTC on December 29, 2026, we alternated four amounts for five rounds over about 30 seconds. We asked 1Click for exact USDT input to our example shielded address, 2% slippage, no app fee and no deposit. All 20 previews returned a price. Repeated quotes in half a minute can share the same price. They tell us little about a different day.

| Input | Median ZEC value in USD | Median USD after gas | Range after gas |
|---|---:|---:|---:|
| 2 USDT | 1.73 | 1.68 | 1.68–1.68 |
| 5 USDT | 4.70 | 4.66 | 4.66–4.66 |
| 25 USDT | 24.55 | 24.51 | 24.51–24.51 |
| 100 USDT, swap comparison only | 98.98 | 98.94 | 98.92–98.94 |

For each preview, take `quote.amountOutUsd`, then subtract 0.00009 BNB × 463.70 USD per BNB = 0.041733 USD. We used the full forwarding budget from the [invoice page](../site/invoice.mjs) and a fixed Dec 28 value for BNB. Take the median and round to cents **at the end**. The withdrawal allowance of about 0.26 USD is already deducted in the quote. Customer gas and setup cost extra. At the smallest size the estimated cost is about 16% of face value. At 25 USDT it is about 2%.

**Did a shop keep 98%?** The first set put a 25 USDT invoice just above that mark. We checked again from 12:29:39 to 12:30:10 UTC. We rotated through 19 to 25 USDT in whole steps, three times each. None of the 21 additional previews reached 98% after the same forwarding budget, even with no setup cost. The median for 25 USDT had moved to 24.43 USD, or 97.74% using unrounded figures. A particular invoice size cannot guarantee that return. We have no settled 25 USDT invoice.

The invoice range is 2 to 25 USDT or USDC. The 100 USDT row only compares the swap route. [Preview a new invoice](https://nobosslab.com/mailslot/#receive) before deciding. The preview reserves no price. Another forwarder can use a different quote with a lower minimum. Receipt of any amount still depends on 1Click.

For comparison, our shop’s own Dec 28 balance estimates were 1.83 USD and 4.74 USD before gas. Subtract the actual forwarding costs of 0.0000321061 BNB and 0.0000637153 BNB at the same BNB price. The shop kept about **1.82 USD on 2 USDT** and **4.71 USD on 5 USDT** at the displayed wallet rates. These figures are approximate and the wallet rates can differ from 1Click’s.
