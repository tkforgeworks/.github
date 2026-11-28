#!/usr/bin/env node
// Checks the relative links in every tracked Markdown file (TKFW-115).
//
// For each [text](target) or ![alt](target) outside code, the target file or
// directory must exist, and a #fragment pointing at a Markdown file must match
// one of its headings (GitHub's anchor rules). External links (any URL scheme)
// are skipped: this check is about the repo staying consistent with itself,
// and it must not fail because some website is down.
//
// Usage: node scripts/check-links.js   (from anywhere inside the repo)
// Exit code 1 and one line per broken link if anything is broken.

'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const files = execFileSync('git', ['ls-files', '-z', '*.md'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

// Returns the file's lines with fenced code blocks blanked out and inline
// code spans removed, so links inside examples are not checked.
function proseLines(text) {
  const lines = text.split('\n');
  let fence = null;
  return lines.map((line) => {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return '';
    }
    if (m) {
      fence = m[1];
      return '';
    }
    return line.replace(/(`+)[\s\S]*?\1/g, '');
  });
}

// GitHub's heading anchors: strip markup, lowercase, drop punctuation, each
// space becomes a hyphen; repeats get -1, -2, ...
const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const anchors = new Set();
  const seen = new Map();
  const text = fs.readFileSync(file, 'utf8');
  let fence = null;
  for (const line of text.split('\n')) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const h = line.match(/^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/);
    if (h) {
      const base = h[1]
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/[`*]/g, '')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
        .replace(/ /g, '-');
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      anchors.add(n ? `${base}-${n}` : base);
    }
    for (const a of line.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) anchors.add(a[1]);
  }
  anchorCache.set(file, anchors);
  return anchors;
}

const broken = [];
for (const rel of files) {
  const file = path.join(root, rel);
  const lines = proseLines(fs.readFileSync(file, 'utf8'));
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
      const target = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http:, mailto:, ...
      const [p, fragment] = target.split('#');
      const dest = p
        ? path.resolve(p.startsWith('/') ? root : path.dirname(file), decodeURIComponent(p.replace(/^\//, '')))
        : file;
      const where = `${rel}:${i + 1}`;
      if (!fs.existsSync(dest)) {
        broken.push(`${where}: ${target} (no such file)`);
      } else if (fragment && dest.endsWith('.md') && !anchorsOf(dest).has(fragment.toLowerCase())) {
        broken.push(`${where}: ${target} (no heading #${fragment})`);
      }
    }
  });
}

if (broken.length) {
  console.error(`Broken relative links (${broken.length}):`);
  for (const b of broken) console.error(`  ${b}`);
  process.exit(1);
}
console.log(`Checked relative links in ${files.length} Markdown files: all resolve.`);
