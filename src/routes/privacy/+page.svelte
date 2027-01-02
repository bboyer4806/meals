<svelte:head>
	<title>Privacy · Meals</title>
</svelte:head>

<main class="page">
	<h1>Privacy</h1>
	<p class="muted">Last updated December 23, 2026</p>

	<p>
		Meals is a private, invite-only website where a household keeps a shared grocery list,
		recipes and a dinner menu. This page explains what it stores and why.
	</p>

	<h2>What Meals receives from Google</h2>
	<p>
		When you sign in with Google, Meals receives your name, your email address and an ID for
		your Google account. It never sees your Google password and can't read anything else in your
		Google account.
	</p>

	<h2>What Meals stores</h2>
	<p>
		Your name, email address and Google account ID, your household's name and settings, and what
		your household enters: stores, items, their images, where each is kept, how much of it is on
		hand, the least to keep and how its units convert, the grocery list and its history, party
		lists, recipes and their photos, recipe ratings and who gave them, the dinner menu, dish and
		restaurant requests and who asked for them, and the email addresses of people you invite until
		they join. It also keeps the newest release you've seen on What's new and when you finished or
		skipped the first-time tour. One cookie keeps you signed in, another remembers which groups of
		the grocery list you've collapsed on that device, and two short-lived cookies are used while you
		sign in, or three when signing in from a page an AI assistant sent the admin to, so Meals can go
		back to that page. If your address hasn't been invited yet, one more cookie holds it, so the
		page can show it, until you close your browser.
	</p>

	<h2>Who can see it</h2>
	<p>
		Your household's information is visible to the members of your household. The site admin can
		see household names, members' email addresses and the email addresses a household has invited.
	</p>
	<p>
		The site admin can also connect the AI assistants ChatGPT, by OpenAI, and Claude, by Anthropic,
		to Meals. An assistant the admin connects can read every household's information, including
		your lists, recipes, menu and requests, and members' names and email addresses, to answer the
		admin's questions, and what it reads is sent to OpenAI or Anthropic. It can propose changes,
		which happen only if the admin approves them. It never sees anything that signs you in.
	</p>
	<p>
		Meals sends its emails through Resend, an email service, which gets each email's address and
		what it says. An invite goes to the address invited, with the name of the household it's from.
		A new request for a dish or a restaurant emails each other member of the household with who
		asked, what they asked for and any note.
	</p>
	<p>
		Meals has no ads and no tracking, and your information is never sold. It's shared only with the
		admin's AI assistants and Resend as described above, and in feedback you choose to send.
	</p>

	<h2>Feedback</h2>
	<p>
		The feedback button sends your message, the page you sent it from, your name and email
		address, your household's name and your browser details (the browser, its version, your
		device's system and the window size) to the site owner's Jira, which Atlassian runs. Meals
		doesn't keep a copy.
	</p>

	<h2>Where it's kept</h2>
	<p>
		On a server run by the site owner, with nightly backups, photos included. Meals keeps the
		newest 14 nightly copies. Before an update that changes how it stores its data, it also
		copies the database, without the photos, and keeps that copy until the site owner removes it.
	</p>

	<h2>Removing your information</h2>
	<p>
		Any member of your household can remove you, which deletes your account. Some of what you did
		stays: your recipe ratings, shown as Former member instead of your name, and requests you made
		that were completed, which still name you. A change an AI assistant proposed to one of your
		requests also still names you, until the admin disconnects that assistant. Feedback you sent
		stays in the site owner's Jira, with your name and email address. Backups made before you were
		removed still have your information: each nightly copy until 14 newer ones are made, and each
		copy made before an update until the site owner removes it.
	</p>
	<p>To delete a whole household, ask the person who invited your household.</p>

	<p><a class="link-tap" href="/">Back to Meals</a></p>
</main>

<style>
	h2 {
		margin-top: 1.5rem;
	}
</style>
