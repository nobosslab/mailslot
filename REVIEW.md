# Mailslot security review, Dec 23 2026

Scope: src/Mailslot.sol, src/OneClickQuote.sol, script/quote.mjs, script/keeper.mjs, test/. Read only. The one addition is test/review/Review.t.sol (3 tests, all pass).
The 19 existing tests pass. The bytecode on chain matches this source: the implementation 0x8c75...558b is byte-identical to out/, and the factory 0xb78c...01d1 is identical apart from its immutable.
The signing scheme comes from 1Click's own SDK (@defuse-protocol/one-click-sdk-typescript 0.1.26, `src/quote-signature.ts`). It signs json-stable-stringify({...signedRequest, ...signedQuote, timestamp}) as base58(sha256(.)), with key ONE_CLICK_MANAGER_PUB_KEY = reYaWh...Vifc. That key decodes to `KEY` in the contract.

## H-1 (high): any caller can take a cut of every forward through unsigned `appFees`, and the cut grows when the slot is forwarded in portions
The SDK sets `appFees: void 0` (and also `depositMode`, `sessionId`, `partnerId`, `userAccountId`, `connectedWallets`) before it hashes. So 1Click's signature is the same whatever `appFees` the requester asked for. An app fee is "part of amountIn in basis points" and goes to an Intents account the requester picks. The only limit is the value rule: `amountOutUsd + 0.35 >= 0.975 * amountInUsd`.
Scenario: a bot watches `Opened`/`Forwarded` events (they reveal the u1 and backup) and USDT `Transfer`s to known slots. It requests a quote with the right recipient and refundTo, adds `appFees:[{recipient:"bot.near", fee:N}]`, and calls `forward` before the keeper does, or front-runs the keeper's pending transaction.
- On the real 10 USDT quote, in 9.992 USD and out 9.8406 USD, the rule accepts anything down to 9.3922. That leaves 0.448 USD (4.5 %) the bot can take as fee (see `test_value_rule_headroom`).
- The "at least half" rule does not stop this. Each portion of half the balance gets its own 35-cent allowance (`test_half_portion_is_accepted`). Taking 10 USDT down in halves gives about 5 forwards, which allows about 0.25 + 5 x 0.35 = 2 USD of loss (20 %). After 1Click's real fixed cost of about 0.22 USD per payout (withdrawFee 32000 zat), roughly 0.9 USD of that goes to the bot, against about 5 x 1.5 cents of gas. If the input is worth 0.359 USD or less, the rule even accepts `amountOutUsd = 0`.
- On a 1000 USD slot the cut is still about 2 % plus 35 cents per portion.
The README says the value rule "caps" partner fees. It does, but the cap is loose enough to pay a bot.
Fix, ideally several of these together:
(a) Charge the fixed allowance once per balance, not once per call: require `q.amount == balance` (or `balance - q.amount` below a dust limit). Alternatively, store the last forward time and refuse a second forward within MAX_AGE.
(b) Replace FIXED_COST with the signed fee: `withdrawFee * amountOutUsd / amountOut`. Tighten MIN_VALUE_BPS to about 9900 on top of the quote's own `minAmountOut`.
(c) Optionally let the backup name a keeper, so that only that keeper may forward (stay permissionless when backup = 0).
(d) Ask 1Click to sign `appFees` (and the other omitted fields). Until they do, treat every unsigned field as attacker-chosen.

## M-1 (medium): an attacker can park the money at 1Click for as long as it likes (no upper bound on deadline, no lower bound on slippage)
`forward` only checks `deadline >= now + 15 min` and `slippageBps <= 100`. The signed `deadline` is the quote's: in all four fixtures it equals the request deadline plus 3 days, and the spread `{...request, ...quote}` overwrites the request's `deadline`. The README's own first payment shows that a failed swap is held until the request deadline and then refunded.
Scenario: the attacker requests `slippageTolerance: 0` (accepted) and a deadline months or years ahead, then forwards. With zero slippage the fill is likely to fail and the money sits at 1Click until that deadline. It is not stolen, but it is frozen, and the keeper cannot help. Repeated with short deadlines, each cycle costs the slot `refundFee` (about 0.01 USDT, signed but never checked) plus a delay.
The lower bound also does nothing: with the 3-day offset it accepts request deadlines in the past or 1 minute ahead, which become an instant QUOTE_EXPIRED refund.
Fix: bound both sides against the signed timestamp, for example `signedAt + 3 days + 10 min <= deadline <= signedAt + 3 days + 30 min` (as the README plans). Also check `timeWhenInactive`, require `slippageBps` within a band (for example 50..300), and cap `refundFee` relative to `amount`. Keep in mind that the 3-day offset is observed behaviour, not a documented API guarantee.

## L-1 (low, impact unverified): other unsigned request fields
The signed object does not cover `confidentiality` (PUBLIC/BASIC/ADVANCED, "request Confidential Intents handling"), `rebates` (up to 3 recipients), `insured` (+2 bps) or `depositMode`. The contract cannot see any of them, so a third party can set them freely. Nothing shows they can move the payout (recipient, recipientType and refundTo are signed), but changing them alters handling and fees in ways this review could not test without calling the API.
Fix: ask 1Click what these change for an ORIGIN_CHAIN -> DESTINATION_CHAIN swap. If any of them matters, the same fixes as H-1 (c) and (d) apply.

## L-2 (low): forwarding depends on 1Click's off-chain format, and backup = 0 then means money frozen for good
The contract hard-codes the field set, the key order, the key and the number formats. The SDK drops fields that are falsy (`timeEstimate: 0`, a missing `refundFee`) and adds `referral`, `depositMemo`, `virtualChain*` and `quoteWaitingTimeMs` when they are set. Any change to the format, any key rotation, or a new field makes every forward revert. With backup = 0 nothing can ever leave the slot. Not upgradeable by design.
Fix: warn on the website before anyone chooses backup = 0. Pin the SDK version in the fixtures and re-run them before every release.

## L-3 (low): `rescueSigned` is unproven with a real Zcash wallet
- Zcash `signmessage` returns a 65-byte compact signature whose header is 31..34 for compressed keys. `ecrecover` needs v = 27/28, so the caller must subtract 4 (not documented).
- `backup` must be keccak(uncompressed pubkey)[12:]. It cannot be computed from a t-address (hash160), so the user needs the raw pubkey.
- `uint8(text.length)` is only correct below 253 bytes. Today's text is about 160 bytes, so this is fine.
- The README lists the end-to-end NoirWallet test as still to do. If NoirWallet cannot sign with a transparent key, a Zcash-only user has no way out.
Fix: accept v in 31..34 (`v -= 4`), ship a tool that derives `backup` from the wallet's pubkey, and run one real rescue before advertising this path.

## L-4 (low): the rescue text has no chain id, no expiry, and one counter for all tokens
The text names the slot address but not `block.chainid`. If the deployer ever uses the same nonce on another EVM chain, the factory and every slot get the same addresses there, and a published BNB rescue signature works on that chain too. A signature also stays valid indefinitely until the counter moves. Two signatures prepared together (USDT and BNB, both "Rescue 1") cancel each other.
Fix: add `block.chainid` and optionally a deadline to `rescueText`, or use a counter per token.

## L-5 (low): slot identity and address checks
- The slot is derived from (u1, backup). Anyone can create a slot for a victim's u1 with themselves as backup and hand out that BNB address as "pay X here". Payers must check the backup, not only the u1.
- `args()` checks only `u1`, lowercase letters and digits, and at least 100 characters. There is no bech32m checksum. A typo gives a slot that 1Click will never quote, so its money can only leave through rescue.
- The README's "use a fresh u1 per slot" matters: the u1 shows up in calldata, events and on NEAR.
Fix: the UI shows the backup next to every slot address and validates the UA checksum (and ideally that it has an Orchard receiver) before it shows a slot. ZIP 316 forbids transparent-only UAs, but 1Click might still pay a UA's transparent receiver. Confirm on the Zcash side that the payout tx is shielded.

## N-1 (note): the dollar values are 1Click's own figures, not an oracle
In the USDC fixture `amountOutUsd == amountInUsd` exactly (24.991325). The BNB quote shows a 0.23 % spread where the USDT quote shows 1.5 %. The value rule is a sanity bound on numbers 1Click picks; it does not protect the price. The README already says these values are trusted.

## Checked and found sound
- Ed25519: S is decoded little-endian and must be in [1, L). `test_s_plus_L_rejected` shows S+L is refused. R is compared as the canonical compression of [S]B - [k]A, so a non-canonical R cannot pass. The key is a constant (no small-order key issue). k = SHA512(R || A || base58(sha256(json))) mod L matches SCL's `Verify_LE` and nacl.
- Message format: the key order matches json-stable-stringify. `deadline` comes from the quote. `minAmountIn` and `amountIn` are taken equal to `amount`, which matches EXACT_INPUT.
- JSON tricks: every key and fixed value is written by the library. Numbers and addresses are typed and printed by LibString. Free strings pass `plain()` (digits . - : T Z), which rules out quotes, backslashes, unicode and whitespace. The u1 is limited to [0-9a-z] and refundTo is printed in lowercase, so case, escaping and duplicate-key tricks find nothing to work with.
- Redirection: `originAsset` is bound to `token`, recipient to the slot's u1, refundTo to `address(this)`, and the transfer goes only to the signed `depositAddress`. Replay is blocked by `used[depositAddress]`, and since refundTo differs per slot, a quote for one slot cannot be used on another.
- CREATE2: `abi.encode(string, address)` is injective. The settings live in the clone's code, so there is no initializer to front-run and no slot can be pre-deployed with other settings. The implementation itself has no args, so its functions revert.
- Reentrancy: the only external callee in `forward` is a signed 1Click deposit address, reached after `used` is set. In rescue, only the backup picks `to`, and the counter moves before payment.
- `ecrecover`: zero results and backup = 0 are rejected. High-S signatures are accepted, which is harmless because the counter changes the text.
- Tokens: BSC USDT and USDC have 18 decimals and take no fee on transfer. Solady's SafeTransferLib handles transfers that return nothing.
