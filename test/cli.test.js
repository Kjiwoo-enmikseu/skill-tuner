import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(__dirname, '../bin/skill-tuner.js');
const EXAMPLES = path.resolve(__dirname, '../examples/skills');
const EVALS = path.resolve(__dirname, '../examples/evals.json');

function run(args, opts = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', ...opts });
}

test('CLI scan --format json returns parseable report with findings', () => {
  const r = run(['scan', EXAMPLES, '--format', 'json']);
  assert.equal(r.status, 1, 'errors present -> exit 1');
  const data = JSON.parse(r.stdout);
  assert.equal(data.audit.summary.skillsScanned, 5);
  assert.ok(data.audit.summary.counts.error >= 1);
});

test('CLI scan --fail-on none exits 0 even with findings', () => {
  const r = run(['scan', EXAMPLES, '--fail-on', 'none']);
  assert.equal(r.status, 0);
});

test('CLI route --format sarif emits valid SARIF 2.1.0 with rule descriptors', () => {
  const r = run(['route', EXAMPLES, '--evals', EVALS, '--format', 'sarif', '--fail-on', 'none']);
  assert.equal(r.status, 0, r.stderr);
  const sarif = JSON.parse(r.stdout);
  assert.equal(sarif.version, '2.1.0');
  assert.equal(sarif.runs[0].tool.driver.name, 'skill-tuner');
  assert.ok(Array.isArray(sarif.runs[0].results));
});

test('CLI route respects --min-accuracy gate', () => {
  const fail = run(['route', EXAMPLES, '--evals', EVALS, '--min-accuracy', '0.99', '--fail-on', 'none']);
  assert.equal(fail.status, 1);
  const pass = run(['route', EXAMPLES, '--evals', EVALS, '--min-accuracy', '0.1', '--fail-on', 'none']);
  assert.equal(pass.status, 0);
});

test('CLI HTML report escapes malicious HTML in skill descriptions (no XSS injection)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-xss-'));
  try {
    const dir = path.join(tmp, 'evil-skill');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), [
      '---',
      'name: evil-skill',
      'description: Testing </td><script>alert(1)</script> <img src=x onerror=alert(1)> payloads in HTML output files.',
      '---',
      'body',
    ].join('\n'));
    const outFile = path.join(tmp, 'report.html');
    const r = run(['scan', tmp, '--format', 'html', '-o', outFile, '--fail-on', 'none']);
    assert.equal(r.status, 0, r.stderr);
    const html = fs.readFileSync(outFile, 'utf8');
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'), 'raw img payload must not appear');
    assert.ok(!html.includes('</td><script>alert(1)</script>'), 'raw closing-cell script must not appear');
    assert.ok(html.includes('&lt;script&gt;'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI gen-evals writes scaffold and refuses overwrite without --force', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-gen-'));
  try {
    const out = path.join(tmp, 'evals.json');
    const r1 = run(['gen-evals', EXAMPLES, '-o', out]);
    assert.equal(r1.status, 0, r1.stderr);
    const data = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(Array.isArray(data.cases) && data.cases.length > 0);

    const r2 = run(['gen-evals', EXAMPLES, '-o', out]);
    assert.equal(r2.status, 2, 'refuses overwrite without --force');

    const r3 = run(['gen-evals', EXAMPLES, '-o', out, '--force']);
    assert.equal(r3.status, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI skill-creator format eval requires --skill or infers from folder evals.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-sc-'));
  try {
    const r = run(['route', EXAMPLES, '--evals', path.resolve(__dirname, '../examples/evals-skill-creator.json'), '--skill', 'ui-design-craft', '--format', 'json', '--fail-on', 'none']);
    assert.equal(r.status, 0, r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.routing.mode, 'skill-creator');
    assert.ok(data.routing.summary.isolatedAccuracy > data.routing.summary.accuracy);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('CLI: -f json, invalid options and clean stdout with -o', () => {
  const short = run(['scan', EXAMPLES, '-f', 'json', '--fail-on', 'none']);
  assert.equal(short.status, 0, short.stderr);
  assert.equal(JSON.parse(short.stdout).audit.summary.skillsScanned, 5);

  for (const args of [
    ['scan', EXAMPLES, '--fail-on', 'bogus'],
    ['scan', EXAMPLES, '--threshold', 'abc'],
    ['scan', EXAMPLES, '-f'],
    ['README.md'],
  ]) {
    const r = run(args);
    assert.equal(r.status, 2, `expected exit 2 for ${args.join(' ')}`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-json-out-'));
  try {
    const out = path.join(tmp, 'report.json');
    const r = run(['scan', EXAMPLES, '-f', 'json', '-o', out, '--fail-on', 'none']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), '');
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).audit.summary.skillsScanned, 5);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
