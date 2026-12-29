/* Refresh public/vendor/ browser bundles from node_modules.
   Vendored (instead of a CDN) so the game deploys as plain static files:
   - @stellar/stellar-sdk minimal min -> window.StellarSdk (~769 KB, ~183 KB gzip)
   - @stellar/freighter-api UMD min   -> window.freighterApi (~11 KB)
   Run after `npm install` / dependency bumps: npm run vendor */
import { copyFile, mkdir, stat } from 'node:fs/promises';

const files = [
  ['node_modules/@stellar/stellar-sdk/dist/stellar-sdk-minimal.min.js',
   'public/vendor/stellar-sdk-minimal.min.js'],
  ['node_modules/@stellar/stellar-sdk/dist/stellar-sdk-minimal.min.js.LICENSE.txt',
   'public/vendor/stellar-sdk-minimal.min.js.LICENSE.txt'],
  ['node_modules/@stellar/freighter-api/build/index.min.js',
   'public/vendor/freighter-api.min.js'],
];
await mkdir('public/vendor', { recursive: true });
for (const [src, dst] of files) {
  await copyFile(src, dst);
  console.log(dst, (await stat(dst)).size, 'bytes');
}
