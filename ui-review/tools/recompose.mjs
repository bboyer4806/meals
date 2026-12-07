// Rebuilds tickets' side-by-side images from their saved frames, without shooting again.
import { readFileSync } from 'node:fs';
import { compose, done, OUT } from './harness.mjs';
for (const ticket of process.argv.slice(2)) {
	const { title, before, after } = JSON.parse(readFileSync(`${OUT}/${ticket}/frames.json`, 'utf8'));
	await compose(ticket, title, before, after);
	console.log('recomposed', ticket);
}
await done();
