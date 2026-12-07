// Builds ui-review/index.html: the review notes from review.mjs with each ticket's side-by-side
// image embedded as JPEG, so the page is one self-contained file.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const sharp = createRequire('/home/user/meals/package.json')('sharp');
const { intro, crossCutting, tickets: unsorted } = await import(`/tmp/uitools/review.mjs?${Date.now()}`);
const tickets = [...unsorted].sort((a, b) => a.key.localeCompare(b.key));
const OUT = '/home/user/meals/ui-review';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const sections = [];
for (const t of tickets) {
	const png = `${OUT}/${t.key}.png`;
	if (!existsSync(png)) throw new Error(`No image for ${t.key}`);
	const jpeg = await sharp(readFileSync(png)).resize({ width: 1500, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
	sections.push(`<section id="${t.key}">
<h2><a href="https://webpyro.atlassian.net/browse/${t.key}">${t.key}</a> ${esc(t.title)} <span class="verdict ${t.verdictClass}">${esc(t.verdict)}</span></h2>
<p class="summary">${t.summary}</p>
<img loading="lazy" alt="${t.key} before and after" src="data:image/jpeg;base64,${jpeg.toString('base64')}">
<ul>${t.notes.map((n) => `<li>${n}</li>`).join('')}</ul>
</section>`);
}
const toc = tickets.map((t) => `<tr><td><a href="#${t.key}">${t.key}</a></td><td>${esc(t.title.replace(/^UI Review: /, ''))}</td><td><span class="verdict ${t.verdictClass}">${esc(t.verdict)}</span></td></tr>`).join('');
writeFileSync(`${OUT}/index.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Meals UI Review: before and after</title>
<style>
body { font: 16px/1.5 system-ui, sans-serif; color: #222; background: #faf7f2; margin: 0; padding: 24px; max-width: 1500px; }
h1 { margin-top: 0; } h2 { margin-top: 48px; border-top: 2px solid #ddd5c8; padding-top: 24px; font-size: 20px; }
h2 a { color: #8a2c1c; } img { max-width: 100%; height: auto; display: block; margin: 12px 0; border-radius: 8px; }
table { border-collapse: collapse; } td { padding: 4px 12px 4px 0; vertical-align: top; } .summary { font-size: 17px; }
.verdict { font-size: 13px; padding: 2px 8px; border-radius: 10px; white-space: nowrap; font-weight: 600; }
.go { background: #d8efdf; color: #1d5b33; } .change { background: #fdf0cf; color: #6b4d00; } .decide { background: #f9dcd6; color: #8a2c1c; }
.note { background: #fff; border: 1px solid #ddd5c8; border-radius: 8px; padding: 12px 16px; }
li { margin: 4px 0; } code { background: #eee8df; padding: 0 4px; border-radius: 4px; }
</style>
<h1>Meals UI Review (MEA-284 to MEA-308): before and after</h1>
<div class="note">${intro}</div>
<h2 id="cross">Across tickets</h2><ul>${crossCutting.map((c) => `<li>${c}</li>`).join('')}</ul>
<h2 id="list">Tickets</h2><table>${toc}</table>
${sections.join('\n')}
</html>`);
console.log('wrote', `${OUT}/index.html`);
