<script lang="ts">
	import { tick } from 'svelte';
	import { deserialize, enhance, type SubmitFunction } from '$app/forms';
	import { finishedElsewhere, reloadDinner, stillShowing } from '../dinner-changes.ts';
	import { filterCopyGroups } from '../copy-groups.ts';
	import { formatDateLabel } from '../dates.ts';
	import { DINNER_TYPE_LABELS } from '../menu.ts';
	import type { CopyGroup } from '../server/data/dinners.ts';
	import { failureMessage, UNREACHABLE, WENT_WRONG } from '../submit.ts';
	import Sheet from './Sheet.svelte';

	// Copy a dinner (design 6.9, Q3, Q30): past dinners grouped by their dishes, most made first.
	// Typing keeps the groups with a matching dish, most recent first. Copying sets this dinner's
	// type and dishes and keeps its note and servings (2.3), so it asks before replacing dishes. It
	// sends the group's dishes, so it copies exactly the ones shown, or says to pick again. It asks
	// for the groups each time it opens, since the page doesn't send them, so the page and the
	// reload after every change stay small however long the household's history grows (MEA-102).
	let {
		dinnerId,
		dishCount,
		today,
		send
	}: {
		/** The dinner the page shows, if any, so a copy doesn't land on another one. */
		dinnerId: number | undefined;
		/** How many dishes this dinner has now. */
		dishCount: number;
		today: string;
		/**
		 * Sends one of the page's own changes. A copy onto a date with no dinner plans it, and the
		 * page keeps what's typed in its note and servings.
		 */
		send: (submit: SubmitFunction) => SubmitFunction;
	} = $props();

	const uid = $props.id();
	let open = $state(false);
	let search = $state('');
	// The past dinners as the server last gave them, or null while they're on their way or when
	// they didn't come.
	let groups = $state<CopyGroup[] | null>(null);
	// How many times the sheet has asked for them, so only the latest answer shows.
	let asked = 0;
	let confirming = $state<CopyGroup | null>(null);
	let problem = $state('');
	let searchInput = $state<HTMLInputElement>();
	let replaceButton = $state<HTMLButtonElement>();
	let opener = $state<HTMLButtonElement>();

	// Copying the group whose latest dinner is this one would change nothing, so it's left out.
	const offered = $derived((groups ?? []).filter((group) => group.dinnerId !== dinnerId));
	const shown = $derived(filterCopyGroups(offered, search));
	const noMatches = $derived(`No past dinners with “${search.trim()}”.`);
	// What a screen reader hears after each change to the search (MEA-171).
	const results = $derived(
		shown.length === 0
			? noMatches
			: `${shown.length} past ${shown.length === 1 ? 'dinner' : 'dinners'}`
	);

	function show() {
		search = '';
		confirming = null;
		problem = '';
		groups = null;
		open = true;
		void getGroups();
	}

	/**
	 * The past dinners to copy as they are now, or what the sheet says when they don't come (6.11).
	 * The page's copyGroups action changes nothing.
	 */
	async function pastDinners(): Promise<CopyGroup[] | string> {
		try {
			const response = await fetch('?/copyGroups', {
				method: 'POST',
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' },
				body: new URLSearchParams()
			});
			const result = deserialize(await response.text());
			if (result.type !== 'success') return WENT_WRONG;
			return (result.data as { groups: CopyGroup[] }).groups;
		} catch {
			// No connection, or an answer from something else, such as a proxy.
			return UNREACHABLE;
		}
	}

	/** Shows the past dinners as they are now, or why they didn't come. Opening again tries again. */
	async function getGroups(): Promise<void> {
		const asking = ++asked;
		const answer = await pastDinners();
		if (asking !== asked) return;
		if (typeof answer === 'string') {
			groups = null;
			problem = answer;
		} else {
			groups = answer;
		}
	}

	/** Asking replaces the list, so focus moves to the question's answer, and back again. */
	async function confirm(group: CopyGroup | null) {
		confirming = group;
		await tick();
		if (group) replaceButton?.focus();
		else searchInput?.focus();
	}

	function names(group: CopyGroup): string {
		return group.dishes.map((dish) => dish.name).join(', ');
	}

	function dishIds(group: CopyGroup): string {
		return group.dishes.map((dish) => dish.dishId).join(',');
	}

	/**
	 * How many times the group was made and when last, after the type a copy sets when it isn't
	 * Cooking at home, such as "Bringing a dish · Made Fri, Oct 23", so nobody changes a dinner's
	 * type without seeing it (6.9, MEA-199).
	 */
	function made(group: CopyGroup): string {
		const last = group.lastMade === today ? 'today' : formatDateLabel(group.lastMade, { today });
		const when =
			group.timesMade === 1 ? `Made ${last}` : `Made ${group.timesMade} times, last ${last}`;
		return group.type === 'cook' ? when : `${DINNER_TYPE_LABELS[group.type]} · ${when}`;
	}

	const submit: SubmitFunction = () => {
		problem = '';
		const showing = stillShowing();
		return async ({ result, update }) => {
			// Once another page shows, the answer leaves it as the person has it (MEA-323).
			if (await finishedElsewhere(result, showing)) return;
			if (result.type === 'failure') {
				problem = failureMessage(result.data);
				// Shows this dinner's dishes and the past dinners as they are now.
				await Promise.all([reloadDinner(), getGroups()]);
				await confirm(null);
				return;
			}
			// Landing on the action's address would take someone who left the page meanwhile back
			// to it. They stay where they went (design 7, Dinner; MEA-315).
			if (result.type !== 'success') {
				await update({ navigate: false, reset: false });
				return;
			}
			open = false;
			await update({ navigate: false, reset: false });
			// SvelteKit moves focus to the top of the page after a form succeeds. The sheet's
			// button gets it back, as when the sheet closes.
			await tick();
			opener?.focus();
		};
	};
</script>

{#snippet shownDinner()}
	{#if dinnerId !== undefined}<input type="hidden" name="dinnerId" value={dinnerId} />{/if}
{/snippet}

<button type="button" onclick={show} bind:this={opener}>Copy a dinner</button>

<Sheet bind:open title="Copy a dinner">
	<!-- Only while it's open, so the page doesn't keep the past dinners it listed, however many,
	     once it closes (MEA-144). Unlike a sheet whose button closes it as it submits, its forms
	     close it only once their answer has come. -->
	{#if open}
		{#if problem}<p class="error" role="alert">{problem}</p>{/if}
		{#if confirming}
			<p>
				Replace the {dishCount === 1 ? 'dish' : `${dishCount} dishes`} on this dinner with
				{names(confirming)}?
			</p>
			<form method="POST" action="?/copy" use:enhance={send(submit)}>
				<input type="hidden" name="dishIds" value={dishIds(confirming)} />
				{@render shownDinner()}
				<input type="hidden" name="replaceDishes" value="1" />
				<div class="row">
					<button class="primary" bind:this={replaceButton}>Replace dishes</button>
					<button type="button" onclick={() => confirm(null)}>Back</button>
				</div>
			</form>
		{:else if groups === null}
			<!-- On their way, unless the problem above says they didn't come. -->
			{#if !problem}<p class="muted" role="status">Loading past dinners…</p>{/if}
		{:else if offered.length === 0}
			<!-- This dinner's own group isn't offered, so it can be the only past dinner. -->
			<p class="muted">No past dinners to copy yet.</p>
		{:else}
			<label class="visually-hidden" for="{uid}-search">Search by dish</label>
			<!-- Finding a past dinner is what the sheet is for, so the search takes focus as it shows:
			     once the past dinners have come, from Close, where opening put it, and after Back
			     (6.9, MEA-201). -->
			<input
				id="{uid}-search"
				type="search"
				placeholder="Search by dish"
				maxlength="80"
				autocomplete="off"
				bind:value={search}
				bind:this={searchInput}
				{@attach (input) => input.focus()}
			/>
			<!-- There with the search box, so a screen reader announces what each change to the search
				leaves. Each change puts its words in as new text, so they're announced even when the
				last change's were the same (MEA-171). -->
			<p class="visually-hidden" role="status">{#key search}{results}{/key}</p>
			{#if shown.length > 0}
				<form method="POST" action="?/copy" use:enhance={send(submit)}>
					{@render shownDinner()}
					<ul class="groups">
						{#each shown as group (group.dinnerId)}
							<li>
								<!-- With dishes to replace, it asks first; otherwise it copies right away. -->
								<button
									class="group"
									name="dishIds"
									value={dishIds(group)}
									onclick={(event) => {
										if (dishCount === 0) return;
										event.preventDefault();
										void confirm(group);
									}}
								>
									<span class="names">{names(group)}</span>
									<span class="made">{made(group)}</span>
								</button>
							</li>
						{/each}
					</ul>
				</form>
			{:else}
				<p class="muted none">{noMatches}</p>
			{/if}
		{/if}
	{/if}
</Sheet>

<style>
	input[type='search'] {
		margin-bottom: 0.5rem;
	}

	.groups {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.5rem;
	}

	.group {
		width: 100%;
		flex-direction: column;
		align-items: flex-start;
		gap: 0;
		text-align: left;
	}

	.names {
		overflow-wrap: anywhere;
	}

	.made {
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--muted);
	}

	.none {
		margin-top: 0.5rem;
	}
</style>
