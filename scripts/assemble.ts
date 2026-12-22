// Folds the Vite build into one self-contained HTML fragment (styles + script inline),
// which is the shape a published page needs. Run with: npm run single
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const css = readFileSync('dist-single/app.css', 'utf8');
let js = readFileSync('dist-single/app.js', 'utf8');

// Keep the HTML parser from ending the inline script early.
js = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

const fonts =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap';

const html = `<title>Warehouse Jobz Ops</title>
<link rel="stylesheet" href="${fonts}">
<style>${css}</style>
<div id="root"></div>
<script type="module">${js}</script>
`;

const out = process.argv[2] ?? 'dist-single/waretrack.html';
mkdirSync(out.replace(/[^/]*$/, '') || '.', { recursive: true });
writeFileSync(out, html);
console.log(`${out}  ${(html.length / 1024).toFixed(0)} KB`);
