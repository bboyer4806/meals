<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ActiveRequest } from '../server/data/requests.ts';
	import RequestDetails from './RequestDetails.svelte';

	let { requests, controls }: { requests: ActiveRequest[]; controls: Snippet<[ActiveRequest]> } = $props();
</script>

{#if requests.length}
	<ul class="list">
		{#each requests as request (request.id)}
			<li class="request">
				<div class="what"><RequestDetails {request} /></div>
				<div class="request-actions">{@render controls(request)}</div>
			</li>
		{/each}
	</ul>
{:else}
	<p class="muted">No requests yet.</p>
{/if}

<style>
	.request {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 0.5rem;
	}

	.what {
		flex: 1 1 10rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.request-actions {
		display: flex;
		gap: 0.25rem;
		margin-left: auto;
	}

</style>
