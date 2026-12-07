<script lang="ts">
	import { DINNER_LABEL_MAX } from '../menu.ts';
	let { showFirst, first = $bindable(''), label = $bindable('') }: {
		showFirst: boolean; first: string; label: string;
	} = $props();
	const uid = $props.id();
</script>

{#if showFirst}
	<div class="field">
		<label for="{uid}-first">Label for the dinner already planned</label>
		<input
			id="{uid}-first"
			name="firstLabel"
			autocomplete="off"
			maxlength={DINNER_LABEL_MAX}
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
		bind:value={label}
	/>
</div>
