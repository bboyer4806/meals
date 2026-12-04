<script lang="ts">
	import { formatRating, ratingLabel } from '#lib/recipe-view.ts';

	// The household's rating as Recipe and Recipes show it, such as "★ 4.5 (2)". Screen readers
	// would read its symbols, so they hear it in words instead, such as "Rated 4.5 by 2 people"
	// (section 7, MEA-175).
	let { rating }: { rating: { average: number; count: number } } = $props();
</script>

<span aria-hidden="true">{formatRating(rating)}</span><span class="visually-hidden"
	>{ratingLabel(rating)}</span
>
