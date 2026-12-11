#!/usr/bin/env node
// Deploys the local Make project in ../src to a custom app in Make through Make's SDK Apps API (the API behind
// @makehq/cli and @makehq/sdk). The Make Apps Editor for VS Code, which used to do this, is deprecated, and
// @makehq/cli 1.4.0 cannot yet set a module's webhook or action type, a webhook's connection or a webhook's update
// section, which this app needs. See ../README.md, "Deploy and update".
//
// Usage:
//   npm run deploy                              Dry run (default): checks the project and prints the plan. No network.
//   npm run deploy -- --apply                   Deploys to origins[0]. Needs MAKE_API_TOKEN and a filled origin.
//   npm run deploy -- --apply --origin=2        Deploys to the second origin (for example a separate test app).
//
// The Make API token is read from the MAKE_API_TOKEN environment variable only. It is never printed, written to a file
// or passed as a command-line argument. Every component the deploy creates is recorded at once in
// src/makecomapp.json (origins[].idMapping): commit that file afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SRC_DIR, loadProject, unfilledOrigins } from './lib/project.mjs';
import { buildPlan, runDeploy } from './lib/deploy-plan.mjs';
import { createMakeApi, zoneFromBaseUrl } from './lib/make-api.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const originArg = args.find((a) => a.startsWith('--origin='));
const unknown = args.filter((a) => a !== '--apply' && a !== originArg);
const originIndex = originArg ? Number(originArg.slice('--origin='.length)) - 1 : 0;
if (unknown.length || !Number.isInteger(originIndex) || originIndex < 0) {
	console.error(`Unknown option(s): ${unknown.join(' ') || originArg}. Use --apply and, optionally, --origin=<number>.`);
	process.exit(2);
}

let project;
try {
	project = loadProject();
} catch (error) {
	console.error(`The local project is not valid: ${error.message}`);
	process.exit(1);
}
const manifestPath = join(SRC_DIR, 'makecomapp.json');
const origins = project.makecomapp.origins ?? [];
const origin = origins[originIndex];
if (!origin) {
	console.error(`src/makecomapp.json has no origin ${originIndex + 1}.`);
	process.exit(2);
}

console.log(apply ? 'Deploy to Make' : 'Dry run (nothing is sent to Make; add --apply to deploy)');
console.log(`Project: ${relative(process.cwd(), manifestPath) || 'makecomapp.json'} (${project.codes.length} code files)`);
console.log(`Origin ${originIndex + 1}: ${origin.label} | ${origin.baseUrl} | app ${origin.appId} v${origin.appVersion}`);

const plan = buildPlan(project, origin);
for (const type of ['connection', 'function', 'rpc', 'webhook', 'module']) {
	const steps = plan.steps.filter((s) => s.type === type);
	if (!steps.length) continue;
	const lines = steps.map((s) => {
		const target = s.action === 'create' ? 'create' : s.action === 'skip' ? 'skip (paired with null)' : `update ${s.remote}`;
		const sections = s.sections.length ? `; ${s.sections.join(', ')}` : '';
		const notes = s.notes.length ? ` [${s.notes.join('; ')}]` : '';
		return `${s.id}: ${target}${sections}${notes}`;
	});
	console.log(`${type} (${steps.length}):\n  ${lines.join('\n  ')}`);
}
console.log(`app: ${plan.general.join(', ')}`);

const problems = [];
if (unfilledOrigins(project.makecomapp).includes(origin)) {
	problems.push('src/makecomapp.json still has "-FILL-ME-" placeholders in this origin: set label, baseUrl (for example https://eu1.make.com/api) and appId (the app name Make shows) of the app you created in Make.');
} else if (!zoneFromBaseUrl(origin.baseUrl)) {
	problems.push(`Origin "${origin.label}": baseUrl must look like https://eu1.make.com/api (your Make zone).`);
}
if (apply && !process.env.MAKE_API_TOKEN) {
	problems.push('MAKE_API_TOKEN is not set. Create a Make API token with the sdk-apps:read and sdk-apps:write scopes and export it for this command only.');
}
if (problems.length) {
	for (const p of problems) console.log(`${apply ? 'Blocked' : 'To do before --apply'}: ${p}`);
	if (apply) process.exit(1);
}
if (!apply) {
	console.log('Dry run finished. Run "npm test" first, then "npm run deploy -- --apply".');
	process.exit(0);
}

// Writes one pairing into makecomapp.json at once, keeping the file's indentation and line endings.
const saveMapping = (type, local, remote) => {
	const text = readFileSync(manifestPath, 'utf8');
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const json = JSON.parse(text);
	const target = json.origins[originIndex];
	target.idMapping[type] = [...(target.idMapping[type] ?? []).filter((m) => m.local !== local), { local, remote }];
	writeFileSync(manifestPath, JSON.stringify(json, null, 4).replace(/\n/g, eol) + (text.endsWith('\n') ? eol : ''));
};

const api = createMakeApi({ zone: zoneFromBaseUrl(origin.baseUrl), token: process.env.MAKE_API_TOKEN });
try {
	const { warnings } = await runDeploy({ project, origin, api, saveMapping, log: (line) => console.log(line) });
	for (const w of warnings) console.log(`Check: ${w}`);
	console.log('Deployed. Commit src/makecomapp.json (the pairings in origins[].idMapping), then run each IML function test in Make.');
} catch (error) {
	console.error(`Stopped: ${error.message}`);
	console.error('Components created before this point are recorded in src/makecomapp.json, so running again continues from here.');
	process.exit(1);
}
