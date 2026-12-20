<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import Feedback from '#lib/components/Feedback.svelte';
	import Help from '#lib/components/Help.svelte';

	let { data, children } = $props();
	let menu = $state<HTMLDetailsElement>();
	let summary: HTMLElement;

	// Following a link in the More menu closes it. Not when the page first loads: More tapped
	// before the page's script started is already open, and stays so.
	afterNavigate(({ type }) => {
		if (type !== 'enter' && menu) menu.open = false;
	});

	// A tap outside the More menu or Escape closes it too, so a tap meant for the page doesn't
	// land on one of its links (design 7). Focus in the menu goes back to More rather than
	// staying on a link that's now hidden; focus elsewhere, such as in a search box, stays.
	function closeMenu() {
		if (!menu?.open) return;
		if (menu.contains(document.activeElement)) summary.focus();
		menu.open = false;
	}

	// A tab stays current on the pages under it, such as Items under Groceries.
	function current(path: string): 'page' | undefined {
		const { pathname } = page.url;
		return pathname === path || pathname.startsWith(`${path}/`) ? 'page' : undefined;
	}
</script>

<!-- A release added since the person last opened What's new (design 7). -->
{#snippet dot()}
	{#if data.whatsNew}
		<span class="dot"><span class="visually-hidden">new</span></span>
	{/if}
{/snippet}

<svelte:document
	onpointerdown={(event) => {
		if (!menu?.contains(event.target as Node)) closeMenu();
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape') closeMenu();
	}}
/>

<!-- The tab bar comes after the page, so a keyboard's first Tab reaches this way to it, shown
     only while it has focus (design 7; MEA-219). -->
<a class="skip no-print" href="#tab-groceries">Skip to tabs</a>

<header class="no-print">
	<div class="bar">
		<a class="brand link-tap" href="/groceries">Meals</a>
		<Help />
		<details class="menu" bind:this={menu}>
			<!-- Not "Menu", which is the menu of dinners in the tab bar. -->
			<summary data-tour="more" bind:this={summary}>More{@render dot()}</summary>
			<nav aria-label="More">
				<a href="/groceries/items">Items</a>
				<a href="/groceries/history">Grocery History</a>
				<a href="/reports">Reports</a>
				<a href="/household">Household</a>
				<!-- Preloading on hover would run its load, which clears the dot (design 7). -->
				<a href="/whats-new" data-sveltekit-preload-data="false">What's new{@render dot()}</a>
				{#if data.user.isAdmin}
					<a href="/admin">Admin</a>
				{/if}
				<form method="POST" action="/logout">
					<button class="quiet">Sign out</button>
				</form>
			</nav>
		</details>
	</div>
</header>

<main class="page">
	{@render children()}
</main>

<Feedback />

<!-- Phone-style tabs at the bottom (design 7). -->
<nav class="tabs no-print" aria-label="Main">
	<a
		id="tab-groceries"
		href="/groceries"
		aria-current={current('/groceries')}
		data-tour="groceries"
	>
		<svg viewBox="0 0 24 24" aria-hidden="true">
			<path d="M7 10a5 5 0 0 1 10 0" />
			<path d="M3 10h18l-2 10H5z" />
			<path d="M9.5 14v3M14.5 14v3" />
		</svg>
		Groceries
	</a>
	<a href="/menu" aria-current={current('/menu')} data-tour="menu">
		<svg viewBox="0 0 24 24" aria-hidden="true">
			<rect x="3" y="5" width="18" height="16" rx="2" />
			<path d="M3 10h18M8 3v4M16 3v4" />
		</svg>
		Menu
	</a>
	<a href="/recipes" aria-current={current('/recipes')} data-tour="recipes">
		<svg viewBox="0 0 24 24" aria-hidden="true">
			<path d="M3 5h6a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H3z" />
			<path d="M21 5h-6a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h7z" />
		</svg>
		Recipes
	</a>
</nav>

<style>
	/* Skip to tabs is only for screen readers until a keyboard focuses it (MEA-219). */
	.skip:not(:focus-visible) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* Then it shows over the header's left end, where it stays when the page is scrolled, so
	   focusing it leaves the page where it is (design 8). */
	.skip:focus-visible {
		position: fixed;
		top: calc(0.5rem + env(safe-area-inset-top));
		left: 1rem;
		z-index: 30;
		display: flex;
		align-items: center;
		min-height: var(--tap);
		padding: 0 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow);
		font-weight: 700;
		text-decoration: none;
	}

	header {
		position: sticky;
		top: 0;
		z-index: 20;
		background: var(--bg);
		border-bottom: 1px solid var(--border);
		padding-top: env(safe-area-inset-top);
	}

	/* The header stays on screen, so focusing what's in it, as a tap or a click does, doesn't
	   scroll the page. Moved down by the room html keeps clear under the header, each control
	   counts as below that room rather than hidden in it (design 8; MEA-168). Not the Help
	   sheet's controls, which scroll within the sheet. */
	header :global(:not(dialog, dialog *)) {
		scroll-margin: calc(-1 * var(--below-header)) 0 var(--below-header);
	}

	/* On a short screen, such as a phone held sideways or a computer zoomed to 400%, the header
	   scrolls away with the page, which then gets most of the screen; the tab bar stays (design
	   7; MEA-220). Relative rather than static, so it keeps its z-index and the More menu still
	   opens over the page. What's in the header is then scrolled to like the rest of the page.
	   The same height as in app.css. */
	@media (max-height: 30rem) {
		header {
			position: relative;
		}

		header :global(:not(dialog, dialog *)) {
			scroll-margin: 0;
		}
	}

	.bar {
		max-width: 40rem;
		margin: 0 auto;
		padding: 0.25rem 1rem;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--header-height);
	}

	/* Meals on the left, and Help and More together on the right. The household's name stays on
	   Household, not here (design 7; MEA-306). */
	.brand {
		margin-inline-end: auto;
		font-family: var(--font-heading);
		font-size: 1.5rem;
		font-weight: 700;
		color: var(--accent);
		text-decoration: none;
	}

	.menu {
		position: relative;
	}

	summary {
		list-style: none;
		cursor: pointer;
		font-weight: 700;
		min-height: var(--tap);
		display: flex;
		align-items: center;
		padding: 0 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	summary::-webkit-details-marker {
		display: none;
	}

	.menu nav {
		position: absolute;
		right: 0;
		top: calc(100% + 6px);
		min-width: 12rem;
		display: flex;
		flex-direction: column;
		padding: 0.5rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
	}

	.menu a,
	.menu button {
		display: flex;
		align-items: center;
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: 8px;
		color: var(--text);
		text-decoration: none;
		font-weight: 600;
	}

	.menu button {
		width: 100%;
		justify-content: flex-start;
		color: var(--accent);
	}

	.dot {
		display: inline-block;
		flex-shrink: 0;
		width: 0.5rem;
		height: 0.5rem;
		margin-left: 0.375rem;
		border-radius: 50%;
		background: var(--accent);
	}

	/* A Windows contrast theme puts its own colors in place of the page's, which would leave the
	   dot the color of what's behind it. A system color is the theme's own, which it keeps, so the
	   dot takes the one the theme gives what's highlighted (design 8; MEA-312). */
	@media (forced-colors: active) {
		.dot {
			background: Highlight;
		}
	}

	.menu a:hover {
		background: var(--surface-sunk);
	}

	/* Room for the tab bar and the feedback button above it, so they never cover the end of a
	   page. */
	main {
		padding-bottom: calc(
			var(--tabs-height) + var(--feedback-size) + 2rem + env(safe-area-inset-bottom)
		);
	}

	.tabs {
		position: fixed;
		inset: auto 0 0;
		z-index: 20;
		display: flex;
		justify-content: center;
		background: var(--surface);
		border-top: 1px solid var(--border);
		padding-bottom: env(safe-area-inset-bottom);
	}

	.tabs a {
		flex: 1;
		max-width: 10rem;
		min-height: var(--tabs-height);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.125rem;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 700;
		text-decoration: none;
	}

	/* Color plus a bar along the top, so the current tab doesn't rely on color alone. The bar is a
	   border, which a Windows contrast theme draws in its own colors, where it would drop a box
	   shadow (design 8; MEA-229). As much room under the label keeps it in line with the other
	   tabs'. */
	.tabs a[aria-current='page'] {
		color: var(--accent);
		border-top: 3px solid var(--accent);
		padding-bottom: 3px;
	}

	.tabs svg {
		width: 24px;
		height: 24px;
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	@media print {
		main {
			padding: 0;
		}
	}
</style>
