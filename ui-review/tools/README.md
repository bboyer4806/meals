# UI review mockup tools

The scripts that made the before and after images in `ui-review/` and its `index.html`. The
mockups edit the live page in the browser; nothing in the app is changed. They expect this folder
at `/tmp/uitools`, the app at `/home/user/meals` and Playwright where the Claude Code cloud image
installs it (`pw.mjs`). Use Node 26.

1. Copy this folder to `/tmp/uitools`, then in the app run `npm ci --ignore-scripts`, `npm run build`
   and `mkdir -p /tmp/uidata`.
2. Start the build with the server clock at Fri 2026-12-11 5:30 PM Chicago (the settings are
   placeholders; nothing here signs in with Google or sends anything):

   ```sh
   FAKE_NOW=2026-12-11T23:30:00Z GOOGLE_CLIENT_ID=x GOOGLE_CLIENT_SECRET=x ADMIN_EMAIL=admin@example.com JIRA_URL=http://localhost:4174 JIRA_EMAIL=f@example.com JIRA_API_TOKEN=x RESEND_API_KEY=x COMMIT=ui-review DATA_DIR=/tmp/uidata node --import /tmp/uitools/shift-clock.mjs node_modules/vite/bin/vite.js preview --port 4173 --strictPort
   ```

3. Seed the household, in order: `node seed-users.mjs`, `node setup-household.mjs`, `node seed-data.mjs`.
4. Make one ticket's images: `node tickets/MEA-284.mjs`. `node recompose.mjs MEA-284` rebuilds a
   side-by-side image from its saved frames.
5. The review text is in `review.mjs`; `node build-report.mjs` writes `ui-review/index.html`.
6. `node jira-bodies.mjs [MEA-284 ...]` writes each ticket's Jira comment from `review.mjs` to `/tmp/jira-upload/<key>.html`, with
   the uploaded image ids it reads from `/tmp/jira-upload/ids.json`.
