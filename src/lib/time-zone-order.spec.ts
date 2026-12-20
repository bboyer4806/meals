import { describe, expect, it } from 'vitest';
import {
	orderTimeZones,
	standardOffset,
	timeZoneLabel,
	timeZoneOptions,
	withTimeZone
} from './dates.ts';

// How the time zone pickers name and order time zones (design 6.1, MEA-308).

const january = Date.UTC(2026, 0, 15);
const july = Date.UTC(2026, 6, 15);

describe('standardOffset', () => {
	it('leaves out daylight saving time, north and south of the equator', () => {
		for (const now of [january, july]) {
			// Chicago is UTC-5 in July, and Sydney UTC+11 in January.
			expect(standardOffset('America/Chicago', now)).toBe(-6 * 60);
			expect(standardOffset('Australia/Sydney', now)).toBe(10 * 60);
			expect(standardOffset('UTC', now)).toBe(0);
		}
	});

	it('keeps offsets that are not whole hours', () => {
		for (const now of [january, july]) {
			expect(standardOffset('America/St_Johns', now)).toBe(-(3 * 60 + 30));
			expect(standardOffset('Asia/Calcutta', now)).toBe(5 * 60 + 30);
			expect(standardOffset('Asia/Kathmandu', now)).toBe(5 * 60 + 45);
			// Adelaide is UTC+10:30 in January, and Lord Howe moves half an hour, to UTC+11.
			expect(standardOffset('Australia/Adelaide', now)).toBe(9 * 60 + 30);
			expect(standardOffset('Australia/Lord_Howe', now)).toBe(10 * 60 + 30);
		}
	});
});

describe('orderTimeZones', () => {
	it('goes west to east by standard offset, then by place, the same in January and July', () => {
		const zones = [
			'Pacific/Noumea',
			'Australia/Sydney',
			'Australia/Brisbane',
			'Australia/Darwin',
			'Australia/Adelaide',
			'Asia/Katmandu',
			'Asia/Calcutta',
			'UTC',
			'America/New_York',
			'America/Bogota',
			'America/Chicago',
			'America/Phoenix',
			'America/Denver'
		];
		// By the offsets of the day, Chicago would be among the UTC-5 zones in July, and Denver
		// after Phoenix; Sydney among the UTC+11 ones in January, and Adelaide after Brisbane.
		for (const now of [january, july]) {
			expect(orderTimeZones(zones, now).map((option) => option.label)).toEqual([
				'Denver (Mountain Time)',
				'Phoenix (Mountain Time)',
				'Chicago (Central Time)',
				'Bogota (Colombia Time)',
				'New York (Eastern Time)',
				'UTC',
				'Kolkata (India Time)',
				'Kathmandu (Nepal Time)',
				'Adelaide (Australian Central Time)',
				'Darwin (Australian Central Time)',
				'Brisbane (Australian Eastern Time)',
				'Sydney (Australian Eastern Time)',
				'Noumea (New Caledonia Time)'
			]);
		}
	});
});

describe('timeZoneLabel', () => {
	it('names the place, then its zone without "Standard" or a place in parentheses', () => {
		expect(timeZoneLabel('America/New_York', july)).toBe('New York (Eastern Time)');
		// Intl calls these Mountain Standard Time, Central Standard Time and Pacific Time (Canada).
		expect(timeZoneLabel('America/Phoenix', july)).toBe('Phoenix (Mountain Time)');
		expect(timeZoneLabel('America/Mexico_City', july)).toBe('Mexico City (Central Time)');
		expect(timeZoneLabel('America/Vancouver', july)).toBe('Vancouver (Pacific Time)');
	});

	it('is the same in January and July', () => {
		for (const timeZone of ['America/New_York', 'Australia/Sydney', 'Europe/London']) {
			expect(timeZoneLabel(timeZone, january)).toBe(timeZoneLabel(timeZone, july));
		}
	});

	it('names a place with its region, and by its name now when Node uses a former one', () => {
		expect(timeZoneLabel('America/Indiana/Knox', july)).toBe('Knox, Indiana (Central Time)');
		expect(timeZoneLabel('Asia/Calcutta', july)).toBe('Kolkata (India Time)');
		expect(timeZoneLabel('Europe/Kiev', july)).toBe('Kyiv (Eastern European Time)');
		expect(timeZoneLabel('Asia/Saigon', july)).toBe('Ho Chi Minh City (Indochina Time)');
	});

	it('shows a name for no place as it is', () => {
		expect(timeZoneLabel('UTC', july)).toBe('UTC');
		expect(timeZoneLabel('Etc/GMT+5', july)).toBe('Etc/GMT+5');
	});
});

describe('timeZoneOptions', () => {
	it('offers each time zone Node lists once, in order, by a label of its own with no offset', () => {
		const options = timeZoneOptions(july);
		expect(options.map((option) => option.id).toSorted()).toEqual(
			Intl.supportedValuesOf('timeZone').toSorted()
		);
		const offsets = options.map((option) => option.offset);
		expect(offsets).toEqual(offsets.toSorted((a, b) => a - b));
		const labels = options.map((option) => option.label);
		expect(new Set(labels).size).toBe(labels.length);
		for (const label of labels) expect(label).not.toMatch(/\d/);
	});
});

describe('withTimeZone', () => {
	const options = orderTimeZones(
		['Asia/Calcutta', 'Europe/Berlin', 'Africa/Abidjan', 'America/Chicago'],
		july
	);

	it('keeps a list that has the time zone', () => {
		expect(withTimeZone(options, 'Europe/Berlin', july)).toBe(options);
	});

	it('adds UTC in its place, named UTC', () => {
		const added = withTimeZone(options, 'UTC', july);
		expect(added.map((option) => option.id)).toEqual([
			'America/Chicago',
			'Africa/Abidjan',
			'UTC',
			'Europe/Berlin',
			'Asia/Calcutta'
		]);
		expect(added[2]).toEqual({ id: 'UTC', label: 'UTC', offset: 0 });
	});

	it("adds a browser's name for a time zone that Node lists by another, in its place", () => {
		// Firefox calls the time zone Node lists as Asia/Calcutta by its newer name.
		const added = withTimeZone(options, 'Asia/Kolkata', july);
		expect(added.map((option) => option.id)).toEqual([
			'America/Chicago',
			'Africa/Abidjan',
			'Europe/Berlin',
			'Asia/Calcutta',
			'Asia/Kolkata'
		]);
		expect(added[4]).toEqual({ id: 'Asia/Kolkata', label: 'Kolkata (India Time)', offset: 330 });
	});
});
