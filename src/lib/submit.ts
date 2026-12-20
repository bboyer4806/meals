import { tick } from 'svelte';
import type { ActionResult, SubmitFunction } from '$app/forms';

// What a page says when a form's action wasn't done. The page stays as it is, with any open sheet
// and what was typed, and says so by the form, as Feedback does (6.11, MEA-111). Reloading the
// page or showing the error page instead would need the server too, and lose what was typed.

/** For an action that got no answer from Meals, as when the connection dropped. */
export const UNREACHABLE = "Couldn't reach Meals. Check your connection and try again.";

/** For an action that broke on the server, or a failure that came without a message. */
export const WENT_WRONG = 'Something went wrong. Please try again.';

export function failureMessage(data: unknown): string {
	return (data as { error?: string } | undefined)?.error ?? WENT_WRONG;
}

/**
 * The message for an action that wasn't done: a failure's own, or for an error other than a 404,
 * that Meals couldn't be reached or something went wrong there. Only an answer from the action
 * has a status; an error without one is a request that failed on the way, or that something
 * else, such as a proxy, answered. Null for a success, a redirect or a 404 (something someone
 * else removed), which the page handles.
 */
export function problemIn(result: ActionResult): string | null {
	if (result.type === 'failure') {
		return failureMessage(result.data);
	}
	if (result.type !== 'error' || result.status === 404) return null;
	return result.status === undefined ? UNREACHABLE : WENT_WRONG;
}

/**
 * Sends a form as `submit` does, except that for an error other than a 404 nothing on the page
 * changes and `show` gets the message to put by the form.
 */
export function keepPage(
	show: (message: string) => void,
	submit?: SubmitFunction
): SubmitFunction {
	return async (input) => {
		const callback = await submit?.(input);
		return async (options) => {
			const problem = options.result.type === 'error' ? problemIn(options.result) : null;
			if (problem !== null) show(problem);
			else await (callback ? callback(options) : options.update());
		};
	};
}

/**
 * Sends a form as `submit` does, unless `key` already has a change on its way in `sending`. Sending
 * one again meanwhile, as with a second tap on a slow connection, does nothing, so nothing is added
 * or changed twice (design 7, Grocery list; MEA-133). The key stays in `sending` until the change is
 * done, so the page can show it's on its way.
 */
export function oneAtATime<K>(sending: Set<K>, key: K, submit: SubmitFunction): SubmitFunction {
	return async (input) => {
		if (sending.has(key)) return input.cancel();
		sending.add(key);
		const callback = await submit(input);
		return async (options) => {
			try {
				await (callback ? callback(options) : options.update());
			} finally {
				sending.delete(key);
			}
		};
	};
}

/**
 * Sends a form as `submit` does, then gives focus back to the control that had it as the form was
 * sent, if the change lost it (MEA-167). SvelteKit moves focus to the top of the page after a form
 * succeeds, and a control the page draws anew, hides or turns off loses it, so someone with a
 * keyboard or a screen reader would go on from the top. The control is found by its id, so it can
 * be one the page drew anew, wherever it is now; focus on a control without an id is left as it
 * is. `target` can name another control to focus instead, by its id, once the change is done.
 */
export function keepFocus(submit?: SubmitFunction, target?: () => string): SubmitFunction {
	return async (input) => {
		const focused = document.activeElement?.id ?? '';
		const callback = await submit?.(input);
		return async (options) => {
			await (callback ? callback(options) : options.update());
			const id = target ? target() : focused;
			if (id === '') return;
			// Once the page shows the change.
			await tick();
			if (focusLost()) document.getElementById(id)?.focus({ preventScroll: true });
		};
	};
}

/**
 * Whether focus is lost: on the page itself, or on a control that's hidden, as in a sheet that
 * closed, or turned off, which browsers soon take it from.
 */
function focusLost(): boolean {
	const active = document.activeElement;
	return (
		active === null ||
		active === document.body ||
		active.getClientRects().length === 0 ||
		active.matches(':disabled')
	);
}
