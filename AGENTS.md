# Meals

A SvelteKit 3 app (Svelte 5, TypeScript, SQLite through Drizzle) where households share a
grocery list, recipes and a dinner menu. [README.md](README.md) covers running, settings and
deploying. [docs/design.md](docs/design.md) is the approved design.

## Development

Use Node 26, matching README, CI and Docker. CI reads the version from `.node-version`,
and `package.json` allows Node 26 only.
Install with `npm ci --ignore-scripts`. Follow [local setup](README.md#running-it-locally)
to copy `.env.example` to `.env`, fill in the settings and create the `DATA_DIR` directory.
Manual development needs a Google OAuth client. Start with `npm run dev`.
`npm run build` builds the app without runtime secrets.

## Checks before pushing

Run the checks from `.github/workflows/deploy.yml`:

```sh
npm run db:generate -- --name <what-changed>   # migrations match the schema (Database)
npm run check                                  # types
npm test                                       # unit and database tests (Vitest)
npm run test:e2e                               # browser tests (Playwright), including a production build
```

CI fails unless `npm run db:generate` finds no schema changes, so commit any migration it generates.
CI runs the browser tests against the Docker image it builds, which `E2E_IMAGE` selects
(`playwright.config.ts`). On Linux with Docker, run them that way, as README's
[Checks](README.md#checks) shows; elsewhere, run them as above and report the image run as blocked.
Fix regressions caused by your change; report unrelated baseline failures and blocked checks.
Install browser-test Chromium with `npx playwright install chromium`, or set
`PW_CHROMIUM_PATH` (see `playwright.config.ts`) to an existing compatible Chromium headless
shell executable (`chrome-headless-shell`), the build CI runs the browser tests in. Don't use
the full Chromium build (`chrome`): it can fail week-swipe tests in `tests/e2e/menu.e2e.ts`
that pass in CI, misleading failures your change didn't cause.
The browser suite recreates disposable `.e2e-data`, supplies test OAuth settings and creates
sessions directly; it needs no real Google sign-in or test-only authentication endpoint.
Its startup command uses `rm -rf` and `mkdir`; on Windows, add Git for Windows' `usr/bin`
to the test process's `PATH`. Keep real data out of `.e2e-data`.

If your change adds a migration, check it against the previous release ([Database](#database))
before you push. Find where `origin/main` reads and writes each table and column it changes, for
example with `git grep <name> origin/main`, and confirm each still works after the migration. Say
in the pull request how the previous release keeps working.

## The design is the source of truth

- Read the relevant section of `docs/design.md` before changing the behavior it describes.
- Code comments cite relevant section and decision numbers, for example "(6.11)" or "(Q28)".
- Update design.md in the same change when its documented behavior changes.

## Code

- Protected loads and actions each call the appropriate `requireUser`, `requireHousehold`
  or `requireAdmin` from `src/lib/server/auth/guards.ts`; layout checks do not protect actions.
  Derive household identity from the signed-in session, never from request input.
  `requireHousehold` and `requireAdmin` also take the household's past dinners off what's on hand
  (design 6.20). Code that shows, counts or adds to what's on hand without them, such as an
  assistant's tool, calls `takeOffPastDinners` first.
- Household data goes through `src/lib/server/data/`, one module per area. Operations on
  household-owned data take `householdId` first. Operations for the setup page, where a person
  creates or joins a household, and on a person's tour and What's new state take the person's id
  instead; administrative listing and, at startup, adding the standard items and default dishes,
  and their images and photos, giving items their places, and starting to take dinners off what's on
  hand take no id. Preserve household isolation in reads and writes.
- Routes use that data layer rather than querying the database. Sign-in and sessions live
  in `src/lib/server/auth/`, photo files in `src/lib/server/photos.ts`. The `/healthz`
  database check is the direct-query route exception.
- Simple form actions use a zod schema and `parseForm`, then `attempt` for synchronous data
  changes; both helpers are in `src/lib/server/forms.ts`. Data-layer HTTP 400s become form
  messages, shown to people as written. Saves with a photo or image use the specialized async
  `saveRecipe` in `src/lib/server/recipe-form.ts` and `saveItem` in `src/lib/server/item-form.ts`;
  do not force them through `attempt`.
- Check the length of text people send before it's normalized: names with `nameField` or
  `sentName` in `src/lib/server/forms.ts`, longer text against `NORMALIZE_MAX_LENGTH` in
  `src/lib/text.ts`, and an import's text in all against `IMPORT_MAX_LENGTH` there.
  `normalizeName` and `foldCase` throw for longer text (design 4.5).
- Request bodies over 64 KB are refused before they're read (design 4.5). A form that sends a
  photo or a file uses `multipart/form-data`, and its route goes in `FILE_ROUTES` in
  `src/lib/server/body-size.ts`.
- Forms sent from other sites are refused by `src/lib/server/origin.ts` in `hooks.server.ts`, not
  by SvelteKit, whose check is off so OAuth's token endpoint can take forms from other servers
  (design 4.5). Only a route that must take forms from other servers goes in its
  `SERVER_FORM_ROUTES`.
- AI assistants change data only through the operations in `src/lib/server/ai/operations.ts`
  (design 6.17): each checks its input with its form's rules and makes the change with the data
  layer's own function. A new kind of change they may propose goes there, and in design 6.17.
- Each standard item in `src/lib/server/standard-items.ts` has a photo in `standard-images/`,
  `<name>.jpg` and `<name>-thumb.jpg`, and a row in its `credits.csv` (design 6.14). The tests,
  and the app when it starts, check that every one is there. Each also has the place its group is
  kept in, or its own in `KEPT_APART` (design 6.21).
- Each of the original default dishes in `src/lib/default-dishes.ts` but Sloppy Joes has a photo
  in `default-dish-photos/`, named and credited the same way (design 6.19); `DISHES_WITH_PHOTOS` in
  `src/lib/server/default-dish-photos.ts` lists them. Dishes a later revision adds may have none.
- Routes import shared code as `#lib/...` (`package.json` imports).

## Database

Change `src/lib/server/db/schema.ts`, then run `npm run db:generate -- --name <what-changed>`
and commit the new and changed files in `drizzle/`. Never edit generated migrations by hand. A data change
the schema can't express goes in a custom migration: run `npm run db:generate -- --custom --name
<what-changed>` and write its SQL in the empty file it makes, matching names with `fold()`. A new
column needs its own migration before one that rebuilds its table (such as making a column
optional or adding a check), since drizzle-kit's rebuild copies the new column from the old
table and fails. A rebuild also fails for a table with an index on an expression, such as
`lower(name)`, which drizzle-kit then quotes as a column. Generate the rebuild with that index
left out of the schema, then put it back in a migration of its own, as 0036 and 0037 do. The app
applies migrations when it starts. Use the existing `transaction()` helper in
`src/lib/server/db/index.ts` for grouped writes; its immediate lock handles overlapping deploys.

Every new migration must keep the previous release working: the version live when your change
deploys, normally `main` before your change. That version keeps serving on the migrated database
until the deploy switches over (design 4.4), or until a later deploy if the new version fails to
start after migrating. Older versions needn't keep working, and existing migrations stay as they
are (MEA-117).

- Add new tables, columns and other structures before removing or changing anything the previous
  release uses. A new column allows NULL or has a default, since the previous release's inserts
  leave it out, and a new constraint, unique index or trigger accepts every write the previous
  release makes.
- Convert data only into values the previous release can still read and handle correctly.
  Migration 0014, which turned What's new's saved dates into versions, is the kind to avoid
  (MEA-63).
- Remove, rename or change something the previous release uses, or convert data into a form it
  can't handle, only in a later release, once a release that works with the result has deployed
  (its Deploy run on `main` succeeded). Until then your code works with both forms, including rows
  the previous release writes after your migration has run.

## Tests

- Unit and database tests are colocated `*.spec.ts` files under `src/` and `scripts/`.
- Database tests use `freshDb()` and `makeHousehold()` in `src/lib/server/testing.ts`;
  `freshDb()` opens an in-memory database through the real migration path.
- Browser tests are `tests/e2e/*.e2e.ts`. Use the `person` fixture in `tests/e2e/fixtures.ts`
  for sessions and its helpers (`addRecipe`, `addDinner` and others) to set up data.

## Workflow

When a sprint closes, one pull request adds its release to the top of `src/lib/whats-new.ts`:
the sprint's version ("Meals 1.2" is "1.2"), the date it closed, and one line per change
people will notice, written for them. Leave out internal changes, such as tests or instruction
files. See design.md section 7 (What's new).

A push to `main` deploys to production, including documentation-only changes. PRs run checks
only. Keep setup, deployment, backup and OAuth details in README, and behavior details in
design.md; consult the relevant section for the task. Update this file alongside changes to
the commands or conventions it describes. `CLAUDE.md` imports this shared guidance.
