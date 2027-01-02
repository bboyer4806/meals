# Meals: design

Approved on 2026-10-03 with no changes. This doc records the decisions from our Q&A and
turns them into a data model, rules, screens and a build plan.

[Section 2](#2-beyond-the-qa) lists every place where the design changes, adds to or
fills in your answers, and you approved all of them. Your answers themselves are
recorded in [section 3](#3-decisions).

## 1. What we're building

A phone-first website where households manage three connected things:

- **Groceries:** a shared list of things to buy (groceries and household goods), each
  with a quantity, a store and a status (To Order, Ordered, Received). Every item
  remembers the store it was last bought from. Party lists keep what a party needs apart
  and put it on the grocery list, which keeps them up to date (6.15).
- **Recipes:** ingredients, steps, notes, a photo and nutrition. Recipes scale to any
  number of servings, with unit conversion.
- **Menu:** one dinner per day: cooking at home, eating out, bringing a dish, or
  leftovers. Dinners are made of dishes from the recipe collection. Groceries shows what to buy
  for the coming week's dinners and to keep items' minimums on hand, and a button puts it on the
  grocery list (6.8).

Several households use the site, and each sees only its own data. Sign-in is with
Google and is invite-only.

## 2. Beyond the Q&A

### 2.1 Changes from what we discussed

1. **The Recipes page lists every dish.** In Q2 I said it would list only dishes with
   recipe details. Any rule for "has details" makes a recipe vanish from the list while
   you're still writing it. Instead every dish is listed, and dishes with ingredients or
   steps are labeled "Recipe"; a photo, tags, times or notes alone don't count. Until
   MEA-298, dishes with neither were labeled "No recipe" instead, which was most of the list
   once every household started with 80 dishes by name only (6.18).
2. **What dinners use is totaled in one unit.** The Q32c example said "1 cup + 2 tbsp".
   A total is in the unit a scaled amount would be in (6.6), as a decimal like what's on
   hand: "1.13 cups". Until MEA-333 it was the pantry checklist's, with the amount for each
   recipe listed under it (6.8).
3. **Step warnings skip times and temperatures.** Q34 flags scaled steps that contain
   numbers. Without an exception, "Bake 25 to 30 minutes at 350°F" would be flagged in
   almost every recipe, and a warning that is always on gets ignored.

### 2.2 Additions (all kept)

1. **"Always have" on an item.** Items like water or salt are left out of what planned
   dinners need (6.8). Without this, Meals would ask about water whenever a recipe uses it.
   How much of them is on hand is never counted either, so they have no minimum (6.20).
2. **"Move to another date" on a dinner.** For "we didn't make Tuesday's dinner, let's
   do it Wednesday". A date's dinners move together (6.9); if the other date already has
   dinners, the two dates swap them. Move, beside the date at the top of the page, opens it (7).
3. **Received lines stay visible until the end of the day,** checked and struck
   through. Tapping one again undoes it. This handles mis-taps in a store.
4. **The Admin page shows the date of the last backup.** Nothing else would tell you
   that backups had stopped, so it also shows how old the backup is and warns once it's
   older than yesterday (MEA-217).

### 2.3 Details I filled in

Grocery list:

- Marking a line Ordered or Received requires a store. If it has none, you're asked
  which store. This keeps the default store (Q17) learning from every purchase.
- If you add an item that is already Ordered (but not To Order), the warning offers to
  add a new To Order line instead of changing an order you already placed.
- "Got fewer" also works for in-person shopping: you needed 3, the store had 2.
- Bulk actions ask first. A store's Mark all takes two taps: its ⋯, then a button that says how
  many lines it marks ("Mark 7 items ordered"), which is the asking (6.2, MEA-290).
- The unit is pre-filled with the unit used the last time that item was added.
- The default store can't be edited directly. It only changes through use (Q17).
- Lines in a store group are sorted by item name.

Households and accounts:

- A household has a time zone, so "today" is right for the menu, what planned dinners need
  and "received today". It's filled from the browser at setup and can be changed.
- After the first sign-in for a new household, a setup page asks for the household
  name, usual servings and time zone.
- Members can remove other members but not themselves. This prevents someone locking
  themselves out and prevents empty households.
- An invite must match the email address of the person's Google account. Case doesn't
  matter.

Recipes and menu:

- No metric units in the known list (Q32b listed US units only). "g" or "ml" work as
  custom units: they scale but don't convert.
- One amount per ingredient. Ranges like "2 to 3 cloves" go in the prep note.
- Copying a dinner copies its type and its dishes with their roles, not its note or
  servings. If the date already has dishes, you confirm replacing them.
- The most-made list groups dinners that have exactly the same dishes.
- Switching a dinner to Eating out or Leftovers removes its dishes, after confirmation.
- A dish created by name from the menu has no ingredients until you add some.
- Check marks in the cooking view aren't saved.
- Photos: one per recipe, resized on the phone before upload, visible only to your
  household.
- Item, dish and store names are unique within a household, ignoring case.

Backups:

- Nightly at 03:00 server time, kept for 14 days. Photos are included.

## 3. Decisions

| #     | Topic                  | Decision                                                                                                                                         |
| ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q1    | Item catalog           | One catalog per household, used by the grocery list and by recipe ingredients. Typing suggests existing items first.                            |
| Q2    | Dishes and recipes     | One record. Recipe details are optional.                                                                                                         |
| Q3    | Reusing dinners        | No saved meals. You copy a past dinner instead.                                                                                                  |
| Q4    | Missing ingredient     | Was added to the grocery list as 1, with the recipe amount in the note. Since MEA-333, as how much dinners are short of (6.8).                  |
| Q5    | Pantry checklist       | Was built from menu dates or a recipe. Since MEA-333, Groceries shows what the next 7 days' dinners need beyond what's on hand (6.8).           |
| Q6    | Inventory              | None at first. Since MEA-329, Items shows how much of each of the household's items is on hand. Shopping adds to it and cooking uses it (6.20).  |
| Q7    | Users                  | Multiple households, each seeing only its own data.                                                                                              |
| Q8    | Sign-in                | Google.                                                                                                                                          |
| Q8b   | New households         | Invite-only. You (the site admin) invite them.                                                                                                   |
| Q9    | Devices                | Phone first.                                                                                                                                     |
| Q10   | Offline                | Online only.                                                                                                                                     |
| Q11   | Updates                | Pages reload their data when opened or returned to. No live updates.                                                                            |
| Q12   | Framework              | SvelteKit, TypeScript, SQLite on a Dokku volume.                                                                                                 |
| Q13   | Backups                | Nightly, on the same server.                                                                                                                     |
| Q14   | Statuses               | To Order, Ordered, Received. In-person trips skip Ordered.                                                                                       |
| Q15   | Store integration      | None. The site is a list you work from.                                                                                                          |
| Q16   | Quantity               | A number plus an optional unit.                                                                                                                  |
| Q17   | Default store          | The store the item was last ordered or bought from.                                                                                              |
| Q18   | Store when adding      | Filled in from the item's default store.                                                                                                         |
| Q19   | Orders                 | No order records. Per-store "mark all" actions.                                                                                                  |
| Q20   | Order problems         | Missing or short items go back to To Order with the remaining quantity. Substitutions go in the note.                                           |
| Q21   | After Received         | Hidden from the list, kept as history.                                                                                                           |
| Q22   | Duplicates             | A warning offers to update the existing line.                                                                                                    |
| Q23   | Categories             | None at first. Since MEA-341, each item has a place it's kept in, such as Fridge (6.21). The grocery list is grouped by store.                   |
| Q24   | Stores                 | Each household manages its own, starting empty.                                                                                                  |
| Q25   | Item details           | A notes field. No prices.                                                                                                                        |
| Q26   | Dinner types           | Cooking at home, Eating out, Bringing a dish, Leftovers. All have a note; Cooking at home and Bringing a dish also have dishes.                  |
| Q26b  | Leftovers              | A note only, no link to the original dinner.                                                                                                     |
| Q27   | Calendar               | A week list. No month view.                                                                                                                      |
| Q27b  | Week start             | Sunday.                                                                                                                                          |
| Q28   | Servings               | Each dinner has a serving count, starting at the household's usual size. Recipes scale to it.                                                   |
| Q29   | Dish roles             | Main, Side, Dessert, Other, set per dinner.                                                                                                      |
| Q30   | Finding past dinners   | A most-made list and search by dish name.                                                                                                        |
| Q31   | Recipe extras          | A photo, ingredient sections, and nutrition.                                                                                                     |
| Q31b  | Nutrition fields       | Calories, protein, carbs and fat per serving, entered by hand.                                                                                   |
| Q32   | Scaled amounts         | Kitchen fractions, converted to friendlier units within volume or within weight.                                                                 |
| Q32b  | Units                  | A list of known US units, plus custom units that scale but don't convert.                                                                        |
| Q32c  | Combining amounts      | Amounts in different units are combined using conversion.                                                                                        |
| Q33   | Odd amounts            | No amount means no scaling. Counts show the exact fraction.                                                                                      |
| Q34   | Amounts in steps       | Scaled steps that contain numbers get a warning.                                                                                                 |
| Q35   | Checklist state        | Was saved and shared within the household. Nothing is checked off since MEA-333 (6.8).                                                           |
| Q36   | Cooking                | A cooking view and a print layout.                                                                                                               |
| Q37   | Importing from a URL   | A later phase.                                                                                                                                   |
| Q37b  | Existing data          | None. Starting fresh.                                                                                                                            |
| Q38   | Build order            | Groceries, then Recipes, then Menu.                                                                                                              |
| Q39   | Style                  | Warmer and food-themed.                                                                                                                          |
| E1    | Membership             | One household per person.                                                                                                                        |
| E2    | Roles                  | All members can do everything.                                                                                                                   |
| E3    | Deleting               | Archive instead of delete.                                                                                                                       |
| E4    | Deploy                 | The existing pipeline and domain.                                                                                                                |
| E5    | Invites                | By email address. The site emails each new invite to that address (MEA-26).                                                                      |
| A1-A4 | Starting assumptions   | Dokku deploy (E4), TypeScript (Q12), a responsive website (Q9) and US units (Q32b) are all confirmed.                                           |

## 4. Architecture

### 4.1 Stack

| Part                   | Choice                                                                                 | Why                                                                |
| ---------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| App                    | SvelteKit 3, Svelte 5, TypeScript in strict mode, adapter-node                         | One Node server renders pages and handles forms (Q12).             |
| Database               | SQLite through better-sqlite3                                                          | One file on the server's disk. No database server to run.         |
| Queries and migrations | Drizzle ORM and drizzle-kit                                                            | Typed queries. Migrations are SQL files kept in the repo.          |
| Sign-in                | Google OAuth with PKCE in about 60 lines of our own code; sessions in our own table     | Small, and no auth framework to learn (Q8). The `arctic` library first planned here is deprecated on npm. |
| Form validation        | Zod                                                                                    | Form input is untrusted, so it's checked when it arrives.          |
| Images                 | sharp (libvips), with only its JPEG, PNG, GIF and WebP decoders                        | Resizes an image an AI assistant proposes, which no phone resizes (6.17). Photos people pick are still resized on the phone (2.3). |
| Styles                 | Plain CSS with variables; fonts self-hosted through Fontsource                         | No CSS framework and no requests to other sites.                   |
| Tests                  | Vitest and Playwright                                                                  | See section 10.                                                    |
| Runtime                | Node 26 (the current long-term support version) in the `node:26-slim` Docker image, pinned by digest (4.2) |                                                                    |

### 4.2 Hosting and deploy

The app stays a single container on Dokku at meals.dev.boyersoftware.com, deployed by
`.github/workflows/deploy.yml` on every push to `main` (E4). Changes:

1. **Checks before deploying.** A check job runs the type check, unit tests and
   end-to-end tests on pull requests and on pushes to `main`. First it fails unless
   `npm run db:generate` finds no schema changes, which catches a change to the schema that
   has no migration in `drizzle/` (MEA-121). It builds the Docker image and
   runs the end-to-end tests against it, run as production runs it with an empty `DATA_DIR`,
   so a mistake in the image, such as a lower `BODY_SIZE_LIMIT`, fails them (MEA-105). Whether
   they pass or fail, it keeps what they leave in `test-results/`, the traces of tests that
   failed and the screenshots `tests/e2e/screens.e2e.ts` saves, as the run's
   `playwright-test-results` artifact for 7 days (MEA-122). On
   `main`, a push job then pushes that same image, and the deploy job needs the push, so code
   that fails never deploys, and the image that deploys is the one tested.
2. **One-time server setup.** The server limits which commands the deploy key can run, so
   these are done once on the server by hand (README, "One-time server setup"):
   - create a storage directory owned by uid 1000 (the image's `node` user) and mount
     it at `/data`
   - set the app's configuration (section 4.3)
   - map ports `http:80:3000` and `https:443:3000`, because the app listens on 3000
   - in Phase 2, raise nginx's upload limit to 5 MB for photos (nginx's default is 1 MB)
3. **`app.json` in the image** defines a health check on `/healthz`, which Dokku waits
   for before switching traffic to a new version, and the nightly backup job
   (section 4.4). `/healthz` answers with the commit the image was built from, given to
   the build as an argument, and the deploy fails unless the site then answers with the
   commit it deployed (MEA-98).
4. **Dockerfile:** a build stage (install and build) and a runtime stage (production
   dependencies, build output, migrations, the standard items' photos (6.14), the default dishes'
   photos (6.19) and the backup script). It installs with
   `npm ci --ignore-scripts`, since no dependency needs its install script (better-sqlite3
   ships prebuilt binaries, and sharp installs its own, with libvips, as packages). It runs as the
   `node` user and exposes port 3000. In Phase 2 it
   also sets `BODY_SIZE_LIMIT=5M` so the app accepts photo uploads (adapter-node's default is
   512 KB). Both stages start from `node:26-slim` pinned by digest, so the base image changes
   only in a pull request, which CI tests; Dependabot proposes each new one (MEA-105).

The placeholder `index.html` is removed. The README gains instructions for local
development, configuration, and restoring a backup.

### 4.3 Configuration

| Variable                                 | Value                                                                                       | Set by                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From Google Cloud Console (section 9)                                                       | Once on the server |
| `ADMIN_EMAIL`                            | Your Google email. This account can invite new households.                                  | Once on the server |
| `DATA_DIR`                               | `/data`                                                                                     | Once on the server |
| `JIRA_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` | The Jira site that feedback goes to, and the Atlassian account and API token that create its tickets (7, Feedback) | Once on the server |
| `RESEND_API_KEY`                         | The Resend API key that sends email from `boyersoftware.com` (7, Admin)                     | Once on the server |

The app reads these when it starts, not when it's built, so building the image needs no
secrets. It refuses to start if any is missing, if `DATA_DIR` doesn't exist (a missing
storage mount), or if it can't write `DATA_DIR`, the database or the photos folder (such as
files a restore left owned by root), so a version that couldn't save anything never goes live
(MEA-98). For local development the same variables go in an untracked `.env` file, with
`DATA_DIR=./data`.

Meals sends email through Resend's API (MEA-260). Every email comes from
`Meals <noreply@boyersoftware.com>`, as HTML with a plain-text version for mail apps that don't
show HTML. Resend sends only from a domain verified in its account, so `boyersoftware.com` is
verified there, and `RESEND_API_KEY` set on the server, before the first version that needs the
key deploys (README, "Email through Resend").

No `ORIGIN` setting is needed: in SvelteKit 3, adapter-node builds the app's origin from the
`Host` header Dokku passes through, with `https`.

### 4.4 Storage and backups

```
/data/meals.db                              database (WAL mode, foreign keys on)
/data/photos/<key>.jpg                      recipe photo or item image, longest side 1600 px
/data/photos/<key>-thumb.jpg                its thumbnail, longest side 400 px
/data/backups/<YYYY-MM-DD>/meals.db         nightly copy of the database
/data/backups/<YYYY-MM-DD>/photos/          nightly snapshot of the photos
/data/backups/pre-migrate-<time>/meals.db   copy of the database before a deploy's migrations
```

The photos folder also holds the images AI assistants propose, stored as any photo is from when
they're proposed until approving gives them to a record or they're deleted (6.17).

During a deploy, Dokku runs the old and new containers on the same database for a short time.
Every write transaction takes SQLite's write lock when it begins, so the two take turns
instead of one failing.

The nightly job (Dokku cron, 03:00 server time) runs in a one-off container of the app
with the same `/data` mount (Q13). It:

1. Copies the database with SQLite's online backup, which is safe while the app runs.
2. Hard-links every photo into the snapshot folder. Unchanged photos take no extra
   space, and a deleted or replaced photo survives in older snapshots.
3. Builds each snapshot in a temporary folder and moves it into place only when it's
   complete, so a failed run never replaces or hides a good snapshot.
4. Keeps the newest 14 snapshots.

Dokku sends a scheduled job's output only to the cron email address, so failures don't show
in `dokku logs`. The Admin page's "last nightly backup" date is how you notice: it counts
only complete snapshots, so it stops advancing when backups fail. Beside it, Admin shows how
many days old that snapshot is, counted in UTC as the folders are named, and once it's older
than yesterday it warns that backups may have stopped (7, Admin; MEA-217).

To restore, you stop the app, copy a snapshot's database and photos back into place,
and start it. The README will have the exact commands.

When it starts, the app applies each migration in `drizzle/` that the database hasn't recorded, in
the journal's order, in one transaction (MEA-227). A migration is known by the time it was
created, kept in the journal, so one created in a parallel branch and merged after a newer one
still applies. The transaction takes the write lock before it reads what's recorded, so a second
app process starting at the same time waits, then finds nothing to do. A recorded migration whose
file has changed since stops the app from starting, with an error naming it, as the change would
never reach the database: a fix to a migration that has run goes in a new one.

Before applying new migrations to a database that already has data, the app copies the database
to `backups/pre-migrate-<time>/`, `<time>` being when it started, in UTC (MEA-97). It uses
`VACUUM INTO`, which, like the online backup, makes a consistent copy while the old version is
still running. It makes the copy holding the migrations' write lock, so the copy is the database
just as they find it, and the old version's saves wait meanwhile, as they wait for the
migrations. The copy is built in a temporary folder and moved into place when it's complete. A
failed copy stops the app from starting, as a failed migration does, so no migration runs without
one. The copy holds only the database, since migrations don't change photos. The nightly job
doesn't count or remove these copies, so they stay until removed by hand.

To roll back, you deploy the older version's image. Past a migration, you first stop the app and
restore the first pre-migrate copy made after the older version deployed. That loses the changes
made since that copy, instead of every change since the last nightly backup. The older version
alone would run on a database it wasn't written for, and what it saved there would stay in its
old form, since a migration runs only once. The README has the exact commands ("Rolling back").

**Risk you accepted:** the backups are on the same disk as the data. If the server is
lost, so is everything. Moving backups off the server later is a small change.

### 4.5 Security

- **Household isolation in code.** Every household-owned row has a `household_id`. Data
  functions take the household ID from the signed-in session, never from the request.
- **Household isolation in the database.** References between household-owned rows use
  composite foreign keys on `(household_id, id)`, so the database rejects a row that
  points at another household's data, even if someone tampers with a form. That includes who
  asked for a request and who rated a recipe, so neither can be another household's member
  (MEA-70).
- **Photos** of recipes and **images** of items are served through a route that checks the photo
  belongs to one of the signed-in household's recipes or items, archived or not. An AI assistant's
  proposal shows the admin its images through a route of its own, which serves only the images
  that proposal shows (6.17).
- **Sessions** use a random token in an `httpOnly`, `Secure`, `SameSite=Lax` cookie, and
  only a SHA-256 hash of the token is stored. Sessions last 30 days and are extended when
  used. Signing out deletes the session, and each sign-in deletes every expired one.
- **Cookie names** (MEA-83). Over https the session cookie and Google sign-in's state and code
  verifier cookies are named `__Host-session`, `__Host-google_oauth_state` and
  `__Host-google_code_verifier`, and cookies with the plain names are ignored. Browsers refuse a
  cookie with this prefix that's set with a Domain attribute, so a compromised app elsewhere on
  dev.boyersoftware.com can't make someone's browser use its session in Meals, where whatever
  they add would land in its household, or finish its own sign-in there. Over http, as in
  development on localhost and the browser tests, the cookies keep their plain names.
- **Forms:** a form sent from another site is refused (403): a POST, PUT, PATCH or DELETE with a
  form's content type, or none, needs this site's Origin. SvelteKit's own check did this until
  MEA-266, but it can't leave out a route, so `hooks.server.ts` makes the same check
  (`origin.ts`), leaving out only OAuth's token endpoint, which ChatGPT's and Claude's servers send
  forms to with no Origin (6.17). All input is validated with Zod.
- **Long text** (MEA-64). Names are matched and stored in one Unicode form (NFC), and putting
  text in that form takes time that grows with the square of a run of combining marks: one name
  of millions would hold up the server for every household for half an hour. So first, as
  Unicode's Stream-Safe Text Process does, a combining grapheme joiner (U+034F), which shows as
  nothing, goes in each run of marks normalizing sorts before the run passes 30, and normalizing
  takes time in proportion to the text's length (MEA-235). A letter's own accents count, as é is
  an e and an accent, and marks normalizing doesn't sort, such as an enclosing circle, don't. No
  language needs such runs, and text without them is unchanged. Text with one keeps its joiners,
  which make it longer, and normalizing it again adds none. A joiner keeps the marks after it
  from joining the letter or sorting among the marks before it, so the text may not match the
  same text with its marks typed in another order. Length is still checked first, before
  normalizing. A name may be up to 4 times its limit as sent, since accents sent apart from
  their letters join them and runs of spaces become one. The recipe editor's ingredients may be
  up to 30,000 characters, and each of their lines, normalized one at a time, up to 10,000 (7,
  Edit recipe; MEA-300). A cell of an imported file may be up to 10,000 characters, and a page's
  text is cut to 10,000 characters in one place (7, Import from a link). Those pieces add up, so one
  import reads up to 100,000 characters in all, about 3 times
  the text of the longest recipe the editor takes (MEA-234; 7, Import recipes and Import from a
  link). Longer text that gets past these checks is refused with an error.
- **Request size** (MEA-66). Node reads a URL-encoded form in time that grows with the square of
  its length: one crafted 5 MB form would hold up the server for every household for minutes. So
  a request's body may be at most 64 KB, checked against the length the request states before
  anything reads it, and a POST that doesn't state its length is refused. The largest form people
  send this way, a dinner's note, comes to about 25 KB. Only the recipe editor, Items, Import
  recipes and feedback send more, a photo, an image, a file or a screenshot as multipart/form-data,
  which they may send up to 5 MB (`BODY_SIZE_LIMIT`, 4.2).
- **No raw HTML** from user input is ever rendered (no `{@html}`), and SvelteKit's
  built-in Content Security Policy is turned on. Its `form-action` allows ChatGPT's, OpenAI's and
  Claude's sites as well as this one, since a browser checks the redirect a form's answer makes, and Allow
  and Deny on an AI assistant's connection page send the admin back there (6.17).
- **Headers** (MEA-82). Pages and endpoints send `x-content-type-options: nosniff`, so a browser
  goes by the type a response states instead of guessing from its content,
  `referrer-policy: strict-origin-when-cross-origin`, so other sites see this site's address but
  not the page's, and `permissions-policy: camera=(), microphone=(), geolocation=()`, which leaves
  the screen wake lock the cooking view uses (7) allowed. An endpoint's error page, such as the one
  a missing photo gets, has no Content Security Policy from SvelteKit, so it gets
  `content-security-policy: frame-ancestors 'none'` and no other site can show it in a frame. On
  the server, Dokku's nginx adds `strict-transport-security: max-age=15724800; includeSubdomains`
  to every response, its default for an app with a certificate, so a browser that has been here
  goes straight to https for the next 6 months.
- **Unexpected errors** (MEA-118). An error Meals doesn't expect, such as a query that fails, is
  logged with an id made for it (a random UUID), the time in UTC, the request's method and path,
  its route, the status (500), and the signed-in person's and household's ids when there are any,
  then the error's message and stack, with those of any error that caused it. The log leaves out the
  query string, which can carry a sign-in code, the body, cookies and the person's email. The error
  page says "Error ID: " and the id below "Something went wrong. Please try again." (7, "Error
  pages"), so someone can say which error they saw, and nothing about the error itself, such as its
  message or stack, reaches the page. An error in an
  endpoint, such as `/photos`, or in `hooks.server.ts` before a page is made, is logged the same
  way, and a JSON answer has the id, but SvelteKit's plain error page for it shows only the status
  and message. A form a page sends itself keeps its own message, without the id (6.11). Errors Meals
  expects, such as a 400, 403 or 404, are neither logged nor given an id. Errors go nowhere else: no
  ticket, email or monitoring service.
- **Admin** is only the `ADMIN_EMAIL` account. On Admin it sees household names, member emails
  and the emails each household invited (MEA-112), plus the email addresses of people still
  setting up (MEA-214). It shows no household data. Through ChatGPT or
  Claude, once it connects them, it reads every household's data and changes what it approves
  (6.17).
- **AI assistants** (MEA-266, 6.17). ChatGPT and Claude connect with OAuth 2.1: they register
  themselves, but only with their own redirect addresses, so a code only ever goes to them, and
  only the admin, signed in with Google, can allow one. Codes need PKCE (S256), and work once.
  Codes, tokens and client secrets are stored only as SHA-256 hashes, as sessions are. An access
  token lasts an hour and a refresh token 30 days from its last use, and a connection works only
  while the account that allowed it is the `ADMIN_EMAIL` account. Revoking one ends it at once.
  An assistant changes nothing itself: it proposes, and the admin approves on Meals.
- **Importing from a link** and an **image link** (7) have the server fetch a web page or an
  image, so a link could aim it at the server itself. Only http and https are fetched, and never
  from an address on this computer or a private or link-local network (such as 127.0.0.1,
  10.0.0.1, 192.168.1.1, ::1, or the cloud's metadata service at 169.254.169.254), or in any other
  range IANA sets aside as not reachable across the internet, such as those for documentation
  (192.0.2.0/24), benchmarking and multicast (MEA-113). An IPv4 address written as IPv6 is checked
  as IPv4, whether IPv4-mapped (::ffff:10.0.0.1), through NAT64 (64:ff9b::10.0.0.1), whose gateway
  on an IPv6-only network would carry the fetch to 10.0.0.1, or through 6to4 (2002:a00:1::).
  Checking it, rather than refusing NAT64, lets a server on such a network still import from sites
  with only IPv4, whose names its DNS answers with NAT64 addresses. Addresses through Teredo, which
  hides the IPv4 address it leads to, or in NAT64's prefix for local use, which can put it in more
  than one place, are never fetched. Every address a name resolves to is checked as the connection
  is made, so the name can't resolve to a public address for a check and a private one for the
  fetch. Redirects are followed one at a time, up to 5, each checked the same way. A fetch stops
  after 10 seconds or 5 MB, and a page sent gzipped stops unzipping at 5 MB. Reading a page stops at
  the most the editor takes and follows its JSON-LD no more than 32 deep, so a page built to be slow
  can't hold up the server or run it out of stack (MEA-84; 7, Import from a link). An image link's
  answer goes back to the page's script as data, and only when it starts as a JPEG, PNG, GIF or WebP
  does. The phone decodes and resizes it, so the server decodes no image people send (MEA-50).
- **An AI assistant's image** (MEA-276, 6.17) is fetched as an image link is, from an https link
  only, and has no phone to resize it, so the server decodes it with sharp. Sharp's other decoders,
  such as SVG's and TIFF's, are turned off, so only a JPEG, PNG, GIF or WebP is ever decoded, and
  only one of up to 25 megapixels, so a small file can't decode to fill the server's memory.
  Proposing fetches and resizes a proposal's images one at a time, for the same reason.

### 4.6 Code layout

```
src/lib/                  used by browser and server; no database access
  components/             the Svelte components the pages use
  text.ts                 normalize names and fold their case for matching, as SQL's fold() does
  amounts.ts              read "1 1/2", format kitchen fractions
  ingredient-text.ts      read and write ingredient lines, like "1 1/2 cups flour, sifted"
  csv.ts                  read CSV files
  recipe-schema.ts        read a page's schema.org Recipe into the recipe editor's fields
  recipe-merge.ts         review and apply what Import from a link changes on Edit recipe (7)
  units.ts                known units, spellings, conversion, display ranges
  scaling.ts              scale one ingredient amount
  stock.ts                add to and take from what's on hand, in any unit (6.20), and tell what
                          planned dinners and minimums are short of (6.8)
  places.ts               the places items are kept in, and what each is called (6.21)
  steps.ts                find numbers in steps that won't scale
  recipe-view.ts          times, servings, sections, nutrition and ratings on the recipe pages (7)
  photo-resize.ts         resize a photo in the browser before upload (2.3)
  dates.ts                "today" and weeks in a time zone
  menu.ts                 the menu's dinner types, dish roles, limits and weeks (6.9, 7)
  copy-groups.ts          search the Copy a dinner picker (6.9)
  dinner-draft.ts         keep the dinner editors' unsaved edits when a date's page reloads (7)
  dinner-changes.ts       coordinate a date's dinner forms while their changes are on their way (7)
  groceries.ts            the grocery list's shared rules, for the page and the server (6.2)
  member-names.ts         a person's name as the household sees it (6.1)
  whats-new.ts            the releases listed on What's new, newest first
  help.ts                 each screen's Help: what it's for and how to do its main tasks (7)
  feedback.ts             Feedback's limits, checked in the browser and on the server (7)
  default-dishes.ts       the dishes every household's Recipes starts with (6.18)
  reports.ts              the Reports page's periods, Forgotten Favorites and shares (7)
  submit.ts               what a page says by a form whose action wasn't done (6.11)
  return-to.ts            return from a page without adding a Back step (7)
  drag.svelte.ts          drag with a mouse or a held finger, scrolling near the edges (7)
  swipe.ts                tell a sideways swipe from a tap or scrolling (7)
  slide.svelte.ts         move the Menu's days or a date's page with a swiping finger (7)
  test-pages/             saved recipe web pages that Import from a link's tests read
src/lib/server/
  config.ts               settings from the environment, checked at startup
  db/schema.ts            tables
  db/index.ts             connection, settings, migrations at startup
  auth/                   Google sign-in, sessions, invites, and OAuth for AI assistants (6.17)
  ai/                     the MCP server, the changes AI assistants can propose, and proposals
  origin.ts               refuse forms sent from other sites (4.5)
  body-size.ts            refuse request bodies over 64 KB, but for forms that send files (4.5)
  data/                   one module per area: households, stores, items, stock, needs,
                          party-lists, dishes, dinners, dinner-stock, planned-needs, requests,
                          reports, tour, whats-new.
                          Operations on household-owned data take householdId first.
                          Operations for the setup page (6.1), where a person creates or joins
                          a household, and on a person's tour and What's new state (7) take the
                          person's id instead; administrative listing and, at startup, adding
                          the standard items and default dishes, and their images and photos
                          (6.13, 6.14, 6.18, 6.19), giving items their places (6.21), and starting
                          to take dinners off what's on hand (6.20) take no id.
  forms.ts                form actions' shared field schemas, parseForm and attempt
  recipe-form.ts          the recipe editor's form: its starting values, checking and saving it (7)
  item-form.ts            save the Items page's edit sheet: an item's name, notes, place, what's
                          on hand and image (7)
  request-form.ts         save a request's Edit sheet: its name and note (6.12)
  standard-items.ts       the items every household's catalog starts with (6.13), and where each
                          is kept (6.21)
  standard-images.ts      give items their standard images (6.14)
  default-dish-photos.ts  give the default dishes their photos (6.19)
  photos.ts               save, delete and serve photos and item images, get the image an image
                          link points at, and resize and store an AI assistant's (6.17)
  backups.ts              the date of the newest complete nightly backup, for Admin (4.4)
  jira.ts                 create a feedback ticket in Jira and attach its screenshot
  email.ts                send an email, as HTML with a plain-text version, through Resend
  grocery-email.ts        the grocery list email's subject, HTML and text (6.16)
  invite-email.ts         the invite email's subject, HTML and text (6.1)
  request-notifications.ts email a new request to the rest of the household (6.12)
  fetch-link.ts           fetch a link from a public website (4.5)
  recipe-page.ts          fetch a recipe's web page and read its JSON-LD
  recipe-link.ts          Import from a link's form: check the link, read its page's recipe (7)
  recipe-import.ts        Import recipes: check a CSV file's recipes and add them all or none (7)
  testing.ts              helpers only tests import: freshDb, makeHousehold and others
src/routes/               pages and form actions; database access only through data/
drizzle/                  generated SQL migrations
standard-images/          the standard items' photos and their credits (6.14)
default-dish-photos/      the default dishes' photos and their credits (6.19)
scripts/backup.js         the nightly backup job
```

## 5. Data model

Conventions:

- IDs are integers. Timestamps are milliseconds since 1970, UTC. Calendar dates are
  `YYYY-MM-DD` text in the household's time zone.
- Every household-owned table has `household_id`. Household-owned tables that others
  point at, and `users`, also have a unique key on `(household_id, id)` for the composite
  foreign keys.
- `archived_at` is empty for active records (E3, section 6.10).

**households:** `name`, `default_servings` (the usual number of people, at least 1;
Q28), `time_zone` (an IANA name such as `America/Chicago`), `created_at`,
`standard_items_added_at` (when its catalog got the standard items, which happens once; empty
until then; 6.13), `default_dishes_revision` (the last revision of the default dishes its Recipes
got; 0 until it gets the first; 6.18), `default_dish_photos_added_at` (when its dishes got the
default dishes' photos, which happens once; empty until then; 6.19), `dinners_used_from` and
`dinners_used_through` (the first and last dates whose dinners have come off what's on hand: from
the day that began for the household, through the last one that has passed; both empty until it
begins; 6.20, MEA-332).
The time zone is saved by its canonical name, the one Node gives it, from setup, Household and an
AI assistant's change alike (6.17, MEA-272): `america/chicago` and `US/Central` are saved as
`America/Chicago`. These are the names the time zone picker sends, under labels such as "Chicago
(Central Time)" (6.1), and the names of one zone share one date formatter. Node keeps some older
names, such as `Asia/Calcutta` for the zone IANA now calls `Asia/Kolkata`. Until MEA-272, a time
zone was saved as sent. Each then became its canonical name.

**users:** `household_id` (empty only until they join or set up a household; 6.1), `google_sub`
(Google's permanent account ID, unique), `email` (unique, lowercase), `name`,
`created_at`, `whats_new_seen` (the version, such as `1.5`, of the newest release they've seen
on What's new; empty until they first open it; section 7), `tour_seen` (when they finished or
skipped the first-time tour; empty until then; section 7). One household per person (E1).
Until MEA-25, `whats_new_seen` held the release's date. Each saved date then became the newest
release of that day, so someone who had seen 2026-10-21, when 1.3, 1.4 and 1.5 came out, counts
as having seen 1.5.

**sessions:** `id` (SHA-256 of the token), `user_id`, `expires_at`.

**invites:** `email` (lowercase), `household_id` (empty means "create a new
household"), `created_at` (E5). One per household and email, so each household's invite stands
on its own, and at most one per email for a new household (MEA-112).

**stores:** `name` (unique per household, ignoring case), `archived_at` (Q24).

**items:** `name` (unique per household, ignoring case), `notes` (brand, size; Q25),
`default_store_id` (the store it was last ordered or bought from; Q17), `place` (where it's kept:
`fridge`, `freezer`, `cupboard`, `spices` or `household_supplies`; empty for no place yet; 6.21,
MEA-341), `always_have`
(addition 2.2.1), `stock_quantity` (how much is on hand, 0 or more; empty while it's not counted,
as it always is with `always_have`; 6.20), `stock_unit` (optional free text, as on a grocery line,
and only with an amount; 6.20), `minimum_quantity` (the least to keep on hand, more than 0; empty
for no minimum, as it is with `always_have`; 6.20, MEA-334), `minimum_unit` (optional free text, and
only with a minimum; 6.20), `counted_through` (the last date whose dinners its count already
covers; empty when it hasn't been counted since dinners began to come off; 6.20, MEA-332),
`photo_key` (its image, optional, stored as a recipe's photo is and unique to the item; MEA-50,
section 7, "Item images"), `standard_image_checked_at` (when it was checked for a standard image,
which happens once; empty until then; 6.14), `standard_photo_key` (the key of the image that check
gave it, so Items can tell that image from one the household picked since; empty when it gave none,
or until it's recorded; 6.13, 6.14), `archived_at`, `created_at` (Q1).

**grocery_needs** (lines on the list): `item_id`, `quantity` (more than 0), `unit`
(optional free text such as "bags"; Q16), `store_id` (required unless the status is To
Order), `status` (`to_order`, `ordered` or `received`; Q14), `note`, `created_at`,
`ordered_at`, `received_at`, and what receiving the line replaced, which undoing puts back
(6.2, 6.15, MEA-115): `store_before_received` (the store it had, empty when it had none) and
`default_store_before_received` (when it was To Order, the item's default store, empty when it
had none). Both are empty on lines not received. `stock_added` is how much of it receiving added to
the item's stock, in the line's unit, which undoing takes back off, and `counted_before_received`
whether the item was counted before that. Both are empty on lines not received, and on those that
added nothing (6.20, MEA-330), such as one whose amount still waits for a conversion (MEA-331).

**item_conversions** (how two of an item's units convert, where they don't for every item; 6.20,
MEA-331): `item_id`, `quantity` and `unit`, then `equals_quantity` and `equals_unit`, which are as
much of the item, as in 1 cup = 4.25 oz. Quantities are more than 0. Units are optional free text,
as on a grocery line, and empty for a count of the item.

**waiting_amounts** (amounts that wait to change what's on hand of their item until someone says how
their unit converts; 6.20, MEA-331): `item_id`, `quantity` (above 0 to add, below 0 to take off),
`unit`, `need_id` (the received line it adds, unique; empty for any other change), `dinner_id` (the
dinner that used it; empty for any other change; MEA-332). Its id gives the order they came in.
Deleting the line or the dinner deletes it.

**taken_amounts** (what a dinner whose date has passed took off what's on hand of an item, which
changing the dinner puts back; 6.20, MEA-332): `dinner_id`, `item_id`, `quantity` (more than 0, and
less than the dinner used when there wasn't that much left), `unit` (the recipe's; optional).
Clearing the dinner deletes it, and so does counting the item.

**party_lists:** `name` (unique per household, ignoring case), `created_at` (6.15).

**party_items** (the things on a party list): `party_list_id` (deleting the list deletes
them), `item_id` (unique per list), `quantity` (more than 0, what the party needs), `unit`
(optional free text, as on a grocery line), `bought_quantity` (how much was checked off on the
list itself rather than received on Groceries, in its unit), `created_at` (6.15).

**party_allocations** (the part of a grocery line that's for a party item): `party_item_id`,
`need_id` (the line), `quantity` (more than 0, in the party item's unit, which converts to the
line's). It's received when its line is. Its id gives the order it was added to Groceries.
Removing the party item or deleting the line deletes it (6.15).

**party_list_dinners** (the dinners a party list was made from, with Add to party list):
`party_list_id`, `dinner_id` (unique per list). Deleting the list or clearing the dinner deletes
it. Lists made before MEA-333 have none (6.15).

**dishes** (dishes and recipes are one table; Q2): `name` (unique per household,
ignoring case), `servings` (at least 1), `prep_minutes`, `cook_minutes`, `steps` (text,
one step per line), `notes`, `source` (a URL or a book), `photo_key`, `calories`,
`protein_g`, `carbs_g`, `fat_g` (per serving, all optional; Q31b), `tried` (whether the
household has made it; false until someone checks Tried it), `archived_at`, `created_at`,
`updated_at`.

**dish_tags:** `dish_id`, `tag` (one row per tag, unique per dish ignoring case).

**dish_ingredients:** `dish_id`, `position`, `section` (an optional heading such as
"For the sauce"; Q31), `amount` (optional, more than 0; Q33), `unit` (optional, and only
with an amount; a known unit code or custom text; Q32b), `item_id` (required; Q1),
`prep_note` (such as "diced").

**dish_ratings:** `dish_id`, `user_id` (who rated; one rating per person per dish; removing
them from the household empties it and keeps the rating in the average and count), `stars`
(1 to 5; section 7, "Recipe").

**dinners:** `date` (up to 5 per household and date, in the order added; 6.9), `label`
(set on every dinner of a date with more than one, and only then), `type` (`cook`,
`eat_out`, `going` or `leftovers`; Q26), `restaurant_name` (optional, up to 80 characters, on
an `eat_out` dinner and only there; MEA-58, 6.9), `note`, `servings` (at least 1; Q28),
`created_at`, `updated_at`. A date with no row is not planned.

**dinner_dishes:** `dinner_id`, `dish_id` (unique per dinner), `role` (`main`, `side`,
`dessert` or `other`; Q29). Only `cook` and `going` dinners have dishes.

**dish_requests** (requests for a dish or a restaurant): `user_id` (who asked; removing them
from the household removes their active requests and empties it on their completed ones), `kind`
(`dish` or `restaurant`; requests made before restaurant requests are `dish`), `name` (as typed,
or the recipe's name when requested from its page, until Edit saves another), `note`, `dish_id`
(on a dish request, and only there: the recipe the name matched when it was asked for or last
edited, the one the request or the edit made, or the one whose page it was requested from),
`created_at`, `completed_at` (when someone completed it, by
hand or by adding it to a date; empty while it's active; MEA-245), `asked_by` (who asked, by name
as it was when it was completed, so the history still names them after they're removed; empty
while it's active) (6.12).

**ai_connections** (an AI assistant's connection; 6.17): `client_id` (random, unique, the OAuth
client it registered as), `secret_hash` (SHA-256 of its client secret; empty for a client without
one), `platform` (`chatgpt` or `claude`, from its redirect addresses), `redirect_uris`,
`created_at`, `user_id` and `authorized_at` (the admin who allowed it and when; both empty until
then), `last_used_at`.

**ai_tokens**: `id` (SHA-256 of the code or token), `connection_id`, `kind` (`code`, `access` or
`refresh`), `expires_at`, and on a code only, the `redirect_uri` and PKCE `code_challenge` it was
given for.

**ai_proposals** (changes an assistant proposed; 6.17): `connection_id`, `content` (the changes and
what the confirmation page shows of each, as JSON, never changed; an image change, and a new item
with an image, also has the key of the image stored for it), `status` (`pending`,
`approved`, `rejected` or `failed`), `error` (why a failed one failed), `created_at`, `expires_at`
(24 hours later), `decided_at`.

How they connect: a household has users, invites, stores, items, grocery lines, party lists,
dishes, dinners and requests. A request points at the member who asked (a completed one only until
they're removed) and, for a dish, its recipe. A rating points at a dish and, until they're removed,
the member who rated it. A grocery line points at an item and a store. A party list has party
items, which point at items, and a party item's allocations point at grocery lines. It's joined to
the dinners it was made from through `party_list_dinners`. An ingredient points at a dish and an
item. A dinner has dishes through `dinner_dishes`. The AI tables belong to no household: a
connection points at the admin who allowed it, and its tokens and proposals at it, so revoking it
deletes them too.

## 6. Rules

### 6.1 Sign-in, households and invites

1. People sign in with Google (scopes `openid`, `email` and `profile`). Google must
   report the email as verified.

   A sign-in that doesn't finish goes back to the sign-in page, which says why above "Sign in
   with Google", rather than to an error page with nothing to tap (MEA-94). After Cancel or an
   error at Google, more than 10 minutes there, or Back to Google's account chooser after
   signing in, it says "Sign-in was cancelled or expired. Please try again." When Meals can't
   get the account from Google, it says "Google sign-in failed. Please try again.", and for an
   email Google hasn't verified, "Google has not verified this email address." The page's
   address carries only which of these it is, as `?error=cancelled`, `failed` or `unverified`,
   so the page never shows text from its address. Someone already signed in, as after Back to
   Google, goes on to Meals instead.
2. A known Google account is signed in, and its email and name are refreshed. Signing in never
   changes its household, so an account without one goes to the setup page.
3. An unknown account is matched by email against its invites:
   - One invite, to a household: the account joins that household (E5).
   - Invites from more than one household, an invite for a new household, or the
     `ADMIN_EMAIL` account signing in for the first time: the account is created without a
     household and goes to the setup page.
   - No invite: an "invite-only" page shows the email they used, so whoever invited
     them can check the address.

   The setup page asks someone signed in without a household which household to join
   (MEA-112). It shows their signed-in email and Sign out. Someone joining an existing
   household can ask a member to invite that address, reload the page and choose Join
   (MEA-213). It lists each household that invited them, by name, with Join, and for someone
   with an invite for a new household, or the admin, the form to set one up (household name,
   usual servings, starting at 4, and time zone, starting at the browser's; MEA-308). Nobody
   else can set up a household. Invites from several households can wait there at once, and the
   person joins none of them, not even the first to invite them, until they choose one with
   Join. Joining or setting up a household uses up every invite for their email: each
   household's, and the admin's for a new household. Join on an invite that was cancelled after
   the page opened says "That invite was cancelled." and shows the invites as they are now. When
   none is left, the page says there's no invite waiting for their address, with Use another
   account.

   Setup and Household offer the same list of time zones (MEA-308). Each shows its city, then its
   zone's English name, with no UTC offset: "New York (Eastern Time)". The zone's name leaves out
   "Standard" and the place Intl sometimes adds, so Phoenix is "Phoenix (Mountain Time)" and
   Vancouver "Vancouver (Pacific Time)". A city in a region names it too, as "Knox, Indiana
   (Central Time)", and cities Node knows by a former name show their names now, such as Kolkata
   and Kyiv. A time zone that names no city shows as it is, such as UTC. The list goes west to
   east by standard offset, the offset without daylight saving time, then alphabetically by city,
   so it's in the same order all year. Setup starts at the browser's time zone and Household at
   the household's, and what's picked stays when the page's data reloads. When the list doesn't
   have the time zone it starts at, that one is added in its place and stays after another is
   picked, so it can be picked again: UTC, or a browser's name for a zone Node lists by another,
   such as Asia/Kolkata for Asia/Calcutta, which then shows that zone's label twice. Each sends
   its name, such as America/New_York, which is saved by its canonical name (section 5). The
   server builds the list, so the labels are the same in a browser whose time zone data names a
   few zones differently.
4. Members (all equal; E2) can invite by email, cancel invites, and remove other
   members. Each household's invites stand on their own, so another household's invite to
   the same email never stops one (MEA-112). Inviting fails if the email already belongs to
   a member of any household, if the household already invited it, or if the household
   already has 20 invites waiting, the most it can have at a time. An account belongs to one
   household at most, so someone already in one can't be invited to another. Someone signed
   in without a household isn't a member yet, so they can be invited, and the invite waits for
   them on the setup page until they join or set up a household, even when it's their only
   one. A removed member's account and sessions are deleted, and they can be invited again.
   Remove asks first: "Remove Sam? They won't be able to sign in until someone invites them
   again. Their dish and restaurant requests will be removed, but not completed ones." Their
   active requests go with them, and their completed ones stay in Completed requests (6.12,
   MEA-216).
5. The admin invites new households from the Admin page, up to 20 waiting at a time. The
   admin's invite fails, as a member's does, if the email already belongs to a member of any
   household or already has an invite for a new household. Someone signed in without a
   household isn't refused for having an account: the setup page then offers them the form to
   set one up, along with any households that invited them. An invite for a new household isn't
   used up at sign-in: it waits until they set up a household or join one. Admin also lists
   households, each with its members' emails and the emails it invited (MEA-112), and the last
   backup date. The admin is also a normal member of their own household.
6. A new invite, from a household or from the admin, emails the address invited (MEA-26), so
   whoever invited them doesn't have to tell them. It goes through Resend (4.3), to that address
   only. The subject says what it's for: "You're invited to join The Smiths on Meals", with the
   household's name, or for the admin's invite "You're invited to start a household on Meals".
   The email starts with the same words, then what Meals is in the sign-in page's words,
   "groceries, recipes and dinner plans for your household", then says how to accept: "To
   join, sign in with Google using pat@example.com." or "To start it, sign in with Google using
   pat@example.com. Meals then asks for your household's name, usual number of servings and time
   zone." Last, "Sign in to Meals" links to the sign-in page at the address the invite was sent
   to. Its HTML and plain-text versions have the same text (4.3), and the HTML escapes the
   household's name and the address, so they show as typed.

   The email goes out once the invite is saved, outside its transaction, and the page waits for
   it: at most the 10 seconds Meals gives Resend to answer (7, Admin). When Resend accepts it,
   the page says "Invited pat@example.com. An invite email was sent to them.", which screen
   readers hear (MEA-172). Accepted isn't delivered, since Resend can still bounce it or a spam
   filter hold it. When Resend refuses it
   or doesn't answer in time, the invite stays saved: the page lists it and clears the address,
   as for any new invite, and warns "Invited pat@example.com, but the invite email couldn't be
   sent. Tell them to sign in with that Google account." On Admin, both messages say "Invited
   pat@example.com to start a household" in place of "Invited pat@example.com". The app's log
   gets Resend's answer or the error, with the household's id for a household's invite, never
   the address or the API key, and nothing tries again. Nothing that adds no invite sends an
   email: an address that's refused, already invited, or past the 20 waiting. Cancelling an
   invite or using it sends none, and nobody can turn the emails off. Cancelling an invite and
   inviting the address again sends a new email.
7. An invite or member that's already gone counts as done (MEA-69). Cancel on an invite that
   was used or cancelled after the page opened, on the Household or Admin page, and Remove on
   a member someone else removed meanwhile, show the page as it is now (6.11). A member removed
   meanwhile can't remove anyone: their Remove is not found (404), so two members removing each
   other at once leave one of them, never an empty household (2.3, MEA-114).
8. Members are named by their first name, the first word of the name Google gives (MEA-255):
   "Alex Smith" is "Alex". While another of the household's current members has the same first
   name, ignoring case ("Alex" and "alex"), each of them shows their whole name instead, so
   names go back to first names once one of them is removed. This is how the Household page,
   who asked for a request (6.12) and who rated a recipe (section 7, "Recipe") name members. A
   completed request names who asked as they were named when it was completed, shortened the
   same way; someone removed since shows their whole name while a current member has the same
   first name. Names are kept whole, and a removed member's ratings still show as "Former
   member".
9. A page an AI assistant sends the admin to, its connection page or a proposal (6.17), sends
   someone signed out straight to Google's sign-in, and back to that page, query and all, once
   signed in (MEA-266). The page is kept in a cookie for the 10 minutes a sign-in may take, and
   only a page on this site counts. Other protected pages first show the Meals sign-in page.
   Its Google link carries the opened path and query through the same cookie, so a member
   returns to the page they opened (MEA-215). A submitted form supplies no return address.
   Missing or unsafe addresses lead to the grocery list. Setup and invite checks still apply.

### 6.2 Grocery line statuses

| From                | Action                                                     | Result                                                                                                 |
| ------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| To Order            | Check off in a store                                       | Received. A store is required, and it becomes the item's default store.                                 |
| To Order            | Mark ordered (one line, or a store's Mark all)             | Ordered. A store is required, and it becomes the item's default store.                                  |
| Ordered             | Check off, or a store's Mark all                           | Received.                                                                                              |
| Ordered             | Didn't come                                                | Back to To Order, keeping its store (Q20).                                                             |
| To Order or Ordered | Got fewer (enter the amount you got)                       | A Received line for that amount, and the original is To Order with the rest (Q20). The amount must be less than the line's ("Enter an amount less than 0.2"), and when the rest rounds to nothing (6.5), the whole line is received instead (MEA-92). A store is required. If the line was To Order, the store becomes the item's default store (6.3). |
| Received today      | Tap again                                                  | Back to Ordered if it had been ordered, otherwise To Order, with the store it had, so a store picked under "Where did you get it?" comes off again (addition 2.2.3, MEA-115). If checking it off made its store the item's default store, the default goes back to what it was, if it's still that store (6.3). Back To Order, it joins the item's oldest To Order line in the same unit (6.5), at the same store and with the same note, which keeps its unit, so undoing what Got fewer received leaves one line, as before: 3 cups, not lines of 1 and 2 (MEA-225). |

Lines that are To Order or Ordered can be edited (quantity, unit, store, note, and their item's
name, which renames the item everywhere; MEA-311), dragged to another store (section 7, Grocery
list; MEA-281) or deleted. Received lines leave the list, apart
from "received today", and are kept as history (Q21). A line can hold quantities for party lists,
which these changes keep up to date: Got fewer gives them what arrived first (6.15). Receiving a
line adds the rest of it to what's on hand of its item, and tapping it again takes that back off
(6.20, MEA-330).

A store's Mark all is under its ⋯ on the grocery list (section 7, Grocery list): a sheet with a
button for what the store's group has, each saying how many lines it marks, "Mark 7 items ordered"
for its lines To Order and "Mark 2 ordered items received" for its Ordered lines. Tapping one is
the asking, so it marks them with no further question, in two taps as when Mark all asked "Mark 7
Walmart items as ordered?" (MEA-290). It changes only the lines that button counted, and only
those still To Order (or Ordered) at that store (MEA-68). The list doesn't update while it's open
(Q11), so a line added there since, such as Eggs from another phone, is left for next time. The
group then says how many lines changed: "Marked 7 Walmart items as ordered."

The button sends the ids of the lines it counted, joined by commas, and Mark all takes at most
1,000 characters of them, commas included, enough for 100 lines even when each id has 9 digits.
The length is checked before the ids are split, since splitting a long list takes memory
(MEA-237). A longer list marks nothing and shows no count. Instead, "Too many items to mark at
once. Mark some items individually, then try again." shows under the add bar.

### 6.3 Default store

When a line leaves To Order (to Ordered or Received), its store becomes the item's
default store (Q17). Undoing a check-off (6.2) puts back the default store the item had before
it, or none, if the default is still that line's store (MEA-115), and so does unchecking a thing on
a party list when its whole line goes back (6.15, MEA-275). When an item is added to the list, its
default store is filled in, unless that store is archived (Q18).

Changing a line's store, by dragging it to another store's group (section 7, Grocery list) or with
its sheet's Save, is a choice for this trip only: it changes the line's store and nothing else
(MEA-282). The item's default store stays as it was, also when the line goes to or from No store,
however often it moves, and an item without one gets none, so the item is added at its usual store
next time. Ordering or receiving the line at its new store then makes that store the default, as
for any line leaving To Order.

### 6.4 Adding to the list

- Typing an item name suggests existing, non-archived items: names that start with the
  typed text first, then names that contain it, most often added first within each. A
  name with no match offers "Add new item". Here and wherever items or dishes are suggested,
  each suggestion has room around it and a line between it and the next, so it's clear where
  a long name that wraps ends (MEA-139). Escape closes only the suggestions: a sheet they're in
  stays open, with what was typed, and the next Escape closes it (MEA-141).
- Quantity starts at 1. The unit is pre-filled with the one used last time for that item.
- If the item already has To Order lines, a warning shows what they come to ("Milk is already on
  the list: 2 gal at Walmart") and offers to change the quantity and unit. It adds up the lines in
  each unit, ignoring case and spelling ("lbs" is "lb", 6.5), in the unit of the oldest line in it,
  and names the store only when all the lines are at it: lines of 1 and 2 cups at Walmart, as
  Didn't come can leave (6.2), are "3 cups at Walmart", and lines in two units "2 cans and 1 lb"
  (MEA-225). When the unit typed is the lines' only unit, the quantity is pre-filled with the sum
  and the unit with the lines': adding 1 lbs of butter to a line of 2 lb suggests 3 lb (MEA-93).
  Otherwise both are pre-filled with what was typed. Update leaves the item one To Order line, its
  oldest, with that quantity and unit, and deletes the others, whose party quantities move to it
  (6.15), so the list asks for what was typed and no more (MEA-225). If the item only has an
  Ordered line, the warning offers to add a new To Order line instead (Q22).
- Add again on a line in Grocery History (section 7) adds its item as the add bar would, with the
  line's quantity and unit and without its note (MEA-295). The store is the one it was received
  at, or once that's archived, the item's usual store, as the add bar fills it in, which is No
  store when that's archived too or the item has none (6.3, 6.10). It asks what the add bar asks:
  whether to restore an archived item, and the warnings above, whose suggested sum includes the
  line's amount. Cancel leaves the list as it was. Adding again changes no usual store, and the
  line stays in history as it was. Add again sends only the line's id, and Meals works out the rest
  from the line, which must be the household's and still received: one whose check-off was undone
  since isn't history anymore. An answer to a question also sends the amount it was about, as the
  add bar's answers do.

### 6.5 Amounts and units

- Amounts can be typed as `2`, `1.5`, `1 1/2`, `1/2` or `½`, and are stored as numbers.
- The sums a duplicate warning shows and suggests (6.4), the rest Got fewer leaves, a line undone
  into another (6.2), the lines a party list adds to, takes from or splits (6.15, MEA-267), the
  amounts Add to party list works out (6.15, MEA-321), what adding to or taking from an item
  leaves on hand (6.20, MEA-330), or has waiting to (MEA-331), and what a dinner uses of one or puts
  back (MEA-332) are rounded to 9 decimal places. That drops the noise binary arithmetic leaves, so
  1.1 + 2.2 is 3.3 rather than 3.3000000000000003, and keeps a line in step with party quantities in
  another unit (6.15). Rounded to 3 places, a rest of 5 oz on a line in lb (0.3125 lb) would become
  0.313 lb and leave 0.0005 lb behind when the party's part is checked off (MEA-92). What rounding
  leaves on hand of an item that's all used up, such as by three dinners of a third each, up to a
  millionth of its unit, is none left (6.20, MEA-332).
- The grocery list, party lists, Grocery History, what's on hand on Items, What you'll need
  (6.8) and a recipe's nutrition show numbers to 2 decimal places, without trailing zeros
  (1.5, 0.33), and one above zero as at least 0.01, never 0 (MEA-92).
- Known units (Q32b) and how much each holds:

  | Volume | Holds   | Weight | Holds |
  | ------ | ------- | ------ | ----- |
  | tsp    | 1 tsp   | oz     | 1 oz  |
  | tbsp   | 3 tsp   | lb     | 16 oz |
  | fl oz  | 6 tsp   |        |       |
  | cup    | 48 tsp  |        |       |
  | pint   | 96 tsp  |        |       |
  | quart  | 192 tsp |        |       |
  | gallon | 768 tsp |        |       |

- Common spellings map to known units ("teaspoons", "Tbsp", "tablespoon", "c", "cups",
  "ounces", "lbs", "pounds" and so on). Anything else is a custom unit (clove, can,
  pinch, g).
- Volume and weight are never converted into each other, but for what's on hand of an item with a
  conversion of its own that says how they do (6.20, MEA-331), and what planned dinners and its
  minimum need of it (6.8).
- An amount with no unit is a count ("3" eggs).

### 6.6 Scaling and display

- Scale factor = target servings ÷ the recipe's servings. The target is the recipe
  page's servings control, or the dinner's servings when the recipe is opened from a
  dinner (Q28).
- At the recipe's own servings, amounts show exactly as entered.
- Otherwise, known units are converted to the unit whose range contains the amount (Q32):
  - volume: tsp below 1 tbsp; tbsp from 1 tbsp up to 1/4 cup; cups from 1/4 cup up to
    1 gallon; gallons from 1 gallon
  - weight: oz below 1 lb; lb from 1 lb
  - pint, quart and fl oz are never picked automatically
- Numbers round to the nearest kitchen fraction: a whole number plus 1/8, 1/4, 1/3, 1/2,
  2/3 or 3/4. Anything above zero shows as at least 1/8.
- Custom units and counts are scaled and rounded the same way and keep their unit. A common word
  unit, one `src/lib/ingredient-text.ts` lists with its plural (can, clove, slice, stick and
  others), takes the singular for 1 or less and the plural above 1, by the number shown after
  rounding, as cup and cups do: 1/2 can, 1 clove, 2 cloves, 3 slices (MEA-208). It's matched
  ignoring case and keeps its letters: "Cloves" says "Clove". The ending a plural adds to one typed
  in all capitals is in capitals too: "CLOVE" says "CLOVES" (MEA-328). Abbreviations (g, kg, ml) and
  other custom units stay as typed, and so does every custom unit at the recipe's own servings.
- Ingredients with no amount are never scaled (Q33).
- A count of 1 or less names the item in the singular when it's one of the standard items (6.13)
  that recipes count one at a time, listed in `src/lib/recipe-view.ts`: 1 Egg, 1 Yellow Onion,
  1/2 Lemon (MEA-301). It goes by the count shown, after rounding, so 15/16 of an egg is 1 Egg.
  The whole name is matched, ignoring case as item names are (2.3), and keeps its letters: "eggs"
  says "egg". Any other name shows as stored: a count above 1 (2 Eggs), an amount with a unit
  (1 cup Eggs), no amount (Eggs), and an item with no singular listed, such as Asparagus, or
  Kidney Beans, which come by the can, not the bean. The item keeps its name everywhere else.
- What planned dinners use of an item (6.8) is always in the unit whose range holds it, also at the
  recipes' own servings, because it can combine several recipes.

| Entered          | Scale  | Shown      |
| ---------------- | ------ | ---------- |
| 1/4 cup          | ×3     | 3/4 cup    |
| 1 tsp            | ×12    | 1/4 cup    |
| 1 tbsp           | ×16    | 1 cup      |
| 1/4 cup          | ×1/2   | 2 tbsp     |
| 1 lb             | ×1/2   | 8 oz       |
| 8 oz             | ×3     | 1 1/2 lb   |
| 1 quart          | ×2     | 8 cups     |
| 2 cloves         | ×1 1/2 | 3 cloves   |
| 2 cloves         | ×1/2   | 1 clove    |
| 1 (eggs, a count) | ×1 1/2 | 1 1/2     |
| salt (no amount) | any    | salt       |

### 6.7 Step warnings

When a recipe is scaled, a step is marked "amounts in this step aren't scaled" if it
contains a number. Numbers that are times or temperatures don't count: those followed by
°, degrees, minutes, min, hours, hr, seconds or sec, including ranges like "25 to 30
minutes" (Q34, change 2.1.3). A whole number from 100 through 600 immediately after "oven to",
"preheat to", "bake at" or "roast at" also counts as a temperature, regardless of case (MEA-212).

### 6.8 What you'll need

Under What you'll need, Groceries shows what to buy for the dinners planned in the next 7 days, and
to keep each item's minimum on hand (6.20, MEA-334; 7, Grocery list). It's worked out from what's on
hand (6.20) each time the page loads, so nobody goes through the recipes marking what they have
(MEA-333). It takes the place of the pantry checklist, where they did (Q5, Q35). MEA-125 removed the
checklist's code, and MEA-333 its tables. Grocery lines that its Need added stay on the list.

- It covers dinners from today through 6 days from today (Q5), in the household's time zone (2.3).
  Today's count, since what they use comes off what's on hand the day after (6.20).
- What the dinners use of an item is added up across their recipes, at each dinner's servings (6.6).
  As when dinners come off what's on hand, Eating out and Leftovers use nothing, and neither does an
  ingredient without an amount or an item marked Always have (2.2.1). An archived item counts like
  any other (6.10). An item on a party list made from one of the dinners is left out of what that
  dinner uses, since the list buys it (6.15).
- An item is short by what the dinners use and its minimum, less what's on hand and what's on the
  list for it. A line counts while it's To Order or Ordered, except its parts for party lists, which
  the party uses (6.15). An amount that waits for a conversion counts too, to add or to take off
  (6.20).
- So an item below its minimum is short with no dinner planned that uses it, and a staple used
  outside recipes, such as milk or coffee, gets bought before it runs out (MEA-334). While an item
  is archived its minimum doesn't count, since the household doesn't buy it anymore (6.10).
- What it's short by is in the unit it's counted in and rounds up to a whole number of it, so
  0.37 gal shows as 1 gal. Units convert as what's on hand does, through the item's own conversions
  and with a unit and its plural as one (6.20). None left is the same in any unit, so then it's in
  the first of these that the minimum and everything the dinners use convert to: that unit, and the
  unit the item was last on the list in. When they convert to neither, it's in the minimum's unit,
  or for an item without one, the recipes' own, picked as in 6.6.
- **Not counted** isn't none. When the dinners and the minimum need more of such an item than is on
  the list, Meals asks how much is on hand. None and Always have take one tap. Any other amount is
  typed, with its unit filled in, picked as for an item with none left. An answer counts the item as
  its sheet on Items does (6.20). It's refused once the item has an amount or Always have, so one
  from a page that's out of date never changes what someone else said or received since: "Eggs is
  set already: 6 on hand".
- **Units that don't convert.** With 1 bag on hand and dinners that use 2 lb, or a minimum of 2 lb,
  Meals asks how they convert, and keeps the answer as one of the item's conversions, as it does on
  Items (6.20), so it asks once. It doesn't ask about what's on the list or waiting when there's
  enough without it.
- **Add all** puts what's short on the list, and nothing goes on it otherwise, so a line someone
  deletes doesn't come back by itself. It asks first ("Add 3 items to the list?") and adds only the
  items it counted, as much of each as it's short by then. As with Add all to Groceries on a party
  list (6.15), an item joins its oldest To Order line in a unit that converts, or goes on a new line
  at its usual store (Q18), and never joins an Ordered line. What's on the list is no longer short.

### 6.9 Dinners and reuse

Moving to an occupied date from the dinner page names its dinners and asks for confirmation. After the swap the destination shows where those dinners went.

- A date has one dinner unless someone adds another (MEA-5), such as one for the kids and
  one for the adults, up to 5. Each has its own type, note, servings and dishes. The types are
  Cooking at home, Eating out, Bringing a dish and Leftovers. All have a note. Cooking at home
  and Bringing a dish also have dishes and servings (Q26).
- Eating out also has a restaurant (MEA-58): its name as typed, with extra spaces taken out, up
  to 80 characters, or none. It's typed in the dinner's Restaurant field, saved with its note,
  or comes from a restaurant request (6.12). Restaurants aren't kept anywhere else, so there are
  no suggestions. Switching an Eating out dinner to another type removes its restaurant without
  asking, and switching back starts with none. Copy a dinner copies only dinners with dishes, so
  it removes the restaurant too.
- A dinner has a label only when its date has more than one, and then every dinner on it
  needs one: up to 30 characters, unique within the date ignoring case. Adding the second
  dinner asks for both labels. When clearing leaves one dinner, its label is removed. A new
  dinner starts as Cooking at home with the usual servings, an empty note and no dishes.
- Add a dinner asks for the labels the date needs when it opens, with focus in the first one
  rather than on ✕ (MEA-201), and a reload while it's open doesn't change what it asks. When Add
  dinner is refused, the sheet asks again from the date's
  dinners as they are now, keeping what was typed (MEA-146). So when someone else added or
  cleared a dinner meanwhile, and the sheet asked for a label too many or too few, nothing is
  added, it says "This day's dinners changed. Check the labels and try again.", and the next try
  can go through.
- Servings start at the household's usual number (Q28).
- Once a dinner's date passes, what its dishes use comes off what's on hand, and changing the dinner
  after that changes what's on hand to match (6.20, MEA-332).
- A date with no dinner shows Cooking at home, with the usual servings and an empty note,
  without saving it. The date stays not planned until a dish, a copy, a type or Save plans it.
- Every dish in a dinner has a role. The first dish added defaults to Main and later ones
  to Side. Dishes are listed Main, Side, Dessert, Other (Q29).
- **Copy a dinner** (Q3, Q30): the picker groups past dinners that have dishes by their
  exact set of non-archived dishes. Past means dated today or earlier, in the household's time
  zone (2.3), since one planned for a later date isn't made yet. Each group shows its dishes,
  how many times it was made, and when it was last made. A group whose copy sets a type other
  than Cooking at home names it first on that line, such as "Bringing a dish · Made Fri, Oct 23",
  so nobody changes a dinner's type without seeing it (MEA-199). The most-made groups are listed
  first. Typing, up to 80 characters as in a dish name, filters to groups with a dish whose
  name matches, most recent first. After each change to the search, screen readers hear how many
  groups it leaves, such as "2 past dinners", or "No past dinners with “fish”." (MEA-171).
  Copying sets the type and the dishes with their roles. Each dinner counts on its own, so a
  date with Kids and Adults dinners counts as one make for each.
- The picker asks for the groups each time it opens, rather than the date's page sending them,
  so the page and its reload after every change stay small however long the household's history
  grows (MEA-102). Until they come, it says "Loading past dinners…", and once they come, focus
  moves from ✕ to the search (MEA-201). Without an answer from Meals
  it says "Couldn't reach Meals. Check your connection and try again.", and after an error there
  "Something went wrong. Please try again." (6.11). Opening it again asks again.
- A copy has exactly the dishes the picked group showed (MEA-85). The type and roles come from
  the latest past dinner that still has just those dishes, so a change to the group's latest
  dinner since the page showed it, such as going out instead or adding a dish, doesn't come
  along. When no past dinner has them anymore, nothing is copied: the picker says "That dinner has
  changed. Pick one to copy again." and lists the dinners as they are now.
- **Move to another date** (addition 2.2.2) moves all of a date's dinners, and swaps them
  with the other date's if it has any; a date's dinners can't be moved separately. Move, beside
  the date at the top of its page, opens it (7). Dragging a day onto another in the week view
  does the same, with a mouse or a finger (7, Menu).
- **Add to party list** (MEA-268) puts what a dinner's dishes need, for its servings, on a party
  list (6.15), so a party can be planned as a dinner of its own beside the family's, such as one
  labeled Party. Each Cooking at home or Bringing a dish dinner with at least one dish has it, and
  it changes no dinner.

### 6.10 Archiving

Stores, items and dishes are archived instead of deleted (E3). Archiving hides a record from
pickers, suggestions and default lists (the Items and Recipes pages have a "show archived"
switch). Everything that already uses it keeps working: past dinners, recipes, history, and lines
on the list. An item keeps its image and its place. It can be restored at any time. Its name stays
taken, so adding the same name offers to restore it.

### 6.11 Freshness

Every page reloads its data when opened and when you come back to the tab or app (Q11).
Coming back reloads only once the server answers, because a reload that can't reach it would
put an error page in place of the page and lose what was typed (MEA-80). The page doesn't ask
while the device says it's offline, and otherwise waits up to 3 seconds for `/healthz` to answer
OK. Without that answer, the page stays as it is, with what was typed, and "Couldn't refresh"
shows at the bottom left, level with the feedback button, or just above the bar of Save and
Cancel on New recipe and Edit recipe (7, MEA-299). It tries again the next time you come
back, and when the device's connection comes back. The line goes once the page gets new data from
the server, from a later return, a save or another page, and an earlier check that gives up
afterward doesn't bring it back. A page that did reload doesn't reload again when the connection
comes back. If two people change the same thing, the last save wins, but an item's sheet changes
its place, what's on hand and the minimum only where they were changed there (6.20, 6.21, MEA-330),
and Groceries takes an answer about how much is on hand only while there's none (6.8).

A change on the Grocery list, Grocery History, Items, Household or a recipe that gets no answer from Meals, such as
a line's circle tapped with one bar of signal, leaves the page as it is, with any open sheet and
what was typed, and says "Couldn't reach Meals. Check your connection and try again." where that
form shows its other messages: beside the line, in its sheet, under the add bar, in the store's
group for Mark all, or by the item or button in What you'll need (MEA-111). An error page from something in between, such as a proxy, counts as
no answer. An unexpected error from Meals itself says "Something went wrong. Please try again."
instead. Either way the page doesn't reload, since that needs the server too. Tried it goes back
to what's saved, as the stars and Request still show it, so tapping it again tries again.
Tapping a line's circle again, after an earlier tap on the page got no answer, finds the line
already received if that tap did reach Meals. A check-off the page already sent for that line
counts as done then: the list shows the line received, with no message (MEA-133). Otherwise, as
when someone else checked it off first, the row says "This line was already received".

### 6.12 Requests

- Anyone in the household can ask for a dish or a restaurant, see every request, and edit,
  complete or remove any of them (E2). A request is active until someone completes or removes it
  (below).
  Active requests are listed oldest first, dish and restaurant requests together, each with the
  dish (or "Eating out" and the restaurant), "Recipe link" if its recipe has one (below), the note
  if there is one, and "Asked by" with the asker's name (6.1). Showing who asked is an exception to
  section 12, for requests only.
- The dish field suggests the household's active dishes and offers a new one, like adding a
  dish to a dinner (6.9). Every dish request links to a recipe. A name that matches an active
  dish, ignoring case, links to it. Any other name adds a dish to Recipes with that name, the
  household's usual servings and no recipe yet (2.1.1), and links to it. A name that matches an
  archived dish asks "Chili is archived. Restore it and request it?" with **Restore it and
  request**, which restores it and adds the request, and **Cancel**, which adds nothing (6.10).
- **Recipe link (optional)**, on the Menu's form for a dish, is the web address of a recipe for it,
  so whoever cooks it can open that recipe (MEA-339). It has to start with `http://` or `https://`,
  as in Import from a link (7, Edit recipe). When the dish's recipe has no Source, such as a new
  dish's or a default dish's, the link is saved as its Source, and nothing else on the recipe
  changes. When its Source is already that link, whatever words follow it there, the request is
  added as usual. Any other Source refuses the request: nothing is added, restored or changed, and
  the form keeps what was typed and says "Tacos already has a different source. Leave out the link,
  or give this dish another name." Restore it and request follows the same rules. Every active
  request for a dish whose recipe's Source starts with a web address shows "Recipe link", which
  opens that address in a new tab, whether or not a request brought it. It's changed on the recipe,
  under Source, where it stays once the request is completed.
- A recipe's page also has **Request** (MEA-41; section 7, "Recipe"), which adds a request for
  that recipe from the signed-in person, linked to it, named as the recipe is named then, with
  no note. A recipe with any active request, from either place, shows "Requested" in its place,
  and shows Request again once its requests are completed or removed. Tapping Request after
  someone else requested the recipe adds nothing, so the page never adds a second request; the
  Menu's sheet still can. An archived recipe has no Request.
- The recipe a request links to is set when the request is made, and changes only when Edit saves
  another name for it (below): a request keeps it, and its name, after the recipe is renamed or
  archived. Completing or removing a request leaves its recipe in Recipes.
- Requests made before every request had a recipe were linked once, when that change was
  deployed: to the dish with the name, ignoring case, if there was one (an archived one stayed
  archived), and otherwise to a new one made as above. Requests with the same name shared one
  new dish, spelled as the oldest request typed it.
- A restaurant request (MEA-49) asks to eat out, at a restaurant typed by name, with no
  suggestions. Restaurants aren't kept anywhere, so the request links to nothing: it shows
  "Eating out" and the name as typed. Requests made before restaurant requests are dish requests.
- The dish or restaurant name is required and up to 80 characters; the note is optional and up
  to 200, and a dish's recipe link is optional and up to 500 (MEA-339). Each field stops taking
  characters at its limit, pasted text included, and says so while it's full. The server refuses
  anything longer (4.5).
- Each new request emails everyone else in the household (MEA-254), so it doesn't go unnoticed
  until someone opens the Menu: a dish or restaurant request from the Menu, one Restore it and
  request adds, or Request on a recipe's page. Each member gets their own email, at their Google
  account's address, through Resend (4.3); the person who asked gets none, and nor does anyone in
  another household. The subject says who asked, named as the household sees them (6.1), and what
  for, such as "Sam requested a dish: Lasagna" or "Sam requested a restaurant: Olive Garden". The
  email says the same, then the note, such as "Note: Extra cheese", when there is one, and "See it
  on the Menu", linking to the Menu at the address the request was sent to. The HTML escapes names
  and the note, so they show as typed. The emails go out once the request is saved, outside its
  transaction, all at once, and the page waits for them: at most the 10 seconds Meals gives Resend
  to answer (7, Admin). The request stays saved when an email fails, and the others still go: the
  app's log gets Resend's answer or the error with the member's id, never their address or the API
  key, and nothing tries again. Nothing that adds no request sends any: a refused name, link or
  note, a name that matches an archived dish until Restore it and request adds it (6.10), or
  Request on a recipe someone requested first. Editing, completing, adding to a date or removing a
  request sends nothing, and nobody can turn the emails off.
- A date's page (MEA-57; section 7, Dinner) lists the same requests under its dinners, with the
  same dish and "Recipe link" or "Eating out" and restaurant, note and "Asked by", Edit (below), and
  no Complete or Remove beside them. A dish
  request there has **Add**, which puts its recipe on one of the date's dinners: the only one that
  can have dishes (Cooking at home or Bringing a dish), or, when several can, the one picked from
  their labels. When none can, it goes on a new Cooking at home dinner at the usual servings: on
  a date with no dinner, that plans it, and on a date with dinners, Add first asks for labels as
  Add a dinner does (6.9). A date that already has 5 dinners gets none, and the page says why;
  a dinner there that can have dishes still takes it. The dish is Main on a dinner without dishes
  and Side otherwise, and its role can be changed after (6.9). The request's note, if it has one,
  goes on the end of the dinner's note on a line of its own; when something typed in that note
  isn't saved, it stays with the request's note on its end, for Save. The request is then
  completed (below), its recipe stays in Recipes, and the page says "Added Lasagna." ("Added
  Lasagna to Kids." on a date with more than one dinner). Nothing changes, the request stays
  active, and the page says why, when the dish is already on that dinner, its recipe is archived
  (restore it first; 6.10), the note would take the dinner's past 2,500 characters, someone
  changed the date's dinners meanwhile, or someone completed or removed the request (6.11).
- A restaurant request there has **Add** too (MEA-58), which plans eating out at its restaurant
  as a new dinner on the date and changes none of the date's dinners: Eating out, with the
  restaurant as the request names it, the request's note as its note, and the usual servings
  (6.9). On a date with no dinner, that plans it, and a note typed there and not saved stays,
  with the request's note on its end, for Save, as for a dish. On a date with dinners, Add first
  asks for labels as Add a dinner does (6.9), so the date's first dinner gets a label when this
  is its second. A date that already has 5 dinners gets none, and the page says "This day
  already has 5 dinners. Clear one to add another." The request is then completed (below), and
  the page says "Added Olive Garden." ("Added Olive Garden to Adults." on a date with more than
  one dinner, with the new dinner's label). Nothing changes, the request stays active, and the
  page says why, when a label isn't right, someone changed the date's dinners meanwhile, or
  someone completed or removed the request (6.11).
- When Add's sheet, asking which dinner or for labels, is refused, it asks again from the date's
  dinners as they are now, keeping the labels typed, as Add a dinner does (6.9, MEA-146). When
  someone changed the date's dinners meanwhile, it says "This day's dinners changed. Check the
  labels and try again." When Add would now ask nothing, as for a dish once just one of the
  date's dinners can have it, or on a date that now has 5 dinners, the sheet closes, its message
  shows under Requests, and Add then does what it does without asking.
- When Add is refused because the dish is already on that dinner, such as "Lasagna is already on
  this dinner", **Remove request** shows beside the message, under Requests or in Add's sheet
  (MEA-198), so a request someone already planned doesn't stay on every week. It removes the
  request as Remove does (below), and the date's dinners stay as they are. Add's sheet, if open,
  closes, and the page says "Removed the Lasagna request." Removing a request that someone
  completed or removed meanwhile changes nothing, and the page shows the requests as they are now
  (6.11). No other refusal offers it.
- **Edit** (MEA-251), on each active request on the Menu, under its ⋯ (MEA-302), and on a date's
  page, opens a sheet titled "Edit request" with the request's name and note as they are now:
  Dish, with suggestions as when asking for one, or Restaurant, then Note, with the same limits,
  and **Save** and
  **Cancel**. Save saves the name and note together, and the request keeps who asked, when, and
  its place in the list. A dish request saved with another name links to its recipe as a new
  request with that name would: the active dish with the name, ignoring case, or a new one added
  to Recipes. The recipe it linked to before stays as it is. A name that matches an archived dish
  asks "Chili is archived. Restore it and save the request?" with **Restore it and save**, which
  restores it and saves the request linked to it, and **Cancel**, which goes back to the sheet
  and saves nothing (6.10). Saving the name it has, with extra spaces taken out, keeps the link,
  so changing only the note never changes it; the name in another case is another name. A
  restaurant request saves its name as typed and its note, and links to nothing. Cancel, or
  closing the sheet, saves nothing, and the next Edit starts again from the request as it is. When
  the server refuses a name or note, nothing changes and the sheet says why. Saving a request that
  someone completed or removed meanwhile changes nothing: the sheet says "Someone completed or
  removed that request, so nothing was saved." and the page shows the requests as they are now
  (6.11). What's saved shows wherever the request does, and Add on a date's page uses it. Edit
  doesn't change a dish request into a restaurant request or back, or who asked, and a completed
  request has no Edit.
- **Complete** (MEA-245), with Remove under a request's ⋯ on the Menu (MEA-302), completes an
  active request without asking first, as adding it to a date does. A completed request leaves
  the active requests for **Completed requests**, a page of its own that a link under them on the
  Menu opens (MEA-316; section 7), and stays there as it was: nothing edits, restores, completes
  again or removes it. It keeps its name as asked for, whether it's a dish
  (linked to its recipe) or a restaurant, its note, and who asked, named as they were when it
  was completed (6.1), with the date it was completed in the household's time zone. Completed
  requests are listed newest first.
- **Remove** deletes an active request for good, without asking first, and it doesn't go in
  Completed requests. Completing or removing a request that someone completed or removed
  meanwhile changes nothing, and the page shows the requests as they are now (6.11).
- Requests have no other statuses, and no link to the dinners they went on. Removing a member
  removes their active requests; their completed ones stay in Completed requests, still naming
  them. Requests added to a date or removed before Complete came (MEA-245) were deleted, so
  Completed requests started empty.

### 6.13 Standard items

Every household's catalog starts with 288 common groceries and household goods, from Apples to
Cat Litter, so people can pick them instead of typing each one (MEA-61). They're listed in
`src/lib/server/standard-items.ts`, grouped by kind so the list is easy to review, with where each is
kept (6.21).

- A new household gets them as it's set up (6.1): it's set up with all of them or not at all. A
  household set up before them gets them when the app starts, and so does one set up on the old
  version during a deploy (4.4), at the next start.
- A name the household already has, matched ignoring case as item names are (2.3), keeps its item
  as it is, with its name, notes, store, image and history. An archived item counts, and stays
  archived (6.10). Every other name is added as an active item with nothing filled in but its place
  (6.21). None goes on the grocery list.
- A household gets them once, in one transaction, and `standard_items_added_at` records when.
  Nothing adds them again, so an item renamed, archived or removed since stays that way, and a
  change to the list reaches only households set up after it. If adding them fails when the app
  starts, that household's catalog stays as it was and the app doesn't start, as with a failed
  migration; the next start tries again.
- They start with a photo (6.14), and they're ordinary items: listed on Items, suggested in the
  add bar and for recipe ingredients, and renamed, given notes or another image, and archived like
  any other.
- Items lists the ones the household hasn't used or changed under More items, after its own
  (7, Items; MEA-297). A standard item is one made when the household got them, its `created_at`
  the same as `standard_items_added_at`, that still has its name as the list spells it, so an
  item the household made itself is never one, even with a standard item's name, and nor is one
  renamed, even only in case. It's unused while it's as the household got it: no line for it on
  the grocery list or in Grocery History, no store, which ordering or buying it gives it (6.3),
  no notes, no amount on hand, minimum, conversions or Always have (6.20), the place it started in
  (6.21), and the photo the check gave it (6.14), or no image before the check. So the photo doesn't
  count as a change, and nor do archiving and restoring, but another image or none does. Items looks
  at the item as it is, so one taken off the list before it was ordered, or with its notes cleared,
  is unused again.

### 6.14 Standard images

Each standard item (6.13) has a photo, so people can tell common groceries apart at a glance
(MEA-62).

- The photos are in `standard-images/`, packaged with the app, so nothing is searched for or
  downloaded while it runs. Each standard item has a JPEG of up to 800 px square and a 400 px
  thumbnail, as Items stores an image (7, Item images), named after the item without case, accents
  or punctuation: `jalapenos.jpg` and `jalapenos-thumb.jpg` for Jalapeños. They're photos anyone
  may reuse without credit: CC0 or public domain photos from Wikimedia Commons and Openverse, many
  by US agencies such as the National Cancer Institute and USDA, and Pixabay photos under the
  Pixabay Content License. Each was chosen to show the item plainly and without a brand where
  possible, then cropped square and resized. `standard-images/credits.csv` records each one's
  source, author and license.
- An item is checked for a standard image once, and `standard_image_checked_at` records when. If
  its name is a standard item's, matched ignoring case as item names are (2.3), and it has no
  image, it gets a copy of that photo of its own, stored as an image picked on Items is: shown
  only to its household, backed up, and changed or removed on Items like any other (4.4, 4.5). An
  archived item counts, and stays archived (6.10). An item with an image keeps it.
- Items are checked right after a save that makes them: setting up a household (6.1, 6.13), the
  add bar (6.4), adding to a party list (6.15), and saving or importing recipes (7). The save comes first and stays done. When the
  app starts, every item not yet checked is checked: every item when the photos came, one made by
  the old version during a deploy (4.2), and one whose check failed.
- Checking stops at a failure, such as a full disk: the items checked so far keep their copies,
  the copy being stored is deleted, and the rest are checked at the household's next such save or
  the next start. After a save, the failure shows as an error, although the save stays done. A
  failure when the app starts stops it from starting, as a failed migration does (6.13). The app also doesn't start if a standard item's photo is missing from
  `standard-images/`, as when it wasn't packaged with the app.
- Since each item is checked once, nothing gives it an image afterward: an image removed stays
  removed, a replaced one stays, and renaming an item keeps its image, or its lack of one, even
  when the new name is a standard item's. A new item with a standard name gets the photo, such as
  after the standard item was renamed. A change to the photos reaches only items checked after it.
- The check records the key of the image it gives in `standard_photo_key`, so Items can tell it
  from an image the household picked since (6.13). When the app starts, an item with an image
  checked without that record, as every one was until MEA-297, or by the version a deploy
  replaces (4.4), gets it if its image is still a copy of the photo for its name: its thumbnail
  the same, byte for byte, which an image the phone resized never is. An image whose files are
  gone, as after a restore that skipped the photos, is a copy of nothing. An image the household
  picked is compared again at each start, which reads only its thumbnail and the library's.

### 6.15 Party lists

A household keeps what a party needs on a list of its own, apart from the grocery list, and puts
it on the grocery list to shop for it (MEA-247). The two stay in step: what's bought on either
shows on both.

- A household has any number of party lists. A name is needed, up to 60 characters, and is unique
  within the household ignoring case, as item and store names are (2.3): "You already have a party
  list called Birthday." **Party lists**, on the Grocery list, lists them by name, each with how
  many of its things are bought ("3 of 8 bought"). New list starts one and opens it. A list's
  Edit renames it, or deletes it after asking.
- A list's things are the household's items (Q1): food, drinks, decorations and supplies alike,
  listed together wherever they're kept (6.21). Each has a quantity and an optional unit, with the
  add bar's limits (6.4, 6.5). The item field suggests the household's items, and a new name joins
  them and gets its standard image (6.14). The unit starts as the one last used for that item. An
  item is on a list once: adding it again says "Chips is already on this list.", and an archived one
  says "Candles is archived. Restore it on Items first." A thing's quantity can be changed and the
  thing removed, but its unit stays as it was added; another unit means removing it and adding it
  again. Things are listed by name.
- **Add to party list**, under a dinner's More actions on its date's page (7, Dinner), puts what
  the dinner's dishes need on a party list, for a party planned as a dinner of its own (6.9,
  MEA-268). It asks for the list: one the household has,
  or a new one, whose name starts as the dinner's label, or "Party" when it has none, and its date,
  such as "Party Sat Dec 6", and follows the rules for any list's name. Each ingredient is scaled by
  the dinner's servings, as saved, over its recipe's, as the recipe opened from the dinner scales it
  (6.6), archived dishes included. An item is one thing on the list however many of the dinner's
  ingredients name it, with their amounts added up when they convert, volume with volume and weight
  with weight, in the unit whose range holds the total (6.6); a custom unit adds up only with the
  same one, ignoring case, and a count only with counts (6.5). An item with an ingredient that has
  no amount, or with amounts that don't add up, goes on once as 1 with no unit. Items marked Always
  have are left out (2.2.1), and so are archived ones, as adding one by hand refuses it. Items
  already on the list stay as they were, so adding the same dinner again adds nothing. Nothing goes
  on Groceries until the list's Add to Groceries. The date's page then says how many things went on
  which list, with a link to it ("Added 5 things to Party Sat Dec 6."), names the things on it as 1
  ("Salt is on the list as 1. Set how much the party needs there."), and names the items that were
  already on it and the archived ones, which are restored on Items.
- Meals keeps which dinners a list was made from (MEA-333). The list buys what's on it, so what such
  a dinner uses of those items isn't part of what planned dinners need (6.8), and doesn't come off
  what's on hand once its date passes (6.20). It goes by item, whatever the amounts, and by what's
  on the list at the time, so once a thing is removed from the list, or the list is deleted, the
  dinner uses it like any other dinner does. A dinner moved to another date stays with its list, and
  a copy of it has none. A list made before MEA-333 doesn't have its dinner until the dinner is added
  to it again.
- **Add to Groceries** on a thing puts what it still needs on the grocery list: its quantity, less
  what's bought and what's on the grocery list for it already, so adding it again adds nothing.
  **Add all to Groceries** asks first ("Add 3 items to Groceries?"), adds what each thing it
  counted still needs, as Mark all changes only what its button counted (6.2), and then says how
  many it added. Things stay on their lists.
- What's added joins the oldest To Order line for its item in a unit that's the same, ignoring case
  and spelling ("lbs" is "lb"), or converts to it within volume or within weight (6.5): 2 cups for
  a party on a line of 2 quarts makes it 2.5 quarts. The line keeps its unit, and the thing keeps
  its own quantity and unit. Without such a line, it goes on a new To Order line in its own unit at
  the item's usual store (Q18). It never joins an Ordered line, whose order was placed (2.3). A
  unit that doesn't convert stays on a line of its own: no unit (a count) joins only a count, and a
  custom unit only the same one ("bag" and "bags" are two).
- The part of a line that's for a party is kept with the line, in the order it was added to
  Groceries; the rest of the line is the household's own. A thing is bought once all it needs is
  bought, and then shows "Bought", struck through. Until then it shows what's bought and what's on
  Groceries: "Bought 1 of 3 bags · On Groceries".
- **On Groceries**, checking off a line or Mark all received buys the party parts of it. Got fewer
  (6.2) gives what arrived to the line's party parts first, in the order they were added to
  Groceries, then to the household's own, and splits a part only partly covered. So when 4 bags
  arrive of a line's 6 (1 of the household's own, 2 added for a picnic, then 3 for a birthday),
  the picnic gets its 2 and the birthday 2 of its 3. Undoing a received line (2.2.3) puts back the
  party parts it received and nothing else, on the line it goes back into when it joins another
  (6.2, MEA-225). Only the household's own part is added to what's on hand (6.20).
- **On its list**, a thing's circle checks it off. What's on Groceries for it is received there,
  and only that: its line turns Received when it's all the thing's, and otherwise a Received line
  is split off for its part, leaving the rest of the line as it was, status and store included. A
  line without a store asks "Where did you get it?" first, as the grocery list does, and that
  store becomes the item's usual store when the line was To Order (6.3). Whatever else it needs
  counts as bought on the list alone.
- Tapping a bought thing's circle unchecks it. What Groceries received for it goes back as it was,
  Ordered if it had been ordered and otherwise To Order, with the store its line had, so a store
  picked under "Where did you get it?" comes off again (MEA-275): its line when the line was all
  the thing's, putting back the item's usual store too, as undoing it on Groceries does (6.2, 6.3),
  and otherwise a line split off for its part, leaving the rest of the line received and the usual
  store as it is, since the rest was still bought there. What was bought on the list alone no
  longer counts. A thing bought on an earlier day can be unchecked too, and Grocery History then
  shows its received line without the thing's part.
- Changing a thing's quantity changes what's on Groceries for it by as much, but never to more
  than it still needs. A rise goes on a To Order line as Add to Groceries does, and a fall takes
  the newest parts off first, deleting a line left with nothing. A thing with nothing on Groceries
  changes only on its list. What's bought stays bought, so a quantity below it makes the thing
  bought.
- Removing a thing, or deleting its list, takes what's on Groceries for it off its lines,
  deleting a line left with nothing, and leaves the rest of each line, other parties' parts and
  everything received, which stays in Grocery History. A received line undone after that comes back
  whole, as the household's own.
- On the grocery list, a line with party parts works like any other, and the parts keep within
  it. Making it smaller takes from the household's own part first, then from the newest party
  parts. A unit that a party part's unit doesn't convert to takes that part off the line, and
  deleting the line takes them all off. Their things then show what's no longer on Groceries, with
  Add to Groceries. Update on the warning about an item already on the list (6.4) moves the party
  parts of the lines it deletes to the line it keeps, where they keep within it the same way
  (MEA-225).

### 6.16 Grocery list email

Meals can put a household's grocery list in an email (MEA-48). Nothing sends it yet: a later change
decides who gets it and when, and sends it through Resend like every other email (4.3).

- The subject is "Meals Grocery List: " and the household's name, such as "Meals Grocery List: The
  Smiths".
- It lists the household's To Order lines and nothing else: no Ordered or Received lines, and never
  another household's.
- The lines are grouped as on the grocery list (section 7): "No store" first, then each store by
  name, each with its lines by item name.
- Each line shows the item's name with the quantity and unit as the list shows them (6.5), such as
  "Milk: 2 gal", then the line's note when it has one, such as "Note: Get the big one". The item's
  own notes (brand, size) aren't included.
- With nothing To Order, it says "There are no items to order."
- It has an HTML version and a plain-text version with the same text (4.3). The HTML escapes names,
  units and notes, so they show as typed and can't change the email.

`groceryListEmail` in `src/lib/server/grocery-email.ts` returns a household's subject, HTML and
text. Whatever sends it adds the recipient: `sendEmail({ to, ...groceryListEmail(householdId) })`.
It only reads the list, and sends nothing itself.

### 6.17 AI assistants

The admin can connect ChatGPT and Claude to Meals, so they can read any household's information
and propose changes, which happen only when the admin approves them in Meals (MEA-266). No other
assistant can connect, and nobody but the admin can connect one.

- **Connecting.** In ChatGPT or Claude, the admin adds a connector with the address of Meals's MCP
  server, `https://meals.dev.boyersoftware.com/mcp`, which Admin shows. The assistant finds how to
  sign in from Meals's OAuth metadata (RFC 9728, RFC 8414), registers itself (RFC 7591) and sends
  the admin to Meals's connection page, "Connect Claude to Meals?", which says what it will be able
  to do. Only the admin, signed in with Google, can answer it; anyone else gets Not found, and
  someone signed out signs in first and comes back to it (6.1). Allow sends them back to the
  assistant with a code, which it exchanges, with its PKCE verifier (S256), for an access token
  that lasts an hour and a refresh token that lasts 30 days from its last use. Each code and
  refresh token works once. Deny sends them back with nothing.
- **Only ChatGPT and Claude.** An assistant must register with ChatGPT's or Claude's own redirect
  addresses: `https://chatgpt.com/connector_platform_oauth_redirect`,
  `https://chatgpt.com/connector/oauth/<id>`, or OpenAI's
  `https://platform.openai.com/apps-manage/oauth` for apps it reviews; and
  `https://claude.ai/api/mcp/auth_callback` or `https://claude.com/api/mcp/auth_callback`. So a
  code only ever goes to them, and the connection page names the assistant by those addresses,
  never by the name it registers with. Meals sends `iss` back with the code (RFC 9207), as ChatGPT
  needs to use its fixed address. A registration the admin doesn't allow within a day is deleted.
- **Who it works for.** A connection works as the admin who allowed it, and stops working when that
  account is no longer the `ADMIN_EMAIL` account, or is removed. The MCP endpoint answers only a
  connection's access token, and points anything else at how to connect (401 with
  `resource_metadata`). Codes, tokens and client secrets are kept only as SHA-256 hashes (4.5).
- **Revoking.** Admin lists the connections, with when each was connected and last used. Revoke,
  after asking, deletes a connection with its tokens and its proposals, so the assistant can't read
  or propose anything, and none of its proposals can be approved. To connect it again, the admin
  removes the connector in the assistant and adds it again.
- **Reading.** The assistant's tools read every household: settings, members (name and email),
  invites, stores, items with where they're kept (6.21), what's on hand, their minimums and
  conversions and what Items asks about them (6.20), the grocery list and its history, recipes with
  their ingredients and ratings, the menu, requests and party lists, each by the household's id, and
  the invites to start new households. They read through the data layer, as the pages do, so they
  never give sign-in details: no sessions, Google account IDs, tokens or secrets. Times are given in
  ISO 8601.
- **Proposing.** `propose_changes` takes a summary and up to 50 changes, each to one household, of
  these kinds and no others: changing the household's settings; adding, renaming, archiving or
  restoring a store; adding an item to the catalog (New items, below), renaming an item or
  changing its notes or where it's kept (Places, below), archiving or restoring it; taking some of an
  item off what's on hand, or setting that to 0 (What's on hand, below); adding a grocery line,
  changing one (amount, store and note) or deleting one; adding a recipe, changing one
  (every field but the photo, which stays) or archiving or restoring one; giving a recipe or an
  item an image (Images, below); planning a date or changing a dinner (type, label, restaurant,
  servings, note and exactly the dishes listed, by recipe name, where a new name adds a recipe with
  no details, as on the menu) or clearing one; and completing or removing a request. Each is
  checked with the rules of the form that makes it in
  Meals and made through the same data-layer function, so it keeps every rule those keep (6.2 to
  6.12). A change to a record takes all its fields, so leaving one out never empties it. Nothing
  else can change: there's no SQL, no change to the database's tables, and nothing about sign-in,
  sessions, members or invites. Proposing makes the changes and undoes them, so a change that
  can't be made is refused right away, saying which change and why, and nothing is saved.
- **Images** (MEA-276). `set_recipe_image` and `set_item_image` give an existing recipe or item the
  image at a link: the image's own link, as Items takes one (7, Item images), but starting with
  https://, and never the page it's on. A proposal has up to 10 images, new items' included (New
  items, below). Proposing fetches each, one at a time, as Items' Image link does (4.5): a JPEG,
  PNG, GIF or WebP of up to 5 MB and 25 megapixels. The server resizes it as the phone resizes a
  photo (2.3): upright, with transparent parts on white, at most 1600 px on its longest side with
  a 400 px thumbnail, both JPEGs. It's
  stored as any photo is (4.4) before the proposal is saved, so the page shows the image that
  approving gives the record, and the link is never fetched again, even if it later leads to
  another image. A link that leads to no such image refuses the change as Items does: "Couldn't
  get an image from that link. Use the image's own link, not the page it's on." So does an image
  that can't be read ("That image couldn't be read. Try another one."), or one of more than 25
  megapixels ("That image is over 25 megapixels. Try a smaller one."). A record with an image keeps
  it unless the change says `replace`, and is otherwise refused ("Item 12 already has an image.
  Send replace: true to replace it."), including an image an earlier change of the same proposal
  gives it.
  Approving changes the record's image and nothing else: its name, recipe, notes and the rest stay,
  and so does every other record. The assistant finds the recipes and items without an image by
  their empty `photoKey`. No change only removes an image, and nothing searches for, makes or
  uploads one: the assistant gives the link.
- **New items** (MEA-279). `create_item` adds an item to a household's catalog with a name, notes
  or none, a place or none (Places, below), and an image or none, so an assistant can fill in the
  catalog without putting anything on the grocery list. The name and notes are checked as Items
  checks them (7), and the image's link as Images, above, says: the image is fetched, resized and
  stored when it's proposed, and counts toward the proposal's 10. The name can't be one an item in
  the household has, matched ignoring case as item names are (2.3), archived ones included, or one an
  earlier change of the same proposal gives an item, as when it adds the same name twice. The change
  is then refused ("An
  item is already called Kiwis." or "An archived item is already called Kiwis. Restore it
  instead."), and approving fails if an item got the name after it was proposed. Approving adds the
  item with that image and nothing else: no grocery line, recipe or grocery history. From then on
  it's an ordinary item, on Items and in the add bar's suggestions, and `list_items` lists it with
  its image's `photoKey`. `create_item` never changes, replaces or restores an item that's there.
- **Places** (MEA-341). `create_item` and `update_item` say where the item is kept (6.21), and the
  proposal shows it as Kept in, as the item's sheet does (7). A new item without a place gets the one
  for its name, if there is one, and the proposal shows that one. A change to an item without a place
  can leave it that way, but one that would take an item's place away is refused ("Tahini has a place,
  which can change but not be taken away. Send cupboard to keep it.").
- **What's on hand** (MEA-335). Dinners come off what's on hand by themselves (6.20). For what else
  was used, such as by a snack, a lunch or a spill, the admin tells the assistant, as in "we
  finished the milk", and approves what it proposes. `take_off_stock` takes an amount off, checked
  as a grocery line's is, with its unit or none for a count. More than there is leaves none, and an
  amount in a unit that doesn't convert waits until someone says on Items how it does, as a
  dinner's would, which the proposal says. It's refused for an item with nothing to take it off: one
  that's Not counted ("Coffee isn't counted, so there's nothing to take off. If it's all gone, send
  set_stock_to_zero.") or has none left ("Coffee has none left, so there's nothing to take off.").
  `set_stock_to_zero` is for an item that's all gone, also one that's Not counted. It's a count, as
  one on the item's sheet is, so what was waiting goes and past dinners are settled. Both are
  refused for an item the household always has ("Salt is marked Always have, so what's on hand isn't
  counted."). The proposal shows how much is on hand, with what waits for a conversion. The
  household's past dinners come off first, both when it's proposed and when it's approved, even if
  nobody there has opened Meals since. Approving fails when what's on hand has changed since it was
  proposed, such as by groceries received, in any unit, or a dinner whose date passed, so it only
  ever comes off the amount the admin saw.
- **Images that aren't used** are deleted, so a proposal never leaves its images behind. An image
  stored for a proposal goes once nothing can give it to a record: when proposing is refused, when
  the proposal is rejected or fails, a minute after it expires (when the app next starts, or the
  next proposal is made), and when its connection is revoked. Approving deletes the image each
  approved one replaced, once the transaction has committed. An image a recipe or an item has is
  never deleted this way.
- **Approving.** A proposal is saved whole and never changed, and the assistant gets a link to it,
  `/ai/proposals/<id>`, to give the admin. Its page, open only to the admin as the connection page
  is, lists every change with its household, the record it changes as it was when proposed (Now) and
  what it saves (Proposed), or the new record (New). While it waits, an image change shows the
  record's image now, if it has one, and the proposed image above its link, and a new item shows its
  image above its link, each whole, as the record would get it; only the admin can open them, and
  only from that proposal. Once it's decided, the page lists the changes without their images.
  Approve makes all the changes in one transaction with recording the approval, so they all happen,
  once, or none does. Reject changes nothing but the proposal. Both send back the SHA-256 of the
  proposal the page showed, which must match. A proposal can't be approved once it's approved,
  rejected or failed, or 24 hours after it was proposed (expired). Approving fails, changing
  nothing, when a record a change names isn't as the page showed it anymore, its image included, or
  the data layer refuses a change; the proposal then fails for good, with why, and the assistant can
  propose again. New items get their standard images afterward, as after any save (6.14).
  `get_proposal` tells the assistant what happened to its own proposals.
- **Errors.** A tool that can't do what was asked says why: the field, the change and the reason.
  An unexpected failure is logged, and the assistant is told only that something went wrong, so no
  query, stack or secret leaves the server.

### 6.18 Default dishes

Every household's Recipes starts with 80 common, everyday dishes, from Hamburgers to Hash Browns,
by name only, so people can plan dinners before writing any recipe (MEA-258). They're listed in
`src/lib/default-dishes.ts`, grouped as main dishes, sides, desserts and breakfast only so the list
is easy to review; dishes have no categories, and a dish's role is set per dinner (Q29).

- Each is added as a dish made by name from the Menu or a request is (2.3, 6.12): a name and the
  household's usual servings, with no ingredients, steps or anything else, so Recipes doesn't
  label it "Recipe" (2.1.1). The original 80 but Sloppy Joes then get a photo (6.19). They're
  ordinary dishes: suggested for dinners and requests, given a recipe, renamed, archived and
  restored like any other.
- A new household gets them as it's set up (6.1), with its standard items (6.13): it's set up with
  all of them or not at all. A household set up before them gets them when the app starts, and so
  does one set up on the old version during a deploy (4.4), at the next start.
- A name the household already has, matched ignoring case as dish names are (2.3), keeps its dish
  as it is, with its recipe, photo, ratings and dinners. An archived dish counts, and stays archived
  (6.10). Every other name is added as an active dish. None goes on the Menu.
- The list grows in revisions. Each revision lists the dishes it added and never changes once
  released, so new dishes go in a new revision at the end. `default_dishes_revision` records the
  last revision a household got. When the app starts, each household gets the dishes of every
  revision it hasn't had, in one transaction, so a new revision reaches every household. Nothing
  adds a revision's dishes again: a default dish renamed or archived since stays that way, and
  starting again adds nothing. If adding them fails when the app starts, that household's Recipes
  stay as they were and the app doesn't start, as with the standard items (6.13); the next start
  tries again.

### 6.19 Default dish photos

Each of the original 80 default dishes (6.18) but Sloppy Joes has a photo, so people can tell them
apart at a glance when browsing Recipes and planning dinners (MEA-259).

- The photos are in `default-dish-photos/`, packaged with the app, so nothing is searched for or
  downloaded while it runs. They're sourced as the standard images are (6.14): CC0 or public
  domain photos from Wikimedia Commons and Openverse, or Pixabay photos under the Pixabay Content
  License, never AI-generated. None of those had a photo of Sloppy Joes, so it has none. Each was
  chosen to show the dish plainly and without a brand, then cropped to 4:3, and stored as the
  recipe editor stores one (2.3): a JPEG of up to 1200 x 900 px and a 400 x 300 px
  thumbnail. They're named after the dish as standard images are:
  `bbq-pulled-pork.jpg` and `bbq-pulled-pork-thumb.jpg` for BBQ Pulled Pork.
  `default-dish-photos/credits.csv` records each one's source, author and license. Dishes a later
  revision adds (6.18) may have no photo.
- A household's dishes get them once, and `default_dish_photos_added_at` records when. Each dish
  named as one of the 79, matched ignoring case as dish names are (2.3), with no photo gets a copy
  of that photo of its own, stored as a photo saved in the recipe editor is: shown only to its
  household, backed up, and replaced or removed in the recipe editor like any other (4.4, 4.5). That
  includes a dish the household had before the default dishes came, and an archived dish, which
  stays archived (6.10). A dish with a photo keeps it, and other dishes are left as they are.
- A new household gets them right after it's set up (6.1), once its default dishes are added. When
  the app starts, after the default dishes are added, every household that hasn't had them gets
  them: every household when the photos came, and one set up by the old version during a deploy
  (4.2).
- The copies are all stored before any dish gets one, and the dishes get theirs, and the household
  its date, in one transaction. A failure, such as a full disk, gives none: the copies stored are
  deleted, and the household gets them at the next start. After setting up a household, the
  failure shows as an error, although the household is set up. A failure when the app starts
  stops it from starting, as with the standard images (6.14). The app also doesn't start if one of
  the photos is missing from `default-dish-photos/`, as when it wasn't packaged with the app.
- Since a household gets them once, nothing gives them again: a photo removed stays removed, a
  replaced one stays, a dish renamed or added afterward with one of the names gets none, and a
  change to the photos reaches only households that haven't had them.

### 6.20 What's on hand

Items shows how much of each of the household's own items is on hand (MEA-329). It grows as the
household shops (MEA-330), whatever units it shops in (MEA-331), and shrinks as it cooks (MEA-332)
and as the admin tells an assistant what else was used (MEA-335, 6.17). There's no counting day: an
item isn't counted until someone says how much of it there is, as when Groceries asks because a
planned dinner uses it or it has a minimum (6.8), or it's received.

- Each of the household's own items has an amount on hand, is Not counted, as every item starts, or
  is one the household always has (2.2.1). An amount is 0 or more, with an optional unit of up to
  20 characters, as typed, like a grocery line's (Q16). 0 means there's none left, which isn't the
  same as Not counted.
- An item can have a minimum, the least to keep on hand, such as 1 gal of milk, whether or not it's
  counted (MEA-334). Groceries adds it to what planned dinners use, and shows what to buy to keep it
  (6.8). It's an amount above 0 with an optional unit, like what's on hand, but the unit is its own:
  an item that's Not counted has none, and one at 0 takes the unit of what's received next.
- An Always have item, such as water or salt, has no amount or minimum and is never asked about.
  Marking an item Always have clears its amount, which nobody would keep up to date from then on,
  and its minimum, so an item unmarked later is Not counted and has no minimum.
- People set all of this on the item's sheet on Items (7). They can also answer Groceries when it
  asks how much is on hand (6.8). An amount or a minimum can be at most 10,000.
  Clearing the amount makes the item Not counted, clearing the minimum leaves it without one, and
  the unit goes with it. It all stays when the item is renamed, archived or restored.
- An amount shows with its unit to match (MEA-331). A common word unit takes the singular for 1 or
  less and the plural above 1, as in a recipe (6.6), and the plural for none: 2 cans, 1 can, 0 cans.
  So do two kinds of unit a recipe doesn't change: a known unit typed as a word, such as cup, and
  what groceries come in, such as bag, box or jug (`src/lib/scaling.ts`). The ending a plural adds
  to one typed in all capitals is in capitals too, as in a recipe: 2 CANS (MEA-328). An s typed on
  an abbreviation goes where a word would be singular, so 1 lbs shows as 1 lb. Any other unit shows
  as typed.
- Receiving a grocery line, by itself, with Mark all or as Got fewer (6.2), adds its quantity to the
  amount, which keeps its unit, also when that takes it past 10,000 (MEA-330). The line's unit is
  the amount's, or converts to it within volume or within weight (6.5), so 1 quart on 1 gal makes
  1.25 gal, or through the item's conversions (below). A unit and its plural with s or es are one
  unit here, though the lists keep them apart (6.15): 2 bags on 1 bag makes 3. In any other unit,
  such as lb on cups, the line's quantity waits (below). An item that's Not counted starts
  with the line's quantity and unit, and so does one at 0, since none left is the same in any unit
  (MEA-331). One the household always has stays that way.
- An item can have conversions between its units, such as 1 cup = 4.25 oz for flour, or without a
  unit, which counts the item, 1 onion = 1 cup (MEA-331). They're only for what's on hand of that
  item and what planned dinners and its minimum need of it (6.8): recipes and the lists never use
  them. An amount goes through as many of them as it takes, either way, together with what converts
  for every item (6.5), so with that one, 5 lb of flour is 18.82 cups. One between units that
  convert already is refused ("Meals already converts between those units"), so no amount converts
  two ways. To change one, someone removes it and adds it again. Removing one leaves what's on hand
  as it is. They stay when the item is renamed, archived, restored, counted again or marked Always
  have.
- An amount to add or take off waits while its unit doesn't convert to the one on hand (MEA-331),
  and what's on hand doesn't change. Nobody needs to be there when it comes: Items asks how the unit
  converts (7) for as long as it takes, about one unit of an item at a time, the one that has waited
  longest first. The answer is kept as one of the item's conversions, so Meals asks once, and it
  makes every change that was waiting and now converts, in the order they came. An answer that still
  leaves the amount without a way to convert is refused, such as one from cups to grams about lb
  ("That doesn't say how to convert lb to cups"). Adding the conversion on the item's sheet, or on
  Groceries when it asks under What you'll need (6.8), answers it too. An amount that does convert
  doesn't wait behind one that doesn't.
- An amount also stops waiting once none of the item is left, when one to add brings its own unit
  and there's nothing to take one off; when its line is undone; when its dinner is cleared, or
  changed to use less (MEA-332); and when someone changes the amount on hand, clears it or marks the
  item Always have, since they've gone by what's really there.
- The part of a line that's for party lists (6.15) isn't added, since the party uses it. Checking a
  thing off on its party list adds nothing either, and removing it once it's received, or deleting
  the list, leaves the amount as it is.
- Undoing a received line takes off what it added, which is kept with the line (section 5), even if
  a party part of it has changed since. It comes off the amount as it is by then, which never goes
  below 0. When nothing's left of an item that was Not counted before the line was received, it's
  Not counted again. An item that's Not counted or Always have by then stays as it is. One on hand
  in a unit the line's doesn't convert to by then, as when someone counted it in another, waits to
  have it taken off, as above. A line that added nothing takes nothing off, such as one whose amount
  was still waiting, one received before MEA-330, or one received before MEA-331 in a unit that
  didn't convert.
- A dinner's ingredients come off once its date passes (MEA-332), when the next day starts in the
  household's time zone (2.3), at the dinner's servings (6.6). Nobody has to do anything: every page
  and save in the household first takes off what's due. So does an assistant reading its items, and
  a change to what's on hand that one proposes, both then and when it's approved (6.17). So nobody
  sees or changes an amount that a past dinner has yet to come off. That's done for the one
  household, so a failure in it never affects another. Only Cooking at home and Bringing a dish
  dinners have dishes (6.9), so Eating out and Leftovers take nothing off. Neither does an
  ingredient without an amount, an item that's Not counted or Always have, or one on a party list
  made from the dinner, as what's bought for that is never added (6.15, MEA-333). The amount never
  goes below 0, and one in a unit that doesn't convert waits, as above.
- Changing a dinner whose date has passed changes what's on hand to match: its dishes, its servings
  or its type, copying another onto it, clearing it or moving it. What it uses more of comes off,
  and what it uses less of goes back. The dinner keeps what it took, so no more goes back than came
  off: when it used 6 cups and there were 3, clearing it puts back 3. A dinner planned on a date
  that has passed, or moved there, takes its ingredients off at once. One moved to a date still to
  come puts back what it took until that date passes. Changing a recipe changes nothing on hand by
  itself, and neither does putting a past dinner on a party list, or changing or deleting its list
  (MEA-333). A later change to a past dinner goes by the recipe and the list as they are then.
- Counting an item settles it (MEA-332): the count already reflects what the dinners before it used,
  so changing one of those doesn't change that item. They're the dinners whose dates had passed when
  it was counted, so that day's own still comes off the day after. Groceries that start the count of
  an item that's Not counted settle it too, since the dinners before them didn't use them.
- Dinners dated before the day MEA-332 went live take nothing off, and changing them changes nothing
  on hand. The app sets that day for every household when it starts, so it doesn't depend on when
  someone in it next opens Meals. For a household made since, it's the day it was made.
- An item's sheet can be open since before its groceries were received, or a dinner came off, as the
  page doesn't update while it's open (6.11). So the sheet also sends what was on hand as it opened,
  and Save changes the amount only when the amount or its unit was changed in the sheet, and Always
  have only when that was (MEA-330). The minimum goes the same way (MEA-334). An amount past 10,000
  can be left as it is.
- A standard item the household hasn't used or changed (6.13) shows none of this, wherever it's
  listed. Giving it an amount, a minimum, a conversion or Always have makes it one of the
  household's own.

### 6.21 Where items are kept

Each item is kept in one place: Fridge, Freezer, Cupboard, Spices or Household supplies (MEA-341).
Until it has one, it says No place yet.

- Each standard item (6.13) has a place, in `src/lib/server/standard-items.ts`: 82 are in Fridge, 32
  in Freezer, 109 in Cupboard, 10 in Spices and 55 in Household supplies.
- A new item starts in the place of the standard item with its name, matched ignoring case as item
  names are (2.3), and one with any other name has no place yet. That's so however it's added: with
  the standard items, from Groceries (6.4), by saving or importing a recipe (7), on a party list
  (6.15) or by an AI assistant, which can also say another place (6.17).
- When the app starts, every item without a place gets one the same way, archived ones included: all
  of them when places came, and any the version a deploy replaces added (4.4). One renamed to a
  standard item's name while it had no place gets its place then too.
- People pick an item's place on its sheet (7), and an assistant can propose one (6.17). Nothing else
  moves an item that has a place, not even the app starting again. Renaming, archiving and restoring
  it keep its place, even when the new name is a standard item's that's kept somewhere else.
- A place can change to another, but an item that has one never goes back to No place yet.
- The sheet also sends the place the item had as it opened, so Save moves the item only when its place
  was changed in the sheet, as with what's on hand (6.20). A place someone else saved meanwhile stays.

## 7. Screens

On a phone, tabs at the bottom switch between **Groceries**, **Menu** and **Recipes**. The tabs
come last in the page, after the screen, so on every screen with them a keyboard's first Tab
reaches Skip to tabs. It shows only while it has focus, Enter on it goes to Groceries, the first
tab, and printing leaves it out (MEA-219). The header has Meals, which opens Groceries, on the
left, and Help and More together on the right, in that order. It leaves out the household's name,
which Household shows, so the name isn't repeated on every screen or cut off on a narrow phone
(MEA-306). More opens a menu of Items, Grocery History, Reports, Household, What's new, Admin
(admin only) and Sign out. It closes when one of its links is followed, with Escape or with a tap
outside it, and that tap still goes to the page. Every screen can be
left with the app's own links and buttons, such as the tab bar, a ‹ link back, or Back to Meals on
Privacy and the plain error page (Error pages, below), since Meals opened from a phone's home
screen has no browser Back button (8, MEA-223).

The header stays at the top of the screen as the page scrolls, and the tab bar at the bottom. On a
short screen, at most 30rem tall (480 px at the browser's usual text size), such as a phone held
sideways or a computer zoomed to 400%, the header scrolls away with the page instead, so the page
gets most of the screen; the tab bar and the feedback button above it stay, and More still opens
over the page (MEA-220). Once the header has scrolled away, dragging a line on the Grocery list or a
day on the Menu within 48 px of the top of the screen scrolls the page up, as dragging near the
header does.

| Screen           | Path                                 | What it does                                                                                                                         |
| ---------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Sign in          | `/login`                             | "Sign in with Google", and above it, after a sign-in that didn't finish, why (6.1).                                                  |
| Invite-only      | `/not-invited`                       | Shown to an account without an invite, with the email it used.                                                                      |
| Household setup  | `/setup`                             | After signing in without a household: the households that invited them, each with Join, and for a new household, name, usual servings, starting at 4, and time zone, starting at the browser's and listed by city and zone name, such as "New York (Eastern Time)" (6.1, MEA-308). |
| Grocery list     | `/groceries`                         | See below.                                                                                                                           |
| Grocery History  | `/groceries/history`                 | "‹ Groceries", then received lines by date, newest first, with each line’s store and note, and Add again (see below), searchable by item. Show older, under the newest 100, adds the next 100 below them, keeping the reader's place and the search, and adds no Back step (MEA-137). |
| Items            | `/groceries/items`                   | "‹ Groceries", then how units convert where Meals needs to know, and the catalog: rename, notes, where it's kept, what's on hand, a minimum to keep, conversions, image, archive and restore. Shows each item's image, what's on hand, default store and when and where it was last bought, the household's own items first and the standard items it hasn't used under More items (see below). Saving, archiving or restoring an item keeps the page's address, and with it the list's search and whether it shows archived items (MEA-131). A link to one item, such as from Reports, opens its sheet (see Reports below), under More items too. |
| Party lists      | `/groceries/parties`                 | "‹ Groceries", then New list and the household's party lists, each with how many of its things are bought (6.15). |
| Party list       | `/groceries/parties/[id]`            | "‹ Party lists", the name with Edit, an add form, Add all to Groceries, and the things with their circles, amounts, and what's bought and on Groceries (6.15). A thing with more to put on Groceries has Add to Groceries at the end of its row, beside its name and amount rather than on a line of its own. It shows as "Add", and screen readers hear it as "Add to Groceries: Napkins". A long name or amount wraps beside it, also on a 320 px phone (MEA-296). Tapping a thing opens a sheet with its quantity, Save and Remove. When a thing's circle or Add to Groceries finds that someone else removed it, the list doesn't reload, so the row stays where it was, with its buttons dimmed, and says "This item has been removed by a user" until the list next reloads, as the Grocery list does (MEA-136, MEA-280). Its sheets say the same, and the list reloads behind them. |
| Recipes          | `/recipes`                           | Search by name, filter by tags, sort by name or rating, or group by when each was last on the Menu (see below), photo thumbnails, total time, a "Recipe" badge under the name and details of recipes with ingredients or steps (2.1.1; MEA-298), the household's rating ("★ 4.5 (2)", which screen readers hear as "Rated 4.5 by 2 people", MEA-175) in the upper right of rated recipes, a "Tried" badge in the bottom right of tried recipes, Import and New recipe. |
| Import recipes   | `/recipes/import`                    | See below.                                                                                                                           |
| Recipe           | `/recipes/[id]`                      | See below.                                                                                                                           |
| Edit recipe      | `/recipes/new`, `/recipes/[id]/edit` | See below.                                                                                                                           |
| Cooking view     | `/recipes/[id]/cook`                 | Large text, the screen stays on, and you tap ingredients and steps to check them off (Q36). Back to recipe returns to the recipe at the servings shown without adding a Back step, as the editor's Cancel does (MEA-156). |
| Menu             | `/menu`                              | See below.                                                                                                                           |
| Dinner           | `/menu/[date]`                       | See below.                                                                                                                           |
| Completed requests | `/menu/completed`                  | "‹ Menu", which goes to this week, then the completed requests newest first (6.12), or "No completed requests yet.", each with its dish, linked to its recipe, or "Eating out" and the restaurant's name, then its note and "Asked by", each on a line of its own, then "Completed" and the date, such as "Completed Sat, Nov 7" (with the year when it isn't this year), and no buttons. The link under the Menu's Requests opens it (MEA-316). |
| Reports          | `/reports`                           | See below.                                                                                                                           |
| Household        | `/household`                         | Name, usual servings and time zone, listed as on setup (6.1, MEA-308), where what's typed stays until Save, also when the page's data reloads (6.11, MEA-130), and each Save says "Saved.", which screen readers hear every time (MEA-172); members; invites; stores, where the store name or Add keeps focus once a store is added, for the next one (MEA-167). |
| What's new       | `/whats-new`                         | See below.                                                                                                                           |
| Admin            | `/admin`                             | Invite households, list households with their members and invites, last backup date, send a test email, AI assistants. See below.   |
| Connect an assistant | `/oauth/authorize`               | "Connect ChatGPT to Meals?" (or Claude): what it will be able to do, Allow and Deny. Admin only (6.17).                             |
| Proposed changes | `/ai/proposals/[id]`                 | An AI assistant's proposal: each change with its household, Now and Proposed, and Approve and Reject while it waits, with the images an image change would replace and give. Admin only (6.17). |

**Feedback.** Every screen after household setup, from Grocery list to Admin, has a round "Send
feedback" button with a speech-bubble icon at the bottom right, just above the tab bar, and on
New recipe and Edit recipe at the right end of the bar of Save and Cancel (MEA-299). Pages
leave room at the end so it never covers their last row, and printing hides it. It opens a "Send
feedback" sheet with a Feedback box of up to 2,000 characters, a count such as "120 / 2,000"
("You've reached the 2,000-character limit." at 2,000), an optional Screenshot, and Send. The
sheet opens with focus in the Feedback box rather than on ✕ (MEA-201). An empty box says "Enter
your feedback". Add screenshot opens the device's photo or file picker for
one PNG or JPEG of up to 3 MB (3,000,000 bytes), which then shows as a thumbnail with Replace
and Remove (MEA-44). A larger file says "That screenshot is over 3 MB. Choose a smaller one."
and any other file, whatever its name says, "The screenshot must be a PNG or JPEG."; the
screenshot already chosen stays. While sending, Send reads "Sending…" and can't be tapped again.
Sending creates a Task in the MEA backlog, labeled `user-feedback`, titled "Feedback: " and the
first 80 characters of the message's first line. Its description has the message, then a line
each for the sender's name and email, the household's name, the page's path and query, the
browser's user agent and the window size. The sender and household come from the session, ahead
of the lines the request sends. A page with whitespace or control characters, which a browser's
path and query never has, is refused, so a hand-crafted post can't add From or Household lines of
its own (MEA-224). The app's server creates it with Jira's API and the `JIRA_*` settings (4.3),
so the token never reaches the browser and the ticket's reporter is that token's account. The
server checks the screenshot the same way before it creates the ticket, then attaches it to the
ticket as `screenshot.png` or `screenshot.jpg`,
by the type its content shows. The ticket's title, labels and description are the same with or
without one. The sheet then says "Thanks, your feedback was sent." The page behind isn't
reloaded, so anything typed there and not saved stays. If Jira can't be reached, or refuses the
ticket or the screenshot, it says "Couldn't send your feedback. Try again." and keeps the
message and screenshot. When the ticket was created but its screenshot wasn't attached, the
server also answers with a retry token: the ticket's key, signed with the Jira API token for the
sender and the message, so it needs no storage. Sending the same message again sends the token,
and the server attaches the screenshot to that ticket instead of creating another, or finishes
without Jira if the screenshot was removed. A token that was changed or made for another person
or message is refused, and nothing is sent. A changed message is sent as new feedback. Feedback
and screenshots aren't stored in the app. The sheet sends its form to `/feedback`, which has no
page or help of its own, so opening that address goes to the Grocery list (MEA-161). Screen
readers announce the limit warning when it appears and the thanks when feedback is sent, since
each is in a status line that's always in the sheet: the thanks outside the form, which sending
takes away along with the focused Send button (MEA-169).

**Help.** Every screen after household setup, from Grocery list to Admin, has a Help button in
the header to the left of More, which printing hides with the rest of the header. It opens a
sheet titled "Help: " and the screen's name, such as "Help: Grocery list", that says what the
screen is for and how to do its main tasks, in plain words and no more than about 6 short points.
Recipe, Edit recipe and New recipe (which share the editor's points, each adding one about Import
from a link), Import recipes, Cooking view, Dinner, Completed requests, Grocery History, Items,
Party lists, Party list and Reports each have their own help. The sheet closes with ✕, Escape or a
tap on the backdrop.
Opening it changes nothing on the page behind, so anything typed there and not saved stays. The
help is fixed text in `src/lib/help.ts`, keyed by each screen's route, and the type check fails
if a screen has none. It opens only when asked: there's no Help page or link in More, and the
first-time tour (below) only points at it.

**Tour.** The first time each person opens the Grocery list, a short tour steps through the
controls they'll use most: Groceries, Menu, Recipes, More, Help and Send feedback, in that order.
That includes new people after their first sign-in, whether they set up a household or were
invited (6.1), and everyone already using Meals when the tour arrived, since their `tour_seen`
starts empty. It's per person, not per household, and the same for admins. Each step outlines
its control, dims the rest of the screen and shows a card with its place, such as "1 of 6", the
control's name, one line about it, Skip and Next; the last step has Done in place of Next. While
it shows, the page behind can't be tapped, and screen readers announce each step. Done, Skip or
Escape records `tour_seen`, so it never shows again on any device. Reloading or leaving the
Grocery list before then records nothing, and the tour starts again from the first step the
next time. So does Done, Skip or Escape that can't reach the server, though the tour still
closes and the page stays as it is (6.11). There's no way to replay it, and no other screen has
a tour.

**Error pages.** An error on a screen after household setup, such as a recipe that isn't there or
is another household's, a Dinner address with a bad date, or Admin opened by a member, keeps the
header and tab bar, which lead on from it (MEA-218). Its heading says what happened in plain
words: "That page isn't here." for a page that isn't found (404), and "Something went wrong. Please
try again." for any other error, as a form says (6.11). Below it, an error Meals expects other than a 404, such as a 400 or
403, shows the message Meals wrote for it, such as Connect an assistant's "This connection request
isn't valid. Start connecting again from ChatGPT or Claude.", and an unexpected error shows its
Error ID (4.5). Neither a 404 nor an unexpected error shows SvelteKit's own message, which would
repeat the heading ("Not found") or be technical ("Internal Error"). An address that matches no
page, such as `/nope`, a screen outside the app, such as Connect an assistant, and an error loading
the header itself get the same words on a plain page without the header and tabs, with Back to Meals
below them.

**Grocery list.** On a phone, its first screen holds the lines still to get and a quick way to add
one, and what's used now and then is smaller or further down (MEA-313): on a 412 × 915 screen, a
list with 3 lines without a store and a store with 5 to order and 2 ordered shows its first 7 lines
whole. On a computer, too, it's one column. Printing includes every store, even collapsed groups,
with boxes to tick, and leaves out the editing controls, ⋯, What you'll need and the links. The
store picker and line editor can create a store when saving the line. Items, Grocery History and
Party lists, which open those screens, follow the list: after the last group, or after "Nothing on
the list" when there's none. Items and Grocery History are in More too. Above them, while Items asks how units
convert (6.20), "Answer 2 questions about what's on hand" opens Items. It counts the active items
asked about. It's after the list too, since receiving a line can bring it, and the lines don't move
under the next tap (MEA-331). An add bar at the top: until something
is typed or picked, it's one row, the item field (with suggestions) with Add beside it. Once a name
is typed or picked, quantity, unit and store (filled from the default; tap to change) show under
them, and they go again after an Add or when the field is emptied (MEA-289). The store goes under
quantity and unit, across the add bar, on a screen too narrow for it to show its longest choice
whole beside them, such as a 320 px phone (MEA-138). Below the add bar, one group
per store plus "No store". Groups can be collapsed, and the device remembers which ones are (MEA-134): a cookie
keeps them, so the server sends them already closed, and the list doesn't move under someone
who has started scrolling when the page's script starts. The page sets the cookie again whenever
the list opens, since Safari keeps a cookie a page sets for at most 7 days. Each group
lists its To Order lines, then Ordered, then Received today, dimmed and struck through, with no
image, so each takes less room. A group's heading shows its store's name, then how many lines
are left to get, and for a store with lines to order or ordered, ⋯ at the end of the row; "No
store" has none. ⋯ sits beside the heading, not in it, so tapping it doesn't fold the group, and
it shows on a folded group too. Screen readers hear it as "Actions for Costco". On a 320 px phone,
the name, the count and ⋯ share the row, and a long name wraps. ⋯ opens a sheet titled with the
store's name, built like a request's actions on the Menu, with a button for each Mark all the
group has: "Mark 5 items ordered" and "Mark 2 ordered items received" ("item" for one). Tapping
one marks those lines with no further question, and the sheet closes (6.2, MEA-290). The group
then says how many lines it changed, under its heading, also while it's folded. Closing the sheet
gives focus back to ⋯, and so does a Mark all, or it goes to the group's heading when there's
nothing left to mark and ⋯ is gone (MEA-167). A row's circle checks it off as Received. It
fills as soon as it's tapped, and until the check-off is saved, or the row says why it wasn't, the
row's buttons are dimmed and can't be tapped. Undoing a received line empties its circle the same
way, and picking a store under "Where did you get it?" dims the stores until it's done (MEA-133).
When a tapped circle finds that someone else deleted its line, the list doesn't reload, so the row
stays where it was, with its buttons dimmed, and says "This line is no longer on the list." The
shopper sees why from where they tapped, however far down the list. The row goes when the list
next reloads, as after another change or on coming back to the page (6.11, MEA-136).
Add reads "Adding…" until the line is added or the add bar says why not. While any of the page's
forms is on its way, sending it again, as with a second tap on a slow connection, does nothing:
that goes for Add, the question about an item already on the list, Mark all and a line's sheet as
well as the circles, so nothing is added or changed twice. Once an Add is done, focus still in the
add bar goes to the item field for the next item, without scrolling the page, if the field shows on
screen. If the add bar was scrolled away, nothing takes focus, so a phone doesn't open its keyboard
over the list. Focus anywhere else stays where it is, and so does the page, so someone who
scrolled down to tap a line while the Add was on its way taps that line, not the add bar (MEA-135).
That holds as quantity, unit and store go from the add bar above: the list stays where it is on
the screen, also in Safari, which doesn't keep it there by itself (MEA-313).
Someone with a keyboard or a screen reader goes on from where they were after a change to a line,
not from the top of the page (MEA-167). After a circle with focus is pressed, once its line is
received or gone, focus goes on to the circle of the line after it, so a run of check-offs goes
down the list, or to the line's own circle when it was the last. The line after it is the next one
showing when the circle was pressed, in an open group, and can be one already received. Picking a
store under "Where did you get it?" goes on the same way. While the line is still to get, as when
Meals can't be reached, focus stays on its circle, and undoing a check-off leaves focus on the
line's circle, wherever the line now is, or on the circle of the line it went back into (6.2,
MEA-225).
Tapping a row opens an edit sheet: name, quantity, unit, store, note, Mark ordered, Didn't come, Got
fewer, and Delete. When a change closes the sheet and the row can still be tapped, focus goes back
to the row, also when the change moved it, as Mark ordered does (MEA-167). An item's notes (brand,
size) show under its name, and its image beside it, or an empty square for an item without one
(Item images, below).

The sheet's Name starts as the item's name, and a new one renames the item as Items does
(MEA-311): everywhere in the household, on the item's other lines and on Items, Grocery History,
recipes and party lists, which all point at the same item. The item keeps its notes, image and
usual store, and the line keeps its amount, store, status and note. Under the field, the sheet
says "A new name renames the item everywhere, in recipes and party lists too." Every item is the
household's own, the standard items included (6.13), so no other household sees the change. The
name is checked and stored as Items does it (4.5): up to 80 characters, and neither empty nor only
spaces ("Enter a name"). A name another item has, archived or not, ignoring case (2.3),
is refused with Items' words, "An item is already called Eggs." or "An archived item is already
called Eggs.", so the sheet never makes a second item of that name or switches the line to
another item. The same name leaves the item as it is, and a change of case renames it. Save and
the status buttons save the name with the line's other fields as one change: when any of it is
refused, nothing changes, and the sheet stays open with what was typed and says why at its top.
Closing the sheet changes nothing.

Dragging a line To Order or Ordered onto another store's group moves it there, without opening its
sheet (MEA-281). A mouse drags once it moves a few pixels, as a day does on the Menu, so a click
without that still opens the sheet. A finger holds the line still for half a second first, so a tap
still opens the sheet and a swipe still scrolls; holding it selects no text and opens no menu, and
while it drags, the page doesn't scroll under it. A line drags by what opens its sheet, never by
its circle, and a drag never checks a line off or opens its sheet. While a line is dragged it's
dimmed, the groups it can go to have a dashed outline, and the one under the pointer a solid one:
the other stores' groups, but not an archived store's, and "No store", where there is one, for a
line To Order only, since an ordered line needs a store (6.2). Over the header or the tab bar, or
within 48 px of them, the page scrolls, faster the nearer the pointer is, so a group off the screen
can be reached. Let go on one of those groups, the line goes there once its new store is saved, and
its buttons are dimmed until then. Only its store changes: its amount, note and status stay, and so
does the item's usual store (6.3, MEA-282). Let go anywhere else, such as on its own group, or a
touch the browser takes over, as for a pinch, and nothing changes. When the move can't be saved,
the line stays in its group and says why beside it, as its circle does: that Meals can't be
reached, that someone else archived the store, with the list then as it is now (6.11), or for a
line someone else deleted, "This line is no longer on the list." (MEA-136). Received lines don't
drag. With a keyboard or a screen reader, a line's sheet changes its store.

**What you'll need** is a group of its own after the last store's, with what the next 7 days'
dinners and items' minimums need beyond what's on hand and on the list (6.8, MEA-333). It was For
planned dinners until it covered minimums (MEA-334). It shows while they need something, and then to
say what was just added or set. It's after the list so that no line moves under a tap as it changes.
Its heading says how many items it has, it folds as a store's group does, and printing leaves it
out, since nothing in it is on the list yet.

- First come the items to buy, each with its image or an empty square, its name, how much to buy, and
  what that goes by: "Milk 1 gal", and under it "0.5 gal on hand, dinners use 0.87 gal". What's on
  the list and what waits for a conversion come between those two: "1 bag on hand, 1 bag on the list,
  dinners use 3 bags". An item's minimum comes last, and one that no dinner uses has only that:
  "0.5 gal on hand, minimum 1 gal". **Add all to the list**, under the items, asks first and then
  says how many it added ("Added 3 items to the list.").
- "How much is on hand?" lists the items that aren't counted, each with **None**, **Always have**,
  and an amount and unit with Save, which go under the two buttons where there's no room beside them,
  as on a phone.
- "How do these convert?" lists the items whose units need a conversion, each with the form that asks
  it on Items (below).

An answer shows right away. The item joins the ones to buy, or goes when there's enough of it, and
under the group's heading it says what was set, as Items does: "Eggs: 0 on hand." An answer that
isn't taken says why beside its item, and what was typed stays (6.11). Focus goes on to the next
question of the same kind (MEA-167): to its None after None or Always have, so a phone doesn't open
its keyboard, and to its amount after an amount is saved. After the last one, and after Add all, it
goes to the group's heading.

**Grocery History.** Each line shows its item's image, its name and amount, keeping the amount's
number and unit together, as "1 bunch", then its store under the name and its note under that, so
on a phone the name has the room beside Add again, at the end of the line (MEA-295). Add again,
which screen readers hear as "Add again: Tortillas", puts the line's item back on the list (6.4).
It's dimmed until that's done, and tapping it again meanwhile does nothing, so nothing is added
twice. Then "Added", in the bold green of the Menu's "Saved", takes the button's place and room,
so the line doesn't move, until the page next opens. A question it asks, about an archived item
or one already on the list, is the Grocery list's, in a sheet, and Cancel, ✕ or Escape closes it
and changes nothing. The page doesn't reload, since nothing on it changes, so the search, the
place in the list and the lines Show older added stay as they are. When Meals can't be reached or
something goes wrong, the line says so under it, or the sheet at its top (6.11), and Add again
can be tapped again. A line no longer received, as when its check-off was undone since, says
"This line is no longer in Grocery History." Focus lost as the button goes moves to Added, and
closing a question gives it back to the button, so someone with a keyboard or a screen reader goes
on from that line (MEA-167).

**Items.** Under the title, "Every item you can add, including common groceries. An item's store
is the one it was last ordered or bought from." The household's items come first, then More
items, a card with the standard items it hasn't used or changed (6.13), so the list starts with
what it buys rather than with all 288 of them (MEA-297). More items is folded whenever the page
opens. Its header, an arrow and the heading "More items" across the card, opens and closes it with
a tap, a click, Enter or Space, and screen readers hear whether it's open from it. Each list is in
order by name, and a list with no items doesn't show, so a new household's page shows only More
items. A search lists every item it finds together, with no More items, and so does Archived
items. Clearing the search brings back the household's items and More items, folded. A standard
item moves to the household's items once it's used or changed, and back under More items once
it's as the household got it again (6.13). Each item shows its image, its name, its notes, then
its store and when and where it was last bought ("Kroger · last bought Fri, Dec 4 at Kroger"), on
a line it leaves out when there's neither, or that starts "Last bought" when it has no store.
Beside its name, each of the household's own items, archived ones included, shows what's on hand
(6.20): an amount, such as "2 gal on hand" or "12 on hand", "Not counted" or "Always have".

While an amount of a listed item waits for a conversion (6.20, MEA-331), a card between the search
and the list asks "How do these convert?" It lists each item asked about with what's on hand and
what's waiting, as in "Flour 3 cups on hand, 5 lb to add", and a form to say how. It starts from the
unit the item was bought in, likely the bigger, as 1 lb = ? cups: what's waiting to be added, or for
an amount to take off, what's on hand. Any part of it can be changed, such as to 1 cup = 4.25 oz,
and the empty unit of a count shows the item's name. Once saved, the page says what's on hand
("Flour: 21.82 cups on hand."), and focus goes to the next question, or after the last to the item
in the list (MEA-167). When it can't be saved, the form keeps what was typed and says why under it
(6.11). A search asks only about the items it finds, and Archived items about archived ones.

An item's sheet has its image (Item images, below), Name, Notes, Kept in, Always have ("Never counted
or asked about, like water or salt."), then On hand and Unit, and Minimum with a Unit of its own ("The
least to keep on hand. When there's less, What you'll need on Groceries says how much to buy."). Kept
in lists the five places, and No place yet until the item has one (6.21, MEA-341). An
empty On hand reads "Not counted", and an empty Minimum "No minimum". Until an item has a minimum,
that Unit starts as On hand's and follows it as it's typed, so 1 for milk counted in gallons is 1
gallon, not a count of 1 (MEA-334). None of these show while Always have is checked, and unchecking
it before saving brings back what was typed in them. Save saves the whole sheet together, though
the place, what's on hand and the minimum only where they were changed there, so a place someone
saved (6.21) and groceries received (6.20, MEA-330) since the sheet opened stay.
An amount that waits for a conversion shows under On hand, with a reminder that changing what's on
hand drops it. Conversions, after Save and Archive, lists the item's conversions (6.20), each with
Remove, and has a form to add one. Each is added or removed right away, apart from Save. The sheet
stays open with what was typed, and On hand and Unit, unless they were changed, then show any change
that was waiting for it. Conversions doesn't show while Always have is checked either (MEA-331).

**Item images.** An item can have one image, so the household can tell items apart at a glance
(MEA-50). A standard item starts with a photo (6.14). An item's sheet on Items has Image above Name and Notes. Add image picks a photo or file
on the device. Image link, with Get image, has the server download the image a link points at
(4.5), such as one copied with a browser's Copy image address. Either way the phone resizes it as
it does a recipe's photo (2.3), to at most 1600 px with a 400 px thumbnail, and the sheet shows
it; the link field empties once its image shows. Change image picks another, Remove image clears
it, and Keep the old image takes back a removal. Nothing changes until Save, which saves the image
with the rest of the sheet, and closing the sheet drops an image picked or downloaded there. The
server keeps its own copy, so the image stays when the page it came from changes or goes, and it's
kept, backed up and shown only to the household like a recipe's photo (4.4, 4.5). A link must
start with http:// or https://, be up to 2,000 characters, and lead to a JPEG, PNG, GIF or WebP of
up to 5 MB. Any other link, such as one to the page an image is on, says "Couldn't get an image
from that link. Use the image's own link, not the page it's on." and changes nothing, as does an
image the phone can't read ("This image couldn't be read. Try a JPEG or PNG."). A save that fails,
such as for a name another item has, changes nothing, the image included, and keeps what was
picked and typed for another try. The image shows beside the item's name on Items (48 px), the
grocery list (40 px), the add bar's suggestions (32 px), Grocery History (40 px) and party lists
(40 px). An item without one shows an empty square there instead, the size its image would be,
with the image's 8 px corners and the color it shows while it loads, as Recipes shows for a recipe
without a photo, so the names line up (MEA-294). Screen readers skip it. A line received today on
the grocery list shows neither (Grocery list, above), and a dish without a photo on a dinner shows
nothing (Dinner, below). Renaming, archiving and restoring an item keep its image (6.10).

**Search.** Name searches and suggestions ignore accents. Recipes, Grocery History and Items search as people type (MEA-36): the list updates
300 ms after typing stops, and Enter, or a phone keyboard's search key, searches right away. There's
no Search button. The box keeps focus while the list updates, so a phone's keyboard stays open, and
what's typed meanwhile stays in the box, spaces included. So does what's typed while another page
of the list loads, such as a tag's list tapped just before: that page's search doesn't replace it,
and the search then runs with that page's tags (MEA-246). Clearing the box shows the list with no
search. Each list keeps its search in the address, so Back and shared links keep it, but typing
replaces the address instead of adding Back steps: Back from a searched list leaves the list, and
Back from a recipe opened from a search returns to that search. A search box only matches what
its list already matched; there are no suggestions under it. While the device says it's offline,
typing doesn't search, so the list and what's typed stay on screen; Enter still searches
(MEA-80). After each search, screen readers hear what it found, even when it's what the last one
found: how many the list shows, such as "12 recipes", "2 archived recipes", "3 items" or "3 items
received" ("More than 100 items received" when Show older has more), or the list's sentence for
none, such as "No recipes matching “pie”." They also hear other changes to how many it shows, such
as after tapping a tag (MEA-171).

**Recipes.** Import and New recipe sit beside the title, and go under it together on a screen too
narrow for both, such as a 320 px phone, so the title's words stay whole (MEA-159).
A **Sort** dropdown beside the search box offers **Name** (A to Z, the default) and
**Rating** (highest first). Choosing one reorders the list right away, and like the search adds no
Back step.
Rating uses the household's exact average, not the rounded one shown; unrated recipes go last,
and equal averages fall back to name.
Under the search box, **List** and **Grouped** switch the view (MEA-246). List, the default, shows
the recipes in the Sort's order. Grouped puts each active recipe the search and tags match in one
of three groups by the last date it was on the Menu: **Recently made** for 60 days before today or
later, newest first; **Haven't made in a long time** for earlier dates, oldest first; and **Never
made**, A to Z. Equal dates fall back to name, and a group with no recipes isn't shown. Only
dinners dated today or earlier count, in the household's time zone (2.3), since one planned for a
later date isn't made yet; Bringing a dish counts as well as Cooking at home. The groups come from
the Menu each time the page loads, so planning, moving or clearing a dinner, and each day that
passes, move recipes between them with nothing else to keep up to date. The 60 days are fixed. A
card in Grouped is the list's card with "Last made" and the date under its details, such as "Last
made Sat, Oct 3" (with the year when it isn't this year); Never made cards have no date. Grouped
has its own order, so it has no Sort. Each switch adds a Back step. Archived recipes are only
listed: their page has no switch, and Show archived from Grouped, then Show active, comes back to
List.
Next, the tags on active recipes are chips that filter the list (MEA-42), folded behind a
**Tags** button so a phone opens on the list rather than a wall of chips (MEA-209). The button
says how many tags are selected, such as "Tags (2)", or "Tags" when none are, and has an arrow
that points down while the chips show; screen readers hear whether they show. Tapping it shows or
hides the chips. With no tags on any active recipe and none selected, there's no Tags button.
Once shown, the chips stay shown while the list changes on the page, such as after tapping a
chip, searching, going Back or tapping "Show all recipes". Nothing keeps them shown: they're
folded whenever Recipes opens from another screen or is reloaded, such as from a recipe's tag, and
the button still says how many tags are selected. Tapping
a chip selects it and fills it in, and the list shows only recipes with every selected tag,
ignoring case. Tapping a selected chip removes just that tag, and removing the last one shows the
list without a tag filter. Each tap updates the list right away, with no Apply button, and adds a
Back step. A selected tag keeps its chip even when no active recipe has it, so it can be removed.
When nothing matches, the list says so, such as "No recipes tagged Dessert and Baking.", and the
chips stay. The address has one `tag` for each selected tag, so a link with one, such as a
recipe's tag, still works.
The sort, search, tags, view and archived switch are kept in the address, so Back and shared links
keep them, and changing any one keeps the others, but for the view, which archived recipes don't
have. Grouped keeps the sort for going back to List. "Show all recipes" clears the search and
tags. An unknown sort shows Name, and an unknown view shows List. Opening Recipes from the tab bar
or a recipe's "‹ Recipes" starts at List, by Name.

**Import recipes.** Households bringing recipes from elsewhere (MEA-37; Q37b assumed none) add
many at once from a CSV file saved from a spreadsheet. Import beside New recipe opens it, with
"‹ Recipes", Download template, a file field, Import and Cancel; its Help explains the layout.
"‹ Recipes" and Cancel return to Recipes without adding a Back step, as the editor's Cancel
does (MEA-156, MEA-241).
The template is the header row alone: Recipe, Servings, Prep (min), Cook (min), Tags,
Ingredients, Steps, Notes, Source, Calories, Protein (g), Carbs (g), Fat (g). It starts with a
UTF-8 byte order mark, so Excel opens it as CSV UTF-8 and saves it that way (MEA-71). Columns are
matched by name ignoring case, in any order; only Recipe is needed, and other columns are
ignored. Each row is one recipe, and blank rows are skipped. As in a spreadsheet, a quote opens a
quoted cell only at the start of a cell and is text anywhere else, so Use a 9" pan keeps its inch
mark (MEA-72). Ingredients and Steps hold several entries, each on its own line in the cell or
separated by `|` (MEA-73). Each ingredient entry is read as the recipe editor's Ingredients box
reads a line (`src/lib/ingredient-text.ts`; Edit recipe, MEA-300), so one starting with `#` is a
section heading. An ingredient is an amount, or a range whose first amount is the amount
and which goes in the prep note as "2 to 3"; then a known unit (6.5) or a common one, such as
clove, can, pinch, slice or stick, also when it's written onto the amount, as in 500g or 1/2cup,
while any other word starts the item; then the item up to the first comma, and the rest as the
prep note. Text in parentheses right after the amount or the unit, such as a size, goes in the
prep note too, and an "of" after the unit is left out (MEA-74). A unit in brackets right after
the amount is the unit, whatever it says and ahead of any unit the words after it would make, so
"2 [bags] spinach" is 2, bags and spinach (MEA-300); one with no amount before it is still the
unit, which then needs an amount. An item in quotes, followed by the end or a
comma, is the item as written, so it can hold a comma or start with a number or a unit:
'1 "Pound cake mix"' has no unit, and '"Cheese, shredded", divided' is Cheese, shredded with the
prep note divided. Two `]` in brackets, or two `"` in quotes, stand for one. A whole number and a
fraction joined by "and" or "&", as in 1 and 1/3 or 1 & 1/3, are
one amount, 1 1/3 (MEA-242). The fraction can also be a half, a third or a quarter in words, so
1 and a half is 1 1/2 (MEA-257). "1 1/2 cups flour, sifted" is 1 1/2, cup, flour and sifted;
"1 (14 oz) can of tomatoes" is 1, can, tomatoes and 14 oz; "Salt, to taste" has no amount. Fields
follow the editor's rules and limits, tags are separated by commas, and a blank Servings is the
household's usual servings. A file holds up to 1,000 recipes, not counting blank rows, since
the app serves no other household while it reads, checks and saves them (MEA-89). A cell holds
up to 10,000 characters, and the header and the cells in columns that aren't ignored up to
100,000 in all, not counting a row refused for a cell over 10,000 (4.5). If anything is wrong,
nothing is imported, and the page lists each problem with its row number (the header is row 1),
such as "Row 7: enter an amount like 1 1/2." Problems include a missing Recipe column, a repeated
column, listed once however many times it repeats ("Row 1: Steps is there more than once. Keep
one Steps column.", MEA-153), a cell
over 10,000 characters ("Row 3: keep each cell under 10000 characters."), cells passing 100,000
characters in all, on the row where they do, after which no row is read ("Row 57: the file is
too long to import at once. Split it into smaller files."), a 1,001st recipe, after which no
row is read either ("Row 1002: the file has more than 1000 recipes. Split it into smaller
files."), a row without a name, a name used twice in the file
("Row 5: Pound cake is also on row 2."), an ingredient the editor wouldn't take ("Row 7: '2 cups'
needs an item." or "Row 8: '2 [] spinach': put the unit between [ and ], like [bags].") and an
archived item ("Row 9: Saffron is archived. Restore it on Items first."),
since importing never restores items. A quote that starts a cell and is never closed would put
the rest of the file in that cell, so it's the only problem listed, on the row where the quote
opens ("Row 4: a cell starts with a quote that isn't closed.").
A file over 1 MB imports nothing and says "Choose a file under 1 MB."
The file must be UTF-8, as CSV UTF-8 saves it. One that isn't, such as one Excel saved as CSV
(Comma delimited), which is windows-1252, imports nothing and says "Save the file as CSV UTF-8,
then import it again." rather than garbling its é, ° and ½ (MEA-71). Another encoding isn't
guessed, since a wrong guess would garble them without a word.
After any of these problems, the page empties the file field and says "Nothing was imported. Fix
these problems, then choose the file again.", since Chromium won't send a file again once it has
changed, as when it was fixed and saved over, and other browsers may send it as it was (MEA-129).
An import that breaks on the server says "Something went wrong. Please try again." One that gets
no answer says "Couldn't reach Meals. Check your connection and try again." (6.11), unless the
file can't be read anymore: Chromium's request fails the same way when the file changed after it
was sent, so the page says "The file changed after you chose it. Choose it again." and empties
the field (MEA-129). Otherwise the file stays for another try.
A file with no problems whose recipe names are already in
Recipes (ignoring case, archived included) first lists those recipes, archived ones marked so,
each with Skip (selected to start), Replace and Rename. Above the list, Replace all and Skip all
set every recipe's choice at once, so a fixed file imported again doesn't take a tap for each
recipe; a choice can still be changed afterwards, Rename included, and nothing is imported until
Import (MEA-206). Skip leaves the file's recipe out.
Replace swaps the existing recipe's details for the file's, keeping its name, photo, Tried,
ratings, dinners and archived state, and whatever the file has no column for (MEA-204). So a
file of only Recipe and Ingredients changes the ingredients and keeps the servings, times, tags,
steps, notes, source and nutrition, and a file without Ingredients keeps the ingredients, which
can still use an archived item (6.10). A column the file has still clears a detail its cell
leaves blank, a blank Servings being the household's usual servings. A new or renamed recipe has
nothing to keep, so a missing column leaves its detail empty.
Rename imports the file's recipe under a name typed there, which no
recipe or other row may have; a name that breaks this is a problem, listed with "Fix these
problems, then import again." The chosen file stays in the form and is sent again with the
choices; nothing is kept between the two. The file is read first. Then, in one transaction, so
nothing changes in between, its names are checked against the household's recipes and items,
read once at the start, and its recipes are saved all at once (MEA-89). Recipes then says what
it did until the next navigation, such as "Imported 9
recipes, replaced 2 and skipped 3. Ignored columns: Step and Rating.", leaving out the parts that
are 0 or empty, as in "Replaced 3 recipes." for an import that only replaced (MEA-154). It names
at most three ignored columns and counts the rest, as in "Ignored columns: Step, Rating and 12
more." It shows a moment after the list, once the status it goes in is on the page, so screen
readers hear it (MEA-172). The import page hands this to Recipes as navigation state,
not in the address, so a link can't make Recipes say something else, a file with hundreds of
extra columns still gets there, and a reload or coming back with Back doesn't say it again
(MEA-81). New item names join the catalog, as from the editor.

**Recipe.** One column, so phones and wider screens get the same page, which reads top to bottom
in the order it's used: what the dish is, what to do with it, the recipe, details about it, what
the household thought of it, and managing it. Each function has one place, beside what it acts on,
and on a 448 × 843 phone the ingredients start on the first screen (MEA-285).
"‹ Recipes" goes to the Recipes list with no search or filters, sorted by name, even when the
recipe was opened from a dinner. Then the photo, full width and cropped to 16:9, and the name with
**Edit** at its right in the quiet style, as on a party list. A long name wraps, and Edit stays
beside it. It's the page's only Edit, even with no recipe yet, and opens the editor with the
servings shown when the page has a servings control (MEA-156), and without them otherwise. On an
archived recipe, the Archived badge and **Restore** sit under the name. Under them, a line has the
household's average, rounded to the nearest half star, with the number of ratings, such as
"★ 4.5 (2)", and a Tried badge once the household has tried it, as Recipes shows them; with
neither, there's no line. A removed member's ratings stay in the average. Screen readers hear it
in words instead, such as "Rated 4.5 by 2 people" or "Rated 4 by 1 person", here and on Recipes
(MEA-175). Then prep, cook and total time, and the tags, which open Recipes filtered by the tag.
**Cook** and **Request** share a row: Cook, the page's only primary button, fills it, and Request
keeps its own width. Cook shows for a recipe with ingredients or steps, and opens the cooking view
at the servings shown. Request asks for the dish on the Menu's Requests (6.12), on any recipe that
isn't archived, even with no recipe yet. It saves as soon as it's tapped, and the page stays at
the servings shown. A recipe with any active request says "Requested" in its place, and the row
stays as tall as Cook, so that doesn't move the page. When only one of them shows, it starts the
row.
Ingredients are grouped by section and scaled (section 6.6), in a card with the servings control
(plus and minus) at the right of its heading, or under it on a screen too narrow for both, such as
a 320 px phone. While the servings differ from the recipe's, "Scaled from 6 servings." goes under
the heading. A recipe with steps but no ingredients has the control in the Steps heading instead.
Then numbered steps with warnings when scaled (6.7). A recipe with no ingredients and no steps says
"No recipe yet." in their place, with no button of its own, since Edit is beside the name. Then
notes, and a **Details** card with the source and the nutrition per serving, each under a small
label; either is left out when empty, and the card when both are. A source that starts with a web
address, http:// or https://, links only the address, which ends at the first space, and shows
any words after it as text, such as "(we halve the sugar)" (MEA-158). Any other source, such as a
book, is text.
A **Ratings** card follows, on archived recipes too. First **Tried it**, which saves as soon as
it's tapped, with no Save button, and is shared by the household (6.11); Edit recipe leaves it as
it was. Then "Your rating" with five stars, your own and nobody else's, which go under it on a
screen too narrow for both: tapping a star saves it right away, and tapping your current star again
clears it. Each tap goes by the stars shown when it's made, so tapping a star twice before the page
shows the first tap, as with a double tap or on a slow connection, keeps that rating instead of
clearing it (MEA-86). Once saved, Tried it or the star tapped keeps focus, so someone with a
keyboard or a screen reader goes on from there, not from the top of the page (MEA-167). Rating
doesn't change Tried it. Then "Everyone" with the household's average, and each rating with the
name of the person who gave it (6.1) and their stars, such as "Sam ★★★★☆", yours included
(MEA-32): members by name ignoring case, then a removed member's ratings, each as "Former member"
with its stars and nothing that says who they were. Screen readers hear that list named "Who
rated", since the card's heading already says Ratings. Tapping a star updates it right away, and
while nobody has rated there's no Everyone. Showing who rated is an exception to section 12, for
this list only; the Recipes list still shows only the household's average.
**Print** and **Archive** share the last row, after a line. Print shows for a recipe with
ingredients or steps, and Archive, which asks first, on a recipe that isn't archived. Print uses a
print layout of this page at the current servings: the whole photo, the name, tags, times, "Serves 6" in the servings control's place, ingredients,
steps, notes, source and nutrition. It leaves out "‹ Recipes", Edit, Archived and Restore, the line
under the name, Cook and Request, the Ratings card, and Print and Archive.

**Edit recipe.** Name, photo (take or choose; resized on the phone), servings
(pre-filled with the household's usual number for a new recipe), prep and cook minutes,
tags (with suggestions), ingredients (one per line in a single text box), steps (one per line in
a single text box), notes, source, and nutrition. The household's other tags show under Tags as
chips to tap only while
focus is in Tags or on one of them, or while some of them finish the tag being typed, which then
show alone, so on a phone they don't put the ingredients a screen further down (MEA-210). Tapping
one adds it and gives focus to the next, and a tap or click elsewhere closes them once it's done,
so it lands where it was aimed (MEA-151).
The ingredients are one box, a line each, typed or pasted, such as a whole list copied from
elsewhere (MEA-300). Above it the editor says "One per line, like 1 1/2 cups flour, sifted. Start a
heading with #, like # For the sauce. Put other units in brackets, like 2 [bags] spinach." Each
line is read as Import recipes reads an ingredient entry: an amount, a unit and the item, then a
comma and the prep note, with amounts like 2, 1.5, 1 1/2 or ½ (6.5), a unit in brackets taken
whatever it says, and an item in quotes taken as written. A line starting with # is a heading for
the lines after it, up to the next, and # alone ends a section, so the lines after it have none.
Blank lines are left out but keep the lines' numbers. The box has no item suggestions: each item
is matched to the household's items by name, ignoring case (2.3), and a new name adds an item, as
saving always has. A saved recipe opens with
a heading line wherever the section changes, and each ingredient written as plainly as reads back
as the same ingredient, as the recipe page shows it at its own servings, such as "1 1/2 cups Flour,
sifted", so saving it unchanged changes nothing. A unit that wouldn't be read as one is in
brackets, as in "2 [bags] Spinach", and an item that wouldn't be read whole is in quotes, such as
one with a comma or one that would start with a number or a unit, as in '1 "Pound cake mix"'. In
brackets or quotes, two `]` or two `"` stand for one. Enter starts a new line, rather than going
on to the next field as it does in the editor's one-line fields.
Save and Cancel stay on screen, in a bar just above the tab bar, from the top of the editor to its
end, so a long recipe can be saved or left without scrolling down to them (MEA-299). New recipe
and Edit recipe have the same bar, and it's the editor's only Save and Cancel: Save, filled in as
the main action, then Cancel. They come after the nutrition for Tab and screen readers, as before.
The feedback button sits at the bar's right end, where Save and Cancel leave room for it, so
neither covers the other. On a wider screen, such as a computer's, Save and Cancel line up with the
cards above. The end of the editor scrolls up above the bar, and what takes focus stops clear of it
(8). While a phone's keyboard is open, the bar sits just above the keyboard instead, and when the
keyboard opens, or grows, over the field being typed in, the page scrolls just far enough to show
that field above the bar. Sheets, such as Help and Import from the page, and item suggestions open
over the bar, and "Couldn't refresh" shows above it (6.11).
Save opens the saved recipe. Cancel returns to the recipe at the servings it was shown at,
which Edit passes on, or to Recipes from a new recipe. Neither adds a Back step (MEA-156):
when the page before the editor is the one they go to, they go back to it as it was left, such
as Recipes with its search; otherwise that page takes the editor's place, so Back from it
doesn't open the editor again.
When the recipe can't be saved, nothing changes, and Save shows every problem with the fields at
once (MEA-207). Each shows under its field, or under its row of fields where they sit side by
side and are too narrow for it: servings, prep and cook. Every problem with the ingredients shows
under the box, in the order of its lines, each naming its line by its number in the box and
quoting it, such as "Line 4: '2 cups' needs an item" or "Line 6: '2 [] spinach': put the unit
between [ and ], like [bags]", and more than 100 ingredients says "Use 100 ingredients or fewer"
(MEA-300). The box takes up to 30,000 characters, counting a line break as one, and each line up
to 10,000 (4.5): "Keep the ingredients under 30000 characters", or "Line 3: '…': keep each line
under 10000 characters". What was typed stays as it was, blank lines and spaces included. Each of
those fields
is outlined in red, marked invalid for screen readers and described by its problems, and focus
goes to the first one on the page, scrolled clear of the header and the bar of Save and Cancel,
and then just far enough to show its problems whole above the bar too, however many lines they
take (MEA-299). A problem that isn't about one field shows above the form instead, and takes the
focus: a name another recipe has, with Restore it when that recipe is archived (6.10); archived
items the recipe would start using, with Restore and save; a photo the server turns down; or a
lost connection. What a failed save shows stays until the next Save, or until Import from a link
fills in the editor.

**Import from a link.** New recipe and Edit recipe have a Link field and Import above the editor
(MEA-47, Q37; MEA-264), so a recipe found online can be brought in on any device, a phone
included. Most recipe sites
put a schema.org Recipe in their pages as JSON-LD for search engines; Import has the server
fetch the page (4.5) and fills in the editor from it: the name, servings, prep and cook minutes,
ingredients, steps one per line, calories, protein, carbs and fat, with Source set to the link.
Servings are the first whole number in the page's yield, such as 4 in "4 servings". Calories,
protein, carbs and fat are the number each value starts with, such as 12.5 in "12.5 g". A comma
or space between a digit and exactly three more separates thousands, even after a lone 0, so
"1,250 kcal" and "1 250 kcal" are 1250 and "0,125 g" is 125 (MEA-76, MEA-233); a value with any
other comma in its number, such as "12,5 g", is left blank rather than guessed. A period is always
a decimal point, even before three digits, so "1.250 kcal" is 1.25 and "1.125 g" is 1.125
(MEA-233). The
ingredients fill the Ingredients box a line each, as the page writes them, so Save reads them as
it reads any line, and "1 1/2 cups flour, sifted" is 1 1/2, cups, flour and sifted (Edit recipe,
MEA-300). Steps grouped in sections keep their order without the section names, and
HTML is taken out of the text. Character references that end in a semicolon, as pages write them,
are read as the characters they stand for: every one HTML names, such as `&amp;` and `&eacute;`,
and numeric ones, where `&#128;` to `&#159;` are windows-1252's characters, as in HTML, so
`&#146;` is ’. Control characters other than whitespace, which show as nothing, are then dropped,
whether a reference such as `&#1;` or `&#129;` (which windows-1252 leaves undefined) or the page's
own text holds them, so imported text has none (MEA-116). Text over 10,000
characters in one place, such as the name, an ingredient or a step, is cut to 10,000, and the
text is read in the editor's order, the name, ingredients and then steps, up to 100,000
characters in all, cutting the piece where it runs out and leaving out the rest (4.5). Save then
checks it like any other. Ingredients and steps are read up to the most the editor takes
(MEA-84): the page's first 100 ingredients, where a blank one counts though it makes no line, and
the whole steps that fit in 10,000 characters with a line break between each, where blank lines
count too, so a page of millions of either stops there. Lists, @graphs and sections are followed
up to 32 deep and no further. The page is read in
the charset its Content-Type names, else the one a meta element in its first 1,024 bytes names,
else UTF-8, so a page in windows-1252 or ISO-8859-1 keeps its é, ° and ½ (MEA-75). Import asks
for the page uncompressed, and unzips one its server gzips anyway. JSON-LD that leaves line
breaks, tabs or other control characters raw in its text, as a page that pastes text into a
template can, is read as if they were escaped, a line break as `\n` and a tab as `\t`, so steps
written as lines of text still split at each line break (MEA-90). On New recipe, fields the page
leaves out get what a new recipe starts with, such as the household's usual servings. The photo,
tags and notes are never imported: Import fills in the editor around them, so a photo taken and tags
or notes typed before it stay (MEA-205). When anything else has been typed or changed since New
recipe opened, an earlier import included, Import asks first: "Replace what you typed with the
page's recipe? The photo, tags and notes stay." Cancel leaves the editor as it was. Once it's
filled in, the page says "Filled in from the page. Check it, then tap Save.", naming what it left
out of a page with more than the editor takes: "Filled in from the page, leaving out ingredients
after the first 100 and steps after the first 10,000 characters. Check it, then tap Save."
Nothing is saved until Save, which checks the fields as if they were typed, and leaving New
recipe before Save asks first, as it does once anything is typed. A page without a
Recipe, or one whose reading fails, says "Couldn't find a recipe on that page.", and one that
can't be opened says
"Couldn't open that page. Check the link and try again."; either way the link stays in its
field and the editor stays as it was. The link must start with http:// or https:// and, like
Source, be up to 500 characters. Pages whose sites block servers or need a sign-in can't be
opened, nor can a page compressed other than with gzip or in a charset the server doesn't know,
and recipe data written as Microdata or RDFa rather than JSON-LD isn't read.

On Edit recipe, the Link field says "Paste a recipe's web address to update the recipe below. You
choose what it replaces." Import reads the page as above, but rather than fill in the editor, it
compares the page's recipe with the editor as it is, unsaved changes included, and a sheet,
"Import from the page", shows what would change before anything does (MEA-264). Each field the
page has, from the name to fat, and Source, the link, fills in on its own where the editor's is
empty, listed under "To fill in". A field the page leaves out, or that can't be read, stays as the
editor has it, even empty, so an import never erases anything. Where the editor has something
else, the sheet shows both, "Keep:" the editor's, chosen to start with, and "Replace with:" the
page's. Numbers are compared by value, so 1.25 and 1.250 are the same, and other fields as text
without the spaces at their ends. The steps are one field, kept or replaced whole. Ingredients
are compared a line at a time, each line read as the Ingredients box reads it (MEA-300), and
matched by item, ignoring case. One the editor has with the same amount, unit and prep note, as
saving reads them (½ and 1/2, cups and cup), is already there and isn't shown. Of the rest, one
whose item is on just one of the editor's remaining ingredients, and on no other of the page's, is
matched to it: the sheet shows both lines under the item, and "Replace with:" changes its amount,
unit and prep note in place, keeping the editor's item, written as a saved recipe's ingredients
are (Edit recipe). One whose item the editor doesn't have, or a line that isn't an ingredient with
an item, is added as the page writes it only when its "Add" box is ticked. When the editor or the
page has the item more than once, each of the page's is matched by hand: Skip, chosen to start
with, a Replace for each of the editor's with that item, by its line in the box, such as "Replace
line 3: 1 cup Sugar", or "Add as a new ingredient"; an ingredient another of the page's already
replaces can't be picked again. The editor's other lines stay as they were typed, and so do their
order and section headings: replaced lines change in place, and added ones go at the end in the
page's order, in place of any blank lines there and after a # alone when the last ingredients are
under a heading, so they aren't in that section.
The photo, tags and notes stay as they are. Apply, which can be tapped once something would
change, puts it in the editor and saves nothing; the page then says what it says on New recipe,
and Save saves over the recipe as any edit does. Cancel, ✕, Escape or a tap on the backdrop
leaves the editor as it was, as does a failed import. A page with nothing the editor doesn't have
says "Nothing to change. The recipe already matches the page." without the sheet. Leaving the
editor before Save asks first, as it does after any change.

**Menu.** "Menu" heads the page, with a "This week" button beside it only on another week, and
the heading is as tall without it, so the days don't move when it comes or goes. Under it, arrow
buttons named "Previous week" and "Next week" sit either side of the week's name: "This week ·
Nov 29 to Dec 5", "Next week · Dec 6 to Dec 12" or "Last week · Nov 22 to Nov 28", or the dates
alone for any other week. The dates have the year when it isn't this year, or when the week
crosses into a new one, and keep together on a line of their own when they don't fit beside
"This week" (MEA-284). The year comes once, after the last date, as in "Dec 27 to Jan 2, 2027",
so the dates fit on a line of their own on a 320 px phone too (MEA-324). The days run Sunday to
Saturday (Q27b), so compact that on a 412 × 915 phone on a Friday, with an ordinary dinner each
day, the whole week, tonight's dinner included, fits on the first screen. Long notes and several
dinners on a day still show in full, so they can make it longer.

Each day before today, in the household's time zone, is one dimmed line on every week, with no
card and nothing crossed off (MEA-284, replacing MEA-270 and MEA-278): its weekday and its date's
number, such as "SUN 29", then its dinners, cut off with an ellipsis when they don't fit, or "Not
planned". Each dinner there is what leads it, in bold, then the rest: its other dishes ("Baked
Chicken, Mashed Potatoes, Green Beans"), its type for Eating out or Bringing a dish ("Thai Garden ·
Eating out", "Potato Salad · Bringing a dish"), or a Leftovers dinner's note ("Leftovers · Baked
chicken"). A day's dinners are separated by semicolons. What leads a dinner is its Main dishes, or
its first dish when it has no Main; else an Eating out dinner's restaurant (MEA-58); else its
type. Cooking at home is never named, so one with no dishes says "No dishes yet". A day before
today still opens, and its dinners change, as any day's do. The week works out which days have
passed as it loads, so one left open past midnight shows the day just gone as a line once it
loads again, as when coming back to it.

Today and each day after are a card: the weekday over the date's number, then each dinner, in
the order they were added, under its label on a date with more than one (6.9), with a square
image: the photo of its first dish with one, Main dishes first; the recipes' empty square when it
has none; a fork and knife for Eating out; or a food container for Leftovers. A photo loads as it
nears the screen, into a space its size, so nothing moves when it comes. Beside the image is what
leads the dinner, in bold, then its type for Eating out or Bringing a dish (never Cooking at
home), its Sides after "with", Desserts after "Dessert:" and Other dishes after "Also:", and its
whole note, with its line breaks (MEA-59). A card with nothing planned has a dashed outline, "Not
planned" and "+ Plan", which is no button of its own: the whole card opens the day, as every day
does. Today's card stands out by more than its color: a thicker accent border, its date's number
in a filled accent circle, a larger image, and "Tonight" over its first dinner. It keeps them when
nothing is planned, with a dashed accent border.

On every screen, a computer's too, the days run one under another, Sunday to Saturday, each as
wide as the week, rather than today's and later cards two to a row on a wider screen (MEA-317,
replacing MEA-222).

On a touch screen, swiping the days sideways changes the week as the arrows do, address included
(MEA-45): to the left for the next week and to the right for the previous one, one week per swipe
however far it goes. A swipe takes one finger going at
least 60 pixels across and twice as far across as up or down, so a short, slanted or two-finger
swipe, or scrolling, changes nothing, and a swipe never opens a day. Swiping elsewhere on the page
doesn't change the week. The days follow a finger that sets off across, at least twice as far
across as up or down over its first 10 pixels, with the week before or after beside them showing
its days and dinners, and when it lifts they slide on into that week, or back into place when the
swipe doesn't change the week, as when it's short or slanted, becomes a pinch or is interrupted
(MEA-249). Only the days move: the heading, arrows and Requests stay put, and the page never
scrolls sideways. The new week shows once its days are in place, with the page still scrolled where
it was. A swipe made before then, while the days slide or that week loads, still counts (MEA-149):
the days don't follow it, and once the week shows they slide on from it, a week for each such
swipe, one at a time so each week comes in with its dinners. Swipes left and right cancel each other
out. If something else opens a week or page first, as This week does, those swipes are dropped.
While a week or page loads, the days dim once they're in place, so a slow connection shows it's on
its way.
With reduced motion, the days go straight into place. Tapping a day opens its dinner.

Dragging a planned day onto another day of the week works like Move to another date (2.2.2, 6.9):
all of its dinners, with their labels, swap with the other day's, or move there when nothing is
planned, and the week stays open. Days before today, today and the days after drag alike, as lines
or as cards (MEA-284); "Not planned" days can't be dragged, but take
a day dropped on them. A mouse or trackpad drags once it moves a few pixels, so a click without that
still opens the day. A finger holds the day still for half a second first, as it holds a line on the
Grocery list (MEA-309), so a tap still opens the day, and a finger that moves 10 pixels before then
scrolls the page or swipes the week as before. Holding a day selects none of its text and shows no
link preview, and holding one that drags opens no menu. While a day is dragged it's dimmed, the day
under the pointer is outlined, and a finger dragging it neither scrolls the page nor swipes the
week. Over the header or the tab bar, or within 48 px of them, the page scrolls, with a mouse as
with a finger, faster the nearer the pointer is, so a day off the screen can be reached (MEA-221),
and the outline moves to whichever day the scrolling brings under the pointer. Letting go on the
same day or outside the days, a second finger, or a touch the browser takes over, as for a pinch,
changes nothing, and a drag never opens a day. A day only goes to another day of the week that
shows, so one held or dragged as another week opens no longer drags. With a keyboard or a screen
reader, Move to another date on the day's page moves its dinners. If someone cleared or moved the
dragged day's dinners since the week loaded, nothing moves, the week shows the menu as it is now,
and it says "Someone cleared or moved that day's dinners, so nothing moved." until the next drag, or
until an arrow, This week or a swipe opens a week (MEA-147). Both days dim as soon as one is dropped
on the other and stay dimmed until the week shows them swapped, or says nothing moved; until then no
day can be dragged, so dragging one again on a slow connection doesn't send the move
twice (MEA-148). Under the week, on every week,
**Requests** lists the active dish and restaurant requests together, oldest first (6.12), or "No
requests yet.", with **+ Request** beside its heading (MEA-302, replacing "Request a dish" and
"Request a restaurant" under the list). Each request is a compact row: a square image, as a
dinner's on the week (MEA-284) but smaller: its recipe's photo, the recipes' empty square when it
has none, or a fork and knife for a restaurant; beside it what it asks for, a dish linked to its
recipe, or "Eating out" over the restaurant's name, not a link; under a dish, "Recipe link" on a
line of its own, named for screen readers with the dish, when its recipe's Source starts with a web
address (6.12, MEA-339); and under that its note and "Asked by" with the asker's name, on one line
with a middle dot between them, such as "Ellie asked for it · Asked by Alex", or "Asked by" alone
when there's no note. A note too long for the line ends in an ellipsis, so who asked still shows.
Each request has one ⋯ button, named for screen readers with
the request and who asked, such as "Actions for Lasagna, asked by Sam". It opens a sheet titled
with the request's name, with its whole note and who asked, then Edit, Complete and Remove, Remove
in the danger color. Closing it changes nothing. Complete and Remove close it and don't ask first,
and each keeps the week shown. Edit opens a sheet in its place to change the request's name and
note (6.12), and when that closes, saved or not, focus goes back to the request's ⋯. Removing a
request says "Removed Lasagna." to screen readers, and focus goes to the next request's ⋯, or to
the Requests heading when none are left (MEA-178). After a request is completed, or added, focus
goes to + Request.

+ Request opens a sheet titled "Request" that asks "Is it a dish or a restaurant?", with Dish and
Restaurant side by side. The one picked is filled in and shows its fields under them: Dish (with
suggestions, or a new dish), an optional Recipe link (6.12, MEA-339), an optional Note and Request;
or Restaurant, an optional Note and Request. Picking one puts focus in its Dish or Restaurant field
(MEA-201). Each keeps what's typed in it until it's requested, through switching between them too.
The sheet asks again each time it opens, and closing it requests nothing. The week shown stays
open, including through Restore it and request (6.12, MEA-141). While a request is on its way,
Request reads "Requesting…" and Restore it and request reads "Restoring…", and neither can be
tapped again, so a slow connection doesn't look like a failed request (MEA-200). The suggestions
show in the sheet under Dish, about four at a time with the rest scrolling, so they never cover
the other fields or Request, and a tap or click elsewhere closes them once it's done, so it lands
where it was aimed (MEA-151). Above a phone's keyboard (section 8), where the form doesn't all fit,
Request stays at the bottom of the sheet, over the fields scrolled under it, and the field being
typed in stays above it, with its limit's warning. While the suggestions show, they get that room
instead (MEA-339).
Under Requests, on every week, a **Completed requests** link opens the completed requests (6.12)
on a page of their own (table above; MEA-316, replacing MEA-245's section folded away under
Requests), so the Menu doesn't grow longer as more requests are completed. It's bold, as the
Grocery list's links to its other pages are.

**Dinner.** "‹ Week of" goes to the dinner's week. Type (four buttons), note, servings,
and dishes. The four types are two by two on a phone, a 320 px one too, and in one row on a wider
screen (MEA-152). You add a dish by searching existing dishes or typing a new name (MEA-56). Picking
an existing dish from the suggestions, with a tap, a click or the keyboard, adds it right away
with the role shown under the field, so a different role is picked first. Picking "Add ... as a new dish" also adds it immediately.
Suggestions leave out dishes already on this dinner. Add submits the typed name. The suggestions show in the page
under the role and Add, about four at a time with the rest scrolling, so they never cover or
move Add. When they'd reach the tab bar as they open, or as what's typed changes them, the page
scrolls just far enough to show them above it, with the field still clear of the header, or on a
short screen, where the header scrolls away, of the top of the screen (MEA-220); when
they fit, it stays put (MEA-238). A phone's keyboard counts the same way: as it opens, closes or
changes size, and as the suggestions open or change while it's open, the page scrolls just far
enough to show the field and the suggestions above it. When there isn't room above the tab bar or
the keyboard for about four, they take the room there is, at least one, and the rest scroll into
it, so any of them can be tapped with the keyboard open. Scrolling the page by hand is left as the
person leaves it; only those changes move it (MEA-265). Scrolled under the header or the tab bar
afterwards, they pass beneath it, so a tap there does what it says (MEA-143). Once a dish is
added, the field is empty and ready for the next. Each dish links to its
recipe at this dinner's servings. A dish whose recipe has a photo shows its thumbnail, a 40 px
square, left of its name as part of that link, so tapping it opens the recipe too; a dish without
one shows its name alone, with no space kept for a photo (MEA-269). Each dish's role and Remove
sit together at the end of its row: beside its name, or under it when the name's photo and longest
word don't fit beside them, such as on a 320 px phone, so its words stay whole (MEA-152). The page
shows the photo each
recipe has when its data loads, so one added, replaced or removed shows once the day reloads
(6.11). Eating out has a Restaurant field, with "Where to go" as its
hint, in place of servings and dishes (MEA-58; 6.9). Under each dinner, Copy a dinner and **More
actions** share a row, also on a 320 px phone; a date with no dinner has Copy a dinner alone, across
the row (MEA-303). More actions opens a dropdown under it, ending at its right edge, over what's
below: Add to party list on a dinner with dishes (6.15), then Clear in the danger color, or Clear
alone on a dinner without dishes. Each opens its sheet as before, for that dinner only, and Cancel
there changes nothing. Picking one, More actions again, a tap outside the dropdown, Escape, or
opening another dropdown, such as another dinner's More actions or the header's More, closes it.
With a keyboard, Tab goes through its actions, and Escape there gives focus back to More actions,
as closing an action's sheet does. When it opens near the bottom of the
screen, the page scrolls just far enough to show it above the tab bar. A date
with more than one dinner shows them all on its one page, in the order they were added, each with its own label
(as a heading, and a Label field saved with its servings and note), type, dishes, servings,
note, Copy a dinner and More actions; changing one never changes another (6.9). A planned date has
**Add a dinner** until it has 5. The date at the top is plain text. On a planned date, **Move**,
with a calendar icon, ends the date's row, after any Today, or the next row when the date and Today
leave it no room, and opens Move to another date (2.2.2); a date with no dinner has no Move (MEA-303). A date with no dinner says "Not planned yet" and shows Cooking
at home selected, with its servings and note ready to fill in, unsaved (6.9). Under the dinners,
**Requests** lists the Menu's active requests, with "Recipe link" under a dish's name there too
(6.12, MEA-339): a dish request's Add puts its dish on one of the date's dinners, and a restaurant
request's Add makes a new Eating out dinner there, and each completes its request (6.12). Edit,
beside Add, changes a request's name and note as on the
Menu, and leaves the dinners, and anything typed in them, as they are. When Add is refused because
the dish is already on that dinner, Remove request beside the message, or under it when they don't
fit, removes the request and leaves them as they are too (6.12, MEA-198). The type,
dishes, copying, moving, clearing and adding a request save as soon as they're made, and keep
anything typed in the servings, restaurant and note for Save. When one of them, or Add a dinner,
Add to party list, Remove request or a request's Edit, is still on its way as the person leaves
the page, by ‹ Week of, a tab, Back or a swipe, it finishes without taking them back to the date.
They stay where they went, which reloads, so the week shows the change (MEA-231, MEA-315), with no
message there, and what's typed there and focus as they have them (MEA-323). Moving still opens
the new date. Save on its way finishes without taking them back to the date too. An error from
Meals, or no answer, for any of them once they've left leaves where they went as it was, with no
error page and no reload, since a reload needs Meals too (6.11, MEA-320, MEA-323). A type picked
fills in at once, and the other types are dimmed and can't be tapped until it's saved. When it
can't be, the page says why, and the types show what's saved (MEA-145). On a date with no dinner, what's
done while the change that plans it is still on its way, such as picking a dish or tapping Save
just after a type, waits for it, then goes to the dinner it planned as if done then, so quick
changes in a row all go through; a switch that would now take a dish off asks first. When that
change is refused, what waited isn't sent, and the page says why (MEA-128). Only what's done on
that date waits for it, and what waited isn't sent once the person has left it by a swipe, Back
or Forward, as leaving asks about anything typed and Back brings it back (MEA-322). Save on the
servings or restaurant and note goes to the dinner's week, where that dinner's line says "Saved"
for 3 seconds, scrolled so that line is on screen, clear of the header and tabs; on a date with no
dinner it plans it as the type shown. A day before today is one line for all its dinners, and a
card's only dinner is the whole card, either of which goes to the middle of the screen (MEA-192),
and a card taller than the screen, as with a long note, shows its top, with "Saved", just under
the header. On a card with more than one dinner, the saved dinner goes to the middle of the
screen, however tall the card is (MEA-243). "Saved" is beside what leads the dinner on a card,
and at the end of a day's line (MEA-284). Leaving
with something typed
asks first: "Leave without saving? What you typed may be lost." A name in the dish field that
isn't added counts, since Save doesn't add it, and the question names it: "Leave without adding
Garlic bread?" (MEA-127). A dish on its way to the dinner doesn't. It asks once for all the date's
dinners. On a date with more than one, it names each dinner with something typed, by the label its
heading shows, so after Save under one dinner, going to the week doesn't seem to ask about the
dinner just saved: "Adults has a note you haven't saved. Leave anyway?" Typing in the servings, label
or restaurant is "changes you haven't saved", and a dish name is "Garlic bread you haven't added"
(MEA-126). If someone cleared or moved the
dinner meanwhile, Save plans the date again when it has no dinner left, and the page stays to say
so, with focus back on Save (6.11). When the person left while it was on its way, they stay where
they went, which reloads, so the week shows the date planned again (MEA-320). When the page loads
again in its tab, as when a phone drops the app in the background
to free memory and coming back reloads it, what was typed in the servings, label, restaurant and
note and not saved comes back to each dinner still on the date (MEA-202). Only fields that
differed from what was saved come back, so a field saved before the app was hidden shows what's
saved now, and leaving still asks. A name typed in the dish field and not added comes back too,
while the dinner's type has dishes; the role beside it shows its usual default. Back and Forward
bring all of it back the same way, also after the person agreed to leave, which is why the
question says "may" (MEA-240).

When the date's data reloads (6.11), on coming back to the app, when the page loads again or when
Back or Forward returns to it, and someone else has changed a dinner while something typed for
it isn't saved, what was typed stays with that dinner and never goes to another dinner on the
date (MEA-256). The page asks the server where a dinner gone from the date is now. If someone
cleared it and the date has no dinner left, its form stays, with what was typed, and the page
says "Someone cleared this dinner. Save to plan it again with what you typed." Coming back or
opening the date again plans nothing; Save does. With other dinners on the date, the page shows
what was typed to copy instead: "Someone cleared this dinner, so your note wasn't saved:
"Bring the cake"". A dish name typed alone for a cleared dinner stays in the date's empty form
for Add (MEA-127). If someone moved it, the page says where, "Someone moved this dinner to Tue,
Nov 10. What you typed goes with it.", and **Open Tue, Nov 10** opens that date with what was
typed back in that dinner's form, unsaved; a dinner the move brought onto the date shows as it's
saved. If someone switched it to Eating out or Leftovers, a name typed in its dish field
shows in the page's notice, to copy: "Grilled corn wasn't added. Switch to Cooking at home or
Bringing a dish to add dishes." Nothing is saved, planned, switched or added until the person
does it. When the page can't find out where the dinner went, it says "Someone cleared or moved
this dinner" in place of "Someone cleared this dinner". The page's own Clear or Move is never
called someone else's, also when it was still on its way as the phone dropped the app, or Back
returns to the date it moved from: what it took off the page goes without a word.

On a touch screen, swiping the date's page sideways opens the next or previous date, as swiping
the week's days changes the week (MEA-314): to the left for the next date and to the right for the
previous one, one date per swipe however far it goes. It's the week's swipe, one finger going at
least 60 pixels across and twice as far across as up or down, so a short, slanted or two-finger
swipe, or scrolling, changes nothing, and a swipe never taps what it crosses, such as ‹ Week of or
a dish. Swiping the header, the tab bar or a sheet, such as Move to another date, doesn't change
the date. The page follows a finger that sets off across, at least twice as far across as up or
down over its first 10 pixels, as the week's days do (MEA-318). Only the page moves: the header,
the tab bar and the feedback button stay put, and the page never scrolls sideways. Beside it is the
top of the next date's page on the right, or the previous date's on the left: ‹ Week of with its
week, its date as its heading shows it, and Today when it's today, at the top of the screen however
far down the page is scrolled. It has no links or buttons, Move included, and screen readers skip it. Past the
first or last date, nothing is beside the page, and a swipe toward it slides the page back and
opens no date. When the finger lifts from a swipe that changes the date, the page slides on until
the date beside is in its place, and that date opens as tapping that day on the week opens it, with
a Back step and the page at its top, so its heading is where the date beside stopped, Move or no
Move, also on a 320 px phone (MEA-303). If it's still
loading once in place, it's dimmed until it shows. Leaving with something typed asks first, as
above, before the page slides on, and Cancel slides it back with what was typed still there. A
swipe that doesn't change the date, as when it's short or slanted, becomes a pinch or is
interrupted, slides the page back into place. A swipe made while the page slides or a date opens
counts from that date, though the page doesn't follow it, so two quick swipes go two dates on, as
on the week (MEA-149), and Back from there goes to the date swiped from when the date between never
showed. With reduced motion, the page still follows the finger, and when it lifts goes straight
into place, or straight to the date beside. A change still on its way as a swipe, Back or Forward
opens another date leaves that date's page as the person has it (MEA-319). A refused one, such as
Clear after someone put another dinner on the date, or a dish added after someone switched the
dinner to Eating out, says nothing there. One that goes through leaves focus where the person put
it, not at the top of the page, and what's typed there as it is: a Clear doesn't move focus to
that date's heading or "Not planned yet.", nor Add a dinner to that date's last dinner. An error
from Meals, or no answer, leaves that page as it was, with no error page (MEA-323). Going back to
the first date shows its dinners as they are now, with no message. What's done on the other date
goes at once, also while a change that plans the first date is still on its way, and that change's
answer, whether it went through or not, never holds, sends again or drops it (MEA-322).

**Reports.** Five reports show a household its habits from what Meals already keeps, the Menu and
Grocery History, so nobody tracks anything new (MEA-14). More opens it. They're stacked on one page
in this order: Most Frequently Planned Dishes, Most Frequently Purchased Groceries, Most Popular
Restaurants, Dinner Breakdown and Forgotten Favorites. The page only reads, and every report is of
the household's own data (4.5).

- **Period.** Last 30 days, Last 90 days, Last 12 months and All time sit above the reports, the
  current one filled in, two to a row on a phone. Last 90 days is the default, and shows for a
  missing or unknown period in the address. Each is a link, so it adds a Back step and a shared link
  keeps it. The period applies to the first four reports. Dates are the household's (2.3), and as
  Recipes' 60 days count from 60 days before today: Last 30 days counts from 30 days before today,
  Last 90 days from 90 days before, Last 12 months from the same date a year before (Feb 28 for Feb
  29), and All time from the first date, each through today. A dinner planned for a later date
  doesn't count, since it hasn't happened yet.
- **Most Frequently Planned Dishes** ranks dishes by how many of the period's dinners they were on,
  of any type, Bringing a dish included. Archived dishes count, since their dinners happened (6.10).
- **Most Frequently Purchased Groceries** ranks items by how many grocery lines were received for
  them in the period: each line once, whatever its quantity, by when it was received rather than
  added, from the moment the period's first date starts in the household's time zone. The part a Got
  fewer received is a line of its own (6.2), as is a party's part checked off on its list (6.15),
  and a line that's undone (2.2.3) no longer counts. Archived items count.
- **Most Popular Restaurants** ranks restaurants by how many of the period's Eating out dinners went
  to them (6.9). Names that differ only in case are one restaurant, written as its latest dinner has
  it, and an Eating out dinner without a restaurant doesn't count.
- **Dinner Breakdown** shows each type's share of the period's dinners, each dinner on its own, so a
  date with two dinners counts twice: Cooking at home, Eating out, Leftovers and Bringing a dish, in
  that order, each with a bar of its share, the share as a whole percent and how many dinners. A
  share above none never shows as 0% but as "<1%", and one below all as ">99%" rather than 100%.
- **Forgotten Favorites** lists active dishes planned at least 3 times, but not from 90 days before
  today on, the days Last 90 days counts, whatever the period. A dish already planned for a later
  date isn't forgotten, so it isn't listed. Each shows how many times and when it was last planned
  ("Last planned Sat, Mar 7", with the year when it isn't this year). Archived dishes don't count.
- The rankings, Forgotten Favorites included, are horizontal bars, most first and then by name, each
  with its name and count and a bar as long as its count against the most. Each shows its top 10,
  and "Show all 23" shows the rest, "Show top 10" hiding them again; changing the period starts each
  at its top 10. A dish opens its recipe, archived or not. An item opens its sheet on Items, at
  `/groceries/items?item=` and its id, in the archived list when it's archived and otherwise the
  active one, whatever the link's other settings; another household's item, or anything that isn't
  an item's id, is Not found. A restaurant opens nothing, since restaurants aren't kept anywhere
  (6.9).
- A report with nothing to show says so, such as "No dishes were planned in this period."

**What's new.** What each release changed, newest first, in words for the people using the
app; every household sees the same page. Each release's heading is its version, such as "1.2"
for the "Meals 1.2" sprint, then "Released" with its date and one line per change people will
notice. On a phone and on a computer alike, the three newest releases show in full, or every
release when there are fewer than three. Each older one is folded to a header of its version, its
"Released" line and an arrow that points down while its lines show (MEA-304). A tap or click
anywhere on that header, out to the card's edges, or Enter or Space while it has focus, shows or
hides its lines, and screen readers hear whether it's expanded. Each opens and closes on its own,
leaving the others as they are, and nothing keeps which are open: they're all folded whenever
the page opens, such as from More, by going Back to it or by reloading it. Internal changes, such
as tests or instruction files, aren't listed, and the page never says "sprint". Releases live in
`src/lib/whats-new.ts`, and when a sprint closes, one pull request adds its release. When the
person hasn't seen the newest release and it came out after the day their account was created (in
the household's time zone), a dot, read by screen readers as "new", shows on More and on What's
new. What they've seen is the release in their `whats_new_seen` and every release below it in the
list, which tells apart releases on the same day: someone who saw 1.3 still gets a dot for 1.4
(MEA-25). Opening the page records the newest release's version, which clears the dot on every
device; opening or closing a release on it records nothing. The link doesn't preload on hover, as
that would run the page's load and clear the dot without anyone opening it.

**Admin.** Only the `ADMIN_EMAIL` account can open it (4.5). Its sections are Backups, Email, AI
assistants, Invite a household and Households. Backups shows the date of the newest complete
nightly backup and how old it is, as "Last nightly backup: Fri, Oct 30 (4 days ago)", or "(today)"
or "(yesterday)", with the year when it isn't this year. Both are in UTC, as the backups are named
(4.4). A backup runs every night, so once the newest is older than yesterday, the line is in the
error style and adds "Backups may have stopped." (MEA-217).
Invite a household lists the invites for new
households not yet set up, each with Cancel. If the person has signed in, repeating that invite
tells the admin to have them sign in again to finish setup. Households lists the email addresses
of everyone signed in without a household under "Signed in, not set up yet" (MEA-214), including
those with no pending invite. It also lists each household with its members'
emails, the emails it invited that haven't joined, as "Invited: pat@example.com, sam@example.com"
(MEA-112), and when it started, as "Since Wed, Oct 14" (with the year when it isn't this year), its
date in the admin's own household's time zone (MEA-163).
AI assistants (MEA-266) shows the address to connect
ChatGPT or Claude with, the connections, each with when it was connected and last used and Revoke,
which asks first, and the 20 newest proposals, each linking to its page with its assistant, how many
changes, when it was proposed and its status (6.17). Email checks that Meals can send email
(MEA-260): Send test email sends "Meals test email" to the signed-in admin's own Google email, the
one in their session, and there's no field for another address. While it sends, the button reads
"Sending…" and can't be tapped again. The app's server sends it through Resend with `RESEND_API_KEY`
(4.3), so the key never reaches the browser. When Resend accepts it, the section says so with the
address, such as "Test email sent to admin@example.com. Check your inbox." Accepted isn't delivered,
since Resend can still bounce it or a spam filter hold it, so the inbox is the real check. If Resend
refuses it or doesn't answer within 10 seconds, the section says "Couldn't send test email. Please
try again." and the app's log has Resend's answer or the error, never the key. Either way the page
stays on Admin, with the message in the Email section.

## 8. Look and feel

Warmer and food-themed (Q39), following the phone's light or dark setting:

- Colors: a warm cream background, dark brown text, tomato red for main actions, herb
  green for Received, and mustard for Ordered. Final values are checked for contrast
  (WCAG AA) in both light and dark.
- Type: Fraunces, a soft serif, for headings, and Nunito, a rounded sans serif, for
  everything else. Both are self-hosted. Text grows with the browser's font size setting
  (MEA-173).
- Phone details: tap targets at least 44 px, edit sheets that slide up from the bottom,
  and nothing that depends on hovering. Dragging on an open sheet scrolls only the sheet,
  and the page behind stays where it was (MEA-164). Sheets keep to the part of the screen a
  phone's keyboard leaves: as it opens, changes size or closes, an open sheet moves to just
  above it, or back to the bottom, and is at most 88% as tall as that part, with what doesn't
  fit scrolling. When getting shorter, or showing more in it, such as a message, would hide the
  field being typed in, the sheet scrolls just far enough to show it (MEA-339). A sheet centered on
  a wider screen is centered in that part.
  Buttons in a sheet can be tapped with the keyboard open, and what's typed stays (MEA-277).
  The recipe editor's bar of Save and Cancel keeps to that part too, just above the keyboard
  while it's open, so Save and Cancel can be tapped with it open (7, Edit recipe; MEA-299).
- Focus: a control that takes focus, such as with Tab or Shift+Tab, and anything a page
  scrolls to, stops clear of the header, the tab bar and the feedback button, with its focus
  ring showing, so none of them covers it (WCAG 2.4.11; MEA-168). Something a page scrolls to
  the middle of the screen, such as a saved dinner's line on the Menu, goes to the middle of
  the part between them. Where the header stays on screen, tapping, clicking or tabbing to
  something in it leaves the page where it is. On a short screen, where the header scrolls away
  with the page (7, MEA-220), what takes focus or is scrolled to stops clear of the top of the
  screen instead, with its focus ring showing, and tabbing to something in the header scrolls
  the page back to its top. On New recipe and Edit recipe, it stops clear of the bar of Save and
  Cancel above the tab bar instead, which the feedback button sits in, and tabbing to Save or
  Cancel in the bar leaves the page where it is. A box taller than a line, such as Steps, shows
  at least its top, where typing starts, and the line being typed in stays above the bar
  (MEA-299).
- Contrast themes: a Windows contrast theme puts its own colors in place of the page's, and
  what's selected still shows. A dinner's type, Dish or Restaurant in the Menu's + Request
  (MEA-302), the tags Recipes is filtered by, Recipes' current view and Reports' current period
  (MEA-312) and the highlighted suggestion are filled in with the theme's colors for something
  selected, and the current tab keeps its bar along the top (MEA-229). The dot for something new
  on More and What's new (7) shows in the theme's color for what's highlighted (MEA-312).
- Home screen: added to a phone's home screen, Meals shows the tomato from `static/favicon.svg`
  and opens as an app, without the browser's address bar or Back button (MEA-223). iPhone shows
  `static/apple-touch-icon.png`, 180 px on the light theme's cream, since iOS shows a home-screen
  icon's transparent pixels as black. Android Chrome's Install app, or Add to Home screen, reads
  `static/manifest.webmanifest`: Meals, opening `/` standalone, with 192 and 512 px icons. Its
  colors are the light theme's cream, since a manifest has one set rather than one for each
  theme. There's no service worker, so Meals still needs a connection (Q10).

Colors and fonts are defined once as variables, so changes after you see the first
deploy are quick.

## 9. Build plan

There are three phases (Q38). Each is its own pull request and goes live when merged. The pantry
checklist in phases 2 and 3 has since made way for What you'll need (6.8).

### Phase 1: Foundation and Groceries

**One-time setup you do first:**

1. In Google Cloud Console:
   - create a project
   - set up the OAuth consent screen: External, app name "Meals", scopes `openid`,
     `email` and `profile`, publishing status "In production" (Google doesn't require
     app verification for these basic scopes)
   - create an OAuth client ID of type "Web application" with these redirect URIs:
     - `https://meals.dev.boyersoftware.com/login/google/callback`
     - `http://localhost:5173/login/google/callback`
2. On the server, run the one-time setup in the README: storage, settings and ports.

**Build:** project setup, Dockerfile, deploy workflow changes, `app.json`, database and
migrations, sign-in, invites, household setup, the Household and Admin pages, stores,
items, the grocery list, history, backups, and the look and feel.

**Done when:**

- Signing in with `ADMIN_EMAIL` leads to household setup and then the grocery list.
- An account without an invite sees the invite-only page.
- You can invite a family member by email. They sign in and see the same list.
- You can invite a new household from Admin, and neither household can see the other's
  data.
- Stores can be added, renamed, archived and restored.
- Adding an item fills in its last store, warns about duplicates, and adds new names to
  the catalog.
- Lines can be marked ordered and received one at a time or per store. Didn't come and
  Got fewer work. History shows received lines.
- Undoing a line received today works.
- A nightly backup appears, and Admin shows its date.
- A failing check stops a deploy.

### Phase 2: Recipes

**One-time setup you do first:** on the server, raise nginx's upload limit with
`dokku nginx:set meals client-max-body-size 5m`, then `dokku proxy:build-config meals`.

**Build:** recipes with every field in section 5 (sections, units, tags, nutrition, a
photo and thumbnail), the servings control with conversion and fractions, step warnings,
the cooking view, the print layout, archiving dishes, the pantry checklist from a single
recipe, Always have, and the app's larger upload limit (`BODY_SIZE_LIMIT`).

**Done when:**

- A recipe with sections, a photo and nutrition can be created on a phone, edited and
  archived.
- Changing servings shows amounts converted as in section 6.6, and steps with amounts
  show the warning.
- The cooking view keeps the screen on, and Print shows a clean page.
- "Check pantry" on a recipe lists its ingredients. Need adds an item to the grocery
  list with quantity 1, its default store and a note. Items already on the list show "On
  list".

### Phase 3: Menu

**Build:** the week view, the dinner editor, creating dishes by name, roles, servings,
Copy a dinner, Move to another date, links to recipes at a dinner's servings, and the
date-range pantry checklist with combined amounts and the reminders for dishes with no
ingredients.

**Done when:**

- A week can be planned using all four dinner types, with dishes and roles.
- Copy a dinner finds past dinners through the most-made list and by searching a dish
  name.
- Move swaps two dinners.
- The checklist for the next 7 days combines the same ingredient across recipes, scaled
  to each dinner's servings, and lists dishes that have no ingredients.

## 10. Testing

- **Unit tests (Vitest)** for the logic in `src/lib`: reading and formatting amounts,
  unit conversion, scaling, step warnings, and dates in a time zone.
- **Data tests (Vitest)** against a temporary database built from the real migrations:
  status changes and default stores, duplicates, Got fewer, invite and sign-up rules,
  rejection of cross-household references, and Copy a dinner grouping.
- **End-to-end tests (Playwright, Chromium, phone-sized screen)** for the main flow of
  each phase. Tests sign in by writing a session straight into the test database, so the
  app has no test-only way to sign in. In CI they run against the Docker image that then
  deploys (4.2); elsewhere, against a production build served by `vite preview`.
- All of them run on pull requests and before every deploy.

## 11. Problems people may hit, and how the design handles them

| Problem                                                          | Handling                                                                                                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Milk" and "milk" become two items                               | Suggestions come first, and names are unique ignoring case. Variants like "2% milk" can still be created; merging items is in section 12.          |
| A recipe amount isn't something you can buy                      | It's rounded up to a whole number of the item's unit, so 0.37 gal shows as 1 gal (6.8).                                                             |
| The same ingredient is in several recipes in different units     | Combined by converting within volume or within weight. Other units are listed side by side (Q32c).                                                 |
| A one-off trip changes an item's default store                   | The next order corrects it (Q17).                                                                                                                   |
| A mis-tap in the store                                           | Received today stays visible; tap again to undo (2.2.3).                                                                                            |
| An order arrives short or missing                                | Got fewer and Didn't come (Q20).                                                                                                                    |
| Two people add the same item                                     | Duplicate warning (Q22).                                                                                                                            |
| Deleting a dish would break past dinners                         | Archive instead (E3).                                                                                                                               |
| Meals asks about water whenever a recipe uses it                 | Always have (2.2.1).                                                                                                                                |
| Steps mention amounts that don't scale                           | A warning on those steps (Q34).                                                                                                                     |
| 1 1/2 eggs                                                       | Shown as a fraction; you decide (Q33).                                                                                                              |
| Large phone photos                                               | Resized on the phone before upload.                                                                                                                 |
| Someone signs in with a different address than the one invited  | The invite email says which address to sign in with (6.1), and the invite-only page shows the address they used.                                    |
| Two households invite the same person                            | Each invite stands on its own, and the person chooses which household to join when they sign in (6.1, MEA-112).                                    |
| "Today" is wrong late at night                                   | The household's time zone decides the date.                                                                                                         |
| The server's disk fails                                          | Everything is lost (Q13). Moving backups off the server is in section 12.                                                                          |
| A deploy runs migrations while the old version is still serving  | New migrations keep the old version working, and anything that would break it waits for a later deploy (MEA-117).                                   |

## 12. Not in v1

- Importing a recipe's photo from its page, or a recipe from a site that blocks servers or
  needs a sign-in (Q37; Import from a link covers the rest).
- Backups off the server (Q13).
- Merging duplicate items.
- Showing who added or changed something, except who asked for a request (6.12) and who rated a
  recipe (section 7, "Recipe").
- Deleting a household.
- Different servings for different dishes in the same dinner.
- Metric units in the known list.
- Planning a party beyond its shopping: tasks, invitations, guests or headcount, a party apart from
  a dinner, repeating party dates, budgets and costs (MEA-247). A party's dinner puts its
  ingredients on a party list (6.15, MEA-268).
- AI assistants other than ChatGPT and Claude; assistants proposing changes to party lists,
  ratings, members or invites, adding requests, or removing an image without giving another; and
  assistants searching for, making or uploading an image rather than giving its link (6.17).
- Reports beyond the five on Reports: reports people make, other date ranges or filters, exporting
  or sharing them, and forecasts or suggested meal plans (MEA-14).
- Places a household names itself, such as a garage freezer, and one item kept in two places (6.21).
- Decided against: store integrations (Q15), offline use (Q10), live updates (Q11), prices (Q25) and
  saved meals (Q3).
