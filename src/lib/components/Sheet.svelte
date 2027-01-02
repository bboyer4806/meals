<script lang="ts">
	import type { Snippet } from 'svelte';

	// A panel that slides up from the bottom on phones and is centered on wider screens.
	// Its content stays in the page while closed, so buttons inside a form still submit it.
	// It keeps to the part of the window on screen, the visual viewport. A phone's keyboard
	// covers the bottom of the window, shortening the visual viewport, and leaves the page under
	// it, so the sheet sits just above the keyboard and takes only the room above it, with what
	// doesn't fit scrolling. Its buttons can then be tapped with the keyboard open (design 8,
	// MEA-277).
	let {
		open = $bindable(false),
		title,
		children
	}: { open?: boolean; title: string; children: Snippet } = $props();

	const titleId = $props.id();
	let dialog: HTMLDialogElement;
	let content: HTMLDivElement;
	// Whether the latest press on the sheet started on its backdrop. A mouse pressed in the sheet,
	// such as to select a word in a field, and let go over the backdrop clicks the dialog itself too,
	// but that isn't a tap on the backdrop, so the sheet stays open with what's typed in it
	// (design 7, "Help"; MEA-162).
	let pressedBackdrop = false;

	// A sheet for typing something marks its field data-autofocus, so it opens with focus there
	// rather than on Close (MEA-201). Not autofocus: after each navigation SvelteKit focuses the
	// page's first [autofocus], even one in a closed sheet, which can't take focus, in place of
	// starting the page's Tab order again.
	$effect(() => {
		if (open && !dialog.open) {
			dialog.showModal();
			dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
		}
		if (!open && dialog.open) dialog.close();
	});

	/**
	 * Gives the sheet the visual viewport's top and height, measured from the top of the window.
	 * A sheet made shorter, or with more in it, no longer shows what's at its bottom, so it then
	 * scrolls just far enough to show the field being typed in, if that's where the field is, above
	 * the room the sheet keeps at its bottom (its scroll-padding).
	 */
	function fit() {
		const viewport = window.visualViewport!;
		dialog.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
		dialog.style.setProperty('--visible-height', `${viewport.height}px`);
		const field = document.activeElement;
		if (field === null || !dialog.contains(field)) return;
		const room = parseFloat(getComputedStyle(dialog).scrollPaddingBottom);
		const hidden =
			field.getBoundingClientRect().bottom + room - dialog.getBoundingClientRect().bottom;
		if (hidden > 0) dialog.scrollTop += hidden;
	}

	// As the sheet opens, and while it's open, as the keyboard opens, closes or changes size, as the
	// browser moves the visual viewport within the window, such as to show a focused field, and as
	// what's in the sheet changes height, such as when a field is full and says so (MEA-339).
	$effect(() => {
		if (!open) return;
		fit();
		const viewport = window.visualViewport!;
		viewport.addEventListener('resize', fit);
		viewport.addEventListener('scroll', fit);
		const contentSize = new ResizeObserver(fit);
		contentSize.observe(content);
		return () => {
			viewport.removeEventListener('resize', fit);
			viewport.removeEventListener('scroll', fit);
			contentSize.disconnect();
		};
	});
</script>

<dialog
	bind:this={dialog}
	aria-labelledby={titleId}
	onclose={() => (open = false)}
	onpointerdown={(event) => (pressedBackdrop = event.target === dialog)}
	onclick={(event) => {
		// A click on the dialog itself, rather than its content, is a click on the backdrop. It
		// closes the sheet only when the press started there too.
		if (event.target === dialog && pressedBackdrop) open = false;
	}}
>
	<div class="content" bind:this={content}>
		<!-- Not a header, which screen readers list as a banner landmark (MEA-174). -->
		<div class="head">
			<h2 id={titleId}>{title}</h2>
			<button type="button" class="quiet" aria-label="Close" onclick={() => (open = false)}>
				✕
			</button>
		</div>
		{@render children()}
	</div>
</dialog>

<style>
	/* In the visual viewport, as fit measures it, and no taller than 88% of it (MEA-277). */
	dialog {
		border: none;
		padding: 0;
		top: var(--visible-top);
		bottom: calc(100% - var(--visible-top) - var(--visible-height));
		margin: auto auto 0;
		width: 100%;
		max-width: 40rem;
		max-height: calc(0.88 * var(--visible-height));
		border-radius: 18px 18px 0 0;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow);
		/* Dragging past the end of a long sheet doesn't carry on to the page behind (design 8). */
		overscroll-behavior: contain;
		/* The room left between the field being typed in and a phone's keyboard, as ItemInput leaves
		   between the dish suggestions and the keyboard (MEA-265). */
		scroll-padding-bottom: 8px;
	}

	/* A form that may not fit above a phone's keyboard puts its button in .sheet-submit, which stays
	   at the bottom of the sheet, over the fields scrolled under it, and looks like any other button
	   when nothing scrolls. The gap above it is a shadow, which taps go through, so a tap on what
	   shows of a field under it still gets to the field (MEA-339). */
	.content :global(.sheet-submit) {
		margin: 0 -1rem calc(-1.25rem - env(safe-area-inset-bottom));
		padding: 0 1rem calc(1.25rem + env(safe-area-inset-bottom));
		background: var(--surface);
		box-shadow: 0 -0.5rem var(--surface);
	}

	/* While a field shows its suggestions, they get the button's room instead. */
	dialog:not(:has(:global([role='listbox']))) :global(.sheet-submit) {
		position: sticky;
		bottom: 0;
	}

	/* The field being typed in stays above the button and the gap, with 1.75rem for a line under the
	   field, such as its limit's warning. */
	dialog:has(:global(.sheet-submit)):not(:has(:global([role='listbox']))) {
		scroll-padding-bottom: calc(
			1.75rem + 0.5rem + max(var(--tap), 2.75rem) + 1.25rem + env(safe-area-inset-bottom)
		);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.45);
	}

	@media (min-width: 42rem) {
		dialog {
			margin: auto;
			border-radius: 18px;
		}
	}

	@media (max-width: 41.99rem) and (prefers-reduced-motion: no-preference) {
		dialog[open] {
			animation: slide-up 0.2s ease-out;
		}
	}

	@keyframes slide-up {
		from {
			transform: translateY(100%);
		}
	}

	/* A long name without spaces, such as a dish's, wraps rather than widening the sheet past
	   the screen. The title inherits it. */
	.content {
		padding: 0.75rem 1rem calc(1.25rem + env(safe-area-inset-bottom));
		overflow-wrap: anywhere;
	}

	.head button {
		min-width: var(--tap);
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}

	h2 {
		margin: 0;
	}
</style>
