<script lang="ts">
	import { DINNER_TYPE_LABELS } from '../menu.ts';
	import type { DishRequest } from '../server/data/requests.ts';
	// Only an active request comes with its recipe's link, so a completed one shows none (MEA-339).
	let { request }: { request: DishRequest & { recipeLink?: string | null } } = $props();
</script>

{#if request.kind === 'dish'}
	<a class="dish link-tap" href="/recipes/{request.dishId}">{request.name}</a>
	{#if request.recipeLink}
		<a
			class="recipe-link link-tap"
			href={request.recipeLink}
			target="_blank"
			rel="noopener noreferrer"
			aria-label="Recipe link for {request.name}">Recipe link</a
		>
	{/if}
{:else}
	<span class="kind">{DINNER_TYPE_LABELS.eat_out}</span>
	<span class="restaurant">{request.name}</span>
{/if}
{#if request.note}<span class="request-note">{request.note}</span>{/if}
<span class="muted">Asked by {request.askedBy}</span>

<style>
	.dish, .restaurant { font-weight: 700; }
	.recipe-link { align-self: start; }
	.kind { font-size: 0.8rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
	.request-note { white-space: pre-line; }
</style>
