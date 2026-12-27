# Supabase connection

The standalone app includes the public project URL and publishable key from `src/cloud-config.js`. Both tables, their owner policies, and all three order functions were verified in the hosted database. [Order Copy Karandighi Milan Sangha dashboard](https://supabase.com/dashboard/project/ochwzxyqsbbsshrqoxvo)

The cloud database remains Supabase's managed `postgres` database; the requested name is the project display name.

## Installed tables

| Table | Contents |
| --- | --- |
| `public.cif_orders` | Owner, order ID/date, duplicate fingerprint, save timestamps, trash/purge state |
| `public.cif_order_rows` | Order and row position, SHG name, bank, IFSC, account number as text, exact numeric amount |

Supabase Authentication supplies `auth.users`. No separate password table is created. Drafts stay on the device and are not sent after every keystroke.

Every app table has RLS enabled and policies restricting access to `auth.uid() = owner_id`. Anonymous access is revoked. RPC functions use `SECURITY INVOKER` and save the order header and SHG rows in one transaction. Never put a service-role key or a database password in the app.

## First sign-in

1. In **Authentication → Users**, invite the email address that will own the orders. Supabase dashboard accounts and app sign-ins are separate. The app sends sign-in links to existing app users.
2. Start the preview on this computer. Open the invitation here, or use **Cloud account → Email a sign-in link** once the account exists. The project's Site URL and allowed redirect both point to `http://127.0.0.1:4173/`.
3. For phone access, serve `index.html` at an HTTPS address the phone can open. Set that address as the Auth Site URL and add the exact app URL to the allowed redirects. Use the same app account on both devices to access its orders.
4. To copy existing records into the cloud, select **Upload this device's orders** and confirm the destination. The device keeps its local originals.

## Hosted verification

The database reports row-level security enabled on both tables. The authenticated role can read them under the owner policies and execute the three order functions with caller privileges. Requests using only the app's publishable key returned a table-permission denial for both tables. The Supabase Security Advisor reported zero errors and zero warnings.

At verification, the project had zero app users. An end-to-end signed-in save and cross-device sync still require the first app account. Keep `schema.sql` as the initial schema for a fresh database. Future changes to this project should use incremental migrations.

## Synchronization

Signed-in saves, trash moves, restores, and purges enter a persistent account-specific queue. It retries when the device reconnects, returns to the app, or uses **Sync now**. Cloud status distinguishes a successful sync from a local save. Device-only data and different cloud accounts use separate caches. Signing out leaves the account's unsynced queue stored for its next sign-in.

Purging removes the bank-detail rows but retains a minimal header tombstone so an offline device cannot recreate the same purged order ID. Trash expiry cleanup runs when the app is active; unattended server cleanup would require a scheduled database job.

## Local verification already completed

`npm test` executes the actual SQL in a local PostgreSQL-compatible engine (PGlite). It verifies atomic rollback, exact decimals, leading zeroes, duplicate prevention, RLS isolation, blocked anonymous access, trash recovery, and removal of bank details on purge. These are local checks; they do not prove a hosted project has been connected.

SDK and build dependencies are version-pinned in `package.json` and `package-lock.json`. `npm ci && npm run build` bundles the SDK into the standalone HTML, so the app has no runtime CDN requirement. Cloud operations still need an internet connection.
