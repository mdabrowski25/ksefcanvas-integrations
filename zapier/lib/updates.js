'use strict';

// An update of the API replaces the whole record and clears what is left out, so the saved record is read first and the
// changes are put over it. Rules and shared test cases: ../docs/DESIGN.md, "Update draft", and ../docs/draft-update-cases.json.

const DRAFT_FIELDS = [
  'invoiceNumber',
  'sellerName',
  'sellerNip',
  'sellerAddress',
  'buyerName',
  'buyerNip',
  'buyerAddress',
  'issueDate',
  'supplyDate',
  'paymentDate',
  'paymentMethod',
  'bankAccount',
  'currency',
  'notes',
  'ksefOptionsJson',
];
const LINE_FIELDS = ['name', 'quantity', 'unit', 'netUnitPriceGrosz', 'discountPercent', 'vatRate', 'pkwiu'];
const CLIENT_FIELDS = ['name', 'nip', 'address', 'postalCode', 'city', 'countryCode', 'detailsJson'];
// Line options that repeat the line itself; anything else with a value is a detail the Line Items fields do not have.
const REPEATED_LINE_OPTIONS = ['clientId', 'vatCode', 'pkwiu'];
const ADDRESS_OPTIONS = ['address', 'addressLine2', 'postalCode', 'city', 'gln'];

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const pick = (source, fields) =>
  Object.fromEntries(fields.map((field) => [field, source[field] === undefined ? null : source[field]]));
const plain = (value) => String(value === null || value === undefined ? '' : value).trim();
const digits = (value) => plain(value).replace(/[\s\- ]/g, '');

const parseOptions = (json) => {
  try {
    const options = JSON.parse(json || '{}');
    return isObject(options) ? options : null;
  } catch (e) {
    return null; // Options that cannot be read go back as they are; the API checks them.
  }
};

const replaceLineOptions = (options) => {
  const instead = 'Change the lines in KSeF Canvas, or send lines and ksefOptionsJson in Draft Data (JSON).';
  if (options.calculation === 'gross') {
    throw new Error(`The draft counts VAT from gross prices, which the Line Items fields cannot carry. ${instead}`);
  }
  const details = new Set();
  for (const entry of Array.isArray(options.lineOptions) ? options.lineOptions : []) {
    if (!isObject(entry)) continue;
    for (const [field, value] of Object.entries(entry)) {
      if (value && !REPEATED_LINE_OPTIONS.includes(field)) details.add(field);
    }
  }
  if (details.size) {
    throw new Error(
      `The draft's saved line items have details that the Line Items fields cannot carry (${[...details].sort().join(', ')}). ${instead}`,
    );
  }
  delete options.lineOptions;
};

const mergeDraftData = (saved, changes) => {
  const data = {
    ...pick(saved, DRAFT_FIELDS),
    lines: (Array.isArray(saved.lines) ? saved.lines : []).map((line) => pick(line, LINE_FIELDS)),
    ...changes,
  };
  if (has(changes, 'ksefOptionsJson')) return data;
  const options = parseOptions(saved.ksefOptionsJson);
  if (!options) return data;

  const before = JSON.stringify(options);
  const changed = (field, normalize) => has(changes, field) && normalize(changes[field]) !== normalize(saved[field]);
  for (const side of ['seller', 'buyer']) {
    const party = isObject(options.parties) ? options.parties[side] : null;
    if (!isObject(party)) continue;
    // The invoice takes the address and the tax ID type from here first, so they must not outlive the fields they repeat.
    if (changed(`${side}Nip`, digits)) delete options.parties[side];
    else if (changed(`${side}Address`, plain)) ADDRESS_OPTIONS.forEach((field) => delete party[field]);
  }
  if (changed('currency', plain)) delete options.currency;
  if (changes.supplyDate && options.saleDateMode && options.saleDateMode !== 'date') options.saleDateMode = 'date';
  if (has(changes, 'lines')) replaceLineOptions(options);

  const after = JSON.stringify(options);
  if (after !== before) data.ksefOptionsJson = after;
  return data;
};

const mergeClient = (saved, changes) => ({ ...pick(saved, CLIENT_FIELDS), ...changes });

module.exports = { mergeClient, mergeDraftData };
