const saved = {
	id: 'd1', version: 4, state: 'Draft', invoiceNumber: '', sellerName: 'Sprzedawca', sellerNip: '1234563218', sellerAddress: 'ul. Główna 5',
	buyerName: 'Odbiorca', buyerNip: '5252248481', buyerAddress: 'ul. Przykładowa 1', issueDate: '2026-12-17', supplyDate: '2026-12-17',
	paymentDate: null, paymentMethod: 'Transfer', bankAccount: '61109010140000071219812874', currency: 'EUR', notes: 'Uwaga',
	ksefOptionsJson: '{"parties":{"buyer":{"address":"ul. Przykładowa 1","city":"Warszawa","taxIdType":"nip"}},"currency":{"rate":4.3}}',
	lines: [{ id: 'l1', position: 1, name: 'Usługa', quantity: 1, unit: 'szt.', netUnitPriceGrosz: 100, discountPercent: 0, vatRate: 23, pkwiu: null }]
};
const savedLines = [{ name: 'Usługa', quantity: 1, unit: 'szt.', netUnitPriceGrosz: 100, discountPercent: 0, vatRate: 23, pkwiu: null }];

it('keeps the saved fields and lines when Fields has only a note', () => {
	const data = ksefDraftUpdate(saved, { notes: 'Nowa', lines: [] }, 'fields');
	assert.strictEqual(data.notes, 'Nowa');
	assert.strictEqual(data.buyerName, 'Odbiorca');
	assert.strictEqual(data.ksefOptionsJson, saved.ksefOptionsJson);
	assert.deepStrictEqual(data.lines, savedLines);
	assert.strictEqual(Object.keys(data).length, 16);
});

it('lets the options follow a new buyer address and a new currency', () => {
	const data = ksefDraftUpdate(saved, { buyerAddress: 'ul. Nowa 2', currency: 'PLN', lines: [] }, 'fields');
	assert.deepStrictEqual(JSON.parse(data.ksefOptionsJson), { parties: { buyer: { taxIdType: 'nip' } } });
});

it('clears a field with null in Draft Data (JSON)', () => {
	assert.strictEqual(ksefDraftUpdate(saved, { notes: null }, 'json').notes, null);
});

it('refuses new lines that would drop details of the saved ones', () => {
	const detailed = Object.assign({}, saved, { ksefOptionsJson: '{"lineOptions":[{"gtu":"GTU_12","vatCode":23}]}' });
	assert.throws(() => ksefDraftUpdate(detailed, { lines: savedLines }, 'fields'), /cannot carry \(gtu\)/);
});

it('stops when nothing is filled in', () => {
	assert.throws(() => ksefDraftUpdate(saved, { lines: [] }, 'fields'), /Fill in at least one field to update/);
	assert.throws(() => ksefDraftUpdate(saved, {}, 'json'), /Fill in at least one field to update/);
});
