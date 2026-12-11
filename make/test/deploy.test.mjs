// The deploy script is a dry run by default and refuses to deploy without a filled origin and MAKE_API_TOKEN.
// runDeploy() and the API client are tested against fakes: nothing here reaches Make.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { MAKE_DIR, loadProject, unfilledOrigins } from '../scripts/lib/project.mjs';
import { MODULE_TYPE_IDS, buildPlan, runDeploy } from '../scripts/lib/deploy-plan.mjs';
import { createMakeApi, zoneFromBaseUrl } from '../scripts/lib/make-api.mjs';

const script = join(MAKE_DIR, 'scripts', 'deploy.mjs');
const env = { ...process.env };
delete env.MAKE_API_TOKEN;
const run = (args, extraEnv = {}) => spawnSync(process.execPath, [script, ...args], { cwd: MAKE_DIR, env: { ...env, ...extraEnv }, encoding: 'utf8' });

const emptyMapping = () => ({ connection: [], webhook: [], module: [], rpc: [], function: [], endpoint: [] });
const testOrigin = () => ({ label: 'Test', baseUrl: 'https://eu1.make.com/api', appId: 'ksef-canvas-test', appVersion: 1, idMapping: emptyMapping(), apikeyFile: '../.secrets/apikey' });

/** A fake of make-api.mjs that keeps remote state and records every call. */
function fakeApi({ connections = [], webhooks = [], modules = [], functions = [], rpcs = [], failFunctionCreate } = {}) {
	const calls = [];
	const state = { connections: [...connections], webhooks: [...webhooks], modules: [...modules], functions: [...functions], rpcs: [...rpcs] };
	const rec = (name, ...rest) => calls.push([name, ...rest]);
	let next = 1;
	return {
		calls,
		state,
		getApp: async (...a) => (rec('getApp', ...a), { name: a[0] }),
		setAppSection: async (...a) => rec('setAppSection', a[2]),
		setReadme: async () => rec('setReadme'),
		listConnections: async () => (rec('listConnections'), state.connections),
		createConnection: async (app, body) => {
			rec('createConnection', body);
			const c = { name: `ksef-canvas${next++}`, ...body };
			state.connections.push(c);
			return c;
		},
		updateConnection: async (name, body) => rec('updateConnection', name, body),
		setConnectionSection: async (name, section) => rec('setConnectionSection', name, section),
		listWebhooks: async () => (rec('listWebhooks'), state.webhooks),
		createWebhook: async (app, body) => {
			rec('createWebhook', body);
			const w = { name: `ksef-canvas${next++}`, ...body };
			state.webhooks.push(w);
			return { label: w.label, type: w.type }; // like @makehq/sdk's response type: no name
		},
		updateWebhook: async (name, body) => rec('updateWebhook', name, body),
		setWebhookSection: async (name, section) => rec('setWebhookSection', name, section),
		listFunctions: async () => (rec('listFunctions'), state.functions),
		createFunction: async (app, version, body) => {
			rec('createFunction', body);
			if (failFunctionCreate) {
				const e = new Error('Make API POST … answered 403');
				e.status = 403;
				throw e;
			}
			state.functions.push(body);
			return body;
		},
		setFunctionCode: async (app, version, name, kind) => rec('setFunctionCode', name, kind),
		listRpcs: async () => (rec('listRpcs'), state.rpcs),
		createRpc: async (app, version, body) => (rec('createRpc', body), state.rpcs.push(body), body),
		updateRpc: async (app, version, name, body) => rec('updateRpc', name, body),
		setRpcSection: async (app, version, name, section) => rec('setRpcSection', name, section),
		listModules: async () => (rec('listModules'), state.modules),
		createModule: async (app, version, body) => (rec('createModule', body), state.modules.push(body), body),
		updateModule: async (app, version, name, body) => rec('updateModule', name, body),
		setModuleSection: async (app, version, name, section) => rec('setModuleSection', name, section),
	};
}

test('dry run prints the plan without make-cli or network, and exits 0', () => {
	const result = run([]);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /^Dry run/);
	assert.doesNotMatch(result.stdout, /make-cli/);
	assert.match(result.stdout, /module \(14\)/);
	assert.match(result.stdout, /webhook \(2\)/);
	assert.match(result.stdout, /invoiceAccepted: create; api, parameters, attach, detach, update, scope/);
	assert.match(result.stdout, /createDraft: create; api, parameters, expect, interface, samples, scope/);
	assert.match(result.stdout, /app: base, groups, readme/);
});

test('--apply without MAKE_API_TOKEN is refused before anything starts', () => {
	const result = run(['--apply']);
	assert.equal(result.status, 1);
	assert.match(result.stdout, /Blocked: MAKE_API_TOKEN is not set/);
});

test('--apply with unfilled origins is refused even with a token, and the token is never printed', { skip: unfilledOrigins(loadProject().makecomapp).length === 0 && 'origin already filled' }, () => {
	const token = 'test-token-value-not-real-0123456789';
	const result = run(['--apply'], { MAKE_API_TOKEN: token });
	assert.equal(result.status, 1);
	assert.match(result.stdout, /Blocked: src\/makecomapp\.json still has "-FILL-ME-" placeholders/);
	assert.ok(!result.stdout.includes(token) && !result.stderr.includes(token));
});

test('unknown options are rejected', () => {
	assert.equal(run(['--force']).status, 2);
	assert.equal(run(['--no-prompt']).status, 2);
	assert.equal(run(['--origin=0']).status, 2);
});

test('the plan covers every component in dependency order', () => {
	const project = loadProject();
	const plan = buildPlan(project, testOrigin());
	const order = [...new Set(plan.steps.map((s) => s.type))];
	assert.deepEqual(order, ['connection', 'function', 'rpc', 'webhook', 'module']);
	assert.ok(plan.steps.every((s) => s.action === 'create'));
	assert.equal(plan.steps.filter((s) => s.type === 'module').length, 14);
});

test('a first deploy creates everything once, links triggers to their webhooks and records every pairing', async () => {
	const project = loadProject();
	const origin = testOrigin();
	const api = fakeApi();
	const saved = [];
	await runDeploy({ project, origin, api, saveMapping: (...a) => saved.push(a) });

	const creates = api.calls.filter((c) => c[0].startsWith('create'));
	assert.equal(creates.filter((c) => c[0] === 'createConnection').length, 1);
	assert.equal(creates.filter((c) => c[0] === 'createWebhook').length, 2);
	assert.equal(creates.filter((c) => c[0] === 'createFunction').length, 5);
	assert.equal(creates.filter((c) => c[0] === 'createRpc').length, 2);
	assert.equal(creates.filter((c) => c[0] === 'createModule').length, 14);
	assert.equal(saved.length, 24);

	const connection = origin.idMapping.connection.find((m) => m.local === 'ksefcanvas').remote;
	const webhookFor = (id) => origin.idMapping.webhook.find((m) => m.local === id).remote;
	for (const [, body] of creates.filter((c) => c[0] === 'createWebhook')) {
		assert.equal(body.type, 'web');
		assert.equal(body.connection, connection);
	}
	const moduleBody = (name) => creates.find((c) => c[0] === 'createModule' && c[1].name === name)[1];
	assert.deepEqual(
		{ ...moduleBody('invoiceAccepted') },
		{ name: 'invoiceAccepted', typeId: MODULE_TYPE_IDS.instant_trigger, label: 'Invoice Accepted in KSeF', description: moduleBody('invoiceAccepted').description, connection, webhook: webhookFor('invoiceAccepted'), crud: null },
	);
	assert.equal(moduleBody('createDraft').typeId, 4);
	assert.equal(moduleBody('createDraft').crud, 'create');
	assert.equal(moduleBody('getDraft').crud, 'read');
	assert.equal(moduleBody('findClient').typeId, 9);
	assert.equal(moduleBody('makeApiCall').typeId, 12);
	for (const [, body] of creates.filter((c) => c[0] === 'createRpc')) assert.equal(body.connection, connection);

	const sections = (name) => api.calls.filter((c) => c[0] === 'setModuleSection' && c[1] === name).map((c) => c[2]);
	assert.deepEqual(sections('createDraft'), ['api', 'parameters', 'expect', 'interface', 'samples', 'scope']);
	assert.deepEqual(
		api.calls.filter((c) => c[0] === 'setWebhookSection' && c[1] === webhookFor('invoiceRejected')).map((c) => c[2]),
		['api', 'parameters', 'attach', 'detach', 'update', 'scope'],
	);
	assert.deepEqual(api.calls.filter((c) => c[0] === 'setFunctionCode' && c[1] === 'ksefErrorMessage').map((c) => c[2]), ['code', 'test']);

	// Order: connection before anything that references it; webhooks before the triggers; app groups after the modules.
	const index = (pred) => api.calls.findIndex(pred);
	assert.ok(index((c) => c[0] === 'createConnection') < index((c) => c[0] === 'createRpc'));
	assert.ok(index((c) => c[0] === 'createFunction') < index((c) => c[0] === 'createModule'));
	assert.ok(index((c) => c[0] === 'createWebhook') < index((c) => c[0] === 'createModule' && c[1].name === 'invoiceAccepted'));
	assert.ok(index((c) => c[0] === 'setAppSection' && c[1] === 'groups') > index((c) => c[0] === 'setModuleSection'));
	assert.equal(api.calls.filter((c) => c[0] === 'setReadme').length, 1);
});

test('a second deploy updates the paired components and creates nothing', async () => {
	const project = loadProject();
	const origin = testOrigin();
	const first = fakeApi();
	await runDeploy({ project, origin, api: first, saveMapping: () => {} });
	const again = fakeApi(first.state);
	const saved = [];
	const { warnings } = await runDeploy({ project, origin, api: again, saveMapping: (...a) => saved.push(a) });
	assert.equal(again.calls.filter((c) => c[0].startsWith('create')).length, 0);
	assert.equal(saved.length, 0);
	assert.equal(again.calls.filter((c) => c[0] === 'updateModule').length, 14);
	assert.deepEqual(warnings, []);
});

test('an unpaired remote connection with the same label stops the deploy instead of creating a duplicate', async () => {
	const api = fakeApi({ connections: [{ name: 'ksef-canvas', label: 'KSeF Canvas', type: 'basic' }] });
	await assert.rejects(runDeploy({ project: loadProject(), origin: testOrigin(), api, saveMapping: () => {} }), /already has an unpaired connection labelled "KSeF Canvas" \(ksef-canvas\)/);
	assert.equal(api.calls.filter((c) => c[0].startsWith('create')).length, 0);
});

test('remote functions, RPCs and modules with the local name are paired, not created again', async () => {
	const project = loadProject();
	const names = (type) => Object.keys(project.makecomapp.components[type]).map((name) => ({ name, label: name }));
	const api = fakeApi({ functions: names('function'), rpcs: names('rpc'), modules: names('module').map((m) => ({ ...m, typeId: undefined })) });
	const origin = testOrigin();
	await runDeploy({ project, origin, api, saveMapping: () => {} });
	assert.equal(api.calls.filter((c) => ['createFunction', 'createRpc', 'createModule'].includes(c[0])).length, 0);
	assert.equal(origin.idMapping.module.length, 14);
});

test('a refused function create explains that Make support must enable IML functions', async () => {
	const api = fakeApi({ failFunctionCreate: true });
	await assert.rejects(runDeploy({ project: loadProject(), origin: testOrigin(), api, saveMapping: () => {} }), /Make support enables them/);
});

test('a missing app is reported before anything is created', async () => {
	const api = fakeApi();
	api.getApp = async () => {
		const e = new Error('404');
		e.status = 404;
		throw e;
	};
	await assert.rejects(runDeploy({ project: loadProject(), origin: testOrigin(), api, saveMapping: () => {} }), /does not exist in this Make zone/);
	assert.equal(api.calls.length, 0);
});

test('the API client sends the token only as "Authorization: Token" and keeps it out of errors', async () => {
	const token = 'make-token-not-real-0123456789';
	const seen = [];
	const fetchImpl = async (url, init) => {
		seen.push({ url, init });
		if (init.method === 'PUT') return new Response(JSON.stringify({ message: `bad body for ${token}` }), { status: 400 });
		return new Response(JSON.stringify({ app: { name: 'x' } }), { status: 200 });
	};
	const api = createMakeApi({ zone: 'eu1.make.com', token, fetchImpl });
	await api.getApp('ksef-canvas-test', 1);
	assert.equal(seen[0].url, 'https://eu1.make.com/api/v2/sdk/apps/ksef-canvas-test/1');
	assert.equal(seen[0].init.headers.Authorization, `Token ${token}`);
	const error = await api.setModuleSection('ksef-canvas-test', 1, 'createDraft', 'expect', '[]').catch((e) => e);
	assert.equal(seen[1].url, 'https://eu1.make.com/api/v2/sdk/apps/ksef-canvas-test/1/modules/createDraft/expect');
	assert.equal(seen[1].init.headers['Content-Type'], 'application/jsonc');
	assert.equal(error.status, 400);
	assert.ok(!error.message.includes(token));
});

test('zones come only from Make origin URLs', () => {
	assert.equal(zoneFromBaseUrl('https://eu1.make.com/api'), 'eu1.make.com');
	assert.equal(zoneFromBaseUrl('https://us2.make.com/api/'), 'us2.make.com');
	assert.equal(zoneFromBaseUrl('https://evil.example/api'), null);
	assert.equal(zoneFromBaseUrl('-FILL-ME-'), null);
});
