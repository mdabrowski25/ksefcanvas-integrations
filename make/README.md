# KSeF Canvas for Make

A Make (make.com) custom app for KSeF Canvas: issue Polish e-invoices in KSeF from Make scenarios. It is a thin client of
the KSeF Canvas public API v1 and follows [../docs/DESIGN.md](../docs/DESIGN.md) (feature set, labels, fields, rules) and
the contract [../docs/openapi-v1.json](../docs/openapi-v1.json).

## What the app does

| Component | Key | Label | API call |
| --- | --- | --- | --- |
| Connection | `ksefcanvas` | KSeF Canvas | `GET /v1/key` (API Key + Environment: Production or Test) |
| Instant trigger | `invoiceAccepted` | Invoice Accepted in KSeF | webhook `invoice.accepted`, then `GET /v1/issues/{id}` |
| Instant trigger | `invoiceRejected` | Invoice Rejected by KSeF | webhook `invoice.rejected`, then `GET /v1/issues/{id}` |
| Action | `createDraft` | Create Draft | `POST /v1/drafts` |
| Action | `updateDraft` | Update Draft | `GET`, then `PUT /v1/drafts/{id}` (see below) |
| Action | `getDraft` | Get Draft | `GET /v1/drafts/{id}` |
| Action | `validateDraft` | Validate Draft | `POST /v1/drafts/{id}/validate` |
| Action | `previewDraft` | Preview Draft PDF | `POST /v1/drafts/{id}/preview` (file) |
| Action | `issueDraft` | Issue Invoice in KSeF | `POST /v1/drafts/{id}/issue` (see below) |
| Action | `getIssue` | Get Issue Status | `GET /v1/issues/{id}` |
| Action | `downloadDocument` | Download Invoice Document | `GET /v1/issues/{id}/pdf`, `/xml` or `/upo` (file) |
| Action | `createClient` | Create Client | `POST /v1/clients` |
| Action | `updateClient` | Update Client | `GET`, then `PUT /v1/clients/{id}` (see below) |
| Action | `getArchivedInvoice` | Get Invoice from KSeF Archive | `GET /v1/archive/invoices/{id}` |
| Action | `downloadArchivedDocument` | Download Document from KSeF Archive | `GET /v1/archive/invoices/{id}/pdf` or `/xml` (file) |
| Search | `findArchivedInvoice` | Find Invoice in KSeF Archive | `GET /v1/archive/invoices` |
| Search | `findClient` | Find Client | `GET /v1/clients?q=` |
| Search | `findProduct` | Find Product | `GET /v1/products?q=` |
| Search | `listDrafts` | List Drafts | `GET /v1/drafts` |
| Search | `listIssues` | List Issued Invoices | `GET /v1/issues` |
| Universal | `makeApiCall` | Make an API Call | any path relative to the API host |
| RPC | `listDraftOptions`, `listIssueOptions`, `listClientOptions` | | `GET /v1/drafts`, `GET /v1/issues`, `GET /v1/clients` (the Draft ID, Issue ID and Client ID dropdowns) |
| Webhooks | `invoiceAccepted`, `invoiceRejected` | | attach `POST /v1/webhooks`, detach `DELETE /v1/webhooks/{id}` |

- **Base**: the host comes from the connection's environment (`live` → `https://api.ksefcanvas.pl`, `test` →
  `https://staging-api.ksefcanvas.pl`), the key goes in `Authorization: Bearer`, and the header is masked in Make's logs. `Accept`
  includes JSON also for downloads, because the API writes its error body only when the request accepts JSON.
- **Errors**: every module turns the API's `application/problem+json` into one message: an English summary chosen by
  `code`, then the API's Polish `detail`, the 422 `errors[]` as `field: message`, the `code` and `traceId`. A 403
  `insufficient_scope` names the scope the module needs; a 429 says `Retry-After`. No generic error type is set, so Make
  keeps treating 429 as a rate-limit error and 5xx as a connection error.
- **Triggers**: each trigger has its own dedicated webhook. Creating the webhook in Make registers its URL with
  `POST /v1/webhooks` (only the trigger's event) and stores the returned `id`, `secret` and API host; deleting it lists
  the firm's API webhooks and calls `DELETE /v1/webhooks/{id}` only if it still exists (a webhook already removed in
  KSeF Canvas counts as gone). The webhook drops `ping` and every other event type. Each delivery becomes one bundle with
  the event fields (`eventId`, `eventType`, `livemode`, `createdAt`, `issueId`, `draftId`, `invoiceNumber`, `state`,
  `ksefNumber`, `rejection`) and the full issue from `GET /v1/issues/{issueId}` under `issue`.
- **Issue Invoice in KSeF**: without a Draft Version it reads the draft first. If the draft is already issued (`Queued`,
  `Submitting`, `Processing`, `Accepted`, `ManualReview`, `OutsideKsef`) it does not issue again: it finds the draft's issue in
  `GET /v1/issues` (up to 5 pages of 100) and returns `{issueId, draftId, state, replay: true, alreadyIssued: true}`.
  Otherwise it sends `{"version"}` with `Idempotency-Key: <draftId>:<version>` (or the advanced Idempotency Key). In a
  scenario, map **Version** from Create Draft into **Draft Version**: a retried run then sends the same key and gets the
  first result back (`replay: true`).
- **Create Draft**: Input Mode "Fields" (the DESIGN fields, in DESIGN order) or "Draft Data (JSON)" (sent as `data`
  unchanged). Only filled fields are sent; NIP spaces and dashes are removed; Net Unit Price is sent as
  `netUnitPriceGrosz = round(value × 100)`; dates use Make's date picker and are sent as `YYYY-MM-DD` in Polish time.
- **Update Draft** and **Update Client**: the API replaces the whole record and clears what is left out, so both read the record
  first, put the filled fields over it and send it back with the version read (or the version given: map it from an earlier
  step to have the API refuse the update when someone changed the record in between). An empty field keeps its saved value; in
  Draft Data (JSON) `null` clears a field. New line items replace all saved lines; if a saved line has a detail the fields
  cannot carry (for example a GTU code), the module stops and names it. Rules: `../docs/DESIGN.md`, "Update draft".
- **KSeF archive**: KSeF Canvas's read-only copy of the firm's invoices in KSeF, sales and purchases, also those issued in
  another program. It is filled in the background, so a new invoice can appear with a delay. `invoiceId` is not an issue ID.
- **Files**: Preview Draft PDF, Download Invoice Document and Download Document from KSeF Archive return Make files
  (`fileName` + `data`), named `FV_2026_11_0042.pdf`, `FV_2026_11_0042.xml`, `UPO-FV_2026_11_0042.xml` and
  `draft-preview-<draftId>.pdf`; archived documents are named after the KSeF number.

Seven small custom IML functions (`src/functions/`) do what IML expressions cannot: `ksefErrorMessage`, `ksefDraftData`,
`ksefDraftUpdate`, `ksefClientField`, `ksefFileName`, `ksefFindIssue` and `ksefExistingIssueId`. Each has a Make test file (`*.test.js`, Make's
"Run IML test" format), which `npm test` also runs.

### Webhook signatures are not verified

KSeF Canvas signs every delivery (`KsefCanvas-Signature: t=…,v1=HMAC-SHA256(secret, "<t>.<raw body>")`). Make's IML has
the primitive (`sha256(text, encoding, key)` returns an HMAC), but a custom-app webhook receives the delivery already
parsed into `body`: Make documents no access to the raw request bytes, and does not list the values stored by attach
(`webhook.*`, where the secret is kept) among the variables of the webhook's incoming-data step. Re-serialising the
parsed JSON does not reproduce the signed bytes (escaping of Polish characters, number formatting), so a check would
drop genuine events. The app therefore does **not** check the signature. What protects the triggers:

- the dedicated webhook URL is unguessable and known only to Make and KSeF Canvas;
- the trigger re-reads the issue with the connection's key (`GET /v1/issues/{issueId}`), so `issue.*` comes from the
  API, not from the delivery; a forged delivery with an unknown issue ID fails with 404 instead of starting the
  scenario with invented data. Map `issue.state`, `issue.ksefNumber` and `issue.rejection` when it matters.

The secret is still stored with the webhook, as DESIGN asks, so a future Make capability can use it.

## Format: Make Apps Editor local project (`makecomapp.json`)

The app is kept in the **local project format of the Make Apps Editor** ([integromat/vscode-apps-sdk](https://github.com/integromat/vscode-apps-sdk)):
one `makecomapp.json` lists the components and their code files, and every Make "code" (communication, parameters,
interface, …) is its own file. The files are exactly what Make stores, so the editor's JSON schemas apply to them (the
tests use those schemas), and `origins[].idMapping` records which remote component each local one is paired with.

Make has since marked the VS Code extension as **deprecated** ("only to maintain existing apps") and recommends the web
editor, GitHub sync or an AI coding agent with `@makehq/sdk` for new apps. This repository keeps the file format and
deploys it with its own small script (`scripts/deploy.mjs`) that calls Make's documented
[SDK Apps API](https://developers.make.com/api-documentation/api-reference/sdk-apps), the API behind `@makehq/sdk` and
Make's CLI `@makehq/cli`. The CLI is not used for the deploy because version 1.4.0 cannot set four things this app
needs: a module's webhook (instant triggers) and action type (`crud`) at creation, a webhook's connection, and a
webhook's `update` section. The API accepts all four. Use the CLI for read-only checks (below).

Code files use the strict-JSON `*.iml.json` names. `.vscode/settings.json` keeps new components on `*.iml.json` if
`make/` is opened in VS Code.

```
make/
  src/                       the Make local project (deployed)
    makecomapp.json          components, code files, origins (target app in Make) and pairings
    README.md                app documentation shown in Make
    general/base.iml.json    Base
    connections/ksefcanvas/  connection (API Key, Environment)
    webhooks/<id>/           communication (incoming data), params, attach, detach, update, required-scope
    modules/<id>/            communication, static-params, mappable-params, interface, samples, scope
    modules/groups.json      module groups
    rpcs/<id>/               communication, params
    functions/<id>/          code.js, test.js (custom IML functions)
  scripts/deploy.mjs         dry-run-first deploy through the Make SDK Apps API
  scripts/lib/               project loader, deploy plan, API client
  test/                      offline checks (npm test); test/editor-schemas = Make's editor schemas (MIT, Celonis)
```

## Create the app in Make (once)

1. In Make, open **Custom Apps** → **+ Create app**: Name `ksef-canvas` (lowercase, unique; Make shows the final app
   name), Label `KSeF Canvas`, a short description, Theme `#0f6d42` (the brand accent in `packages/brand/mark.json` of
   the main repository), Language English. Upload a 512 × 512 PNG logo: the mark in black on a transparent
   background, which Make shows in white on the theme colour.
   **Ask Make support to enable custom IML functions for the app** ([helpdesk](https://www.make.com/en/ticket)). They
   are off by default ([IML functions](https://developers.make.com/custom-apps-documentation/app-components/iml-functions)),
   and this app needs its seven functions (`src/functions/`) for the draft and client data, error messages, file names
   and the already-issued lookup. Until they are enabled, the deploy stops at the first function with a message saying so.
2. Create a Make API token: profile → **API access** → **+ Add token**, scopes `sdk-apps:read` and `sdk-apps:write`.
   It is shown once. Keep it in a password manager or vault, never in this repository.
3. In `src/makecomapp.json`, replace the three `-FILL-ME-` values in `origins[0]`: `label` (for example
   `KSeF Canvas`), `baseUrl` = your Make zone's API URL (`https://eu1.make.com/api`, `https://eu2.make.com/api`, …) and
   `appId` = the app name from step 1. `appVersion` stays `1`. `apikeyFile` is not used by the deploy script. To keep a
   separate test app in Make, add a second origin and deploy with `--origin=2`.

## Deploy and update

Run `npm ci` and `npm test` in `make/` first.

```bash
npm run deploy                                       # dry run: checks the project and prints the plan (no network)
MAKE_API_TOKEN=… npm run deploy -- --apply           # deploys to origins[0]
MAKE_API_TOKEN=… npm run deploy -- --apply --origin=2
```

The token is read only from `MAKE_API_TOKEN` and sent only in the `Authorization: Token …` header. What the deploy does,
in order:

1. Checks that the app exists in the zone (`GET /sdk/apps/{app}/{version}`).
2. **Connection**: creates it (type `basic`) if it is not paired yet, then sets `api` and `parameters`.
3. **Functions**: creates each one, then sets its code and test.
4. **RPCs**: creates each one with the connection, then sets `api` and `parameters`.
5. **Webhooks**: creates each one (type `web`) with the connection, then sets `api`, `parameters`, `attach`, `detach`,
   `update` and `scope`.
6. **Modules**: creates each one with its type (action 4, search 9, instant trigger 10, universal 12), connection,
   webhook (instant triggers) and action type, then sets `api`, `parameters` (static), `expect` (mappable),
   `interface`, `samples` and `scope`.
7. **App**: sets the Base, the module groups and the readme.

Every component it creates is written to `src/makecomapp.json` (`origins[].idMapping`) at once, so a run that stops
half-way continues where it stopped. Make names connections and webhooks itself (for example `ksef-canvas2`); if Make
already has an unpaired connection or webhook with the same label, the deploy stops and asks you to pair it by hand
instead of creating a duplicate. Functions, RPCs and modules keep their local names, and a remote one with the same name
is paired instead of created. On later runs, paired components are updated in place. A module's type, webhook and
action type cannot be changed through the API after creation: the deploy prints a "Check:" line if they differ, and
you change them in Make's web editor.

After any deploy, **commit `src/makecomapp.json`**. Then, in Make, open each custom IML function and run its test.

Read-only checks with Make's CLI (log in with `npx @makehq/cli@1.4.0 login`, or set `MAKE_API_KEY` and `MAKE_ZONE`):

```bash
npx @makehq/cli@1.4.0 sdk-modules list --app-name <app> --app-version 1
npx @makehq/cli@1.4.0 sdk-webhooks list --app-name <app>
npx @makehq/cli@1.4.0 sdk-modules get-section --app-name <app> --app-version 1 --module-name issueDraft --section api
```

## Test against the KSeF Canvas test environment

1. In the KSeF Canvas test app (`https://staging-app.ksefcanvas.pl`), as the firm owner, create a key under
   **Integracje → API** (it starts with `kc_test_`) with the scopes `invoices:read`, `drafts:write`, `invoices:issue`,
   `clients:write`, `archive:read` and `webhooks:write`. Test invoices go to KSeF Test and have no legal effect.
2. In a Make scenario, add any KSeF Canvas module, create a connection with that key and Environment **Test (KSeF
   Test, no legal effect)**. The connection is named `<firm name> (<NIP>)`. A `kc_test_` key with Environment
   Production fails with `api_key_environment_mismatch`.
3. Actions: run **Create Draft** (Fields mode, one line item) → **Validate Draft** → **Preview Draft PDF** → **Issue
   Invoice in KSeF** (map the draft ID and Version from Create Draft) → **Get Issue Status** → **Download Invoice
   Document** (PDF, XML, UPO once `Accepted`). Re-run the issue step with the same inputs: it returns `replay: true`.
   Run it again without a version: it returns `alreadyIssued: true` and no second invoice. Also run **Create Draft** in
   Draft Data (JSON) mode, the searches (Limit above 100 to see pagination), **Make an API Call** with `/v1/key`, and a
   failing call (for example Validate Draft on a draft with no lines, or a key without `invoices:issue`) to see the
   error text.
   Then **Update Draft** with one changed field on a draft edited in the app (check in the app that nothing else changed),
   **Create Client** and **Update Client** (a second client with the same NIP must fail with `duplicate_nip`), and **Find
   Invoice in KSeF Archive** → **Get Invoice from KSeF Archive** → **Download Document from KSeF Archive** (PDF and XML).
4. Triggers: add **Invoice Accepted in KSeF**, click **Create a webhook**, pick the connection and save. KSeF Canvas
   now lists a webhook "added by a key" next to the keys. Turn the scenario on (or **Run once**) and issue a test invoice;
   the bundle arrives when KSeF Test accepts it. **Wyślij test** (ping) in KSeF Canvas must not start the scenario.
   Delete the webhook in Make (**Webhooks**): it disappears from KSeF Canvas. Repeat with **Invoice Rejected by KSeF**
   (an invoice KSeF Test rejects). A firm has at most 3 webhook addresses in total; a fourth fails with
   `webhook_limit_reached`.

## Offline checks: `npm test`

`npm ci && npm test` (Node 22 or later, one pinned dev dependency, `ajv@8.17.1`, for Make's editor schemas). Nothing
calls Make or KSeF Canvas. The checks:

- every JSON file parses; `makecomapp.json` passes the extension's `makecomapp.schema.json`; every code file passes the
  Make editor schema for its code type (Base, api, parameters, scope, samples, groups); file names follow the editor
  layout and no file is orphaned;
- every request's method, path, query parameters, headers and body fields exist in `../docs/openapi-v1.json`, list
  calls use `pageSize` ≤ 100 and page to the end, downloads parse `200` as binary;
- the app matches `../docs/DESIGN.md`: module keys, labels and calls; trigger events and outputs; connection fields,
  options and help text; every Create Draft field and label, the same fields without defaults in Update Draft; the client
  fields and archive filters; payment methods, VAT rates and document types in order; the issue rules (read version,
  already-issued lookup, idempotency key);
- Update Draft gives the results listed in `../docs/draft-update-cases.json`, the cases shared with n8n and Zapier;
- every `rpc://` and custom function reference resolves; the functions' Make test files pass, prices convert to whole
  grosz for every cent value, and Polish dates agree with and without time zone data;
- no keys, webhook secrets or tokens in the files; the key is a password field and only sent as `Authorization`, which
  every request masks in logs; absolute URLs point only to the two KSeF Canvas hosts;
- the deploy script is a dry run by default and refuses `--apply` without a token or with placeholders.

The IML itself is not executed (Make's IML engine is not published), so the first test run in Make is the real check.

## Publishing: private, public, approved

- **Private** (after the first deploy): usable by the owner and in the owner's Make organization.
- **Public** (invite link): anyone with the link can install it. Publishing cannot be undone: the app cannot be made
  private or deleted, and its modules, webhooks, connections, RPCs and functions cannot be deleted afterwards (only
  relabelled and hidden). Remove anything temporary before publishing.
- **Approved** (listed for every Make user): request Make's app review. Make's prerequisites
  ([app review prerequisites](https://developers.make.com/custom-apps-documentation/app-review/prerequisites)) include:
  a service Make does not already integrate; a connection that asks only for what is needed and fails on wrong
  credentials; sanitised logs and error handling in Base and connection; a universal module; correct labels,
  descriptions and interfaces; `limit` and pagination on searches and RPCs; and **test scenarios that use every module**
  (related modules chained, searches at the end of separate routes with logs showing pagination, a separate scenario
  that produces an error), run right before the request, with no personal data in scenarios or logs. Reviewers also need
  the API documentation link (`https://api.ksefcanvas.pl/v1/openapi.json`) and access to a KSeF Canvas test firm with a
  `kc_test_` key. After approval, every change (new components, code, logo, theme) goes through Make's change review.

## Not confirmed about Make (check in the first test)

- That modules and the instant trigger's single request inherit Base (the docs say modules and RPCs do). Attach,
  detach and the connection do not rely on it: they carry the full URL, the key and their own error messages.
- That the instant trigger's request may use a relative URL and `payload.*` as documented for instant triggers.
- That a request's `condition` object with `default` (used by Issue Invoice in KSeF to return the existing issue) can
  call a custom IML function, and that a function's thrown error becomes the module's error message.
- How Make's automatic response parsing treats `application/problem+json`; `ksefErrorMessage` accepts both a parsed
  object and text, and the connection and attach force JSON parsing.
- That a whole response kept in `temp` (`temp.draft`, `temp.client`) reaches the next request unchanged, and that a `null`
  returned by a custom function is sent as `null` in the JSON body (the API also accepts the field left out).
- What answer Make gives KSeF Canvas for a delivery its condition drops (`ping`); Make's default is a 2xx `Accepted`.
- Whether detach can complete when the key was revoked meanwhile: the API then answers 401 and Make reports the error;
  remove the webhook in KSeF Canvas by hand.
- The deploy script's request details that Make documents only partly: the webhook type value `web` (Make's API
  reference does not list the types), the response of webhook creation (the reference shows a `name`, `@makehq/sdk`
  types do not; the script then finds the new webhook by label), and that `PUT …/webhooks/{name}/update` is accepted
  (the API reference lists `update`, `@makehq/sdk` does not). A failure stops the deploy with Make's message.
