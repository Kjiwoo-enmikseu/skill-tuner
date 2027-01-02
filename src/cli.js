import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverSkills, defaultProjectSkillDirs } from './discover.js';
import { runAudit } from './audit.js';
import { loadEvalSet, discoverEvalFiles, runRoutingEval } from './evals.js';
import { buildCollisionAnalysis, buildSuggestions, generateEvalScaffold } from './suggest.js';
import { toJsonReport, toTerminalReport, toMarkdownReport, toSarif, toHtmlReport } from './report.js';
import { llmRouteEval } from './llm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

const HELP = `skill-tuner v${PKG.version} — Catalog-level audit & routing benchmark for Agent Skills

USAGE
  skill-tuner <command> [paths...] [options]

COMMANDS
  scan [paths...]       Static audit (spec, references, context budget) + collision summary
  route [paths...]      Benchmark skill routing against eval cases (offline BM25/TF-IDF or --llm)
  matrix [paths...]     Show pairwise description collision matrix and overlapping terms
  suggest [paths...]    Actionable, grounded suggestions to improve descriptions
  gen-evals [paths...]  Generate a draft evals.json from trigger phrases in descriptions

PATHS
  Skill folders, skills root directories (e.g. ~/.claude/skills), single SKILL.md files,
  or a project root (scans for skills recursively, skipping node_modules/.git/dist).
  Omit paths to auto-detect .claude/skills, .agents/skills, skills/ in the current directory.
  Pass --global to scan all default user-level skill directories (~/.claude/skills, etc.).

OPTIONS
  --global              Scan default user-level skill directories across agent clients
  --evals <file>        Path to eval JSON (repeatable). Supports catalog format
                        {"cases":[{"query":"...","expect":"name"|null}]}
                        and official skill-creator format [{"query":"...","should_trigger":true}]
  --skill <name>        Target skill name for skill-creator format eval files
  --threshold <0..1>    Trigger score threshold for offline router (default: 0.14)
  --overlap <0..1>      Minimum cosine similarity to report colliding pairs (default: 0.2)
  --llm                 Use an OpenAI-compatible LLM as router instead of offline scorer
                        (env: SKILL_TUNER_API_KEY / OPENAI_API_KEY, SKILL_TUNER_BASE_URL / OPENAI_BASE_URL,
                         SKILL_TUNER_MODEL; never called without --llm)
  --format <fmt>        terminal (default) | json | markdown | sarif | html
  -o, --output <file>   Write report to a file instead of stdout
  --fail-on <level>     Exit 1 on audit severity >= level: error (default) | warning | none
  --min-accuracy <0..1> Exit 1 if routing accuracy is below this value (CI gate)
  --no-color            Disable ANSI colors in terminal output
  --force               Allow gen-evals to overwrite an existing output file
  -h, --help            Show help
  -V, --version         Show version

EXAMPLES
  # Audit all skills installed on your machine
  npx skill-tuner scan --global

  # Run offline routing benchmark against a skills directory
  npx skill-tuner route ./skills --evals ./evals.json --min-accuracy 0.85

  # Generate a self-contained HTML audit report
  npx skill-tuner route ./skills --evals ./evals.json --format html -o report.html
`;

export function parseArgs(argv) {
  const args = argv.slice(2);
  const opts = { paths: [], evals: [], threshold: undefined, overlap: 0.2, format: 'terminal', output: null, failOn: 'error', minAccuracy: undefined, color: true, global: false, llm: false, force: false, help: false, version: false, skill: undefined };
  let command = null;

  const commands = new Set(['scan', 'route', 'matrix', 'suggest', 'gen-evals', 'help']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (command === null && !a.startsWith('-') && commands.has(a)) {
      command = a === 'help' ? null : a;
      if (a === 'help') opts.help = true;
      continue;
    }
    if (a === '-h' || a === '--help') { opts.help = true; continue; }
    if (a === '-V' || a === '--version') { opts.version = true; continue; }
    if (a === '--global') { opts.global = true; continue; }
    if (a === '--llm') { opts.llm = true; continue; }
    if (a === '--no-color') { opts.color = false; continue; }
    if (a === '--force') { opts.force = true; continue; }
    const next = () => {
      i++;
      if (i >= args.length) throw new Error(`Missing value for ${a}`);
      return args[i];
    };
    if (a === '--evals') { opts.evals.push(next()); continue; }
    if (a === '--skill') { opts.skill = next(); continue; }
    if (a === '--threshold' || a === '--overlap' || a === '--min-accuracy') {
      const raw = next();
      const num = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(num) || num < 0 || num > (a === '--threshold' ? 1 : a === '--overlap' ? 1 : 1)) {
        throw new Error(`Invalid ${a}: ${raw} (expected a number between 0 and 1)`);
      }
      if (a === '--threshold') opts.threshold = num;
      else if (a === '--overlap') opts.overlap = num;
      else opts.minAccuracy = num;
      continue;
    }
    if (a === '-f' || a === '--format') { opts.format = next(); continue; }
    if (a === '-o' || a === '--output') { opts.output = next(); continue; }
    if (a === '--fail-on') {
      opts.failOn = next();
      if (!['error', 'warning', 'none'].includes(opts.failOn)) {
        throw new Error(`Unknown --fail-on: ${opts.failOn} (use error, warning or none)`);
      }
      continue;
    }
    if (a.startsWith('-')) throw new Error(`Unknown option: ${a}`);
    opts.paths.push(a);
  }
  if (command === null) {
    if (opts.paths.length || opts.global) {
      throw new Error(`Unknown command: ${opts.paths[0] || '--global'}. Use scan, route, matrix, suggest or gen-evals (or --help).`);
    }
    if (!opts.help && !opts.version) opts.help = true;
  }

  if (!opts.color || process.env.NO_COLOR || (!opts.output && !process.stdout.isTTY && opts.format === 'terminal')) {
    // Keep ANSI in terminal when TTY, strip when piped unless NO_COLOR unset
    if (process.env.NO_COLOR || !process.stdout.isTTY || opts.output) opts.color = false;
  }
  if (!opts.color && opts.format === 'terminal' && !opts.output && process.env.FORCE_COLOR) opts.color = true;

  return { command, opts };
}

function resolveInputPaths(paths, useGlobal) {
  if (paths.length) return paths;
  if (useGlobal) return [];
  const found = defaultProjectSkillDirs().filter((d) => fs.existsSync(d.dir)).map((d) => d.dir);
  if (found.length) return found;
  // Fallback to cwd (finds skills/ subfolders or root SKILL.md)
  return ['.'];
}

function writeOrPrint(content, opts) {
  if (opts.output) {
    const outPath = path.resolve(opts.output);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, content, 'utf8');
    console.error(`Report written to ${outPath}`);
  } else {
    process.stdout.write(content + (content.endsWith('\n') ? '' : '\n'));
  }
}

function renderBundle(bundle, opts) {
  switch (opts.format) {
    case 'json': return toJsonReport(bundle);
    case 'markdown': case 'md': return toMarkdownReport(bundle);
    case 'sarif': return toSarif(bundle);
    case 'html': return toHtmlReport(bundle);
    case 'terminal': case 'text': return toTerminalReport(bundle, { color: opts.color });
    default: throw new Error(`Unknown format "${opts.format}". Use terminal, json, markdown, sarif, or html.`);
  }
}

export async function main(argv = process.argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}\nRun skill-tuner --help for usage.`);
    process.exitCode = 2;
    return;
  }
  const { command, opts } = parsed;
  if (opts.version) { console.log(PKG.version); return; }
  if (opts.help || !command) { console.log(HELP); return; }

  try {
    const inputPaths = resolveInputPaths(opts.paths, opts.global);
    const discovery = discoverSkills(inputPaths, { global: opts.global });
    if (!discovery.skills.length) {
      console.error('No skills found. Point skill-tuner at a directory containing SKILL.md folders (or pass --global).');
      process.exitCode = 2;
      return;
    }

    const auditResult = runAudit(discovery);
    const collision = buildCollisionAnalysis(discovery.skills, { minOverlap: opts.overlap });
    const bundle = {};

    if (command === 'scan') {
      bundle.audit = auditResult;
      bundle.collision = collision;
      bundle.suggestions = buildSuggestions(discovery.skills, auditResult, collision, null);
      writeOrPrint(renderBundle(bundle, opts), opts);
      const threshold = opts.failOn;
      if (threshold !== 'none' && (auditResult.summary.counts.error > 0 || (threshold === 'warning' && auditResult.summary.counts.warning > 0))) {
        process.exitCode = 1;
      }
      return;
    }

    if (command === 'matrix') {
      bundle.skills = discovery.skills.map((s) => ({ name: s.name, description: s.description, metaTokens: s.metaTokens }));
      bundle.matrix = collision.matrix;
      bundle.collision = collision;
      if (opts.format === 'terminal' || opts.format === 'text') {
        const lines = ['', `  skill-tuner matrix — ${collision.skills.length} skills (cosine >= ${collision.threshold})`, ''];
        if (!collision.pairs.length) lines.push('  No overlapping pairs above threshold.');
        for (const p of collision.pairs) {
          lines.push(`  ${p.similarity.toFixed(3)}  ${p.a}  <->  ${p.b}`);
          lines.push(`           shared: ${p.sharedTerms.slice(0, 8).join(', ') || '—'}`);
        }
        writeOrPrint(lines.join('\n') + '\n', opts);
      } else {
        writeOrPrint(renderBundle(bundle, opts), opts);
      }
      return;
    }

    if (command === 'suggest') {
      const suggestions = buildSuggestions(discovery.skills, auditResult, collision, null);
      bundle.audit = auditResult;
      bundle.collision = collision;
      bundle.suggestions = suggestions;
      if (opts.format === 'terminal' || opts.format === 'text') {
        const lines = ['', '  skill-tuner suggestions'];
        if (!suggestions.length) lines.push('  No description suggestions — catalog looks clean.');
        for (const sg of suggestions) {
          lines.push('', `  ${sg.skill}`);
          for (const s of sg.suggestions) {
            lines.push(`    [${s.priority}] ${s.kind}: ${s.message}`);
            if (s.recommendation) lines.push(`      -> ${s.recommendation}`);
            if (s.exampleAppendix) lines.push(`      + ${s.exampleAppendix}`);
          }
        }
        writeOrPrint(lines.join('\n') + '\n', { ...opts, color: false });
      } else {
        writeOrPrint(renderBundle(bundle, opts), opts);
      }
      return;
    }

    if (command === 'gen-evals') {
      const scaffold = generateEvalScaffold(discovery.skills, { threshold: opts.threshold ?? 0.14 });
      const json = JSON.stringify(scaffold, null, 2) + '\n';
      if (opts.output) {
        const outPath = path.resolve(opts.output);
        if (fs.existsSync(outPath) && !opts.force) throw new Error(`File already exists: ${outPath} (pass --force to overwrite)`);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, json, 'utf8');
        console.log(`Wrote ${scaffold.cases.length} draft cases to ${outPath}`);
        console.log('Review the queries and add negative examples before using this as ground truth.');
      } else {
        process.stdout.write(json);
      }
      return;
    }

    if (command === 'route') {
      const threshold = opts.threshold ?? 0.14;
      let routeResult = null;
      let evalFiles = opts.evals.map((f) => ({ file: path.resolve(f), skillName: opts.skill }));
      if (!evalFiles.length) {
        const auto = discoverEvalFiles(discovery.skills);
        evalFiles = auto.filter((e) => opts.skill ? e.skillName === opts.skill : true);
      }
      if (!evalFiles.length) {
        console.error('No eval cases found. Pass --evals <file>, or generate a starter file with:\n  skill-tuner gen-evals <dir> -o evals.json');
        process.exitCode = 2;
        return;
      }

      // Merge multiple eval files
      let combinedSet = null;
      for (const ef of evalFiles) {
        const loaded = loadEvalSet(ef.file, { skillName: opts.skill || ef.skillName, threshold: opts.threshold });
        if (!combinedSet) {
          combinedSet = loaded;
        } else if (combinedSet.format === loaded.format) {
          combinedSet = { ...combinedSet, cases: [...combinedSet.cases, ...loaded.cases] };
        } else {
          throw new Error(`Cannot mix catalog and skill-creator eval formats in one run (${ef.file}).`);
        }
      }

      if (opts.llm) {
        routeResult = await llmRouteEval(discovery.skills, combinedSet);
      } else {
        routeResult = runRoutingEval(discovery.skills, combinedSet, { threshold, skillName: opts.skill });
      }

      bundle.audit = auditResult;
      bundle.collision = collision;
      bundle.routing = routeResult;
      bundle.suggestions = buildSuggestions(discovery.skills, auditResult, collision, routeResult);
      writeOrPrint(renderBundle(bundle, opts), opts);

      if (opts.minAccuracy !== undefined && routeResult.summary.accuracy < opts.minAccuracy) {
        console.error(`Routing accuracy ${(routeResult.summary.accuracy * 100).toFixed(1)}% is below required minimum ${(opts.minAccuracy * 100).toFixed(1)}%.`);
        process.exitCode = 1;
        return;
      }
      if (opts.failOn !== 'none') {
        const thresholdLevel = opts.failOn;
        if (auditResult.summary.counts.error > 0 || (thresholdLevel === 'warning' && auditResult.summary.counts.warning > 0)) {
          process.exitCode = 1;
        }
      }
    }
  } catch (err) {
    console.error(`skill-tuner error: ${err.message}`);
    process.exitCode = 2;
  }
}
