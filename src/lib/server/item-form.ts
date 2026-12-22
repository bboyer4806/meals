import { fail, isHttpError, type ActionFailure } from '@sveltejs/kit';
import { z } from 'zod';
import {
	itemNameProblem,
	setItemPhoto,
	setItemStock,
	updateItem,
	type ItemNameResult,
	type OnHand
} from './data/items.ts';
import { transaction } from './db/index.ts';
import { id, nameField, optionalText, parseForm, sentPhoto, type FormFailure } from './forms.ts';
import { discardPhoto, savePhoto } from './photos.ts';

// The Items page's edit sheet (design 7, Items and Item images): an item's name, notes, what's on
// hand and image, saved together.

const ACTION = 'item';

/** An amount on hand, 0 for none left, or null when it's left empty. */
const stockQuantity = z
	.string()
	.trim()
	.transform((text) => (text === '' ? null : Number(text)))
	.pipe(
		z
			.number('Enter an amount of 0 or more')
			.min(0, 'Enter an amount of 0 or more')
			.max(10_000, 'Enter a smaller amount')
			.nullable()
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
			stockQuantity,
			stockUnit: optionalText(20)
		})
	])
	.transform((sent): OnHand => {
		if (sent.alwaysHave) return { alwaysHave: true };
		const { stockQuantity: quantity, stockUnit: unit } = sent;
		return { alwaysHave: false, stock: quantity === null ? null : { quantity, unit } };
	});

const itemFields = z
	.object({
		id,
		name: nameField(80, 'a name'),
		notes: optionalText(200)
	})
	.and(onHandFields);

function failure(error: string): ActionFailure<FormFailure> {
	return fail(400, { action: ACTION, error });
}

/**
 * Saves the edit sheet's form: the item's name, notes and what's on hand, and a new image, its
 * removal, or neither (sentPhoto). Problems the person can fix come back as a failure, with
 * nothing changed.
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
	const { id: itemId, name, notes, ...onHand } = parsed.data;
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
			setItemStock(householdId, itemId, onHand);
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
