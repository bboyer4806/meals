<script lang="ts">
	import { page } from '$app/state';

	// What both error pages say, in plain words (design 7, "Error pages"; MEA-218). SvelteKit's own
	// message would repeat it ("Not found") or be technical ("Internal Error"), so a 404's and an
	// unexpected error's (500 and up) isn't shown. Other errors' messages are ones Meals wrote for
	// people, such as a 400's or a 403's.
	const notFound = $derived(page.status === 404);
	const message = $derived(!notFound && page.status < 500 ? page.error?.message : undefined);
</script>

<h1>{notFound ? "That page isn't here." : 'Something went wrong. Please try again.'}</h1>
{#if message}
	<p>{message}</p>
{/if}
<!-- Only an unexpected error has one, the id the server's log has for it (4.5). -->
{#if page.error?.id}
	<p>Error ID: {page.error.id}</p>
{/if}
