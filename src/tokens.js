/**
 * Heuristic token estimation and bilingual (English + CJK) tokenization for
 * lexical skill routing. Clearly documented as estimates, not model tokenizers.
 */

const EN_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'for', 'with', 'without', 'to', 'of', 'in', 'on', 'at',
  'by', 'from', 'into', 'as', 'is', 'are', 'be', 'been', 'being', 'it', 'its', 'this', 'that',
  'these', 'those', 'you', 'your', 'i', 'we', 'my', 'our', 'he', 'she', 'they', 'them',
  'when', 'if', 'then', 'than', 'so', 'such', 'use', 'used', 'using', 'uses', 'should',
  'can', 'could', 'will', 'would', 'may', 'might', 'must', 'do', 'does', 'did', 'not', 'no',
  'need', 'needs', 'want', 'wants', 'need to', 'help', 'me', 'please', 'any', 'all', 'each',
  'other', 'more', 'most', 'some', 'into', 'over', 'under', 'about', 'via', 'per', 'also',
  'skill', 'skills', 'trigger', 'triggers', 'invoke', 'invoked', 'activate', 'activates',
]);

// Characters that are explicitly requested by users (slash commands, quoted terms) are kept via raw match elsewhere.
function normalizeEnglishWord(word) {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 4 && w.endsWith('ing') && !w.endsWith('thing')) {
    const base = w.slice(0, -3);
    // running -> run (double consonant)
    w = base.length >= 3 && base[base.length - 1] === base[base.length - 2] ? base.slice(0, -1) : base;
  } else if (w.length > 4 && w.endsWith('ed')) {
    const base = w.slice(0, -2);
    w = base.length >= 3 && base[base.length - 1] === base[base.length - 2] ? base.slice(0, -1) : base;
  } else if (w.length > 4 && w.endsWith('es') && (w.endsWith('ches') || w.endsWith('shes') || w.endsWith('xes'))) {
    w = w.slice(0, -2);
  } else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) {
    w = w.slice(0, -1);
  }
  return w;
}

export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const tokens = [];

  // Latin words & hyphenated identifiers
  const latinMatches = s.match(/[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*/g) || [];
  for (const raw of latinMatches) {
    const parts = raw.split(/[-_]/).filter(Boolean);
    for (const p of parts) {
      const norm = normalizeEnglishWord(p);
      if (norm.length >= 2 && !EN_STOPWORDS.has(norm)) tokens.push(norm);
    }
    if (parts.length > 1) tokens.push(raw.replace(/_/g, '-'));
  }

  // CJK runs -> bigrams + short full runs
  const cjkRuns = s.match(/[㐀-鿿]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    if (run.length <= 4) tokens.push(run);
    for (let i = 0; i < run.length - 1; i++) {
      tokens.push(run.slice(i, i + 2));
    }
  }

  return tokens;
}

export function estimateTokens(text) {
  const s = String(text || '');
  let cjk = 0;
  let other = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x3400 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else if (!/\s/.test(ch)) {
      other++;
    }
  }
  return Math.ceil(cjk * 1.0 + other / 4);
}
