'use strict';

// Create and update a client saved in KSeF Canvas. The API never deletes one.

const { invalidInput, isBlank, normalizeNip, text, toVersion, versionField } = require('../lib/fields');
const samples = require('../lib/samples');
const { mergeClient } = require('../lib/updates');

const clientFields = (required) => [
  {
    key: 'name',
    label: 'Name',
    type: 'string',
    required,
    helpText: 'Client (kontrahent) name as it should appear on invoices.',
  },
  {
    key: 'nip',
    label: 'NIP',
    type: 'string',
    required,
    helpText: 'The client’s 10-digit NIP. Spaces and dashes are removed. Two clients cannot share a NIP.',
  },
  { key: 'address', label: 'Address', type: 'string', required: false, helpText: 'Street and number, e.g. "ul. Przykładowa 1".' },
  { key: 'postalCode', label: 'Postal Code', type: 'string', required: false, helpText: 'For example 00-001.' },
  { key: 'city', label: 'City', type: 'string', required: false },
  {
    key: 'countryCode',
    label: 'Country Code',
    type: 'string',
    required: false,
    helpText: required ? 'Two letters. Default: PL.' : 'Two letters, e.g. PL.',
  },
];

const buildClient = (input) => {
  const data = {};
  for (const { key } of clientFields(false)) {
    if (!isBlank(input[key])) data[key] = text(input[key]);
  }
  if (data.nip) data.nip = normalizeNip(data.nip);
  if (data.countryCode) data.countryCode = data.countryCode.toUpperCase();
  return data;
};

const clientOutputFields = [
  { key: 'id', label: 'Client ID' },
  { key: 'version', label: 'Client Version', type: 'integer' },
  { key: 'name', label: 'Name' },
  { key: 'nip', label: 'NIP' },
  { key: 'address', label: 'Address' },
  { key: 'postalCode', label: 'Postal Code' },
  { key: 'city', label: 'City' },
  { key: 'countryCode', label: 'Country Code' },
];

const createClient = {
  key: 'create_client',
  noun: 'Client',
  display: {
    label: 'Create Client',
    description: 'Saves a new client (kontrahent) in KSeF Canvas. A NIP that is already saved is refused.',
  },
  operation: {
    inputFields: clientFields(true),
    perform: async (z, bundle) =>
      (await z.request({ method: 'POST', url: '/v1/clients', body: buildClient(bundle.inputData || {}) })).data,
    sample: samples.client,
    outputFields: clientOutputFields,
  },
};

const updateClient = {
  key: 'update_client',
  noun: 'Client',
  display: {
    label: 'Update Client',
    description: 'Changes the filled-in fields of a client (kontrahent) saved in KSeF Canvas. Everything else stays.',
  },
  operation: {
    inputFields: [
      {
        key: 'clientId',
        label: 'Client',
        type: 'string',
        required: true,
        dynamic: 'client_list.id.label',
        helpText: 'The saved client to change. Pick one, or map a client ID from "Find Client" or "Create Client".',
      },
      versionField('Client'),
      ...clientFields(false),
    ],
    perform: async (z, bundle) => {
      const input = bundle.inputData || {};
      const changes = buildClient(input);
      if (!Object.keys(changes).length) throw invalidInput(z, 'Fill in at least one field to update.');
      const url = `/v1/clients/${encodeURIComponent(String(input.clientId).trim())}`;
      const saved = (await z.request({ url })).data || {};
      const version = isBlank(input.version) ? saved.version : toVersion(z, input.version, 'Client Version');
      return (await z.request({ method: 'PUT', url, body: { version, ...mergeClient(saved, changes) } })).data;
    },
    sample: { ...samples.client, version: samples.client.version + 1 },
    outputFields: clientOutputFields,
  },
};

module.exports = { clientOutputFields, createClient, updateClient };
