<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { beforeNavigate, refreshAll } from '$app/navigation';
	import { returnOnClick, returnTo } from '../return-to.ts';
	import type {
		RecipeFailure,
		RecipeField,
		RecipeFormValues,
		RecipeRow
	} from '../server/recipe-form.ts';
	import RecipeIngredients, { blankIngredient, type EditorRow } from './RecipeIngredients.svelte';
	import RecipePhoto, { type PhotoChoice } from './RecipePhoto.svelte';
	import RecipeTags from './RecipeTags.svelte';

	// The recipe editor (design 7, Edit recipe) for a new recipe and a saved one. Every field is
	// bound to state here, copied once from the page's data and never re-read from it, so what's
	// typed survives a failed save and the data reloading when someone comes back to the tab
	// (Q11). (A field with value={...} instead could be set back to that value whenever the page
	// updates around it.) Only Import from a link changes them from outside, through fill, and
	// reads them, through current.
	let {
		values,
		photoKey,
		tags,
		items,
		cancelHref
	}: {
		/** Where the fields start. */
		values: RecipeFormValues;
		/** The saved photo, if any. */
		photoKey: string | null;
		/** The household's tags, suggested in the tags field. */
		tags: string[];
		/** The item catalog, suggested in each ingredient's item field. */
		items: { id: number; name: string; timesAdded: number }[];
		/** Where Cancel returns to: the recipe, or Recipes for a new one. */
		cancelHref: string;
	} = $props();

	const { rows: initialRows, tags: initialTags, ...initial } = untrack(() => values);
	// Number fields put numbers back in here; the form sends the fields' text either way.
	let fields = $state<Record<keyof typeof initial, string | number | null>>(initial);
	let tagText = $state(initialTags);

	// A recipe without ingredients, such as a new one, starts with an empty row to type in.
	function editorRows(from: RecipeRow[]): EditorRow[] {
		return from.length === 0
			? [blankIngredient(1)]
			: from.map((row, index) => ({ ...row, key: index + 1 }));
	}
	let rows = $state(editorRows(initialRows));
	let photo = $state<PhotoChoice>({ kind: 'keep' });
	let preparingPhoto = $state(false);

	// What Import from a link replaces (design 7): everything but the photo, tags and notes.
	// Number fields hold numbers once typed in, so everything is compared as text. As on the
	// server, blank ingredient rows are left out and each ingredient carries the heading above
	// it, so a blank row or an empty heading alone changes nothing.
	function recipeText(): string {
		const { notes: _, ...replaced } = fields;
		const text = Object.values(replaced).map((value) => String(value ?? ''));
		const ingredients: string[][] = [];
		let section = '';
		for (const row of rows) {
			if (row.kind === 'section') {
				section = row.heading.trim();
				continue;
			}
			const cells = [row.amount, row.unit, row.item, row.prepNote].map((cell) => cell.trim());
			if (cells.some((cell) => cell !== '')) ingredients.push([section, ...cells]);
		}
		return JSON.stringify([text, ingredients]);
	}
	const recipeTextAtStart = recipeText();

	// What saving would keep, to ask before leaving with it unsaved: the recipe text, and the
	// notes, tags and photo an import leaves as they are.
	function typed(): string {
		return JSON.stringify([recipeText(), String(fields.notes ?? ''), tagText, photo.kind]);
	}
	const typedAtStart = typed();
	// Set once the recipe is saved or the person agreed to drop it, so leaving doesn't ask.
	let done = false;
	const LEAVE = 'Leave without saving? What you typed will be lost.';

	// Saving needs the page's script (the rows are sent as one field), so Save waits for it.
	let ready = $state(false);
	onMount(() => (ready = true));

	// A save or a restore on its way. Each stays busy until its recipe opens, so it can't be sent
	// twice.
	let saving = $state(false);
	let restoring = $state(false);
	// The navigation the person chose meanwhile. The save or restore then leaves them there.
	let leftWhileBusy: Promise<void> | null = null;
	// Set for the editor's own navigation to the recipe.
	let finishing = false;

	beforeNavigate((navigation) => {
		if (finishing) return;
		if (!done && typed() !== typedAtStart) {
			// Closing the tab or leaving the site: the browser asks.
			if (navigation.type === 'leave') return navigation.cancel();
			const question = saving
				? "The recipe is still saving. Leave anyway? If it doesn't save, what you typed will be lost."
				: LEAVE;
			if (!confirm(question)) return navigation.cancel();
		}
		if (saving || restoring) leftWhileBusy = navigation.complete;
	});

	/** After a save or a restore went through: on to the recipe, unless the person left. */
	async function finish(to: string) {
		done = true;
		if (leftWhileBusy) {
			// Once they're there, it shows what changed.
			await leftWhileBusy.catch(() => {});
			await refreshAll();
			return;
		}
		finishing = true;
		// Without a Back step, so Back from the recipe doesn't open the editor again (MEA-156).
		await returnTo(to, { refreshAll: true });
	}

	// Restoring the other recipe drops this one, so it asks before anything changes.
	const restore: SubmitFunction = ({ cancel }) => {
		if (restoring) return cancel();
		if (typed() !== typedAtStart && !confirm(LEAVE)) return cancel();
		done = true;
		restoring = true;
		return async ({ result, update }) => {
			if (result.type === 'redirect') return finish(result.location);
			restoring = false;
			await update();
		};
	};

	// The last failed save's problems (MEA-207). One that isn't about one field shows above the
	// form. Each field's shows beside it, and an ingredient row's stay with the row as it moves.
	// They all stay until the next save, or until an import fills in the editor.
	let problem = $state<RecipeFailure | null>(null);
	let problemElement = $state<HTMLElement>();
	let formElement: HTMLFormElement;
	const fieldProblems = $derived(problem?.fields ?? {});

	/** Shows a failed save's problems, each row's with the row it was sent as. */
	function setProblems(failure: RecipeFailure, sent: EditorRow[]) {
		problem = failure;
		for (const { row, field, message } of failure.rows ?? []) {
			const target = sent[row];
			if (target) target.problems = { ...target.problems, [field]: message };
		}
	}


	/** Shows a failed save's problems, and focuses the first one on the page. */
	async function show(failure: RecipeFailure, sent: EditorRow[]) {
		setProblems(failure, sent);
		await tick();
		if (failure.error !== undefined) {
			problemElement?.focus();
			return;
		}
		const field = formElement.querySelector<HTMLElement>('[aria-invalid="true"]');
		if (!field) return;
		field.focus();
		// The last of what describes the field is under it: its problem, or for Tags the help under
		// that. The page scrolls to show that above the bar too, so the problem shows whole however
		// many lines it takes (MEA-299).
		const described = field.getAttribute('aria-describedby')!.split(' ').at(-1)!;
		showAboveBar(field, document.getElementById(described)!);
	}

	/** Marks a field invalid and described by its problem, when it has one. */
	function problemAttributes(field: RecipeField) {
		if (fieldProblems[field] === undefined) return {};
		return { 'aria-invalid': true, 'aria-describedby': `${field}-problem` };
	}

	const REPLACE = "Replace what you typed with the page's recipe? The photo, tags and notes stay.";

	/**
	 * Asks before fill replaces anything typed or changed since the editor started, an earlier
	 * import included. True when nothing would be replaced or the person agreed.
	 */
	export function confirmFill(): boolean {
		return recipeText() === recipeTextAtStart || confirm(REPLACE);
	}

	/**
	 * The editor's fields and rows as they are now, unsaved changes included, as text: what Import
	 * from a link on Edit recipe compares the page's recipe with (design 7; MEA-264). The rows are
	 * in order, with headings and blank rows, as fill takes them back.
	 */
	export function current(): RecipeFormValues {
		const text = Object.fromEntries(
			Object.entries(fields).map(([field, value]) => [field, String(value ?? '')])
		) as Record<keyof typeof initial, string>;
		const typedRows: RecipeRow[] = rows.map(({ key: _, problems: __, ...row }) => row);
		return { ...text, tags: tagText, rows: typedRows };
	}

	/**
	 * Fills in a recipe from Import from a link (design 7): every field but the tags and notes, and
	 * the ingredient rows, as New recipe's import fills them in or as Edit recipe's review leaves
	 * them (MEA-264). The photo, tags and notes stay as they are. The editor's start stays as it
	 * was, so leaving afterward asks first.
	 */
	export function fill(next: RecipeFormValues): void {
		const { rows: nextRows, tags: _tags, notes: _notes, ...imported } = next;
		Object.assign(fields, imported);
		rows = editorRows(nextRows);
		// A failed save's message was about the recipe this replaces.
		problem = null;
	}

	const submit: SubmitFunction = ({ formData, cancel }) => {
		if (saving || preparingPhoto) {
			cancel();
			return;
		}
		// The rows go as one field, in order, without their keys or problems. A problem with one
		// comes back with its place in them. The item fields are named only because ItemInput
		// needs a name.
		const sent = [...rows];
		formData.delete('ingredientItem');
		formData.set(
			'ingredients',
			JSON.stringify(sent.map(({ key: _, problems: __, ...row }) => row))
		);
		if (photo.kind === 'new') {
			formData.set('photo', photo.photo, 'photo.jpg');
			formData.set('thumb', photo.thumb, 'thumb.jpg');
		} else if (photo.kind === 'remove') {
			formData.set('removePhoto', '1');
		}
		saving = true;
		problem = null;
		for (const row of rows) row.problems = undefined;

		return async ({ result, update }) => {
			const signedOut =
				result.type === 'redirect' &&
				new URL(result.location, location.href).pathname === '/login';
			if (result.type === 'redirect' && !signedOut) return finish(result.location);
			saving = false;
			// Nothing here clears or reloads the form, so everything typed and the picked photo
			// stay for another try.
			if (result.type === 'failure') {
				await show(result.data as RecipeFailure, sent);
			} else if (result.type === 'error') {
				// The action never ran, the connection dropped, or something broke on the server.
				const error =
					result.status === 413
						? 'That photo is too large. Try another one.'
						: "The recipe couldn't be saved. Check your connection and try again.";
				await show({ action: 'recipe', error }, sent);
			} else if (signedOut) {
				const error = "You've been signed out. Sign in again in another tab, then save.";
				await show({ action: 'recipe', error }, sent);
			} else {
				await update({ reset: false });
			}
		};
	};

	// Save and Cancel stay on screen in a bar just above the tab bar, so the recipe can be saved or
	// left from anywhere in it (design 7, Edit recipe; MEA-299). A phone's keyboard covers the
	// bottom of the window, shortening the visual viewport, the part of the page on screen, and
	// leaves the page and the tab bar under it. So the bar keeps to the visual viewport, as a sheet
	// does (MEA-277): fit gives it the visual viewport's bottom, measured from the top of the
	// window, and it sits just above the keyboard while that's open.
	let bar: HTMLDivElement;
	// How far above the bottom of the window the bar is, in pixels.
	let raised = 0;

	// The pixels left between what the page shows above the bar and the bar, room for a focus ring,
	// as a sheet leaves between the field being typed in and a phone's keyboard.
	const BAR_GAP = 8;

	/**
	 * Scrolls the page just far enough to show `first` to `last` above the bar, but no further than
	 * keeps the top of `first` clear of the sticky header.
	 */
	function showAboveBar(first: Element, last: Element) {
		const top = Math.max(
			window.visualViewport!.offsetTop,
			parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)
		);
		const hidden = last.getBoundingClientRect().bottom + BAR_GAP - bar.getBoundingClientRect().top;
		const scroll = Math.min(hidden, first.getBoundingClientRect().top - top);
		if (scroll > 0) window.scrollBy(0, scroll);
	}

	/**
	 * Puts the bar above the keyboard, or the tab bar when it's closed. A keyboard that opens or
	 * grows can leave the field being typed in under the bar, so the page then scrolls just far
	 * enough to show the field above it. Only then: scrolling the page by hand is left alone.
	 */
	function fit(event?: Event) {
		const viewport = window.visualViewport!;
		bar.style.setProperty('--visible-bottom', `${viewport.offsetTop + viewport.height}px`);
		const was = raised;
		raised = parseFloat(getComputedStyle(bar).bottom);
		if (event?.type !== 'resize' || raised <= was) return;
		const field = document.activeElement;
		if (field && formElement.contains(field) && !bar.contains(field)) showAboveBar(field, field);
	}

	// As the editor opens, and as the keyboard opens, closes or changes size, and as the browser
	// moves the visual viewport within the window, such as to show a focused field.
	$effect(() => {
		fit();
		const viewport = window.visualViewport!;
		viewport.addEventListener('resize', fit);
		viewport.addEventListener('scroll', fit);
		return () => {
			viewport.removeEventListener('resize', fit);
			viewport.removeEventListener('scroll', fit);
		};
	});

	// Enter in a one-line field goes to the next field, as a phone's Next key does, rather than
	// saving a recipe that's half typed. An item field's suggestions use Enter first.
	function nextOnEnter(event: KeyboardEvent & { currentTarget: HTMLFormElement }) {
		const field = event.target;
		if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing) return;
		if (!(field instanceof HTMLInputElement)) return;
		event.preventDefault();
		const typed = [...event.currentTarget.elements].filter(
			(element) =>
				(element instanceof HTMLInputElement && element.type !== 'file') ||
				element instanceof HTMLTextAreaElement
		);
		(typed[typed.indexOf(field) + 1] as HTMLElement | undefined)?.focus();
	}
</script>

{#if problem?.error !== undefined}
	<div class="problem card">
		<p class="error" role="alert" tabindex="-1" bind:this={problemElement}>{problem.error}</p>
		{#if problem.archivedId}
			<form method="POST" action="/recipes/{problem.archivedId}?/restore" use:enhance={restore}>
				<button disabled={restoring}>{restoring ? 'Restoring…' : 'Restore it'}</button>
			</form>
		{/if}
		{#if problem.archivedItems}
			<!-- Saves the recipe form again through submit, so what's typed and the chosen photo go
			with it, adding the ids of the archived items it asked about, so only those are restored
			(design 6.10). -->
			<div class="restore">
				<button
					form="recipe-form"
					name="restoreItems"
					value={problem.archivedItems.map((item) => item.id).join(',')}
					disabled={!ready || saving || preparingPhoto}
				>
					Restore and save
				</button>
			</div>
		{/if}
	</div>
{/if}

<!-- The keydown handler only watches Enter in the form's own fields (nextOnEnter). -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
	id="recipe-form"
	method="POST"
	action="?/save"
	enctype="multipart/form-data"
	use:enhance={submit}
	onkeydown={nextOnEnter}
	bind:this={formElement}
>
	<section class="card">
		<div class="field">
			<label for="name">Name</label>
			<input
				id="name"
				name="name"
				required
				maxlength="80"
				autocomplete="off"
				autocapitalize="sentences"
				bind:value={fields.name}
				{...problemAttributes('name')}
			/>
			{@render fieldProblem('name')}
		</div>

		<div class="field" role="group" aria-labelledby="photo-label">
			<span class="label" id="photo-label">Photo</span>
			<RecipePhoto savedKey={photoKey} bind:choice={photo} bind:busy={preparingPhoto} />
		</div>

		<div class="field">
			<div class="numbers">
				<div>
					<label for="servings">Servings</label>
					<input
						id="servings"
						name="servings"
						type="number"
						inputmode="numeric"
						min="1"
						max="100"
						step="1"
						required
						bind:value={fields.servings}
						{...problemAttributes('servings')}
					/>
				</div>
				<div>
					<label for="prepMinutes">Prep (min)</label>
					<input
						id="prepMinutes"
						name="prepMinutes"
						type="number"
						inputmode="numeric"
						min="0"
						max="10000"
						step="1"
						bind:value={fields.prepMinutes}
						{...problemAttributes('prepMinutes')}
					/>
				</div>
				<div>
					<label for="cookMinutes">Cook (min)</label>
					<input
						id="cookMinutes"
						name="cookMinutes"
						type="number"
						inputmode="numeric"
						min="0"
						max="10000"
						step="1"
						bind:value={fields.cookMinutes}
						{...problemAttributes('cookMinutes')}
					/>
				</div>
			</div>
			<!-- Under the three fields, which are too narrow for them. -->
			{@render fieldProblem('servings')}
			{@render fieldProblem('prepMinutes')}
			{@render fieldProblem('cookMinutes')}
		</div>

		<div class="field last">
			<label for="tags">Tags</label>
			<RecipeTags id="tags" bind:value={tagText} {tags} problem={fieldProblems.tags} />
		</div>
	</section>

	<section class="card" aria-labelledby="ingredients-heading">
		<h2 id="ingredients-heading">Ingredients</h2>
		<RecipeIngredients bind:rows {items} />
	</section>

	<section class="card">
		<div class="field">
			<label for="steps">Steps</label>
			<p class="muted help" id="steps-help">One step per line.</p>
			<textarea
				id="steps"
				name="steps"
				rows="8"
				maxlength="10000"
				aria-invalid={fieldProblems.steps === undefined ? undefined : true}
				aria-describedby={fieldProblems.steps === undefined
					? 'steps-help'
					: 'steps-help steps-problem'}
				bind:value={fields.steps}
			></textarea>
			{@render fieldProblem('steps')}
		</div>
		<div class="field">
			<label for="notes">Notes</label>
			<textarea
				id="notes"
				name="notes"
				rows="3"
				maxlength="2000"
				bind:value={fields.notes}
				{...problemAttributes('notes')}
			></textarea>
			{@render fieldProblem('notes')}
		</div>
		<div class="field last">
			<label for="source">Source</label>
			<input
				id="source"
				name="source"
				maxlength="500"
				autocomplete="off"
				placeholder="A web address or a book"
				bind:value={fields.source}
				{...problemAttributes('source')}
			/>
			{@render fieldProblem('source')}
		</div>
	</section>

	<section class="card" aria-labelledby="nutrition-heading">
		<h2 id="nutrition-heading">Nutrition per serving</h2>
		<div class="nutrition">
			{@render nutrient('calories', 'Calories')}
			{@render nutrient('proteinG', 'Protein (g)')}
			{@render nutrient('carbsG', 'Carbs (g)')}
			{@render nutrient('fatG', 'Fat (g)')}
		</div>
	</section>

	<!-- The bar of Save and Cancel, fixed at the bottom of the screen (fit). Still the form's last
	controls, so Tab and screen readers reach them after the nutrition, as before. -->
	<div class="actions no-print" bind:this={bar}>
		<button class="primary" disabled={!ready || saving || preparingPhoto}>
			{saving ? 'Saving…' : 'Save'}
		</button>
		<!-- Returns without adding a Back step (MEA-156). A touch doesn't load its page ahead, as
		other links do, since Save can go back to that page and would show what was loaded before
		the save. -->
		<a
			class="button"
			href={cancelHref}
			data-sveltekit-preload-data="off"
			onclick={returnOnClick}>Cancel</a
		>
	</div>
</form>

{#snippet nutrient(name: 'calories' | 'proteinG' | 'carbsG' | 'fatG', label: string)}
	<div>
		<label for={name}>{label}</label>
		<input
			id={name}
			{name}
			type="number"
			inputmode="decimal"
			min="0"
			max="100000"
			step="any"
			bind:value={fields[name]}
			{...problemAttributes(name)}
		/>
		{@render fieldProblem(name)}
	</div>
{/snippet}

{#snippet fieldProblem(field: RecipeField)}
	{@const message = fieldProblems[field]}
	{#if message !== undefined}
		<p class="error field-problem" id="{field}-problem">{message}</p>
	{/if}
{/snippet}

<style>
	.problem {
		border-color: var(--danger);
	}

	.problem p {
		margin: 0;
		/* Focused and scrolled to, the top of its card shows too, under the sticky header
		   (MEA-168). */
		scroll-margin-top: 1.75rem;
	}

	.problem form,
	.restore {
		margin-top: 0.75rem;
	}

	.label {
		display: block;
		font-weight: 600;
		margin-bottom: 0.25rem;
	}

	.field.last {
		margin-bottom: 0;
	}

	/* Servings needs less room than the times, so their labels fit on one line on a phone. */
	.numbers {
		display: grid;
		grid-template-columns: 5.5rem 1fr 1fr;
		align-items: end;
		gap: 0.5rem;
	}

	.help {
		font-size: 0.9rem;
		margin: 0 0 0.25rem;
	}

	.nutrition {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.75rem 0.5rem;
	}

	/* Just above the tab bar and the 1px border along its top, or above a phone's keyboard while
	   it's open (fit). Under the header, the tab bar, the feedback button and Couldn't refresh, so
	   the More menu opens over it, and under item suggestions and sheets. Its buttons line up with
	   the cards above, the page's 40rem less its 1rem padding on each side, keep clear of a phone's
	   rounded corners and notch, and leave room at the right end for the feedback button, 1rem
	   from the edge of the screen, which sits in the bar (design 7, Edit recipe; MEA-299). */
	.actions {
		position: fixed;
		left: 0;
		right: 0;
		bottom: max(
			var(--tabs-height) + 1px + env(safe-area-inset-bottom),
			100% - var(--visible-bottom, 100%)
		);
		z-index: 10;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.5rem;
		min-height: var(--editor-bar-height);
		padding-block: 0.75rem;
		padding-inline: max(1rem + env(safe-area-inset-left), 50% - 19rem)
			max(1rem + env(safe-area-inset-right), 50% - 19rem, 1.5rem + var(--feedback-size));
		border-top: 1px solid var(--border);
		background: var(--bg);
	}
</style>
