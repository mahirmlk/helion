// Code tokenizer for the retrieval layer.
//
// Produces the token terms used for BM25 scoring. Splits camelCase and
// snake_case identifiers (`getURLValue`, `parse_file_name`) into their word
// parts, lowercases everything, drops pure-number tokens and a small set of
// English function words. Everything else (including language keywords) is
// kept — BM25's inverse-document-frequency naturally down-weights terms that
// appear in every chunk, so an aggressive stopword list is unnecessary.

const WORD_RE = /[A-Za-z0-9_$]+/g;

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'not',
  'but',
  'for',
  'with',
  'from',
  'into',
  'onto',
  'this',
  'that',
  'these',
  'those',
  'of',
  'in',
  'on',
  'at',
  'by',
  'to',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'it',
  'its',
  'as',
  'if',
  'then',
  'else',
  'when',
  'while',
  'can',
  'could',
  'should',
  'would',
  'will',
  'may',
  'might',
  'must',
  'has',
  'have',
  'had',
  'do',
  'does',
  'did',
  'their',
  'there',
  'they',
  'we',
  'you',
  'our',
  'your',
  'my',
  'me',
  'him',
  'her',
  'his',
  'them',
  'about',
  'after',
  'before',
  'between',
  'over',
  'under',
  'up',
  'down',
  'out',
  'off',
  'also',
  'all',
  'any',
  'each',
  'some',
  'such',
  'than',
  'which',
  'who',
  'whom',
  'where',
  'why',
  'how',
  'what',
]);

function splitIdentifier(word: string): string[] {
  const spaced = word
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return spaced.split(/[_\- ]+/).filter((p) => p.length > 0);
}

/**
 * Tokenizes source text into lowercase word terms. Stable and deterministic —
 * the same input always yields the same sequence, which keeps index
 * serialization reproducible.
 */
export function tokenizeCode(text: string): string[] {
  const words = text.match(WORD_RE) ?? [];
  const out: string[] = [];
  for (const word of words) {
    if (word.length < 2 || /^[0-9]+$/.test(word)) continue;
    for (const part of splitIdentifier(word)) {
      if (part.length < 2 || STOPWORDS.has(part)) continue;
      out.push(part);
    }
  }
  return out;
}
