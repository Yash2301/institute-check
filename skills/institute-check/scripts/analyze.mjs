#!/usr/bin/env node
// Finds warning signs in a set of reviews. Reads one local file; no network, no dependencies.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const AGO = /^(?:edited )?(a|an|\d+) (minute|hour|day|week|month|year)s? ago$/i;
const META = /^(?:local guide\s*[·•]?\s*)?(?:[\d,]+ (?:reviews?|photos?)\s*[·•]?\s*)+$|^local guide$/i;
const NOISE = /^(new|more|… ?more|like|share|hover to react|[❤️👍🙏\s\d]+)$/iu;

export function parseCsv(src) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const s = src.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return rows.filter(r => r.some(c => c.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// Text copied from the Google reviews panel: name, "3 reviews", "2 months ago", then the review.
export function parsePasted(src) {
  const lines = src.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const out = [];
  let current = null, inReply = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/\(owner\)$/i.test(line)) {
      if (current) current.owner_reply = true;
      inReply = true;
      if (AGO.test(lines[i + 1] || '')) i++;
      continue;
    }
    const hasMeta = META.test(lines[i + 1] || '');
    const dateAt = hasMeta ? i + 2 : i + 1;
    if (!AGO.test(line) && !META.test(line) && AGO.test(lines[dateAt] || '')) {
      const count = hasMeta ? lines[i + 1].match(/([\d,]+) reviews?/i) : null;
      current = { name: line, date: lines[dateAt], text: '', owner_reply: false,
        reviewer_reviews: count ? count[1].replace(/,/g, '') : '' };
      out.push(current);
      inReply = false;
      i = dateAt;
      continue;
    }
    if (current && !inReply && !NOISE.test(line)) {
      current.text += (current.text ? ' ' : '') + line.replace(/\s*(?:…|\.\.\.)\s*More$/, '');
    }
  }
  return out;
}

const number = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

function normalise(r) {
  const rating = number(r.rating ?? r.stars);
  return {
    date: String(r.date ?? '').trim(),
    text: String(r.text ?? r.review ?? '').trim(),
    rating: rating >= 1 && rating <= 5 ? rating : null,
    reviewerReviews: number(r.reviewer_reviews),
    ownerReply: r.owner_reply === '' || r.owner_reply == null ? null : /^(true|yes|1)$/i.test(String(r.owner_reply)),
  };
}

export function load(src, file = '') {
  if (/\.json$/i.test(file)) {
    const data = JSON.parse(src.replace(/^\uFEFF/, ''));
    const list = Array.isArray(data) ? data : data.reviews;
    if (!Array.isArray(list)) throw new Error('JSON must be a list of reviews, or an object with a "reviews" list.');
    return list.map(normalise);
  }
  return (/\.csv$/i.test(file) ? parseCsv(src) : parsePasted(src)).map(normalise);
}

const words = t => t.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || [];

function shingles(w, size = 4) {
  const set = new Set();
  for (let i = 0; i + size <= w.length; i++) set.add(w.slice(i, i + size).join(' '));
  return set;
}

// Pairs of reviews sharing most of their four-word sequences.
export function findCopies(reviews, { minWords = 12, minShared = 0.6 } = {}) {
  const tokens = reviews.map(r => words(r.text));
  const sets = tokens.map(w => (w.length >= minWords ? shingles(w) : new Set()));
  const index = new Map(), pairs = [];
  sets.forEach((set, j) => {
    const shared = new Map();
    for (const s of set) {
      const seen = index.get(s);
      if (seen) { for (const i of seen) shared.set(i, (shared.get(i) || 0) + 1); seen.push(j); }
      else index.set(s, [j]);
    }
    for (const [i, n] of shared) {
      const overlap = n / Math.min(sets[i].size, set.size);
      if (overlap < minShared) continue;
      const a = new Set(tokens[i]), b = new Set(tokens[j]);
      const onlyA = [...a].filter(x => !b.has(x)).length, onlyB = [...b].filter(x => !a.has(x)).length;
      const changed = onlyA + onlyB;
      pairs.push({ a: i + 1, b: j + 1, overlap: Math.round(overlap * 100),
        kind: changed === 0 ? 'identical' : onlyA <= 4 && onlyB <= 4 ? 'a few words changed' : 'large shared section' });
    }
  });
  return { eligible: sets.filter(s => s.size).length, pairs: pairs.sort((x, y) => y.overlap - x.overlap),
    reviews: new Set(pairs.flatMap(p => [p.a, p.b])).size };
}

// Month label, or null when the date is too vague ("a year ago" covers twelve months).
function month(date) {
  const ago = date.match(AGO);
  if (ago) {
    const n = /^an?$/i.test(ago[1]) ? 1 : Number(ago[1]);
    const unit = ago[2].toLowerCase();
    if (unit === 'year') return null;
    return unit === 'month' ? `${n} month(s) ago` : 'under a month ago';
  }
  const iso = date.match(/^(\d{4})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}` : null;
}

function findBursts(reviews) {
  const counts = {};
  for (const r of reviews) { const m = month(r.date); if (m) counts[m] = (counts[m] || 0) + 1; }
  const values = Object.values(counts).sort((a, b) => a - b);
  if (values.length < 6) return { months: values.length, bursts: [] };
  const median = values[values.length >> 1];
  return { months: values.length, median,
    bursts: Object.entries(counts).filter(([, n]) => n >= 10 && n >= 3 * median).map(([m, n]) => ({ month: m, reviews: n })) };
}

const NOT_NAMES = new Set(['the', 'thank', 'thanks', 'dear', 'our', 'my', 'all', 'and', 'this', 'that', 'lab', 'trainer', 'hello', 'hi', 'yes', 'by', 'to', 'sir']);

function findPeople(reviews) {
  const counts = new Map();
  for (const { text } of reviews) {
    const found = new Set();
    for (const m of text.matchAll(/(\p{Lu}\p{L}+)(?:\s+\p{Lu}\p{L}+)?\s+(?:sir|ma['’]?am|madam)\b/giu)) if (/^\p{Lu}/u.test(m[1])) found.add(m[1].toLowerCase());
    for (const m of text.matchAll(/\b(?:Mr|Mrs|Ms)\b\.?\s*(\p{Lu}\p{L}+)/gu)) found.add(m[1].toLowerCase());
    for (const n of found) if (!NOT_NAMES.has(n)) counts.set(n, (counts.get(n) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => ({ name, reviews: n }));
}

const ALLEGATION = /(fake|paid|forced|not (?:real|genuine)|prepared)[^.!?]{0,40}\breviews?\b|\breviews?\b[^.!?]{0,40}(fake|paid|forced|not (?:real|genuine)|prepared)|(ask|forc|t[eo]ll?d?)\w*[^.!?]{0,40}(positive|good|5.?star|five.?star)[^.!?]{0,20}\breviews?\b/i;
const THEMES = {
  'placement or jobs': /placement|placed|\bjobs?\b|interview|internship/i,
  'fees or refunds': /\bfees?\b|refund|money|charge|expensive|₹|\brs\b/i,
  'teaching': /trainer|teach|faculty|\bclass(?:es)?\b|syllabus/i,
  'management or support': /management|staff|rude|support|respon[ds]/i,
};
const numbers = (reviews, test) => reviews.flatMap((r, i) => (test(r) ? [i + 1] : []));

export function analyze(reviews) {
  const written = reviews.filter(r => r.text);
  const rated = reviews.filter(r => r.rating);
  const counted = reviews.filter(r => r.reviewerReviews != null);
  const isLow = r => r.rating && r.rating <= 2;
  const low = reviews.filter(isLow);
  const lowWithReplyInfo = low.filter(r => r.ownerReply != null);
  return {
    total: reviews.length,
    written: written.length,
    ratings: rated.length ? Object.fromEntries([5, 4, 3, 2, 1].map(s => [s, rated.filter(r => Math.round(r.rating) === s).length])) : null,
    copies: findCopies(reviews),
    oneReviewAccounts: counted.length ? { count: counted.filter(r => r.reviewerReviews <= 1).length, of: counted.length } : null,
    timing: findBursts(reviews),
    people: findPeople(written),
    allegations: numbers(reviews, r => ALLEGATION.test(r.text)),
    low: rated.length ? { count: low.length, reviews: numbers(reviews, r => isLow(r) && r.text),
      ownerReplies: lowWithReplyInfo.length ? { count: lowWithReplyInfo.filter(r => r.ownerReply).length, of: lowWithReplyInfo.length } : null,
      themes: Object.fromEntries(Object.entries(THEMES).map(([k, re]) => [k, low.filter(r => re.test(r.text)).length])) } : null,
  };
}

const pct = (n, of) => (of ? `${n} of ${of} (${Math.round((100 * n) / of)}%)` : '0');

export function toMarkdown(a) {
  const o = ['# Review analysis', '', `Reviews read: ${a.total}. With text: ${a.written}.`];
  if (a.total < 30) o.push('', '**Small sample:** fewer than 30 reviews, so patterns mean little.');
  o.push('', '## Ratings', '');
  if (a.ratings) for (const s of [5, 4, 3, 2, 1]) o.push(`- ${s} star: ${a.ratings[s]}`);
  else o.push('No ratings in the input. Rating checks skipped.');
  o.push('', '## Copied or templated text', '',
    `${pct(a.copies.reviews, a.copies.eligible)} reviews of 12+ words share at least 60% of their wording with another.`);
  for (const p of a.copies.pairs.slice(0, 20)) o.push(`- Review ${p.a} and ${p.b}: ${p.overlap}% shared, ${p.kind}`);
  if (a.copies.pairs.length > 20) o.push(`- ...and ${a.copies.pairs.length - 20} more pairs (use --json)`);
  o.push('', '## Reviewer accounts', '', a.oneReviewAccounts
    ? `${pct(a.oneReviewAccounts.count, a.oneReviewAccounts.of)} come from accounts with one review or none shown.` : 'No reviewer history in the input.');
  o.push('', '## Timing', '');
  if (a.timing.months < 6) o.push('Not enough dated months to check for bursts.');
  else if (!a.timing.bursts.length) o.push('No unusual monthly burst.');
  for (const b of a.timing.bursts) o.push(`- ${b.month}: ${b.reviews} reviews, against a typical month of ${a.timing.median}`);
  o.push('', '## People named most', '');
  if (!a.people.length) o.push('None found.');
  for (const p of a.people) o.push(`- ${p.name}: ${pct(p.reviews, a.written)}`);
  o.push('', '## Reviews that may allege fake or requested reviews', '',
    a.allegations.length ? `Read these, the match is only by keyword: ${a.allegations.join(', ')}` : 'None found.');
  if (a.low) {
    o.push('', '## 1 and 2 star reviews', '', `Count: ${a.low.count}. With text, to read: ${a.low.reviews.join(', ') || 'none'}`);
    if (a.low.ownerReplies) o.push(`- Owner replied to ${pct(a.low.ownerReplies.count, a.low.ownerReplies.of)}`);
    for (const [k, n] of Object.entries(a.low.themes)) if (n) o.push(`- Mentions ${k}: ${n}`);
  }
  o.push('', '_These are warning signs, not proof. Review numbers follow the order of the input._');
  return o.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const file = args.find(a => !a.startsWith('--'));
  if (!file || args.includes('--help')) {
    console.log('Usage: node analyze.mjs <reviews.txt | reviews.csv | reviews.json> [--json]');
    process.exitCode = file || args.includes('--help') ? 0 : 1;
    return;
  }
  try {
    const reviews = load(readFileSync(file, 'utf8'), file);
    if (!reviews.length) throw new Error('No reviews found. Check the format described in SKILL.md.');
    const result = analyze(reviews);
    console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : toMarkdown(result));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
