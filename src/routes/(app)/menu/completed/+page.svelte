<script lang="ts">
	import RequestDetails from '#lib/components/RequestDetails.svelte';
	import { formatDateLabel } from '#lib/dates.ts';

	let { data } = $props();
</script>

<svelte:head>
	<title>Completed requests · Meals</title>
</svelte:head>

<a class="link-tap back" href="/menu">‹ Menu</a>

<h1>Completed requests</h1>

<!-- Newest first, each as it was asked for, then when it was completed, and nothing to change it
     (6.12; MEA-316). -->
{#if data.completed.length === 0}
	<p class="muted">No completed requests yet.</p>
{:else}
	<section class="card completed">
		<ul class="list">
			{#each data.completed as request (request.id)}
				<li>
					<RequestDetails {request} />
					<span class="muted">
						Completed {formatDateLabel(request.completedOn, { today: data.today })}
					</span>
				</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.back {
		font-weight: 700;
	}

	.completed {
		overflow-wrap: anywhere;
	}

	/* What it asks for, its note, who asked and when it was completed, each on a line of its own. */
	.completed li {
		display: flex;
		flex-direction: column;
	}
</style>
