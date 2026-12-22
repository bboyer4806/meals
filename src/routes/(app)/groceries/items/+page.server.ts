import { error, fail } from '@sveltejs/kit';
import { z } from 'zod';
import { dateIn } from '#lib/dates.ts';
import { requireHousehold } from '#lib/server/auth/guards.ts';
import { getHousehold } from '#lib/server/data/households.ts';
import { getItem, getOnHand, listCatalog, setItemArchived } from '#lib/server/data/items.ts';
import { addConversion, answerQuestion, removeConversion } from '#lib/server/data/stock.ts';
import { attempt, id, optionalText, parseForm, quantity } from '#lib/server/forms.ts';
import { saveItem } from '#lib/server/item-form.ts';
import { fetchImage, NO_IMAGE } from '#lib/server/photos.ts';
import { showOnHand } from '#lib/stock.ts';

export function load({ locals, url }) {
	const user = requireHousehold(locals);
	const { timeZone } = getHousehold(user.householdId);
	// A link to one item, such as from Reports, opens its sheet in the list it's in now, archived
	// or not (design 7, Items). Another household's item is not found.
	const opened = openedItem(user.householdId, url.searchParams.get('item'));
	const archived = opened ? opened.archivedAt !== null : url.searchParams.get('archived') === '1';
	const search = (url.searchParams.get('q') ?? '').trim();
	// The household's time zone decides the date (design 11), not the server's or the phone's.
	const catalog = listCatalog(user.householdId, archived, search).map(
		({ lastBoughtAt, ...item }) => ({
			...item,
			lastBoughtDate: lastBoughtAt === null ? null : dateIn(lastBoughtAt, timeZone)
		})
	);
	// The standard items the household hasn't used or changed wait under More items. A search
	// lists all it finds together, and so do Archived items (design 7, Items).
	const grouped = !archived && search === '';
	return {
		archived,
		search,
		items: grouped ? catalog.filter((item) => !item.unusedStandard) : catalog,
		moreItems: grouped ? catalog.filter((item) => item.unusedStandard) : [],
		openedId: opened?.id ?? null,
		today: dateIn(Date.now(), timeZone)
	};
}

/** The household's item an `item` link names, if there is one. */
function openedItem(householdId: number, param: string | null) {
	if (param === null) return null;
	const parsed = id.safeParse(param);
	if (!parsed.success) error(404, 'Not found');
	return getItem(householdId, parsed.data);
}

// An image link (design 7, Item images). It isn't kept, so its limit is only there to refuse a long
// paste, and image addresses can be long.
const imageForm = z.object({
	link: z
		.string()
		.trim()
		.max(2000, 'Keep the link under 2000 characters')
		.pipe(
			z.url({ protocol: /^https?$/, error: 'Enter a link that starts with http:// or https://' })
		)
});

// How two of an item's units convert (design 6.20). A unit left out is a count of the item.
const conversionForm = z.object({
	id,
	quantity,
	unit: optionalText(20),
	equalsQuantity: quantity,
	equalsUnit: optionalText(20)
});

export const actions = {
	// The name, notes, what's on hand and image, saved together.
	update: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		return saveItem(user.householdId, await request.formData());
	},

	// Gives the image a link points at, for the page to resize as it does one from the device, and
	// saves nothing.
	image: async ({ locals, request }) => {
		requireHousehold(locals);
		const parsed = parseForm(imageForm, await request.formData(), 'image');
		if ('failure' in parsed) return parsed.failure;
		const { link } = parsed.data;
		try {
			return { action: 'image', image: await fetchImage(new URL(link)) };
		} catch (e) {
			console.error(`Couldn't get an image from ${link}:`, e);
			return fail(400, { action: 'image', error: NO_IMAGE });
		}
	},

	// Answers what the page asks about an item, which makes the change that was waiting.
	answer: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(conversionForm, await request.formData(), 'answer');
		if ('failure' in parsed) return parsed.failure;
		const { id: itemId, ...conversion } = parsed.data;
		return attempt('answer', () => {
			answerQuestion(user.householdId, itemId, conversion);
			const { name } = getItem(user.householdId, itemId);
			const onHand = showOnHand(getOnHand(user.householdId, itemId));
			return { action: 'answer', message: `${name}: ${onHand}.` };
		});
	},

	addConversion: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(conversionForm, await request.formData(), 'conversion');
		if ('failure' in parsed) return parsed.failure;
		const { id: itemId, ...conversion } = parsed.data;
		return attempt('conversion', () => {
			addConversion(user.householdId, itemId, conversion);
			return { action: 'conversion' };
		});
	},

	removeConversion: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'conversion');
		if ('failure' in parsed) return parsed.failure;
		removeConversion(user.householdId, parsed.data.id);
		return { action: 'conversion' };
	},

	archive: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'item');
		if ('failure' in parsed) return parsed.failure;
		setItemArchived(user.householdId, parsed.data.id, true, Date.now());
		return { action: 'item' };
	},

	restore: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'item');
		if ('failure' in parsed) return parsed.failure;
		setItemArchived(user.householdId, parsed.data.id, false, Date.now());
		return { action: 'item' };
	}
};
