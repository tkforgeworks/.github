// Tests for generate-release-notes.js (TKFW-114). Builds a throwaway git repo
// with real-format Dependabot commits next to human ones and checks the exact
// notes. Run: node --test scripts/generate-release-notes.test.js

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const script = path.join(__dirname, 'generate-release-notes.js');
const HUMAN = 'Tim Example <tim@example.invalid>';
const BOT = 'dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>';

function makeRepo(commits) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-notes-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'f.txt'), '0\n');
  git('add', '.');
  git('commit', '-q', '-m', 'Initial commit');
  git('tag', 'v0.1.0');
  commits.forEach(([author, message], i) => {
    fs.writeFileSync(path.join(dir, 'f.txt'), `${i + 1}\n`);
    git('add', '.');
    git('commit', '-q', '--author', author, '-m', message);
  });
  return dir;
}

function notes(dir, env = {}) {
  return execFileSync('node', [script], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, RELEASE_VERSION: 'v0.2.0', TICKET_PREFIX: 'CHEESE', JIRA_BASE_URL: '', GITHUB_REF_NAME: '', ...env },
  });
}

const grouped = `Bump the pub-minor-patch group across 1 directory with 2 updates

Bumps the pub-minor-patch group with 2 updates in the / directory:

| Package | From | To |
| --- | --- | --- |
| [drift_dev](https://github.com/simolus3/drift) | \`2.35.1\` | \`2.35.3\` |
| [go_router](https://github.com/flutter/packages/tree/main/packages) | \`18.1.0\` | \`18.1.4\` |

Updates \`drift_dev\` from 2.35.1 to 2.35.3
- [Release notes](https://github.com/simolus3/drift/releases)

Updates \`go_router\` from 18.1.0 to 18.1.4
- [Release notes](https://github.com/flutter/packages/releases)

---
updated-dependencies:
- dependency-name: drift_dev
  dependency-version: 2.35.3`;

const groupedAgain = `Bump the pub-minor-patch group across 1 directory with 2 updates

Updates \`go_router\` from 18.1.4 to 18.2.0
- [Release notes](https://github.com/flutter/packages/releases)

Updates \`build_runner\` from 2.16.2 to 2.17.1
- [Release notes](https://github.com/dart-lang/build/releases)`;

test('Dependabot updates: one line per dependency, repeats merged, grouped PRs split', () => {
  const dir = makeRepo([
    [HUMAN, 'CHEESE-10: Add the export screen'],
    [BOT, 'Bump drift_dev from 2.35.0 to 2.35.1'],
    [BOT, grouped],
    [HUMAN, 'CHEESE-11: Fix the crash on resume'],
    [BOT, 'Bump package_info_plus from 10.2.1 to 10.2.2 in the pub-minor-patch group (#51)'],
    [BOT, groupedAgain],
    [BOT, 'build(deps): bump yaml from 2.3.0 to 2.4.0 in /tool'],
    [BOT, 'Bump yaml from 2.3.0 to 2.3.1'],
    [BOT, 'Update flutter_lints requirement from ^5.0.0 to ^6.0.0'],
    [BOT, 'Bump the actions group with 3 updates'],
    [HUMAN, 'Bump the copyright year by hand from 2025 to 2026'],
    [HUMAN, 'Release candidate 0.2.0-rc.1'],
  ]);
  assert.equal(notes(dir), `## What's Changed

### Changes
- Bump the copyright year by hand from 2025 to 2026
- CHEESE-10: Add the export screen

### Bug Fixes
- CHEESE-11: Fix the crash on resume

### Dependencies
- Bump build_runner from 2.16.2 to 2.17.1
- Bump drift_dev from 2.35.0 to 2.35.3
- Update flutter_lints requirement from ^5.0.0 to ^6.0.0
- Bump go_router from 18.1.0 to 18.2.0
- Bump package_info_plus from 10.2.1 to 10.2.2
- Bump yaml from 2.3.0 to 2.3.1
- Bump yaml from 2.3.0 to 2.4.0 in /tool
- Bump the actions group with 3 updates

`);
});

test('No Dependabot commits: no Dependencies section, output unchanged', () => {
  const dir = makeRepo([
    [HUMAN, 'CHEESE-12: Add sharing'],
    [HUMAN, 'CHEESE-12: Add sharing'],
  ]);
  assert.equal(notes(dir), `## What's Changed

### Changes
- CHEESE-12: Add sharing

`);
});

test('A commit that only changes .github/dependabot.yml is excluded by default', () => {
  const dir = makeRepo([[HUMAN, 'CHEESE-13: Add search']]);
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  fs.mkdirSync(path.join(dir, '.github'));
  fs.writeFileSync(path.join(dir, '.github', 'dependabot.yml'), 'version: 2\n');
  git('add', '.');
  git('commit', '-q', '--author', HUMAN, '-m', 'CHEESE-14: Point Dependabot at v0.2.0/main');
  assert.equal(notes(dir), `## What's Changed

### Changes
- CHEESE-13: Add search

`);
  assert.match(notes(dir, { EXCLUDE_DEFAULT_PATHS: 'false' }), /CHEESE-14: Point Dependabot/);
});
