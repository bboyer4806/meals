import type { Place } from '../places.ts';
import { foldCase } from '../text.ts';

// The standard items every household's catalog starts with: common groceries and household goods,
// so people can pick them instead of typing each one (design 6.13, MEA-61), and where each is kept
// until someone picks another place (6.21, MEA-341). Each household gets the list once, so a name
// added here reaches only households set up after it. A place reaches every household's items that
// have none.

/** In groups, each with the place most of it is kept in. */
const GROUPS: readonly (readonly [Place, readonly string[]])[] = [
	// Fresh Fruit (16)
	['fridge', [
		'Apples', 'Bananas', 'Oranges', 'Mandarins', 'Lemons', 'Limes', 'Grapes', 'Strawberries',
		'Blueberries', 'Raspberries', 'Blackberries', 'Pineapple', 'Watermelon', 'Cantaloupe',
		'Peaches', 'Pears'
	]],
	// Vegetables & Herbs (28)
	['fridge', [
		'Potatoes', 'Sweet Potatoes', 'Yellow Onions', 'Red Onions', 'Green Onions', 'Garlic',
		'Tomatoes', 'Cherry Tomatoes', 'Romaine Lettuce', 'Iceberg Lettuce', 'Spinach', 'Kale',
		'Broccoli', 'Cauliflower', 'Carrots', 'Celery', 'Cucumbers', 'Bell Peppers', 'Jalapeños',
		'Mushrooms', 'Zucchini', 'Asparagus', 'Green Beans', 'Corn', 'Cabbage', 'Avocados',
		'Cilantro', 'Parsley'
	]],
	// Meat, Poultry & Seafood (20)
	['freezer', [
		'Chicken Breasts', 'Chicken Thighs', 'Whole Chicken', 'Ground Beef', 'Ground Turkey',
		'Beef Steaks', 'Beef Roast', 'Stew Meat', 'Pork Chops', 'Pork Tenderloin', 'Bacon',
		'Breakfast Sausage', 'Italian Sausage', 'Hot Dogs', 'Ham', 'Deli Turkey', 'Deli Ham',
		'Salmon', 'Tilapia', 'Shrimp'
	]],
	// Dairy, Eggs & Refrigerated (19)
	['fridge', [
		'Milk', 'Chocolate Milk', 'Eggs', 'Butter', 'Unsalted Butter', 'Cheddar Cheese',
		'Mozzarella Cheese', 'Parmesan Cheese', 'American Cheese', 'Shredded Cheese',
		'String Cheese', 'Cream Cheese', 'Sour Cream', 'Cottage Cheese', 'Yogurt', 'Greek Yogurt',
		'Heavy Cream', 'Half-and-Half', 'Whipped Cream'
	]],
	// Bread & Bakery (13)
	['cupboard', [
		'White Bread', 'Wheat Bread', 'Hamburger Buns', 'Hot Dog Buns', 'Bagels', 'English Muffins',
		'Tortillas', 'Pita Bread', 'Dinner Rolls', 'Biscuits', 'Croissants', 'Muffins',
		'Garlic Bread'
	]],
	// Grains, Pasta & Breakfast (15)
	['cupboard', [
		'White Rice', 'Brown Rice', 'Spaghetti', 'Macaroni', 'Penne Pasta', 'Egg Noodles',
		'Lasagna Noodles', 'Ramen Noodles', 'Quinoa', 'Oatmeal', 'Breakfast Cereal', 'Granola',
		'Pancake Mix', 'Grits', 'Instant Oatmeal'
	]],
	// Canned & Jarred Foods (22)
	['cupboard', [
		'Diced Tomatoes', 'Crushed Tomatoes', 'Tomato Sauce', 'Tomato Paste', 'Pasta Sauce',
		'Chicken Broth', 'Beef Broth', 'Vegetable Broth', 'Black Beans', 'Kidney Beans',
		'Pinto Beans', 'Chickpeas', 'Refried Beans', 'Canned Corn', 'Canned Green Beans',
		'Canned Peas', 'Canned Tuna', 'Canned Chicken', 'Canned Soup', 'Applesauce',
		'Canned Pineapple', 'Canned Peaches'
	]],
	// Baking, Oils & Spices (26)
	['cupboard', [
		'All-Purpose Flour', 'Granulated Sugar', 'Brown Sugar', 'Powdered Sugar', 'Baking Powder',
		'Baking Soda', 'Yeast', 'Cornstarch', 'Vanilla Extract', 'Cocoa Powder', 'Chocolate Chips',
		'Cake Mix', 'Brownie Mix', 'Olive Oil', 'Vegetable Oil', 'Cooking Spray', 'Salt',
		'Black Pepper', 'Cinnamon', 'Garlic Powder', 'Onion Powder', 'Chili Powder', 'Paprika',
		'Cumin', 'Italian Seasoning', 'Taco Seasoning'
	]],
	// Condiments, Sauces & Spreads (23)
	['fridge', [
		'Ketchup', 'Yellow Mustard', 'Dijon Mustard', 'Mayonnaise', 'Ranch Dressing',
		'Italian Dressing', 'Caesar Dressing', 'BBQ Sauce', 'Hot Sauce', 'Buffalo Sauce',
		'Soy Sauce', 'Teriyaki Sauce', 'Worcestershire Sauce', 'Salsa', 'Peanut Butter',
		'Strawberry Jam', 'Grape Jelly', 'Honey', 'Maple Syrup', 'Pickles', 'Relish', 'Vinegar',
		'Apple Cider Vinegar'
	]],
	// Frozen Foods (18)
	['freezer', [
		'Frozen Pizza', 'Chicken Nuggets', 'Frozen French Fries', 'Tater Tots', 'Frozen Waffles',
		'Frozen Pancakes', 'Frozen Meatballs', 'Frozen Mixed Vegetables', 'Frozen Broccoli',
		'Frozen Corn', 'Frozen Peas', 'Frozen Green Beans', 'Frozen Spinach', 'Frozen Strawberries',
		'Frozen Blueberries', 'Ice Cream', 'Popsicles', 'Frozen Burritos'
	]],
	// Snacks & Sweets (19)
	['cupboard', [
		'Potato Chips', 'Tortilla Chips', 'Pretzels', 'Popcorn', 'Saltine Crackers',
		'Cheese Crackers', 'Graham Crackers', 'Cookies', 'Granola Bars', 'Protein Bars',
		'Trail Mix', 'Peanuts', 'Mixed Nuts', 'Raisins', 'Fruit Snacks', 'Applesauce Pouches',
		'Pudding Cups', 'Rice Cakes', 'Chocolate Candy'
	]],
	// Beverages (14)
	['cupboard', [
		'Bottled Water', 'Sparkling Water', 'Orange Juice', 'Apple Juice', 'Grape Juice',
		'Lemonade', 'Soda', 'Coffee', 'Coffee Creamer', 'Tea', 'Hot Chocolate Mix', 'Sports Drinks',
		'Drink Mix', 'Energy Drinks'
	]],
	// Household & Cleaning (25)
	['household_supplies', [
		'Paper Towels', 'Toilet Paper', 'Tissues', 'Napkins', 'Trash Bags', 'Recycling Bags',
		'Aluminum Foil', 'Plastic Wrap', 'Parchment Paper', 'Food Storage Bags', 'Dish Soap',
		'Dishwasher Detergent', 'Laundry Detergent', 'Fabric Softener', 'Dryer Sheets', 'Bleach',
		'All-Purpose Cleaner', 'Disinfecting Wipes', 'Glass Cleaner', 'Toilet Bowl Cleaner',
		'Bathroom Cleaner', 'Sponges', 'Scrub Brushes', 'Hand Soap', 'Air Freshener'
	]],
	// Personal Care & Health (21)
	['household_supplies', [
		'Shampoo', 'Conditioner', 'Body Wash', 'Bar Soap', 'Toothpaste', 'Toothbrushes',
		'Dental Floss', 'Mouthwash', 'Deodorant', 'Hand Sanitizer', 'Lotion', 'Sunscreen', 'Razors',
		'Shaving Cream', 'Cotton Swabs', 'Cotton Balls', 'Lip Balm', 'Bandages', 'Pain Reliever',
		'Allergy Medicine', 'Feminine Hygiene Products'
	]],
	// Baby & Pet Supplies (9)
	['household_supplies', [
		'Diapers', 'Baby Wipes', 'Baby Formula', 'Baby Food', 'Dog Food', 'Cat Food', 'Dog Treats',
		'Cat Treats', 'Cat Litter'
	]]
];

/** The ones kept apart from most of their group. */
const KEPT_APART: readonly (readonly [Place, readonly string[]])[] = [
	['fridge', [
		'Bacon', 'Breakfast Sausage', 'Italian Sausage', 'Hot Dogs', 'Ham', 'Deli Turkey', 'Deli Ham',
		'Orange Juice', 'Lemonade', 'Coffee Creamer'
	]],
	['freezer', ['Garlic Bread']],
	['cupboard', [
		'Bananas', 'Avocados', 'Potatoes', 'Sweet Potatoes', 'Yellow Onions', 'Red Onions', 'Garlic',
		'Hot Sauce', 'Soy Sauce', 'Worcestershire Sauce', 'Peanut Butter', 'Honey', 'Vinegar',
		'Apple Cider Vinegar'
	]],
	['spices', [
		'Salt', 'Black Pepper', 'Cinnamon', 'Garlic Powder', 'Onion Powder', 'Chili Powder', 'Paprika',
		'Cumin', 'Italian Seasoning', 'Taco Seasoning'
	]]
];

export const STANDARD_ITEMS: readonly string[] = GROUPS.flatMap(([, names]) => names);

/** Each standard item's place, by its name with case folded, as item names match (2.3). */
const PLACE_BY_NAME = new Map(
	[...GROUPS, ...KEPT_APART].flatMap(([place, names]) =>
		names.map((name) => [foldCase(name), place] as const)
	)
);

/** Where a standard item with this name is kept, ignoring case, or null for any other name. */
export function standardPlace(name: string): Place | null {
	return PLACE_BY_NAME.get(foldCase(name)) ?? null;
}
