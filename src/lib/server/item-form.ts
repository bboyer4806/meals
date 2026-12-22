import { fail, isHttpError, type ActionFailure } from '@sveltejs/kit';
import { z } from 'zod';
import type { OnHand, Stock } from '../stock.ts';
import {
	itemNameProblem,
	setAlwaysHave,
	setItemPhoto,
	setItemStock,
	toStock,
	updateItem,
	type ItemNameResult
} from './data/items.ts';
import { transaction } from './db/index.ts';
import { id, nameField, optionalText, parseForm, sentPhoto, type FormFailure } from './forms.ts';
import { discardPhoto, savePhoto } from './photos.ts';

// The Items page's edit sheet (design 7, Items and Item images): an item's name, notes, what's on
// hand and image, saved together.

const ACTION = 'item';

/** An amount on hand, 0 for none left, or null when it's left empty. */
const amount = z
	.string()
	.trim()
	.transform((text) => (text === '' ? null : Number(text)))
	.pipe(
		z.number('Enter an amount of 0 or more').min(0, 'Enter an amount of 0 or more').nullable()
	);

/**
 * What's on hand (design 6.20). The sheet sends Always have, or an amount and its unit, so a form
 * with neither is refused rather than read as not counted. Without an amount the item isn't
 * counted, whatever unit is beside it.
 */
const onHandFields = z
	.discriminatedUnion('alwaysHave', [
		z.object({ alwaysHave: z.literal('on') }),
		z.object({
			alwaysHave: z.undefined().optional(),
			stockQuantity: amount,
			stockUnit: optionalText(20)
		})
	])
	.transform((sent): OnHand => {
		if (sent.alwaysHave) return { alwaysHave: true, stock: null };
		return { alwaysHave: false, stock: toStock(sent.stockQuantity, sent.stockUnit) };
	});

/**
 * What was on hand as the sheet opened, which tells what was changed in it (6.20, MEA-330). Only a
 * page left open since before the sheet sent it leaves it out.
 */
const openedFields = z
	.object({
		openedAlwaysHave: z.enum(['on', ''], 'This page is out of date. Reload it, then save again.'),
		openedStockQuantity: amount,
		openedStockUnit: optionalText(20)
	})
	.transform((sent): { opened: OnHand } => ({
		opened: {
			alwaysHave: sent.openedAlwaysHave === 'on',
			stock: toStock(sent.openedStockQuantity, sent.openedStockUnit)
		}
	}));

const itemFields = z
	.object({
		id,
		name: nameField(80, 'a name'),
		notes: optionalText(200)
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
 * Saves the edit sheet's form: the item's name and notes, what's on hand where it was changed in
 * the sheet, and a new image, its removal, or neither (sentPhoto). Problems the person can fix come
 * back as a failure, with nothing changed.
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
	const { id: itemId, name, notes, alwaysHave, stock, opened } = parsed.data;
	// Groceries received since the sheet opened may have changed the amount, so it's saved only when
	// the person changed it or its unit (6.20, MEA-330). They may also have taken it past the most
	// that can be typed, which is fine to leave there.
	const changesStock = !alwaysHave && !sameStock(stock, opened.stock);
	if (changesStock && (stock?.quantity ?? 0) > 10_000) return failure('Enter a smaller amount');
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
			if (alwaysHave !== opened.alwaysHave) setAlwaysHave(householdId, itemId, alwaysHave);
			if (changesStock) setItemStock(householdId, itemId, stock);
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
