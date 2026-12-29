/* Unit tests for public/settle.js — no network, no signing, no private keys.
   Builds the exact settlement transaction the browser builds (fake sequence),
   parses the XDR back with the SDK, and asserts every field. Freighter and
   Horizon are stubbed at the function boundary to test result-shape and
   error handling.
   Run: node scripts/test-settle.mjs */
import assert from 'node:assert/strict';
import * as StellarSdk from '@stellar/stellar-sdk';

await import('../public/settle.js'); // attaches to globalThis
const S = globalThis.StellarSettle;

let passed = 0;
function check(name, fn) { fn(); passed++; console.log('ok -', name); }
async function checkAsync(name, fn) { await fn(); passed++; console.log('ok -', name); }

// Checksum-valid public address derived from fixed bytes — no keypair is
// generated and no secret exists for it; it only stands in as tx source.
const PLAYER = StellarSdk.StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 7));

check('scoreMemo formats and floors', () => {
  assert.equal(S.scoreMemo(1240, 9), 'SC1:1240:9');
  assert.equal(S.scoreMemo(1240.9, 9.2), 'SC1:1240:9');
  assert.throws(() => S.scoreMemo(-1, 0));
});

check('buildSettlementXdr: fields survive XDR round-trip', () => {
  const xdr = S.buildSettlementXdr(StellarSdk,
    { source: PLAYER, sequence: '12345', score: 1240, parcels: 9 });
  assert.equal(typeof xdr, 'string');
  const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, S.TESTNET_PASSPHRASE);
  assert.equal(tx.source, PLAYER);
  assert.equal(tx.sequence, '12346'); // builder increments account sequence
  assert.equal(tx.fee, S.SETTLE_FEE);
  assert.equal(tx.memo.type, 'text');
  assert.equal(tx.memo.value.toString(), 'SC1:1240:9');
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.equal(op.type, 'payment');
  assert.equal(op.destination, S.DEMO_TREASURY);
  assert.equal(op.destination, 'GDPF5WDTKN3I5PFPW667ZO6CE7ZKJBAEOL4I6G3DOJLFNVMUUNEV6ZBE');
  assert.equal(op.amount, '0.0000001');
  assert.equal(op.asset.code, 'XLM');
  const now = Math.floor(Date.now() / 1000);
  assert.ok(Number(tx.timeBounds.maxTime) > now, 'timeout in the future');
  assert.ok(Number(tx.timeBounds.maxTime) <= now + S.SETTLE_TIMEOUT_SEC + 5);
  // Unsigned: no signatures attached (Freighter adds the only one).
  assert.equal(tx.signatures.length, 0);
});

check('buildSettlementXdr rejects missing inputs', () => {
  assert.throws(() => S.buildSettlementXdr(null, { source: PLAYER, sequence: '1', score: 1, parcels: 1 }));
  assert.throws(() => S.buildSettlementXdr(StellarSdk, { sequence: '1', score: 1, parcels: 1 }));
  assert.throws(() => S.buildSettlementXdr(StellarSdk, { source: PLAYER, score: 1, parcels: 1 }));
});

check('normalizeSignedResult handles new + old Freighter shapes', () => {
  assert.deepEqual(
    S.normalizeSignedResult({ signedTxXdr: 'AAA', signerAddress: PLAYER }),
    { signedTxXdr: 'AAA', signerAddress: PLAYER });
  assert.deepEqual(S.normalizeSignedResult('AAA'),
    { signedTxXdr: 'AAA', signerAddress: '' });
  assert.throws(
    () => S.normalizeSignedResult({ signedTxXdr: '', signerAddress: '', error: { code: -4, message: 'User declined access' } }),
    /User declined access/);
  assert.throws(() => S.normalizeSignedResult(null), /no signed transaction/);
  assert.throws(() => S.normalizeSignedResult({}), /no signed transaction/);
});

check('assertTestnet only passes on testnet', () => {
  assert.equal(S.assertTestnet({ network: 'TESTNET', networkPassphrase: S.TESTNET_PASSPHRASE }), true);
  assert.equal(S.assertTestnet(null), true); // old API: passphrase arg still pins testnet
  assert.throws(
    () => S.assertTestnet({ network: 'PUBLIC', networkPassphrase: 'Public Global Stellar Network ; September 2015' }),
    /not TESTNET/);
  assert.throws(() => S.assertTestnet({ error: { message: 'boom' } }), /boom/);
});

await checkAsync('fetchAccountSequence reads sequence, 404 -> Friendbot hint', async () => {
  const ok = async () => ({ ok: true, status: 200, json: async () => ({ sequence: '98765' }) });
  assert.equal(await S.fetchAccountSequence(ok, S.HORIZON, PLAYER), '98765');
  const missing = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await assert.rejects(() => S.fetchAccountSequence(missing, S.HORIZON, PLAYER), /Friendbot/);
});

await checkAsync('submitToHorizon posts tx= form body, returns hash', async () => {
  let seen = null;
  const fake = async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, json: async () => ({ hash: 'abc123', ledger: 42 }) };
  };
  const out = await S.submitToHorizon(fake, S.HORIZON, 'AAAA+BBB/CC=');
  assert.deepEqual(out, { hash: 'abc123', ledger: 42 });
  assert.equal(seen.url, S.HORIZON + '/transactions');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.body, 'tx=' + encodeURIComponent('AAAA+BBB/CC='));
});

await checkAsync('submitToHorizon surfaces Horizon result_codes, invents nothing', async () => {
  const fake = async () => ({
    ok: false, status: 400,
    json: async () => ({ title: 'Transaction Failed', extras: { result_codes: { transaction: 'tx_bad_seq' } } }),
  });
  await assert.rejects(() => S.submitToHorizon(fake, S.HORIZON, 'AAA'), /tx_bad_seq/);
});

console.log(`\n${passed} settle tests passed`);
