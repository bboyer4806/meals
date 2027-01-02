import { fail, isHttpError, type ActionFailure } from '@sveltejs/kit';
import { z } from 'zod';
import { PLACES } from '../places.ts';
import type { OnHand, Stock } from '../stock.ts';
import {
	itemNameProblem,
	setAlwaysHave,
	setItemMinimum,
	setItemPhoto,
	setItemPlace,
	setItemStock,
	toStock,
	updateItem,
	type ItemNameResult
} from './data/items.ts';
import { transaction } from './db/index.ts';
import { id, nameField, optionalText, parseForm, sentPhoto, type FormFailure } from './forms.ts';
import { discardPhoto, savePhoto } from './photos.ts';

// The Items page's edit sheet (design 7, Items and Item images): an item's name, notes, place,
// what's on hand, minimum and image, saved together.

const ACTION = 'item';

/** For a page left open since before the sheet sent all it does now. */
const OUT_OF_DATE = 'This page is out of date. Reload it, then save again.';

/** An amount within `range`, or null when it's left empty. */
function amountIn(range: z.ZodNumber) {
	return z
		.string(OUT_OF_DATE)
		.trim()
		.transform((text) => (text === '' ? null : Number(text)))
		.pipe(range.nullable());
}

const NOT_AN_AMOUNT = 'Enter an amount of 0 or more';
/** An amount on hand, 0 for none left. */
const amount = amountIn(z.number(NOT_AN_AMOUNT).min(0, NOT_AN_AMOUNT));

const NOT_A_MINIMUM = 'Enter a minimum above 0, or leave it empty';
/** The least to keep on hand. */
const minimumAmount = amountIn(
	z.number(NOT_A_MINIMUM).positive(NOT_A_MINIMUM).max(10_000, 'Enter a smaller minimum')
);

/** Where it's kept, empty for no place yet (6.21). */
const placeField = z.enum([...PLACES, ''], OUT_OF_DATE);

/** What's on hand of an item and the least to keep, as the sheet shows them. */
type Shown = OnHand & { minimum: Stock | null };

/**
 * What's on hand and the minimum (design 6.20). The sheet sends Always have, or an amount and its
 * unit for each, so a form with neither is refused rather than read as not counted. Without an
 * amount the item isn't counted, or has no minimum, whatever unit is beside it.
 */
const onHandFields = z
	.discriminatedUnion('alwaysHave', [
		z.object({ alwaysHave: z.literal('on') }),
		z.object({
			alwaysHave: z.undefined().optional(),
			stockQuantity: amount,
			stockUnit: optionalText(20),
			minimumQuantity: minimumAmount,
			minimumUnit: optionalText(20)
		})
	])
	.transform((sent): Shown => {
		if (sent.alwaysHave) return { alwaysHave: true, stock: null, minimum: null };
		return {
			alwaysHave: false,
			stock: toStock(sent.stockQuantity, sent.stockUnit),
			minimum: toStock(sent.minimumQuantity, sent.minimumUnit)
		};
	});

/** What the sheet showed as it opened, which tells what was changed in it (6.20, MEA-330). */
const openedFields = z
	.object({
		openedAlwaysHave: z.enum(['on', ''], OUT_OF_DATE),
		openedStockQuantity: amount,
		openedStockUnit: optionalText(20),
		openedMinimumQuantity: minimumAmount,
		openedMinimumUnit: optionalText(20)
	})
	.transform((sent): { opened: Shown } => ({
		opened: {
			alwaysHave: sent.openedAlwaysHave === 'on',
			stock: toStock(sent.openedStockQuantity, sent.openedStockUnit),
			minimum: toStock(sent.openedMinimumQuantity, sent.openedMinimumUnit)
		}
	}));

const itemFields = z
	.object({
		id,
		name: nameField(80, 'a name'),
		notes: optionalText(200),
		place: placeField,
		openedPlace: placeField
	})
	.and(onHandFields)
	.and(openedFields);

function sameStock(a: Stock | null, b: Stock | null): boolean {
	return a?.quantity === b?.quantity && a?.unit === b?.unit;
}

function failure(error: string): ActionFailure<FormFailure> {
	return fail(400, { action: ACTION, error });
}

/**
 * Saves the edit sheet's form: the item's name and notes, its place, what's on hand and the minimum
 * where they were changed in the sheet, and a new image, its removal, or neither (sentPhoto).
 * Problems the person can fix come back as a failure, with nothing changed.
 *
 * A new image is stored before the item changes, so an image the server refuses changes nothing,
 * and its files are deleted again if the item isn't saved. The image it replaces, or the one
 * removed, is deleted once the item no longer points at it.
 */
export async function saveItem(
	householdId: number,
	formData: FormData
): Promise<{ action: string } | ActionFailure<FormFailure>> {
	const parsed = parseForm(itemFields, formData, ACTION);
	if ('failure' in parsed) return parsed.failure;
	const { id: itemId, name, notes, alwaysHave, stock, minimum, opened } = parsed.data;
	const { place, openedPlace } = parsed.data;
	// Groceries received since the sheet opened may have changed the amount, so it's saved only when
	// the person changed it or its unit (6.20, MEA-330). They may also have taken it past the most
	// that can be typed, which is fine to leave there.
	const changesStock = !alwaysHave && !sameStock(stock, opened.stock);
	if (changesStock && (stock?.quantity ?? 0) > 10_000) return failure('Enter a smaller amount');
	const changesMinimum = !alwaysHave && !sameStock(minimum, opened.minimum);
	const sent = sentPhoto(formData);
	if (sent === undefined) return failure("The image couldn't be uploaded. Choose it again.");

	let photoKey: string | null = null;
	if (sent.photo) {
		try {
			photoKey = await savePhoto(sent.photo.photo, sent.photo.thumb);
		} catch (e) {
			// Not a JPEG, or too large.
			if (isHttpError(e, 400)) return failure(e.body.message);
			throw e;
		}
	}

	let saved: { result: ItemNameResult; previousKey: string | null };
	try {
		saved = transaction(() => {
			const result = updateItem(householdId, itemId, { name, notes });
			if (result.kind === 'taken') return { result, previousKey: null };
			// A place saved since the sheet opened stays, and none is ever cleared (6.21).
			if (place !== '' && place !== openedPlace) setItemPlace(householdId, itemId, place);
			if (alwaysHave !== opened.alwaysHave) setAlwaysHave(householdId, itemId, alwaysHave);
			if (changesStock) setItemStock(householdId, itemId, stock);
			if (changesMinimum) setItemMinimum(householdId, itemId, minimum);
			const changesImage = photoKey !== null || sent.removePhoto;
			const previousKey = changesImage ? setItemPhoto(householdId, itemId, photoKey) : null;
			return { result, previousKey };
		});
	} catch (e) {
		if (photoKey !== null) discardPhoto(photoKey);
		throw e;
	}

	if (saved.result.kind === 'taken') {
		if (photoKey !== null) discardPhoto(photoKey);
		return failure(itemNameProblem(name, saved.result.archived));
	}
	if (saved.previousKey !== null) discardPhoto(saved.previousKey);
	return { action: ACTION };
}
