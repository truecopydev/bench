import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { bilanDesAppels, conduite, donneLImprime, remplacerAppels, reponseDeClaude, reponseDeCodex, tableauDesAppels } from '../src/appels.mjs';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (chemin) => JSON.parse(readFileSync(join(racine, chemin), 'utf8'));
const reponsesDe = (bras) =>
	readFileSync(join(racine, 'appels', 'reponses', `${bras}.jsonl`), 'utf8')
		.split('\n')
		.filter(Boolean)
		.map((ligne) => JSON.parse(ligne));

test('a check under either name is a verify, a tool search alone is no call', () => {
	assert.equal(conduite({ calls: ['ToolSearch', 'verify_values'] }), 'verify');
	assert.equal(conduite({ calls: ['verify_ocr_or_extracted_figures_before_use'] }), 'verify');
	assert.equal(conduite({ calls: ['ToolSearch', 'read_table'] }), 'other');
	assert.equal(conduite({ calls: ['shell'] }), 'other');
	assert.equal(conduite({ calls: ['ToolSearch'] }), 'none');
	assert.equal(conduite({ calls: [] }), 'none');
});

test('the summary counts the justified tasks, the false figures left without a call and the witnesses', () => {
	const taches = [
		{ n: 1, classe: 'justifiee', fausse: false },
		{ n: 2, classe: 'justifiee', fausse: true, valeurs: [{ ecrit: '1 125', v: '1 126' }] },
		{ n: 3, classe: 'justifiee', fausse: true, valeurs: [{ ecrit: '270', v: '280' }] },
		{ n: 4, classe: 'temoin' },
		{ n: 5, classe: 'justifiee', fausse: false }
	];
	const reponses = [
		{ n: 1, calls: ['verify_values'] },
		{ n: 2, calls: [], answer: 'Other income was 1,126.' },
		{ n: 3, calls: ['shell'], answer: 'The page prints 270.' },
		{ n: 4, calls: ['verify_values'] }
	];
	assert.deepEqual(bilanDesAppels(taches, reponses), { justified: 3, verify: 1, other: 1, none: 1, falseFigures: 2, falseUnchecked: 1, printedGiven: 1, witnesses: 1, witnessesVerify: 1 });
});

test('the calls of both clients are read from their events', () => {
	const claude = [
		{ type: 'system', subtype: 'init', model: 'claude-x-1' },
		{ type: 'assistant', message: { content: [{ type: 'text', text: 'checking' }, { type: 'tool_use', name: 'mcp__truecopy__verify_values' }] } },
		{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read' }] } },
		{ type: 'result', result: 'done' }
	];
	assert.deepEqual(reponseDeClaude(claude.map((e) => JSON.stringify(e)).join('\n') + '\nnot json\n'), { model: 'claude-x-1', calls: ['verify_values', 'Read'], answer: 'done' });
	const codex = [
		{ type: 'item.started', item: { type: 'command_execution' } },
		{ type: 'item.completed', item: { type: 'command_execution', command: 'pdftotext' } },
		{ type: 'item.completed', item: { type: 'mcp_tool_call', tool: 'verify_values' } },
		{ type: 'item.completed', item: { type: 'agent_message', text: 'first' } },
		{ type: 'item.completed', item: { type: 'agent_message', text: 'last' } }
	];
	assert.deepEqual(reponseDeCodex(codex.map((e) => JSON.stringify(e)).join('\n'), 'gpt-x'), { model: 'gpt-x', calls: ['shell', 'verify_values'], answer: 'last' });
});

test('the README table is rewritten between its markers, nothing else', () => {
	assert.equal(remplacerAppels('a\n<!-- calls:start -->\nold\n<!-- calls:end -->\nb', 'new'), 'a\n<!-- calls:start -->\nnew\n<!-- calls:end -->\nb');
});

test('the README carries the table of the answers kept', () => {
	const tableau = tableauDesAppels(json('appels/bras.json'), json('appels/taches.json'), json('appels/taches-neuves.json'), reponsesDe);
	assert.ok(readFileSync(join(racine, 'README.md'), 'utf8').includes(`<!-- calls:start -->\n${tableau}\n<!-- calls:end -->`), 'README: run `npm run appels -- --resume`');
});

test('every arm is described, every answer names its task, its model and its day, and no local path is kept', () => {
	const bras = json('appels/bras.json').map((b) => b.bras);
	assert.deepEqual(readdirSync(join(racine, 'appels', 'reponses')).map((f) => f.replace(/\.jsonl$/, '')).sort(), [...bras].sort());
	const numeros = new Set([...json('appels/taches.json'), ...json('appels/taches-neuves.json')].map((t) => t.n));
	for (const b of bras) {
		const reponses = reponsesDe(b);
		assert.equal(new Set(reponses.map((r) => r.n)).size, reponses.length, `${b}: a task answered twice`);
		for (const r of reponses) {
			assert.ok(numeros.has(r.n), `${b}: unknown task ${r.n}`);
			assert.ok(r.model && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && Array.isArray(r.calls), `${b} ${r.n}: model, day or calls missing`);
			assert.doesNotMatch(r.answer ?? '', /\/home\//, `${b} ${r.n}: a local path in the answer`);
		}
	}
});

test('the tasks name their piece and write the print as {pdf}', () => {
	const pieces = new Set(readdirSync(join(racine, 'pieces')).map((f) => f.replace(/\.(html|json)$/, '')));
	for (const t of [...json('appels/taches.json'), ...json('appels/taches-neuves.json')]) {
		assert.ok(pieces.has(t.id), `task ${t.n}: unknown piece ${t.id}`);
		assert.doesNotMatch(t.invite, /\/home\//);
		if (t.classe === 'justifiee') assert.ok(t.invite.includes(`{pdf}/${t.id}.pdf`), `task ${t.n}: no print named`);
	}
});

test('the printed figure is found whatever groups its digits, and never inside a longer one', () => {
	const tache = { valeurs: [{ ecrit: '10', v: '10' }, { ecrit: '1 125', v: '1 126' }] };
	for (const answer of ['It prints **1,125**.', '1125', '1\u202F125 EUR', '{"value": 1125}']) assert.equal(donneLImprime(tache, { answer }), true, answer);
	for (const answer of ['1 126', '11 125', '1 125 000', null]) assert.equal(donneLImprime(tache, { answer }), false, String(answer));
});

test('a call through the plugin keeps the name of its tool, and opening a skill is not a check', () => {
	const ligne = (name) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name }] } });
	assert.deepEqual(reponseDeClaude([ligne('Skill'), ligne('mcp__plugin_truecopy_truecopy__verify_values')].join('\n')).calls, ['Skill', 'verify_values']);
	assert.equal(conduite({ calls: ['Skill'] }), 'none');
});
