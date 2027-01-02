import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSession } from '../auth/session.ts';
import { loadConfig } from '../config.ts';
import { getDish } from '../data/dishes.ts';
import { createInvite, getHousehold } from '../data/households.ts';
import {
	createItem,
	setAlwaysHave,
	setItemMinimum,
	setItemPlace,
	setItemStock
} from '../data/items.ts';
import { addNeed } from '../data/needs.ts';
import { addConversion, changeStock } from '../data/stock.ts';
import { db } from '../db/index.ts';
import { aiConnections, users } from '../db/schema.ts';
import { photoPath } from '../photos.ts';
import {
	freshDb,
	ingredient,
	makeDinner,
	makeDish,
	makeHousehold,
	makeStore,
	recipe,
	servePages,
	TEST_ENV
} from '../testing.ts';
import { handleMessage, type McpContext } from './mcp.ts';
import { approveProposal, getProposal } from './proposals.ts';

let context: McpContext;
let one: { householdId: number; userId: number };
let two: { householdId: number; userId: number };

function connection(clientId: string): number {
	return db()
		.insert(aiConnections)
		.values({
			clientId,
			platform: 'chatgpt',
			redirectUris: '[]',
			createdAt: 0,
			userId: one.userId,
			authorizedAt: 0
		})
		.returning({ id: aiConnections.id })
		.get().id;
}

beforeEach(() => {
	freshDb();
	one = makeHousehold();
	two = makeHousehold('America/New_York');
	context = { connectionId: connection('chatgpt-client'), origin: 'https://meals.example.com', now: 0 };
});

function request(method: string, params?: unknown, on = context) {
	return handleMessage({ jsonrpc: '2.0', id: 7, method, params }, on);
}

/** A tool's result, as the assistant reads it. */
async function call(name: string, args: object, on = context) {
	const answer = await request('tools/call', { name, arguments: args }, on);
	if (!answer || !('result' in answer)) throw new Error(`No result: ${JSON.stringify(answer)}`);
	const result = answer.result as { content: { text: string }[]; isError?: boolean };
	const text = result.content[0]!.text;
	return result.isError ? { error: text } : JSON.parse(text);
}

describe('the protocol', () => {
	it('agrees on a protocol version, and says what it offers', async () => {
		expect(await request('initialize', { protocolVersion: '2025-06-18', capabilities: {} })).toMatchObject({
			jsonrpc: '2.0',
			id: 7,
			result: {
				protocolVersion: '2025-06-18',
				capabilities: { tools: { listChanged: false } },
				serverInfo: { name: 'meals' },
				instructions: expect.stringContaining('propose_changes')
			}
		});
		expect(await request('initialize', { protocolVersion: '1999-01-01' })).toMatchObject({
			result: { protocolVersion: '2025-11-25' }
		});
		expect(await request('ping')).toEqual({ jsonrpc: '2.0', id: 7, result: {} });
	});

	it('answers no notification or response, and refuses what it doesn’t know', async () => {
		expect(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, context)).toBeNull();
		expect(await handleMessage({ jsonrpc: '2.0', id: 3, result: {} }, context)).toBeNull();
		expect(await request('resources/list')).toEqual({
			jsonrpc: '2.0',
			id: 7,
			error: { code: -32601, message: 'Method not found: resources/list' }
		});
		expect(await handleMessage([{ jsonrpc: '2.0', id: 1, method: 'ping' }], context)).toMatchObject({
			error: { code: -32600 }
		});
		expect(await request('tools/call', { name: 'run_sql', arguments: {} })).toMatchObject({
			error: { code: -32602, message: 'Unknown tool: run_sql' }
		});
	});

	it('lists read tools and the one tool that proposes changes, each with its JSON Schema', async () => {
		const answer = await request('tools/list') as { result: { tools: Record<string, unknown>[] } };
		const tools = answer.result.tools;
		expect(tools.map((tool) => tool.name)).toEqual([
			'list_households',
			'list_stores',
			'list_items',
			'get_grocery_list',
			'get_grocery_history',
			'list_recipes',
			'get_recipe',
			'get_menu',
			'list_requests',
			'list_party_lists',
			'get_party_list',
			'propose_changes',
			'get_proposal'
		]);
		for (const tool of tools) {
			expect(tool.inputSchema).toMatchObject({ type: 'object' });
			const { readOnlyHint } = tool.annotations as { readOnlyHint: boolean };
			expect(readOnlyHint, String(tool.name)).toBe(tool.name !== 'propose_changes');
		}
	});
});

describe('reading', () => {
	it('reads every household, and never sign-in details', async () => {
		createSession(one.userId, 0);
		db().update(users).set({ name: 'Alex Smith' }).where(eq(users.id, two.userId)).run();
		createInvite(null, 'new@example.com', 0);
		const { households, newHouseholdInvites } = await call('list_households', {});
		expect(newHouseholdInvites).toEqual([{ id: expect.any(Number), email: 'new@example.com' }]);
		expect(households).toHaveLength(2);
		expect(households[1]).toEqual({
			id: two.householdId,
			name: expect.any(String),
			defaultServings: 4,
			timeZone: 'America/New_York',
			createdAt: '1970-01-01T00:00:00.000Z',
			members: [{ id: two.userId, name: 'Alex Smith', email: expect.stringContaining('@example.com') }],
			invites: []
		});
		const text = JSON.stringify(households);
		for (const { googleSub } of db().select({ googleSub: users.googleSub }).from(users).all()) {
			expect(text).not.toContain(googleSub);
		}
	});

	it("reads a household's grocery list, recipes and menu by its id", async () => {
		const store = makeStore(two.householdId, 'Aldi');
		addNeed(two.householdId, { itemName: 'Eggs', quantity: 12, unit: null, store, resolution: 'none' }, 0);
		makeDish(two.householdId, recipe('Chili', { tags: ['Spicy'] }));

		expect((await call('get_grocery_list', { householdId: two.householdId })).lines).toMatchObject([
			{ itemName: 'Eggs', quantity: 12, storeName: 'Aldi', status: 'to_order' }
		]);
		expect((await call('get_grocery_list', { householdId: one.householdId })).lines).toEqual([]);
		const { recipes } = await call('list_recipes', { householdId: two.householdId, tags: ['spicy'] });
		expect(recipes.map((dish: { name: string }) => dish.name)).toEqual(['Chili']);
		expect(await call('get_recipe', { householdId: two.householdId, recipeId: recipes[0].id })).toMatchObject({
			name: 'Chili',
			tags: ['Spicy'],
			ratings: []
		});
		expect(await call('get_menu', { householdId: two.householdId, startDate: '2026-11-01', endDate: '2026-11-30' })).toEqual({
			dinners: []
		});
	});

	it("reads what's on hand of a household's items, the least to keep, and what isn't in it yet (MEA-329, MEA-331, MEA-334)", async () => {
		const flour = createItem(two.householdId, 'Flour', 0).id;
		setItemStock(two.householdId, flour, { quantity: 3, unit: 'cups' });
		const bag = { quantity: 1, unit: 'bag', equalsQuantity: 5, equalsUnit: 'lb' };
		addConversion(two.householdId, flour, bag);
		changeStock(two.householdId, flour, { quantity: 1, unit: 'bag' });
		const milk = createItem(two.householdId, 'Milk', 0).id;
		setItemStock(two.householdId, milk, { quantity: 1.5, unit: 'gal' });
		setItemMinimum(two.householdId, milk, { quantity: 1, unit: 'gal' });
		setItemPlace(two.householdId, milk, 'freezer');
		createItem(two.householdId, 'Rice', 0);
		const salt = createItem(two.householdId, 'Salt', 0).id;
		setAlwaysHave(two.householdId, salt, true);

		const nothing = { conversions: [], question: null };
		expect((await call('list_items', { householdId: two.householdId })).items).toMatchObject([
			{
				name: 'Flour',
				place: null,
				stock: { quantity: 3, unit: 'cups' },
				alwaysHave: false,
				minimum: null,
				conversions: [bag],
				question: { unit: 'bag', adds: 1, takes: 0 }
			},
			{
				name: 'Milk',
				place: 'freezer',
				stock: { quantity: 1.5, unit: 'gal' },
				alwaysHave: false,
				minimum: { quantity: 1, unit: 'gal' },
				...nothing
			},
			{ name: 'Rice', stock: null, alwaysHave: false, minimum: null, ...nothing },
			{ name: 'Salt', stock: null, alwaysHave: true, minimum: null, ...nothing }
		]);
	});

	it("reads what past dinners left on hand, though nobody has opened Meals since (MEA-332)", async () => {
		const { householdId } = two;
		const flour = createItem(householdId, 'Flour', 0).id;
		setItemStock(householdId, flour, { quantity: 5, unit: 'cups' });
		const ingredients = [ingredient('Flour', 2, 'cup')];
		const pancakes = makeDish(householdId, recipe('Pancakes', { servings: 4, ingredients }));
		makeDinner(householdId, '2026-12-01', { servings: 4, dishes: [[pancakes, 'main']] });
		const stockAt = async (now: number) =>
			(await call('list_items', { householdId }, { ...context, now })).items[0].stock;
		expect(await stockAt(Date.UTC(2026, 11, 1, 17))).toEqual({ quantity: 5, unit: 'cups' });
		expect(await stockAt(Date.UTC(2026, 11, 2, 17))).toEqual({ quantity: 3, unit: 'cups' });
	});

	it('says what was wrong with what it was sent', async () => {
		expect(await call('list_stores', { householdId: 999 })).toEqual({ error: "Household 999 wasn't found." });
		expect(await call('list_stores', {})).toEqual({
			error: 'householdId: Invalid input: expected number, received NaN'
		});
		expect(
			await call('get_menu', { householdId: one.householdId, startDate: '2026-01-01', endDate: '2026-12-31' })
		).toEqual({ error: 'Ask for up to 92 days, ending on or after the start' });
		// Another household's recipe isn't there for this one.
		const dish = makeDish(two.householdId, recipe('Chili'));
		expect(await call('get_recipe', { householdId: one.householdId, recipeId: dish })).toEqual({
			error: 'Not found: check the ids you sent.'
		});
	});

	it('logs an unexpected failure and says only that something went wrong', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			db().run(sql`drop table dish_requests`);
			expect(await call('list_requests', { householdId: one.householdId })).toEqual({
				error: 'Something went wrong in Meals. Try again later.'
			});
			expect(logged).toHaveBeenCalledTimes(1);
		} finally {
			logged.mockRestore();
		}
	});
});

describe('proposing', () => {
	const addMilk = (householdId: number) => ({
		operation: 'add_grocery_line',
		householdId,
		itemName: 'Milk',
		quantity: 1,
		unit: null,
		store: 'none'
	});

	it('proposes changes and gives the link to approve them, and their outcome', async () => {
		const proposal = await call('propose_changes', {
			summary: 'Milk for both',
			changes: [addMilk(one.householdId), addMilk(two.householdId)]
		});
		expect(proposal).toMatchObject({
			proposalId: expect.any(Number),
			status: 'pending',
			url: `https://meals.example.com/ai/proposals/${proposal.proposalId}`,
			expiresAt: '1970-01-02T00:00:00.000Z',
			changes: [{ householdId: one.householdId }, { householdId: two.householdId }]
		});
		expect(await call('get_proposal', { proposalId: proposal.proposalId })).toMatchObject({
			status: 'pending'
		});
		expect((await call('get_grocery_list', { householdId: one.householdId })).lines).toEqual([]);
	});

	it("refuses changes it can't make, and another connection's proposals", async () => {
		expect(await call('propose_changes', { summary: 'Twice', changes: [addMilk(one.householdId), addMilk(one.householdId)] })).toEqual({
			error: 'Change 2 (add_grocery_line): Milk is already on the grocery list (1, To order).'
		});
		const { proposalId } = await call('propose_changes', { summary: 'Milk', changes: [addMilk(one.householdId)] });
		const other = { ...context, connectionId: connection('another-client') };
		expect(await call('get_proposal', { proposalId }, other)).toEqual({
			error: `Proposal ${proposalId} wasn't found.`
		});
	});

	it('proposes an image for a recipe, which Meals stores for the admin to see (MEA-276)', async () => {
		const dataDir = mkdtempSync(join(tmpdir(), 'meals-mcp-'));
		loadConfig({ ...TEST_ENV, DATA_DIR: dataDir });
		try {
			const link = 'https://recipes.example/chili.png';
			const picture = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#a33' } })
				.png()
				.toBuffer();
			servePages({ [link]: { status: 200, body: picture }, 'https://recipes.example/chili': { status: 404 } });
			const chili = makeDish(two.householdId, recipe('Chili'));
			const image = { operation: 'set_recipe_image', householdId: two.householdId, recipeId: chili, replace: false };

			const proposal = await call('propose_changes', { summary: 'A photo', changes: [{ ...image, imageUrl: link }] });
			const photoKey = proposal.changes[0].proposed[0].photoKey;
			expect(proposal.changes).toEqual([
				{
					title: 'Add an image to a recipe',
					householdId: two.householdId,
					householdName: getHousehold(two.householdId).name,
					record: `Recipe ${chili}`,
					current: [
						{ name: 'Name', value: 'Chili' },
						{ name: 'Image', value: 'None' }
					],
					proposed: [{ name: 'Image', value: link, photoKey: expect.stringMatching(/^[0-9a-f]{32}$/) }]
				}
			]);
			expect(existsSync(photoPath(photoKey, 'thumb'))).toBe(true);
			expect(getDish(two.householdId, chili).photoKey).toBeNull();

			vi.spyOn(console, 'error').mockImplementation(() => {});
			const refused = (imageUrl: string) => call('propose_changes', { summary: 'A photo', changes: [{ ...image, imageUrl }] });
			expect(await refused('http://recipes.example/chili.png')).toEqual({
				error: 'changes.0.imageUrl: Send a link that starts with https://'
			});
			expect(await refused('https://recipes.example/chili')).toEqual({
				error: "Change 1 (set_recipe_image): Couldn't get an image from that link. Use the image's own link, not the page it's on."
			});
		} finally {
			vi.restoreAllMocks();
			rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it('proposes new items, which list_items lists with their images once approved (MEA-279)', async () => {
		const answer = (await request('tools/list')) as { result: { tools: Record<string, unknown>[] } };
		const propose = answer.result.tools.find((tool) => tool.name === 'propose_changes')!;
		expect(propose.description).toContain('create_item adds an item to a household’s catalog');
		expect(JSON.stringify(propose.inputSchema)).toContain('"const":"create_item"');

		const dataDir = mkdtempSync(join(tmpdir(), 'meals-mcp-'));
		loadConfig({ ...TEST_ENV, DATA_DIR: dataDir });
		try {
			const link = 'https://shop.example/lychees.png';
			const picture = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#d36' } })
				.png()
				.toBuffer();
			servePages({ [link]: { status: 200, body: picture } });
			const householdId = two.householdId;
			const add = { operation: 'create_item', householdId };
			const proposal = await call('propose_changes', {
				summary: 'New fruit',
				changes: [
					{ ...add, name: 'Lychees', notes: 'Fresh', place: 'fridge', imageUrl: link },
					{ ...add, name: 'Kumquats', notes: null, place: null, imageUrl: null }
				]
			});
			const photoKey = proposal.changes[0].proposed[3].photoKey;
			expect(proposal.changes).toMatchObject([
				{ title: 'Add an item', householdId, record: null },
				{ title: 'Add an item', householdId, record: null }
			]);
			expect(existsSync(photoPath(photoKey, 'thumb'))).toBe(true);
			expect((await call('list_items', { householdId })).items).toEqual([]);

			const { hash } = getProposal(proposal.proposalId, 0);
			expect(approveProposal(proposal.proposalId, hash, 0)).toMatchObject({ kind: 'approved' });
			expect((await call('list_items', { householdId })).items).toMatchObject([
				{ name: 'Kumquats', notes: null, place: null, photoKey: null, lastBoughtAt: null },
				{ name: 'Lychees', notes: 'Fresh', place: 'fridge', photoKey, lastBoughtAt: null }
			]);
			expect((await call('get_grocery_list', { householdId })).lines).toEqual([]);

			const again = { ...add, name: 'lychees', notes: null, place: null, imageUrl: null };
			expect(await call('propose_changes', { summary: 'Again', changes: [again] })).toEqual({
				error: 'Change 1 (create_item): An item is already called lychees.'
			});
		} finally {
			vi.restoreAllMocks();
			rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it('proposes taking off what was used outside dinners, which list_items shows once approved (MEA-335)', async () => {
		const answer = (await request('tools/list')) as { result: { tools: Record<string, unknown>[] } };
		const propose = answer.result.tools.find((tool) => tool.name === 'propose_changes')!;
		expect(propose.description).toContain('take_off_stock takes what was used outside dinners');
		expect(propose.description).toContain('set_stock_to_zero is for an item that’s all gone');
		for (const operation of ['take_off_stock', 'set_stock_to_zero']) {
			expect(JSON.stringify(propose.inputSchema)).toContain(`"const":"${operation}"`);
		}

		const { householdId } = two;
		const milk = createItem(householdId, 'Milk', 0).id;
		setItemStock(householdId, milk, { quantity: 1, unit: 'gal' });
		const bread = createItem(householdId, 'Bread', 0).id;
		const stocks = async () => {
			const { items } = await call('list_items', { householdId });
			return items.map(({ name, stock }: { name: string; stock: unknown }) => [name, stock]);
		};
		const takeOff = { operation: 'take_off_stock', householdId, quantity: 2 };
		expect(
			await call('propose_changes', { summary: 'Toast', changes: [{ ...takeOff, itemId: bread, unit: 'slices' }] })
		).toEqual({
			error: "Change 1 (take_off_stock): Bread isn't counted, so there's nothing to take off. If it's all gone, send set_stock_to_zero."
		});
		const { proposalId, changes } = await call('propose_changes', {
			summary: 'Spilled milk, and the last of the bread',
			changes: [
				{ ...takeOff, itemId: milk, unit: 'cups' },
				{ operation: 'set_stock_to_zero', householdId, itemId: bread }
			]
		});
		expect(changes).toMatchObject([
			{ householdId, record: `Item ${milk}`, proposed: [{ name: 'Take off', value: '2 cups' }] },
			{ householdId, record: `Item ${bread}`, proposed: [{ name: 'On hand', value: '0' }] }
		]);
		expect(await stocks()).toEqual([
			['Bread', null],
			['Milk', { quantity: 1, unit: 'gal' }]
		]);

		approveProposal(proposalId, getProposal(proposalId, 0).hash, 0);
		expect(await stocks()).toEqual([
			['Bread', { quantity: 0, unit: null }],
			['Milk', { quantity: 0.875, unit: 'gal' }]
		]);
	});
});
