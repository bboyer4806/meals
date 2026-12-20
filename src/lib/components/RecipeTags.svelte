<script lang="ts">
	import { flushSync } from 'svelte';
	import { foldCase, normalizeName } from '../text.ts';

	// A recipe's tags as comma-separated text, with the household's other tags to tap (design 7).
	// Tapping one finishes the tag being typed when it starts the same way, or adds it after the
	// others. The server reads the text the same way: trimmed, and each tag once ignoring case.
	// A problem from a failed save shows under the field (MEA-207). The tags to tap show only while
	// focus is in the field or on one of them, or while some of them finish the tag being typed, so
	// on a phone they don't keep the ingredients a screen further down (MEA-210).
	let {
		value = $bindable(''),
		tags,
		id,
		problem
	}: { value?: string; tags: string[]; id: string; problem?: string } = $props();

	// The server's limit; past it, suggestions would only lead to an error.
	const MAX_TAGS = 10;

	const uid = $props.id();
	let list = $state<HTMLElement>();
	let wrapper: HTMLDivElement;
	// Whether focus is in the field or on a tag to tap.
	let focused = $state(false);
	// Whether a click or tap has started and not been let go.
	let pressing = false;

	const parts = $derived(value.split(',').map(normalizeName));
	const used = $derived(new Set(parts.filter((part) => part !== '').map(foldCase)));
	// The text after the last comma, while it isn't a whole tag yet.
	const typing = $derived.by(() => {
		const last = parts.at(-1) ?? '';
		return tags.some((tag) => foldCase(tag) === foldCase(last)) ? '' : last;
	});

	function finishes(tag: string) {
		return typing !== '' && foldCase(tag).startsWith(foldCase(typing));
	}

	const suggestions = $derived.by(() => {
		if (used.size - (typing === '' ? 0 : 1) >= MAX_TAGS) return [];
		const unused = tags.filter((tag) => !used.has(foldCase(tag)));
		const finishing = unused.filter(finishes);
		return finishing.length > 0 ? finishing : unused;
	});

	// Without focus, only tags that finish the one being typed show: a few, not a screenful.
	const shown = $derived(focused || suggestions.some(finishes));

	// Notes whether focus is still in the field or on a tag, once a click or tap is let go. Closing
	// the tags as it starts would move what's under them, so it would land on whatever moved there
	// rather than what it was aimed at, as with the dish suggestions (MEA-151). Otherwise it's
	// checked once focus has finished moving: as it leaves, it's on neither element yet, and Chrome
	// takes focus from a tag as adding it removes it, before add() gives focus to the next one.
	function check() {
		if (!pressing) focused = wrapper.contains(document.activeElement);
	}

	function add(tag: string, index: number) {
		const kept = finishes(tag) ? parts.slice(0, -1) : parts;
		flushSync(() => {
			// Focus goes to the next tag, below, so the tags stay even when focus was elsewhere.
			focused = true;
			value = [...kept, tag].filter((part) => part !== '').join(', ');
		});
		// The tapped tag is gone from the list, so focus moves to the one now in its place.
		const buttons = list?.querySelectorAll('button');
		const next = buttons?.[Math.min(index, buttons.length - 1)];
		(next ?? document.getElementById(id))?.focus();
	}
</script>

<svelte:window
	onmousedowncapture={() => (pressing = true)}
	onmouseupcapture={() => {
		pressing = false;
		check();
	}}
/>

<div bind:this={wrapper} onfocusin={() => (focused = true)} onfocusout={() => setTimeout(check)}>
	<input
		{id}
		name="tags"
		bind:value
		maxlength="400"
		autocomplete="off"
		autocapitalize="sentences"
		aria-invalid={problem === undefined ? undefined : true}
		aria-describedby={problem === undefined ? `${uid}-help` : `${uid}-problem ${uid}-help`}
	/>
	{#if problem !== undefined}<p class="error field-problem" id="{uid}-problem">{problem}</p>{/if}
	<p class="muted help" id="{uid}-help">Separate them with commas, like Dinner, Quick.</p>
	{#if shown && suggestions.length > 0}
		<ul class="chips" aria-label="Add a tag" bind:this={list}>
			{#each suggestions as tag, index (tag)}
				<li>
					<!-- Pressing one leaves focus where it is. Safari doesn't focus a button it taps, so
					     focus would leave the field, and the tags close as the tap is let go, before it
					     adds one. -->
					<button
						type="button"
						class="chip"
						aria-label="Add {tag}"
						onmousedown={(event) => event.preventDefault()}
						onclick={() => add(tag, index)}
					>
						<span aria-hidden="true">+</span>
						{tag}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.help {
		font-size: 0.9rem;
		margin: 0.25rem 0 0.5rem;
	}

	.chips {
		margin: 0;
	}
</style>
