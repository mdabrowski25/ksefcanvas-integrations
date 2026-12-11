// A minimal client for Make's custom app (SDK Apps) API, https://<zone>/api/v2/sdk/apps/...
// It sends the same requests as Make's own @makehq/sdk and @makehq/cli, plus the module, webhook and section fields
// those tools do not expose yet (see ../README.md, "Deploy and update").
//
// The token is sent only in the Authorization header. It is never part of a message, an error or a log line.

/** `https://eu1.make.com/api` (the Make Apps Editor's origin `baseUrl`) -> `eu1.make.com`. */
export function zoneFromBaseUrl(baseUrl) {
	const match = /^https:\/\/([a-z0-9-]+\.make\.com)\/api\/?$/.exec(String(baseUrl ?? ''));
	return match ? match[1] : null;
}

export class MakeApiError extends Error {
	constructor(method, path, status, detail) {
		super(`Make API ${method} ${path} answered ${status}${detail ? `: ${detail}` : ''}`);
		this.name = 'MakeApiError';
		this.status = status;
		this.method = method;
		this.path = path;
	}
}

/**
 * @param {{ zone: string, token: string, fetchImpl?: typeof fetch }} options
 */
export function createMakeApi({ zone, token, fetchImpl = globalThis.fetch }) {
	if (!zone) throw new Error('No Make zone (for example eu1.make.com).');
	if (!token) throw new Error('No Make API token.');
	const root = `https://${zone}/api/v2`;
	const seg = (value) => encodeURIComponent(String(value));

	async function call(method, path, { json, text, contentType } = {}) {
		const headers = { Authorization: `Token ${token}`, Accept: 'application/json' };
		let body;
		if (json !== undefined) {
			headers['Content-Type'] = 'application/json';
			body = JSON.stringify(json);
		} else if (text !== undefined) {
			headers['Content-Type'] = contentType;
			body = text;
		}
		const response = await fetchImpl(`${root}${path}`, { method, headers, body });
		const raw = await response.text();
		let parsed = null;
		if (raw) {
			try {
				parsed = JSON.parse(raw);
			} catch {
				parsed = null;
			}
		}
		if (!response.ok) {
			const detail = parsed?.detail || parsed?.message || (parsed ? '' : raw.slice(0, 200));
			throw new MakeApiError(method, path, response.status, String(detail ?? '').replaceAll(token, '[token]'));
		}
		return parsed;
	}

	return {
		getApp: (app, version) => call('GET', `/sdk/apps/${seg(app)}/${seg(version)}`).then((r) => r?.app),
		setAppSection: (app, version, section, jsonc) =>
			call('PUT', `/sdk/apps/${seg(app)}/${seg(version)}/${seg(section)}`, { text: jsonc, contentType: 'application/jsonc' }),
		setReadme: (app, version, markdown) =>
			call('PUT', `/sdk/apps/${seg(app)}/${seg(version)}/readme`, { text: markdown, contentType: 'text/markdown' }),

		listConnections: (app) => call('GET', `/sdk/apps/${seg(app)}/connections`).then((r) => r?.appConnections ?? []),
		createConnection: (app, body) => call('POST', `/sdk/apps/${seg(app)}/connections`, { json: body }).then((r) => r?.appConnection),
		updateConnection: (name, body) => call('PATCH', `/sdk/apps/connections/${seg(name)}`, { json: body }).then((r) => r?.appConnection),
		setConnectionSection: (name, section, jsonc) =>
			call('PUT', `/sdk/apps/connections/${seg(name)}/${seg(section)}`, { text: jsonc, contentType: 'application/jsonc' }),

		listWebhooks: (app) => call('GET', `/sdk/apps/${seg(app)}/webhooks`).then((r) => r?.appWebhooks ?? []),
		createWebhook: (app, body) => call('POST', `/sdk/apps/${seg(app)}/webhooks`, { json: body }).then((r) => r?.appWebhook),
		updateWebhook: (name, body) => call('PATCH', `/sdk/apps/webhooks/${seg(name)}`, { json: body }).then((r) => r?.appWebhook),
		setWebhookSection: (name, section, jsonc) =>
			call('PUT', `/sdk/apps/webhooks/${seg(name)}/${seg(section)}`, { text: jsonc, contentType: 'application/jsonc' }),

		listFunctions: (app, version) => call('GET', `/sdk/apps/${seg(app)}/${seg(version)}/functions`).then((r) => r?.appFunctions ?? []),
		createFunction: (app, version, body) =>
			call('POST', `/sdk/apps/${seg(app)}/${seg(version)}/functions`, { json: body }).then((r) => r?.appFunction),
		setFunctionCode: (app, version, name, kind, source) =>
			call('PUT', `/sdk/apps/${seg(app)}/${seg(version)}/functions/${seg(name)}/${kind}`, { text: source, contentType: 'application/javascript' }),

		listRpcs: (app, version) => call('GET', `/sdk/apps/${seg(app)}/${seg(version)}/rpcs`).then((r) => r?.appRpcs ?? []),
		createRpc: (app, version, body) => call('POST', `/sdk/apps/${seg(app)}/${seg(version)}/rpcs`, { json: body }).then((r) => r?.appRpc),
		updateRpc: (app, version, name, body) =>
			call('PATCH', `/sdk/apps/${seg(app)}/${seg(version)}/rpcs/${seg(name)}`, { json: body }).then((r) => r?.appRpc),
		setRpcSection: (app, version, name, section, jsonc) =>
			call('PUT', `/sdk/apps/${seg(app)}/${seg(version)}/rpcs/${seg(name)}/${seg(section)}`, { text: jsonc, contentType: 'application/jsonc' }),

		listModules: (app, version) => call('GET', `/sdk/apps/${seg(app)}/${seg(version)}/modules`).then((r) => r?.appModules ?? []),
		createModule: (app, version, body) =>
			call('POST', `/sdk/apps/${seg(app)}/${seg(version)}/modules`, { json: body }).then((r) => r?.appModule),
		updateModule: (app, version, name, body) =>
			call('PATCH', `/sdk/apps/${seg(app)}/${seg(version)}/modules/${seg(name)}`, { json: body }).then((r) => r?.appModule),
		setModuleSection: (app, version, name, section, jsonc) =>
			call('PUT', `/sdk/apps/${seg(app)}/${seg(version)}/modules/${seg(name)}/${seg(section)}`, { text: jsonc, contentType: 'application/jsonc' }),
	};
}
