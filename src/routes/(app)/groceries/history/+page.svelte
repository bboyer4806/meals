<script lang="ts">
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { enhance, type ActionResult, type SubmitFunction } from '$app/forms';
	import AddPrompt, { type Prompt } from '#lib/components/AddPrompt.svelte';
	import ItemThumb from '#lib/components/ItemThumb.svelte';
	import SearchBox from '#lib/components/SearchBox.svelte';
	import { formatDateLabel } from '#lib/dates.ts';
	import { keepFocus, oneAtATime, problemIn } from '#lib/submit.ts';
	import { formatQuantity } from '#lib/text.ts';

	let { data } = $props();

	const noMatches = $derived(
		`Nothing received yet${data.search ? ` matching “${data.search}”` : ''}.`
	);

	// What the search box says each search found (MEA-171). With older lines under Show older,
	// there are more than the page shows.
	const results = $derived.by(() => {
		const count = data.days.reduce((sum, day) => sum + day.lines.length, 0);
		if (count === 0) return noMatches;
		return `${data.more ? 'More than ' : ''}${count} ${count === 1 ? 'item' : 'items'} received`;
	});

	/** "1 bunch", with a space that doesn't break, so the amount and its unit stay together. */
	function amount(line: { quantity: number; unit: string | null }) {
		return line.unit ? `${formatQuantity(line.quantity)}\u00a0${line.unit}` : formatQuantity(line.quantity);
	}

	// Add again puts a line's item back on the list (design 6.4 and 7, Grocery History; MEA-295).
	// The page doesn't reload after it, since nothing it shows changes, so the search, the place in
	// the list and the older lines Show older added all stay as they are.

	// Lines whose Add again, or an answer to the question it asked, is on its way. Sending it again
	// meanwhile, as with a second tap on a slow connection, does nothing.
	const sending = new SvelteSet<number>();
	// Lines added again since the page opened, which say Added in place of their button.
	const added = new SvelteSet<number>();
	// Why a line's Add again wasn't done, under the line until it's sent again.
	const problems = new SvelteMap<number, string>();

	// What a line says that's no longer received, as when its check-off was undone since.
	const GONE = 'This line is no longer in Grocery History.';

	function problem(result: ActionResult): string | null {
		if (result.type === 'error' && result.status === 404) return GONE;
		return problemIn(result);
	}

	function addedId(lineId: number) {
		return `added-${lineId}`;
	}

	// The question Add again asks about an archived item or one already on the list (design 6.4),
	// and the line it's about.
	let prompt = $state<Prompt | null>(null);
	let promptLine = $state(0);
	let promptOpen = $state(false);
	let promptError = $state('');

	/**
	 * Sends Add again for a line, from its button or as an answer to its question, with its
	 * messages going to `show`. A question opens the sheet. Once the line is added, it says Added
	 * in place of its button, and focus lost with the button or the sheet goes there, so someone
	 * with a keyboard or a screen reader goes on from that line (MEA-167).
	 */
	function addAgain(lineId: number, show: (message: string) => void): SubmitFunction {
		const send = oneAtATime(sending, lineId, () => {
			problems.delete(lineId);
			return async ({ result, update }) => {
				const message = problem(result);
				if (message !== null) return show(message);
				// A redirect, as to sign in again.
				if (result.type !== 'success') return update();
				const question = (result.data as { prompt?: Prompt } | undefined)?.prompt;
				if (question) {
					prompt = question;
					promptLine = lineId;
					promptError = '';
					promptOpen = true;
					return;
				}
				added.add(lineId);
				promptOpen = false;
			};
		});
		return keepFocus(send, () => (added.has(lineId) ? addedId(lineId) : ''));
	}

	// An answer goes for the line the question is about, read as it's sent, since the sheet stays on
	// the page from one line to the next. Its message shows in the sheet.
	const submitAnswer: SubmitFunction = (input) =>
		addAgain(promptLine, (message) => (promptError = message))(input);
</script>

<svelte:head>
	<title>Grocery History · Meals</title>
</svelte:head>

<a class="link-tap back" href="/groceries">‹ Groceries</a>

<h1>Grocery History</h1>

<form method="GET" class="row search" data-sveltekit-replacestate data-sveltekit-reset="false">
	<SearchBox label="Search history" value={data.search} {results} />
</form>

{#if data.days.length === 0}
	<p class="muted">{noMatches}</p>
{/if}

{#each data.days as day (day.date)}
	<section class="card">
		<h2>{formatDateLabel(day.date, { today: data.today })}</h2>
		<ul class="list">
			{#each day.lines as line (line.id)}
				<!-- The store goes under the name, so a long name has the room beside Add again, and the
				     amount and its unit stay together (MEA-295). -->
				<li class="row">
					<ItemThumb photoKey={line.itemPhotoKey} size={40} />
					<span class="grow">
						<strong>{line.itemName}</strong>
						<span class="amount">{amount(line)}</span>
						<span class="store muted">{line.storeName}</span>
						{#if line.note}<small class="muted">{line.note}</small>{/if}
					</span>
					<span class="again no-print">
						{#if added.has(line.id)}
							<span class="added" id={addedId(line.id)} tabindex="-1">Added</span>
						{:else}
							<form
								method="POST"
								action="?/addAgain"
								use:enhance={addAgain(line.id, (message) => problems.set(line.id, message))}
							>
								<input type="hidden" name="id" value={line.id} />
								<input type="hidden" name="resolution" value="none" />
								<button
									class="quiet"
									aria-label="Add again: {line.itemName}"
									aria-disabled={sending.has(line.id) ? 'true' : undefined}>Add again</button
								>
							</form>
						{/if}
					</span>
					{#if problems.has(line.id)}
						<p class="error problem" role="alert">{problems.get(line.id)}</p>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
{/each}

{#if data.more}
	<!-- The older lines go below, keeping the reader's place, and Back leaves History rather than
	     stepping through each page. reset="false" is SvelteKit 3's noscroll (section 7, MEA-137). -->
	<a
		class="button"
		href={data.search
			? `?q=${encodeURIComponent(data.search)}&show=${data.more}`
			: `?show=${data.more}`}
		data-sveltekit-replacestate
		data-sveltekit-reset="false">Show older</a
	>
{/if}

<!-- The question Add again asks, whose answers send the line's id (design 6.4). -->
<AddPrompt
	bind:open={promptOpen}
	{prompt}
	error={promptError}
	action="?/addAgain"
	fields={{ id: String(promptLine) }}
	submit={submitAnswer}
/>

<style>
	small,
	.store {
		display: block;
		overflow-wrap: anywhere;
	}

	.back {
		font-weight: 700;
	}

	.search {
		margin-bottom: 1rem;
	}

	/* A message under the line it's about. */
	li {
		flex-wrap: wrap;
	}

	.problem {
		flex-basis: 100%;
		margin: 0;
	}

	/* At least as wide as Add again, so Added takes its room and the line doesn't change
	   (MEA-295). */
	.again {
		flex: none;
		min-width: 6em;
		display: flex;
		justify-content: center;
	}

	/* While its Add again is on its way. */
	.again button[aria-disabled='true'] {
		opacity: 0.5;
		cursor: default;
	}

	/* In the bold green of the Menu's "Saved". */
	.added {
		display: inline-flex;
		align-items: center;
		min-height: var(--tap);
		font-weight: 700;
		color: var(--received);
	}
</style>
