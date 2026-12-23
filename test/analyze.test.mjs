// All reviews here are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, load, toMarkdown } from '../skills/institute-check/scripts/analyze.mjs';

const script = fileURLToPath(new URL('../skills/institute-check/scripts/analyze.mjs', import.meta.url));
const json = list => load(JSON.stringify(list), 'r.json');
const template = who => `I had a wonderful time learning at this place under ${who} sir and every single topic was explained from the basics with many lab sessions`;

test('finds a template with only the trainer changed', () => {
  const { copies } = analyze(json([{ text: template('Asha') }, { text: template('Ravi') }, { text: 'The building is near the metro and the evening batch suited my office hours, though parking was hard to find' }]));
  assert.equal(copies.pairs.length, 1);
  assert.equal(copies.pairs[0].kind, 'a few words changed');
  assert.equal(copies.reviews, 2);
});

test('finds identical text, and ignores short stock phrases', () => {
  const { copies } = analyze(json([{ text: template('Asha') }, { text: template('Asha') }, { text: 'Best institute' }, { text: 'Best institute' }]));
  assert.deepEqual(copies.pairs.map(p => p.kind), ['identical']);
  assert.equal(copies.eligible, 2);
});

test('works with Hindi text', () => {
  const t = 'यहाँ पढ़ाई बहुत अच्छी है और सभी शिक्षक हर विषय को आसान भाषा में समझाते हैं और मदद करते हैं';
  assert.equal(analyze(json([{ text: t }, { text: t }])).copies.pairs.length, 1);
});

test('reads text pasted from the reviews panel', () => {
  const r = load(['Person One', '1 review', '2 months ago', 'New', 'Good labs and clear teaching. … More', '❤️2',
    'EXAMPLE INSTITUTE (owner)', 'a month ago', 'Thank you for the kind words.',
    'Person Two', 'Local Guide · 1,204 reviews · 13 photos', 'Edited a year ago', 'No job after the course.', 'Second line.',
    'Person Three', '3 weeks ago'].join('\n'), 'r.txt');
  assert.equal(r.length, 3);
  assert.equal(r[0].text, 'Good labs and clear teaching.');
  assert.equal(r[0].ownerReply, true);
  assert.equal(r[1].reviewerReviews, 1204);
  assert.equal(r[1].text, 'No job after the course. Second line.');
  assert.equal(r[1].ownerReply, false);
  assert.equal(r[2].text, '');
});

test('reads quoted CSV cells and summarises low ratings', () => {
  const r = load('\uFEFFname,rating,date,text,owner_reply\r\nA,1,2026-01-02,"No placement, and ""no refund""\nat all",yes\r\nB,5,2026-01-03,Great,\r\n', 'r.csv');
  assert.equal(r[0].text, 'No placement, and "no refund"\nat all');
  const a = analyze(r);
  assert.equal(a.ratings[1], 1);
  assert.deepEqual(a.low.reviews, [1]);
  assert.equal(a.low.themes['fees or refunds'], 1);
  assert.deepEqual(a.low.ownerReplies, { count: 1, of: 1 });
});

test('flags a burst, but not vague "a year ago" dates', () => {
  const at = (date, n) => Array.from({ length: n }, () => ({ date, text: '' }));
  const steady = [1, 2, 3, 4, 5].flatMap(m => at(`2026-0${m}-10`, 3));
  assert.deepEqual(analyze(json([...steady, ...at('2026-06-10', 20)])).timing.bursts, [{ month: '2026-06', reviews: 20 }]);
  assert.deepEqual(analyze(json([...steady, ...at('2026-06-10', 3), ...at('a year ago', 90)])).timing.bursts, []);
});

test('counts trainers and finds allegations', () => {
  const a = analyze(json([{ text: 'Thanks to Asha Rao Sir for the labs' }, { text: 'Mr. Asha was patient' }, { text: 'I learnt under Asha sir' },
    { text: 'They asked me to give positive review before leaving' }, { text: 'I read the reviews and joined' }]));
  assert.deepEqual(a.people[0], { name: 'asha', reviews: 3 });
  assert.deepEqual(a.allegations, [4]);
});

test('report leaves out reviewer names and skips missing data', () => {
  const md = toMarkdown(analyze(json([{ name: 'Private Person', text: 'fine' }])));
  assert.ok(!md.includes('Private Person'));
  assert.match(md, /Small sample/);
  assert.match(md, /No ratings in the input/);
});

test('command line works, and fails clearly on empty input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'institute check '));
  const good = join(dir, 'r.json'), bad = join(dir, 'r.txt');
  writeFileSync(good, JSON.stringify([{ text: 'ok', rating: 4 }]));
  writeFileSync(bad, 'nothing useful');
  assert.match(execFileSync(process.execPath, [script, good], { encoding: 'utf8' }), /Reviews read: 1/);
  const r = spawnSync(process.execPath, [script, bad], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No reviews found/);
});
