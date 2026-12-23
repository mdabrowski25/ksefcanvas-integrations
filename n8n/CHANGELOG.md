# Changelog

## 0.2.0

- Archived Invoice: search the firm's invoices in KSeF (sales and purchases, also those issued in another program), read one, and download its PDF or original XML. Needs a key with the `archive:read` scope.
- Client: create and update saved clients. Needs a key with the `clients:write` scope.
- Draft: update a draft that is not issued yet. Fields you leave out keep their saved values.
- An invoice issued without KSeF during a total failure (`OutsideKsef`) counts as a final result.
- Clearer messages for more KSeF Canvas error codes, and the current menu path to the API keys (Integracje → API).

## 0.1.0

- KSeF Canvas node: drafts (create, get, get many, validate, preview PDF, issue in KSeF with an optional wait for the result), invoices (status, get many, download PDF, XML or UPO), clients and products.
- KSeF Canvas Trigger: invoice accepted in KSeF and invoice rejected by KSeF, through signed webhooks registered with the API.
