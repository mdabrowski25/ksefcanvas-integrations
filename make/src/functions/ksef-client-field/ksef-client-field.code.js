function ksefClientField(parameters, saved, field) {
	const p = parameters || {};
	const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
	if (saved && ['name', 'nip', 'address', 'postalCode', 'city', 'countryCode'].every((k) => text(p[k]) === '')) {
		throw new Error('Fill in at least one field to update.');
	}
	const value = text(p[field]);
	if (value === '') return saved && saved[field] !== undefined ? saved[field] : null;
	if (field === 'nip') return value.replace(/[\s-]/g, '');
	return field === 'countryCode' ? value.toUpperCase() : value;
}
