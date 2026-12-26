"""Shows what a Zcash transaction pays our test wallet (pools Orchard and Ironwood): opens its shielded outputs with the wallet's
incoming viewing key, on Zcash's reference code. Prints value, pool and address index per output that is ours.
SEED_PHRASE="..." uv run --no-project --python 3.11 --with-requirements zcash/requirements.txt \
    python zcash/received.py ZTV_DIR TX.hex [TX.hex ...]       (add --print-uivk to print the wallet's incoming viewing key)
Anybody, with the published key instead of the phrase: UIVK=uivk1... uv run ... python zcash/received.py ZTV_DIR TX.hex ...
ZTV_DIR is a clone of github.com/zcash/zcash-test-vectors, December 2026 or later. TX.hex is a raw transaction in hex, the file
is named after its ID: https://api.blockchair.com/zcash/raw/transaction/HASH (field raw_transaction).
An output counts only if all of this holds:
 1. the ID computed from the bytes (ZIP 244, for version 6 ZIP 229) is the name of the file, so nothing the ID covers was changed,
 2. the ChaCha20-Poly1305 tag verifies with a key from our viewing key,
 3. the note format belongs to the pool: lead byte 2 in Orchard, 3 in Ironwood (ZIP 2005),
 4. the ephemeral key and the note commitment, both computed again from the opened note, are the ones in the transaction,
 5. the address inside is one of the wallet's first 16.
Not checked here: the proofs and signatures, and that the transaction is in a block. An explorer shows that."""
import hashlib, os, struct, sys
from types import SimpleNamespace as Fields
sys.path.insert(0, sys.argv[1])
from zcash_test_vectors.orchard import key_components as orchard
from zcash_test_vectors.orchard.commitments import note_commit
from zcash_test_vectors.orchard.note_encryption import OrchardKeyAgreement, OrchardSym, kdf_orchard
from zcash_test_vectors.orchard.pallas import Fp, Point, Scalar
from zcash_test_vectors.orchard.utils import to_base, to_scalar
from zcash_test_vectors.hd_common import ZCASH_MAIN_COINTYPE, hardened
from zcash_test_vectors.transaction_hash import txid_digest, txid_digest_v6
from zcash_test_vectors.unified_encoding import decode_unified, encode_unified, ORCHARD_ITEM
from zcash_test_vectors.ff1 import ff1_aes256_encrypt
from zcash_test_vectors.utils import i2lebsp, lebs2osp, leos2bsp
from chacha20poly1305 import TagInvalidException


class Reader:
    def __init__(self, b): self.b, self.i = b, 0
    def take(self, n): v = self.b[self.i:self.i + n]; assert len(v) == n, 'short transaction'; self.i += n; return v
    def number(self, kind): return struct.unpack('<' + kind, self.take(struct.calcsize(kind)))[0]
    def size(self):
        n = self.take(1)[0]
        return n if n < 253 else self.number({253: 'H', 254: 'I', 255: 'Q'}[n])
    def text(self):  # a script, with its length in front
        at = self.i; self.take(self.size()); return self.b[at:self.i]


def bundle(r):
    """The actions of one pool, in the encoding that Orchard and Ironwood share, and what of the rest the transaction ID needs."""
    names = 'cv', 'nullifier', 'rk', 'cmx', 'ephemeralKey', 'encCiphertext', 'outCiphertext'
    actions = [Fields(**{name: r.take(k) for name, k in zip(names, (32, 32, 32, 32, 32, 580, 80))}) for _ in range(r.size())]
    if not actions: return actions, 0, 0, b''
    flags, balance, anchor = r.take(1)[0], r.number('q'), r.take(32)
    r.take(r.size()); r.take(64 * len(actions) + 64)  # proof, signatures
    return actions, flags, balance, anchor


def transaction(raw):
    """A transaction of version 5 or 6, as the reference code names its fields, and its ID."""
    r, tx = Reader(raw), Fields()
    header, tx.nVersionGroupId, tx.nConsensusBranchId, tx.nLockTime, tx.nExpiryHeight = (r.number('I') for _ in range(5))
    version = header & 0x7fffffff
    assert header >> 31 and version in (5, 6), f'transaction version {version} not handled'
    tx.version_field = lambda: header
    tx.vin = [Fields(prevout=r.take(36), scriptSig=r.text(), nSequence=r.number('I')) for _ in range(r.size())]
    tx.vout = [r.take(8) + r.text() for _ in range(r.size())]
    tx.vSpendsSapling = [Fields(cv=r.take(32), nullifier=r.take(32), rk=r.take(32)) for _ in range(r.size())]
    tx.vOutputsSapling = [Fields(cv=r.take(32), cmu=r.take(32), ephemeralKey=r.take(32), encCiphertext=r.take(580), outCipherText=r.take(80)) for _ in range(r.size())]
    spends, outputs = len(tx.vSpendsSapling), len(tx.vOutputsSapling)
    tx.valueBalanceSapling = r.number('q') if spends + outputs else 0
    if spends:
        anchor = r.take(32)
        for spend in tx.vSpendsSapling: spend.anchor = anchor
    r.take(192 * spends + 64 * spends + 192 * outputs + (64 if spends + outputs else 0))  # proofs, signatures
    tx.vActionsOrchard, tx.flagsOrchard, tx.valueBalanceOrchard, tx.anchorOrchard = bundle(r)
    tx.vActionsIronwood = []
    if version == 6: tx.vActionsIronwood, tx.flagsIronwood, tx.valueBalanceIronwood, tx.anchorIronwood = bundle(r)
    assert r.i == len(raw), 'bytes left over after the transaction'
    return tx, (txid_digest_v6 if version == 6 else txid_digest)(tx)[::-1].hex()


def opened(ivk, action, lead):
    """The note in this action, if our key opens it: (diversifier, value, what is wrong with it or None)."""
    epk = Point.from_bytes(action.ephemeralKey)
    try: p = OrchardSym.decrypt(kdf_orchard(OrchardKeyAgreement.agree(ivk, epk), bytes(epk)), action.encCiphertext)
    except TagInvalidException: return None  # not ours
    d, v, rseed, rho = p[1:12], struct.unpack('<Q', p[12:20])[0], p[20:52], Fp.from_bytes(action.nullifier)
    if p[0] != lead: return d, v, f'note format {p[0]} does not belong to this pool'
    g_d = orchard.diversify_hash(d); pk_d = OrchardKeyAgreement.derive_public(ivk, g_d)
    psi = to_base(orchard.prf_expand(rseed, b'\x09' + bytes(rho)))
    # ZIP 2005: in format 3 the randomness of the commitment depends on the whole note, not on rho alone
    rcm = to_scalar(orchard.prf_expand(rseed, b'\x05' + bytes(rho) if lead == 2 else
                                       b'\x0b' + bytes(g_d) + bytes(pk_d) + struct.pack('<Q', v) + bytes(rho) + bytes(psi)))
    if OrchardKeyAgreement.derive_public(OrchardKeyAgreement.esk(rseed, rho), g_d) != epk: return d, v, 'the ephemeral key does not fit the note'
    cm = note_commit(rcm, leos2bsp(bytes(g_d)), leos2bsp(bytes(pk_d)), v, rho, psi)
    return d, v, None if cm is not None and bytes(cm.extract()) == action.cmx else 'the note commitment is another one'


def our_keys():
    """(dk, ivk): from the published incoming viewing key of our demo wallet, or for us from the wallet's phrase."""
    if os.environ.get('UIVK'):
        item = decode_unified(os.environ['UIVK'].strip(), 'uivk', {ORCHARD_ITEM: 64})['orchard']
        return item[:32], Scalar.from_bytes(item[32:])
    seed = hashlib.pbkdf2_hmac('sha512', ' '.join(os.environ['SEED_PHRASE'].split()).encode(), b'mnemonic', 2048)
    key = orchard.ExtendedSpendingKey.master(seed)
    for i in (32, ZCASH_MAIN_COINTYPE, 0): key = key.child(hardened(i))
    fvk = orchard.FullViewingKey.from_spending_key(key)
    return fvk.dk, Scalar(fvk.ivk().s)


if __name__ == '__main__':
    dk, ivk = our_keys()
    if '--print-uivk' in sys.argv:
        print(encode_unified([(ORCHARD_ITEM, dk + bytes(ivk))], 'uivk')); sys.exit()
    ours = {lebs2osp(ff1_aes256_encrypt(dk, b'', i2lebsp(88, j))): j for j in range(0, 16)}
    total = 0
    for path in [a for a in sys.argv[2:] if not a.startswith('--')]:
        tx, txid = transaction(bytes.fromhex(open(path).read().strip()))
        named = os.path.basename(path).split('.')[0]
        if txid != named: sys.exit(f'{path}: these bytes are transaction {txid}, not the one in the name of the file')
        for pool, actions, lead in ('Orchard', tx.vActionsOrchard, 2), ('Ironwood', tx.vActionsIronwood, 3):
            found = 0
            for action in actions:
                if not (note := opened(ivk, action, lead)): continue
                d, v, wrong = note
                if not wrong and d not in ours: wrong = 'opens with our key, but the address is not one of our first 16'
                if wrong: print(f'{txid[:12]}... NOT COUNTED, {v / 1e8:.8f} ZEC: {wrong}'); continue
                found += 1; total += v
                print(f'{txid[:12]}... ours: {v / 1e8:.8f} ZEC to address index {ours[d]}, {pool} pool (opened with our key, note commitment computed again and equal)')
            if actions: print(f'{txid[:12]}... ID fits the bytes. {pool} pool: {len(actions)} action{"s" * (len(actions) != 1)}, {found} ours')
    print(f'total {total / 1e8:.8f} ZEC')
