import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { parseFrontmatter } from './frontmatter.js';
import { estimateTokens } from './tokens.js';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', '.next', 'coverage', '.venv', 'venv',
  '__pycache__', 'target', '.cache', '.turbo', '.parcel-cache', 'vendor',
]);

export const GLOBAL_SKILL_DIRS = [
  { label: 'claude-code-user', dir: path.join(os.homedir(), '.claude', 'skills') },
  { label: 'agents-user', dir: path.join(os.homedir(), '.agents', 'skills') },
  { label: 'codex-user', dir: path.join(os.homedir(), '.codex', 'skills') },
  { label: 'workbuddy-user', dir: path.join(os.homedir(), '.workbuddy', 'skills') },
  { label: 'gemini-user', dir: path.join(os.homedir(), '.gemini', 'skills') },
];

export function defaultProjectSkillDirs(cwd = process.cwd()) {
  return [
    { label: 'claude-code-project', dir: path.join(cwd, '.claude', 'skills') },
    { label: 'agents-project', dir: path.join(cwd, '.agents', 'skills') },
    { label: 'codex-project', dir: path.join(cwd, '.codex', 'skills') },
    { label: 'skills-dir', dir: path.join(cwd, 'skills') },
  ];
}

function findSkillFiles(root, maxDepth = 6, out = []) {
  const st = safeStat(root);
  if (!st) return out;
  if (st.isFile()) {
    if (path.basename(root).toLowerCase() === 'skill.md') out.push(root);
    return out;
  }
  const direct = path.join(root, 'SKILL.md');
  if (safeStat(direct)?.isFile()) out.push(direct);

  // Check immediate child directories first (common case: <skillsRoot>/<skillName>/SKILL.md)
  if (maxDepth <= 0) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    // Skip hidden directories except known harness config folders
    if (entry.name.startsWith('.') && !['.claude', '.agents', '.codex', '.gemini', '.workbuddy', '.cursor', '.github'].includes(entry.name)) continue;
    findSkillFiles(path.join(root, entry.name), maxDepth - 1, out);
  }
  return out;
}

function safeStat(p) {
  try { return fs.statSync(p); } catch { return null; }
}

function inferHarnessLabel(skillDir) {
  const parts = skillDir.split(path.sep);
  const markers = {
    '.claude': 'claude-code',
    '.agents': 'agents',
    '.codex': 'codex',
    '.workbuddy': 'workbuddy',
    '.gemini': 'gemini',
    '.cursor': 'cursor',
  };
  for (let i = 0; i < parts.length; i++) {
    const label = markers[parts[i]];
    if (label) {
      const isUser = parts[i - 1] === (os.userInfo()?.username || '') || parts[i - 2] === 'Users' || parts[i - 2] === 'home';
      return isUser ? `${label}-user` : `${label}-project`;
    }
  }
  return 'explicit';
}

export function loadSkillFromFile(skillFile, sourceLabel) {
  const skillDir = path.dirname(skillFile);
  let raw = '';
  try {
    raw = fs.readFileSync(skillFile, 'utf8');
  } catch (err) {
    return { name: path.basename(skillDir), dir: skillDir, path: skillFile, error: err.message };
  }
  const parsed = parseFrontmatter(raw);
  const fm = parsed.frontmatter || {};
  const name = typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : path.basename(skillDir);
  const description = typeof fm.description === 'string' ? fm.description.trim() : '';
  const dirName = path.basename(skillDir);
  return {
    name,
    declaredName: typeof fm.name === 'string' ? fm.name : null,
    description,
    dir: skillDir,
    dirName,
    path: skillFile,
    relPath: skillFile,
    sourceLabel: sourceLabel || inferHarnessLabel(skillDir),
    frontmatter: fm,
    rawFrontmatter: parsed.rawFrontmatter,
    frontmatterKeys: Object.keys(fm),
    frontmatterError: parsed.error,
    body: parsed.body,
    bodyStartLine: parsed.bodyStartLine || parsed.endLine + 1 || 2,
    bodyLines: parsed.body.split(/\r?\n/).length,
    raw,
    metaTokens: estimateTokens(`${name} ${description}`),
    descriptionTokens: estimateTokens(description),
    files: listBundleFiles(skillDir),
  };
}

function listBundleFiles(dir, base = dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listBundleFiles(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

/**
 * Discover skills from a list of paths (skill dirs, skills roots, SKILL.md files, or project roots).
 * Deduplicates by realpath. Returns { skills, duplicates, scannedRoots }.
 */
export function discoverSkills(inputs, { global = false, maxDepth = 6 } = {}) {
  const targets = [];
  if (global) {
    for (const g of GLOBAL_SKILL_DIRS) {
      if (safeStat(g.dir)?.isDirectory()) targets.push({ path: g.dir, label: g.label });
    }
  }
  for (const input of inputs || []) {
    const resolved = path.resolve(input);
    // Protect against accidentally passing a home directory or filesystem root without --global
    if (path.resolve(resolved) === path.resolve(os.homedir())) {
      for (const g of GLOBAL_SKILL_DIRS) {
        if (safeStat(g.dir)?.isDirectory()) targets.push({ path: g.dir, label: g.label });
      }
      continue;
    }
    targets.push({ path: resolved, label: inferHarnessLabel(resolved) });
  }

  const seenReal = new Map();
  const skills = [];
  const rootsUsed = [];

  for (const t of targets) {
    if (!safeStat(t.path)) continue;
    rootsUsed.push(t.path);
    const files = findSkillFiles(t.path, maxDepth);
    for (const f of files) {
      let real = f;
      try { real = fs.realpathSync(f); } catch { /* keep */ }
      if (seenReal.has(real)) {
        seenReal.get(real).alsoFoundIn.add(t.label);
        continue;
      }
      const skill = loadSkillFromFile(f, t.label);
      skill.alsoFoundIn = new Set();
      seenReal.set(real, skill);
      skills.push(skill);
    }
  }

  skills.sort((a, b) => String(a.name).localeCompare(String(b.name)));

  // Group by declared name for shadow/collision detection
  const byName = new Map();
  for (const s of skills) {
    const key = s.declaredName || s.name;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(s);
  }
  const duplicates = [];
  for (const [name, group] of byName) {
    if (group.length > 1) {
      duplicates.push({ name, skills: group.map((g) => ({ name: g.name, path: g.path, sourceLabel: g.sourceLabel })) });
    }
  }

  return { skills, duplicates, rootsUsed };
}
