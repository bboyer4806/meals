<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { onDestroy, tick } from 'svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { reloadDinner, stillShowing } from '../dinner-changes.ts';
	import { formatDateLabel } from '../dates.ts';
	import { addDays, isDate } from '../menu.ts';
	import Sheet from './Sheet.svelte';

	// Move to another date (design 2.2.2): "we didn't make Tuesday's dinner, let's do it
	// Wednesday", so the next day is filled in. All of the date's dinners move together, and any
	// already on that date swap places with them (6.9). The page then opens the new date. Move,
	// beside the date at the top of the page, opens it (7; MEA-303).
	let {
		date,
		today,
		count,
		dinnerId,
		canLeave,
		keepAsking,
		onlost,
		send
	}: {
		date: string;
		/** So a new date in another year says its year (MEA-150). */
		today: string;
		/** How many dinners the date has. */
		count: number;
		/** A dinner the page shows, so the move doesn't take others someone put there instead. */
		dinnerId: number;
		/** Asks about anything unsaved that opening the new date would drop; false to stay. */
		canLeave: () => boolean;
		/** Says the move didn't happen, so leaving later asks about it again. */
		keepAsking: () => void;
		/**
		 * Shows a failure on the page instead, when the reload after it took Move off the page
		 * (someone cleared the dinner meanwhile).
		 */
		onlost: (message: string) => void;
		/** Sends one of the page's own changes. */
		send: (submit: SubmitFunction) => SubmitFunction;
	} = $props();

	const uid = $props.id();
	let open = $state(false);
	let to = $state('');
	let problem = $state('');
	let swap = $state<{ to: string; names: string; token: string } | null>(null);

	// Set once Move is off the page.
	let removed = false;
	onDestroy(() => (removed = true));

	// Set when the person goes elsewhere after a move was sent, so an error for it leaves them there.
	let left = false;

	/** The person is going elsewhere, so an error for a move on its way leaves them there. */
	export function leaving(): void {
		left = true;
	}

	$effect(() => {
		if (!open && swap) {
			keepAsking();
			swap = null;
		}
	});

	export function show() {
		swap = null;
		to = addDays(date, 1);
		problem = '';
		open = true;
	}

	const submit: SubmitFunction = ({ cancel }) => {
		// Moving opens the new date, so anything unsaved is asked about before the dinner moves.
		if (!canLeave()) return cancel();
		problem = '';
		left = false;
		const showing = stillShowing();
		return async ({ result, update }) => {
			try {
				if (result.type === 'failure' || (result.type === 'error' && result.status === 404)) {
					problem =
						result.type === 'failure'
							? failureMessage(result.data)
							: 'This dinner is no longer on the menu.';
					// Shows the date as it is now, such as another dinner someone moved onto it.
					// Another date's page, after Back or Forward, gets no message (MEA-319).
					await reloadDinner();
					if (removed && showing()) onlost(problem);
					return;
				}
				if (result.type === 'success') {
					swap = (result.data as { confirmSwap: NonNullable<typeof swap> }).confirmSwap;
					return;
				}
				// An error after the person went elsewhere leaves them there as it was: update() would
				// open this date's page again with the error page, or put that page where they went
				// (design 7, Dinner; MEA-320).
				if (result.type === 'error' && left) return;
				if (result.type === 'redirect') {
					swap = null;
					open = false;
				}
				await update();
			} finally {
				// The dinner didn't move, so what's typed on the page is still worth asking about.
				if (result.type !== 'redirect' && !swap) keepAsking();
			}
		};
	};
</script>

<Sheet bind:open title="Move to another date">
	<form method="POST" action="?/move" use:enhance={send(submit)}>
		<input type="hidden" name="dinnerId" value={dinnerId} />
		{#if swap}
			<input type="hidden" name="to" value={swap.to} />
			<input type="hidden" name="confirmSwap" value={swap.token} />
			<p role="alert">{formatDateLabel(swap.to, { today })} has {swap.names}. Swap them?</p>
		{:else}
			<div class="field">
				<label for="{uid}-to">New date</label>
				<input id="{uid}-to" name="to" type="date" required bind:value={to} />
			</div>
			<p class="muted">
				{count === 1
					? 'If that date already has a dinner, the two swap places.'
					: `All ${count} dinners move together. If that date already has dinners, the two dates ` +
						'swap them.'}
			</p>
		{/if}
		{#if problem}<p class="error" role="alert">{problem}</p>{/if}
		<div class="row">
			<button class="primary">{swap ? 'Swap' : isDate(to) ? `Move to ${formatDateLabel(to, { today })}` : 'Move'}</button>
			<button type="button" onclick={() => (open = false)}>Cancel</button>
		</div>
	</form>
</Sheet>
