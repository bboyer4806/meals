import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import { dateIn, formatDateLabel } from '#lib/dates.ts';
import { daysBetween } from '#lib/menu.ts';
import { listProposals } from '#lib/server/ai/proposals.ts';
import { requireAdmin } from '#lib/server/auth/guards.ts';
import {
	listConnections,
	mcpResource,
	PLATFORM_NAMES,
	revokeConnection
} from '#lib/server/auth/oauth.ts';
import { latestBackupDate } from '#lib/server/backups.ts';
import { config } from '#lib/server/config.ts';
import {
	cancelInvite,
	createInvite,
	getHousehold,
	INVITE_LIMIT,
	listHouseholds,
	listInvites,
	listUnassignedEmails
} from '#lib/server/data/households.ts';
import { sendEmail } from '#lib/server/email.ts';
import { emailField, id, parseForm } from '#lib/server/forms.ts';
import { inviteEmail } from '#lib/server/invite-email.ts';

// Send test email checks that Meals can send email (design 7, Admin).
const TEST_EMAIL_TEXT =
	"This is a test email from Meals. If you're reading it, Meals can send email.";
const TEST_EMAIL = {
	subject: 'Meals test email',
	html: `<p>${TEST_EMAIL_TEXT}</p>`,
	text: TEST_EMAIL_TEXT
};
const NOT_SENT = "Couldn't send test email. Please try again.";

// How many of the newest proposals AI assistants shows (design 7, Admin).
const PROPOSALS_SHOWN = 20;

// The admin can have only so many invites to start a household waiting (design 6.1, MEA-112).
const TOO_MANY_INVITES =
	`You can have ${INVITE_LIMIT} invites to start a household waiting at a time. ` +
	'Cancel one to invite another household.';

/**
 * The newest nightly backup's date as a label, with the year when it isn't this year, and how many
 * days old it is, or null before the first one. Backup folders are named by their date in UTC
 * (scripts/backup.js), so the age counts from today's date in UTC, not the household's (design 4.4,
 * MEA-217).
 */
function latestBackup(now: number) {
	const date = latestBackupDate(config().DATA_DIR);
	if (date === null) return null;
	const today = dateIn(now, 'UTC');
	return { label: formatDateLabel(date, { today }), daysAgo: daysBetween(date, today) };
}

export function load({ locals, url }) {
	const admin = requireAdmin(locals);
	// When each household started, as a date label made here, so the page shows it once rather
	// than again in the browser's own format and time zone (design 7, Admin; MEA-163). The date is
	// in the admin's own household's time zone, which keeps listHouseholds to names and emails
	// (MEA-112).
	const { timeZone } = getHousehold(admin.householdId);
	const today = dateIn(Date.now(), timeZone);
	return {
		invites: listInvites(null),
		unassignedEmails: listUnassignedEmails(),
		households: listHouseholds().map(({ createdAt, ...household }) => ({
			...household,
			since: formatDateLabel(dateIn(createdAt, timeZone), { today })
		})),
		latestBackup: latestBackup(Date.now()),
		// AI assistants (design 6.17).
		mcpUrl: mcpResource(url.origin),
		connections: listConnections().map((connection) => ({
			...connection,
			name: PLATFORM_NAMES[connection.platform]
		})),
		proposals: listProposals(Date.now(), PROPOSALS_SHOWN).map((proposal) => ({
			...proposal,
			name: PLATFORM_NAMES[proposal.platform]
		}))
	};
}

export const actions = {
	// A new invite emails the address invited once it's saved, outside its transaction, so an email
	// that fails never undoes it (6.1, MEA-26).
	invite: async ({ locals, request, url }) => {
		requireAdmin(locals);
		const parsed = parseForm(z.object({ email: emailField }), await request.formData(), 'invite');
		if ('failure' in parsed) return parsed.failure;
		const { email } = parsed.data;
		const result = createInvite(null, email, Date.now());
		if (result.kind === 'member') {
			return fail(400, { action: 'invite', error: `${email} already has a Meals account.` });
		}
		if (result.kind === 'setup-pending') {
			return fail(400, {
				action: 'invite',
				error: `${email} has signed in but hasn't set up a household yet. Tell them to sign in again to finish.`
			});
		}
		if (result.kind === 'invited-already') {
			return fail(400, {
				action: 'invite',
				error: `You already invited ${email} to start a household.`
			});
		}
		if (result.kind === 'full') {
			return fail(400, { action: 'invite', error: TOO_MANY_INVITES });
		}
		try {
			await sendEmail(inviteEmail(email, null, url.origin));
		} catch (e) {
			console.error('The invite email to start a household was not sent:', e);
			// Not a failure: the invite was saved, so the page shows it and clears the field.
			return {
				action: 'invite',
				error: `Invited ${email} to start a household, but the invite email couldn't be sent. Tell them to sign in with that Google account.`
			};
		}
		return {
			action: 'invite',
			message: `Invited ${email} to start a household. An invite email was sent to them.`
		};
	},

	cancelInvite: async ({ locals, request }) => {
		requireAdmin(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'invite');
		if ('failure' in parsed) return parsed.failure;
		cancelInvite(null, parsed.data.id);
	},

	// The assistant can't use Meals from then on, and its proposals go too (design 6.17).
	revokeConnection: async ({ locals, request }) => {
		requireAdmin(locals);
		const parsed = parseForm(z.object({ id }), await request.formData(), 'connections');
		if ('failure' in parsed) return parsed.failure;
		revokeConnection(parsed.data.id);
	},

	testEmail: async ({ locals }) => {
		// Only ever to the signed-in admin's own Google email, never an address from the form.
		const { email } = requireAdmin(locals);
		try {
			await sendEmail({ to: email, ...TEST_EMAIL });
		} catch (e) {
			console.error('The test email was not sent:', e);
			return fail(502, { action: 'testEmail', error: NOT_SENT });
		}
		return { action: 'testEmail', message: `Test email sent to ${email}. Check your inbox.` };
	}
};
