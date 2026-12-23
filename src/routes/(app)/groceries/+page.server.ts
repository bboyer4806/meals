import { error } from '@sveltejs/kit';
import { z } from 'zod';
import { COLLAPSED_COOKIE } from '#lib/groceries.ts';
import { requireHousehold } from '#lib/server/auth/guards.ts';
import { getHousehold } from '#lib/server/data/households.ts';
import { getItem, getOnHand, listPickerItems } from '#lib/server/data/items.ts';
import {
	addNeed,
	deleteLine,
	listActiveLines,
	markAllOrdered,
	markAllReceived,
	markDidntCome,
	markGotFewer,
	markOrdered,
	markReceived,
	moveLine,
	undoReceived,
	updateLine,
	withItemName,
	withLineChanges,
	type LineChanges,
	type GroceryLine
} from '#lib/server/data/needs.ts';
import {
	addPlannedNeeds,
	answerConversion,
	answerOnHand,
	listPlannedNeeds
} from '#lib/server/data/planned-needs.ts';
import { countQuestions } from '#lib/server/data/stock.ts';
import { listStores, withNewStore } from '#lib/server/data/stores.ts';
import { needsTour, recordTourSeen } from '#lib/server/data/tour.ts';
import {
	attempt,
	conversionForm,
	id,
	idList,
	nameField,
	optionalText,
	parseForm,
	quantity
} from '#lib/server/forms.ts';
import { assignStandardImages } from '#lib/server/standard-images.ts';
import { showOnHand } from '#lib/stock.ts';

type LineGroup = {
	key: string;
	storeId: number | null;
	name: string;
	toOrder: GroceryLine[];
	ordered: GroceryLine[];
	received: GroceryLine[];
};

function byItemName(a: GroceryLine, b: GroceryLine) {
	return a.itemName.localeCompare(b.itemName);
}

function group(key: string, storeId: number | null, name: string, lines: GroceryLine[]): LineGroup {
	const sorted = [...lines].sort(byItemName);
	return {
		key,
		storeId,
		name,
		toOrder: sorted.filter((line) => line.status === 'to_order'),
		ordered: sorted.filter((line) => line.status === 'ordered'),
		received: sorted.filter((line) => line.status === 'received')
	};
}

export function load({ locals, cookies }) {
	const user = requireHousehold(locals);
	const household = getHousehold(user.householdId);
	const stores = listStores(user.householdId);
	const now = Date.now();
	const lines = listActiveLines(user.householdId, household.timeZone, now);

	// "No store" first, since those lines still need one; then each store by name.
	const groups: LineGroup[] = [];
	const noStore = lines.filter((line) => line.storeId === null);
	if (noStore.length > 0) groups.push(group('none', null, 'No store', noStore));
	for (const store of stores) {
		const storeLines = lines.filter((line) => line.storeId === store.id);
		if (storeLines.length > 0) groups.push(group(`store-${store.id}`, store.id, store.name, storeLines));
	}

	return {
		groups,
		// The keys of the groups collapsed on this device, which render closed (design 7, Grocery
		// list; MEA-134).
		collapsed: cookies.get(COLLAPSED_COOKIE)?.split('.') ?? [],
		stores,
		items: listPickerItems(user.householdId),
		// What planned dinners and items' minimums need beyond what's on hand and on the list (design
		// 6.8, MEA-333, MEA-334).
		planned: listPlannedNeeds(user.householdId, household.timeZone, now),
		// How many items Items asks about, which the list links to (design 6.20).
		questions: countQuestions(user.householdId),
		// The first-time tour lives here, since the layout can't have the action that ends it
		// (design 7, "Tour").
		tour: needsTour(user.id)
	};
}

const storeChoice = z.union([z.literal('usual'), z.literal('none'), id]);
// Checking off a line may name the store it was bought at; otherwise the line's own is used.
const statusStore = z
	.union([z.literal(''), z.literal('none'), id])
	.optional()
	.transform((value) => (typeof value === 'number' ? value : undefined));
const newStore = nameField(40, 'a store name');
const unit = optionalText(20);
// The store a line's sheet or a drag gives it.
const lineStore = z.union([z.literal('none'), id]);

function storeIdOf(store: z.output<typeof lineStore>): number | null {
	return store === 'none' ? null : store;
}

const addSchema = z.object({
	itemName: nameField(80, 'an item'),
	quantity,
	unit,
	store: storeChoice,
	resolution: z.enum(['none', 'restore', 'update', 'add']).default('none')
});

// The edit sheet. Its status buttons submit the same fields, so they save the edits too.
const updateSchema = z.object({
	id,
	// The item's name, checked as Items checks it (design 7, Grocery list; MEA-311).
	itemName: nameField(80, 'a name'),
	quantity,
	unit,
	store: z.union([lineStore, z.literal('new')]),
	newStore: z.string().optional(),
	note: optionalText(200)
});

function changeLine(
	householdId: number,
	data: z.output<typeof updateSchema>,
	change: (changes: LineChanges) => void
) {
	const { id: needId, itemName, quantity, unit, note, store } = data;
	return withItemName(householdId, needId, itemName, () => {
		const save = (storeId: number | null) => change({ quantity, unit, note, storeId });
		if (store !== 'new') return save(storeIdOf(store));
		const name = newStore.safeParse(data.newStore);
		if (!name.success) error(400, name.error.issues[0]?.message ?? 'Enter a store name');
		return withNewStore(householdId, name.data, save);
	});
}

// A store's Mark all sends the lines its button in the store's sheet counted, and changes only
// those (6.2). It takes at most 1000 characters of ids, checked before they're split, as
// splitting a long list takes memory (MEA-237).
const markAllSchema = z.object({
	storeId: id,
	ids: z
		.string()
		.max(1000, 'Too many items to mark at once. Mark some items individually, then try again.')
		.pipe(idList)
});

/** How much is on hand of an item that isn't counted yet, 0 for none (design 6.8). */
const onHandSchema = z.object({
	id,
	quantity: z
		.string()
		.trim()
		.min(1, 'Enter how much is on hand')
		.pipe(
			z.coerce
				.number<string>('Enter an amount of 0 or more')
				.min(0, 'Enter an amount of 0 or more')
				.max(10_000, 'Enter a smaller amount')
		),
	unit
});

/** What an answer in What you'll need made of its item, as Items says it. */
function answered(householdId: number, itemId: number) {
	const { name } = getItem(householdId, itemId);
	return { action: 'planned', message: `${name}: ${showOnHand(getOnHand(householdId, itemId))}.` };
}

export const actions = {
	add: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(addSchema, await request.formData(), 'add');
		if ('failure' in parsed) return parsed.failure;
		const input = parsed.data;
		const now = Date.now();
		const added = attempt('add', () => {
			const result = addNeed(user.householdId, input, now);
			const asked = { itemName: input.itemName, unit: input.unit, store: String(input.store) };
			return result.kind === 'added' || result.kind === 'updated'
				? { action: 'add', done: true }
				: { action: 'add', prompt: { ...result, asked: { ...asked, quantity: input.quantity } } };
		});
		// A new item gets its standard image (design 6.14).
		await assignStandardImages(user.householdId, now);
		return added;
	},

	receiveAtNewStore: async ({ locals, request }) => {
		const { householdId } = requireHousehold(locals);
		const parsed = parseForm(z.object({ id, newStore }), await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		return attempt('line', () => withNewStore(householdId, parsed.data.newStore, (storeId) =>
			markReceived(householdId, parsed.data.id, storeId, Date.now())
		));
	},

	receive: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id, store: statusStore }), await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		const { id: needId, store } = parsed.data;
		return attempt('line', () => markReceived(user.householdId, needId, store, Date.now()));
	},

	order: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(updateSchema, await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		const { id: needId } = parsed.data;
		return attempt('line', () =>
			changeLine(user.householdId, parsed.data, (changes) =>
				withLineChanges(user.householdId, needId, changes, () =>
					markOrdered(user.householdId, needId, undefined, Date.now())
				)
			)
		);
	},

	orderAll: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(markAllSchema, await request.formData(), 'group');
		if ('failure' in parsed) return parsed.failure;
		const { storeId, ids } = parsed.data;
		const count = markAllOrdered(user.householdId, storeId, ids, Date.now());
		return { action: 'group', storeId, marked: 'ordered' as const, count };
	},

	receiveAll: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(markAllSchema, await request.formData(), 'group');
		if ('failure' in parsed) return parsed.failure;
		const { storeId, ids } = parsed.data;
		const count = markAllReceived(user.householdId, storeId, ids, Date.now());
		return { action: 'group', storeId, marked: 'received' as const, count };
	},

	didntCome: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(updateSchema, await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		const { id: needId } = parsed.data;
		return attempt('line', () =>
			changeLine(user.householdId, parsed.data, (changes) =>
				withLineChanges(user.householdId, needId, changes, () =>
					markDidntCome(user.householdId, needId)
				)
			)
		);
	},

	gotFewer: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const schema = updateSchema.extend({ receivedQuantity: quantity });
		const parsed = parseForm(schema, await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		const { id: needId, receivedQuantity } = parsed.data;
		return attempt('line', () =>
			changeLine(user.householdId, parsed.data, (changes) =>
				withLineChanges(user.householdId, needId, changes, () =>
					markGotFewer(user.householdId, needId, receivedQuantity, undefined, Date.now())
				)
			)
		);
	},

	undoReceive: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		const { timeZone } = getHousehold(user.householdId);
		// The line it's part of now, which may be the one it went back into, for the page to keep
		// focus on that line's circle (design 6.2 and 7, Grocery list; MEA-225).
		return attempt('line', () => ({
			lineId: undoReceived(user.householdId, parsed.data.id, timeZone, Date.now())
		}));
	},

	update: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(updateSchema, await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		return attempt('line', () =>
			changeLine(user.householdId, parsed.data, (changes) => updateLine(user.householdId, parsed.data.id, changes))
		);
	},

	// Dragging a line onto another store's group changes only its store (design 7, Grocery list;
	// MEA-281, MEA-282).
	move: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const schema = z.object({ id, store: lineStore });
		const parsed = parseForm(schema, await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		const { id: needId, store } = parsed.data;
		return attempt('line', () => moveLine(user.householdId, needId, storeIdOf(store)));
	},

	delete: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'line');
		if ('failure' in parsed) return parsed.failure;
		return attempt('line', () => deleteLine(user.householdId, parsed.data.id));
	},

	// Add all sends the items its question counted, and adds only those (design 6.2, 6.8).
	addPlanned: async ({ locals, request }) => {
		const { householdId } = requireHousehold(locals);
		const parsed = parseForm(z.object({ ids: idList }), await request.formData(), 'planned');
		if ('failure' in parsed) return parsed.failure;
		const { timeZone } = getHousehold(householdId);
		const added = addPlannedNeeds(householdId, timeZone, parsed.data.ids, Date.now());
		const message =
			added === 0
				? "Nothing was added, as there's enough of everything now."
				: `Added ${added} ${added === 1 ? 'item' : 'items'} to the list.`;
		return { action: 'planned', message };
	},

	onHand: async ({ locals, request }) => {
		const { householdId } = requireHousehold(locals);
		const parsed = parseForm(onHandSchema, await request.formData(), 'planned');
		if ('failure' in parsed) return parsed.failure;
		const { id: itemId, ...stock } = parsed.data;
		return attempt('planned', () => {
			answerOnHand(householdId, itemId, stock);
			return answered(householdId, itemId);
		});
	},

	alwaysHave: async ({ locals, request }) => {
		const { householdId } = requireHousehold(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'planned');
		if ('failure' in parsed) return parsed.failure;
		return attempt('planned', () => {
			answerOnHand(householdId, parsed.data.id, 'always');
			return answered(householdId, parsed.data.id);
		});
	},

	convertPlanned: async ({ locals, request }) => {
		const { householdId } = requireHousehold(locals);
		const parsed = parseForm(conversionForm, await request.formData(), 'planned');
		if ('failure' in parsed) return parsed.failure;
		const { id: itemId, ...conversion } = parsed.data;
		const { timeZone } = getHousehold(householdId);
		return attempt('planned', () => {
			answerConversion(householdId, timeZone, itemId, conversion, Date.now());
			return answered(householdId, itemId);
		});
	},

	// Done, Skip or Escape ends the tour for good (design 7, "Tour").
	tourSeen: async ({ locals, request }) => {
		const user = requireHousehold(locals);
		const parsed = parseForm(z.object({}), await request.formData(), 'tour');
		if ('failure' in parsed) return parsed.failure;
		return attempt('tour', () => recordTourSeen(user.id, Date.now()));
	}
};
