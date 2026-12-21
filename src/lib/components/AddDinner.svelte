<script lang="ts">
	import { failureMessage } from '#lib/submit.ts';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { finishedElsewhere, reloadDinner, stillShowing } from '../dinner-changes.ts';
	import { DAY_CHANGED, DINNER_CHANGED } from '../menu.ts';
	import DinnerLabels from './DinnerLabels.svelte';
	import Sheet from './Sheet.svelte';

	// Add a dinner (design 6.9, 7): another dinner on a planned date, such as one for the kids and
	// one for the adults. Every dinner on a date with more than one has a label, so the second
	// asks for both labels at once: the first dinner's and the new one's.
	let {
		count,
		send,
		onadded
	}: {
		/** How many dinners the date has now. */
		count: number;
		/** Sends one of the page's own changes, so the reload after it keeps what's typed. */
		send: (submit: SubmitFunction) => SubmitFunction;
		/** After the new dinner shows. */
		onadded: () => void;
	} = $props();

	let open = $state(false);
	let problem = $state('');
	let first = $state('');
	let label = $state('');
	// The count the sheet opened with, so a reload meanwhile doesn't change what it asks. A refusal
	// sets it again from the date as it is now (MEA-146).
	let asked = $state(1);

	function show() {
		asked = count;
		first = '';
		label = '';
		problem = '';
		open = true;
	}

	const submit: SubmitFunction = () => {
		problem = '';
		const showing = stillShowing();
		return async ({ result, update }) => {
			if (await finishedElsewhere(result, showing)) return;
			if (result.type === 'failure') {
				const error = failureMessage(result.data);
				problem = error === DINNER_CHANGED ? DAY_CHANGED : error;
				// Shows the date's dinners as they are now, such as one someone else added, and asks
				// for the labels they need, so the next try can go through (MEA-146).
				await reloadDinner();
				asked = count;
				return;
			}
			if (result.type === 'success') open = false;
			// Landing on the action's address would take someone who left the page meanwhile back
			// to it. They stay where they went (design 7, Dinner; MEA-315).
			await update({ navigate: false, reset: false });
			// Focus goes to the new dinner only while its date shows, not to the last dinner of the
			// date a swipe, Back or Forward opened meanwhile (MEA-323).
			if (result.type === 'success' && showing()) onadded();
		};
	};
</script>

<button type="button" onclick={show}>Add a dinner</button>

<Sheet bind:open title="Add a dinner">
	<form method="POST" action="?/addDinner" use:enhance={send(submit)}>
		{#if asked === 1}<p>Give each dinner a label, such as Kids or Adults.</p>{/if}
		<DinnerLabels showFirst={asked === 1} bind:first bind:label />
		{#if problem}<p class="error" role="alert">{problem}</p>{/if}
		<div class="row">
			<button class="primary">Add dinner</button>
			<button type="button" onclick={() => (open = false)}>Cancel</button>
		</div>
	</form>
</Sheet>
