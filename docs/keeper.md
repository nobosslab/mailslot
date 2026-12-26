# Mailslot keeper

The keeper checks BNB, USDT and USDC separately. It requests a 1Click quote for the entire balance of each funded coin, simulates the call and forwards only after a successful simulation. A refused quote or unavailable balance for one coin does not stop the next. A one-shot pass exits with a failure if it could not forward a balance or finish a check.

- For tokens, it reads the balance and the newest incoming transfers at the same block height. It works back until the positive transfers cover the balance exactly. It also checks outgoing transfers so a previous withdrawal stops the search. `LOOKBACK` defaults to 20,000 blocks and `CHUNK` to 5,000. Both take positive whole numbers. Use `BSC_RPC_URL` to choose another node.
- Plain BNB has no Transfer logs. Set `PAYERS_BNB` to the known sender addresses, separated by commas. `PAYERS_USDT` and `PAYERS_USDC` override the token lookup. Use these only after verifying the senders. A shared `PAYERS` list is a fallback when a lookup fails. It applies to every such coin. Without a list the keeper skips that balance. A manual list stays in effect on every pass.
- These addresses go to 1Click as `connectedWallets`. A token sender can be an exchange. Incomplete node data can give a wrong answer even if the amounts add up. The list cannot prove who paid. The contract does not check it.
- `WATCH=60` waits 60 seconds after a pass and repeats. A price refusal can clear on the next pass. A mined revert costs gas. It pauses that coin until restart. After a send with an unknown outcome the keeper stops even in watch mode. Check the signing account and transaction before restarting.

Check the keeper without a key or network using `node --experimental-vm-modules --test script/keeper.test.mjs` from the clone. The test substitutes wallets and network replies.
