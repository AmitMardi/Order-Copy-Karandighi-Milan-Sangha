# Supabase connection

The standalone app includes the public project URL and publishable key from `src/cloud-config.js`. Both tables, their owner policies, and all three order functions were verified in the hosted database. [Order Copy Karandighi Milan Sangha dashboard](https://supabase.com/dashboard/project/ochwzxyqsbbsshrqoxvo)

The cloud database remains Supabase's managed `postgres` database; the requested name is the project display name.

## Installed tables

| Table | Contents |
| --- | --- |
| `public.cif_orders` | Owner, order ID/date, duplicate fingerprint, save timestamps, trash/purge state |
| `public.cif_order_rows` | Order and row position, SHG name, bank, IFSC, account number as text, exact numeric amount |

Supabase Authentication supplies `auth.users`. No separate password table is created. Drafts stay on the device and are not sent after every keystroke.

Every app table has RLS enabled and policies restricting access to `auth.uid() = owner_id`. Guests sign in through Supabase Auth and receive their own authenticated user ID. The unauthenticated `anon` role has no access. RPC functions use `SECURITY INVOKER` and save the order header and SHG rows in one transaction. Never put a service-role key or a database password in the app.

## Production access

The project has **Allow anonymous sign-ins** enabled under **Authentication → Sign In / Providers**. Its Site URL and production redirect are `https://order-copy-karandighi-milan-sangha.vercel.app/`. The local redirect `http://127.0.0.1:4173/` is also allowed.

The configured production origin starts a private guest session when the browser first has orders to upload. The first batch includes valid existing orders and unexpired trash. Incomplete records stay on the device for correction. Clearing browser data can remove access to the guest account. Export a backup first.

For shared access across your devices, use an invited email account. Open the sync indicator and select **Sign in with an invited email**. After signing in, **Upload this device’s orders** copies selected browser data into that separate account after confirmation.

## Hosted verification

The database reports row-level security enabled on both tables. The authenticated role can read them under the owner policies and execute the three order functions with caller privileges. Requests using only the app's publishable key returned a table-permission denial for both tables. The Supabase Security Advisor reported zero errors and zero warnings.

A live guest session successfully saved a synthetic order, loaded its rows after session restoration, updated the amount and moved the order to trash and back. The test order was removed. Keep `schema.sql` as the initial schema for a fresh database. Future changes to this project should use incremental migrations.

## Synchronization

Saves, trash moves, restores, and purges enter a persistent queue for the active account. Failed uploads retry automatically while the page is open, on reconnect, when returning to the app, or via **Sync now**. Guest orders use the browser's original device cache. Invited accounts use separate caches and queues.

Purging removes the bank-detail rows but retains a minimal header tombstone so an offline device cannot recreate the same purged order ID. Trash expiry cleanup runs when the app is active; unattended server cleanup would require a scheduled database job.

## Local verification already completed

`npm test` executes the actual SQL in a local PostgreSQL-compatible engine (PGlite). It verifies atomic rollback, exact decimals, leading zeroes, duplicate prevention, RLS isolation, blocked anonymous access, trash recovery, and removal of bank details on purge. These are local checks; they do not prove a hosted project has been connected.

SDK and build dependencies are version-pinned in `package.json` and `package-lock.json`. `npm ci && npm run build` bundles the SDK into the standalone HTML, so the app has no runtime CDN requirement. Cloud operations still need an internet connection.
