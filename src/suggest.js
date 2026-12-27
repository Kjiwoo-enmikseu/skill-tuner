import { CatalogRouter, extractTriggerPhrases } from './router.js';
import { tokenize } from './tokens.js';

function extractBodyKeywords(body, max = 12) {
  const stop = new Set(['overview', 'step', 'workflow', 'the', 'and', 'for', 'with', '核心', '工作', '工作流', '步骤', '说明', '使用', '流程', '规则']);
  const heads = [];
  for (const m of String(body || '').matchAll(/^#{2,3}\s+(.+)$/gm)) {
    const h = m[1].replace(/[`*_]/g, '').trim();
    if (h.length <= 40) heads.push(h);
  }
  const tokens = tokenize(heads.join(' ')).filter((t) => t.length >= 2 && !stop.has(t));
  const freq = new Map();
  for (const t of tokens) freq.set(t, (freq.get(t) || 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([t]) => t);
}

export function buildCollisionAnalysis(skills, { minOverlap = 0.2, topN = 20 } = {}) {
  const router = new CatalogRouter(skills);
  const matrix = router.similarityMatrix();
  const pairs = [];

  for (let i = 0; i < skills.length; i++) {
    for (let j = i + 1; j < skills.length; j++) {
      const sim = matrix[i][j];
      if (sim < minOverlap) continue;
      const aTokens = new Set(tokenize(`${skills[i].name.replace(/-/g, ' ')} ${skills[i].description}`));
      const bTokens = new Set(tokenize(`${skills[j].name.replace(/-/g, ' ')} ${skills[j].description}`));
      const shared = [...aTokens].filter((t) => bTokens.has(t)).sort();
      const uniqueA = [...aTokens].filter((t) => !bTokens.has(t)).slice(0, 12);
      const uniqueB = [...bTokens].filter((t) => !aTokens.has(t)).slice(0, 12);
      pairs.push({
        a: skills[i].name,
        b: skills[j].name,
        similarity: sim,
        sharedTerms: shared.slice(0, 12),
        uniqueToA: uniqueA,
        uniqueToB: uniqueB,
      });
    }
  }

  pairs.sort((a, b) => b.similarity - a.similarity || a.a.localeCompare(b.a));

  // Also flag high-similarity pairs that are below minOverlap only if they are in top pairs? Keep thresholded for precision.
  return {
    threshold: minOverlap,
    skills: skills.map((s) => s.name),
    matrix,
    pairs: pairs.slice(0, topN),
    totalPairsAboveThreshold: pairs.length,
  };
}

export function buildSuggestions(skills, auditResult, collision, routeResult) {
  const suggestions = [];
  const byRule = (id) => auditResult.findings.filter((f) => f.ruleId === id);

  for (const s of skills) {
    const specific = [];
    const st06 = byRule('ST06').find((f) => f.skill === s.name);
    if (st06) {
      const keywords = extractBodyKeywords(s.body, 8);
      specific.push({
        kind: 'add-trigger-conditions',
        priority: 'high',
        message: 'Description lacks "when to use" conditions; models under-trigger pure capability statements.',
        exampleAppendix: `Use when working on ${keywords.slice(0, 5).join(', ') || 'related tasks'} — even if the user does not explicitly name this skill.`,
      });
    }

    if (s.descriptionTokens > 180 || s.description.length > 600) {
      specific.push({
        kind: 'trim-description',
        priority: s.description.length > 1024 ? 'high' : 'medium',
        message: `Description costs ~${s.metaTokens} always-on metadata tokens per turn. Trim filler verbs and duplicated synonyms; keep distinctive domain nouns + trigger phrases.`,
      });
    }

    // Overlap collisions involving this skill
    const overlapping = collision.pairs.filter((p) => p.a === s.name || p.b === s.name).slice(0, 3);
    for (const p of overlapping) {
      const isA = p.a === s.name;
      const other = isA ? p.b : p.a;
      specific.push({
        kind: 'disambiguate-overlap',
        priority: p.similarity >= 0.4 ? 'high' : 'medium',
        message: `Description overlaps with "${other}" (cosine ${p.similarity}). Shared terms: ${p.sharedTerms.slice(0, 6).join(', ') || 'none'}.`,
        uniqueSignal: (isA ? p.uniqueToA : p.uniqueToB).slice(0, 6),
        recommendation: `Emphasize distinctive terms (${(isA ? p.uniqueToA : p.uniqueToB).slice(0, 4).join(', ') || 'specific domain nouns'}) in "${s.name}" and add an explicit boundary (e.g. "Do NOT use for ..." / "不用于……") that defers to "${other}" when appropriate.`,
      });
    }

    // Routing failures for this skill
    if (routeResult) {
      const related = routeResult.failures.filter((f) => (f.expected === s.name || (f.targetSkill === s.name)) || (f.expected && f.expected === s.name)).slice(0, 3);
      for (const f of related) {
        specific.push({
          kind: 'routing-failure',
          priority: 'high',
          message: f.diagnosis || `Misrouted query: "${f.query}"`,
          query: f.query,
        });
      }
    }

    if (specific.length) {
      suggestions.push({ skill: s.name, description: s.description, suggestions: specific });
    }
  }

  return suggestions;
}

export function generateEvalScaffold(skills, { threshold = 0.14 } = {}) {
  const router = new CatalogRouter(skills, { threshold });
  const cases = [];

  for (const s of skills) {
    const phrases = extractTriggerPhrases(s.description);
    const keywords = extractBodyKeywords(s.body, 10);
    const drafts = [];

    for (const phrase of phrases.slice(0, 3)) {
      // Wrap trigger phrase in a natural prompt frame
      drafts.push(/[a-zA-Z]/.test(phrase) && !/[㐀-鿿]/.test(phrase)
        ? `Can you help me with ${phrase} for my current project?`
        : `帮我处理一下${phrase}相关的事情`);
    }

    if (drafts.length < 3) {
      for (const kw of keywords.slice(0, 3 - drafts.length)) {
        drafts.push(/[㐀-鿿]/.test(kw) ? `帮我做一个和${kw}有关的任务` : `I need help with ${kw}`);
      }
    }

    for (const q of drafts.slice(0, 3)) {
      cases.push({ query: q, expect: s.name });
    }
  }

  // Candidate generic negative prompts that don't belong to any of these skills
  const negativesPool = [
    '今天天气怎么样？',
    '帮我写一封生日祝福邮件',
    'What is the capital of France?',
    'How do I boil an egg properly?',
    '解释一下什么是复利',
    '帮我把这段英文翻译成法语：Hello world',
    '1 + 1 等于几',
    'Recommend a good sci-fi novel',
  ];
  const negatives = [];
  for (const n of negativesPool) {
    const rank = router.rank(n, { threshold });
    if (rank.predicted === null && negatives.length < 4) {
      negatives.push({ query: n, expect: null });
    }
  }

  return {
    _comment: 'Draft cases generated from trigger phrases and headings. Replace or add real user prompts (including ambiguous edge cases) before treating scores as ground truth.',
    version: 1,
    threshold,
    cases: [...cases, ...negatives],
  };
}
