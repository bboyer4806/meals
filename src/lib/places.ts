// Where a household keeps an item (design 6.21), for the pages, the server and AI assistants
// alike.

/** In the order Kept in lists them. */
export const PLACES = ['fridge', 'freezer', 'cupboard', 'spices', 'household_supplies'] as const;
export type Place = (typeof PLACES)[number];

export const PLACE_LABELS: Record<Place, string> = {
	fridge: 'Fridge',
	freezer: 'Freezer',
	cupboard: 'Cupboard',
	spices: 'Spices',
	household_supplies: 'Household supplies'
};

/** What an item says until it has a place. */
export const NO_PLACE = 'No place yet';
