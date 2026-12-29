/* Demo settlement on Stellar TESTNET with ephemeral, worthless test accounts.
   Generates two throwaway keypairs in memory (secrets are never saved),
   funds them via Friendbot (free testnet XLM), then sends a score-settlement
   payment whose memo encodes the game score: SC1:<score>:<parcels>.
   In production the player signs with their own Freighter wallet instead. */
import { Keypair, Horizon, TransactionBuilder, Networks, Operation, Asset, Memo } from '@stellar/stellar-sdk';

const server = new Horizon.Server('https://horizon-testnet.stellar.org');
const player = Keypair.random();
const treasury = Keypair.random();
console.log('player  ', player.publicKey());
console.log('treasury', treasury.publicKey());

for (const kp of [player, treasury]) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error('Friendbot failed: ' + r.status);
  console.log('funded  ', kp.publicKey());
}

const account = await server.loadAccount(player.publicKey());
const tx = new TransactionBuilder(account, { fee: '100', networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: treasury.publicKey(), asset: Asset.native(), amount: '0.0000001' }))
  .addMemo(Memo.text('SC1:1240:9'))
  .setTimeout(120)
  .build();
tx.sign(player);
const res = await server.submitTransaction(tx);
console.log('TX_HASH', res.hash);
console.log('EXPLORER https://stellar.expert/explorer/testnet/tx/' + res.hash);
