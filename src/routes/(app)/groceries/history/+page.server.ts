import { z } from 'zod';
import { requireHousehold } from '#lib/server/auth/guards.ts';
import { dateIn } from '#lib/dates.ts';
import { getHousehold } from '#lib/server/data/households.ts';
import { addAgain, listHistory, type GroceryLine } from '#lib/server/data/needs.ts';
import { attempt, id, optionalText, parseForm, quantity } from '#lib/server/forms.ts';

const PAGE = 100;

export function load({ locals, url }) {
	const user = requireHousehold(locals);
	const { timeZone } = getHousehold(user.householdId);
	const search = (url.searchParams.get('q') ?? '').trim();
	const requested = Number(url.searchParams.get('show'));
	const shown = Number.isSafeInteger(requested) && requested > PAGE ? requested : PAGE;

	// One more than shown tells us whether there are older lines.
	const lines = listHistory(user.householdId, search, shown + 1);
	const days: { date: string; lines: GroceryLine[] }[] = [];
	for (const line of lines.slice(0, shown)) {
		if (line.receivedAt === null) continue;
		const date = dateIn(line.receivedAt, timeZone);
		const day = days.at(-1);
		if (day?.date === date) day.lines.push(line);
		else days.push({ date, lines: [line] });
	}
	// Today in the household's time zone (design 11), so dates from other years show their year.
	const today = dateIn(Date.now(), timeZone);
	return { search, days, more: lines.length > shown ? shown + PAGE : null, today };
}

// Add again sends only the received line's id, and the server works out the rest from the line.
// An answer to the question it asked also sends the amount the question was about, or for
// Update, what it's changed to (design 6.4, MEA-295).
const againSchema = z.discriminatedUnion('resolution', [
	z.object({ id, resolution: z.literal('none') }),
	z.object({
		id,
		resolution: z.enum(['restore', 'update', 'add']),
		quantity,
		unit: optionalText(20)
	})
]);

export const actions = {
	addAgain: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(againSchema, await request.formData(), 'again');
		if ('failure' in parsed) return parsed.failure;
		const input = parsed.data;
		return attempt('again', () => {
			const { result, asked } = addAgain(user.householdId, input, Date.now());
			return result.kind === 'added' || result.kind === 'updated'
				? { action: 'again', done: true }
				: { action: 'again', prompt: { ...result, asked } };
		});
	}
};
