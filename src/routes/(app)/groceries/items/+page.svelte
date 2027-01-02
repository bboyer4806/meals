<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { afterNavigate } from '$app/navigation';
	import ConfirmButton from '#lib/components/ConfirmButton.svelte';
	import ConversionForm from '#lib/components/ConversionForm.svelte';
	import ItemImage, { type ImageChoice } from '#lib/components/ItemImage.svelte';
	import ItemThumb from '#lib/components/ItemThumb.svelte';
	import Sheet from '#lib/components/Sheet.svelte';
	import SearchBox from '#lib/components/SearchBox.svelte';
	import { formatDateLabel } from '#lib/dates.ts';
	import { NO_PLACE, PLACES, PLACE_LABELS, type Place } from '#lib/places.ts';
	import { answerUnits, showConversion, showOnHand, showWaiting } from '#lib/stock.ts';
	import { keepFocus, keepPage, problemIn } from '#lib/submit.ts';

	let { data, form } = $props();

	type Item = (typeof data.items)[number];

	let editing = $state<Item | null>(null);
	let open = $state(false);
	// Rebuilt every time the sheet opens, so edits abandoned last time don't come back.
	let editKey = $state(0);
	let sheetError = $state('');
	/** Where it's kept as picked in the sheet, or null until a place is picked. */
	let pickedPlace = $state<Place | null>(null);
	let alwaysHave = $state(false);
	/** What's on hand's unit as typed in the sheet, or null until it's typed. */
	let typedUnit = $state<string | null>(null);
	let image = $state<ImageChoice>({ kind: 'keep' });
	let preparingImage = $state(false);
	let conversionError = $state('');

	/**
	 * The unit the sheet has for the item's minimum, until one is typed: its own, or while it has no
	 * minimum, what's on hand's, as an amount without a unit would be a count (design 6.20).
	 */
	const minimumUnit = $derived(
		editing?.minimum ? editing.minimum.unit : (typedUnit ?? editing?.stock?.unit ?? null)
	);

	function edit(item: Item) {
		editing = item;
		editKey += 1;
		sheetError = '';
		pickedPlace = null;
		alwaysHave = item.alwaysHave;
		typedUnit = null;
		image = { kind: 'keep' };
		preparingImage = false;
		conversionError = '';
		open = true;
	}

	const find = (id: number | null) =>
		[...data.items, ...data.moreItems].find((item) => item.id === id);

	// A link to one item, such as from Reports, opens its sheet (design 7, Items). Only when the
	// page is opened: a save or a reload of its data leaves the sheet as it is.
	afterNavigate(() => {
		const item = find(data.openedId);
		if (item) edit(item);
	});

	const submitSheet: SubmitFunction = ({ action, formData, cancel }) => {
		// Save sends the image with the rest of the sheet. Archive and Restore leave it as it is.
		if (action.search === '?/update') {
			if (preparingImage) return cancel();
			if (image.kind === 'new') {
				formData.set('photo', image.photo, 'photo.jpg');
				formData.set('thumb', image.thumb, 'thumb.jpg');
			} else if (image.kind === 'remove') {
				formData.set('removePhoto', '1');
			}
		}
		return async ({ result, update }) => {
			// The sheet stays open with what was typed and picked (MEA-111).
			const problem = problemIn(result);
			if (problem !== null) {
				sheetError = problem;
				return;
			}
			// Landing on the action's address would drop ?q= and ?archived= and show every active
			// item instead (design 7, Items; MEA-131).
			await update({ navigate: false, reset: false });
			if (result.type === 'success') open = false;
		};
	};

	/**
	 * Shows the open sheet's item as it is after a change to its conversions, which can change what's
	 * on hand (design 6.20). What was typed in the sheet stays. It closes if someone archived the item.
	 */
	function refreshSheet() {
		const item = find(editing!.id);
		if (item) editing = item;
		else open = false;
	}

	const removeConversion: SubmitFunction = () => {
		return async ({ update }) => {
			conversionError = '';
			await update({ navigate: false });
			refreshSheet();
		};
	};

	// What Meals asks about the items listed, while an amount waits for a conversion (design 6.20).
	const questions = $derived(
		data.items.flatMap((item) => (item.question ? [{ item, question: item.question }] : []))
	);

	const answerId = (itemId: number) => `answer-${itemId}`;
	const rowId = (itemId: number) => `item-${itemId}`;

	/**
	 * What gets focus once an item's question is answered: the next question, or after the last, the
	 * item in the list (MEA-167).
	 */
	function afterAnswer(itemId: number): string {
		const [next] = questions;
		return next ? `${answerId(next.item.id)}-equalsQuantity` : rowId(itemId);
	}

	const noMatches = $derived(`No items${data.search ? ` matching “${data.search}”` : ''}.`);

	// What the search box says each search found (MEA-171), More items included.
	const count = $derived(data.items.length + data.moreItems.length);
	const results = $derived(count === 0 ? noMatches : `${count} ${count === 1 ? 'item' : 'items'}`);

	/**
	 * The item's store, and when and where it was last bought, for the line under its name, or ''
	 * for neither, which leaves the line out (design 7, Items).
	 */
	function storeLine(item: Item): string {
		const parts: string[] = [];
		if (item.defaultStoreName !== null) {
			const archived = item.defaultStoreArchivedAt !== null ? ' (archived)' : '';
			parts.push(`${item.defaultStoreName}${archived}`);
		}
		if (item.lastBoughtDate !== null) {
			const date = formatDateLabel(item.lastBoughtDate, { today: data.today });
			const at = item.lastBoughtStoreName ? ` at ${item.lastBoughtStoreName}` : '';
			parts.push(`${parts.length === 0 ? 'Last' : 'last'} bought ${date}${at}`);
		}
		return parts.join(' · ');
	}
</script>

<svelte:head>
	<title>Items · Meals</title>
</svelte:head>

<a class="link-tap back" href="/groceries">‹ Groceries</a>

<h1>{data.archived ? 'Archived items' : 'Items'}</h1>
<p class="muted">
	Every item you can add, including common groceries. An item's store is the one it was last
	ordered or bought from.
</p>

<form method="GET" class="row search" data-sveltekit-replacestate data-sveltekit-reset="false">
	{#if data.archived}<input type="hidden" name="archived" value="1" />{/if}
	<SearchBox label="Search items" value={data.search} {results} />
</form>

<p>
	{#if data.archived}
		<a class="link-tap" href="/groceries/items">Show active items</a>
	{:else}
		<a class="link-tap" href="/groceries/items?archived=1">Show archived items</a>
	{/if}
</p>

<!-- What answering made of the item, always there as the Household page's statuses are (MEA-172). -->
<p role="status">{#key form}{form?.action === 'answer' ? form.message : ''}{/key}</p>
{#if questions.length > 0}
	<section class="card">
		<h2>How do these convert?</h2>
		<p class="muted">
			Say how the units convert, and Meals makes the change that's waiting. Change any part, such as
			to 1 cup = 4.25 oz.
		</p>
		<ul class="list questions">
			{#each questions as { item, question } (`${item.id} ${question.unit}`)}
				<li>
					<p><strong>{item.name}</strong> {showOnHand(item)}, {showWaiting(question)}</p>
					<ConversionForm
						id={answerId(item.id)}
						label="Conversion for {item.name}"
						action="?/answer"
						button="Save"
						itemId={item.id}
						itemName={item.name}
						units={answerUnits(question, item.stock?.unit ?? null)}
						focusNext={() => afterAnswer(item.id)}
					/>
				</li>
			{/each}
		</ul>
	</section>
{/if}

{#if count === 0}
	<p class="muted">{noMatches}</p>
{/if}
{#if data.items.length > 0}
	<ul class="list card">
		{@render rows(data.items)}
	</ul>
{/if}
<!-- The standard items the household hasn't used or changed, folded whenever the page opens
     (design 7, Items). -->
{#if data.moreItems.length > 0}
	<details class="card more">
		<summary><h2>More items</h2></summary>
		<ul class="list">
			{@render rows(data.moreItems)}
		</ul>
	</details>
{/if}

{#snippet rows(items: Item[])}
	{#each items as item (item.id)}
		{@const store = storeLine(item)}
		<li>
			<button class="item" id={rowId(item.id)} onclick={() => edit(item)}>
				<ItemThumb photoKey={item.photoKey} size={48} />
				<span class="text">
					<span class="name">{item.name}</span>
					{#if !item.unusedStandard}<span class="amount">{showOnHand(item)}</span>{/if}
					{#if item.notes}<span class="muted small">{item.notes}</span>{/if}
					{#if store}<span class="muted small">{store}</span>{/if}
				</span>
			</button>
		</li>
	{/each}
{/snippet}

<Sheet bind:open title={editing?.name ?? ''}>
	{#if editing}
		{#key editKey}
			<ItemImage savedKey={editing.photoKey} bind:choice={image} bind:busy={preparingImage} />
			<form
				method="POST"
				action="?/update"
				enctype="multipart/form-data"
				use:enhance={submitSheet}
			>
				{#if sheetError}<p class="error" role="alert">{sheetError}</p>{/if}
				<input type="hidden" name="id" value={editing.id} />
				<!-- The place, what's on hand and the minimum as the sheet opened, so Save changes them only
				     where they were changed here, and keeps a place someone saved (design 6.21) and
				     groceries received since (6.20, MEA-330). -->
				<input type="hidden" name="openedPlace" value={editing.place ?? ''} />
				<input type="hidden" name="openedAlwaysHave" value={editing.alwaysHave ? 'on' : ''} />
				<input type="hidden" name="openedStockQuantity" value={editing.stock?.quantity ?? ''} />
				<input type="hidden" name="openedStockUnit" value={editing.stock?.unit ?? ''} />
				<input
					type="hidden"
					name="openedMinimumQuantity"
					value={editing.minimum?.quantity ?? ''}
				/>
				<input type="hidden" name="openedMinimumUnit" value={editing.minimum?.unit ?? ''} />
				<div class="field">
					<label for="item-name">Name</label>
					<input id="item-name" name="name" required maxlength="80" value={editing.name} />
				</div>
				<div class="field">
					<label for="item-notes">Notes</label>
					<input
						id="item-notes"
						name="notes"
						maxlength="200"
						placeholder="Brand, size"
						value={editing.notes ?? ''}
					/>
				</div>
				<div class="field">
					<label for="item-place">Kept in</label>
					<select
						id="item-place"
						name="place"
						bind:value={
							() => pickedPlace ?? editing?.place ?? '', (picked) => (pickedPlace = picked || null)
						}
					>
						<!-- Not a choice once the item has a place (design 6.21). -->
						{#if editing.place === null}<option value="">{NO_PLACE}</option>{/if}
						{#each PLACES as place (place)}
							<option value={place}>{PLACE_LABELS[place]}</option>
						{/each}
					</select>
				</div>
				<div class="field">
					<label class="checkbox">
						<input
							type="checkbox"
							name="alwaysHave"
							bind:checked={alwaysHave}
							aria-describedby="always-have-help"
						/>
						Always have
					</label>
					<p class="muted small help" id="always-have-help">
						Never counted or asked about, like water or salt.
					</p>
				</div>
				<!-- While Always have is checked, the amounts aren't shown or sent, and what's typed in
				     them is kept for when it's unchecked (design 6.20). Receiving groceries can take the
				     amount on hand past the most that can be typed, and it can stay there (MEA-330). As
				     default values, they follow a change a conversion added below makes, unless something was
				     typed (MEA-331). -->
				<fieldset disabled={alwaysHave} hidden={alwaysHave}>
					<div class="row field">
						<div class="grow">
							<label for="item-stock">On hand</label>
							<input
								id="item-stock"
								name="stockQuantity"
								type="number"
								inputmode="decimal"
								step="any"
								min="0"
								max={Math.max(10_000, editing.stock?.quantity ?? 0)}
								placeholder="Not counted"
								defaultValue={editing.stock?.quantity ?? ''}
							/>
						</div>
						<div class="grow">
							<label for="item-unit">Unit</label>
							<input
								id="item-unit"
								name="stockUnit"
								maxlength="20"
								defaultValue={editing.stock?.unit ?? ''}
								oninput={(event) => (typedUnit = event.currentTarget.value)}
							/>
						</div>
					</div>
					{#if editing.question}
						<p class="muted small field">
							{showWaiting(editing.question)} once you say how it converts. Changing what's on hand
							here drops that.
						</p>
					{/if}
					<div class="field">
						<div class="row">
							<div class="grow">
								<label for="item-minimum">Minimum</label>
								<input
									id="item-minimum"
									name="minimumQuantity"
									type="number"
									inputmode="decimal"
									step="any"
									min="0"
									max="10000"
									placeholder="No minimum"
									aria-describedby="minimum-help"
									defaultValue={editing.minimum?.quantity ?? ''}
								/>
							</div>
							<div class="grow">
								<label for="item-minimum-unit">Unit</label>
								<input
									id="item-minimum-unit"
									name="minimumUnit"
									aria-label="Minimum unit"
									maxlength="20"
									defaultValue={minimumUnit ?? ''}
								/>
							</div>
						</div>
						<p class="muted small help" id="minimum-help">
							The least to keep on hand. When there's less, What you'll need on Groceries says how
							much to buy.
						</p>
					</div>
				</fieldset>
				<div class="row">
					<button class="primary" disabled={preparingImage}>Save</button>
					{#if editing.archivedAt === null}
						<ConfirmButton
							label="Archive"
							message={`Archive ${editing.name}? It won't be suggested anymore, but it stays in history.`}
							confirmLabel="Archive"
							formaction="?/archive"
						/>
					{:else}
						<button formaction="?/restore">Restore</button>
					{/if}
				</div>
			</form>
			<!-- Each is added and removed by itself, apart from Save (design 6.20). -->
			<section class="conversions" hidden={alwaysHave}>
				<h3>Conversions</h3>
				<p class="muted small help">
					How its units convert, such as 1 cup = 4.25 oz. Leave out a unit to count the item, as in
					1 onion = 1 cup.
				</p>
				{#if conversionError}<p class="error" role="alert">{conversionError}</p>{/if}
				<ul class="list">
					{#each editing.conversions as conversion (conversion.id)}
						{@const shown = showConversion(conversion, editing.name)}
						<li class="row">
							<span class="grow">{shown}</span>
							<form
								method="POST"
								action="?/removeConversion"
								use:enhance={keepFocus(
									keepPage((problem) => (conversionError = problem), removeConversion),
									() => 'conversion-save'
								)}
							>
								<input type="hidden" name="id" value={conversion.id} />
								<button class="quiet" aria-label="Remove {shown}">Remove</button>
							</form>
						</li>
					{/each}
				</ul>
				<ConversionForm
					id="conversion"
					label="Add a conversion"
					action="?/addConversion"
					button="Add"
					itemId={editing.id}
					itemName={editing.name}
					onsaved={refreshSheet}
				/>
			</section>
		{/key}
	{/if}
</Sheet>

<style>
	.back {
		font-weight: 700;
	}

	.search {
		margin-bottom: 0.5rem;
	}

	.list.card,
	.more .list {
		padding: 0 1rem;
	}

	/* Apart from the list above it, which .list leaves without a margin, and its rows line up with
	   the list's. */
	.more {
		margin-top: 1rem;
		padding: 0;
	}

	/* The arrow, then the heading. It covers the card's top, so a tap or click anywhere on it
	   opens or closes the section, as an older release's header on What's new does (MEA-304). */
	summary {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
		padding: 0.5rem 1rem;
		/* The card's corners, inside its border, for the focus ring. */
		border-radius: calc(var(--radius) - 1px);
		cursor: pointer;
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	/* Turns down while the section is open. Screen readers hear whether it's open from its
	   header instead. */
	summary::before {
		content: '▸' / '';
		color: var(--muted);
		transition: transform 0.15s;
	}

	details[open] > summary::before {
		transform: rotate(90deg);
	}

	summary h2 {
		margin: 0;
	}

	.questions > li {
		padding: 1rem 0;
	}

	.questions > li:last-child {
		padding-bottom: 0;
	}

	.questions p {
		margin-bottom: 0.5rem;
	}

	.item {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: flex-start;
		gap: 0.75rem;
		text-align: left;
		background: none;
		border: none;
		padding: 0.25rem 0;
		font-weight: 400;
	}

	/* The name and what's on hand, then the notes and the store each on a line of their own, as on
	   the Grocery list. */
	.text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: 0.5rem;
	}

	.name {
		font-weight: 700;
	}

	.amount {
		color: var(--muted);
	}

	.small {
		flex-basis: 100%;
		font-size: 0.9rem;
	}

	/* A whole line to tap, with its help under it. */
	.checkbox {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--tap);
		margin: 0;
	}

	.checkbox input {
		flex: none;
		width: 1.4rem;
		height: 1.4rem;
		min-height: 0;
		margin: 0;
		padding: 0;
		accent-color: var(--accent);
	}

	.help {
		margin: 0;
	}

	/* Fields leave no room under them, as the checkbox's line does. */
	.row + .help {
		margin-top: 0.25rem;
	}

	fieldset {
		border: none;
		margin: 0;
		padding: 0;
		min-width: 0;
	}

	.conversions {
		margin-top: 1rem;
		padding-top: 1rem;
		border-top: 1px solid var(--border);
	}

	.conversions .list {
		margin: 0.5rem 0;
	}
</style>
