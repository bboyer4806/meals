import { refreshAll } from '$app/navigation';
import { page } from '$app/state';
import { tick } from 'svelte';
import type { ActionResult, SubmitFunction } from '$app/forms';

/**
 * One coordinator for each date the page shows, shared by that date's forms and its draft
 * snapshots. Another date gets a new one, so nothing sent from it waits for, or goes with, a
 * change still on its way from the date before, whose answer comes back to the coordinator it was
 * sent through (design 7, Dinner; MEA-322).
 */
export function dinnerChanges(isUnplanned: () => boolean) {
	// How many of this page's own changes are on their way, each from when it's sent until the
	// reload after it settles, or the page it goes to opens. Any reload meanwhile can show what
	// they did, so it's the person's own: what it takes off the page goes without a word, and
	// what's typed in the forms stays for Save, also when a change planned the date. A change that
	// didn't go through changed nothing, so it stops counting when its answer comes, and the
	// reload after it shows what someone else did (MEA-128).
	let ownChanges = 0;

	// The form whose change is planning the date, sent while it had no dinner. Until the reload
	// after it, the page's other forms still show the date as not planned, so what's sent from
	// them meanwhile would go to no dinner and be refused. It waits instead, and is sent again
	// once the page shows the dinner just planned: the latest from each form, in the order they
	// were first sent (MEA-128).
	let planning: HTMLFormElement | null = null;
	const busy = new Set<HTMLFormElement>();
	const waiting = new Map<HTMLFormElement, HTMLElement | null>();

	/**
	 * Sends one of the page's own changes, counted while it's on its way, or holds it while
	 * another form's change is planning the date.
	 */
	function send(submit: SubmitFunction): SubmitFunction {
		return async (input) => {
			if (planning !== null && input.formElement !== planning) {
				waiting.set(input.formElement, input.submitter);
				return input.cancel();
			}
			const form = input.formElement;
			if (busy.has(form)) return input.cancel();
			busy.add(form);
			const plans = planning === null && isUnplanned();
			if (plans) planning = input.formElement;
			ownChanges += 1;
			let cancelled = false;
			let callback: Awaited<ReturnType<SubmitFunction>>;
			try {
				callback = await submit({
					...input,
					cancel: () => {
						cancelled = true;
						input.cancel();
					}
				});
			} catch (error) {
				busy.delete(form);
				ownChanges -= 1;
				if (plans) await endPlanning(false);
				throw error;
			}
			if (cancelled) {
				busy.delete(form);
				ownChanges -= 1;
				if (plans) await endPlanning(true);
				return;
			}
			return async (options) => {
				// Moving and saving go to another page, so they count until it opens. The page this
				// one keeps for Back then knows the move was the person's own (MEA-256).
				const went = options.result.type === 'success' || options.result.type === 'redirect';
				if (!went) ownChanges -= 1;
				try {
					await (callback ? callback(options) : options.update());
				} finally {
					busy.delete(form);
					if (went) ownChanges -= 1;
					if (plans) await endPlanning(options.result.type === 'success');
				}
			};
		};
	}

	/**
	 * Once the change planning the date is done, sends again what waited for it, each made as the
	 * person made it, so a switch or a copy that would now take dishes off asks first. When that
	 * change didn't go through, nothing that waited is sent: the page says why, and the person
	 * can make them again. Nor is what waited in a form that went with the date's page, after a
	 * swipe, Back or Forward to another date (MEA-322).
	 */
	async function endPlanning(sendAgain: boolean): Promise<void> {
		planning = null;
		const waited = [...waiting];
		waiting.clear();
		if (!sendAgain) return;
		// Once the forms show the dinner just planned.
		await tick();
		for (const [form, submitter] of waited) {
			if (!form.isConnected) continue;
			if (submitter) submitter.click();
			else form.requestSubmit();
		}
	}

	return {
		send,
		get own() { return ownChanges > 0; }
	};
}

/**
 * Called as a change is sent from a date's page, gives what says whether that date's page still
 * shows. A swipe, Back or Forward to another date keeps the page and rebuilds only the date's
 * part, so an answer that comes after one would otherwise put its message, or focus, on the other
 * date's page. Such an answer leaves that page as the person has it instead, as
 * finishedElsewhere() does (design 7, Dinner; MEA-319).
 */
export function stillShowing(): () => boolean {
	const date = page.params.date;
	return () => page.params.date === date;
}

/**
 * The first thing done with the answer to a change sent from a date's page, given what
 * stillShowing() gave as it was sent. Once that date's page no longer shows, after a swipe, Back
 * or Forward to another date or after leaving for another page, the answer leaves the page the
 * person is on as they have it: no message, no error page, and what's typed and focus where they
 * are. That page reloads, so it shows what the change did, or what someone else did when it
 * didn't go through, but not after an error, since a reload needs Meals too (6.11). A redirect,
 * such as to sign in again, is the form's to follow. True when the answer is dealt with here, so
 * the form does nothing more with it (design 7, Dinner; MEA-320, MEA-323).
 */
export async function finishedElsewhere(
	result: ActionResult,
	showing: () => boolean
): Promise<boolean> {
	if (showing() || result.type === 'redirect') return false;
	// A 404 is something someone else took away meanwhile, which the reload shows.
	if (result.type !== 'error' || result.status === 404) await reloadDinner();
	return true;
}

/** SvelteKit batches concurrent refreshes. Wait for the affected editor to settle as well. */
export async function reloadDinner(): Promise<void> {
	await refreshAll();
	await tick();
}
