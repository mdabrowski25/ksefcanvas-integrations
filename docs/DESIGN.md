# KSeF Canvas for n8n, Make and Zapier: design

One feature set, three platforms. The Zapier and Make modules are in this repository, the n8n module in
[n8n-nodes-ksefcanvas](https://github.com/mdabrowski25/n8n-nodes-ksefcanvas), because n8n verifies only packages with a
repository of their own. Each module is a thin client of the KSeF Canvas public API v1. The API decides
everything (validation, numbering, KSeF readiness, limits); a module only maps fields, calls the API and shows its errors.
The contract is [openapi-v1.json](openapi-v1.json) (a copy of `GET https://api.ksefcanvas.pl/v1/openapi.json`).

## KSeF Canvas API v1 in short

- **Environments.** Production is `https://api.ksefcanvas.pl` (production KSeF, keys `kc_live_…`). Test is
  `https://staging-api.ksefcanvas.pl` (KSeF Test, keys `kc_test_…`; invoices there have no legal effect). A key works only in
  its own environment, so every connection asks for the environment and defaults to production.
- **Auth.** Send `Authorization: Bearer <key>`. The firm owner creates keys in KSeF Canvas under
  *Integracje → API*. A key belongs to exactly one firm. `GET /v1/key` is the connection test; it returns the
  firm's name and NIP, the environment and the key's scopes.
- **Scopes.** `invoices:read` (drafts, issues, documents, clients, products), `drafts:write` (create, update, validate,
  preview), `invoices:issue` (send to KSeF), `clients:write` (create and update saved clients), `archive:read` (the KSeF
  archive: every invoice of the firm in KSeF, sales and purchases), `webhooks:write` (register and remove webhooks, needed by
  the triggers together with `invoices:read`, which they use to add the invoice status). `invoices:issue`, `clients:write`
  and `archive:read` are never preselected in KSeF Canvas. A key keeps the scopes it was created with: a new scope needs a new
  key. A call outside the key's scopes gets `403 insufficient_scope`: say which scope is missing.
- **Errors.** `application/problem+json` with `status`, `title`, `detail` (Polish, human-readable), `code` (stable) and,
  for 422, `errors[]` of `{code, field, message}`. Show `detail` and `code` (and the `errors[]` messages) to the user.
  Branch on `code` only. 429 `rate_limited` comes with `Retry-After` in seconds.
- **Limits.** 120 requests a minute per key, 300 per firm, 30 issue calls a minute per firm.
- **Money and dates.** Amounts are integers in grosz (1 PLN = 100 grosz). Dates are `YYYY-MM-DD` in Polish time.
- **States.** An issue goes `Queued → Submitting → Processing → Accepted | Rejected | ManualReview`. `OutsideKsef` is also
  final: an invoice issued without KSeF during a total failure (awaria całkowita). Treat unknown states as not final.
- **Versions.** Drafts and clients carry a `version`. An update sends the version it read; when the record changed since, the
  API answers `409 resource_conflict` (draft) or `409 client_version_conflict` (client) and changes nothing.

## Common feature set

**Language.** The UI is in English on every platform: n8n verifies only English-language nodes, and Zapier and Make
review their directories in English. Keep Polish invoicing terms in parentheses in help texts where users know them
better (for example "Draft (szkic)", "Supply date (data dostawy lub wykonania usługi)"). Use the same names, order and
help texts on every platform. The API's own error `detail` is Polish: show it as it is, after an English summary.

### Connection (credentials)

| Field | Label | Notes |
| --- | --- | --- |
| apiKey | API Key | Secret. Help: "Create a key in KSeF Canvas under Integracje → API. Triggers need the webhooks:write and invoices:read scopes; issuing invoices needs invoices:issue; the KSeF archive needs archive:read; saving clients needs clients:write." |
| environment | Environment | `live` "Production" (default) → `https://api.ksefcanvas.pl`; `test` "Test (KSeF Test, no legal effect)" → `https://staging-api.ksefcanvas.pl` |

**Zapier exception.** Zapier publishes only integrations that use production endpoints, and needs every error message in
English. The Zapier app therefore has no Environment field (a private development version may set
`KSEFCANVAS_ENVIRONMENT=test`), and its errors show the English summary, `code`, the `errors[]` fields with their codes
and the trace id, without the Polish `detail`.

Test the connection with `GET /v1/key`. Where the platform shows a connection label, use `{firm.name} ({firm.nip})`.

### Triggers (instant, REST hooks)

| Key | Label | Event |
| --- | --- | --- |
| invoiceAccepted | Invoice Accepted in KSeF | `invoice.accepted` |
| invoiceRejected | Invoice Rejected by KSeF | `invoice.rejected` |

Zapier hides *Invoice Rejected by KSeF* from version 1.0.1 until a real rejection gives it a live run (`zapier/README.md`);
n8n and Make show it.

- **Subscribe** when the workflow starts listening:
  `POST /v1/webhooks {"url": "<platform hook URL>", "events": ["invoice.accepted"]}` returns 201
  `{id, url, events, enabled, disabledReason, createdAt, secret}`. Store `id` and `secret` with the subscription. The
  `secret` is returned only here.
- **Unsubscribe** when the workflow stops listening: `DELETE /v1/webhooks/{id}` returns 204. Treat a 404 as already gone.
- `GET /v1/webhooks` lists, and `GET /v1/webhooks/{id}` reads, only webhooks created through the API, without secrets.
- **Limit.** A firm has at most 3 webhook addresses in total, including the ones its owner added in the app. A fourth
  gets `409 webhook_limit_reached`. Show its `detail` and suggest removing unused webhooks in KSeF Canvas.
- **Address rules.** The URL must be `https://`, port 443, with a public host name (`422 invalid_webhook_url`
  otherwise). n8n behind plain http or on another port cannot receive events: say so in the error.
- **Delivery.** Each delivery is a `POST` with JSON
  `{"id":"evt_…","type":"invoice.accepted","createdAt":"…","livemode":true,"data":{"issueId","draftId","invoiceNumber","state","ksefNumber","rejection":{"code","message"}|null}}`
  and the headers `KsefCanvas-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`,
  `KsefCanvas-Event-Id` and `KsefCanvas-Event-Type`. Answer 2xx within 10 s. Failed deliveries are retried for about
  2 hours with the same event id.
- **Verify** the signature whenever the platform gives access to the raw body and headers: compute the HMAC over the raw
  bytes (not re-serialized JSON), compare in constant time, and reject timestamps more than 300 s from now. A delivery
  that fails verification must not start the workflow.
- **Ignore** `ping` (the owner's "Wyślij test" in the app) and any type the subscription did not ask for.
- **Output.** One item per event: the event's `data` fields plus `eventId`, `eventType`, `livemode`, `createdAt`, and the
  full issue from `GET /v1/issues/{issueId}` under `issue` when the platform can make that call. Sample data for the
  editor comes from `GET /v1/issues?pageSize=10`, filtered to the trigger's state (`Accepted` or `Rejected`).

### Actions

| Key | Label | Call |
| --- | --- | --- |
| createDraft | Create Draft | `POST /v1/drafts` |
| updateDraft | Update Draft | `PUT /v1/drafts/{id}` |
| getDraft | Get Draft | `GET /v1/drafts/{id}` |
| validateDraft | Validate Draft | `POST /v1/drafts/{id}/validate` |
| previewDraft | Preview Draft PDF | `POST /v1/drafts/{id}/preview` (binary PDF) |
| issueDraft | Issue Invoice in KSeF | `POST /v1/drafts/{id}/issue` |
| getIssue | Get Issue Status | `GET /v1/issues/{id}` |
| downloadDocument | Download Invoice Document | `GET /v1/issues/{id}/pdf`, `/xml` or `/upo` (binary) |
| createClient | Create Client | `POST /v1/clients` |
| updateClient | Update Client | `PUT /v1/clients/{id}` |
| getArchivedInvoice | Get Invoice from KSeF Archive | `GET /v1/archive/invoices/{id}` |
| downloadArchivedDocument | Download Document from KSeF Archive | `GET /v1/archive/invoices/{id}/pdf` or `/xml` (binary) |

Searches (where the platform has them) or list actions:

| Key | Label | Call |
| --- | --- | --- |
| findClient | Find Client | `GET /v1/clients?q=` (client = kontrahent) |
| findProduct | Find Product | `GET /v1/products?q=` |
| listDrafts | List Drafts | `GET /v1/drafts` |
| listIssues | List Issued Invoices | `GET /v1/issues` |
| findArchivedInvoice | Find Invoice in KSeF Archive | `GET /v1/archive/invoices` |

List endpoints are paged (`page`, `pageSize` ≤ 100, response `{items, page, pageSize, total}`), newest first.
Bug reports (`POST /v1/bug-reports`) are left out: they are for people and AI assistants, not for workflows.

#### Create draft fields

Everything is optional except the payment method and at least one line. Empty seller fields come from the firm's profile,
the dates default to today, the currency to PLN and the invoice number is assigned when the invoice is issued. Send only
fields the user filled in; never send `invoiceNumber`, the seller fields or `ksefOptionsJson` unless the user set them
(they are advanced options).

| Field | Label | Notes |
| --- | --- | --- |
| buyerName | Buyer Name | Buyer (nabywca) |
| buyerNip | Buyer NIP | 10 digits; strip spaces and dashes before sending |
| buyerAddress | Buyer Address | Street, postal code and city |
| issueDate | Issue Date | Data wystawienia, YYYY-MM-DD; default today |
| supplyDate | Supply Date | Data dostawy lub wykonania usługi, YYYY-MM-DD; default today |
| paymentMethod | Payment Method | Forma płatności. Required. Options below |
| paymentDate | Payment Due Date | Termin płatności, YYYY-MM-DD |
| bankAccount | Bank Account | For bank transfer; default the firm's account |
| currency | Currency | ISO 4217; default PLN |
| notes | Notes | Uwagi, printed on the invoice |
| lines[] | Line Items | Pozycje. At least one |
| lines[].name | Name | Product or service name |
| lines[].quantity | Quantity | Decimal, default 1 |
| lines[].unit | Unit | Default `szt.` |
| lines[].netUnitPrice | Net Unit Price | Decimal in the invoice currency, e.g. 123.45; send `netUnitPriceGrosz = round(value × 100)` |
| lines[].vatRate | VAT Rate | Options below; default 23 |
| lines[].discountPercent | Discount (%) | 0–100, default 0 |
| lines[].pkwiu | PKWiU | Optional classification code |

Also offer "Draft Data (JSON)" as an advanced alternative: a JSON object sent as the API's `data` unchanged, for users who
need every field.

Payment methods (`paymentMethod`): Bank Transfer `Transfer` (default), Cash `Cash`, Card `Card`, Mobile Payment
`Mobile`, Credit `Credit`, Cheque `Cheque`, Voucher `Voucher`, Other `Other`.

VAT rates (`vatRate`): 23% `23`, 8% `8`, 5% `5`, 0% `0`, Exempt (zw) `-1`, Reverse Charge (oo) `-2`,
Outside Poland (np I) `-3`, Outside Poland, Art. 100 (np II) `-4`, 0% Intra-EU Supply (WDT) `-5`, 0% Export `-6`.

#### Update draft

The API replaces the whole draft (`PUT {"version", "data"}`) and clears what is left out, so a module that sent only the
filled fields would wipe the rest. Every module therefore works in three steps: read the draft (`GET /v1/drafts/{id}`, scope
`invoices:read`), put the filled fields over it, and send it back with the version it read (scope `drafts:write`).

- Inputs: draft id (required), draft version (optional), then the Create Draft fields, all optional here, or Draft Data (JSON).
  A field left empty keeps its saved value. Draft Data (JSON) lists only the API fields to change; `null` clears a field.
- With a version from an earlier step, send that one instead of the version just read, so the API refuses the update
  (`409 resource_conflict`) if someone changed the draft in between.
- With nothing filled in, fail without sending an update.
- Line items replace all saved lines.
- A draft edited in the app keeps more details in `ksefOptionsJson`, and some of them repeat or belong to the fields above. When
  the update does not send `ksefOptionsJson` itself, keep the saved options but:
  - a changed buyer NIP removes `parties.buyer` (contacts, EORI, tax ID type: they belong to the previous buyer); a changed buyer
    address removes `address`, `addressLine2`, `postalCode`, `city` and `gln` from it, because the invoice would otherwise carry
    the old address. The same goes for the seller fields and `parties.seller`;
  - a changed currency removes `currency` (the exchange rate of the previous currency);
  - a supply date sets `saleDateMode` to `date` when the draft has another mode, which would ignore it;
  - new line items remove `lineOptions`, which the API matches to lines by position. If a saved line has a detail the Line Items
    fields do not carry (anything besides `clientId`, `vatCode` and `pkwiu` that is not empty, `false` or 0, for example a GTU
    code) or the draft counts VAT from gross prices (`calculation` is `gross`), stop with an error that names the details instead
    of dropping them.
- The three implementations share the cases in [draft-update-cases.json](draft-update-cases.json).
- Drafts made from a Stripe sale or an order are changed only in the app (`409 stripe_sale_draft`, `409 order_draft`).

#### Issue

- Inputs: draft id (required), draft version (optional), idempotency key (optional, advanced).
- Without a version, read the draft first (`GET /v1/drafts/{id}`) and use its `version`.
- Send `{"version": <version>}` with the header `Idempotency-Key`. The default key is `<draftId>:<version>`, so a retry of
  the same step returns the first result (`replay: true`) instead of a second invoice. Allowed characters:
  `A-Za-z0-9._:-`, 1–64.
- Issuing assigns the invoice number and moves the draft's `version` on (for example 2 → 3), so a retry of a step that read
  the version would build a different key and get `409 resource_conflict`. Therefore, when no version was given and the
  draft read in the first step is already issued (`state` is `Queued`, `Submitting`, `Processing`, `Accepted`,
  `ManualReview` or `OutsideKsef`), do not call issue again: find its issue in `GET /v1/issues` (newest first, `pageSize=100`, up to 5
  pages, match `draftId`) and return it as `{issueId, draftId, state, replay: true, alreadyIssued: true}`. A `Rejected`
  draft may be fixed and issued again, so issue it normally.
- Response 202 `{issueId, draftId, state, replay}`. Issuing is asynchronous: the result in KSeF arrives through the triggers
  or `getIssue`.
- Help text: "Irreversible: an invoice accepted by KSeF cannot be withdrawn, only corrected with a correction invoice
  (faktura korygująca). The key needs the invoices:issue scope."

#### Client fields

| Field | Label | Notes |
| --- | --- | --- |
| name | Name | Client (kontrahent) name. Required to create |
| nip | NIP | 10 digits; strip spaces and dashes before sending. Required to create |
| address | Address | Street and number |
| postalCode | Postal Code | For example 00-001 |
| city | City | City |
| countryCode | Country Code | Two letters; default PL |

- **Create.** `POST /v1/clients` with the filled fields (scope `clients:write`). A NIP already saved gets `409 duplicate_nip`,
  whose `detail` names the saved client.
- **Update.** Inputs: client id (required), client version (optional), then the fields above. The API replaces every field
  (`PUT {"version", …}`) and clears what is left out, so read the client first (`GET /v1/clients/{id}`, scope `invoices:read`),
  put the filled fields over it, keep the rest, `detailsJson` included, and send the version read, or the version given. A field
  left empty keeps its saved value. With nothing filled in, fail without sending an update.
- The API never deletes a client; that stays in the app.

#### KSeF archive

The archive is KSeF Canvas's copy of the firm's invoices in KSeF: sales and purchases, also those issued in another program.
It is filled by a synchronization in the background, so a new invoice can appear with a delay. Everything here is read-only and
needs the scope `archive:read`.

| Field | Label | Notes |
| --- | --- | --- |
| direction | Direction | Sales (sprzedaż) `sales` (default) or Purchases (zakupy) `purchases` |
| q | Search | Part of the other party's name, a NIP, an invoice number or a KSeF number |
| ksefNumber | KSeF Number | The exact KSeF number |
| issueDateFrom | Issue Date From | Data wystawienia, YYYY-MM-DD, inclusive |
| issueDateTo | Issue Date To | Data wystawienia, YYYY-MM-DD, inclusive |

- An archived invoice has its own `invoiceId`; it is not an issue id. Invoices issued through KSeF Canvas also carry `issueId`.
- Files: Invoice PDF `pdf` (made by KSeF Canvas from the XML, with the QR code) and Invoice XML `xml` (as KSeF keeps it). There
  is no UPO here. Name them `<ksefNumber>.pdf` and `<ksefNumber>.xml`.
- `404 document_not_ready` here means that the archive has not downloaded the invoice yet: try again later.
  `409 ksef_visualization_unsupported` means that this kind of document has no PDF: use the XML.

#### Documents

`documentType`: Invoice PDF `pdf` (with the KSeF number and QR code), Invoice XML `xml` (FA(3) sent to KSeF), UPO `upo`
(KSeF's official receipt, urzędowe poświadczenie odbioru). Ready once KSeF accepted the invoice; before that
`404 document_not_ready`. Return the file as the platform's binary or file object, named
`<invoiceNumber with / replaced by _>.<pdf|xml>` or `UPO-<invoiceNumber…>.xml`.

## Engineering rules

- No runtime dependencies beyond what the platform provides, where the platform allows it (n8n verified nodes must have
  none). Pin exact dev dependency versions and commit the lockfile.
- Never log or echo keys or webhook secrets. Store them only in the platform's credential or subscription storage.
- A change of an action's behaviour starts in this file, then goes to all three modules: Zapier and Make in one pull request
  here, n8n in its own repository at the same time. The n8n repository keeps a copy of
  [draft-update-cases.json](draft-update-cases.json) in `test/`: change both files together.
- Unit tests run offline with mocked HTTP. Nothing in these repositories calls production KSeF Canvas from tests.
- Each module has its own README in English with setup, local testing against the test environment and the owner's
  publishing steps.
