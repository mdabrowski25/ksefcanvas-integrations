'use strict';

// The KSeF archive: KSeF Canvas's read-only copy of the firm's invoices in KSeF, sales and purchases.

const { fileName, stashBinary } = require('../lib/files');
const samples = require('../lib/samples');

const ARCHIVE_DOCUMENTS = [
  { value: 'pdf', label: 'Invoice PDF', sample: 'pdf' },
  { value: 'xml', label: 'Invoice XML', sample: 'xml' },
];
const CONTENT_TYPES = { pdf: 'application/pdf', xml: 'application/xml' };

const archivePath = (invoiceId, suffix = '') =>
  `/v1/archive/invoices/${encodeURIComponent(String(invoiceId).trim())}${suffix}`;

// Zapier identifies records by "id"; the API calls it invoiceId, because it is not an issue ID.
const withId = (invoice) => ({ id: invoice.invoiceId, ...invoice });

const invoiceIdField = {
  key: 'invoiceId',
  label: 'Archived Invoice',
  type: 'string',
  required: true,
  dynamic: 'archived_invoice_list.id.label',
  helpText:
    'An invoice in the KSeF archive. Pick a recent one, or map the ID from "Find Invoice in KSeF Archive". It is not an issue ID.',
};

const archiveOutputFields = [
  { key: 'id', label: 'Archived Invoice ID' },
  { key: 'ksefNumber', label: 'KSeF Number' },
  { key: 'invoiceNumber', label: 'Invoice Number' },
  { key: 'issueDate', label: 'Issue Date' },
  { key: 'sales', label: 'Sales Invoice', type: 'boolean' },
  { key: 'purchase', label: 'Purchase Invoice', type: 'boolean' },
  { key: 'seller__name', label: 'Seller Name' },
  { key: 'seller__identifier', label: 'Seller Tax ID' },
  { key: 'buyer__name', label: 'Buyer Name' },
  { key: 'buyer__identifier', label: 'Buyer Tax ID' },
  { key: 'netGrosz', label: 'Net Total (grosz)', type: 'integer' },
  { key: 'vatGrosz', label: 'VAT Total (grosz)', type: 'integer' },
  { key: 'grossGrosz', label: 'Gross Total (grosz)', type: 'integer' },
  { key: 'currency', label: 'Currency' },
  { key: 'issueId', label: 'Issue ID (issued through KSeF Canvas)' },
];

const getArchivedInvoice = {
  key: 'get_archived_invoice',
  noun: 'Archived Invoice',
  display: {
    label: 'Get Invoice from KSeF Archive',
    description: 'Gets one of the firm’s invoices in KSeF, sales or purchase, with its parties, amounts, dates and type.',
  },
  operation: {
    inputFields: [invoiceIdField],
    perform: async (z, bundle) => withId((await z.request({ url: archivePath(bundle.inputData.invoiceId) })).data || {}),
    sample: withId(samples.archivedInvoice),
    outputFields: archiveOutputFields,
  },
};

const downloadArchivedDocument = {
  key: 'download_archived_document',
  noun: 'Document',
  display: {
    label: 'Download Document from KSeF Archive',
    description: 'Downloads the PDF or the original XML of one of the firm’s invoices in KSeF, as a file for later steps.',
  },
  operation: {
    inputFields: [
      invoiceIdField,
      {
        key: 'documentType',
        label: 'Document Type',
        type: 'string',
        required: true,
        default: 'pdf',
        choices: ARCHIVE_DOCUMENTS,
        helpText:
          'Invoice PDF (made by KSeF Canvas from the XML, with the KSeF number and QR code) or Invoice XML (the original from KSeF).',
      },
    ],
    perform: async (z, bundle) => {
      const invoiceId = String(bundle.inputData.invoiceId).trim();
      const documentType = String(bundle.inputData.documentType || 'pdf').trim().toLowerCase();
      const contentType = CONTENT_TYPES[documentType];
      if (!contentType) {
        throw new z.errors.Error(
          `Document Type must be pdf or xml, got "${bundle.inputData.documentType}".`,
          'invalid_input',
          400,
        );
      }
      // The invoice gives the KSeF number for the file name.
      const invoice = (await z.request({ url: archivePath(invoiceId) })).data || {};
      const stored = await stashBinary(
        z,
        { url: archivePath(invoiceId, `/${documentType}`) },
        fileName(invoice.ksefNumber, invoiceId, documentType),
        contentType,
      );
      return {
        id: invoiceId,
        invoiceId,
        invoiceNumber: invoice.invoiceNumber,
        ksefNumber: invoice.ksefNumber,
        documentType,
        ...stored,
      };
    },
    sample: {
      id: samples.archivedInvoice.invoiceId,
      invoiceId: samples.archivedInvoice.invoiceId,
      invoiceNumber: samples.archivedInvoice.invoiceNumber,
      ksefNumber: samples.archivedInvoice.ksefNumber,
      documentType: 'pdf',
      file: `https://zapier-dev-files.s3.amazonaws.com/cli-platform/${samples.archivedInvoice.ksefNumber}.pdf`,
      fileName: `${samples.archivedInvoice.ksefNumber}.pdf`,
      contentType: 'application/pdf',
      size: 52817,
    },
    outputFields: [
      { key: 'file', label: 'File', type: 'file' },
      { key: 'fileName', label: 'File Name' },
      { key: 'invoiceNumber', label: 'Invoice Number' },
      { key: 'ksefNumber', label: 'KSeF Number' },
      { key: 'documentType', label: 'Document Type' },
    ],
  },
};

module.exports = { archiveOutputFields, downloadArchivedDocument, getArchivedInvoice, withId };
