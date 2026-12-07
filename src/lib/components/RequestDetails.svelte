<script lang="ts">
	import { DINNER_TYPE_LABELS } from '../menu.ts';
	import type { DishRequest } from '../server/data/requests.ts';
	let { request }: { request: DishRequest } = $props();
</script>

{#if request.kind === 'dish'}
	<a class="dish link-tap" href="/recipes/{request.dishId}">{request.name}</a>
{:else}
	<span class="kind">{DINNER_TYPE_LABELS.eat_out}</span>
	<span class="restaurant">{request.name}</span>
{/if}
{#if request.note}<span class="request-note">{request.note}</span>{/if}
<span class="muted">Asked by {request.askedBy}</span>

<style>
	.dish, .restaurant { font-weight: 700; }
	.kind { font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
	.request-note { white-space: pre-line; }
</style>
