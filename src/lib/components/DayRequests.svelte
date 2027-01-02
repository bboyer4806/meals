<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { tick } from 'svelte';
	import { enhance, type ActionResult, type SubmitFunction } from '$app/forms';
	import { finishedElsewhere, reloadDinner, stillShowing } from '../dinner-changes.ts';
	import {
		DAY_CHANGED,
		DINNER_CHANGED,
		MAX_DINNERS,
		hasDishes
	} from '../menu.ts';
	import type { Dinner } from '../server/data/dinners.ts';
	import type { ActiveRequest, DishRequest } from '../server/data/requests.ts';
	import RequestList from '#lib/components/RequestList.svelte';
	import EditRequest from './EditRequest.svelte';
	import DinnerLabels from './DinnerLabels.svelte';
	import Sheet from './Sheet.svelte';

	// The Menu's requests on a date's page (design 6.12; 7, Dinner), under its dinners, each with
	// its dish or restaurant, the note and who asked. Add puts a requested dish on one of the date's
	// dinners: the only one that can have dishes, or the one the person picks when several can.
	// When none can, it goes on a new Cooking at home dinner. A requested restaurant always becomes
	// a new Eating out dinner. A new dinner on a date that has dinners needs labels, as Add a dinner
	// asks for (6.9). The request is then completed, which moves it to the Menu's completed history.
	// When Add is refused because the dish is already on that dinner, Remove request beside the
	// message removes the request, as Remove on the Menu does (MEA-198). Edit and Remove request
	// change a request and none of the dinners, so they aren't the page's own changes (send).
	let {
		requests,
		dinners,
		dishes,
		send,
		onadded
	}: {
		/** The household's active requests, oldest first. */
		requests: ActiveRequest[];
		/** The date's dinners as they are now, in the order they were added. */
		dinners: Dinner[];
		/** The household's active dishes, for the suggestions in Edit's dish name. */
		dishes: { id: number; name: string; timesAdded: number }[];
		/** Sends one of the page's own changes, so the reload after it keeps what's typed. */
		send: (submit: SubmitFunction) => SubmitFunction;
		/** After a request went on the dinner, with the request's note, if it has one. */
		onadded: (dinnerId: number, note: string | null) => void;
	} = $props();

	const uid = $props.id();
	const GONE = 'Someone completed or removed that request, so nothing was added.';

	// The dinners a dish can go on: Cooking at home and Bringing a dish (Q26).
	const withDishes = $derived(dinners.filter((dinner) => hasDishes(dinner.type)));
	const only = $derived(withDishes.length === 1 ? withDishes[0] : undefined);
	// A new dinner on a date that has room for another asks for labels first. On a date with no
	// dinner, the request plans it; on a full date, the server says why not.
	const asksLabels = $derived(dinners.length > 0 && dinners.length < MAX_DINNERS);

	/**
	 * Whether Add asks first: for a dish, which dinner when several can have it, or the labels for a
	 * new one when none can; for a restaurant, the labels for its new dinner.
	 */
	function asks(request: DishRequest): boolean {
		if (request.kind === 'restaurant') return asksLabels;
		return withDishes.length > 1 || (withDishes.length === 0 && asksLabels);
	}

	/** The form action that adds the request to the date. */
	function actionFor(request: DishRequest): string {
		return request.kind === 'dish' ? '?/promoteDishRequest' : '?/promoteRestaurantRequest';
	}

	/** What the sheet says about the new dinner a request goes on, with the labels it asks for. */
	function newDinnerText(request: DishRequest, count: number): string {
		const labels =
			count === 1
				? 'Give each dinner a label, such as Kids or Adults.'
				: 'Give it a label, such as Kids or Adults.';
		if (request.kind === 'restaurant') {
			return `${request.name} goes on a new Eating out dinner. ${labels}`;
		}
		const why =
			count === 1
				? "This day's dinner can't have dishes"
				: "None of this day's dinners can have dishes";
		return `${why}, so ${request.name} goes on a new Cooking at home dinner. ${labels}`;
	}

	let problem = $state('');
	let status = $state('');
	let statusElement = $state<HTMLElement>();
	let busy = $state(false);
	let editor = $state<ReturnType<typeof EditRequest>>();
	// The request whose Add was refused because its dish is already on that dinner, which the
	// message offers to remove, under Requests or in the sheet (MEA-198).
	let removable = $state<DishRequest | null>(null);

	// What the sheet asks about, as the page showed the date when it opened, so a reload meanwhile
	// doesn't change the question. A refusal asks again from the date as it is now (MEA-146).
	let asked = $state<{
		request: DishRequest;
		choices: { id: number; label: string | null }[];
		count: number;
	} | null>(null);
	let open = $state(false);
	let sheetProblem = $state('');
	let first = $state('');
	let label = $state('');

	/** What the sheet asks about the request, from the date's dinners as the page shows them. */
	function question(request: DishRequest) {
		return {
			request,
			// A restaurant never goes on a dinner the date has.
			choices:
				request.kind === 'dish'
					? withDishes.map((dinner) => ({ id: dinner.id, label: dinner.label }))
					: [],
			count: dinners.length
		};
	}

	function ask(request: DishRequest) {
		asked = question(request);
		first = '';
		label = '';
		sheetProblem = '';
		open = true;
	}

	/**
	 * Once the dinners have reloaded after the sheet's Add was refused, asks again from them,
	 * keeping what was typed, so the next try can go through (MEA-146). When Add asks nothing now,
	 * such as for a dish once one of the date's dinners can have it, the sheet closes and the
	 * message shows with the requests, as for an Add that doesn't ask.
	 */
	function askAgain(request: DishRequest) {
		if (asks(request)) {
			asked = question(request);
			return;
		}
		problem = sheetProblem;
		sheetProblem = '';
		open = false;
	}

	function failureIn(result: ActionResult): string | null {
		if (result.type === 'failure') {
			return failureMessage(result.data);
		}
		if (result.type === 'error' && result.status === 404) return GONE;
		return null;
	}

	/**
	 * Sends a request's Add. A form keeps the function it was set up with, and Edit can change the
	 * request's name and note since, so `current` gives the request as the page shows it when Add
	 * is sent.
	 */
	function submitFor(current: () => DishRequest): SubmitFunction {
		return ({ cancel }) => {
			if (busy) return cancel();
			busy = true;
			problem = '';
			sheetProblem = '';
			status = '';
			removable = null;
			const fromSheet = open;
			const request = current();
			const showing = stillShowing();
			return async ({ result, update }) => {
				try {
					// Once another page shows, the answer leaves it as the person has it (MEA-323).
					if (await finishedElsewhere(result, showing)) return;
					const message = failureIn(result);
					if (message !== null) {
						if (fromSheet) sheetProblem = message === DINNER_CHANGED ? DAY_CHANGED : message;
						else problem = message;
						if (result.type === 'failure' && result.data?.onDinner === true) removable = request;
						// Shows the date's dinners and the requests as they are now.
						await reloadDinner();
						if (fromSheet) askAgain(request);
						return;
					}
					// Landing on the action's address would take someone who left the page meanwhile
					// back to it. They stay where they went (design 7, Dinner; MEA-315).
					if (result.type !== 'success') {
						await update({ navigate: false, reset: false });
						return;
					}
					open = false;
					await update({ navigate: false, reset: false });
					// The note goes on the dinner only while its date shows, not on the date a swipe,
					// Back or Forward opened meanwhile (MEA-323).
					if (!showing()) return;
					await tick();
					const { dinnerId } = result.data as { dinnerId: number };
					onadded(dinnerId, request.note);
					const to = dinners.find((dinner) => dinner.id === dinnerId)?.label;
					status = to ? `Added ${request.name} to ${to}.` : `Added ${request.name}.`;
					// The request's Add went with it, and SvelteKit moves focus to the top of the page
					// after a form succeeds, so focus goes to what happened, which reads it out.
					await tick();
					statusElement?.focus();
				} finally {
					busy = false;
				}
			};
		};
	}

	// Sent from the sheet, for the request it asked about.
	const submitAsked: SubmitFunction = (input) => {
		if (!asked) return input.cancel();
		const { request } = asked;
		return submitFor(() => request)(input);
	};

	/**
	 * Sends Remove request, which closes the sheet, since the request it asks about is gone, and says
	 * what happened as Add does. When someone completed or removed the request meanwhile, the page
	 * shows the requests as they are now (6.11).
	 */
	const submitRemove: SubmitFunction = ({ cancel }) => {
		const request = removable;
		if (busy || !request) return cancel();
		busy = true;
		problem = '';
		sheetProblem = '';
		status = '';
		const showing = stillShowing();
		return async ({ result, update }) => {
			try {
				if (await finishedElsewhere(result, showing)) return;
				open = false;
				if (result.type === 'failure') {
					problem = failureMessage(result.data);
					return;
				}
				if (result.type === 'error' && result.status === 404) {
					await reloadDinner();
					return;
				}
				// As with Add, someone who left the page meanwhile stays where they went.
				await update({ navigate: false, reset: false });
				if (result.type !== 'success') return;
				status = `Removed the ${request.name} request.`;
				// Remove request went with the message, so focus goes to what happened, which reads it
				// out.
				await tick();
				statusElement?.focus();
			} finally {
				busy = false;
			}
		};
	};
</script>

<!-- An Add's message. When the dish is already on that dinner, Remove request beside it sends the
     form under Requests, since the sheet's message is in Add's form, which can't hold another. -->
{#snippet refused(message: string)}
	<div class="refused">
		<p class="error" role="alert">{message}</p>
		{#if removable}<button form="{uid}-remove">Remove request</button>{/if}
	</div>
{/snippet}

<!-- Any form sent, as the person goes on, takes the last message away, with its Remove request. -->
<svelte:document
	onsubmit={() => {
		problem = '';
		status = '';
		removable = null;
	}}
/>

<section class="card requests" aria-labelledby="{uid}-heading">
	<h2 id="{uid}-heading">Requests</h2>
	{#if status}<p class="status" tabindex="-1" bind:this={statusElement}>{status}</p>{/if}
	{#if problem}{@render refused(problem)}{/if}
	{#if removable}
		<form id="{uid}-remove" method="POST" action="?/removeRequest" use:enhance={submitRemove}>
			<input type="hidden" name="id" value={removable.id} />
		</form>
	{/if}
	<RequestList requests={requests}>
		{#snippet controls(request)}
			<button
				type="button"
				class="quiet"
				aria-label="Edit {request.name}"
				onclick={(event) => editor?.edit(request, event.currentTarget)}>Edit</button
			>
			<form
				method="POST"
				action={actionFor(request)}
				use:enhance={send(submitFor(() => request))}
			>
				<input type="hidden" name="requestId" value={request.id} />
				{#if request.kind === 'dish' && only}
					<input type="hidden" name="dinnerId" value={only.id} />
				{/if}
				<button
					aria-label="Add {request.name}"
					onclick={(event) => {
						if (!asks(request)) return;
						event.preventDefault();
						ask(request);
					}}>Add</button
				>
			</form>
		{/snippet}
	</RequestList>
</section>

<Sheet bind:open title="Add {asked?.request.name ?? ''}">
	{#if asked}
		<form method="POST" action={actionFor(asked.request)} use:enhance={send(submitAsked)}>
			<input type="hidden" name="requestId" value={asked.request.id} />
			{#if asked.choices.length > 1}
				<p>Which dinner should it go on?</p>
				<div class="choices">
					{#each asked.choices as choice (choice.id)}
						<button name="dinnerId" value={choice.id}>{choice.label}</button>
					{/each}
				</div>
			{:else}
				<p>{newDinnerText(asked.request, asked.count)}</p>
				<DinnerLabels showFirst={asked.count === 1} bind:first bind:label />
			{/if}
			{#if sheetProblem}{@render refused(sheetProblem)}{/if}
			<div class="row">
				{#if asked.choices.length <= 1}<button class="primary">Add</button>{/if}
				<button type="button" onclick={() => (open = false)}>Cancel</button>
			</div>
		</form>
	{/if}
</Sheet>

<EditRequest {dishes} {stillShowing} bind:this={editor} />

<style>
	/* Set apart from the dinners above it. A long name without spaces still wraps. */
	.requests {
		margin-top: 1.5rem;
		overflow-wrap: anywhere;
	}

	h2 {
		margin-bottom: 0.25rem;
	}

	.status {
		margin: 0 0 0.25rem;
		font-weight: 700;
		color: var(--received);
	}

	/* Remove request beside the message, or under it when they don't fit. */
	.refused {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}

	.refused .error {
		flex: 1 1 10rem;
		min-width: 0;
		margin: 0;
	}

	/* One button per dinner, its label, two by two on a phone. */
	.choices {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 0.5rem;
		margin-bottom: 1rem;
	}
</style>
