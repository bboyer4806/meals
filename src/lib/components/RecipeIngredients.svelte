<script lang="ts">
	// A recipe's ingredients in one box, a line each, typed or pasted (design 7, Edit recipe;
	// MEA-300): "1 1/2 cups flour, sifted", a heading as "# For the sauce", and a unit it wouldn't
	// read as one in brackets, as "2 [bags] spinach". Saving reads the lines (ingredient-text.ts),
	// and a failed save's problems with them show under the box, each naming its line.
	let {
		value = $bindable(),
		problems
	}: {
		value: string;
		/** A failed save's problems with the lines, in their order, or none. */
		problems: string[];
	} = $props();
</script>

<p class="muted help" id="ingredients-help">
	One per line, like 1 1/2 cups flour, sifted. Start a heading with #, like # For the sauce. Put
	other units in brackets, like 2 [bags] spinach.
</p>
<textarea
	id="ingredients"
	name="ingredients"
	rows="10"
	maxlength="30000"
	aria-labelledby="ingredients-heading"
	aria-invalid={problems.length > 0 ? true : undefined}
	aria-describedby={problems.length > 0
		? 'ingredients-help ingredients-problem'
		: 'ingredients-help'}
	bind:value
></textarea>
{#if problems.length > 0}
	<ul class="error field-problem" id="ingredients-problem">
		{#each problems as problem, index (index)}
			<li>{problem}</li>
		{/each}
	</ul>
{/if}

<style>
	.help {
		font-size: 0.9rem;
		margin: 0 0 0.25rem;
	}

	ul {
		list-style: none;
		padding: 0;
	}
</style>
