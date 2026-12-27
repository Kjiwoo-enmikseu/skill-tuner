import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverSkills } from '../src/discover.js';
import { runAudit } from '../src/audit.js';

function makeTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'skill-tuner-test-'));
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

test('audit catches all core rule violations on a bad skill and none on a clean one', () => {
  const root = makeTmp();
  try {
    const longDesc = 'a'.repeat(1050);
    writeSkill(root, 'bad-dir', [
      '---',
      'name: Bad_Name',
      `description: ${longDesc} <tag>`,
      'custom_key: 1',
      '---',
      'Link to [missing](references/nope.md).',
      'Path: /Users/realperson/data/file.txt and /Users/you/example.txt',
      ...Array.from({ length: 505 }, () => 'line'),
    ].join('\n'), { 'references/orphan.md': 'unused' });

    writeSkill(root, 'clean-skill', [
      '---',
      'name: clean-skill',
      'description: Clean helper for data CSV parsing. Use when importing, cleaning, or validating CSV files in Python.',
      '---',
      '',
      'Read [guide](references/guide.md) before running `scripts/run.py`.',
    ].join('\n'), {
      'references/guide.md': 'ok',
      'scripts/run.py': 'print(1)',
    });

    const disc = discoverSkills([root]);
    const res = runAudit(disc);
    const ruleIds = new Set(res.findings.filter((f) => f.skill === 'Bad_Name').map((f) => f.ruleId));
    assert.ok(ruleIds.has('ST02'), 'kebab-case');
    assert.ok(ruleIds.has('ST03'), 'dir mismatch');
    assert.ok(ruleIds.has('ST04'), 'length');
    assert.ok(ruleIds.has('ST05'), 'angle brackets');
    assert.ok(ruleIds.has('ST07'), 'body length');
    assert.ok(ruleIds.has('ST08'), 'broken ref');
    assert.ok(ruleIds.has('ST09'), 'personal path (should ignore /Users/you/)');
    assert.ok(ruleIds.has('ST11'), 'unknown key');
    assert.ok(ruleIds.has('ST12'), 'orphan ref');

    const st09 = res.findings.filter((f) => f.ruleId === 'ST09' && f.skill === 'Bad_Name');
    assert.equal(st09.length, 1, 'only one personal path should be flagged, not /Users/you/');

    const cleanFindings = res.findings.filter((f) => f.skill === 'clean-skill' && f.severity !== 'info');
    assert.equal(cleanFindings.length, 0, `clean skill should have no warn/error: ${JSON.stringify(cleanFindings)}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('flags duplicate skill names across sibling directories', () => {
  const root = makeTmp();
  try {
    writeSkill(root, 'one', '---\nname: same-name\ndescription: First version of the helper skill. Use when testing one.\n---\nbody');
    writeSkill(root, 'two', '---\nname: same-name\ndescription: Second version of the helper skill. Use when testing two.\n---\nbody');
    const disc = discoverSkills([root]);
    assert.equal(disc.duplicates.length, 1);
    const res = runAudit(disc);
    assert.equal(res.findings.filter((f) => f.ruleId === 'ST13').length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
