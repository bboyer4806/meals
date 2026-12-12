<script lang="ts">
	// An item's image beside its name throughout Groceries (design 7, Item images). An item without
	// one shows an empty square the size the image would be, as Recipes does for a recipe without a
	// photo, so names line up (MEA-294). A dish's recipe photo beside its name on a dinner uses it
	// too, only for a dish with a photo (design 7, Dinner; MEA-269).
	let { photoKey, size }: { photoKey: string | null; size: number } = $props();
</script>

{#if photoKey}
	<img src="/photos/{photoKey}-thumb.jpg" alt="" width={size} height={size} loading="lazy" />
{:else}
	<span class="empty" style:width="{size}px" style:height="{size}px" aria-hidden="true"></span>
{/if}

<style>
	/* The square has the image's corners and the color it shows while it loads. */
	img,
	.empty {
		flex: none;
		border-radius: 8px;
		background: var(--surface-sunk);
	}

	img {
		object-fit: cover;
	}
</style>
