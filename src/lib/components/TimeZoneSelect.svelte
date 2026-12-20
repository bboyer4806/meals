<script lang="ts">
	import { untrack } from 'svelte';
	import { withTimeZone, type TimeZoneOption } from '../dates.ts';

	// Shows `value`, or the browser's time zone when there isn't one yet. A page that binds `value`
	// gets the time zone picked, as the Household page does to keep it when its data reloads
	// (MEA-130). The page sends the time zones labeled and in order (6.1, MEA-308).
	let { timeZones, value = $bindable() }: { timeZones: TimeZoneOption[]; value?: string } =
		$props();

	let browserTimeZone = $state<string | null>(null);
	$effect(() => {
		browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	});

	// The time zone it starts at, the page's or else the browser's, is in the list even when the
	// list doesn't have it, such as UTC, and stays there after another is picked.
	const given = untrack(() => value);
	const first = $derived(given ?? browserTimeZone ?? 'UTC');
	const options = $derived(withTimeZone(timeZones, first, Date.now()));
	const shown = $derived(value ?? first);
</script>

<select
	id="timeZone"
	name="timeZone"
	bind:value={() => shown, (picked) => (value = picked)}
	required
>
	{#each options as option (option.id)}
		<option value={option.id}>{option.label}</option>
	{/each}
</select>
