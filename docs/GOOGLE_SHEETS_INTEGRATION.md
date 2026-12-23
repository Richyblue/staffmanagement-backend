# Google Sheets Integration — Backend Setup

This integration provides administrator-only Google OAuth connection, spreadsheet registration, column mapping, queued background synchronization, and row-level audit history. Run the web API and the dedicated Google Sheets worker as separate processes.

## Google Cloud setup

1. Create or select a Google Cloud project.
2. Enable the Google Sheets API.
3. Configure the OAuth consent screen and add the administrators who will test the integration.
4. Create an OAuth 2.0 Client ID for a Web application.
5. Add the exact backend callback URL below to the OAuth client's Authorized redirect URIs:

   `https://YOUR_BACKEND_HOST/api/v1/google-sheets/oauth/callback`

6. Keep the OAuth client secret private. Never add it to the React application's environment variables.

## Backend environment variables

Set these on the backend hosting provider:

```env
GOOGLE_CLIENT_ID=your-google-oauth-client-id
GOOGLE_CLIENT_SECRET=your-google-oauth-client-secret
GOOGLE_REDIRECT_URI=https://YOUR_BACKEND_HOST/api/v1/google-sheets/oauth/callback
GOOGLE_TOKEN_ENCRYPTION_KEY=BASE64_ENCODED_32_BYTE_KEY
FRONTEND_URL=https://staff-management-ebon.vercel.app
```

Generate the encryption key on a trusted machine:

```bash
openssl rand -base64 32
```

Store the generated key in the backend host's secret/environment settings. Do not commit it, send it in chat, or expose it to the frontend. Losing this key means previously stored refresh tokens cannot be decrypted and administrators must reconnect Google.

## API endpoints

All endpoints below require a valid administrator Bearer token, except the OAuth callback which validates its signed, short-lived OAuth state.

- `GET /api/v1/google-sheets/status` — connection and spreadsheet status.
- `GET /api/v1/google-sheets/oauth/start` — returns the Google authorization URL.
- `GET /api/v1/google-sheets/oauth/callback` — OAuth callback configured in Google Cloud.
- `DELETE /api/v1/google-sheets/connection` — revoke/disconnect and pause registered spreadsheets.
- `POST /api/v1/google-sheets/spreadsheets` — register a spreadsheet ID, worksheet name, and header row.
- `GET /api/v1/google-sheets/spreadsheets/:connectionId/mappings` — list mappings and permitted staff fields.
- `PUT /api/v1/google-sheets/spreadsheets/:connectionId/mappings` — replace mappings.
- `POST /api/v1/google-sheets/spreadsheets/:connectionId/sync` — record a sync job request.
- `GET /api/v1/google-sheets/spreadsheets/:connectionId/sync-jobs` — view recent sync jobs.
- `GET /api/v1/google-sheets/spreadsheets/:connectionId/sync-jobs/:jobId/logs` — view row-level outcomes for a job.

## Data protection and matching rules

- Spreadsheet rows must map a column to `employee_code`; this is the stable matching key.
- Only the explicitly allowlisted staff profile fields can be mapped.
- BVN, NIN, bank details, role, employment status, and other sensitive or privileged fields are not importable.
- Google refresh tokens are encrypted at rest using AES-256-GCM.
- OAuth state is signed and expires after 10 minutes.
- Disconnecting clears the stored refresh token and pauses the spreadsheet connections.

## Running the background worker

The API process only records jobs. A separate long-running worker process must run from the backend repository directory (the directory containing this `package.json`).

### Run locally on macOS, Windows, or Linux

Open Terminal (macOS/Linux) or PowerShell (Windows), change into the backend project folder, install dependencies, and run the preflight check:

```bash
cd /path/to/staffmanagement-backend
npm install
npm run worker:google-sheets:check
```

Replace `/path/to/staffmanagement-backend` with the actual folder where you cloned/downloaded the backend. Make sure that folder has the backend `.env` file with the same database and Google OAuth settings used by the API. If the preflight passes, start the worker:

```bash
npm run worker:google-sheets
```

Keep this terminal/process running. Stop it with Ctrl+C. This local process is suitable for development/testing; it will stop processing jobs when your computer is off or the terminal closes.

### Deploy on Render

Do not put this command in the frontend Vercel project or in the API service's normal web start command. Create a separate **Background Worker** service in Render:

1. Choose the same backend GitHub repository and the `development/security-foundation` branch while testing.
2. Set the Root Directory to the backend project root (leave blank if the repository itself is the backend root).
3. Set the Build Command to `npm install`.
4. Set the Start Command to `npm run worker:google-sheets:check && npm run worker:google-sheets`.
5. Copy the backend API's required environment variables into the worker service, including the same database connection values, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and the exact same `GOOGLE_TOKEN_ENCRYPTION_KEY`. Keep secrets in Render environment settings; never commit them.
6. Deploy the worker and confirm its logs show that it started and authenticated to the database.

The worker and API must use the same database. Keep at least one worker running. The worker polls the database for queued jobs; multiple worker instances use a conditional status claim to reduce duplicate processing. The preflight command checks required environment variables, encryption-key length, database connectivity and required tables. It does not alter the database.

Before the first import, make sure existing staff records have Employee IDs. If the employee-code backfill has not yet been run, take a database backup and run `npm run backfill:employee-codes` once from the backend project. Do not run it repeatedly as a routine sync step.

The worker refreshes the encrypted Google refresh token, reads the configured worksheet using the read-only Sheets scope, and processes at most 5,000 data rows per job. Employee ID is mandatory as a match key. Existing staff records only are updated; unmatched IDs are skipped and no staff records are created. Empty cells do not erase existing values. Employee ID itself is never changed. BVN, NIN, bank information, role, employment status and other non-allowlisted fields are not imported. Invalid row data is logged as a row failure. Date of birth accepts ISO `YYYY-MM-DD` or a Google Sheets serial date. Format phone-number columns as Plain text in Google Sheets so leading zeroes are preserved when the API reads raw cell values.

The worker uses `GOOGLE_SHEETS_WORKER_POLL_MS` (default 5000 milliseconds; supported range 1000–60000) to control how often it checks for jobs. Temporary Google API/network failures before row processing are retried up to three attempts with increasing delays. Jobs that have already begun row processing are not automatically replayed, avoiding duplicate audit entries and partial reprocessing. The worker handles SIGTERM/SIGINT by finishing the current job before shutting down. Monitor worker service logs and dashboard job status. A job remains queued while no worker is running. Jobs that remain in `processing` without a database update for 15 minutes are marked failed for administrator review; check the worker service before requesting a fresh sync.

## Deployment caution

The Sequelize models are registered with the existing model loader, which currently uses `sequelize.sync({ alter: true })`. Review a database backup and schema changes before deploying this branch to a production database. Do not run the employee-code backfill again unless it is required; the script only fills missing codes.

The worker is now implemented, but it has not yet been runtime-tested against a live Google OAuth account, a live spreadsheet, or the production database. Do not describe the integration as real-time: it uses queued polling, and it must be deployed and tested before it can update live staff data. Failed jobs and individual row failures are recorded for administrator review.
