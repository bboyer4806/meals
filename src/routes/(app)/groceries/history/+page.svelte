<script lang="ts">
	import ItemThumb from '#lib/components/ItemThumb.svelte';
	import SearchBox from '#lib/components/SearchBox.svelte';
	import { formatDateLabel } from '#lib/dates.ts';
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
				<li class="row">
					<ItemThumb photoKey={line.itemPhotoKey} size={40} />
					<span class="grow">
						<strong>{line.itemName}</strong>
						{formatQuantity(line.quantity)}{line.unit ? ` ${line.unit}` : ''}
						{#if line.note}<small class="muted">{line.note}</small>{/if}
					</span>
					<span class="muted">{line.storeName}</span>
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

<style>
	small { display: block; overflow-wrap: anywhere; }
	.back {
		font-weight: 700;
	}

	.search {
		margin-bottom: 1rem;
	}
</style>
