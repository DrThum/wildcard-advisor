/**
 * Turning card text and player prose into comparable terms.
 *
 * Two problems make naive tokenisation useless here:
 *
 * 1. **Spell descriptions are templates, not prose.** `Spell.dbc` ships the
 *    client's own substitution syntax -- `${$42208m1*8*$<mult>} Frost damage
 *    over $10d.` -- so a plain split leaves numeric junk (`42208m1`, `10d`) that
 *    inflates term counts and can collide with a player's query.
 * 2. **The player writes English, the data writes labels.** "healing build"
 *    should reach `Role: Healer`, so terms need at least crude morphology.
 *
 * The answer to (1) is aggressive: split on letters only, so every number and
 * every `$`-variable disintegrates into fragments too short to survive. Numbers
 * carry no retrieval signal in this corpus -- a query is "frost burst", never
 * "8 seconds" -- so losing them is a feature.
 */

/** Query words that appear in half the corpus and discriminate nothing. */
const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'you',
  'your',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'has',
  'have',
  'all',
  'any',
  'can',
  'its',
  'their',
  'them',
  'they',
  'will',
  'each',
  'per',
  'sec',
  'min',
  'yards',
  'yard',
  'want',
  'like',
  'build',
  'builds',
  'something',
  'around',
  'about',
  'some',
  'more',
  'most',
  'very',
  'into',
  'when',
  'while',
  'also',
  'but',
  'not',
]);

/**
 * Strips the client's substitution syntax before tokenising.
 *
 * Only the wrapper forms need explicit removal (`${...}`, `$<...>`); loose
 * `$s1`-style variables are left to the tokeniser, which shreds them.
 */
export function stripTemplates(text: string): string {
  return text.replace(/\$\{[^}]*\}/g, ' ').replace(/\$<[^>]*>/g, ' ');
}

/**
 * Reduces a word to a crude stem so "healing", "heals" and "healer" agree.
 *
 * Deliberately four rules, not a Porter stemmer. Every rule here is one a
 * player's phrasing actually needs against this corpus; a full stemmer would
 * conflate more pairs than it joins ("frost"/"frosted" is worth having,
 * "damage"/"damn" is not) and would be untestable against real queries. The
 * length guards stop short words from dissolving -- `power` must not become
 * `pow`.
 */
export function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 5 && word.endsWith('er')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('ss')) return word;
  if (word.length > 4 && word.endsWith('us')) return word;
  if (word.length > 3 && word.endsWith('s')) return word.slice(0, -1);
  return word;
}

/**
 * Terms of a piece of text: letters only, lowercased, stemmed, stopwords and
 * fragments shorter than three letters dropped.
 *
 * Returns a list rather than a set -- term *frequency* is what BM25 weights, so
 * a description that says "frost" four times has to stay distinguishable from
 * one that says it once.
 */
export function tokenize(text: string): string[] {
  const terms: string[] = [];
  for (const raw of stripTemplates(text)
    .toLowerCase()
    .split(/[^a-z]+/)) {
    if (raw.length < 3) continue;
    const term = stem(raw);
    if (term.length < 3 || STOPWORDS.has(term) || STOPWORDS.has(raw)) continue;
    terms.push(term);
  }
  return terms;
}
