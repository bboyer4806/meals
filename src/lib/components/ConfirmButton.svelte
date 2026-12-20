<script lang="ts">
	import ConfirmSheet from './ConfirmSheet.svelte';

	// Asks before submitting the form it's placed in.
	let {
		label,
		ariaLabel,
		title = label,
		message,
		confirmLabel,
		formaction,
		danger = false
	}: {
		label: string;
		ariaLabel?: string;
		title?: string;
		message: string;
		confirmLabel: string;
		formaction?: string;
		danger?: boolean;
	} = $props();

	let open = $state(false);
</script>

<button type="button" aria-label={ariaLabel} class:danger onclick={() => (open = true)}>{label}</button>
<ConfirmSheet bind:open {title} {message} {confirmLabel} {formaction} />
