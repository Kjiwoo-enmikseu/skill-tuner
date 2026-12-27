import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverSkills } from '../src/discover.js';
import { normalizeEvalData, runRoutingEval } from '../src/evals.js';
import { generateEvalScaffold, buildCollisionAnalysis } from '../src/suggest.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_SKILLS = path.resolve(__dirname, '../examples/skills');

test('catalog eval computes accuracy and failure categories', () => {
  const d = discoverSkills([FIXTURE_SKILLS]);
  const set = normalizeEvalData({
    cases: [
      { query: '帮我重新设计落地页，去 AI 味', expect: 'ui-design-craft' },
      { query: '今天天气怎么样', expect: null },
      { query: '1+1等于几', expect: null },
    ],
  });
  const res = runRoutingEval(d.skills, set, { threshold: 0.14 });
  assert.equal(res.summary.total, 3);
  assert.ok(res.summary.accuracy >= 0.66);
  assert.equal(typeof res.summary.f1, 'number');
});

test('skill-creator format reveals catalog-only trigger stealing', () => {
  const d = discoverSkills([FIXTURE_SKILLS]);
  const data = [
    { query: 'Create a landing page with balanced typography and clean spacing', should_trigger: true },
    { query: 'Polish our landing page layout with an editorial visual hierarchy', should_trigger: true },
    { query: 'Design a new landing page for our portfolio website', should_trigger: true },
    { query: 'What is a stock valuation model?', should_trigger: false },
    { query: 'Write a polite apology email', should_trigger: false },
  ];
  const set = normalizeEvalData(data, { skillName: 'ui-design-craft' });
  const res = runRoutingEval(d.skills, set, { threshold: 0.14 });
  assert.ok(res.summary.isolatedAccuracy > res.summary.accuracy, `expected isolated ${res.summary.isolatedAccuracy} > catalog ${res.summary.accuracy}`);
  assert.ok(res.failures.some((f) => f.category === 'stolen-trigger'));
});

test('supports mixed multi-skill skill-creator cases in one run', () => {
  const d = discoverSkills([FIXTURE_SKILLS]);
  const data = [
    { query: 'Build a DCF model for a stock valuation', should_trigger: true, skill: 'equity-research' },
    { query: 'Draft a polite apology email to a client', should_trigger: true, skill: 'mail-composer' },
    { query: 'How do I bake sourdough bread?', should_trigger: false, skill: 'equity-research' },
    { query: 'How do I bake sourdough bread?', should_trigger: false, skill: 'mail-composer' },
  ];
  const set = normalizeEvalData(data, { skillName: 'ignored-fallback' });
  const res = runRoutingEval(d.skills, set, { threshold: 0.14 });
  assert.equal(res.summary.total, 4);
  assert.equal(res.summary.tp, 2);
  assert.equal(res.summary.tn, 2);
  assert.equal(res.summary.accuracy, 1);
});

test('flags unknown skill names in eval set', () => {
  const d = discoverSkills([FIXTURE_SKILLS]);
  const set = normalizeEvalData([{ query: 'hi there', expect: 'does-not-exist' }]);
  const res = runRoutingEval(d.skills, set);
  assert.deepEqual(res.unknownTargets, ['does-not-exist']);
});

test('eval scaffold and collision analysis run cleanly', () => {
  const d = discoverSkills([FIXTURE_SKILLS]);
  const scaffold = generateEvalScaffold(d.skills);
  assert.ok(scaffold.cases.length > d.skills.length);
  const set = normalizeEvalData(scaffold);
  const res = runRoutingEval(d.skills, set);
  assert.equal(res.summary.total, scaffold.cases.length);

  const coll = buildCollisionAnalysis(d.skills, { minOverlap: 0.05 });
  assert.equal(coll.skills.length, d.skills.length);
  assert.ok(Array.isArray(coll.matrix));
  assert.ok(coll.matrix[0].length === d.skills.length);
});
