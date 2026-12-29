'use strict';
/* Stellar Courier — in-browser Freighter settlement of a finished run.
 *
 * Flow (all client-side, keys never leave the player's Freighter wallet):
 *   1. Load the player account's sequence from Horizon testnet.
 *   2. Build a 0.0000001 XLM payment to the demo treasury account with memo
 *      "SC1:<score>:<parcels>" using the vendored @stellar/stellar-sdk
 *      browser bundle (public/vendor/, global `StellarSdk`).
 *   3. Ask Freighter to sign via the official @stellar/freighter-api
 *      browser bundle (public/vendor/freighter-api.min.js, global
 *      `freighterApi`) — testnet passphrase only, and only after checking
 *      Freighter itself is set to TESTNET.
 *   4. POST the signed XDR to Horizon /transactions; on success the caller
 *      shows the stellar.expert link and refreshes the leaderboard, which
 *      scans the demo treasury account, so the new score appears by itself.
 *
 * Honest scope: the destination below is the DEMO treasury — the same
 * account that sourced the known proof transaction (see README). It is a
 * testnet account holding worthless test XLM; a production treasury would
 * replace it at deploy. Pure helpers are exported for Node unit tests
 * (scripts/test-settle.mjs); in the browser they attach to
 * window.StellarSettle. */
(function (root, factory) {
  const api = factory();
  root.StellarSettle = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  const HORIZON = 'https://horizon-testnet.stellar.org';
  const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
  // Demo treasury: receives every settlement payment, and is the account the
  // leaderboard scans, so settled scores are picked up automatically.
  const DEMO_TREASURY = 'GDPF5WDTKN3I5PFPW667ZO6CE7ZKJBAEOL4I6G3DOJLFNVMUUNEV6ZBE';
  const SETTLE_AMOUNT = '0.0000001'; // 1 stroop — the memo is the payload
  const SETTLE_FEE = '1000';         // stroops; 10x base fee, still negligible on testnet
  const SETTLE_TIMEOUT_SEC = 180;    // signing prompt headroom

  function scoreMemo(score, parcels) {
    const s = Math.floor(Number(score)), p = Math.floor(Number(parcels));
    if (!Number.isFinite(s) || s < 0 || !Number.isFinite(p) || p < 0)
      throw new Error('Invalid score/parcels for settlement memo');
    return `SC1:${s}:${p}`;
  }

  /* Build the unsigned settlement transaction XDR.
     `sdk` is the @stellar/stellar-sdk namespace (window.StellarSdk in the
     browser, the npm package in Node tests). `sequence` is the player
     account's current Horizon sequence (string). No signing happens here. */
  function buildSettlementXdr(sdk, opts) {
    const o = opts || {};
    if (!sdk || !sdk.TransactionBuilder || !sdk.Account)
      throw new Error('Stellar SDK bundle not loaded');
    if (!o.source) throw new Error('Missing source account for settlement');
    if (o.sequence === undefined || o.sequence === null || o.sequence === '')
      throw new Error('Missing account sequence for settlement');
    const account = new sdk.Account(o.source, String(o.sequence));
    const tx = new sdk.TransactionBuilder(account, {
      fee: SETTLE_FEE,
      networkPassphrase: TESTNET_PASSPHRASE,
    })
      .addOperation(sdk.Operation.payment({
        destination: o.destination || DEMO_TREASURY,
        asset: sdk.Asset.native(),
        amount: SETTLE_AMOUNT,
      }))
      .addMemo(sdk.Memo.text(scoreMemo(o.score, o.parcels)))
      .setTimeout(SETTLE_TIMEOUT_SEC)
      .build();
    return tx.toXDR();
  }

  /* Freighter signTransaction result shapes across versions:
       current @stellar/freighter-api: { signedTxXdr, signerAddress, error? }
       older injected API:             the signed XDR string itself
     Returns { signedTxXdr, signerAddress } or throws with Freighter's own
     error message (e.g. user rejection) — never invents a signature. */
  function normalizeSignedResult(res) {
    if (typeof res === 'string' && res) return { signedTxXdr: res, signerAddress: '' };
    if (res && typeof res === 'object') {
      if (res.error) throw new Error(freighterErrorMessage(res.error));
      const xdr = res.signedTxXdr || res.signedTransaction || '';
      if (xdr) return { signedTxXdr: xdr, signerAddress: res.signerAddress || '' };
    }
    throw new Error('Freighter returned no signed transaction (request may have been rejected).');
  }

  function freighterErrorMessage(err) {
    if (!err) return 'Unknown Freighter error';
    if (typeof err === 'string') return err;
    return err.message || err.error || JSON.stringify(err);
  }

  /* Refuse to sign unless Freighter is on testnet. `details` is the
     getNetworkDetails() result ({ network, networkPassphrase, error? }).
     Returns true when testnet is confirmed; throws otherwise. If the API
     is too old to report details, the caller passes null and we rely on
     the explicit testnet passphrase handed to signTransaction. */
  function assertTestnet(details) {
    if (!details) return true;
    if (details.error) throw new Error('Could not read Freighter network: ' + freighterErrorMessage(details.error));
    const ok = details.networkPassphrase === TESTNET_PASSPHRASE ||
               String(details.network || '').toUpperCase() === 'TESTNET';
    if (!ok)
      throw new Error(`Freighter is set to ${details.network || 'an unknown network'}, not TESTNET. ` +
        'Switch Freighter to Testnet and try again — this game never asks for mainnet signatures.');
    return true;
  }

  async function fetchAccountSequence(fetchImpl, horizon, address) {
    const res = await fetchImpl(`${horizon}/accounts/${encodeURIComponent(address)}`);
    if (res.status === 404)
      throw new Error('Account not funded on testnet yet — fund it free via Friendbot ' +
        `(https://friendbot.stellar.org/?addr=${address}), then settle again.`);
    if (!res.ok) throw new Error(`Horizon account lookup failed: HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.sequence === undefined)
      throw new Error('Horizon account response had no sequence number.');
    return String(data.sequence);
  }

  /* POST the signed XDR to Horizon. Resolves { hash, ledger } on success;
     throws with Horizon's own error detail (extras.result_codes when
     present) on failure. */
  async function submitToHorizon(fetchImpl, horizon, signedTxXdr) {
    const res = await fetchImpl(`${horizon}/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'tx=' + encodeURIComponent(signedTxXdr),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON error body */ }
    if (!res.ok || !data || !data.hash) {
      const codes = data && data.extras && data.extras.result_codes;
      const detail = codes
        ? `result_codes: ${JSON.stringify(codes)}`
        : (data && (data.detail || data.title)) || `HTTP ${res.status}`;
      throw new Error('Horizon rejected the settlement transaction — ' + detail);
    }
    return { hash: data.hash, ledger: data.ledger };
  }

  return {
    HORIZON, TESTNET_PASSPHRASE, DEMO_TREASURY,
    SETTLE_AMOUNT, SETTLE_FEE, SETTLE_TIMEOUT_SEC,
    scoreMemo, buildSettlementXdr, normalizeSignedResult,
    freighterErrorMessage, assertTestnet,
    fetchAccountSequence, submitToHorizon,
  };
});
