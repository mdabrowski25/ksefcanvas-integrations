it('cleans the NIP and the country code, and leaves an empty field to the API', () => {
	const p = { name: ' Odbiorca sp. z o.o. ', nip: '525-224-84 81', countryCode: 'pl', city: '' };
	assert.strictEqual(ksefClientField(p, undefined, 'name'), 'Odbiorca sp. z o.o.');
	assert.strictEqual(ksefClientField(p, undefined, 'nip'), '5252248481');
	assert.strictEqual(ksefClientField(p, undefined, 'countryCode'), 'PL');
	assert.strictEqual(ksefClientField(p, undefined, 'city'), null);
	assert.strictEqual(ksefClientField(p, undefined, 'address'), null);
});

it('keeps the saved value of an empty field, the details included', () => {
	const saved = { name: 'Odbiorca', nip: '5252248481', address: 'ul. Przykładowa 1', postalCode: null, detailsJson: '{"gln":"5901234123457"}' };
	const p = { address: 'ul. Nowa 2', name: '  ' };
	assert.strictEqual(ksefClientField(p, saved, 'name'), 'Odbiorca');
	assert.strictEqual(ksefClientField(p, saved, 'address'), 'ul. Nowa 2');
	assert.strictEqual(ksefClientField(p, saved, 'postalCode'), null);
	assert.strictEqual(ksefClientField(p, saved, 'detailsJson'), '{"gln":"5901234123457"}');
});

it('stops an update with nothing filled in', () => {
	assert.throws(() => ksefClientField({ clientId: 'c1', name: '' }, { name: 'Odbiorca' }, 'name'), /Fill in at least one field to update/);
});
