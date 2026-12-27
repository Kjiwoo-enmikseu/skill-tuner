import fs from 'node:fs';
import path from 'node:path';
import { CatalogRouter } from './router.js';

/**
 * Load evals from JSON. Supported formats:
 * 1. Catalog format: { "cases": [{ "query": "...", "expect": "skill-name" | null }, ...] }
 *    (also accepts top-level array of { query, expect } or { query, skill })
 * 2. Official skill-creator format: [{ "query": "...", "should_trigger": true|false }, ...]
 *    (requires `skillName` via options.skill, or auto-inferred from filename/folder)
 */
export function loadEvalSet(filePath, { skillName, threshold } = {}) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const data = JSON.parse(raw);
  return normalizeEvalData(data, { skillName, source: filePath, threshold });
}

export function normalizeEvalData(data, { skillName, source = '<memory>', threshold } = {}) {
  let list;
  let format = 'catalog';
  let inferredThreshold = threshold;

  if (Array.isArray(data)) {
    list = data;
    if (list.some((x) => x && typeof x === 'object' && 'should_trigger' in x)) format = 'skill-creator';
  } else if (data && typeof data === 'object') {
    list = data.cases || data.evals || data.eval_set || data.queries;
    if (!Array.isArray(list)) throw new Error(`Invalid eval file ${source}: expected array or { "cases": [...] }`);
    if (list.some((x) => x && typeof x === 'object' && 'should_trigger' in x) && !list.some((x) => 'expect' in x)) {
      format = 'skill-creator';
    }
    if (typeof data.threshold === 'number') inferredThreshold = data.threshold;
  } else {
    throw new Error(`Invalid eval JSON in ${source}`);
  }

  const cases = list.map((item, idx) => {
    if (!item || typeof item !== 'object' || typeof item.query !== 'string') {
      throw new Error(`Invalid eval case #${idx + 1} in ${source}: missing string "query"`);
    }
    if (format === 'skill-creator') {
      const target = item.skill || item.skill_name || skillName;
      if (!target) throw new Error(`Eval case #${idx + 1} uses "should_trigger" format; pass --skill <name> to specify which skill it tests.`);
      return { query: item.query, targetSkill: target, shouldTrigger: Boolean(item.should_trigger), raw: item };
    }
    const expected = item.expect !== undefined ? item.expect : (item.expected !== undefined ? item.expected : (item.skill ?? null));
    const shouldTrigger = expected !== null && expected !== false && expected !== '';
    return { query: item.query, targetSkill: expected || null, shouldTrigger, raw: item };
  });

  return { format, cases, threshold: inferredThreshold, source, skillName: skillName || cases[0]?.targetSkill };
}

/**
 * Discover conventional eval files inside skill folders:
 *   <skill>/evals.json, <skill>/evals/evals.json, <skill>/tests/evals.json
 */
export function discoverEvalFiles(skills) {
  const found = [];
  const seen = new Set();
  for (const s of skills) {
    for (const rel of ['evals.json', path.join('evals', 'evals.json'), path.join('tests', 'evals.json')]) {
      const full = path.join(s.dir, rel);
      if (fs.existsSync(full) && !seen.has(full)) {
        seen.add(full);
        found.push({ file: full, skillName: s.name });
      }
    }
  }
  return found;
}

/**
 * Run eval cases against a CatalogRouter.
 * - Catalog cases: predicted top-1 (above threshold) must equal `expect` (null = must not trigger).
 * - skill-creator cases: checks two views when catalog has >1 skill:
 *   - isolated: target skill is the only candidate (binary above-threshold decision)
 *   - catalog (in-context): target skill competes with all other installed skills
 */
export function runRoutingEval(skills, evalSet, { threshold, skillName } = {}) {
  const effectiveThreshold = threshold ?? evalSet.threshold ?? 0.14;
  const router = new CatalogRouter(skills, { threshold: effectiveThreshold });
  const names = new Set(skills.map((s) => s.name));

  const isSingleFormat = evalSet.format === 'skill-creator';
  const singleFallback = skillName || evalSet.skillName;

  // Cache isolated 1-skill routers per target skill (exact official skill-creator semantics)
  const isolatedRouters = new Map();
  function getIsolatedRouter(target) {
    if (!target) return router;
    if (!isolatedRouters.has(target)) {
      const obj = skills.find((s) => s.name === target);
      isolatedRouters.set(target, obj ? new CatalogRouter([obj], { threshold: effectiveThreshold }) : router);
    }
    return isolatedRouters.get(target);
  }

  const results = [];
  for (const c of evalSet.cases) {
    if (isSingleFormat) {
      const targetSingle = c.targetSkill || singleFallback;
      const isolatedRouter = getIsolatedRouter(targetSingle);
      const isoRank = isolatedRouter.rank(c.query, { limit: 1, threshold: effectiveThreshold });
      const catRank = router.rank(c.query, { limit: 5, threshold: effectiveThreshold });
      const isoTriggered = isoRank.predicted !== null;
      const catTriggeredName = catRank.predicted === targetSingle ? targetSingle : (catRank.predicted || null);
      results.push({
        query: c.query,
        targetSkill: targetSingle,
        shouldTrigger: c.shouldTrigger,
        expectedLabel: c.shouldTrigger ? 'trigger' : 'do-not-trigger',
        isolatedPredicted: isoTriggered ? targetSingle : null,
        isolatedCorrect: isoTriggered === c.shouldTrigger,
        catalogPredicted: catRank.predicted === targetSingle ? targetSingle : (catRank.predicted || null),
        catalogCorrect: (catTriggeredName === targetSingle) === c.shouldTrigger,
        // Overall pass requires correct behavior in a real multi-skill catalog (or isolated if only 1 skill)
        correct: (catTriggeredName === targetSingle) === c.shouldTrigger,
        isolatedScore: isoRank.candidates[0]?.score ?? 0,
        catalogScore: catRank.candidates.find((x) => x.name === targetSingle)?.score ?? 0,
        winner: catRank.predicted,
        winnerScore: catRank.candidates[0]?.score ?? 0,
        candidates: catRank.candidates.slice(0, 3).map(stripCandidate),
      });
    } else {
      const rank = router.rank(c.query, { limit: 5, threshold: effectiveThreshold });
      const predicted = rank.predicted;
      const correct = predicted === (c.targetSkill || null);
      results.push({
        query: c.query,
        expected: c.targetSkill || null,
        predicted,
        shouldTrigger: c.shouldTrigger,
        correct,
        score: rank.candidates[0]?.score ?? 0,
        expectedScore: c.targetSkill ? (rank.candidates.find((x) => x.name === c.targetSkill)?.score ?? 0) : 0,
        candidates: rank.candidates.slice(0, 3).map(stripCandidate),
      });
    }
  }

  // Aggregate metrics
  let tp = 0, fp = 0, tn = 0, fn = 0, correct = 0;
  const perSkill = new Map();
  for (const r of results) {
    if (r.correct) correct++;
    const expTrigger = r.shouldTrigger;
    const predTrigger = isSingleFormat ? r.catalogPredicted === (r.targetSkill || singleFallback) : r.predicted !== null;
    if (expTrigger && predTrigger) tp++;
    else if (!expTrigger && predTrigger) fp++;
    else if (!expTrigger && !predTrigger) tn++;
    else fn++;

    const key = isSingleFormat ? (r.targetSkill || singleFallback) : r.expected;
    if (key) {
      if (!perSkill.has(key)) perSkill.set(key, { name: key, expectedCount: 0, hitCount: 0, falsePositives: 0 });
      const entry = perSkill.get(key);
      if (expTrigger) {
        entry.expectedCount++;
        if (predTrigger) entry.hitCount++;
      } else if (predTrigger) {
        entry.falsePositives++;
      }
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : (fn === 0 ? 1 : 0);
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const failures = results.filter((r) => !r.correct).map((r) => {
    let category, diagnosis;
    if (isSingleFormat) {
      const targetSingle = r.targetSkill || singleFallback;
      if (r.shouldTrigger) {
        const wrongWinner = skills.length > 1 && r.winner && r.winner !== targetSingle;
        category = wrongWinner ? 'stolen-trigger' : 'missed-trigger';
        diagnosis = wrongWinner
          ? `Should trigger "${targetSingle}", but "${r.winner}" won (score ${r.winnerScore} vs target ${r.catalogScore}).`
          : `Should trigger "${targetSingle}", but its score (${r.catalogScore}) fell below threshold (${effectiveThreshold}).`;
      } else {
        category = 'false-trigger';
        diagnosis = `Should NOT trigger "${targetSingle}", but it did (score ${r.catalogScore}).`;
      }
    } else {
      if (!r.expected && r.predicted) {
        category = 'false-trigger';
        diagnosis = `Should not trigger any skill, but "${r.predicted}" fired (score ${r.score}).`;
      } else if (r.expected && !r.predicted) {
        category = 'missed-trigger';
        diagnosis = `Expected "${r.expected}", but no skill crossed threshold ${effectiveThreshold} (best ${r.candidates[0]?.name || 'none'} scored ${r.score}).`;
      } else {
        category = 'misrouted';
        diagnosis = `Expected "${r.expected}", but "${r.predicted}" won (score ${r.score} vs expected ${r.expectedScore}).`;
      }
    }
    return { ...r, category, diagnosis };
  });

  const unknownTargets = [...new Set(evalSet.cases.map((c) => c.targetSkill).filter((n) => n && !names.has(n)))];

  return {
    mode: isSingleFormat ? 'skill-creator' : 'catalog',
    threshold: effectiveThreshold,
    skillsCount: skills.length,
    summary: {
      total: results.length,
      correct,
      accuracy: results.length ? Number((correct / results.length).toFixed(4)) : 0,
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      tp, fp, tn, fn,
      isolatedAccuracy: isSingleFormat && results.length
        ? Number((results.filter((r) => r.isolatedCorrect).length / results.length).toFixed(4))
        : null,
    },
    perSkill: [...perSkill.values()].map((p) => ({
      ...p,
      recall: p.expectedCount ? Number((p.hitCount / p.expectedCount).toFixed(4)) : null,
    })).sort((a, b) => a.name.localeCompare(b.name)),
    unknownTargets,
    failures,
    cases: results,
  };
}

function stripCandidate(c) {
  return {
    name: c.name,
    score: c.score,
    cosine: c.cosine,
    matchedTerms: c.matchedTerms,
    bonuses: c.bonuses,
  };
}
