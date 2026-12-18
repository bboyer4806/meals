<script lang="ts">
	import { enhance, type SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import ConfirmButton from '#lib/components/ConfirmButton.svelte';
	import HouseholdRating from '#lib/components/HouseholdRating.svelte';
	import IngredientList from '#lib/components/IngredientList.svelte';
	import {
		MAX_SERVINGS,
		formatMinutes,
		nutritionFacts,
		servingsLabel,
		sourceLink,
		starsLabel,
		starsText,
		targetServings
	} from '#lib/recipe-view.ts';
	import { scaleFactor } from '#lib/scaling.ts';
	import { splitSteps, stepHasUnscaledAmount } from '#lib/steps.ts';
	import { keepFocus, keepPage } from '#lib/submit.ts';

	let { data, form } = $props();

	const dish = $derived(data.dish);
	const steps = $derived(splitSteps(dish.steps));
	// With no ingredients and no steps there's nothing to scale, cook or print yet.
	const hasRecipe = $derived(dish.ingredients.length > 0 || steps.length > 0);
	const facts = $derived(nutritionFacts(dish));
	const link = $derived(dish.source === null ? null : sourceLink(dish.source));

	// The servings come from ?servings= in the address bar, worked out the same way on the server
	// and here. The control changes the address with shallow routing (no reload), which leaves
	// page.url as it was, so after a change the address is page.shallow's. Data reloads still use
	// page.url, which is why the servings aren't part of the page's data.
	const address = $derived(page.shallow?.url ?? page.url);
	// Set straight away on a tap, so quick taps all count before the address catches up.
	let servings = $derived(targetServings(address.searchParams.get('servings'), dish.servings));
	const factor = $derived(scaleFactor(servings, dish.servings));
	// With the servings shown when the page has a servings control, for the editor's Cancel to
	// return to (MEA-156).
	const editAddress = $derived(
		hasRecipe ? `/recipes/${dish.id}/edit?servings=${servings}` : `/recipes/${dish.id}/edit`
	);

	let fewerButton = $state<HTMLButtonElement>();
	let moreButton = $state<HTMLButtonElement>();
	let requestedLabel = $state<HTMLElement>();
	let triedBox: HTMLInputElement;

	/**
	 * Sends a form whose messages show as `action`'s. When it can't be done, its message shows
	 * there as the server's would, and the page stays as it is (MEA-111).
	 */
	function send(action: string, submit?: SubmitFunction): SubmitFunction {
		return keepPage((error) => (form = { action, error }), submit);
	}

	// Tried it, saved on tap. When it can't be saved, the box goes back to what's saved, so tapping
	// it again sends what the first tap did (MEA-111). Once it's saved, the box keeps focus, as the
	// stars do (MEA-167).
	const sendTried = keepFocus(
		keepPage(
			(error) => {
				form = { action: 'tried', error };
				triedBox.checked = dish.tried;
			},
			() =>
				({ update }) =>
					// Landing on ?/tried would drop ?servings= and show the recipe's own servings.
					update({ navigate: false, reset: false })
		)
	);

	function setServings(next: number) {
		servings = next;
		// The button that reached its limit is disabled, which would drop focus to the page.
		if (next <= 1) moreButton?.focus();
		else if (next >= MAX_SERVINGS) fewerButton?.focus();
		const url = new URL(address.href);
		url.searchParams.set('servings', String(next));
		// Replacing the history entry means Back still leaves the recipe in one step.
		void goto(url, { shallow: true, replace: true });
	}
</script>

<svelte:head>
	<title>{dish.name} · Meals</title>
</svelte:head>

<!-- The page reads top to bottom in the order it's used: what the dish is, what to do with it, the
recipe, details about it, what the household thought of it, and managing it. Each function sits
with what it acts on (section 7, "Recipe"). -->

<!-- Always the plain list, however the recipe was opened (section 7). -->
<a class="link-tap back no-print" href="/recipes">‹ Recipes</a>

{#if dish.photoKey}
	<img class="photo" src="/photos/{dish.photoKey}.jpg" alt="" />
{/if}

<!-- The page's only Edit, beside the name as on a party list. -->
<div class="title row">
	<h1 class="grow">{dish.name}</h1>
	<a class="button quiet no-print" href={editAddress}>Edit</a>
</div>

{#if dish.archivedAt !== null}
	<div class="archived no-print">
		<span class="badge">Archived</span>
		<form method="POST" action="?/restore" use:enhance={send('restore')}>
			<button>Restore</button>
		</form>
	</div>
	{#if form?.action === 'restore' && form.error}<p class="error" role="alert">{form.error}</p>{/if}
{/if}

<!-- The household's rating and Tried, as Recipes shows them. Text, not controls: they change in
Ratings, after the recipe. -->
{#if dish.rating || dish.tried}
	<p class="summary no-print">
		{#if dish.rating}<span class="average"><HouseholdRating rating={dish.rating} /></span>{/if}
		{#if dish.tried}<span class="badge">Tried</span>{/if}
	</p>
{/if}

{#if dish.prepMinutes !== null || dish.cookMinutes !== null}
	<dl class="times">
		{#if dish.prepMinutes !== null}
			<div><dt>Prep</dt><dd>{formatMinutes(dish.prepMinutes)}</dd></div>
		{/if}
		{#if dish.cookMinutes !== null}
			<div><dt>Cook</dt><dd>{formatMinutes(dish.cookMinutes)}</dd></div>
		{/if}
		<!-- With only one of them, the total would just repeat it. -->
		{#if dish.prepMinutes !== null && dish.cookMinutes !== null}
			<div><dt>Total</dt><dd>{formatMinutes(dish.prepMinutes + dish.cookMinutes)}</dd></div>
		{/if}
	</dl>
{/if}

{#if dish.tags.length > 0}
	<ul class="chips" aria-label="Tags">
		{#each dish.tags as tag (tag)}
			<li><a class="chip" href="/recipes?tag={encodeURIComponent(tag)}">{tag}</a></li>
		{/each}
	</ul>
{/if}

<!-- Cook fills the row, and Request keeps its own width beside it. -->
{#if hasRecipe || data.requested || dish.archivedAt === null}
	<div class="act no-print">
		{#if hasRecipe}
			<a class="button primary cook" href="/recipes/{dish.id}/cook?servings={servings}">Cook</a>
		{/if}
		<!-- Asks for the dish on the Menu's Requests, saved on tap. A recipe with any request, from
		here or the Menu, says Requested in its place, and an archived one has no Request (6.12). -->
		{#if data.requested || dish.archivedAt === null}
			<form
				class="request"
				method="POST"
				action="?/request"
				use:enhance={send(
					'request',
					() =>
						async ({ update }) => {
							// Landing on ?/request would drop ?servings= and show the recipe's own servings.
							await update({ navigate: false });
							// The button is gone, which would drop focus to the page.
							requestedLabel?.focus();
						}
				)}
			>
				{#if data.requested}
					<span class="badge" tabindex="-1" bind:this={requestedLabel}>Requested</span>
				{:else}
					<button>Request</button>
				{/if}
				{#if form?.action === 'request' && form.error}<p class="error" role="alert">{form.error}</p>{/if}
			</form>
		{/if}
	</div>
{/if}

{#if hasRecipe}
	{#if dish.ingredients.length > 0}
		<section class="card">
			{@render servingsHeading('Ingredients')}
			<IngredientList ingredients={dish.ingredients} {factor} />
		</section>
	{/if}

	{#if steps.length > 0}
		<section class="card">
			<!-- With no ingredients, the servings control is here instead. -->
			{#if dish.ingredients.length > 0}
				<h2>Steps</h2>
			{:else}
				{@render servingsHeading('Steps')}
			{/if}
			<ol class="steps">
				{#each steps as step, index (index)}
					<li>
						{step}
						{#if factor !== 1 && stepHasUnscaledAmount(step)}
							<span class="warning">Amounts in this step aren't scaled.</span>
						{/if}
					</li>
				{/each}
			</ol>
		</section>
	{/if}
{:else}
	<!-- Edit beside the name adds the recipe. -->
	<section class="card">
		<p class="empty">No recipe yet.</p>
	</section>
{/if}

{#if dish.notes}
	<section class="card">
		<h2>Notes</h2>
		<p class="notes">{dish.notes}</p>
	</section>
{/if}

<!-- An empty part is left out, and the card when both are. -->
{#if dish.source || facts.length > 0}
	<section class="card">
		<h2>Details</h2>
		{#if dish.source}
			<div class="part">
				<h3>Source</h3>
				<p class="source">
					{#if link}
						<a class="link-tap" href={link.href} target="_blank" rel="noopener noreferrer">
							{link.href}
						</a>{link.rest}
					{:else}
						{dish.source}
					{/if}
				</p>
			</div>
		{/if}
		{#if facts.length > 0}
			<div class="part">
				<h3>Nutrition per serving</h3>
				<dl class="nutrition">
					{#each facts as fact (fact.label)}
						<div><dt>{fact.label}</dt><dd>{fact.value}</dd></div>
					{/each}
				</dl>
			</div>
		{/if}
	</section>
{/if}

<!-- What the household thought of it. All of it saves on tap, and works the same on archived
recipes. -->
<section class="card no-print">
	<h2>Ratings</h2>

	<form method="POST" action="?/tried" use:enhance={sendTried}>
		<label class="check-off">
			<input
				type="checkbox"
				id="tried"
				name="tried"
				bind:this={triedBox}
				checked={dish.tried}
				onchange={(event) => event.currentTarget.form?.requestSubmit()}
			/>
			<span>Tried it</span>
		</label>
		{#if form?.action === 'tried' && form.error}<p class="error" role="alert">{form.error}</p>{/if}
	</form>

	<!-- Your own stars, saved on tap; the current star again clears them. Each star sends its stars,
	or none from your current star, so a second tap sent before the page shows the first saves the
	same again instead of undoing it (MEA-86). The star tapped keeps focus once it's saved
	(MEA-167). -->
	<form
		class="rating"
		method="POST"
		action="?/rate"
		use:enhance={keepFocus(
			send(
				'rate',
				() =>
					({ update }) =>
						// Landing on ?/rate would drop ?servings= and show the recipe's own servings.
						update({ navigate: false, reset: false })
			)
		)}
	>
		<span class="label" id="your-rating">Your rating</span>
		<div class="stars" role="group" aria-labelledby="your-rating">
			{#each [1, 2, 3, 4, 5] as stars (stars)}
				<button
					class="star"
					id="star-{stars}"
					name="stars"
					value={data.ownRating === stars ? '' : stars}
					aria-label={starsLabel(stars)}
					aria-pressed={data.ownRating === stars}
					>{data.ownRating !== null && stars <= data.ownRating ? '★' : '☆'}</button
				>
			{/each}
		</div>
		{#if form?.action === 'rate' && form.error}<p class="error" role="alert">{form.error}</p>{/if}
	</form>

	<!-- The household's average, then everyone's stars and who gave them, yours included, reloaded
	with the page's data when a star is tapped. A removed member's show as Former member, and with
	no ratings there's none of it. The card's heading already says Ratings, so the list is named for
	what it adds. -->
	{#if dish.rating}
		<div class="everyone">
			<p class="label">
				Everyone <span class="average"><HouseholdRating rating={dish.rating} /></span>
			</p>
			<ul class="ratings" aria-label="Who rated">
				{#each data.ratings as rating, index (index)}
					<li>
						<span>{rating.name}</span>
						<span class="rated" role="img" aria-label={starsLabel(rating.stars)}
							>{starsText(rating.stars)}</span
						>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</section>

<!-- Managing the recipe, at the end. -->
{#if hasRecipe || dish.archivedAt === null}
	<div class="end no-print">
		{#if hasRecipe}
			<button type="button" onclick={() => window.print()}>Print</button>
		{/if}
		{#if dish.archivedAt === null}
			<form class="archive" method="POST" action="?/archive" use:enhance={send('archive')}>
				<ConfirmButton
					label="Archive"
					message={`Archive ${dish.name}? It leaves the recipe list, and you can restore it ` +
						'from the archived recipes.'}
					confirmLabel="Archive"
				/>
				{#if form?.action === 'archive' && form.error}<p class="error" role="alert">{form.error}</p>{/if}
			</form>
		{/if}
	</div>
{/if}

<!-- A card's heading with the servings control at its right, or under it on a screen too narrow
for both. In print, "Serves N" takes the control's place. -->
{#snippet servingsHeading(title: string)}
	<div class="heading">
		<h2>{title}</h2>
		<div class="servings no-print">
			<button
				type="button"
				class="adjust"
				aria-label="Fewer servings"
				bind:this={fewerButton}
				disabled={servings <= 1}
				onclick={() => setServings(servings - 1)}>−</button
			>
			<span class="count" role="status">{servingsLabel(servings)}</span>
			<button
				type="button"
				class="adjust"
				aria-label="More servings"
				bind:this={moreButton}
				disabled={servings >= MAX_SERVINGS}
				onclick={() => setServings(servings + 1)}>+</button
			>
		</div>
		<p class="print-only">Serves {servings}</p>
	</div>
	{#if factor !== 1}
		<p class="scaled muted no-print">Scaled from {servingsLabel(dish.servings)}.</p>
	{/if}
{/snippet}

<style>
	.back {
		font-weight: 700;
	}

	/* Wide rather than 4:3, so the ingredients start on a phone's first screen. */
	.photo {
		display: block;
		width: 100%;
		aspect-ratio: 16 / 9;
		object-fit: cover;
		border-radius: var(--radius);
		margin-bottom: 1rem;
		background: var(--surface-sunk);
	}

	.title {
		margin-bottom: 0.25rem;
	}

	.title h1 {
		margin: 0;
	}

	.archived {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-bottom: 0.75rem;
	}

	.summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.6rem;
		margin-bottom: 0.5rem;
	}

	.average {
		font-weight: 700;
		color: var(--accent);
		white-space: nowrap;
	}

	.times,
	.nutrition {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.25rem;
		margin: 0 0 0.75rem;
	}

	.times div,
	.nutrition div {
		display: flex;
		gap: 0.35rem;
	}

	dt {
		color: var(--muted);
	}

	dd {
		margin: 0;
		font-weight: 700;
	}

	/* At least as tall as Cook, so Requested takes Request's place without moving the page. */
	.act {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
		margin-bottom: 1rem;
	}

	.cook {
		flex: 1;
	}

	/* Request's and Archive's forms leave their controls in their rows, so an error goes under the
	   whole row rather than in a narrow column beside Cook or Print. */
	.request,
	.archive {
		display: contents;
	}

	.act .error,
	.end .error {
		flex-basis: 100%;
		margin: 0;
	}

	.heading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem 0.5rem;
		margin-bottom: 0.25rem;
	}

	.heading > * {
		margin: 0;
	}

	.servings {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	.adjust {
		width: var(--tap);
		padding: 0;
		border-radius: 50%;
		font-size: 1.4rem;
		line-height: 1;
	}

	.count {
		min-width: 7rem;
		text-align: center;
		font-weight: 700;
	}

	.scaled {
		font-size: 0.9rem;
		margin-bottom: 0.25rem;
	}

	.steps {
		margin: 0;
		padding-left: 1.5rem;
	}

	.steps li {
		padding: 0.35rem 0;
		overflow-wrap: anywhere;
	}

	.steps li::marker {
		font-weight: 700;
		color: var(--accent);
	}

	.warning {
		display: block;
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--ordered);
	}

	.empty {
		margin: 0;
	}

	.notes {
		margin: 0;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}

	/* Each under a small label, as an ingredient section is (IngredientList), with a line between. */
	.part h3 {
		font-family: var(--font-body);
		font-size: 0.85rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
		margin: 0 0 0.25rem;
	}

	.part + .part {
		margin-top: 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}

	.source {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.nutrition {
		margin: 0;
	}

	.label {
		font-weight: 700;
	}

	/* The stars beside "Your rating", or under it on a screen too narrow for both. */
	.rating {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 0.75rem;
	}

	.rating .error {
		flex-basis: 100%;
		margin: 0;
	}

	.stars {
		display: flex;
	}

	.star {
		width: var(--tap);
		padding: 0;
		border: none;
		background: none;
		font-size: 1.6rem;
		line-height: 1;
		color: var(--accent);
	}

	.everyone {
		margin-top: 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}

	.everyone .label {
		margin-bottom: 0.25rem;
	}

	/* Names in one column and stars in the next, lined up from row to row. */
	.ratings {
		display: grid;
		grid-template-columns: auto auto;
		justify-content: start;
		gap: 0.1rem 0.75rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.ratings li {
		display: grid;
		grid-column: 1 / -1;
		grid-template-columns: subgrid;
		align-items: baseline;
		overflow-wrap: anywhere;
	}

	.rated {
		color: var(--accent);
		white-space: nowrap;
	}

	.end {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1.5rem;
		padding-top: 1rem;
		border-top: 1px solid var(--border);
	}

	@media print {
		/* The whole photo, uncropped. */
		.photo {
			width: auto;
			max-width: 100%;
			max-height: 3in;
			aspect-ratio: auto;
		}
	}
</style>
