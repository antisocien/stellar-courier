/* Unit tests for public/leaderboard.js — pure logic, no network.
   Run: node scripts/test-leaderboard.mjs */
import assert from 'node:assert/strict';

await import('../public/leaderboard.js'); // attaches to globalThis
const LB = globalThis.StellarLeaderboard;

let passed = 0;
function check(name, fn) { fn(); passed++; console.log('ok -', name); }

check('parses a real SC1 memo', () => {
  assert.deepEqual(LB.parseScoreMemo('SC1:1240:9'), { score: 1240, parcels: 9 });
});
check('rejects non-score / malformed memos', () => {
  for (const bad of [undefined, null, '', 'hello', 'SC1:12', 'SC2:1:2',
                     'SC1:-5:2', 'SC1:1.5:2', 'SC1:9999999999:1', 'xSC1:1:2'])
    assert.equal(LB.parseScoreMemo(bad), null, JSON.stringify(bad));
});
check('entriesFromTransactions keeps only successful SC1 txs', () => {
  const entries = LB.entriesFromTransactions([
    { hash: 'aaa', memo: 'SC1:1240:9', source_account: 'GDPF', created_at: '2026-12-19T17:06:35Z', successful: true },
    { hash: 'bbb', memo: null, source_account: 'GBWY', successful: true },
    { hash: 'ccc', memo: 'SC1:5000:20', source_account: 'GXXX', successful: false },
  ]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].score, 1240);
  assert.equal(entries[0].hash, 'aaa');
});
check('rankEntries sorts, dedupes by hash, limits', () => {
  const ranked = LB.rankEntries([
    { score: 100, parcels: 1, account: 'GA', hash: 'h1', createdAt: '2026-01-01' },
    { score: 300, parcels: 2, account: 'GB', hash: 'h2', createdAt: '2026-01-02' },
    { score: 300, parcels: 5, account: 'GC', hash: 'h3', createdAt: '2026-01-03' },
    { score: 300, parcels: 5, account: 'GC', hash: 'h3', createdAt: '2026-01-03' },
  ], 2);
  assert.deepEqual(ranked.map(e => e.hash), ['h3', 'h2']);
});
check('shortAccount + explorer url', () => {
  assert.equal(
    LB.shortAccount('GDPF5WDTKN3I5PFPW667ZO6CE7ZKJBAEOL4I6G3DOJLFNVMUUNEV6ZBE'),
    'GDPF5W…6ZBE');
  assert.equal(LB.explorerTxUrl('abc'),
    'https://stellar.expert/explorer/testnet/tx/abc');
});

const fakeOk = async () => ({
  ok: true,
  json: async () => ({ _embedded: { records: [
    { hash: '5b409ffe', memo: 'SC1:1240:9', source_account: 'GDPF', successful: true },
  ] } }),
});
const fetched = await LB.fetchLeaderboard({ accounts: ['GDPF'], fetchImpl: fakeOk });
assert.equal(fetched.entries.length, 1);
assert.equal(fetched.errors.length, 0);
passed++; console.log('ok - fetchLeaderboard merges Horizon records');

const fetchedBad = await LB.fetchLeaderboard({
  accounts: ['GDPF'],
  fetchImpl: async () => { throw new Error('network down'); },
});
assert.equal(fetchedBad.entries.length, 0);
assert.equal(fetchedBad.errors[0].error, 'network down');
passed++; console.log('ok - fetchLeaderboard degrades honestly on failure');

console.log(`\n${passed} leaderboard tests passed`);
