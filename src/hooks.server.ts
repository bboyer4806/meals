import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inspect } from 'node:util';
import type { RequestEvent } from '@sveltejs/kit';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { discardExpiredImages } from '#lib/server/ai/proposals.ts';
import { checkBodySize } from '#lib/server/body-size.ts';
import { config, loadConfig } from '#lib/server/config.ts';
import { startTakingOffDinnersForAllHouseholds } from '#lib/server/data/dinner-stock.ts';
import {
	addDefaultDishesToAllHouseholds,
	addStandardItemsToAllHouseholds
} from '#lib/server/data/households.ts';
import { assignAllStandardPlaces } from '#lib/server/data/items.ts';
import { openDb } from '#lib/server/db/index.ts';
import {
	assignAllDefaultDishPhotos,
	checkDefaultDishPhotos
} from '#lib/server/default-dish-photos.ts';
import { checkOrigin } from '#lib/server/origin.ts';
import {
	assignAllStandardImages,
	checkLibrary,
	recordAllStandardImages
} from '#lib/server/standard-images.ts';
import {
	deleteSessionCookie,
	sessionCookieName,
	setSessionCookie,
	validateSession
} from '#lib/server/auth/session.ts';

export const init: ServerInit = async () => {
	const { DATA_DIR } = loadConfig(process.env);
	// Never create it: a missing directory in production means the storage mount is missing,
	// and writing anyway would put the database where the next deploy deletes it.
	if (!existsSync(DATA_DIR)) throw new Error(`DATA_DIR ${DATA_DIR} does not exist`);
	const database = join(DATA_DIR, 'meals.db');
	checkWritable([DATA_DIR, database, join(DATA_DIR, 'photos')]);
	checkLibrary();
	checkDefaultDishPhotos();
	openDb(database);
	const now = Date.now();
	// Households set up before the standard items get them, once each (design 6.13).
	addStandardItemsToAllHouseholds(now);
	// Items without a place get the one for their name, if it has one: every item when places came,
	// and any the version a deploy replaces added (design 6.21).
	assignAllStandardPlaces();
	// Households get each revision of the default dishes they haven't had: every one for a
	// household set up before them, and a newer one for all (design 6.18).
	addDefaultDishesToAllHouseholds(now);
	// Items not yet checked for a standard image get theirs: every item when the images came, and
	// any a save couldn't finish or the version a deploy replaces made (design 6.14).
	await assignAllStandardImages(now);
	// Items that still have the standard image a check gave them without recording so get it
	// recorded: every one when Items began telling them apart, and any the version a deploy
	// replaces checked (design 6.13, 6.14).
	await recordAllStandardImages();
	// Households whose dishes haven't had the default dishes' photos get them, once each: every
	// household when the photos came, and one the version a deploy replaces set up (design 6.19).
	await assignAllDefaultDishPhotos(now);
	// Households whose dinners haven't begun to come off what's on hand begin with today's: every
	// one when that came, and one the version a deploy replaces set up (design 6.20).
	startTakingOffDinnersForAllHouseholds(now);
	// Images AI assistants proposed that expired without the admin approving them (design 6.17).
	discardExpiredImages(now);
};

/**
 * Refuses to start if the app can't write one of these that exists, as when a restore left it
 * owned by root (4.3). SQLite still opens and reads a database it can't write, so otherwise the
 * first save would be what failed. The app makes the database and the photos folder in DATA_DIR
 * when they're missing.
 */
function checkWritable(paths: string[]): void {
	for (const path of paths) {
		if (!existsSync(path)) continue;
		try {
			accessSync(path, constants.W_OK);
		} catch (cause) {
			throw new Error(`${path} is not writable`, { cause });
		}
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	// First, as SvelteKit's own check came before anything else (4.5).
	checkOrigin(event.request, event.url, event.route.id);
	// Before anything reads the body, so a body too large to read is refused (4.5).
	checkBodySize(event.request, event.route.id);
	event.locals.user = null;
	const token = event.cookies.get(sessionCookieName(event.url));
	if (token) {
		const session = validateSession(token, config().ADMIN_EMAIL, Date.now());
		if (session) {
			event.locals.user = session.user;
			if (session.renewed) setSessionCookie(event.cookies, event.url, token, session.expiresAt);
		} else {
			deleteSessionCookie(event.cookies, event.url);
		}
	}
	// Keep the original page for all its guards, never a submitted action (6.1, MEA-215).
	if (!event.locals.user && event.request.method === 'GET') {
		event.locals.loginReturn = event.url.pathname + event.url.search;
	}
	const response = await resolve(event);
	// Back must not show a stored copy of a page (6.11). Photos set their own cache and keep it.
	if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store');
	setSecurityHeaders(response.headers);
	return response;
};

/**
 * The security headers on every page and endpoint response (4.5). nginx on the server adds
 * strict-transport-security.
 */
function setSecurityHeaders(headers: Headers): void {
	headers.set('x-content-type-options', 'nosniff');
	headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	// Leaves screen-wake-lock allowed, so the cooking view can keep the screen on (7).
	headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
	// Pages get SvelteKit's policy (vite.config.ts). An endpoint's error page, such as a missing
	// photo's, has none, so this one keeps other sites from framing it.
	if (
		headers.get('content-type')?.startsWith('text/html') &&
		!headers.has('content-security-policy')
	) {
		headers.set('content-security-policy', "frame-ancestors 'none'");
	}
}

/**
 * Logs an error Meals didn't expect with an id, which the error page shows so someone can say
 * which error they saw (4.5). Errors it expects keep SvelteKit's handling, with no id and no log:
 * those thrown with error(), such as a 400, 403 or 404, and SvelteKit's own, such as a 404 for an
 * address that matches no page.
 */
export const handleError: HandleServerError = ({ kind, error, event }) => {
	if (kind !== 'unknown') return;
	const id = randomUUID();
	const status = 500;
	console.error(`${errorContext(id, status, event)}\n${inspect(error)}`);
	// SvelteKit adds its message, "Internal Error", so nothing from the error reaches the page.
	return { status, id };
};

/**
 * Where an unexpected error happened, for the log. Never the query, which can carry sign-in
 * codes, nor the body, cookies or the person's email (4.5).
 */
function errorContext(id: string, status: number, event: RequestEvent): string {
	// Undefined for an error before handle reads the session, and null without one.
	const { user } = event.locals;
	return [
		`Unexpected error ${id}`,
		`time=${new Date().toISOString()}`,
		`method=${event.request.method}`,
		`path=${event.url.pathname}`,
		`route=${event.route.id ?? 'none'}`,
		`status=${status}`,
		`user=${user?.id ?? 'none'}`,
		`household=${user?.householdId ?? 'none'}`
	].join(' ');
}
