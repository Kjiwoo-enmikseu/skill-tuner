/**
 * Minimal, tolerant YAML frontmatter parser tailored for SKILL.md files.
 * Zero dependencies; handles the constructs real skills use:
 * - block mappings (arbitrary nesting via indentation)
 * - block sequences (`- item`) and inline arrays (`[a, b]`)
 * - block scalars (`|`, `|-`, `>`, `>-`)
 * - single/double quoted strings and plain strings containing colons (e.g. Chinese 「：」 or URLs)
 */

export function parseFrontmatter(content) {
  const text = String(content).replace(/^﻿/, '');
  const match = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?=\r?\n|$)/);
  if (!match) {
    return { frontmatter: null, body: text, rawFrontmatter: '', startLine: 0, endLine: 0, error: 'Missing YAML frontmatter (expected --- fences at top of file)' };
  }
  const rawFrontmatter = match[1];
  const beforeBody = text.slice(match[0].length);
  const bodyStartLine = text.slice(0, match[0].length).split(/\r?\n/).length;
  try {
    const lines = rawFrontmatter.split(/\r?\n/);
    const [value] = parseBlock(lines, 0, 0);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { frontmatter: null, body: beforeBody, rawFrontmatter, startLine: 2, endLine: match[0].split(/\r?\n/).length - 1, error: 'Frontmatter must be a YAML mapping' };
    }
    return {
      frontmatter: value,
      body: beforeBody,
      rawFrontmatter,
      startLine: 2,
      endLine: text.slice(0, match[0].length).split(/\r?\n/).length - 1,
      bodyStartLine,
      error: null,
    };
  } catch (err) {
    return { frontmatter: null, body: beforeBody, rawFrontmatter, startLine: 2, endLine: 0, error: `Frontmatter parse error: ${err.message}` };
  }
}

function countIndent(line) {
  const m = line.match(/^ */)[0].length;
  return m;
}

function isBlankOrComment(line) {
  const t = line.trim();
  return t === '' || t.startsWith('#');
}

function nextMeaningfulLine(lines, fromIndex) {
  for (let i = fromIndex; i < lines.length; i++) {
    if (!isBlankOrComment(lines[i])) return i;
  }
  return -1;
}

function splitKeyValue(trimmedLine) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < trimmedLine.length; i++) {
    const ch = trimmedLine[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && trimmedLine[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === ':' && !inSingle && !inDouble) {
      // Key separator must be followed by whitespace or end-of-line (except URLs in key position, rare)
      if (i + 1 === trimmedLine.length || trimmedLine[i + 1] === ' ' || trimmedLine[i + 1] === '\t') {
        return [trimmedLine.slice(0, i).trim(), trimmedLine.slice(i + 1).trim()];
      }
    }
  }
  return [null, null];
}

function stripInlineComment(s) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && s[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && i > 0 && /\s/.test(s[i - 1])) {
      return s.slice(0, i).trimEnd();
    }
  }
  return s;
}

function parseInlineArray(s) {
  const inner = s.trim().slice(1, -1);
  if (!inner.trim()) return [];
  const parts = [];
  let current = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') inDouble = !inDouble;
    if (!inSingle && !inDouble) {
      if (ch === '[' || ch === '{') depth++;
      if (ch === ']' || ch === '}') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.map(parseScalar);
}

function parseScalar(raw) {
  const s = stripInlineComment(String(raw).trim());
  if (s === '') return null;
  if (s.startsWith('[') && s.endsWith(']')) return parseInlineArray(s);
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t');
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  // Only parse plain integers/floats when they do not look like versions ("1.0.0")
  if (/^-?\d+$/.test(s) && (s.length < 3 || !s.startsWith('0'))) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  return s;
}

function parseBlockScalar(lines, startIndex, parentIndent, header) {
  const folded = header.startsWith('>');
  const keepNewline = !header.includes('-');
  const collected = [];
  let blockIndent = null;
  let i = startIndex;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      collected.push('');
      continue;
    }
    const indent = countIndent(line);
    if (indent <= parentIndent) break;
    if (blockIndent === null) blockIndent = indent;
    collected.push(line.slice(Math.min(blockIndent, indent)));
  }
  // Trim trailing blank lines
  while (collected.length && collected[collected.length - 1] === '') collected.pop();
  let value;
  if (!folded) {
    value = collected.join('\n');
  } else {
    // Fold single line breaks into spaces, keep blank-line paragraph breaks
    value = '';
    for (let j = 0; j < collected.length; j++) {
      if (collected[j] === '') value += '\n';
      else value += (value && !value.endsWith('\n') ? ' ' : '') + collected[j];
    }
  }
  if (keepNewline) value += '\n';
  return [value, i];
}

function parseBlock(lines, startIndex, indent) {
  const firstIdx = nextMeaningfulLine(lines, startIndex);
  if (firstIdx === -1) return [null, lines.length];
  if (countIndent(lines[firstIdx]) < indent) return [null, firstIdx];
  indent = countIndent(lines[firstIdx]);

  const isSequence = lines[firstIdx].trim().startsWith('- ') || lines[firstIdx].trim() === '-';
  const result = isSequence ? [] : {};

  let i = firstIdx;
  while (i < lines.length) {
    const rawLine = lines[i];
    if (isBlankOrComment(rawLine)) {
      i++;
      continue;
    }
    const lineIndent = countIndent(rawLine);
    if (lineIndent < indent) break;
    if (lineIndent > indent) {
      // Stray over-indented line (e.g. continuation); attach to previous string if applicable or skip
      i++;
      continue;
    }
    const trimmed = rawLine.slice(indent);

    if (isSequence) {
      if (!(trimmed === '-' || trimmed.startsWith('- '))) break;
      const rest = trimmed.slice(1).trim();
      if (rest === '') {
        const [val, next] = parseBlock(lines, i + 1, indent + 2);
        result.push(val);
        i = next;
      } else if (splitKeyValue(rest)[0] !== null) {
        // Inline mapping start inside sequence item: "- name: foo"
        const obj = {};
        const [k, v] = splitKeyValue(rest);
        obj[k] = v === '' ? true : parseScalar(v);
        // Consume further keys at indent + 2
        let j = i + 1;
        while (j < lines.length) {
          if (isBlankOrComment(lines[j])) { j++; continue; }
          if (countIndent(lines[j]) !== indent + 2) break;
          const [ck, cv] = splitKeyValue(lines[j].trim());
          if (ck === null) break;
          if (cv === '') {
            const [sub, nextJ] = parseBlock(lines, j + 1, indent + 4);
            obj[ck] = sub;
            j = nextJ;
          } else if (/^[|>][+-]?$/.test(cv)) {
            const [sub, nextJ] = parseBlockScalar(lines, j + 1, indent + 2, cv);
            obj[ck] = sub;
            j = nextJ;
          } else {
            obj[ck] = parseScalar(cv);
            j++;
          }
        }
        result.push(obj);
        i = j;
      } else {
        result.push(parseScalar(rest));
        i++;
      }
      continue;
    }

    const [key, valuePart] = splitKeyValue(trimmed);
    if (key === null) {
      throw new Error(`Invalid YAML line: ${trimmed}`);
    }
    const cleanKey = String(parseScalar(key));
    if (valuePart === '' || valuePart === null) {
      const nextIdx = nextMeaningfulLine(lines, i + 1);
      if (nextIdx !== -1 && countIndent(lines[nextIdx]) > indent) {
        const [val, next] = parseBlock(lines, i + 1, countIndent(lines[nextIdx]));
        result[cleanKey] = val;
        i = next;
      } else if (nextIdx !== -1 && countIndent(lines[nextIdx]) === indent && (lines[nextIdx].trim().startsWith('- ') || lines[nextIdx].trim() === '-')) {
        // Sequence items at same indent as parent key (common YAML style)
        const [val, next] = parseBlock(lines, i + 1, indent);
        result[cleanKey] = val;
        i = next;
      } else {
        result[cleanKey] = null;
        i++;
      }
    } else if (/^[|>][+-]?$/.test(valuePart)) {
      const [val, next] = parseBlockScalar(lines, i + 1, indent, valuePart);
      result[cleanKey] = val;
      i = next;
    } else {
      result[cleanKey] = parseScalar(valuePart);
      i++;
    }
  }
  return [result, i];
}

/**
 * Replace or insert a single top-level string field in raw Markdown frontmatter,
 * preserving comments, key order and formatting of all other fields.
 */
export function setFrontmatterStringField(content, field, newValue) {
  const text = String(content).replace(/^﻿/, '');
  const match = text.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
  if (!match) throw new Error('Cannot update frontmatter: missing --- fences');
  const yamlValue = formatYamlString(newValue);
  // Rebuild with proper removal of multi-line original value for `field`
  const rawLines = match[1].split(/\r?\n/);
  const out = [];
  let skipping = false;
  let inserted = false;
  for (const line of rawLines) {
    const isTopLevelKey = line.length > 0 && !line.startsWith(' ') && !line.startsWith('\t') && !line.startsWith('#');
    if (isTopLevelKey) {
      skipping = false;
      const k = line.slice(0, line.indexOf(':')).trim();
      if (k === field) {
        out.push(`${field}: ${yamlValue}`);
        skipping = true; // skip subsequent indented continuation lines belonging to old value
        inserted = true;
        continue;
      }
    } else if (skipping) {
      // Keep blank lines? Skip indented or blank lines that belong to the replaced block scalar
      if (line.trim() === '' || line.startsWith(' ') || line.startsWith('\t')) continue;
      skipping = false;
    }
    out.push(line);
  }
  if (!inserted) out.push(`${field}: ${yamlValue}`);
  const rebuilt = `---\n${out.join('\n')}\n---\n`;
  return rebuilt + text.slice(match[0].length);
}

export function formatYamlString(value) {
  const s = String(value).replace(/\s*\n\s*/g, ' ').trim();
  if (s === '') return '""';
  // Plain scalar safe when no leading special chars, no ': ', no ' #', no angle brackets issue
  if (!/^[-?:,\[\]{}#&*!|>'"%@`]/.test(s) && !s.includes(': ') && !s.includes(' #') && !s.endsWith(':')) {
    return s;
  }
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
