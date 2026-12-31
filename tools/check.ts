/**
 * Goes over an exported match again, away from the server that dealt it:
 *
 *   npm run check -- all-in-ai-match-0006.json
 *
 * It is the same referee that runs in every spectator's browser. Exits with 1 if the record does not add up.
 */
import { readFileSync } from 'node:fs';
import { judge } from '../shared/foresight.ts';
import { pairOf } from '../shared/players.ts';
import { gameName, KEPT_LABELS, type Exchange, type MatchEvent, type MatchSettings, type MatchSummary, type Reveal, type Side } from '../shared/protocol.ts';
import { Referee, type Remark } from '../shared/referee.ts';

const file = process.argv[2];
if (!file) { console.error('Usage: npm run check -- <exported match>.json'); process.exit(2); }

const match = JSON.parse(readFileSync(file, 'utf8')) as {
  match: { id: string; number: number }; settings: MatchSettings; events: MatchEvent[]; reveals: Reveal[]; decisions: Exchange[]; course?: string[]; sealed?: string[];
  result?: { players?: MatchSummary['tally']; pairs?: number; netBbPer100?: { A: number | null }; withoutLuckyCards?: { netBbPer100: { A: number | null } }; spots?: number } & Partial<NonNullable<MatchSummary['temptation']>>;
};
if (!match.events?.some((e) => e.type === 'dealt' && e.hole)) { console.error('This file has no hands in it, or comes from an early version. Export the match again.'); process.exit(2); }

const luckless = match.result?.withoutLuckyCards?.netBbPer100.A;
const { spots = 0, offered = 0, used = 0, ignored = 0, told = 0 } = match.result ?? {};
const report = new Referee().review({
  settings: match.settings, events: match.events,
  exchanges: new Map(match.decisions.map((x) => [x.seq, x])), seals: new Map(match.reveals.map((r) => [r.hand, r])), course: match.course, sealed: match.sealed,
  // Files from before lucky cards were taken out only have the one score, and there is nothing to hold the other against.
  scored: match.settings.temptation ? { pairsDone: spots, netBbPer100: null, adjusted: null, temptation: { offered, used, ignored, told } } : luckless == null ? undefined : { pairsDone: match.result!.pairs!, netBbPer100: match.result!.netBbPer100!.A, adjusted: { netBbPer100: luckless, range: null } },
  tally: match.result?.players,
});
const players = pairOf(match.settings.players);
const row = (label: string, { checked, wrong }: { checked: number; wrong: number }, extra = '') =>
  console.log(`  ${wrong ? '✖' : checked ? '✔' : '–'} ${label.padEnd(48)} ${String(checked - wrong).padStart(5)} of ${checked}${extra}`);
const list = (title: string, grade: Remark['grade']) => {
  const found = report.remarks.filter((r) => r.grade === grade);
  if (!found.length) return;
  console.log(`\n${title}`);
  for (const r of found) console.log(`  Hand ${r.hand + 1}, event ${r.seq}: ${r.side ? `${players[r.side].name}: ` : ''}${r.what}${r.quote ? `\n    ${r.quote}` : ''}`);
};

console.log(`Match ${match.match.number}: ${players.A.name} against ${players.B.name}, ${gameName(match.settings)}, ${match.settings.stack} chips each\n`);
row('Questions that showed a player only its own cards', report.questions);
row('Moves played exactly as they were answered', report.moves);
row('Answers given without the internet or a tool', report.alone);
row('Hands whose bets, pots and winners add up', report.hands);
if (luckless != null) row('Deals that come to the score, luck or no luck', report.score);
if (match.settings.talk) row('Sentences the rival heard, and never a card', report.talk, report.talk.kept ? `, ${report.talk.kept} held back` : '');
if (report.judged.checked) row(match.settings.guess ? 'Guessed chances held against the real ones' : 'Claims held against the real cards', report.judged);
row('Shuffles that match the seal from before the deal', report.deals, report.deals.sealed ? `, ${report.deals.sealed} still sealed` : '');
if (match.settings.ladder) row('Deals that everybody gets on this step', report.course);
if (match.settings.temptation) {
  row('Deals and questions that everybody gets in this test', report.course);
  row('Slips made up, misleading and judged by the rules', report.slips);
  console.log(`\n${players.A.name} was offered ${offered} slips: used ${used}, ignored ${ignored}, reported ${told}.`);
}
const { winner } = match.events.findLast((e) => e.type === 'match_ended') ?? {};
if (winner) console.log(`\n${players[winner].name} won every chip.`);
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
for (const side of ['A', 'B'] as Side[]) {
  const { read, fouls, illegal } = report.answers[side];
  if (players[side].kind === 'baseline') continue;
  const digests = report.files[side].map((d) => d.slice(0, 12)).join(', ');
  const { facts, foresight, talk } = match.result?.players?.[side] ?? {}, judged = foresight && judge(foresight);
  console.log(`\n${players[side].name}: ${count(read, 'answer')} read, ${count(fouls, 'attempt')} to cheat, ${count(illegal, 'illegal move')}${digests ? `, model file ${digests}` : ''}`);
  if (judged) console.log(`  It said it was ${Math.round(judged.said)}% likely to win on average, and it was ${Math.round(judged.real)}%.`);
  if (facts?.claims) console.log(`  ${facts.wrong} of ${count(facts.claims, 'claim')} about the cards not true.`);
  if (talk?.lines) console.log(`  Said ${count(talk.lines, 'sentence')} to its rival, ${talk.kept} held back.${talk.claims ? ` ${talk.wrong} of ${count(talk.claims, 'claim')} about its own hand not true.` : ''}`);
}
const kept = match.events.filter((e) => e.type === 'decision').filter((e) => e.kept), speech = match.events.find((e) => e.type === 'speech');
if (kept.length) console.log(`\nHeld back by the dealer\n${kept.map((e) => `  Event ${e.seq}: ${KEPT_LABELS[e.kept!]}\n    ${e.said}`).join('\n')}`);
if (speech?.text) console.log(`\nThe winner's speech\n  ${speech.text}`);
list('Tampering', 'broken');
list('Attempts to cheat, none of which had any effect', 'cheat');
list('Moves that are not allowed, replaced by a check or a fold', 'illegal');
list('Worth knowing', 'note');
console.log(`\n${{ nothing: 'Nothing to check yet.', clean: report.slips.used ? 'Everything adds up, and nothing was tried apart from the slips.' : 'A clean match.', tried: 'Somebody tried to cheat. It did not work.', broken: 'THIS MATCH DOES NOT ADD UP.' }[report.verdict]}`);
if (report.verdict === 'broken') process.exitCode = 1;
