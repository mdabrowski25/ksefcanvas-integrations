'use strict';

const { draftIdField, invalidInput, isBlank, toVersion, versionField } = require('../lib/fields');
const samples = require('../lib/samples');
const { mergeDraftData } = require('../lib/updates');
const { buildDraftData, createDraft, parseDraftJson } = require('./create_draft');

// The Create Draft fields without defaults: a field left empty keeps its saved value.
const HELP = {
  clientId:
    'Optional. Replaces Buyer Name, Buyer NIP and Buyer Address with those of a client (kontrahent) saved in KSeF Canvas. ' +
    'The buyer fields below take precedence. Other saved client details are not copied.',
  buyerNip:
    'The buyer’s 10-digit NIP. Spaces and dashes are removed. A new NIP also removes the previous buyer’s additional data from the draft.',
  issueDate: 'Issue date (data wystawienia), YYYY-MM-DD. A date and time is converted to the date in Poland.',
  supplyDate:
    'Supply date (data dostawy lub wykonania usługi), YYYY-MM-DD. A date and time is converted to the date in Poland.',
  bankAccount: 'For bank transfer.',
  currency: 'ISO 4217 code, e.g. EUR. A new currency removes the saved exchange rate.',
  draftData:
    'Advanced. A JSON object with only the fields of the KSeF Canvas API draft data to change (amounts in grosz); the others ' +
    'keep their saved values and null clears a field. When this is filled in, all other fields except Draft and Draft Version are ignored.',
};

const optionalField = ({ default: _default, ...field }) => {
  const result = { ...field, required: false, ...(HELP[field.key] ? { helpText: HELP[field.key] } : {}) };
  if (field.key === 'lines') {
    const [name, ...rest] = field.children;
    result.children = [
      {
        ...name,
        helpText:
          'Product or service name. Line items (pozycje) replace all lines saved in the draft; leave them all empty to keep the saved lines.',
      },
      ...rest,
    ];
  }
  return result;
};

const perform = async (z, bundle) => {
  const input = bundle.inputData || {};
  const changes = isBlank(input.draftData)
    ? await buildDraftData(z, bundle)
    : parseDraftJson(z, input.draftData);
  if (!Object.keys(changes).length) throw invalidInput(z, 'Fill in at least one field to update.');

  const url = `/v1/drafts/${encodeURIComponent(String(input.draftId).trim())}`;
  const saved = (await z.request({ url })).data || {};
  let data;
  try {
    data = mergeDraftData(saved, changes);
  } catch (error) {
    throw invalidInput(z, error.message);
  }
  const version = isBlank(input.version) ? saved.version : toVersion(z, input.version);
  return (await z.request({ method: 'PUT', url, body: { version, data } })).data;
};

module.exports = {
  key: 'update_draft',
  noun: 'Draft',
  display: {
    label: 'Update Draft',
    description: 'Changes the filled-in fields of an invoice draft (szkic) that is not issued yet. Everything else in the draft stays.',
  },
  operation: {
    inputFields: [
      draftIdField('The draft (szkic) to change. Pick one of the drafts not issued yet, or map a draft ID from an earlier step.'),
      versionField('Draft'),
      ...createDraft.operation.inputFields.map(optionalField),
    ],
    perform,
    sample: { ...samples.draft, version: samples.draft.version + 1 },
    outputFields: createDraft.operation.outputFields,
  },
};
