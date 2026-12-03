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
  ['CSP no longer permits unsafe-inline or unsafe-eval scripts', !/script-src[^;]*unsafe-(?:inline|eval)/.test(html)],
  ['Inline event-handler attributes are absent', !/\son[a-z]+\s*=/i.test(html)],
  ['Context-menu labels are inserted as text', /label\.textContent = String\(item\.label/.test(js)],
  ['Raster image upload has a file-size ceiling', /MAX_IMAGE_FILE_BYTES = 8 \* 1024 \* 1024/.test(js)],
  ['PDF upload has a file-size ceiling', /MAX_PDF_FILE_BYTES = 25 \* 1024 \* 1024/.test(js)],
  ['PDF page rendering has a pixel-memory ceiling', /maxPixels = 16000000/.test(js)],
  ['Theme preference reads are guarded', /try \{\s*if \(localStorage\.getItem\('theme'\)/.test(js)],
  ['Canvas has an accessible label', /<canvas[^>]*aria-label="بوم ترسیم نگار"/.test(html)],
  ['Reduced-motion preference is respected', /prefers-reduced-motion: reduce/.test(css)],
];
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}
if (failed) process.exit(1);
console.log(`\n${checks.length} static checks passed.`);
