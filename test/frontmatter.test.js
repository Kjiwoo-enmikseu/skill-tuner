import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, setFrontmatterStringField } from '../src/frontmatter.js';

test('parses simple frontmatter and quoted colons', () => {
  const md = [
    '---',
    'name: my-skill',
    'description: "Build things: fast and clean: yes"',
    'disable-model-invocation: true',
    '---',
    '',
    '# Title',
    'Body text.',
  ].join('\n');
  const r = parseFrontmatter(md);
  assert.equal(r.error, null);
  assert.equal(r.frontmatter.name, 'my-skill');
  assert.equal(r.frontmatter.description, 'Build things: fast and clean: yes');
  assert.equal(r.frontmatter['disable-model-invocation'], true);
  assert.match(r.body, /# Title/);
});

test('handles unquoted plain strings containing colons and URLs', () => {
  const md = [
    '---',
    'name: web',
    'description: 用于网页设计：支持 React、Vue；详见 https://example.com/guide',
    '---',
    'body',
  ].join('\n');
  const r = parseFrontmatter(md);
  assert.equal(r.frontmatter.description, '用于网页设计：支持 React、Vue；详见 https://example.com/guide');
});

test('parses nested mappings, inline arrays, sequences, and block scalars', () => {
  const md = [
    '---',
    'name: complex',
    'description: >-',
    '  A long folded description',
    '  spanning two lines.',
    'allowed-tools: [Read, Write, "Bash(npm:*)"]',
    'metadata:',
    '  version: "1.2.3"',
    '  tags:',
    '    - design',
    '    - frontend',
    'author:',
    '  name: Jane',
    '  url: https://jane.dev',
    '---',
    'Body',
  ].join('\n');
  const r = parseFrontmatter(md);
  assert.equal(r.error, null);
  assert.equal(r.frontmatter.description, 'A long folded description spanning two lines.');
  assert.deepEqual(r.frontmatter['allowed-tools'], ['Read', 'Write', 'Bash(npm:*)']);
  assert.equal(r.frontmatter.metadata.version, '1.2.3');
  assert.deepEqual(r.frontmatter.metadata.tags, ['design', 'frontend']);
  assert.equal(r.frontmatter.author.name, 'Jane');
  assert.equal(r.frontmatter.author.url, 'https://jane.dev');
});

test('reports error when frontmatter missing or malformed', () => {
  const r = parseFrontmatter('# Just a heading\nNo frontmatter');
  assert.ok(r.error);
  assert.equal(r.frontmatter, null);
});

test('setFrontmatterStringField updates description and removes old block scalar lines', () => {
  const md = [
    '---',
    'name: keep-me',
    'description: |-',
    '  old line one',
    '  old line two',
    'metadata:',
    '  keep: yes-value',
    '---',
    '',
    'Body unchanged.',
  ].join('\n');
  const updated = setFrontmatterStringField(md, 'description', 'New description with "quotes" and: colon');
  const r = parseFrontmatter(updated);
  assert.equal(r.frontmatter.name, 'keep-me');
  assert.equal(r.frontmatter.description, 'New description with "quotes" and: colon');
  assert.equal(r.frontmatter.metadata.keep, 'yes-value');
  assert.ok(!updated.includes('old line one'));
  assert.ok(updated.endsWith('Body unchanged.'));
});
