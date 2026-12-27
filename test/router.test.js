import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, estimateTokens } from '../src/tokens.js';
import { CatalogRouter, extractTriggerPhrases } from '../src/router.js';

const SKILLS = [
  { name: 'web-craft', description: 'Web design and landing page craft. Use when designing websites, portfolios, or 「去 AI 味」 pages.' },
  { name: 'stock-value', description: 'Equity valuation, DCF models, and stock research reports. Use when analyzing company fundamentals.' },
  { name: 'sql-helper', description: 'Write SQL queries, database migrations, and Postgres index tuning. Use for SQL optimization.' },
];

test('tokenize extracts English stems and CJK bigrams, filters stopwords', () => {
  const t = tokenize('The design patterns for designing websites, 网页设计与模板');
  assert.ok(t.includes('design'));
  assert.ok(t.includes('website'));
  assert.ok(t.includes('设计'));
  assert.ok(t.includes('模板'));
  assert.ok(t.includes('网页'));
  assert.ok(!t.includes('the'));
  assert.ok(!t.includes('for'));
});

test('estimateTokens counts CJK heavier than Latin characters', () => {
  assert.equal(estimateTokens('网页设计'), 4);
  assert.equal(estimateTokens('abcdefgh'), 2);
});

test('extractTriggerPhrases finds Chinese corner quotes and English quotes', () => {
  const p = extractTriggerPhrases('Use for pages: 「去 AI 味」「落地页改版」, or "polish layout"');
  assert.ok(p.includes('去 AI 味'));
  assert.ok(p.includes('落地页改版'));
  assert.ok(p.includes('polish layout'));
});

test('CatalogRouter ranks correct skills for English and Chinese prompts', () => {
  const r = new CatalogRouter(SKILLS);
  assert.equal(r.rank('Help me with a DCF model for this equity stock').predicted, 'stock-value');
  assert.equal(r.rank('Optimize this Postgres SQL query with an index').predicted, 'sql-helper');
  assert.equal(r.rank('网页太像模板了，去 AI 味重新排版').predicted, 'web-craft');
});

test('unrelated prompts stay below default threshold', () => {
  const r = new CatalogRouter(SKILLS);
  assert.equal(r.rank('What is the boiling point of water at sea level?').predicted, null);
});

test('explicit skill name mention overrides competing keywords', () => {
  const r = new CatalogRouter(SKILLS);
  assert.equal(r.rank('Use sql-helper to help with a website for my store').predicted, 'sql-helper');
  assert.equal(r.rank('/web-craft write an sql query').predicted, 'web-craft');
});
