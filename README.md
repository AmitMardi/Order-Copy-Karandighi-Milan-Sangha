# Karandighi Milan Sangha — CIF Orders

Open `index.html` for the complete app. It includes all styling and scripts, has no runtime CDN dependencies, and can be shared as a single file. The original V2 HTML was not changed.

The [live app](https://order-copy-karandighi-milan-sangha.vercel.app/) automatically syncs saved orders to **Order Copy Karandighi Milan Sangha** on Supabase. Reopen it in the same browser to upload existing orders. **Preview order** saves a new order. **Cloud synced** confirms the upload. A private guest account belongs to one browser profile. Clearing site data can remove access, so export a backup before changing browsers or devices. [Supabase setup and verification](supabase/SETUP.md)

For a local browser preview:

```sh
npm start
```

Visit http://127.0.0.1:4173. This preview is restricted to this computer; it is not a public or phone-accessible hosting URL. A downloaded standalone file works offline in a browser that permits local JavaScript. Loading a hosted copy initially requires a network connection.

## What changed

- Phone-first forms with 16px inputs, number/decimal keyboards, larger touch targets, safe-area spacing, and a fixed Preview action.
- Desktop editor with a live summary and CIF total.
- Readable order details on phones, plus scalable A4 pages generated from the same layout used by the PDF renderer.
- Original institution headings, memo format, order clauses, signature block, and maximum of three SHGs retained.
- Custom dates survive field changes, row changes, and reloads. The memo uses the selected year.
- Drafts save locally after edits, when the page is hidden, and when the page closes.
- Valid orders save on Preview. Repeated previews deduplicate by date and normalized contents, including after reloads.
- Inline validation for account numbers, IFSC codes, bank names, amounts, and dates. Leading account zeroes remain intact.
- Long document content flows to extra pages. History pages account for wrapped row heights.
- ASCII PDFs keep selectable vector text. Other scripts use a high-resolution browser-rendered PDF so Bengali and Unicode characters are not replaced with question marks. Font availability follows the device.
- Search, edit-as-copy, backup export/import, recoverable trash, and explicit confirmation before permanent deletion.
- Storage failures are shown rather than reported as a successful save. Malformed legacy source data is retained in `recoveryOriginal` in an exported backup for manual recovery.
- Browser print shortcuts prepare the current document and avoid printing a stale order when the current draft is invalid.

## Data and moving from V2

Data remains in browser storage under the original `karandighi.saved_orders` key. Legacy saved/trash records are recognized when available in the same browser storage context. File paths and different hosted origins can have separate storage; the preview cannot automatically read records from the original file's context. Existing records in a different browser/origin need a JSON backup with `savedOrders` and `trashedOrders` arrays. Import merges valid orders and keeps the current draft.

The backup contains account numbers and should be kept private. Drafts stay local. Automatic guest uploads run only on the configured production origin. Local previews and downloaded files support device storage. Invited email accounts can sign in on several devices and copy orders into that account from the cloud dialog.

Sample names and account numbers used for the preview are fictional.

## Maintenance and checks

Source files are in `src/`. Install the pinned dependencies before rebuilding from source:

```sh
npm ci
npm run build
npm test
```

The generated `index.html` needs no dependency installation. Automated tests cover calendar dates, financial input parsing, leading account zeroes, partial rows, deduplication, legacy records, escaping, pagination, PDF cross-reference offsets, database schema constraints, transactional rollback, and user access isolation. The generated portrait and landscape PDFs were also parsed with an independent PDF library.

Browser checks covered a 320px phone layout, a 390px phone layout, a desktop layout, inline validation, custom-date preservation, draft recovery after reloads, repeated previews, and PDF generation with no browser-console errors. A completed download event could not be observed in the in-app browser; PDF bytes and the browser's successful generation state were checked separately. Physical-phone and physical-printer checks remain device-dependent.

Screenshots: `preview-phone.jpg`, `preview-phone-editor.jpg`, `preview-desktop.jpg`, and `preview-a4.jpg`.
