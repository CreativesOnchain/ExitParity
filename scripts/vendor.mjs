// Refresh distributable assets after updating a pinned dependency.
import { copyFile, mkdir } from 'node:fs/promises';
const dir = new URL('../public/vendor/', import.meta.url);
const src = new URL('../node_modules/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const [from, to] of [
  ['@stellar/stellar-sdk/dist/stellar-sdk.min.js', 'stellar-sdk.min.js'],
  ['@stellar/stellar-sdk/LICENSE', 'stellar-sdk.LICENSE.txt'],
  ...['inter', 'manrope'].flatMap((name) => [
    [`@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`, name + '.woff2'],
    [`@fontsource-variable/${name}/LICENSE`, name + '.LICENSE.txt'],
  ]),
])
  await copyFile(new URL(from, src), new URL(to, dir));
