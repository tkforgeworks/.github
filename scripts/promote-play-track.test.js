// Tests for promote-play-track.js (TKFW-118). The input rules and release
// picking are pure; the edit flow runs against a local HTTP server standing
// in for the Android Publisher API, so nothing leaves the machine.
// Run: node --test scripts/promote-play-track.test.js

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parseOptions, pickRelease, buildTargetRelease, promote } = require('./promote-play-track.js');

const script = path.join(__dirname, 'promote-play-track.js');
const PKG = 'com.tkforgeworks.cheesy_scribe';
const TOKEN = 'ya29.not-a-real-access-token-5678';

const notes = [{ language: 'en-US', text: '- Fix the mail link' }];
const rel = (name, codes, status, extra = {}) => ({ name, versionCodes: codes, status, ...extra });

// --- Inputs ---------------------------------------------------------------

const base = { PACKAGE_NAME: PKG, FROM_TRACK: 'internal', TO_TRACK: 'alpha' };

test('defaults: completed, no fraction, dry run unless DRY_RUN is false', () => {
  assert.deepEqual(parseOptions(base), {
    packageName: PKG,
    fromTrack: 'internal',
    toTrack: 'alpha',
    versionCode: undefined,
    userFraction: undefined,
    status: 'completed',
    dryRun: true,
  });
  assert.equal(parseOptions({ ...base, DRY_RUN: 'true' }).dryRun, true);
  assert.equal(parseOptions({ ...base, DRY_RUN: '' }).dryRun, true);
  assert.equal(parseOptions({ ...base, DRY_RUN: 'false' }).dryRun, false);
});

test('tracks: only the four standard ones, and they must differ', () => {
  assert.throws(() => parseOptions({ ...base, TO_TRACK: 'closed' }), /to-track must be one of internal, alpha, beta, production/);
  assert.throws(() => parseOptions({ ...base, FROM_TRACK: '' }), /from-track must be one of/);
  assert.throws(() => parseOptions({ ...base, TO_TRACK: 'internal' }), /both 'internal'/);
});

test('package name and version code are checked', () => {
  assert.throws(() => parseOptions({ ...base, PACKAGE_NAME: '' }), /package-name must be an Android application id/);
  assert.throws(() => parseOptions({ ...base, PACKAGE_NAME: 'cheesy' }), /package-name/);
  for (const bad of ['0', '-3', '1.5', 'abc', '12,13']) {
    assert.throws(() => parseOptions({ ...base, VERSION_CODE: bad }), /version-code must be a positive whole number/, bad);
  }
  assert.equal(parseOptions({ ...base, VERSION_CODE: ' 42 ' }).versionCode, '42');
});

test('user-fraction: 0 < f <= 1', () => {
  for (const bad of ['0', '0.0', '1.5', '2', '-0.1', 'abc', '10%', '1e-1']) {
    assert.throws(() => parseOptions({ ...base, USER_FRACTION: bad }), /0 < f <= 1/, bad);
  }
  assert.equal(parseOptions({ ...base, USER_FRACTION: '.5' }).userFraction, 0.5);
  assert.equal(parseOptions({ ...base, USER_FRACTION: '0.1' }).status, 'inProgress');
});

test('a fraction of 1 is a full rollout: completed, no userFraction', () => {
  for (const one of ['1', '1.0']) {
    const options = parseOptions({ ...base, USER_FRACTION: one });
    assert.equal(options.status, 'completed');
    assert.equal(options.userFraction, undefined);
  }
});

test('release-status must agree with the fraction', () => {
  assert.throws(() => parseOptions({ ...base, RELEASE_STATUS: 'halted' }), /release-status must be one of completed, inProgress, draft/);
  assert.throws(() => parseOptions({ ...base, RELEASE_STATUS: 'inProgress' }), /set user-fraction below 1/);
  assert.throws(() => parseOptions({ ...base, RELEASE_STATUS: 'inProgress', USER_FRACTION: '1' }), /set user-fraction below 1/);
  assert.throws(() => parseOptions({ ...base, RELEASE_STATUS: 'completed', USER_FRACTION: '0.2' }), /needs release-status inProgress/);
  assert.throws(() => parseOptions({ ...base, RELEASE_STATUS: 'draft', USER_FRACTION: '0.2' }), /not draft/);
  assert.equal(parseOptions({ ...base, RELEASE_STATUS: 'draft' }).status, 'draft');
});

test('production needs an explicit fraction and the package name as confirm', () => {
  const prod = { ...base, FROM_TRACK: 'alpha', TO_TRACK: 'production' };
  assert.throws(() => parseOptions({ ...prod, CONFIRM: PKG }), /Promoting to production needs user-fraction/);
  assert.throws(() => parseOptions({ ...prod, USER_FRACTION: '0.1' }), /needs confirm set to the package name, com.tkforgeworks.cheesy_scribe/);
  assert.throws(() => parseOptions({ ...prod, USER_FRACTION: '0.1', CONFIRM: 'yes' }), /needs confirm/);
  const staged = parseOptions({ ...prod, USER_FRACTION: '0.1', CONFIRM: ` ${PKG} ` });
  assert.equal(staged.status, 'inProgress');
  assert.equal(staged.userFraction, 0.1);
  assert.equal(parseOptions({ ...prod, USER_FRACTION: '1', CONFIRM: PKG }).status, 'completed');
});

test('confirm is ignored below production', () => {
  assert.equal(parseOptions({ ...base, CONFIRM: 'anything' }).status, 'completed');
});

// --- Picking the release --------------------------------------------------

test('picks the single completed, or single inProgress, release', () => {
  const done = rel('v1.0.0', ['12'], 'completed');
  assert.equal(pickRelease({ track: 'internal', releases: [done, rel('d', ['13'], 'draft')] }), done);
  const staged = rel('v1.0.0', ['12'], 'inProgress', { userFraction: 0.2 });
  assert.equal(pickRelease({ track: 'internal', releases: [staged] }), staged);
});

test('two live releases or none: fails with the list', () => {
  const two = { track: 'production', releases: [rel('v0.9.0', ['11'], 'completed'), rel('v1.0.0', ['12'], 'inProgress', { userFraction: 0.1 })] };
  assert.throws(() => pickRelease(two), (err) => {
    assert.match(err.message, /production has more than one live release; set version-code/);
    assert.match(err.message, /"v0.9.0" versionCodes \[11\] completed/);
    assert.match(err.message, /"v1.0.0" versionCodes \[12\] inProgress at 0.1/);
    return true;
  });
  assert.throws(() => pickRelease({ track: 'alpha' }), /alpha has no completed or inProgress release.*none/s);
});

test('a version code picks the release that carries it', () => {
  const old = rel('v0.9.0', ['11'], 'completed');
  const next = rel('v1.0.0', [12], 'inProgress', { userFraction: 0.1 });
  assert.equal(pickRelease({ track: 'production', releases: [old, next] }, '12'), next);
  assert.throws(() => pickRelease({ track: 'production', releases: [old] }, '99'), /versionCode 99 is not on production.*v0.9.0/s);
});

test('the target release copies name, versionCodes and notes', () => {
  const source = rel('v1.0.0', [12], 'completed', { releaseNotes: notes, userFraction: 0.5, countryTargeting: {} });
  assert.deepEqual(buildTargetRelease(source, { status: 'completed' }), {
    name: 'v1.0.0',
    versionCodes: ['12'],
    releaseNotes: notes,
    status: 'completed',
  });
  assert.deepEqual(buildTargetRelease(rel(undefined, ['12'], 'completed'), { status: 'inProgress', userFraction: 0.1 }), {
    versionCodes: ['12'],
    status: 'inProgress',
    userFraction: 0.1,
  });
});

// --- The edit flow, against a local stand-in for Play -----------------------

// Tracks keyed by name; `fail` maps "METHOD suffix" (suffix after /edits) to
// [status, body] for that request.
function fakePlay({ tracks = {}, fail = {} } = {}) {
  return (req, res, requests) => {
    const { method, url } = requests[requests.length - 1];
    const prefix = `/androidpublisher/v3/applications/${PKG}/edits`;
    const suffix = url.startsWith(prefix) ? url.slice(prefix.length) : null;
    const send = (status, json) => {
      res.writeHead(status, json === undefined ? {} : { 'Content-Type': 'application/json' });
      res.end(json === undefined ? '' : JSON.stringify(json));
    };
    const failure = fail[`${method} ${suffix}`];
    if (suffix === null) return send(404, { error: { code: 404, message: 'Not found' } });
    if (failure) return send(...failure);
    if (method === 'POST' && suffix === '') return send(200, { id: 'edit-1', expiryTimeSeconds: '1700000000' });
    const track = suffix.match(/^\/edit-1\/tracks\/(\w+)$/);
    if (method === 'GET' && track) {
      return tracks[track[1]] ? send(200, { track: track[1], releases: tracks[track[1]] }) : send(404, { error: { code: 404, message: 'Track not found.' } });
    }
    if (method === 'PUT' && track) return send(200, JSON.parse(requests[requests.length - 1].body));
    if (method === 'POST' && (suffix === '/edit-1:validate' || suffix === '/edit-1:commit')) return send(200, { id: 'edit-1' });
    if (method === 'DELETE' && suffix === '/edit-1') return send(204);
    return send(400, { error: { code: 400, message: `Unexpected ${method} ${suffix}` } });
  };
}

async function withServer(handler, fn) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
      handler(req, res, requests);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const apiRoot = `http://127.0.0.1:${server.address().port}/androidpublisher/v3`;
  try {
    return await fn(apiRoot, requests);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const calls = (requests) => requests.map((r) => `${r.method} ${r.url.replace(`/androidpublisher/v3/applications/${PKG}/edits`, '')}`);
const internalBuild = rel('v1.0.0', ['12'], 'completed', { releaseNotes: notes });
const tracks = { internal: [internalBuild], alpha: [rel('v0.4.0', ['10'], 'completed')] };

test('dry run: reads, writes, validates and deletes the edit; never commits', async () => {
  await withServer(fakePlay({ tracks }), async (apiRoot, requests) => {
    const result = await promote(parseOptions(base), { token: TOKEN, apiRoot });
    assert.deepEqual(calls(requests), [
      'POST ',
      'GET /edit-1/tracks/internal',
      'GET /edit-1/tracks/alpha',
      'PUT /edit-1/tracks/alpha',
      'POST /edit-1:validate',
      'DELETE /edit-1',
    ]);
    assert.ok(requests.every((r) => r.auth === `Bearer ${TOKEN}`));
    assert.deepEqual(JSON.parse(requests[3].body), {
      track: 'alpha',
      releases: [{ name: 'v1.0.0', versionCodes: ['12'], releaseNotes: notes, status: 'completed' }],
    });
    assert.equal(result.committed, false);
    assert.equal(result.before[0].name, 'v0.4.0');
  });
});

test('real run: commits and leaves the edit alone', async () => {
  await withServer(fakePlay({ tracks }), async (apiRoot, requests) => {
    const options = parseOptions({ ...base, FROM_TRACK: 'internal', TO_TRACK: 'production', USER_FRACTION: '0.1', CONFIRM: PKG, DRY_RUN: 'false' });
    const result = await promote(options, { token: TOKEN, apiRoot });
    assert.deepEqual(calls(requests).slice(-2), ['PUT /edit-1/tracks/production', 'POST /edit-1:commit']);
    assert.deepEqual(JSON.parse(requests[3].body).releases[0], {
      name: 'v1.0.0',
      versionCodes: ['12'],
      releaseNotes: notes,
      status: 'inProgress',
      userFraction: 0.1,
    });
    assert.equal(result.committed, true);
    assert.deepEqual(result.before, []); // production 404s here: never used
  });
});

test("Play rejecting the update: the edit is deleted and Play's message surfaces", async () => {
  const fail = { 'PUT /edit-1/tracks/alpha': [403, { error: { code: 403, message: 'The caller does not have permission' } }] };
  await withServer(fakePlay({ tracks, fail }), async (apiRoot, requests) => {
    await assert.rejects(
      promote(parseOptions({ ...base, DRY_RUN: 'false' }), { token: TOKEN, apiRoot }),
      /Play API could not update the alpha track: 403 Forbidden: The caller does not have permission/,
    );
    assert.deepEqual(calls(requests).slice(-1), ['DELETE /edit-1']);
    assert.ok(!calls(requests).includes('POST /edit-1:commit'));
  });
});

test('a failed commit deletes the edit', async () => {
  const fail = { 'POST /edit-1:commit': [400, { error: { code: 400, message: 'APK specifies a version code that has already been used.' } }] };
  await withServer(fakePlay({ tracks, fail }), async (apiRoot, requests) => {
    await assert.rejects(promote(parseOptions({ ...base, DRY_RUN: 'false' }), { token: TOKEN, apiRoot }), /could not commit the edit: 400 Bad Request: APK specifies/);
    assert.deepEqual(calls(requests).slice(-2), ['POST /edit-1:commit', 'DELETE /edit-1']);
  });
});

test('an ambiguous from-track fails after deleting the edit, before writing anything', async () => {
  const busy = { internal: [rel('a', ['11'], 'completed'), rel('b', ['12'], 'completed')] };
  await withServer(fakePlay({ tracks: busy }), async (apiRoot, requests) => {
    await assert.rejects(promote(parseOptions(base), { token: TOKEN, apiRoot }), /internal has more than one live release/);
    assert.deepEqual(calls(requests), ['POST ', 'GET /edit-1/tracks/internal', 'DELETE /edit-1']);
  });
});

test('a dry run whose cleanup fails still succeeds, with a warning', async () => {
  const fail = { 'DELETE /edit-1': [500, { error: { code: 500, message: 'Internal error' } }] };
  const logs = [];
  await withServer(fakePlay({ tracks, fail }), async (apiRoot) => {
    const result = await promote(parseOptions(base), { token: TOKEN, apiRoot, log: (l) => logs.push(l) });
    assert.equal(result.committed, false);
    assert.match(logs.join('\n'), /::warning::Dry run validated, but the edit was not deleted/);
  });
});

// --- The script end to end: exit codes, the log and the step summary ------

function run(vars) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promote-test-'));
  const summaryFile = path.join(dir, 'summary.md');
  return new Promise((resolve) => {
    execFile(
      'node',
      [script],
      { env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summaryFile, ...base, ...vars } },
      (err, stdout, stderr) =>
        resolve({
          code: err ? err.code : 0,
          out: stdout + stderr,
          summary: fs.existsSync(summaryFile) ? fs.readFileSync(summaryFile, 'utf8') : '',
        }),
    );
  });
}

test('validate-only checks the inputs and needs no token', async () => {
  const { code, out } = await run({ VALIDATE_ONLY: 'true', TO_TRACK: 'production', FROM_TRACK: 'alpha', USER_FRACTION: '0.05', CONFIRM: PKG });
  assert.equal(code, 0, out);
  assert.match(out, /Dry run: promote the live release of com.tkforgeworks.cheesy_scribe from alpha to production as inProgress to 5 % of users/);
});

test('bad inputs fail before Play is called', async () => {
  await withServer(fakePlay({ tracks }), async (apiRoot, requests) => {
    const { code, out } = await run({ TO_TRACK: 'production', CONFIRM: PKG, PLAY_ACCESS_TOKEN: TOKEN, ANDROIDPUBLISHER_API_URL: apiRoot });
    assert.equal(code, 1);
    assert.match(out, /::error::Promoting to production needs user-fraction/);
    assert.equal(requests.length, 0);
  });
});

test('no token: a readable error', async () => {
  const { code, out } = await run({});
  assert.equal(code, 1);
  assert.match(out, /::error::PLAY_ACCESS_TOKEN is not set/);
});

test('a Play error fails the run and never logs the token', async () => {
  const fail = { 'GET /edit-1/tracks/internal': [401, { error: { code: 401, message: 'Request had invalid authentication credentials.' } }] };
  await withServer(fakePlay({ tracks, fail }), async (apiRoot) => {
    const { code, out, summary } = await run({ PLAY_ACCESS_TOKEN: TOKEN, ANDROIDPUBLISHER_API_URL: apiRoot });
    assert.equal(code, 1);
    assert.match(out, /::error::Play API could not read the internal track: 401 Unauthorized: Request had invalid authentication credentials\./);
    assert.ok(!out.includes(TOKEN), out);
    assert.equal(summary, '');
  });
});

test('an unreachable API fails without logging the token', async () => {
  const { code, out } = await run({ PLAY_ACCESS_TOKEN: TOKEN, ANDROIDPUBLISHER_API_URL: 'http://127.0.0.1:1/androidpublisher/v3' });
  assert.equal(code, 1);
  assert.match(out, /::error::Could not reach the Play API to create an edit/);
  assert.ok(!out.includes(TOKEN), out);
});

test('dry run end to end: prints the change and writes the summary', async () => {
  await withServer(fakePlay({ tracks }), async (apiRoot) => {
    const { code, out, summary } = await run({ PLAY_ACCESS_TOKEN: TOKEN, ANDROIDPUBLISHER_API_URL: apiRoot });
    assert.equal(code, 0, out);
    assert.match(out, /alpha had: "v0.4.0" versionCodes \[10\] completed/);
    assert.match(out, /alpha would have: "v1.0.0" versionCodes \[12\] completed/);
    assert.match(out, /Nothing changed/);
    assert.ok(!out.includes(TOKEN), out);
    assert.match(summary, /### Play promotion: dry run/);
    assert.match(summary, /\| Package \| `com.tkforgeworks.cheesy_scribe` \|/);
    assert.match(summary, /\| Tracks \| internal → alpha \|/);
    assert.match(summary, /\| versionCodes \| 12 \|/);
    assert.match(summary, /\| Release \| v1.0.0 \|/);
    assert.match(summary, /\| Status \| completed \|/);
    assert.match(summary, /\| User fraction \| none \(all users\) \|/);
    assert.match(summary, /\| Result \| Dry run/);
  });
});

test('committed end to end: the summary says so and names the fraction', async () => {
  await withServer(fakePlay({ tracks }), async (apiRoot) => {
    const { code, out, summary } = await run({
      PLAY_ACCESS_TOKEN: TOKEN,
      ANDROIDPUBLISHER_API_URL: apiRoot,
      TO_TRACK: 'production',
      USER_FRACTION: '0.2',
      CONFIRM: PKG,
      DRY_RUN: 'false',
    });
    assert.equal(code, 0, out);
    assert.match(out, /production now has: "v1.0.0" versionCodes \[12\] inProgress at 0.2/);
    assert.match(summary, /### Play promotion: committed/);
    assert.match(summary, /\| User fraction \| 0.2 \(20 %\) \|/);
    assert.match(summary, /managed publishing/);
  });
});
