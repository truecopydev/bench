/**
 * The per-arm summary of a replay: tables read right, rows read right, pages
 * where the arm read nothing at all (no table found where there is one), and
 * for an arm that says when it doubts (truecopy's findings), how many of the
 * readings it gave as reliable were wrong - the number the bench exists for.
 */
export function resumer(verdicts, outils) {
	const resume = {};
	for (const outil of outils) {
		const v = Object.values(verdicts).map((p) => p[outil]).filter(Boolean);
		const justes = v.filter((x) => x.juste).length;
		const lignes = v.reduce((s, x) => s + x.lignes, 0);
		const lignesJustes = v.reduce((s, x) => s + x.justes, 0);
		const ligne = { tables: v.length, right: justes, rightPct: pct(justes, v.length), rowsRightPct: pct(lignesJustes, lignes), nothingRead: v.filter((x) => x.vide).length };
		if (v.some((x) => 'fiable' in x)) {
			const fiables = v.filter((x) => x.fiable);
			ligne.givenReliable = fiables.length;
			ligne.wrongAmongReliablePct = pct(fiables.filter((x) => !x.juste).length, fiables.length);
		}
		resume[outil] = ligne;
	}
	return resume;
}

const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);

/** The results table of the README, as Markdown, from one replay. */
export function tableauMarkdown({ jour, versions, banc, gardes, resume }) {
	const lignes = [
		`Replay of ${jour}, ${banc.chrome ?? 'Chromium'}, ${banc.plateforme}.${phraseGardes(gardes)}`,
		'',
		'| reader | version | tables right | rows right | nothing read | given reliable | wrong among reliable |',
		'| --- | --- | --- | --- | --- | --- | --- |'
	];
	for (const [outil, r] of Object.entries(resume)) {
		const fiable = r.givenReliable === undefined ? ['-', '-'] : [`${r.givenReliable}`, `${r.wrongAmongReliablePct} %`];
		lignes.push(`| ${outil} | ${versions[outil]} | ${r.right} / ${r.tables} (${r.rightPct} %) | ${r.rowsRightPct} % | ${r.nothingRead ?? 0} | ${fiable.join(' | ')} |`);
	}
	return lignes.join('\n');
}

/**
 * What a partial replay keeps from the one before: the arms it did not read
 * again, the day they were read and the Chrome that printed what they read.
 * An arm already kept by the replay before stays dated from its own reading.
 */
export function gardesDe(avant, outils) {
	if (!outils.length) return undefined;
	const deja = avant.gardes?.outils ?? [];
	const anciens = outils.filter((outil) => deja.includes(outil));
	if (anciens.length && anciens.length !== outils.length) throw new Error(`kept arms come from two replays: read ${outils.join(', ')} again together`);
	return anciens.length ? { ...avant.gardes, outils } : { jour: avant.jour, chrome: avant.banc.chrome ?? null, outils };
}

/** The day an arm of a replay was really read: the day of the replay, or the day of the one it was kept from. */
export const jourDeLecture = (rejeu, outil) => (rejeu.gardes?.outils.includes(outil) ? rejeu.gardes.jour : rejeu.jour);

const phraseGardes = (gardes) => (gardes ? ` Not read again, kept from the replay of ${gardes.jour} (${gardes.chrome ?? 'Chromium'}): ${gardes.outils.join(', ')}.` : '');

/** Replace the results section of a README with a new table. */
export function remplacerResultats(readme, tableau) {
	return readme.replace(/<!-- results:start -->[\s\S]*<!-- results:end -->/, `<!-- results:start -->\n${tableau}\n<!-- results:end -->`);
}
