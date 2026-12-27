// Produce an offline-readable copy. Live verification still requires network access.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const site = new URL('../public/', import.meta.url);
const source = (name) => readFileSync(new URL(name, site), 'utf8');
const data = (name, mime) =>
  'data:' + mime + ';base64,' + readFileSync(new URL(name, site)).toString('base64');
const mark = data('mark.svg', 'image/svg+xml');
const css = source('style.css')
  .replaceAll('./vendor/inter.woff2', data('vendor/inter.woff2', 'font/woff2'))
  .replaceAll('./vendor/manrope.woff2', data('vendor/manrope.woff2', 'font/woff2'));
const sdk = source('vendor/stellar-sdk.min.js').replace(/\/\/# sourceMappingURL=.*$/gm, '');
const mod = (name, names) =>
  'const {' +
  names +
  '}=(()=>{\n' +
  source(name).replace(/^import .*;$/gm, '').replace(/^export /gm, '') +
  '\nreturn {' +
  names +
  '}})();\n';
const app =
  mod('icons.js', 'icon,strands') +
  'const I=icon;\n' +
  mod('challenge.js', 'challenge,alter,challenges') +
  mod('live.js', 'verifyLedger') +
  mod('reconcile.js', 'reviewCorrection,reconciliationSamples') +
  mod('check-signed.js', 'stellarFiles,swappedFiles,checkSigned,stellarReview') +
  source('app.js').replace(/^import .*;$/gm, '');
const licenses = ['stellar-sdk', 'inter', 'manrope']
  .map((n) => source('vendor/' + n + '.LICENSE.txt'))
  .join('\n\n');
const evidence = JSON.stringify(JSON.parse(source('evidence.json'))).replaceAll('<', '\\u003c');
const script = (code) => '<script>' + code.replace(/<\/script/gi, '<\\/script') + '\n</script>';
const page = source('index.html')
  .replaceAll('./mark.svg', mark)
  .replace(/<link rel="preload".*?>\s*<link rel="stylesheet".*?>/, () => '<style>' + css + '</style>')
  .replace(/<script.*?<\/script>/g, '')
  .replace(
    '</body>',
    () =>
      '<script type="text/plain" id="licenses">' +
      licenses.replace(/<\/script/gi, '<\\/script') +
      '</script>' +
      script(sdk) +
      script('globalThis.EXITPARITY_EVIDENCE=' + evidence + ';\n(()=>{\n' + app + '\n})();') +
      '</body>',
  );
const file = resolve(process.argv[2] || 'ExitParity.html');
writeFileSync(file, page);
console.log('Single-file review saved at ' + file);
