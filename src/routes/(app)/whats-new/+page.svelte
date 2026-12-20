<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';

	let { data } = $props();

	/** How many of the newest releases show in full, without a fold (design 7; MEA-304). */
	const IN_FULL = 3;

	// The layout's dot was worked out before this page's load recorded it as seen.
	onMount(() => {
		invalidate('app:whats-new');
	});

	function formatReleased(date: string): string {
		return new Intl.DateTimeFormat('en-US', {
			timeZone: 'UTC',
			month: 'long',
			day: 'numeric',
			year: 'numeric'
		}).format(new Date(`${date}T00:00:00Z`));
	}
</script>

<svelte:head>
	<title>What's new · Meals</title>
</svelte:head>

<h1>What's new</h1>

<!-- Each older release is a fold of its own, so opening one leaves the others as they are. None
     is kept open, so they're all folded whenever the page opens (design 7; MEA-304). -->
{#each data.releases as release, index (release.version)}
	{#if index < IN_FULL}
		<section class="card">
			<h2>{release.version}</h2>
			<p class="muted">Released {formatReleased(release.released)}</p>
			{@render notes(release.lines)}
		</section>
	{:else}
		<details class="card">
			<summary>
				<h2>{release.version}</h2>
				<span class="muted">Released {formatReleased(release.released)}</span>
			</summary>
			{@render notes(release.lines)}
		</details>
	{/if}
{/each}

{#snippet notes(lines: string[])}
	<ul>
		{#each lines as line, i (i)}
			<li>{line}</li>
		{/each}
	</ul>
{/snippet}

<style>
	/* An older release's header: the arrow, then its version with its date under it, as a release
	   shown in full has them. It covers its card's padding too, so a tap or click anywhere on the
	   header opens or closes the notes (MEA-304). */
	summary {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: center;
		gap: 0.5rem;
		margin: -1rem;
		padding: 1rem;
		/* The card's corners, inside its border, for the focus ring. */
		border-radius: calc(var(--radius) - 1px);
		cursor: pointer;
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	/* Turns down while the notes show, as a store's on the grocery list. Screen readers hear
	   whether the release is open from its header instead. */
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

	summary .muted {
		grid-column: 2;
	}
</style>
