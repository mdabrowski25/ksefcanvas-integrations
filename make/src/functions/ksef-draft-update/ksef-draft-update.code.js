function ksefDraftUpdate(saved, changes, inputMode) {
	const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
	const has = (key) => Object.prototype.hasOwnProperty.call(changes, key);
	const pick = (source, keys) => {
		const out = {};
		keys.forEach((k) => { out[k] = source[k] === undefined ? null : source[k]; });
		return out;
	};
	const plain = (v) => String(v === null || v === undefined ? '' : v).trim();
	const digits = (v) => plain(v).replace(/[\s-]/g, '');
	const lineFields = ['name', 'quantity', 'unit', 'netUnitPriceGrosz', 'discountPercent', 'vatRate', 'pkwiu'];

	changes = Object.assign({}, changes);
	if (inputMode !== 'json' && Array.isArray(changes.lines) && changes.lines.length === 0) delete changes.lines;
	if (Object.keys(changes).length === 0) throw new Error('Fill in at least one field to update.');

	const data = pick(saved, ['invoiceNumber', 'sellerName', 'sellerNip', 'sellerAddress', 'buyerName', 'buyerNip', 'buyerAddress',
		'issueDate', 'supplyDate', 'paymentDate', 'paymentMethod', 'bankAccount', 'currency', 'notes', 'ksefOptionsJson']);
	data.lines = (Array.isArray(saved.lines) ? saved.lines : []).map((line) => pick(line, lineFields));
	Object.assign(data, changes);
	if (has('ksefOptionsJson')) return data;

	let options;
	try { options = JSON.parse(saved.ksefOptionsJson || '{}'); } catch (e) { return data; }
	if (!isObject(options)) return data;
	const before = JSON.stringify(options);
	const changed = (key, normalize) => has(key) && normalize(changes[key]) !== normalize(saved[key]);

	['seller', 'buyer'].forEach((side) => {
		const party = isObject(options.parties) ? options.parties[side] : null;
		if (!isObject(party)) return;
		if (changed(side + 'Nip', digits)) delete options.parties[side];
		else if (changed(side + 'Address', plain)) ['address', 'addressLine2', 'postalCode', 'city', 'gln'].forEach((k) => { delete party[k]; });
	});
	if (changed('currency', plain)) delete options.currency;
	if (changes.supplyDate && options.saleDateMode && options.saleDateMode !== 'date') options.saleDateMode = 'date';
	if (has('lines')) {
		const instead = 'Change the lines in KSeF Canvas, or send lines and ksefOptionsJson in Draft Data (JSON).';
		if (options.calculation === 'gross') throw new Error('The draft counts VAT from gross prices, which the Line Items fields cannot carry. ' + instead);
		const details = [];
		(Array.isArray(options.lineOptions) ? options.lineOptions : []).filter(isObject).forEach((entry) => {
			Object.keys(entry).forEach((k) => {
				if (entry[k] && ['clientId', 'vatCode', 'pkwiu'].indexOf(k) < 0 && details.indexOf(k) < 0) details.push(k);
			});
		});
		if (details.length) throw new Error("The draft's saved line items have details that the Line Items fields cannot carry (" + details.sort().join(', ') + '). ' + instead);
		delete options.lineOptions;
	}
	const after = JSON.stringify(options);
	if (after !== before) data.ksefOptionsJson = after;
	return data;
}
