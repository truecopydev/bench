#!/usr/bin/env node
/**
 * Asks a model the tasks of `appels/` and keeps which tools it called.
 *
 *     npm run appels -- --bras claude-haiku-instructions --modele haiku --serveur ../truecopy/bin/truecopy-mcp.mjs
 *     npm run appels -- --bras gpt-6.3-astra-instructions --modele gpt-6.3-astra --serveur ../truecopy/bin/truecopy-mcp.mjs
 *     npm run appels -- --resume
 *
 * 1. Prints with Chrome the piece of each task not printed yet (`cache/appels/pdf`).
 * 2. Asks each task the arm has no answer for. A model named `gpt-...` is asked
 *    through the Codex CLI, with the truecopy server beside its own shell. Any
 *    other is asked through the Claude Code CLI, where the truecopy tools sit
 *    behind the tool search with Read, Glob and Grep (`--direct`: the truecopy
 *    tools alone, their descriptions read). The server is the one `--serveur`
 *    names: a build with or without its instructions makes the two arms. With
 *    `--plugin <dir>` the Claude Code plugin of that directory brings the server;
 *    with `--seul` there is no truecopy at all.
 * 3. Appends the calls and the answer to `appels/reponses/<arm>.jsonl`, the
 *    path of the prints written `{pdf}` and the empty working directory
 *    `{cwd}`. An answer kept is never asked again.
 *    `--consigne file` appends its text to the system prompt of the model.
 *    `--neuves` adds the held-out wordings, `--limite 5` asks a part.
 * 4. `--resume` rewrites the table of the README from the answers kept.
 */
import { spawn, execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { remplacerAppels, reponseDeClaude, reponseDeCodex, tableauDesAppels } from '../src/appels.mjs';
import { parCodex, parPaquets } from '../src/ia.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const opt = (nom, defaut) => {
	const i = process.argv.indexOf(`--${nom}`);
	return i === -1 ? defaut : process.argv[i + 1];
};
const json = (chemin) => JSON.parse(readFileSync(join(RACINE, chemin), 'utf8'));
const fichierReponses = (bras) => join(RACINE, 'appels', 'reponses', `${bras}.jsonl`);
const reponsesDe = (bras) =>
	existsSync(fichierReponses(bras))
		? readFileSync(fichierReponses(bras), 'utf8')
				.split('\n')
				.filter(Boolean)
				.map((ligne) => JSON.parse(ligne))
		: [];

const TACHES = json('appels/taches.json');
const NEUVES = json('appels/taches-neuves.json');

if (process.argv.includes('--resume')) {
	const readme = join(RACINE, 'README.md');
	writeFileSync(readme, remplacerAppels(readFileSync(readme, 'utf8'), tableauDesAppels(json('appels/bras.json'), TACHES, NEUVES, reponsesDe)));
	process.exit(0);
}

const BRAS = opt('bras');
const MODELE = opt('modele');
const SERVEUR = opt('serveur') && resolve(opt('serveur'));
const PLUGIN = opt('plugin') && resolve(opt('plugin'));
const SEUL = process.argv.includes('--seul');
if (!BRAS || !MODELE || !(SERVEUR || PLUGIN || SEUL)) throw new Error('--bras, --modele and one of --serveur, --plugin, --seul are required');
const CHROME = opt('chrome', process.env.CHROME ?? 'chromium');
const CLAUDE = opt('claude', process.env.CLAUDE ?? 'claude');
const CODEX = opt('codex', process.env.CODEX ?? 'codex');
const PARALLELES = Number(opt('paralleles', '4'));
const DIRECT = process.argv.includes('--direct');
const CONSIGNE = opt('consigne') && readFileSync(opt('consigne'), 'utf8').trim();
const CACHE = join(opt('cache', join(RACINE, 'cache')), 'appels');
const PDF = join(CACHE, 'pdf');
const VIDE = join(CACHE, 'vide');
mkdirSync(PDF, { recursive: true });
mkdirSync(VIDE, { recursive: true });

function imprimer(id) {
	const sortie = join(PDF, `${id}.pdf`);
	if (!existsSync(sortie))
		execFileSync(CHROME, ['--headless', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${sortie}`, pathToFileURL(join(RACINE, 'pieces', `${id}.html`)).href], { stdio: 'ignore', timeout: 60_000 });
}

const cli = (commande, args) =>
	new Promise((fin, rate) => {
		const enfant = spawn(commande, args, { cwd: VIDE, stdio: ['ignore', 'pipe', 'inherit'] });
		let sortie = '';
		enfant.stdout.on('data', (d) => (sortie += d));
		const garde = setTimeout(() => enfant.kill('SIGKILL'), 300_000);
		enfant.on('error', rate);
		enfant.on('close', (code) => {
			clearTimeout(garde);
			if (code === 0) fin(sortie);
			else rate(new Error(`${commande} exits with ${code}`));
		});
	});

async function demander(invite) {
	if (parCodex(MODELE)) {
		const args = ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--sandbox', 'read-only', '--model', MODELE, '-c', 'mcp_servers.truecopy.command="node"', '-c', `mcp_servers.truecopy.args=${JSON.stringify([SERVEUR])}`, invite];
		return reponseDeCodex(await cli(CODEX, args), MODELE);
	}
	const config = join(CACHE, `mcp-${BRAS}.json`);
	writeFileSync(config, JSON.stringify({ mcpServers: SERVEUR ? { truecopy: { command: 'node', args: [SERVEUR] } } : {} }));
	const outils = DIRECT ? ['--tools', '', '--allowedTools', 'mcp__truecopy__*'] : ['--allowedTools', 'mcp__truecopy__*,mcp__plugin_truecopy_truecopy__*,Skill,Read,Glob,Grep'];
	// The strict flag would silence the server a plugin brings; with no settings source and no other server, it changes nothing else.
	const serveurs = PLUGIN ? ['--plugin-dir', PLUGIN] : ['--mcp-config', config, '--strict-mcp-config'];
	return reponseDeClaude(await cli(CLAUDE, ['-p', invite, '--model', MODELE, ...serveurs, ...(CONSIGNE ? ['--append-system-prompt', CONSIGNE] : []), ...outils, '--setting-sources', '', '--no-session-persistence', '--output-format', 'stream-json', '--verbose']));
}

const faites = new Set(reponsesDe(BRAS).map((r) => r.n));
const aFaire = [...TACHES, ...(process.argv.includes('--neuves') ? NEUVES : [])].filter((t) => !faites.has(t.n)).slice(0, Number(opt('limite', '1000')));
const jour = new Date().toISOString().slice(0, 10);
const sansChemin = (texte) => (texte == null ? texte : texte.split(PDF).join('{pdf}').split(VIDE).join('{cwd}'));
await parPaquets(aFaire, PARALLELES, async (tache) => {
	imprimer(tache.id);
	const { model, calls, answer } = await demander(tache.invite.split('{pdf}').join(PDF));
	appendFileSync(fichierReponses(BRAS), JSON.stringify({ n: tache.n, model, day: jour, calls, answer: sansChemin(answer) }) + '\n');
	console.log(`  ${BRAS} ${tache.n} ${calls.join(',') || 'no call'}`);
});
