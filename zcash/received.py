"""Proves that ZEC reached our test wallet: trial-decrypts the Orchard outputs of raw Zcash transactions with the wallet's
incoming viewing key, using Zcash's reference code. Prints value and the address index per output that is ours.
SEED_PHRASE="..." uv run --no-project --python 3.11 --with-requirements zcash/requirements.txt \
    python zcash/received.py ZTV_DIR TX.hex [TX.hex ...]       (add --print-uivk to print the wallet's incoming viewing key)
Anybody, with the published key instead of the phrase: UIVK=uivk1... uv run ... python zcash/received.py ZTV_DIR TX.hex ...
ZTV_DIR is a clone of github.com/zcash/zcash-test-vectors. Raw transactions: https://api.blockchair.com/zcash/raw/transaction/HASH
(field raw_transaction).
Dec 23, our two payouts: 0.00432813 ZEC to address index 2 (124bae4e...) and 0.00403524 to index 1 (3706a756...). Both notes have
lead byte 3, a newer plaintext format than the reference code knows, so its own decrypt refuses them and its epk and commitment
re-check fails. What proves the note is ours: the ChaCha20-Poly1305 tag only verifies with a key from our viewing key, and the
diversifier inside is the one of our own address."""
import hashlib, os, struct, sys
sys.path.insert(0, sys.argv[1])
from zcash_test_vectors.orchard import key_components as orchard
from zcash_test_vectors.orchard.note_encryption import OrchardKeyAgreement, OrchardSym, kdf_orchard
from zcash_test_vectors.orchard.note import OrchardNote
from zcash_test_vectors.orchard.pallas import Fp, Point, Scalar
from zcash_test_vectors.hd_common import ZCASH_MAIN_COINTYPE, hardened
from zcash_test_vectors.unified_encoding import decode_unified, encode_unified, ORCHARD_ITEM
from zcash_test_vectors.ff1 import ff1_aes256_encrypt
from zcash_test_vectors.utils import i2lebsp, lebs2osp
from chacha20poly1305 import TagInvalidException


class Reader:
    def __init__(self, b): self.b, self.i = b, 0
    def take(self, n): v = self.b[self.i:self.i + n]; assert len(v) == n, 'short transaction'; self.i += n; return v
    def u32(self): return struct.unpack('<I', self.take(4))[0]
    def size(self):
        n = self.take(1)[0]
        return n if n < 253 else struct.unpack({253: '<H', 254: '<I', 255: '<Q'}[n], self.take({253: 2, 254: 4, 255: 8}[n]))[0]


def orchard_actions(raw):
    """Orchard actions of a v5 or v6 transaction: (cv, nf, rk, cmx, epk, c_enc, c_out)."""
    r = Reader(raw)
    header = r.u32(); version = header & 0x7fffffff
    assert header >> 31 and version in (5, 6), f'transaction version {version} not handled'
    r.take(16)  # version group, branch id, lock time, expiry height
    for _ in range(r.size()): r.take(36); r.take(r.size()); r.take(4)  # transparent inputs
    for _ in range(r.size()): r.take(8); r.take(r.size())  # transparent outputs
    spends, outputs = r.size(), None
    r.take(96 * spends)
    outputs = r.size()
    r.take(756 * outputs)
    if spends + outputs: r.take(8)
    if spends: r.take(32)
    r.take(192 * spends + 64 * spends + 192 * outputs)
    if spends + outputs: r.take(64)
    if version == 6:
        # Found by measuring, Dec 23: v6 carries one more byte (0 in our payouts) before the Orchard bundle. With it,
        # one action plus flags, value, anchor, a 4,992-byte proof and the signatures fill the transaction exactly.
        assert r.size() == 0, 'unknown v6 field is not zero'
    n = r.size()
    return [tuple(r.take(k) for k in (32, 32, 32, 32, 32, 580, 80)) for _ in range(n)]


def decrypt(ivk, epk_bytes, c_enc, rho, cmx):
    """The reference code's decrypt_using_ivk, but it reports the lead byte instead of insisting on 2."""
    epk = Point.from_bytes(epk_bytes)
    try: p = OrchardSym.decrypt(kdf_orchard(OrchardKeyAgreement.agree(ivk, epk), bytes(epk)), c_enc)
    except TagInvalidException: return None  # not ours: the ChaCha20-Poly1305 tag does not match
    d, v, rseed = p[1:12], struct.unpack('<Q', p[12:20])[0], p[20:52]
    g_d = orchard.diversify_hash(d)
    checks = OrchardKeyAgreement.derive_public(OrchardKeyAgreement.esk(rseed, rho), g_d) == epk
    note = OrchardNote(d, OrchardKeyAgreement.derive_public(ivk, g_d), v, rho, rseed)
    cm = note.note_commitment()
    return p[0], d, v, checks and cm is not None and cm.extract() == cmx


if os.environ.get('UIVK'):  # anybody: the published incoming viewing key of our demo wallet
    item = decode_unified(os.environ['UIVK'].strip(), 'uivk', {ORCHARD_ITEM: 64})['orchard']
    dk, ivk = item[:32], Scalar.from_bytes(item[32:])
else:  # we: from the wallet's phrase
    seed = hashlib.pbkdf2_hmac('sha512', ' '.join(os.environ['SEED_PHRASE'].split()).encode(), b'mnemonic', 2048)
    key = orchard.ExtendedSpendingKey.master(seed)
    for i in (32, ZCASH_MAIN_COINTYPE, 0): key = key.child(hardened(i))
    fvk = orchard.FullViewingKey.from_spending_key(key)
    dk, ivk = fvk.dk, Scalar(fvk.ivk().s)
    if '--print-uivk' in sys.argv:
        print(encode_unified([(ORCHARD_ITEM, dk + bytes(ivk))], 'uivk')); sys.exit()
ours = {lebs2osp(ff1_aes256_encrypt(dk, b'', i2lebsp(88, j))): j for j in range(0, 16)}
total = 0
for path in [a for a in sys.argv[2:] if not a.startswith('--')]:
    raw = bytes.fromhex(open(path).read().strip())
    txid = os.path.basename(path).split('.')[0]
    actions = orchard_actions(raw)
    found = []
    for cv, nf, rk, cmx, epk, c_enc, c_out in actions:
        out = decrypt(ivk, epk, c_enc, Fp.from_bytes(nf), Fp.from_bytes(cmx))
        if out:
            lead, d, v, sound = out
            found.append(v); total += v
            check = f'epk and note commitment re-check: {sound}' if lead == 2 else f'note format {lead}, newer than the reference code, so its commitment re-check does not apply'
            print(f'{txid[:12]}... ours: {v / 1e8:.8f} ZEC to address index {ours.get(d, "?")} (authenticated decryption with our key; {check})')
    print(f'{txid[:12]}... {len(actions)} Orchard actions, {len(found)} ours')
print(f'total {total / 1e8:.8f} ZEC')
