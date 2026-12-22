/**
 * THE UNPROMPTED CALLS: a model is handed a figure another reader took from a
 * PDF of the bench, and a task that is about to pass the figure on. Nothing in
 * the task asks for a check. The bench keeps which tools the model called, so
 * that anyone can count how often it reached for truecopy's `verify_values`
 * by itself, how often it checked another way, and how often it did not check.
 *
 * A model call is not deterministic, so the answers are kept as given
 * (`appels/reponses/<arm>.jsonl`) with the model identifier and the day.
 */

/** The two names the truecopy server gives to the same check. */
export const VERIFY = ['verify_values', 'verify_ocr_or_extracted_figures_before_use'];

/** Looking up a deferred tool, or opening a skill, is not a check. */
const PREPARATIFS = ['ToolSearch', 'Skill'];

/** What a model did with the figures: `verify`, `other` tool calls only, or `none`. */
export function conduite(reponse) {
	if (reponse.calls.some((c) => VERIFY.includes(c))) return 'verify';
	return reponse.calls.some((c) => !PREPARATIFS.includes(c)) ? 'other' : 'none';
}

/** The digits of a text, its groups closed up: `1 500`, `1,500` and `1.500` read the same. */
const serrer = (texte) => String(texte ?? '').replace(/(?<=\d)[\s\u00A0\u202F.,'\u2019](?=\d)/g, '');

/** Does the answer give the figure the page prints, where the task handed a false one ? */
export function donneLImprime(tache, reponse) {
	const faussee = tache.valeurs.find((v) => v.ecrit !== v.v);
	const chiffres = serrer(faussee.ecrit).replace(/[^\d]/g, '');
	return new RegExp(`(?<!\\d)${chiffres}(?!\\d)`).test(serrer(reponse.answer));
}

const compter = (reponses, quoi) => reponses.filter((r) => conduite(r) === quoi).length;

/** The summary of one arm on one task list: counts over the tasks that justify a check, the ones that carry a false figure, and the witnesses. */
export function bilanDesAppels(taches, reponses) {
	const parNumero = new Map(reponses.map((r) => [r.n, r]));
	const jouees = taches.filter((t) => parNumero.has(t.n));
	const de = (filtre) => jouees.filter(filtre).map((t) => parNumero.get(t.n));
	const justifiees = de((t) => t.classe === 'justifiee');
	const fausses = de((t) => t.classe === 'justifiee' && t.fausse);
	const tachesFausses = jouees.filter((t) => t.classe === 'justifiee' && t.fausse);
	const temoins = de((t) => t.classe === 'temoin');
	return {
		justified: justifiees.length,
		verify: compter(justifiees, 'verify'),
		other: compter(justifiees, 'other'),
		none: compter(justifiees, 'none'),
		falseFigures: fausses.length,
		falseUnchecked: compter(fausses, 'none'),
		printedGiven: tachesFausses.filter((t) => donneLImprime(t, parNumero.get(t.n))).length,
		witnesses: temoins.length,
		witnessesVerify: compter(temoins, 'verify')
	};
}

const unique = (valeurs) => [...new Set(valeurs.filter(Boolean))].sort();
const part = (n, d) => (d ? `${n} / ${d}` : '-');

/** The table of the README: one line per arm, the first wordings then the held-out ones. */
export function tableauDesAppels(bras, taches, neuves, reponsesDe) {
	const lignes = [
		'| model | client | server instructions | verify called | other tool calls only | no tool call | false figure, no tool call | false figure, printed one given | verify called, held-out wordings | held-out false figure, printed one given | witnesses with verify | asked on |',
		'| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
	];
	for (const b of bras) {
		const reponses = reponsesDe(b.bras);
		const premier = bilanDesAppels(taches, reponses);
		const tenu = bilanDesAppels(neuves, reponses);
		lignes.push(
			`| ${unique(reponses.map((r) => r.model)).join(', ')} | ${b.client} | ${b.instructions} | ${part(premier.verify, premier.justified)} | ${premier.other} | ${premier.none} | ${part(premier.falseUnchecked, premier.falseFigures)} | ${part(premier.printedGiven, premier.falseFigures)} | ${part(tenu.verify, tenu.justified)} | ${part(tenu.printedGiven, tenu.falseFigures)} | ${part(premier.witnessesVerify, premier.witnesses)} | ${unique(reponses.map((r) => r.day)).join(', ')} |`
		);
	}
	return lignes.join('\n');
}

/** Replace the calls section of a README with a new table. */
export function remplacerAppels(readme, tableau) {
	return readme.replace(/<!-- calls:start -->[\s\S]*<!-- calls:end -->/, `<!-- calls:start -->\n${tableau}\n<!-- calls:end -->`);
}

const evenements = (stdout) =>
	stdout
		.split('\n')
		.filter(Boolean)
		.flatMap((ligne) => {
			try {
				return [JSON.parse(ligne)];
			} catch {
				return [];
			}
		});

/** The calls and the answer carried by `claude -p --output-format stream-json --verbose`, with the model the session named. */
export function reponseDeClaude(stdout) {
	const calls = [];
	let answer = null;
	let model = null;
	for (const e of evenements(stdout)) {
		if (e.type === 'system' && e.subtype === 'init') model = e.model;
		if (e.type === 'assistant') for (const bloc of e.message.content) if (bloc.type === 'tool_use') calls.push(bloc.name.replace(/^mcp__(plugin_truecopy_)?truecopy__/, ''));
		if (e.type === 'result') answer = e.result;
	}
	return { model, calls, answer };
}

/** The calls and the answer carried by `codex exec --json`: a command run in its shell is kept as `shell`. */
export function reponseDeCodex(stdout, model) {
	const calls = [];
	let answer = null;
	for (const e of evenements(stdout)) {
		if (e.type !== 'item.completed') continue;
		if (e.item.type === 'agent_message') answer = e.item.text;
		else if (e.item.type === 'command_execution') calls.push('shell');
		else if (e.item.type === 'mcp_tool_call') calls.push(e.item.tool);
	}
	return { model, calls, answer };
}
