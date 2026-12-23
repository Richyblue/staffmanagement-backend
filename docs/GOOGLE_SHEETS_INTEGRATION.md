# Google Sheets Integration — Backend Setup

This integration currently provides administrator-only Google OAuth connection, spreadsheet registration, column mapping, and sync-job recording. The background sync worker is a subsequent implementation step; queued jobs are not processed yet.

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

## Data protection and matching rules

- Spreadsheet rows must map a column to `employee_code`; this is the stable matching key.
- Only the explicitly allowlisted staff profile fields can be mapped.
- BVN, NIN, bank details, role, employment status, and other sensitive or privileged fields are not importable.
- Google refresh tokens are encrypted at rest using AES-256-GCM.
- OAuth state is signed and expires after 10 minutes.
- Disconnecting clears the stored refresh token and pauses the spreadsheet connections.

## Deployment caution

The Sequelize models are registered with the existing model loader, which currently uses `sequelize.sync({ alter: true })`. Review a database backup and schema changes before deploying this branch to a production database. Do not run the employee-code backfill again unless it is required; the script only fills missing codes.

The current sync endpoint records queued jobs only. Do not describe the integration as performing automatic or real-time imports until the sync worker, Google Sheets read operation, row validation, employee matching, audit logging, and retry handling have been implemented and tested.
