import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverSkills } from '../src/discover.js';
import { runAudit, AUDIT_RULES } from '../src/audit.js';
import { buildCollisionAnalysis, buildSuggestions, generateEvalScaffold } from '../src/suggest.js';
import { toSarif } from '../src/report.js';

const CLEAN_DESC = 'Parse and validate CSV files. Use when importing, cleaning, or checking tabular data.';
const CLEAN_BODY = 'Read [guide](references/guide.md) before running `scripts/run.py`.';
const CLEAN_FILES = { 'references/guide.md': 'ok', 'scripts/run.py': 'print(1)' };

function makeTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'st-rules-'));
}

function writeSkill(root, dirName, content, extraFiles = {}) {
  const dir = path.join(root, dirName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
  for (const [rel, text] of Object.entries(extraFiles)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text, 'utf8');
  }
  return dir;
}

function skillMd({ name = 'demo-skill', desc = CLEAN_DESC, body = CLEAN_BODY, extraFrontmatter = '' } = {}) {
  return ['---', `name: ${name}`, `description: ${desc}`, extraFrontmatter, '---', '', body].join('\n');
}

function auditInline(content, extraFiles = {}) {
  const root = makeTmp();
  try {
    writeSkill(root, 'demo-skill', content, extraFiles);
    return runAudit(discoverSkills([root])).findings;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function ruleIds(findings) {
  return new Set(findings.map((f) => f.ruleId));
}

test('AUDIT_RULES declares ST01–ST13', () => {
  assert.deepEqual(AUDIT_RULES.map((r) => r.id), Array.from({ length: 13 }, (_, i) => `ST${String(i + 1).padStart(2, '0')}`));
});

test('every ST rule has a matching (hit) and non-matching (clean) case', () => {
  const root = makeTmp();
  try {
    // Clean baseline: no findings of any severity.
    writeSkill(root, 'demo-skill', skillMd(), CLEAN_FILES);
    const clean = runAudit(discoverSkills([root])).findings;
    assert.equal(clean.length, 0, `clean skill should have 0 findings: ${JSON.stringify(clean)}`);

    const cases = {
      ST01: ['# no frontmatter\nJust body text.', {}],
      ST02: [skillMd({ name: 'Bad_Name' }), CLEAN_FILES],
      ST03: [skillMd({ name: 'other-name' }), CLEAN_FILES],
      ST04: [skillMd({ desc: 'a'.repeat(1050) }), CLEAN_FILES],
      ST05: [skillMd({ desc: `${CLEAN_DESC} <div>` }), CLEAN_FILES],
      ST06: [skillMd({ desc: 'A utility performing deterministic column normalization and delimiter detection across structured text inputs.' }), CLEAN_FILES],
      ST07: [skillMd({ body: Array.from({ length: 505 }, () => 'line').join('\n') }), CLEAN_FILES],
      ST08: [skillMd({ body: 'Read `references/missing.md` for details.' }), CLEAN_FILES],
      ST09: [skillMd({ body: 'Data lives at /Users/realperson/data/file.txt' }), CLEAN_FILES],
      ST10: [skillMd({ desc: `${CLEAN_DESC} ` + 'extra descriptive terms for routing and catalog context. '.repeat(12) }), CLEAN_FILES],
      ST11: [skillMd({ extraFrontmatter: 'custom_key: 1' }), CLEAN_FILES],
      ST12: [skillMd(), { ...CLEAN_FILES, 'references/orphan.md': 'unused' }],
    };

    for (const [ruleId, [content, files]] of Object.entries(cases)) {
      const findings = auditInline(content, files);
      assert.ok(ruleIds(findings).has(ruleId), `${ruleId} should hit its violation fixture; got ${[...ruleIds(findings)]}`);
      assert.equal(ruleIds(clean).has(ruleId), false, `${ruleId} should not hit the clean fixture`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ST13 fires on duplicate names and stays silent on unique names', () => {
  const root = makeTmp();
  try {
    writeSkill(root, 'one', skillMd({ name: 'same-name' }), CLEAN_FILES);
    writeSkill(root, 'two', skillMd({ name: 'same-name' }), CLEAN_FILES);
    assert.equal(runAudit(discoverSkills([root])).findings.filter((f) => f.ruleId === 'ST13').length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('collision matrix, suggestions, eval scaffold and SARIF report cover all 13 rules', () => {
  const fixtures = path.resolve('examples/skills');
  const disc = discoverSkills([fixtures]);
  const audit = runAudit(disc);
  const collision = buildCollisionAnalysis(disc.skills);
  assert.equal(collision.matrix.length, disc.skills.length);
  assert.ok(collision.pairs.length >= 1);

  const suggestions = buildSuggestions(disc.skills, audit, collision, null);
  assert.ok(Array.isArray(suggestions));

  const scaffold = generateEvalScaffold(disc.skills);
  assert.ok(Array.isArray(scaffold.cases) && scaffold.cases.length > 0);

  const sarif = JSON.parse(toSarif({ audit }));
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].tool.driver.rules.length, 13);
  assert.ok(sarif.runs[0].results.length >= audit.findings.length);
});

test('ST08 ignores illustrative directory trees and doc snippets', () => {
  const tree = [
    'Read [guide](references/guide.md) for the workflow.',
    '',
    '```',
    'my-skill/',
    '├── scripts/example.sh',
    '└── assets/logo.png',
    '```',
    '',
    '```python',
    '# See references/not-shipped.md for the full walkthrough',
    'print(1)',
    '```',
    '',
    'Invoke it via `bash scripts/tool.sh` (placeholder command name).',
  ].join('\n');
  const findings = auditInline(skillMd({ body: tree }), { 'references/guide.md': 'ok' });
  assert.equal(findings.filter((f) => f.ruleId === 'ST08').length, 0, JSON.stringify(findings));
});

test('ST08 still reports missing files referenced from runnable commands', () => {
  const body = [
    'Read [guide](references/guide.md) before running `scripts/run.py`.',
    '',
    '```bash',
    'python3 scripts/check_vault.py --strict',
    '```',
  ].join('\n');
  const findings = auditInline(skillMd({ body }), CLEAN_FILES);
  const st08 = findings.filter((f) => f.ruleId === 'ST08');
  assert.equal(st08.length, 1);
  assert.match(st08[0].message, /scripts\/check_vault\.py/);
});
