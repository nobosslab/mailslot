"""Tests received.py on the test vectors that Zcash publishes and on one of our payouts. No phrase, no network, half a minute.
uivk.txt fits the payouts 124bae4e... and 3706a756..., uivk-noirwallet.txt the three others.
    UIVK=$(cat zcash/uivk.txt) uv run --no-project --python 3.11 --with-requirements zcash/requirements.txt python zcash/test_received.py ZTV_DIR TX.hex"""
import json, pathlib, sys
from types import SimpleNamespace as Fields
import received
from received import Fp, Scalar, opened, transaction, our_keys

vectors = lambda name: [dict(zip([n.strip() for n in rows[1][0].split(',')], row)) for rows in [json.loads((pathlib.Path(sys.argv[1]) / f'test-vectors/json/{name}.json').read_text())] for row in rows[2:]]
hexed = lambda x: x if isinstance(x, str) else bytes(x).hex()
seen = {'no': 0, 'Orchard': 0, 'Ironwood': 0, 'both': 0}
for name in 'zip_0244', 'ironwood_v6_tx_hash':
    for v in vectors(name):
        tx, txid = transaction(bytes.fromhex(hexed(v['tx'])))
        assert txid == bytes.fromhex(hexed(v['txid']))[::-1].hex(), f'{name}: another ID'
        a, b = bool(tx.vActionsOrchard), bool(tx.vActionsIronwood)
        seen['both' if a and b else 'Orchard' if a else 'Ironwood' if b else 'no'] += 1
print('transaction IDs as published, by the pools they use:', seen)

notes = 0
for v in vectors('orchard_note_encryption'):
    get = lambda key: bytes.fromhex(hexed(v[key]))
    action = Fields(ephemeralKey=get('ephemeral_key'), encCiphertext=get('c_enc'), nullifier=get('rho'), cmx=get('cmx'))
    ivk = Scalar.from_bytes(get('incoming_viewing_key')[32:])
    assert opened(ivk, action, 2) == (get('default_d'), v['v'], None)
    assert 'does not belong' in opened(ivk, action, 3)[2]  # an Orchard note in the other pool
    other = Fields(**vars(action) | {'cmx': bytes([action.cmx[0] ^ 1]) + action.cmx[1:]})
    assert 'commitment' in opened(ivk, other, 2)[2]
    assert opened(Scalar(7), action, 2) is None  # not our key
    notes += 1
print(notes, 'Orchard notes opened, each refused in the wrong pool, with another commitment and with another key')

raw = bytes.fromhex(pathlib.Path(sys.argv[2]).read_text().strip()); tx, txid = transaction(raw); action = tx.vActionsIronwood[0]; ivk = our_keys()[1]
d, v, wrong = opened(ivk, action, 3)
assert wrong is None and v > 0 and txid == pathlib.Path(sys.argv[2]).stem
for field in 'cmx', 'nullifier', 'encCiphertext':
    was = getattr(action, field); setattr(action, field, bytes([was[0] ^ 1]) + was[1:])
    assert (got := opened(ivk, action, 3)) is None or got[2], f'{field} changed and nobody noticed'
    setattr(action, field, was)
at = raw.index(action.encCiphertext) + 100  # in the memo
assert transaction(raw[:at] + bytes([raw[at] ^ 1]) + raw[at + 1:])[1] != txid
for cut in raw[:-1], raw + b'\0':
    try: transaction(cut); raise SystemExit('a cut or longer transaction was accepted')
    except AssertionError: pass
print('our payout: right as it is, wrong after each of six changes')
