<script lang="ts">
	import ErrorMessage from '#lib/components/ErrorMessage.svelte';
</script>

<!-- The plain error page, without the app's header and tabs, so Back to Meals leads on: for an
     address that matches no page, a page outside the app, or an error loading the header itself
     (design 7, "Error pages"). -->
<main class="page">
	<ErrorMessage />
	<p><a class="link-tap" href="/">Back to Meals</a></p>
</main>
