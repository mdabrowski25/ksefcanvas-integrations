# n8n-nodes-ksefcanvas

n8n nodes for [KSeF Canvas](https://ksefcanvas.pl): create invoice drafts, issue them in KSeF (Krajowy System
e-Faktur, the Polish national e-invoicing system) and start workflows when KSeF accepts or rejects an invoice.

- **KSeF Canvas** (action node): drafts, issuing, invoice status and documents, the KSeF archive (sales and purchase
  invoices), saved clients and products.
- **KSeF Canvas Trigger**: *Invoice Accepted in KSeF* and *Invoice Rejected by KSeF*, delivered instantly through
  signed webhooks.

The nodes call the [KSeF Canvas public API v1](https://api.ksefcanvas.pl/v1/openapi.json). KSeF Canvas validates every
invoice against the FA(3) schema, numbers it and sends it to KSeF with the firm's own KSeF credentials.

## Installation

In n8n, open **Settings → Community Nodes → Install** and enter `n8n-nodes-ksefcanvas`. See the
[n8n community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for self-hosted setups.

## Credentials

1. In KSeF Canvas, the firm owner opens **Integracje → API** and creates a key. The API is available on the Studio and
   Firma plans.
2. Pick the scopes the workflow needs:
   - `invoices:read`: drafts, invoice status and documents, clients and products;
   - `drafts:write`: create, update, validate and preview drafts;
   - `invoices:issue`: issue invoices in KSeF (irreversible, never preselected);
   - `clients:write`: create and update clients, together with `invoices:read` (never preselected);
   - `archive:read`: the KSeF archive, with every sales and purchase invoice of the firm in KSeF (never preselected);
   - `webhooks:write`: needed by the KSeF Canvas Trigger to register its webhook.
3. In n8n, create a **KSeF Canvas API** credential with the key and its environment:
   - **Production**: `api.ksefcanvas.pl` with production KSeF, keys `kc_live_…`;
   - **Test**: `staging-api.ksefcanvas.pl` with KSeF Test (invoices have no legal effect), keys `kc_test_…`.

The credential test calls `GET /v1/key`. A key keeps the scopes it was created with: to use a new scope, create a new key.

## Operations

| Resource | Operation | What it does |
| --- | --- | --- |
| Draft | Create | Creates a draft from fields (buyer, payment method, line items, dates) or from the API's JSON. Nothing is sent to KSeF. |
| Draft | Update | Changes the given fields of a draft that is not issued yet; everything else in it stays. |
| Draft | Get / Get Many | Reads a draft with its lines, totals and version, or lists drafts not issued yet. |
| Draft | Validate | Runs the same checks as the KSeF Canvas editor and returns the issues and totals. |
| Draft | Preview PDF | Renders the PDF exactly as it would be issued, as binary data. |
| Draft | Issue in KSeF | Issues the draft. Optionally waits for the KSeF result. **Irreversible.** |
| Invoice | Get Status / Get Many | Reads the status of an issued invoice (Queued → Submitting → Processing → Accepted, Rejected, ManualReview or OutsideKsef) with its KSeF number. |
| Invoice | Download Document | Downloads the invoice PDF (with the KSeF number and QR code), its FA(3) XML or the UPO, as binary data. |
| Archived Invoice | Get Many | Searches the firm's invoices in KSeF, sales or purchases, by the other party, NIP, number or issue date. Also finds invoices issued in another program. |
| Archived Invoice | Get | Reads one invoice of the archive with its parties, amounts, dates and type. |
| Archived Invoice | Download Document | Downloads the PDF or the original XML of an archived invoice, as binary data. |
| Client | Create | Saves a new client (kontrahent). A NIP that is already saved is refused. |
| Client | Update | Changes the given fields of a saved client; everything else stays. |
| Client | Get / Get Many | Reads or searches saved clients (kontrahenci) by name or NIP. |
| Product | Get / Get Many | Reads or searches saved products by name or PKWiU. |

### Field notes

- Prices are entered in złoty (or the invoice currency), e.g. `123.45`; the node sends grosz to the API.
- VAT rates include 23%, 8%, 5%, 0%, Exempt (zw), Reverse Charge (oo), Outside Poland (np I and np II),
  0% Intra-EU Supply (WDT) and 0% Export.
- Dates are `YYYY-MM-DD` (an ISO date-time also works). Issue and supply dates default to today in Polish time.
- Seller details come from the firm's profile and the invoice number is assigned when the invoice is issued.
- **Draft Input → JSON** sends the API's draft object unchanged for advanced fields (amounts in grosz).

### Updating drafts and clients

- The API replaces a whole record, so the node reads it first, puts your fields over it and sends it back with the version it
  read. If someone changes the record in between, the update is refused and nothing changes.
- A field that is not added, or is left empty, keeps its saved value. To clear a draft field, use **Draft Input → JSON** with
  `null`, for example `{"paymentDate": null}`.
- **Draft Version** or **Client Version** `0` updates the current version. Give the version you checked in an earlier step to
  have the update refused when the record changed after it.
- **Line Items** replace all lines of the draft. If the saved lines have details these fields cannot carry, such as a GTU code
  entered in the app, the node stops and names them instead of dropping them.
- Drafts made from a Stripe sale or an order can only be changed in the app.

### KSeF archive

- KSeF Canvas copies the firm's invoices from KSeF in the background, so a new one can appear with a delay. The archive is
  read-only.
- `invoiceId` is the archive's own ID. Invoices issued through KSeF Canvas also have an `issueId`, which the *Invoice*
  operations use.
- Until an invoice has been downloaded, its documents answer `document_not_ready`. A few kinds of documents have no PDF
  (`ksef_visualization_unsupported`): download the XML.

### Issuing safely

- **Draft Version** `0` reads the current version first.
- Each issue call carries an `Idempotency-Key`. The default is `<draftId>:<version>`, so a retry returns the first result
  (`replay: true`) instead of issuing a second invoice.
- When the draft is already issued, a retry returns its existing issue with `alreadyIssued: true`, because issuing moves
  the draft's version on.
- KSeF answers asynchronously. Use **Wait for KSeF Result**, the trigger, or **Invoice → Get Status**.
- An invoice accepted by KSeF cannot be withdrawn, only corrected with a correction invoice (faktura korygująca).

## Trigger

The trigger registers a webhook in KSeF Canvas when the workflow is activated, or while you listen for a test event, and
removes it when the workflow is deactivated. Each delivery is checked against its `KsefCanvas-Signature` HMAC and
timestamp before the workflow starts. The output carries the event (`issueId`, `invoiceNumber`, `state`, `ksefNumber`,
`rejection`) and, with **Include Invoice Status**, the full status under `issue`.

Requirements:

- n8n must be reachable at a public `https://` address on port 443. KSeF Canvas does not send to http, other ports or
  private networks. On a self-hosted instance, set `WEBHOOK_URL` to the public address.
- The key needs the `webhooks:write` scope, and `invoices:read` for **Include Invoice Status**.
- A firm can have at most 3 webhooks, counting the ones added in the app. Remove unused ones in
  **Integracje → API**, where webhooks added by n8n are marked as added by an API key.

## Example workflows

- **Issue an invoice for a paid order.** Webhook or shop trigger → KSeF Canvas *Create* (buyer and lines mapped from
  the order) → *Validate* → IF `valid` → *Issue in KSeF* with **Wait for KSeF Result** → *Download Document* (PDF) →
  e-mail the PDF to the buyer.
- **File accepted invoices.** KSeF Canvas Trigger (*Invoice Accepted in KSeF*) → *Download Document* (PDF and UPO) →
  Google Drive *Upload*.
- **File supplier invoices.** Schedule → KSeF Canvas *Archived Invoice → Get Many* (Purchases, *Issue Date From* set to a few
  days ago) → Remove Duplicates (by `ksefNumber`, across executions) → *Download Document* (PDF) → Google Drive *Upload*.
- **Alert on rejections.** KSeF Canvas Trigger (*Invoice Rejected by KSeF*) → Slack or e-mail with `rejection.message`.

## Errors

Errors show an English summary with the API's stable `code`, for example
`The API key lacks the scope this operation needs (insufficient_scope)`. The description holds the API's own message (in
Polish), field-level validation issues and the trace ID to quote to support@ksefcanvas.pl. The
[developer guide](https://github.com/mdabrowski25/ksefcanvas-integrations/blob/main/docs/DESIGN.md) lists the codes.

## Development

```bash
npm install
npm test          # builds, then runs the offline tests in test/
npm run lint      # n8n's community node lint rules
npm run dev       # starts n8n locally with these nodes
```

## Release

Releases are published to npm with provenance by `.github/workflows/n8n-publish.yml` when a version tag is pushed. Run
`npm run release` in this folder to bump the version, update the changelog, tag and push. Before the first release, set
up npm trusted publishing for this repository (see the comments in the workflow), then submit the package for
verification in the [n8n Creator Portal](https://docs.n8n.io/integrations/creating-nodes/deploy/submit-community-nodes/).

## License

[MIT](../LICENSE)
