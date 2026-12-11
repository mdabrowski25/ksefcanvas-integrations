// Turns the local Make project (src/makecomapp.json and its code files) into Make SDK Apps API calls.
// buildPlan() is offline and pure. runDeploy() performs the plan through an API object (./make-api.mjs, or a fake in
// tests) and reports every remote component it creates through saveMapping(), so an interrupted run never creates the
// same component twice.
import { readFileSync } from 'node:fs';

/** Make module type ids (Make API: POST /sdk/apps/{app}/{version}/modules, `typeId`). */
export const MODULE_TYPE_IDS = { trigger: 1, action: 4, search: 9, instant_trigger: 10, responder: 11, universal: 12 };

/** Local code type -> Make API section, per component type. `common` (client secrets) is never deployed. */
export const SECTIONS = {
	connection: { communication: 'api', params: 'parameters' },
	webhook: { communication: 'api', params: 'parameters', attach: 'attach', detach: 'detach', update: 'update', requiredScope: 'scope' },
	module: { communication: 'api', epoch: 'epoch', staticParams: 'parameters', mappableParams: 'expect', interface: 'interface', samples: 'samples', scope: 'scope' },
	rpc: { communication: 'api', params: 'parameters' },
};

/** Connections first (everything references them), then functions and RPCs (used by module parameters), webhooks
 * (used by instant triggers), modules, and the app's Base, groups and readme last (groups list the modules). */
export const ORDER = ['connection', 'function', 'rpc', 'webhook', 'module'];

/** Remote name of a local component: a string, `null` (deliberately not paired: skip) or `undefined` (not deployed yet). */
export function remoteName(origin, type, id) {
	const entry = origin?.idMapping?.[type]?.find((m) => m.local === id);
	return entry ? entry.remote : undefined;
}

function codesOf(project, type, id) {
	return project.codes.filter((c) => c.componentType === type && c.id === id);
}

function sectionsOf(project, type, id) {
	if (type === 'function') return codesOf(project, type, id).map((c) => ({ section: c.codeType, code: c }));
	const map = SECTIONS[type];
	return codesOf(project, type, id)
		.filter((c) => map[c.codeType])
		.map((c) => ({ section: map[c.codeType], code: c }));
}

/**
 * Offline plan: what a deploy to `origin` would do, in order.
 * @returns {{ steps: Array<{type: string, id: string, action: 'create'|'update'|'skip', remote?: string|null, sections: string[], notes: string[]}>, general: string[] }}
 */
export function buildPlan(project, origin) {
	const steps = [];
	for (const type of ORDER) {
		for (const [id, meta] of Object.entries(project.makecomapp.components?.[type] ?? {})) {
			if (!meta) continue;
			const remote = remoteName(origin, type, id);
			const notes = [];
			if (type === 'module' && !(meta.moduleType in MODULE_TYPE_IDS)) notes.push(`unknown moduleType "${meta.moduleType}"`);
			if (type === 'connection' && meta.codeFiles?.common) notes.push('common data is not deployed: set client secrets in Make');
			steps.push({
				type,
				id,
				action: remote === null ? 'skip' : remote === undefined ? 'create' : 'update',
				remote,
				sections: remote === null ? [] : sectionsOf(project, type, id).map((s) => s.section),
				notes,
			});
		}
	}
	const general = ['base', 'groups', 'readme'].filter((codeType) => project.codes.some((c) => c.componentType === 'general' && c.codeType === codeType));
	return { steps, general };
}

const raw = (code) => readFileSync(code.path, 'utf8').replace(/^﻿/, '');

/**
 * Deploys the project. Stops at the first failure; components created before it are already saved through saveMapping.
 * @param {{ project: object, origin: object, api: object, log?: (line: string) => void,
 *           saveMapping: (type: string, local: string, remote: string) => void }} options
 */
export async function runDeploy({ project, origin, api, log = () => {}, saveMapping }) {
	const app = origin.appId;
	const version = origin.appVersion;
	const components = project.makecomapp.components ?? {};
	const mapped = (type, id) => remoteName(origin, type, id);
	const connectionName = (id) => (id ? mapped('connection', id) ?? null : null);
	const warnings = [];

	try {
		await api.getApp(app, version);
	} catch (error) {
		if (error.status === 404) throw new Error(`The app "${app}" version ${version} does not exist in this Make zone. Create it in Make first (see README).`);
		throw error;
	}

	const remember = (type, id, remote) => {
		origin.idMapping[type] = [...(origin.idMapping[type] ?? []).filter((m) => m.local !== id), { local: id, remote }];
		saveMapping(type, id, remote);
	};

	// Components whose name Make generates (connections, webhooks): find a created one by label, never guess.
	const adoptOrCreateGenerated = async (type, id, label, list, create) => {
		const before = [...(await list())];
		const pairedRemotes = new Set((origin.idMapping[type] ?? []).map((m) => m.remote));
		const sameLabel = before.filter((r) => r.label === label && !pairedRemotes.has(r.name));
		if (sameLabel.length) {
			throw new Error(
				`Make already has an unpaired ${type} labelled "${label}" (${sameLabel.map((r) => r.name).join(', ')}). ` +
					`Pair it in src/makecomapp.json origins[].idMapping.${type} ({"local": "${id}", "remote": "<name>"}) or delete it in Make, then run again.`,
			);
		}
		const created = await create();
		let name = created?.name;
		if (!name) {
			const after = await list();
			const fresh = after.filter((r) => r.label === label && !before.some((b) => b.name === r.name));
			if (fresh.length !== 1) throw new Error(`Created a ${type} labelled "${label}" but could not tell its name. Pair it by hand in idMapping before running again.`);
			name = fresh[0].name;
		}
		remember(type, id, name);
		log(`created ${type} ${id} -> ${name}`);
		return name;
	};

	// Components we name ourselves (functions, RPCs, modules): adopt a remote with the same name instead of creating it.
	const adoptOrCreateNamed = async (type, id, list, create) => {
		const existing = (await list()).find((r) => r.name === id);
		if (existing) {
			remember(type, id, id);
			log(`paired ${type} ${id} with the existing remote ${type} of the same name`);
			return { name: id, created: false, remote: existing };
		}
		await create();
		remember(type, id, id);
		log(`created ${type} ${id}`);
		return { name: id, created: true };
	};

	for (const type of ORDER) {
		for (const [id, meta] of Object.entries(components[type] ?? {})) {
			if (!meta) continue;
			let name = mapped(type, id);
			if (name === null) {
				log(`skipped ${type} ${id} (paired with null)`);
				continue;
			}
			const created = name === undefined;

			if (type === 'connection') {
				if (created) {
					name = await adoptOrCreateGenerated(type, id, meta.label, () => api.listConnections(app), () =>
						api.createConnection(app, { type: meta.connectionType, label: meta.label }),
					);
				} else {
					await api.updateConnection(name, { label: meta.label });
				}
				if (meta.codeFiles?.common) warnings.push(`connection ${id}: common data is not deployed; set it in Make if needed`);
				for (const { section, code } of sectionsOf(project, type, id)) await api.setConnectionSection(name, section, raw(code));
			}

			if (type === 'function') {
				if (created) {
					try {
						({ name } = await adoptOrCreateNamed(type, id, () => api.listFunctions(app, version), () => api.createFunction(app, version, { name: id })));
					} catch (error) {
						if ([403, 404].includes(error.status)) {
							throw new Error(`${error.message}. Custom IML functions are off until Make support enables them for this app (README, step 1).`);
						}
						throw error;
					}
				}
				for (const { section, code } of sectionsOf(project, type, id)) await api.setFunctionCode(app, version, name, section, raw(code));
			}

			if (type === 'rpc') {
				const body = { label: meta.label, connection: connectionName(meta.connection) };
				if (created) {
					({ name } = await adoptOrCreateNamed(type, id, () => api.listRpcs(app, version), () => api.createRpc(app, version, { name: id, ...body })));
				}
				await api.updateRpc(app, version, name, { ...body, altConnection: connectionName(meta.altConnection) });
				for (const { section, code } of sectionsOf(project, type, id)) await api.setRpcSection(app, version, name, section, raw(code));
			}

			if (type === 'webhook') {
				const links = { connection: connectionName(meta.connection), altConnection: connectionName(meta.altConnection) };
				if (created) {
					name = await adoptOrCreateGenerated(type, id, meta.label, () => api.listWebhooks(app), () =>
						api.createWebhook(app, { type: meta.webhookType, label: meta.label, connection: links.connection }),
					);
				}
				await api.updateWebhook(name, { label: meta.label, ...links });
				for (const { section, code } of sectionsOf(project, type, id)) await api.setWebhookSection(name, section, raw(code));
			}

			if (type === 'module') {
				const typeId = MODULE_TYPE_IDS[meta.moduleType];
				if (!typeId) throw new Error(`module ${id}: unknown moduleType "${meta.moduleType}"`);
				const webhook = meta.webhook ? mapped('webhook', meta.webhook) : null;
				if (meta.webhook && !webhook) throw new Error(`module ${id}: its webhook "${meta.webhook}" is not deployed`);
				const connection = connectionName(meta.connection);
				let remote;
				if (created) {
					const result = await adoptOrCreateNamed(type, id, () => api.listModules(app, version), () =>
						api.createModule(app, version, {
							name: id,
							typeId,
							label: meta.label,
							description: meta.description ?? '',
							connection,
							webhook,
							crud: meta.actionCrud ?? null,
						}),
					);
					name = result.name;
					remote = result.created ? null : result.remote;
				} else {
					remote = (await api.listModules(app, version)).find((m) => m.name === name);
				}
				if (remote) {
					await api.updateModule(app, version, name, { label: meta.label, description: meta.description ?? '', connection });
					// The API cannot change these after creation; say so instead of silently leaving a difference.
					if (remote.typeId !== undefined && remote.typeId !== typeId) warnings.push(`module ${id}: type differs in Make (${remote.typeId}, local ${typeId}); recreate it in Make`);
					if (remote.webhook !== undefined && (remote.webhook ?? null) !== webhook) warnings.push(`module ${id}: webhook differs in Make (${remote.webhook}); change it in Make's web editor`);
					if (remote.crud !== undefined && (remote.crud ?? null) !== (meta.actionCrud ?? null)) warnings.push(`module ${id}: action type differs in Make (${remote.crud}); change it in Make's web editor`);
				}
				for (const { section, code } of sectionsOf(project, type, id)) await api.setModuleSection(app, version, name, section, raw(code));
			}
			log(`deployed ${type} ${id}`);
		}
	}

	for (const code of project.codes.filter((c) => c.componentType === 'general')) {
		if (code.codeType === 'base' || code.codeType === 'groups') await api.setAppSection(app, version, code.codeType, raw(code));
		if (code.codeType === 'readme') await api.setReadme(app, version, raw(code));
		if (['base', 'groups', 'readme'].includes(code.codeType)) log(`deployed app ${code.codeType}`);
	}
	return { warnings };
}
