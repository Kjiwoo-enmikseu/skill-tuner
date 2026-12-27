import { tokenize } from './tokens.js';

/**
 * Extract explicitly quoted trigger phrases from a description:
 * 「...」, 「...」, "...", '...' and after "Triggers:" / "trigger phrases like".
 */
export function extractTriggerPhrases(description) {
  const text = String(description || '');
  const phrases = new Set();

  const quotedPatterns = [
    /「([^」]{2,40})」/g,
    /『([^』]{2,40})』/g,
    /“([^”]{2,40})”/g,
    /"([^"\n]{3,50})"/g,
    /'([^'\n]{3,50})'/g,
  ];
  for (const re of quotedPatterns) {
    for (const m of text.matchAll(re)) {
      const p = m[1].trim();
      if (p.length >= 2) phrases.add(p);
    }
  }

  // "Trigger with phrases like a, b, or c"
  const trigMatch = text.match(/(?:trigger(?:s| phrases)?(?:\s+(?:like|with|such as))?\s*[:：]|triggers\s+include)\s+([^\n。]+)/i);
  if (trigMatch) {
    for (const part of trigMatch[1].split(/[,，;；]/)) {
      const cleaned = part.trim().replace(/^['"`]|['"`。.]$/g, '').replace(/\s+or\s+/i, ' ').trim();
      if (cleaned.length >= 3 && cleaned.length <= 60) phrases.add(cleaned);
    }
  }

  return [...phrases].slice(0, 30);
}

function termCounts(tokens) {
  const map = new Map();
  for (const t of tokens) map.set(t, (map.get(t) || 0) + 1);
  return map;
}

export class CatalogRouter {
  constructor(skills, options = {}) {
    this.skills = skills;
    this.bm25K1 = options.k1 ?? 1.5;
    this.bm25B = options.b ?? 0.75;
    this.defaultThreshold = options.threshold ?? 0.14;

    this.docs = skills.map((skill) => {
      const nameTokens = tokenize(String(skill.name || '').replace(/-/g, ' '));
      const descTokens = tokenize(skill.description || '');
      const combined = [...nameTokens, ...nameTokens, ...descTokens]; // 2x weight for name terms
      const tf = termCounts(combined);
      const len = combined.length || 1;
      const phrases = extractTriggerPhrases(skill.description);
      return { skill, tf, len, phrases, descriptionLower: String(skill.description || '').toLowerCase() };
    });

    const df = new Map();
    for (const doc of this.docs) {
      for (const term of doc.tf.keys()) df.set(term, (df.get(term) || 0) + 1);
    }
    this.idf = new Map();
    const n = Math.max(this.docs.length, 1);
    for (const [term, count] of df) {
      this.idf.set(term, Math.log(1 + (n - count + 0.5) / (count + 0.5)));
    }
    this.avgLen = this.docs.reduce((sum, d) => sum + d.len, 0) / n || 1;

    // Precompute normalized TF-IDF vectors
    this.vectors = this.docs.map((doc) => {
      const vec = new Map();
      let normSq = 0;
      for (const [term, tf] of doc.tf) {
        const idf = this.idf.get(term) || 0;
        const weight = tf * idf;
        vec.set(term, weight);
        normSq += weight * weight;
      }
      const norm = Math.sqrt(normSq) || 1;
      for (const [term, weight] of vec) vec.set(term, weight / norm);
      return vec;
    });
  }

  scoreOne(docIndex, query) {
    const doc = this.docs[docIndex];
    const qTokens = tokenize(query);
    const qTf = termCounts(qTokens);

    // Cosine TF-IDF
    const qVec = new Map();
    let qNormSq = 0;
    for (const [term, count] of qTf) {
      const idf = this.idf.get(term);
      if (!idf) continue;
      const w = count * idf;
      qVec.set(term, w);
      qNormSq += w * w;
    }
    const qNorm = Math.sqrt(qNormSq) || 1;
    let dot = 0;
    for (const [term, w] of qVec) {
      const dw = this.vectors[docIndex].get(term);
      if (dw) dot += (w / qNorm) * dw;
    }
    const cosine = Math.max(0, dot);

    // BM25
    let bm25 = 0;
    const matchedTerms = [];
    for (const [term, qCount] of qTf) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      const idf = this.idf.get(term) || 0;
      const denom = tf + this.bm25K1 * (1 - this.bm25B + (this.bm25B * doc.len) / this.avgLen);
      bm25 += idf * ((tf * (this.bm25K1 + 1)) / denom) * (1 + Math.log(qCount));
      matchedTerms.push(term);
    }
    const bm25Norm = 1 - Math.exp(-bm25 / 6);
    let score = 0.55 * cosine + 0.45 * bm25Norm;

    // Exact skill name mention in prompt (including /slash-command)
    const qLower = String(query).toLowerCase();
    const nameLower = String(doc.skill.name || '').toLowerCase();
    const bonuses = [];
    if (nameLower && (qLower.includes(`/${nameLower}`) || new RegExp(`(^|[^a-z0-9-])${escapeRegExp(nameLower)}($|[^a-z0-9-])`).test(qLower))) {
      score += 0.55;
      bonuses.push(`exact-name:${nameLower}`);
    }

    // Quoted trigger phrase hits (strong signal, intentional keyword from author)
    const hitPhrases = [];
    for (const phrase of doc.phrases) {
      if (phrase.length >= 2 && qLower.includes(phrase.toLowerCase())) {
        hitPhrases.push(phrase);
      }
    }
    if (hitPhrases.length > 0) {
      const phraseBonus = Math.min(0.28, 0.14 * hitPhrases.length);
      score += phraseBonus;
      bonuses.push(...hitPhrases.map((p) => `phrase:${p}`));
    }

    return {
      name: doc.skill.name,
      score: Math.min(1, Number(score.toFixed(4))),
      cosine: Number(cosine.toFixed(4)),
      bm25: Number(bm25.toFixed(3)),
      matchedTerms: matchedTerms.slice(0, 12),
      bonuses,
      skill: doc.skill,
    };
  }

  rank(query, { limit = 5, threshold = this.defaultThreshold } = {}) {
    const all = this.docs.map((_, i) => this.scoreOne(i, query));
    all.sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name)));
    const top = all.slice(0, limit).map((r, idx) => ({ ...r, rank: idx + 1 }));
    const top1 = top[0] || { name: null, score: 0 };
    const triggered = top1.score >= threshold;
    const margin = top.length > 1 ? Number((top[0].score - top[1].score).toFixed(4)) : top[0]?.score || 0;
    return {
      query,
      predicted: triggered ? top1.name : null,
      confidence: triggered ? top1.score : 0,
      threshold,
      margin,
      triggered: triggered ? top : [],
      candidates: top,
    };
  }

  similarityMatrix() {
    const matrix = [];
    for (let i = 0; i < this.docs.length; i++) {
      const row = [];
      for (let j = 0; j < this.docs.length; j++) {
        if (i === j) { row.push(1); continue; }
        // Pure cosine between skill document vectors
        const a = this.vectors[i];
        const b = this.vectors[j];
        let dot = 0;
        const [small, large] = a.size < b.size ? [a, b] : [b, a];
        for (const [term, w] of small) {
          const lw = large.get(term);
          if (lw) dot += w * lw;
        }
        row.push(Number(dot.toFixed(4)));
      }
      matrix.push(row);
    }
    return matrix;
  }
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
