<script lang="ts">
	import { DINNER_LABEL_MAX } from '../menu.ts';
	let { showFirst, first = $bindable(''), label = $bindable('') }: {
		showFirst: boolean; first: string; label: string;
	} = $props();
	const uid = $props.id();
</script>

<!-- A sheet that asks for labels is for typing them, so it opens with focus in the first one
     rather than on Close (6.9, MEA-201). Both are marked, and the sheet focuses the first one it
     shows. -->
{#if showFirst}
	<div class="field">
		<label for="{uid}-first">Label for the dinner already planned</label>
		<input
			id="{uid}-first"
			name="firstLabel"
			autocomplete="off"
			maxlength={DINNER_LABEL_MAX}
			data-autofocus
			bind:value={first}
		/>
	</div>
{/if}
<div class="field">
	<label for="{uid}-label">Label for the new dinner</label>
	<input
		id="{uid}-label"
		name="label"
		autocomplete="off"
		maxlength={DINNER_LABEL_MAX}
		data-autofocus
		bind:value={label}
	/>
</div>
