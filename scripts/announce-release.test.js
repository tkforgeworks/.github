// Tests for announce-release.js (TKFW-101). buildPayload is pure; the posting
// code runs against a local HTTP server standing in for Discord, so nothing
// leaves the machine. Run: node --test scripts/announce-release.test.js

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  buildPayload,
  postWebhook,
  DESCRIPTION_LIMIT,
  COLOR_STABLE,
  COLOR_PRERELEASE,
} = require('./announce-release.js');

const script = path.join(__dirname, 'announce-release.js');
const REPO = 'tkforgeworks/cheesy-scribe';
const URL_STABLE = 'https://github.com/tkforgeworks/cheesy-scribe/releases/tag/v0.3.0';
const TOKEN = 'not-a-real-webhook-token-1234';

const notes = `## What's Changed

### Changes
- [CHEESE-67](https://tkforgeworks.atlassian.net/browse/CHEESE-67): Record the 0.3.0 device pass

### Bug Fixes
- [CHEESE-61](https://tkforgeworks.atlassian.net/browse/CHEESE-61): Fix the mail link landing on the router's error page
`;

const stable = {
  name: 'v0.3.0',
  tagName: 'v0.3.0',
  body: notes,
  url: URL_STABLE,
  isPrerelease: false,
  publishedAt: '2026-11-01T12:00:00Z',
};
const rc = {
  ...stable,
  name: 'v0.4.0-rc.1',
  tagName: 'v0.4.0-rc.1',
  url: 'https://github.com/tkforgeworks/cheesy-scribe/releases/tag/v0.4.0-rc.1',
  isPrerelease: true,
};

test('stable release: title, link, colour, footer, timestamp and description', () => {
  const payload = buildPayload(stable, { repository: REPO, productName: 'Cheesy Scribe' });
  assert.deepEqual(payload, {
    embeds: [
      {
        title: 'Cheesy Scribe v0.3.0',
        url: URL_STABLE,
        description:
          '**Changes**\n' +
          '- [CHEESE-67](https://tkforgeworks.atlassian.net/browse/CHEESE-67): Record the 0.3.0 device pass\n\n' +
          '**Bug Fixes**\n' +
          "- [CHEESE-61](https://tkforgeworks.atlassian.net/browse/CHEESE-61): Fix the mail link landing on the router's error page",
        color: COLOR_STABLE,
        footer: { text: REPO },
        timestamp: '2026-11-01T12:00:00Z',
      },
    ],
    allowed_mentions: { parse: [] },
  });
});

test('pre-release: title marked and its own colour', () => {
  const embed = buildPayload(rc, { repository: REPO, productName: 'Cheesy Scribe' }).embeds[0];
  assert.equal(embed.title, 'Cheesy Scribe v0.4.0-rc.1 (pre-release)');
  assert.equal(embed.color, COLOR_PRERELEASE);
  assert.notEqual(COLOR_PRERELEASE, COLOR_STABLE);
  assert.equal(embed.url, rc.url);
});

test('headings become bold and "What\'s Changed" is dropped', () => {
  const { description } = buildPayload(
    { ...stable, body: "## What's Changed\r\n\r\n### Dependencies\r\n- Bump yaml from 2.3.0 to 2.4.0\r\n# Big\r\n" },
    { repository: REPO },
  ).embeds[0];
  assert.equal(description, '**Dependencies**\n- Bump yaml from 2.3.0 to 2.4.0\n**Big**');
});

test('empty body becomes "No changes listed."', () => {
  for (const body of ['', null, undefined, "## What's Changed\n\n"]) {
    assert.equal(buildPayload({ ...stable, body }, { repository: REPO }).embeds[0].description, 'No changes listed.');
  }
});

test('product-name defaults to the repo name', () => {
  assert.equal(buildPayload(stable, { repository: REPO }).embeds[0].title, 'cheesy-scribe v0.3.0');
  assert.equal(buildPayload(stable, { repository: REPO, productName: '  ' }).embeds[0].title, 'cheesy-scribe v0.3.0');
});

test('allowed_mentions.parse is empty even when the notes mention people', () => {
  const payload = buildPayload({ ...stable, body: '- Thanks @everyone and <@123456789>' }, { repository: REPO });
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
});

test('long notes are cut at a whole line, end with the full-notes link and fit the limit', () => {
  const line = (i) => `- [CHEESE-${i}](https://tkforgeworks.atlassian.net/browse/CHEESE-${i}): Change number ${i}`;
  const body = `## What's Changed\n\n### Changes\n${Array.from({ length: 200 }, (_, i) => line(i)).join('\n')}`;
  const { description } = buildPayload({ ...stable, body }, { repository: REPO }).embeds[0];
  const tail = `\n… [Full release notes](${URL_STABLE})`;
  assert.ok(description.length <= DESCRIPTION_LIMIT, `length ${description.length}`);
  assert.ok(description.endsWith(tail));
  const kept = description.slice(0, -tail.length).split('\n');
  assert.equal(kept[0], '**Changes**');
  kept.slice(1).forEach((l, i) => assert.equal(l, line(i))); // every kept line whole
  assert.ok(kept.length < 201);
});

test('a single line longer than the limit is still cut to fit', () => {
  const { description } = buildPayload({ ...stable, body: 'x'.repeat(10000) }, { repository: REPO }).embeds[0];
  assert.ok(description.length <= DESCRIPTION_LIMIT);
  assert.ok(description.endsWith(`(${URL_STABLE})`));
});

// --- Posting, against a local stand-in for Discord -------------------------

async function withServer(handler, fn) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body });
      handler(req, res, requests.length);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const webhook = `http://127.0.0.1:${server.address().port}/api/webhooks/42/${TOKEN}`;
  try {
    return await fn(webhook, requests);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const reply = (res, status, json) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(json));
};
const noSleep = async () => {};

test('posts JSON with wait=true and returns the message', async () => {
  await withServer(
    (req, res) => reply(res, 200, { id: '999' }),
    async (webhook, requests) => {
      const message = await postWebhook(`${webhook}\n`, { content: 'hi' }, { sleep: noSleep });
      assert.equal(message.id, '999');
      assert.equal(requests.length, 1);
      assert.equal(requests[0].method, 'POST');
      assert.match(requests[0].url, /\?wait=true$/);
      assert.deepEqual(JSON.parse(requests[0].body), { content: 'hi' });
    },
  );
});

test('429 waits retry_after and retries once', async () => {
  const waits = [];
  await withServer(
    (req, res, n) => (n === 1 ? reply(res, 429, { message: 'You are being rate limited.', retry_after: 1.5 }) : reply(res, 200, { id: '1' })),
    async (webhook, requests) => {
      await postWebhook(webhook, {}, { sleep: async (ms) => waits.push(ms) });
      assert.equal(requests.length, 2);
      assert.deepEqual(waits, [1500]);
    },
  );
});

test('a 5xx retries once, then fails with the status', async () => {
  await withServer(
    (req, res) => reply(res, 502, { message: 'Bad Gateway' }),
    async (webhook, requests) => {
      await assert.rejects(postWebhook(webhook, {}, { sleep: noSleep }), /returned 502/);
      assert.equal(requests.length, 2);
    },
  );
});

// --- The script end to end: exit codes and what reaches the log ----------

function run(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'announce-test-'));
  const releaseFile = path.join(dir, 'release.json');
  fs.writeFileSync(releaseFile, JSON.stringify(env.release || stable));
  return new Promise((resolve) => {
    execFile(
      'node',
      [script],
      {
        env: {
          PATH: process.env.PATH,
          RELEASE_FILE: releaseFile,
          REPOSITORY: REPO,
          PRODUCT_NAME: 'Cheesy Scribe',
          ...env.vars,
        },
      },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr }),
    );
  });
}

test('a revoked webhook fails with Discord\'s error and never logs the URL', async () => {
  await withServer(
    (req, res) => reply(res, 404, { message: 'Unknown Webhook', code: 10015 }),
    async (webhook) => {
      const { code, out } = await run({ vars: { DISCORD_RELEASE_WEBHOOK_URL: webhook } });
      assert.equal(code, 1);
      assert.match(out, /::error::Discord webhook returned 404 Not Found: \{"message":"Unknown Webhook","code":10015\}/);
      assert.ok(!out.includes(TOKEN), out);
      assert.ok(!out.includes('/api/webhooks'), out);
    },
  );
});

test('an unreachable webhook fails without logging the URL', async () => {
  const { code, out } = await run({ vars: { DISCORD_RELEASE_WEBHOOK_URL: `http://127.0.0.1:1/api/webhooks/42/${TOKEN}` } });
  assert.equal(code, 1);
  assert.match(out, /::error::Could not reach Discord/);
  assert.ok(!out.includes(TOKEN), out);
});

test('no secret: a readable error', async () => {
  const { code, out } = await run({ vars: {} });
  assert.equal(code, 1);
  assert.match(out, /::error::DISCORD_RELEASE_WEBHOOK_URL is not set/);
});

test('dry run prints the payload and needs no secret', async () => {
  const { code, out } = await run({ vars: { DRY_RUN: 'true' } });
  assert.equal(code, 0);
  assert.match(out, /Dry run/);
  assert.match(out, /"title": "Cheesy Scribe v0.3.0"/);
});

test('announce-prereleases false skips an RC with a notice and succeeds', async () => {
  const { code, out } = await run({ release: rc, vars: { ANNOUNCE_PRERELEASES: 'false' } });
  assert.equal(code, 0);
  assert.match(out, /::notice::Not announcing v0.4.0-rc.1/);
});

test('posts end to end and reports the message id', async () => {
  await withServer(
    (req, res) => reply(res, 200, { id: '1234' }),
    async (webhook, requests) => {
      const { code, out } = await run({ release: rc, vars: { DISCORD_RELEASE_WEBHOOK_URL: webhook } });
      assert.equal(code, 0, out);
      assert.match(out, /Posted "Cheesy Scribe v0.4.0-rc.1 \(pre-release\)" \(message 1234\)/);
      assert.equal(JSON.parse(requests[0].body).embeds[0].title, 'Cheesy Scribe v0.4.0-rc.1 (pre-release)');
    },
  );
});
