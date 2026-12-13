<script lang="ts">
	import { page } from '$app/state';

	let { data } = $props();
	const next = $derived(page.url.searchParams.get('next'));
	const signIn = $derived(next ? `/login/google?next=${encodeURIComponent(next)}` : '/login/google');
</script>

<main class="page login">
	<h1>Meals</h1>
	<p class="muted">Groceries, recipes and dinner plans for your household.</p>
	{#if data.message}<p class="error" role="alert">{data.message}</p>{/if}
	<a class="button primary" href={signIn} data-sveltekit-reload>Sign in with Google</a>
	<p class="muted small">Meals is invite-only. Use the Google account you were invited with.</p>
	<p class="small"><a class="link-tap" href="/privacy">Privacy</a></p>
</main>

<style>
	.login {
		text-align: center;
		padding-top: 18vh;
	}

	h1 {
		font-size: 2.6rem;
		color: var(--accent);
	}

	.small {
		font-size: 0.9rem;
		margin-top: 1.5rem;
	}
</style>
