'use strict';

const { isBlank, issueIdField, normalizeDate, text } = require('../lib/fields');
const { throwForProblem } = require('../lib/http');
const samples = require('../lib/samples');
const { archiveOutputFields, withId } = require('../creates/archive');
const { clientOutputFields } = require('../creates/clients');
const { issueOutputFields, issuePath } = require('../creates/issues');

const SEARCH_PAGE_SIZE = 10;

// A NIP typed or mapped as "525-224-84-81" is searched as digits.
const searchText = (value) => {
  const q = text(value) || '';
  return /^[\d\s-]+$/.test(q) && q.replace(/\D/g, '').length >= 10 ? q.replace(/\D/g, '') : q;
};

const listSearch = (path) => async (z, bundle) => {
  const response = await z.request({
    url: path,
    params: { q: searchText(bundle.inputData.q), page: 1, pageSize: SEARCH_PAGE_SIZE },
  });
  return (response.data && response.data.items) || [];
};

const findClient = {
  key: 'find_client',
  noun: 'Client',
  display: {
    label: 'Find Client',
    description: 'Finds a client (kontrahent) saved in KSeF Canvas by name or NIP.',
  },
  operation: {
    inputFields: [
      { key: 'q', label: 'Name or NIP', type: 'string', required: true, helpText: 'Part of the client’s name, or its NIP.' },
    ],
    perform: listSearch('/v1/clients'),
    sample: samples.client,
    outputFields: clientOutputFields,
  },
};

const findProduct = {
  key: 'find_product',
  noun: 'Product',
  display: {
    label: 'Find Product',
    description: 'Finds a product or service saved in KSeF Canvas by name.',
  },
  operation: {
    inputFields: [{ key: 'q', label: 'Name', type: 'string', required: true, helpText: 'Part of the product’s name.' }],
    perform: listSearch('/v1/products'),
    sample: samples.product,
    outputFields: [
      { key: 'id', label: 'Product ID' },
      { key: 'name', label: 'Name' },
      { key: 'unit', label: 'Unit' },
      { key: 'netUnitPriceGrosz', label: 'Net Unit Price (grosz)', type: 'integer' },
      { key: 'vatRate', label: 'VAT Rate', type: 'number' },
      { key: 'pkwiu', label: 'PKWiU' },
    ],
  },
};

const findIssue = {
  key: 'find_issue',
  noun: 'Issue',
  display: {
    label: 'Find Issued Invoice',
    description: 'Finds an issued invoice (wystawienie) by its issue ID and returns its state in KSeF.',
  },
  operation: {
    inputFields: [issueIdField()],
    perform: async (z, bundle) => {
      const response = await z.request({ url: issuePath(bundle.inputData.issueId), skipThrowForStatus: true });
      if (response.status === 404) return [];
      await throwForProblem(z, response);
      return [response.data];
    },
    sample: samples.issue,
    outputFields: issueOutputFields,
  },
};

const DIRECTIONS = [
  { value: 'sales', label: 'Sales', sample: 'sales' },
  { value: 'purchases', label: 'Purchases', sample: 'purchases' },
];

const findArchivedInvoice = {
  key: 'find_archived_invoice',
  noun: 'Archived Invoice',
  display: {
    label: 'Find Invoice in KSeF Archive',
    description:
      'Finds one of the firm’s invoices in KSeF, sales or purchase, also one issued in another program. The newest match comes first.',
  },
  operation: {
    inputFields: [
      {
        key: 'direction',
        label: 'Direction',
        type: 'string',
        required: true,
        default: 'sales',
        choices: DIRECTIONS,
        helpText: 'Sales (sprzedaż): invoices the firm issued. Purchases (zakupy): invoices suppliers issued to the firm.',
      },
      {
        key: 'q',
        label: 'Search',
        type: 'string',
        required: false,
        helpText: 'Part of the other party’s name, a NIP, an invoice number or a KSeF number.',
      },
      { key: 'ksefNumber', label: 'KSeF Number', type: 'string', required: false, helpText: 'The exact KSeF number.' },
      {
        key: 'issueDateFrom',
        label: 'Issue Date From',
        type: 'string',
        required: false,
        helpText: 'First issue date (data wystawienia) to include, YYYY-MM-DD.',
      },
      {
        key: 'issueDateTo',
        label: 'Issue Date To',
        type: 'string',
        required: false,
        helpText: 'Last issue date (data wystawienia) to include, YYYY-MM-DD.',
      },
    ],
    perform: async (z, bundle) => {
      const input = bundle.inputData || {};
      const params = { direction: text(input.direction) || 'sales', page: 1, pageSize: SEARCH_PAGE_SIZE };
      if (!isBlank(input.q)) params.q = text(input.q);
      if (!isBlank(input.ksefNumber)) params.ksefNumber = text(input.ksefNumber);
      if (!isBlank(input.issueDateFrom)) params.issueDateFrom = normalizeDate(input.issueDateFrom);
      if (!isBlank(input.issueDateTo)) params.issueDateTo = normalizeDate(input.issueDateTo);
      const response = await z.request({ url: '/v1/archive/invoices', params });
      return ((response.data && response.data.items) || []).map(withId);
    },
    sample: withId(samples.archivedInvoiceSummary),
    outputFields: archiveOutputFields,
  },
};

module.exports = { findArchivedInvoice, findClient, findIssue, findProduct };
