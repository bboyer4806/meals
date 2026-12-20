<script lang="ts">
	import Sheet from './Sheet.svelte';

	// Asks before submitting the form it's placed in. ConfirmButton opens it with its own button,
	// and a dinner's More actions opens Clear's (design 7, Dinner; MEA-303).
	let {
		open = $bindable(false),
		title,
		message,
		confirmLabel,
		formaction
	}: {
		open?: boolean;
		title: string;
		message: string;
		confirmLabel: string;
		formaction?: string;
	} = $props();
</script>

<Sheet bind:open {title}>
	<p>{message}</p>
	<div class="row">
		<button type="submit" class="primary" {formaction} onclick={() => (open = false)}>
			{confirmLabel}
		</button>
		<button type="button" onclick={() => (open = false)}>Cancel</button>
	</div>
</Sheet>
