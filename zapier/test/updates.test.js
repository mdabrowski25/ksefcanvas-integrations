'use strict';

const App = require('../index');
const { cases } = require('../../docs/draft-update-cases.json');
const samples = require('../lib/samples');
const { mergeDraftData } = require('../lib/updates');
const { api, appTester, parseError, problem, testAuth } = require('./helpers');

const perform = (key, inputData) => appTester(App.creates[key].operation.perform, { authData: testAuth, inputData });

describe('merging an update into the saved draft (cases shared with n8n and Make)', () => {
  it.each(cases.map((c) => [c.name, c]))('%s', (_name, { saved, changes, data, error }) => {
    const before = structuredClone(saved);
    if (error) expect(() => mergeDraftData(saved, changes)).toThrow(error);
    else expect(mergeDraftData(saved, changes)).toEqual(data);
    expect(saved).toEqual(before);
  });
});

describe('update_draft', () => {
  const url = `/v1/drafts/${samples.draft.id}`;
  const { id, workspaceId, version, state, totals, lines, ...fields } = samples.draft;
  const savedLines = lines.map(({ id: _id, draftId, position, createdAt, updatedAt, ...line }) => line);

  it('sends the whole draft with the filled fields changed and the version it read', async () => {
    api().get(url).reply(200, samples.draft);
    api()
      .put(url, {
        version: 2,
        data: { ...fields, buyerNip: '5252248481', paymentMethod: 'Card', lines: savedLines },
      })
      .reply(200, { ...samples.draft, version: 3 });

    const result = await perform('update_draft', {
      draftId: samples.draft.id,
      buyerNip: '525-224-84-81',
      paymentMethod: 'Card',
      notes: '',
      lines: [{ name: '', netUnitPrice: '' }],
    });

    expect(result.version).toBe(3);
  });

  it('replaces the lines, and takes the buyer from a saved client', async () => {
    api().get(`/v1/clients/${samples.client.id}`).reply(200, { ...samples.client, name: 'Inny Odbiorca' });
    api().get(url).reply(200, samples.draft);
    let sent;
    api()
      .put(url, (body) => {
        sent = body.data;
        return true;
      })
      .reply(200, samples.draft);

    await perform('update_draft', {
      draftId: samples.draft.id,
      clientId: samples.client.id,
      lines: [{ name: 'Licencja', netUnitPrice: '20,50' }],
    });

    expect(sent).toMatchObject({ buyerName: 'Inny Odbiorca', buyerNip: '7740001454' });
    expect(sent.lines).toEqual([
      { name: 'Licencja', quantity: 1, unit: 'szt.', netUnitPriceGrosz: 2050, discountPercent: 0, vatRate: 23 },
    ]);
  });

  it('takes JSON changes and a given version, and shows the conflict', async () => {
    api().get(url).reply(200, samples.draft);
    api()
      .put(url, { version: 1, data: { ...fields, paymentDate: null, lines: savedLines } })
      .reply(...problem(409, 'resource_conflict', 'Szkic zmienił się od odczytu.'));

    const error = parseError(
      await perform('update_draft', { draftId: samples.draft.id, version: '1', draftData: '{"paymentDate":null}' }).catch((e) => e),
    );

    expect(error).toMatchObject({ code: 'resource_conflict', status: 409 });
  });

  it('stops before any request when nothing is filled in, and before the update when lines would lose details', async () => {
    const empty = parseError(await perform('update_draft', { draftId: samples.draft.id }).catch((e) => e));
    expect(empty.message).toBe('Fill in at least one field to update.');

    api().get(url).reply(200, { ...samples.draft, ksefOptionsJson: '{"lineOptions":[{"gtu":"GTU_12"}]}' });
    const details = parseError(
      await perform('update_draft', { draftId: samples.draft.id, lines: [{ name: 'X', netUnitPrice: '1' }] }).catch((e) => e),
    );
    expect(details).toMatchObject({ code: 'invalid_input' });
    expect(details.message).toContain('(gtu)');
  });

  it('offers no defaults, because a default would overwrite the saved value', () => {
    const { inputFields } = App.creates.update_draft.operation;
    expect(inputFields.filter((f) => f.default !== undefined)).toEqual([]);
    expect(inputFields.filter((f) => f.required).map((f) => f.key)).toEqual(['draftId']);
    expect(inputFields.filter((f) => /default: (?!szt|23|0|1)/i.test(f.helpText || ''))).toEqual([]);
  });
});

describe('clients', () => {
  const url = `/v1/clients/${samples.client.id}`;

  it('creates a client from the filled fields', async () => {
    api()
      .post('/v1/clients', { name: 'Odbiorca sp. z o.o.', nip: '7740001454', city: 'Warszawa', countryCode: 'PL' })
      .reply(201, samples.client);

    const result = await perform('create_client', {
      name: ' Odbiorca sp. z o.o. ',
      nip: '774-000-14-54',
      address: '',
      city: 'Warszawa',
      countryCode: 'pl',
    });

    expect(result).toEqual(samples.client);
  });

  it('explains a NIP that is already saved', async () => {
    api().post('/v1/clients').reply(...problem(409, 'duplicate_nip', 'Ten NIP ma już kontrahent.'));

    const error = parseError(await perform('create_client', { name: 'X', nip: '7740001454' }).catch((e) => e));

    expect(error).toMatchObject({ code: 'duplicate_nip', status: 409 });
    expect(error.message).toMatch(/^A client with this NIP is already saved in KSeF Canvas\./);
  });

  it('updates only the filled fields and keeps the rest, details included', async () => {
    const saved = { ...samples.client, version: 6, detailsJson: '{"gln":"5901234123457"}' };
    const kept = { name: saved.name, nip: saved.nip, postalCode: '00-001', city: 'Warszawa', countryCode: 'PL', detailsJson: saved.detailsJson };
    api().get(url).reply(200, saved);
    api().put(url, { version: 6, ...kept, address: 'ul. Nowa 2' }).reply(200, { ...saved, version: 7 });

    const result = await perform('update_client', { clientId: samples.client.id, address: 'ul. Nowa 2', city: ' ' });

    expect(result.version).toBe(7);
  });

  it('sends a given version, and names the scope a key lacks', async () => {
    api().get(url).reply(200, samples.client);
    api()
      .put(url, (body) => body.version === 4)
      .reply(...problem(403, 'insufficient_scope', 'Ten klucz nie ma zakresu clients:write.'));

    const error = parseError(await perform('update_client', { clientId: samples.client.id, version: 4, city: 'Kraków' }).catch((e) => e));

    expect(error.message).toMatch(/^This API key does not have the clients:write scope\./);
  });

  it('refuses an update with nothing filled in', async () => {
    const error = parseError(await perform('update_client', { clientId: samples.client.id, city: '' }).catch((e) => e));

    expect(error.message).toBe('Fill in at least one field to update.');
  });
});
