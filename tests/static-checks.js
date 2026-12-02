const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'assets/css/negar.css'), 'utf8');
const checks = [
  ['HTML references extracted stylesheet', /assets\/css\/negar\.css/.test(html)],
  ['HTML references extracted application script', /assets\/js\/app\.js/.test(html)],
  ['HTML references local SVG app icon', /assets\/negar-logo\.svg/.test(html) && fs.existsSync(path.join(root, 'assets/negar-logo.svg'))],
  ['No primary inline stylesheet remains', !/<style>/.test(html)],
  ['No primary inline application script remains', !/<script>\s*[\s\S]*?<\/script>/.test(html)],
  ['Offline member removal captures client ID', /\}\)\(m\.clientId\)\);/.test(js)],
  ['Import path de-duplicates element IDs', /var usedIds = Object\.create\(null\)/.test(js)],
  ['Main stylesheet is non-empty', css.length > 10000],
  ['Application script is non-empty', js.length > 100000],
];
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
if (failed) process.exit(1);
console.log(`\n${checks.length} static checks passed.`);
