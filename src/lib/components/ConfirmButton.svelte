<script lang="ts">
	import Sheet from './Sheet.svelte';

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
<Sheet bind:open {title}>
	<p>{message}</p>
	<div class="row">
		<button type="submit" class="primary" {formaction} onclick={() => (open = false)}>
			{confirmLabel}
		</button>
		<button type="button" onclick={() => (open = false)}>Cancel</button>
	</div>
</Sheet>
