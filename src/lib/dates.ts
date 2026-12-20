import { isDate } from './menu.ts';

// Each time zone's formatter is built once and kept: building one takes far longer than using it,
// and pages that date every line they show, such as Items and History, reload often (Q11).
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function dateFormatter(timeZone: string): Intl.DateTimeFormat {
	let formatter = dateFormatters.get(timeZone);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat('en-US', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		});
		dateFormatters.set(timeZone, formatter);
	}
	return formatter;
}

/** The calendar date, as YYYY-MM-DD, of an instant in a time zone. */
export function dateIn(ms: number, timeZone: string): string {
	const parts = dateFormatter(timeZone).formatToParts(ms);
	const part = (type: Intl.DateTimeFormatPartTypes) => {
		const value = parts.find((p) => p.type === type)?.value;
		if (!value) throw new Error(`No ${type} in formatted date`);
		return value;
	};
	return `${part('year')}-${part('month')}-${part('day')}`;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * When a YYYY-MM-DD date starts in a time zone, in milliseconds since 1970: the first instant
 * whose date there is `date` or later. Usually midnight, but 1 a.m. where daylight time begins at
 * midnight. Found by halving the two days around midnight UTC, since every time zone's date
 * starts within a day of it.
 */
export function startOfDate(date: string, timeZone: string): number {
	if (!isDate(date)) throw new Error(`Not a date: ${date}`);
	const midnightUtc = Date.parse(`${date}T00:00:00Z`);
	// The date hasn't started at `before`, and has at `after`.
	let before = midnightUtc - DAY;
	let after = midnightUtc + DAY;
	while (after - before > 1) {
		const middle = Math.floor((before + after) / 2);
		// YYYY-MM-DD dates compare as text.
		if (dateIn(middle, timeZone) < date) before = middle;
		else after = middle;
	}
	return after;
}

// formatDateLabel's formatters are built once and kept too, one for each weekday length, with the
// year and without: Copy a dinner labels every past dinner it lists, and pages such as Items and
// Recipes label every line they show (MEA-144).
const labelFormatters = new Map<string, Intl.DateTimeFormat>();

function labelFormatter(weekday: 'short' | 'long', withYear: boolean): Intl.DateTimeFormat {
	const key = `${weekday} ${withYear}`;
	let formatter = labelFormatters.get(key);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat('en-US', {
			timeZone: 'UTC',
			weekday,
			month: 'short',
			day: 'numeric',
			year: withYear ? 'numeric' : undefined
		});
		labelFormatters.set(key, formatter);
	}
	return formatter;
}

/**
 * A YYYY-MM-DD date as a short label, such as "Sat, Oct 3". Given today's date, it adds the year
 * when the date is in another one ("Fri, Oct 3, 2025"), so a date from last year doesn't read as
 * one still to come. A long weekday spells the day out ("Saturday, Oct 3").
 */
export function formatDateLabel(
	date: string,
	{ today, weekday = 'short' }: { today?: string; weekday?: 'short' | 'long' } = {}
): string {
	const withYear = today !== undefined && date.slice(0, 4) !== today.slice(0, 4);
	return labelFormatter(weekday, withYear).format(new Date(`${date}T00:00:00Z`));
}

export function isValidTimeZone(timeZone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone });
		return true;
	} catch {
		return false;
	}
}

/**
 * A time zone by its canonical name, the one Node gives it: America/Chicago for america/chicago
 * and for US/Central. These are the names Intl.supportedValuesOf('timeZone') lists for the time
 * zone picker. Households' time zones are saved this way, so equivalent names share one date
 * formatter (section 5, MEA-272). Throws a RangeError for a name that isn't a time zone.
 */
export function canonicalTimeZone(timeZone: string): string {
	// Temporal keeps an alias as given, and a later Node's Intl may too, which dates.spec.ts
	// would catch.
	return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
}

/** A time zone as the time zone pickers offer it (6.1, MEA-308). */
export type TimeZoneOption = {
	/** Its name, such as America/New_York, which the picker sends. */
	id: string;
	/** What the picker shows, such as "New York (Eastern Time)". */
	label: string;
	/** Its standard offset, which orders the pickers (standardOffset). */
	offset: number;
};

/** The offset from UTC, in minutes, that a "longOffset" formatter gives at `ms`. */
function offsetAt(formatter: Intl.DateTimeFormat, ms: number): number {
	const name = formatter.formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value;
	const match = /^GMT(?:([+-])(\d\d):(\d\d))?$/.exec(name ?? '');
	if (!match) throw new Error(`Not an offset: ${name}`);
	const [, sign, hours, minutes] = match;
	if (!sign) return 0;
	return (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

/**
 * A time zone's standard offset from UTC in `now`'s year, in minutes, such as -300 for New York
 * and 345 for Kathmandu: the lower of its offsets on January 1 and July 1, as daylight saving
 * time adds to it in summer, north or south of the equator. It orders the time zone pickers, so
 * daylight saving time never reorders them (6.1, MEA-308).
 */
export function standardOffset(timeZone: string, now: number): number {
	const year = new Date(now).getUTCFullYear();
	const formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
	return Math.min(
		offsetAt(formatter, Date.UTC(year, 0, 1)),
		offsetAt(formatter, Date.UTC(year, 6, 1))
	);
}

// Places Node names by a former name, or with its words run together, and the names people know
// them by (MEA-308).
const PLACES: Record<string, string> = {
	'Africa/Asmera': 'Asmara',
	'America/Coral_Harbour': 'Atikokan',
	'America/Godthab': 'Nuuk',
	'Antarctica/DumontDUrville': 'Dumont d’Urville',
	'Asia/Calcutta': 'Kolkata',
	'Asia/Katmandu': 'Kathmandu',
	'Asia/Rangoon': 'Yangon',
	'Asia/Saigon': 'Ho Chi Minh City',
	'Atlantic/Faeroe': 'Faroe',
	'Europe/Kiev': 'Kyiv',
	'Pacific/Enderbury': 'Kanton',
	'Pacific/Ponape': 'Pohnpei',
	'Pacific/Truk': 'Chuuk'
};

/**
 * A time zone's English name at `now`, without "Standard" or the place Intl adds in parentheses,
 * so it's the same all year and for every place in it: "Central Time" for Central Standard Time
 * and for Central Time (Canada).
 */
function zoneName(timeZone: string, now: number): string {
	const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longGeneric' })
		.formatToParts(now)
		.find((part) => part.type === 'timeZoneName')?.value;
	if (!name) throw new Error(`No name for ${timeZone}`);
	return name.replace(' Standard Time', ' Time').replace(/ \(.+\)$/, '');
}

/**
 * How the time zone pickers show a time zone: its place, then the zone's name, such as "New York
 * (Eastern Time)" and "Knox, Indiana (Central Time)". A name for no place, such as UTC, shows as
 * it is (6.1, MEA-308).
 */
export function timeZoneLabel(timeZone: string, now: number): string {
	const [area, ...parts] = timeZone.split('/');
	if (parts.length === 0 || area === 'Etc') return timeZone;
	const place = PLACES[timeZone] ?? parts.reverse().join(', ').replaceAll('_', ' ');
	return `${place} (${zoneName(timeZone, now)})`;
}

function timeZoneOption(id: string, now: number): TimeZoneOption {
	return { id, label: timeZoneLabel(id, now), offset: standardOffset(id, now) };
}

const placeOrder = new Intl.Collator('en');

/** West to east by standard offset, then alphabetically by place, which starts each label. */
function compareTimeZones(a: TimeZoneOption, b: TimeZoneOption): number {
	return a.offset - b.offset || placeOrder.compare(a.label, b.label);
}

/** `timeZones` as the time zone pickers offer them, in order (6.1, MEA-308). */
export function orderTimeZones(timeZones: string[], now: number): TimeZoneOption[] {
	return timeZones.map((id) => timeZoneOption(id, now)).sort(compareTimeZones);
}

// The time zone pickers' list and the year it's for. It takes a while to build, with formatters
// for over 400 time zones, and only a new year can change it.
let pickerList: { year: number; options: TimeZoneOption[] } | undefined;

/**
 * Every time zone Node lists, as the time zone pickers offer them, in order. Pages build it on the
 * server and send it, so the labels don't change with a browser that names a few zones otherwise
 * (6.1, MEA-308).
 */
export function timeZoneOptions(now: number): TimeZoneOption[] {
	const year = new Date(now).getUTCFullYear();
	if (pickerList?.year !== year) {
		pickerList = { year, options: orderTimeZones(Intl.supportedValuesOf('timeZone'), now) };
	}
	return pickerList.options;
}

/**
 * The pickers' `options`, with `timeZone` in its place when they don't have it, such as UTC or a
 * name a browser gives a time zone that Node lists by another, so it stays selectable (6.1,
 * MEA-308).
 */
export function withTimeZone(
	options: TimeZoneOption[],
	timeZone: string,
	now: number
): TimeZoneOption[] {
	if (options.some((option) => option.id === timeZone)) return options;
	return [...options, timeZoneOption(timeZone, now)].sort(compareTimeZones);
}
