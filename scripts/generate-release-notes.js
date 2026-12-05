#!/usr/bin/env node

/**
 * TK ForgeWorks standard release-notes generator.
 *
 * Builds release-notes markdown from commit subjects since the previous
 * tag. Version-bump and merge commits are filtered out; subjects are split into
 * "Bug Fixes" (subject starts with "fix", or "<TICKET>-N: Fix ...") and
 * "Changes"; Jira ticket keys are linked when configured. Commits changing only
 * excluded paths are skipped; identical trimmed subjects appear once (first wins).
 *
 * Dependabot commits (author dependabot[bot]) go in their own "Dependencies"
 * section, one line per dependency: "Bump <name> from <A> to <B>". A grouped
 * update is split into its dependencies (read from the commit body's
 * "Updates `name` from A to B" lines), and a dependency bumped more than once
 * in the release collapses to one line from its first "from" to its last "to".
 *
 * A stable release (no prerelease suffix in the tag) diffs against the
 * previous STABLE tag, so final-release notes span all release candidates.
 * A first stable release has no such tag and covers the whole history.
 *
 * Works for both tag-triggered releases (the current tag already exists)
 * and push-triggered releases (the tag is created after notes generation —
 * pass RELEASE_VERSION explicitly).
 *
 * Env:
 *  RELEASE_VERSION  tag being released (e.g. v1.1.0-rc.4); defaults to
 *                   GITHUB_REF_NAME, then the newest tag
 *  TICKET_PREFIX    Jira project key for linking/categorization (e.g. CGUI,
 *                   ANV); unset disables ticket handling
 *  JIRA_BASE_URL    e.g. https://tkforgeworks.atlassian.net/browse —
 *                   when set (with TICKET_PREFIX), keys become links
 *
 *  EXCLUDE_PATHS    newline-separated globs added to the default excludes
 *  EXCLUDE_DEFAULT_PATHS  false disables defaults (the .claude tree, CLAUDE.md
 *                   at any depth, root AGENTS.md, and .github/dependabot.yml)
 *
 * Canonical home: tkforgeworks/.github — consume via the release-notes.yml
 * reusable workflow rather than copying this file into repos.
 */

const { execSync } = require('child_process')

const JIRA_BASE = process.env.JIRA_BASE_URL || ''
const TICKET_PREFIX = process.env.TICKET_PREFIX || ''

function git(cmd) {
  return execSync(`git ${cmd}`, { encoding: 'utf-8' }).trim()
}

function isPrerelease(tag) {
  return tag.includes('-')
}

function getAllTags() {
  try {
    return git('tag --sort=-v:refname').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

function currentVersion(tags) {
  return process.env.RELEASE_VERSION || process.env.GITHUB_REF_NAME || tags[0] || ''
}

function findPreviousTag(current, tags) {
  const idx = tags.indexOf(current)
  // Push-triggered callers run before the release tag is created, so the
  // current version is absent from the list and every existing tag is older.
  const candidates = idx >= 0 ? tags.slice(idx + 1) : tags
  if (current && !isPrerelease(current)) {
    // No earlier stable tag means this is the first stable release: return
    // null so the notes cover the whole history, not just the commits since
    // the last release candidate.
    return candidates.find((t) => !isPrerelease(t)) || null
  }
  return candidates.length > 0 ? candidates[0] : null
}

function getCommits(since) {
  const range = since ? `${since}..HEAD` : 'HEAD'
  const raw = git(`-c core.quotePath=false log ${range} --no-merges --name-only -z --format="%x1e%h%x00%an%x00%s%x00%b%x00"`)
  if (!raw) return []
  return raw.split('\x1e').filter(Boolean).map((record) => {
    const [hash, author, message, body, ...files] = record.split('\0')
    return {
      hash,
      author,
      message: message.trim(),
      body: body || '',
      files: files.map((file) => file.replace(/^\n/, '')).filter(Boolean),
    }
  })
}

function globToRegExp(glob) {
  let pattern = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        pattern += '(?:.*/)?'
        i += 2
      } else {
        pattern += '.*'
        i++
      }
    } else if (char === '*') {
      pattern += '[^/]*'
    } else if (char === '?') {
      pattern += '[^/]'
    } else {
      pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${pattern}$`)
}

function excludePatterns() {
  const defaults = process.env.EXCLUDE_DEFAULT_PATHS === 'false'
    ? [] : ['.claude/**', '**/CLAUDE.md', 'AGENTS.md', '.github/dependabot.yml']
  const extra = (process.env.EXCLUDE_PATHS || '').split('\n').map((path) => path.trim()).filter(Boolean)
  return [...defaults, ...extra].map(globToRegExp)
}

function filterCommits(commits) {
  const patterns = excludePatterns()
  const seen = new Set()
  return commits.filter((commit) => {
    if (isReleaseBump(commit.message)) return false
    if (commit.files.length > 0 && commit.files.every((file) => patterns.some((pattern) => pattern.test(file)))) return false
    // Dependabot subjects repeat ("Bump the actions group with 2 updates");
    // dependencyLines() merges those by dependency instead.
    if (isDependabot(commit)) return true
    if (seen.has(commit.message)) return false
    seen.add(commit.message)
    return true
  })
}

function isReleaseBump(msg) {
  return /^Release\b/i.test(msg) || /^\d+\.\d+\.\d+/i.test(msg)
}

function isDependabot(commit) {
  return /^dependabot(-preview)?\[bot\]$/.test(commit.author || '')
}

// One commit's updates as [{ verb, name, from, to, dir }]. Body lines cover
// grouped and multi-dependency updates; the subject covers a single one.
// Returns [] if neither parses, and the caller keeps the subject as-is.
function parseDependabot(commit) {
  const updates = []
  for (const m of commit.body.matchAll(/^Updates `([^`]+)` from (\S+) to (\S+?)(?: in (\/\S*))?\s*$/gm)) {
    updates.push({ verb: 'Bump', name: m[1], from: m[2], to: m[3], dir: m[4] || '' })
  }
  if (updates.length > 0) return updates
  const subject = commit.message.replace(/\s+\(#\d+\)$/, '')
  const m = subject.match(/^(?:[\w-]+(?:\([\w-]+\))?:\s*)?(bump|update) (\S+)( requirement)? from (\S+) to (\S+?)(?: in (.+))?$/i)
  if (!m) return []
  const where = m[6] || ''
  return [{
    verb: m[1][0].toUpperCase() + m[1].slice(1).toLowerCase(),
    name: m[2] + (m[3] || ''),
    from: m[4],
    to: m[5],
    dir: where.startsWith('/') ? where : '',
  }]
}

// Commits arrive newest first, so walk them oldest first: a dependency's
// line runs from its earliest "from" to its latest "to".
function dependencyLines(commits) {
  const byDependency = new Map()
  const unparsed = []
  for (const commit of [...commits].reverse()) {
    const updates = parseDependabot(commit)
    if (updates.length === 0) {
      if (!unparsed.includes(commit.message)) unparsed.push(commit.message)
      continue
    }
    for (const u of updates) {
      const key = `${u.name}\0${u.dir}`
      const seen = byDependency.get(key)
      if (seen) seen.to = u.to
      else byDependency.set(key, { ...u })
    }
  }
  const lines = [...byDependency.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.dir.localeCompare(b.dir))
    .map((u) => `${u.verb} ${u.name} from ${u.from} to ${u.to}${u.dir && u.dir !== '/' ? ` in ${u.dir}` : ''}`)
  return [...lines, ...unparsed]
}

function isFix(msg) {
  if (/^fix\b/i.test(msg)) return true
  if (TICKET_PREFIX) {
    return new RegExp(`^${TICKET_PREFIX}-\\d+:\\s*fix\\b`, 'i').test(msg)
  }
  return false
}

function linkTickets(msg) {
  if (!JIRA_BASE || !TICKET_PREFIX) return msg
  const base = JIRA_BASE.replace(/\/$/, '')
  return msg.replace(new RegExp(`\\b(${TICKET_PREFIX}-\\d+)\\b`, 'g'), `[$1](${base}/$1)`)
}

function run() {
  const tags = getAllTags()
  const current = currentVersion(tags)
  const prevTag = findPreviousTag(current, tags)
  const commits = getCommits(prevTag)
  const filtered = filterCommits(commits)

  if (filtered.length === 0) {
    console.log('No notable changes in this release.')
    return
  }

  const fixes = []
  const changes = []
  const dependabot = []
  for (const c of filtered) {
    if (isDependabot(c)) {
      dependabot.push(c)
    } else if (isFix(c.message)) {
      fixes.push(c)
    } else {
      changes.push(c)
    }
  }

  const lines = ["## What's Changed", '']
  if (changes.length > 0) {
    lines.push('### Changes')
    for (const c of changes) lines.push(`- ${linkTickets(c.message)}`)
    lines.push('')
  }
  if (fixes.length > 0) {
    lines.push('### Bug Fixes')
    for (const c of fixes) lines.push(`- ${linkTickets(c.message)}`)
    lines.push('')
  }
  if (dependabot.length > 0) {
    lines.push('### Dependencies')
    for (const line of dependencyLines(dependabot)) lines.push(`- ${line}`)
    lines.push('')
  }

  console.log(lines.join('\n'))
}

run()
