'use strict';

const authentication = require('./authentication');
const { addBaseUrlAndAuth, handleProblems } = require('./lib/http');
const { invoiceAccepted, invoiceRejected } = require('./triggers/invoice_events');
const { archivedInvoiceList, clientList, draftList, issueList } = require('./triggers/lists');
const { downloadArchivedDocument, getArchivedInvoice } = require('./creates/archive');
const { createClient, updateClient } = require('./creates/clients');
const { createDraft } = require('./creates/create_draft');
const { getDraft, issueDraft, previewDraft, validateDraft } = require('./creates/drafts');
const { downloadDocument, getIssue } = require('./creates/issues');
const updateDraft = require('./creates/update_draft');
const { findArchivedInvoice, findClient, findIssue, findProduct } = require('./searches');

const byKey = (...operations) => Object.fromEntries(operations.map((operation) => [operation.key, operation]));

module.exports = {
  version: require('./package.json').version,
  platformVersion: require('zapier-platform-core').version,

  authentication,
  beforeRequest: [addBaseUrlAndAuth],
  afterResponse: [handleProblems],

  triggers: byKey(invoiceAccepted, invoiceRejected, draftList, issueList, clientList, archivedInvoiceList),
  creates: byKey(
    createDraft,
    updateDraft,
    getDraft,
    validateDraft,
    previewDraft,
    issueDraft,
    getIssue,
    downloadDocument,
    createClient,
    updateClient,
    getArchivedInvoice,
    downloadArchivedDocument,
  ),
  searches: byKey(findClient, findProduct, findIssue, findArchivedInvoice),
};
