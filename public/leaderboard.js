'use strict';
/* Stellar Courier — on-chain leaderboard rebuilt from public Horizon data.
 *
 * Horizon has no global "search by memo" endpoint, so the leaderboard is
 * rebuilt by scanning the transaction history of known settlement accounts
 * and parsing score memos of the form "SC1:<score>:<parcels>".
 *
 * Scope, honestly: only settlements that touch a scanned account appear.
 * Today that is the demo treasury below: it sourced the known testnet
 * score transaction and now also receives every in-browser Freighter
 * settlement payment, so its history covers all settled scores. At deploy
 * the production treasury joins SETTLEMENT_ACCOUNTS the same way. No
 * server, no trusted database — anyone can re-derive the same table
 * from Horizon.
 *
 * Pure helpers are exported for Node unit tests (scripts/test-leaderboard.mjs);
 * in the browser they attach to window.StellarLeaderboard. */
(function (root, factory) {
  const api = factory();
  root.StellarLeaderboard = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  const HORIZON = 'https://horizon-testnet.stellar.org';
  // Accounts whose Horizon transaction history is scanned for SC1 memos.
  const SETTLEMENT_ACCOUNTS = [
    // Demo treasury: source of tx 5b409ffe…bcf (memo SC1:1240:9) and the
    // destination of every Freighter settlement payment (see settle.js).
    'GDPF5WDTKN3I5PFPW667ZO6CE7ZKJBAEOL4I6G3DOJLFNVMUUNEV6ZBE',
    // TODO(deploy): add the production treasury account here; player
    // settlements will pay it instead of the demo treasury.
  ];
  const MEMO_RE = /^SC1:(\d{1,9}):(\d{1,6})$/;

  function parseScoreMemo(memo) {
    if (typeof memo !== 'string') return null;
    const m = MEMO_RE.exec(memo.trim());
    if (!m) return null;
    return { score: Number(m[1]), parcels: Number(m[2]) };
  }

  /* Horizon transaction records -> score entries (successful SC1 txs only). */
  function entriesFromTransactions(records) {
    const out = [];
    for (const tx of records || []) {
      if (!tx || tx.successful === false) continue;
      const parsed = parseScoreMemo(tx.memo);
      if (!parsed) continue;
      out.push({
        score: parsed.score,
        parcels: parsed.parcels,
        account: tx.source_account || '',
        hash: tx.hash || tx.id || '',
        createdAt: tx.created_at || '',
      });
    }
    return out;
  }

  /* Dedupe by tx hash, best score first (ties: more parcels, then earlier). */
  function rankEntries(entries, limit) {
    const seen = new Set();
    const unique = [];
    for (const e of entries || []) {
      const key = e.hash || `${e.account}:${e.score}:${e.parcels}:${e.createdAt}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(e);
    }
    unique.sort((a, b) =>
      b.score - a.score ||
      b.parcels - a.parcels ||
      String(a.createdAt).localeCompare(String(b.createdAt)));
    return unique.slice(0, limit || 10);
  }

  function shortAccount(account) {
    if (!account || account.length <= 12) return account || '—';
    return account.slice(0, 6) + '…' + account.slice(-4);
  }

  function explorerTxUrl(hash) {
    return 'https://stellar.expert/explorer/testnet/tx/' + hash;
  }

  /* Fetch + merge entries from every scanned account.
     Per-account failures are reported, not hidden: if at least one account
     loads, its real entries are returned alongside the errors; if every
     account fails, entries is empty and errors explains why. */
  async function fetchLeaderboard(opts) {
    const o = opts || {};
    const horizon = o.horizon || HORIZON;
    const accounts = o.accounts || SETTLEMENT_ACCOUNTS;
    const doFetch = o.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    if (!doFetch) throw new Error('fetch is not available');
    const perAccount = await Promise.all(accounts.map(async (account) => {
      try {
        const url = `${horizon}/accounts/${encodeURIComponent(account)}/transactions?limit=100&order=desc`;
        const res = await doFetch(url);
        if (!res.ok) return { account, entries: [], error: `Horizon HTTP ${res.status}` };
        const data = await res.json();
        const records = (data && data._embedded && data._embedded.records) || [];
        return { account, entries: entriesFromTransactions(records), error: null };
      } catch (e) {
        return { account, entries: [], error: e && e.message ? e.message : String(e) };
      }
    }));
    const errors = perAccount.filter(r => r.error)
      .map(r => ({ account: r.account, error: r.error }));
    const entries = rankEntries(perAccount.flatMap(r => r.entries), o.limit || 10);
    return { entries, errors, scannedAccounts: accounts.slice() };
  }

  return {
    HORIZON, SETTLEMENT_ACCOUNTS,
    parseScoreMemo, entriesFromTransactions, rankEntries,
    shortAccount, explorerTxUrl, fetchLeaderboard,
  };
});
