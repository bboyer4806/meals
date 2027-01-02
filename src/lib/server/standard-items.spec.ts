import { describe, expect, it } from 'vitest';
import { foldCase } from '../text.ts';
import { nameField } from './forms.ts';
import { STANDARD_ITEMS, standardPlace } from './standard-items.ts';

describe('STANDARD_ITEMS', () => {
	it('has the 288 approved items, each once, ignoring case (design 6.13)', () => {
		expect(STANDARD_ITEMS).toHaveLength(288);
		expect(new Set(STANDARD_ITEMS.map(foldCase)).size).toBe(288);
	});

	it('writes each name as Items would save it', () => {
		// Items takes names of up to 80 characters (item-form.ts).
		const itemName = nameField(80, 'a name');
		for (const name of STANDARD_ITEMS) expect(itemName.parse(name)).toBe(name);
	});
});

describe('standardPlace', () => {
	it('has a place for every standard item, as many in each as approved (design 6.21)', () => {
		const counts = new Map<string | null, number>();
		for (const name of STANDARD_ITEMS) {
			const place = standardPlace(name);
			counts.set(place, (counts.get(place) ?? 0) + 1);
		}
		expect(Object.fromEntries(counts)).toEqual({
			fridge: 82,
			freezer: 32,
			cupboard: 109,
			spices: 10,
			household_supplies: 55
		});
	});

	// One or more from each group of the list, with every item kept apart from most of its group.
	it.each([
		['fridge', 'Apples, Green Onions, Cilantro, Milk, Half-and-Half, Bacon, Breakfast Sausage'],
		['fridge', 'Italian Sausage, Hot Dogs, Ham, Deli Turkey, Deli Ham, Ketchup, Maple Syrup'],
		['fridge', 'Pickles, Orange Juice, Lemonade, Coffee Creamer'],
		['freezer', 'Chicken Breasts, Ground Beef, Salmon, Shrimp, Frozen Pizza, Ice Cream, Garlic Bread'],
		['cupboard', 'Bananas, Avocados, Potatoes, Sweet Potatoes, Yellow Onions, Red Onions, Garlic'],
		['cupboard', 'White Bread, Tortillas, White Rice, Spaghetti, Chicken Broth, Canned Peaches'],
		['cupboard', 'All-Purpose Flour, Vanilla Extract, Olive Oil, Hot Sauce, Soy Sauce'],
		['cupboard', 'Worcestershire Sauce, Peanut Butter, Honey, Vinegar, Apple Cider Vinegar'],
		['cupboard', 'Potato Chips, Chocolate Candy, Bottled Water, Apple Juice, Coffee'],
		['spices', 'Salt, Black Pepper, Cinnamon, Garlic Powder, Onion Powder, Chili Powder, Paprika'],
		['spices', 'Cumin, Italian Seasoning, Taco Seasoning'],
		['household_supplies', 'Paper Towels, Hand Soap, Shampoo, Pain Reliever, Diapers, Cat Litter']
	])('keeps in %s: %s', (place, names) => {
		for (const name of names.split(', ')) {
			expect(STANDARD_ITEMS).toContain(name);
			expect(standardPlace(name), name).toBe(place);
		}
	});

	it('matches a name ignoring case, accented letters included, as item names match', () => {
		expect(standardPlace('JALAPEÑOS')).toBe('fridge');
		expect(standardPlace('paper towels')).toBe('household_supplies');
	});

	it('has none for any other name, however close', () => {
		for (const name of ['Oat Milk', 'Jalapenos', 'Egg', '']) expect(standardPlace(name)).toBeNull();
	});
});
