# meals.dev.boyersoftware.com

A website where households keep a shared grocery list, recipes and a dinner plan. Listed on
[dev.boyersoftware.com](https://dev.boyersoftware.com). The design, including what each phase
builds, is in [docs/design.md](docs/design.md).

Built with SvelteKit 3 and TypeScript, with a SQLite database stored on the server's disk.

## Running it locally

You need Node 26 and a Google OAuth client whose redirect URIs include
`http://localhost:5173/login/google/callback` (see [Google sign-in](#google-sign-in)).

```sh
npm ci --ignore-scripts
cp .env.example .env   # then fill in the values
mkdir data
npm run dev
```

Open http://localhost:5173 and sign in with the Google account in `ADMIN_EMAIL`. The first
sign-in asks you to set up your household.

## Checks

```sh
npm run check      # types
npm test           # unit and database tests
npm run test:e2e   # browser tests against a production build
```

The browser tests use Playwright's Chromium (`npx playwright install chromium`). They sign in by
writing a session straight into a throwaway database in `.e2e-data`, so the app has no test-only
way to sign in.

CI builds the Docker image and runs the browser tests against it, run as production runs it, and
`main` deploys that same image. To run them that way on Linux with Docker:

```sh
docker build --build-arg COMMIT=e2e-commit --tag meals-e2e .
E2E_IMAGE=meals-e2e npm run test:e2e
```

CI keeps what the browser tests leave in `test-results/` for 7 days, as the
`playwright-test-results` artifact on the run's page in Actions: the traces of tests that failed,
which `npx playwright show-trace <trace.zip>` opens, and the screenshots
`tests/e2e/screens.e2e.ts` saves.

## Settings

The app reads these when it starts and refuses to start if one is missing. Building the image
needs none of them.

| Variable               | Value                                                                 |
| ---------------------- | --------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`     | From Google Cloud Console                                             |
| `GOOGLE_CLIENT_SECRET` | From Google Cloud Console                                             |
| `ADMIN_EMAIL`          | The Google account that can invite new households from `/admin`       |
| `DATA_DIR`             | An existing directory for the database (`/data` on the server)        |
| `JIRA_URL`             | The Jira site feedback goes to, `https://webpyro.atlassian.net`       |
| `JIRA_EMAIL`           | The Atlassian account that creates feedback tickets                   |
| `JIRA_API_TOKEN`       | That account's API token (see [Feedback in Jira](#feedback-in-jira))  |
| `RESEND_API_KEY`       | Resend API key (see [Email through Resend](#email-through-resend))    |

## Feedback in Jira

The feedback button creates a Task in the MEA project's backlog, labeled `user-feedback`, as
the account in `JIRA_EMAIL`, and attaches the screenshot sent with it, if any. That account
needs permission to create issues and attachments in MEA. To create its API token:

1. Sign in to Atlassian as that account and open
   [API tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
2. Choose "Create API token", name it "Meals feedback", pick an expiry date, and copy the token.
3. Set it as `JIRA_API_TOKEN` on the server (see [One-time server setup](#one-time-server-setup)).

A token stops working when it expires; feedback then says "Couldn't send your feedback" and the
app's log shows Jira's 401. Create a new one and set it the same way. For local development you
can use your own account and token.

## Email through Resend

Meals sends email through [Resend](https://resend.com), always from
`Meals <noreply@boyersoftware.com>`. Resend sends only from a domain it has verified, so before the
first version that needs `RESEND_API_KEY` deploys:

1. In Resend, open [Domains](https://resend.com/domains), choose "Add domain" and enter
   `boyersoftware.com`.
2. Add the DKIM and SPF records Resend lists for it to boyersoftware.com's DNS, exactly as shown,
   then wait until Resend shows the domain as Verified. That usually takes minutes, but can take up
   to 72 hours.
3. Open [API keys](https://resend.com/api-keys), choose "Create API key", name it "Meals", give it
   "Sending access" restricted to `boyersoftware.com`, and copy the key, which Resend shows only
   once.
4. Set it as `RESEND_API_KEY` on the server (see [One-time server setup](#one-time-server-setup)).

To check it, sign in as `ADMIN_EMAIL`, open Admin and choose "Send test email", which emails that
account. "Test email sent" means Resend accepted it, not that it arrived, so check the inbox. If it
says "Couldn't send test email", the app's log shows Resend's answer, such as a 403 for a domain
that isn't verified or a 401 for a key that isn't valid. For local development you can use a key
of your own.

## AI assistants (ChatGPT and Claude)

The `ADMIN_EMAIL` account can connect ChatGPT and Claude to Meals, so they can read every
household's information and propose changes, which happen only when you approve them in Meals
(design 6.17). They connect to Meals's MCP server at `https://meals.dev.boyersoftware.com/mcp`,
which Admin also shows, and sign in with OAuth. Nothing needs setting up on the server, and no
other assistant can connect.

To connect one, add it as a custom connector with that address and OAuth sign-in:

- **Claude:** in Claude's settings, under Connectors, add a custom connector. Leave its OAuth client
  ID and secret empty, as Claude registers itself.
- **ChatGPT:** custom connectors need ChatGPT's developer mode, in its settings under Apps and
  Connectors. Then create a connector, with OAuth for its authentication.

The assistant then opens Meals's "Connect … to Meals?" page. Sign in with the `ADMIN_EMAIL` Google
account if asked, and choose Allow. Its proposed changes come with a link to a page that lists every
change, with Approve and Reject; Admin lists them too.

Admin's AI assistants section lists the connections. Revoke stops one at once and deletes its
proposals. To connect it again, remove the connector in the assistant and add it again.

## Google sign-in

One-time setup in [Google Cloud Console](https://console.cloud.google.com):

1. Create a project.
2. Set up the OAuth consent screen: External, app name "Meals", scopes `openid`, `email` and
   `profile`, publishing status "In production".
3. Create an OAuth client ID of type "Web application" with these redirect URIs:
   - `https://meals.dev.boyersoftware.com/login/google/callback`
   - `http://localhost:5173/login/google/callback`

## Deploying

Every push to `main` runs `.github/workflows/deploy.yml`. It builds the image on GitHub and runs
the checks, with the browser tests against that image, then pushes the same image to GHCR and has
Dokku on the server run it as the app `meals`. The same run creates the app if it is missing, sets
its domain, and requests its first HTTPS certificate. The server renews it, as described in the
[dev repo's README](https://github.com/bboyer4806/dev#one-time-server-setup).
Pull requests run the checks only, and so does a run started by hand (Actions > Deploy > Run
workflow) on any branch other than `main`.

The repo needs these Actions secrets (Settings > Secrets and variables > Actions):

| Secret              | Value                                                      |
| ------------------- | ---------------------------------------------------------- |
| `DOKKU_SSH_KEY`     | the private deploy key whose public half is added to Dokku |
| `DOKKU_HOST`        | `15.204.120.53`                                            |
| `DOKKU_KNOWN_HOSTS` | the server's SSH host key line, printed as shown below     |

The deploy connects only to a server that presents the host key in `DOKKU_KNOWN_HOSTS`. Take the
line from the server itself, logged in as described [below](#logging-in-to-the-server), not from a
scan over the network, which trusts whoever answers:

```sh
awk '{ print "15.204.120.53", $1, $2 }' /etc/ssh/ssh_host_ed25519_key.pub
```

It prints `15.204.120.53 ssh-ed25519 AAAA…`, the secret's value. If the server's address or host
key changes, update this secret too, or the deploy stops with "Host key verification failed".

Dokku checks `/healthz` before it switches traffic to a new version. `app.json` sets that check
and the nightly backup. `/healthz` answers with the commit the image was built from, and the
deploy fails unless the site answers with the commit it deployed.

### Logging in to the server

Log in as `ubuntu` with your own admin key, not the deploy key, which can only run the deploy's
Dokku commands. An entry in `~/.ssh/config` makes it `ssh budget`:

```
Host budget
  HostName 15.204.120.53
  User ubuntu
  IdentityFile ~/.ssh/ovh_budget
  IdentitiesOnly yes
```

`ubuntu` isn't root, so put `sudo` in front of the `dokku`, `cp`, `rm` and `chown` commands in this
README, for example `sudo dokku config:set meals NAME='value'`.

### One-time server setup

The server limits which Dokku commands the deploy key may run, so the app's storage, settings,
upload limit and ports are set once on the server, logged in as described above. On a new
server, first run `dokku apps:create meals` and
`dokku domains:set meals meals.dev.boyersoftware.com`: the commands below need the app, and
`domains:set` must come before `ports:set`.

```sh
dokku storage:ensure-directory --chown heroku meals
dokku storage:mount meals /var/lib/dokku/data/storage/meals:/data
dokku config:set --no-restart meals DATA_DIR=/data \
  GOOGLE_CLIENT_ID='<client ID>' GOOGLE_CLIENT_SECRET='<client secret>' ADMIN_EMAIL='<your Google email>' \
  JIRA_URL='https://webpyro.atlassian.net' JIRA_EMAIL='<Atlassian email>' JIRA_API_TOKEN='<API token>' \
  RESEND_API_KEY='<Resend API key>'
dokku nginx:set meals client-max-body-size 5m
dokku ports:set meals http:80:3000 https:443:3000
```

The storage folder belongs to uid 1000, the image's `node` user, and the app listens on port 3000.
`ports:set` points the site at port 3000 straight away, so run it just before a deploy: the site
shows an error until the deploy finishes.

`nginx:set` raises nginx's upload limit from 1 MB to 5 MB, so recipe photos, item images and
feedback screenshots get through. The app's own limit is `BODY_SIZE_LIMIT` in the Dockerfile. On an
app that's already deployed, also run `dokku proxy:build-config meals` so nginx uses the new limit.

If a deploy fails, its log shows the app's error. "Invalid environment variables" means a setting
is missing, "DATA_DIR /data does not exist" means the mount is missing, and "/data is not
writable" means the storage folder isn't owned by uid 1000 (likewise `/data/meals.db` and
`/data/photos`, the database and photos folder in it). Fix it on the server, then deploy again.

To change a setting later, run `dokku config:set meals NAME='value'` on the server. Dokku restarts
the app with it. A setting the app newly requires, such as `RESEND_API_KEY`, must be set this way
before the version that needs it deploys, or that version won't start.

## Backups

Every night at 03:00 server time, Dokku runs `node scripts/backup.js`. It copies the database to
`/var/lib/dokku/data/storage/meals/backups/<date>/meals.db`, hard-links the recipe photos and item
images into `backups/<date>/photos/`, and keeps the newest 14 backups. A failed run leaves the
existing backups alone.

Before the app applies a new migration, it copies the database to
`backups/pre-migrate-<time>/meals.db`, `<time>` being when it started, in UTC, so a release can be
[rolled back](#rolling-back). The nightly job doesn't count or remove these copies, so they stay
until you remove them.

A hard link is the same file under a second name, so a photo that hasn't changed takes no extra
space, however many backups have it. The app never changes a photo file (a new photo gets a new
name), so a replaced or deleted photo stays in the older backups.

Dokku sends the job's output only to the cron email address, not to `dokku logs`. Check the
Admin page instead: it shows the date of the newest complete backup and how many days old it is,
so a date that stops moving means backups are failing. Once the newest backup is older than
yesterday, Admin warns that backups may have stopped.

The backups are on the same disk as the database, so they don't survive losing the server.

To restore one, on the server:

```sh
dokku ps:stop meals
cd /var/lib/dokku/data/storage/meals
# Remove the old write-ahead files first, or SQLite would apply them to the restored copy.
rm -f meals.db-wal meals.db-shm
cp backups/2026-10-03/meals.db meals.db
# Photos still in place are the backup's own files (hard links), and cp won't copy a file onto
# itself, so it removes each one first.
cp -a --remove-destination backups/2026-10-03/photos/. photos/
chown 1000:1000 meals.db
chown -R 1000:1000 photos
dokku ps:start meals
```

If a `chown` is missed, the app doesn't start, and its error says which file "is not writable".

Photos added since that backup stay in `photos/`, and nothing uses them. Backups made before
recipes had photos have no `photos` folder, so skip the two photos lines for those.

## Rolling back

Going back to older code doesn't take the database back with it. Migrations only run forward:
deploying an older image, or reverting a change in `main`, even one that added a migration, leaves
every migration that has already run in the database. Only restoring a copy made before a migration
undoes it. New migrations must keep the release before them working while a deploy switches over
([AGENTS.md](AGENTS.md#database)), but that doesn't make going back safe: by then the newer release
may have saved data the older one can't handle, and releases further back have no such promise. So
whether the older version can run on the database as it is now is a separate question, which the
steps below answer.

Each image is tagged with its full commit hash, so going back to an older version means deploying
its image again. First check whether a migration landed since that version: in a clone of this
repo, list the changes to `drizzle/` from its commit to the one running now.

```sh
git log --oneline <older commit>..<running commit> -- drizzle
```

If that lists nothing, deploy the older image on the server, and nothing is lost:

```sh
dokku git:from-image meals ghcr.io/bboyer4806/meals:<older commit>
```

If it lists a migration, the database has changed in ways the older version doesn't expect.
Restore the first `pre-migrate` copy made after the older version deployed (see
[Backups](#backups)), then deploy the older image:

```sh
dokku ps:stop meals
cd /var/lib/dokku/data/storage/meals
# Remove the old write-ahead files first, or SQLite would apply them to the restored copy.
rm -f meals.db-wal meals.db-shm
cp backups/pre-migrate-2026-11-08T17-56-09Z/meals.db meals.db
chown 1000:1000 meals.db
# Starts the older version on the restored copy. Don't start the app before this: the newer
# version would apply its migrations again.
dokku git:from-image meals ghcr.io/bboyer4806/meals:<older commit>
```

Every change made since that copy is lost. Photos stay as they are: one added since is unused, and
one replaced or removed since doesn't come back, so its recipe or item shows no photo.

Either way, `main` still has the newer commits, and the next push to `main` deploys them, so
revert or fix the change there first. Migrations still in `main` apply again to the restored copy
when it deploys.

## Changing the database

Follow the Database section of [AGENTS.md](AGENTS.md#database), and commit the new and changed
files in `drizzle/` and `drizzle/meta/`. That includes the journal, `drizzle/meta/_journal.json`:
the app applies only the migrations it lists.
