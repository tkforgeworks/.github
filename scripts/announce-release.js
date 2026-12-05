#!/usr/bin/env node
/**
 * TK ForgeWorks release announcer (TKFW-101): posts a published GitHub
 * release, with its notes, to a Discord channel through a webhook.
 *
 * Run by .github/workflows/announce-release.yml, which reads the release with
 *   gh release view <tag> -R <repo> --json name,tagName,body,url,isPrerelease,publishedAt
 * into a file and passes its path here. No dependencies; Node 22+ (global fetch).
 *
 * Environment:
 *   RELEASE_FILE                 path to the `gh release view` JSON (required)
 *   REPOSITORY                   owner/repo the release belongs to (required)
 *   PRODUCT_NAME                 shown in the title; defaults to the repo name
 *   ANNOUNCE_PRERELEASES         'false' skips a prerelease with a notice
 *   DRY_RUN                      'true' prints the payload and posts nothing
 *                                (the webhook secret is not needed)
 *   DISCORD_RELEASE_WEBHOOK_URL  the channel's webhook (secret)
 *
 * The webhook URL is a credential: anyone holding it can post to the channel.
 * Nothing here prints it, including in error messages.
 *
 * Canonical home: tkforgeworks/.github. Call the announce-release.yml
 * reusable workflow rather than copying this file into repos.
 */

'use strict';

const fs = require('node:fs');

const DESCRIPTION_LIMIT = 4096; // Discord embed description
const TITLE_LIMIT = 256; // Discord embed title
const COLOR_STABLE = 0x2ecc71; // green
const COLOR_PRERELEASE = 0xf1c40f; // amber
const RETRY_FALLBACK_SECONDS = 2;

// The release body as an embed description. The generated notes start with
// "## What's Changed", which the title already says, so it is dropped; other
// headings become bold lines so the embed reads the same whatever Discord
// renders. Over the limit, the body is cut at the last whole line that fits
// (so no Jira link is cut in half) and ends with a link to the full notes.
function formatDescription(body, url) {
  const lines = String(body || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !/^##\s+What['’]s Changed\s*$/i.test(line.trim()))
    .map((line) => {
      const heading = line.match(/^\s*#{1,6}\s+(.*?)\s*#*\s*$/);
      return heading ? `**${heading[1]}**` : line;
    });
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return 'No changes listed.';
  if (text.length <= DESCRIPTION_LIMIT) return text;

  const tail = `\n… [Full release notes](${url})`;
  const budget = DESCRIPTION_LIMIT - tail.length;
  let kept = '';
  for (const line of text.split('\n')) {
    const next = kept ? `${kept}\n${line}` : line;
    if (next.length > budget) break;
    kept = next;
  }
  if (!kept) kept = text.slice(0, budget); // a single line longer than the budget
  return `${kept.trimEnd()}${tail}`;
}

function repoName(repository) {
  return String(repository || '').split('/').pop();
}

/**
 * The webhook payload for a release. Pure: no I/O.
 * @param {{name?: string, tagName: string, body?: string, url: string,
 *          isPrerelease?: boolean, publishedAt?: string}} release
 * @param {{repository: string, productName?: string}} options
 */
function buildPayload(release, options) {
  const product = (options.productName || '').trim() || repoName(options.repository);
  let title = `${product} ${release.tagName}${release.isPrerelease ? ' (pre-release)' : ''}`;
  if (title.length > TITLE_LIMIT) title = `${title.slice(0, TITLE_LIMIT - 1)}…`;

  const embed = {
    title,
    url: release.url,
    description: formatDescription(release.body, release.url),
    color: release.isPrerelease ? COLOR_PRERELEASE : COLOR_STABLE,
    footer: { text: options.repository },
  };
  if (release.publishedAt) embed.timestamp = release.publishedAt;

  return {
    embeds: [embed],
    // Commit text can never ping a user, role, @everyone or @here.
    allowed_mentions: { parse: [] },
  };
}

class AnnounceError extends Error {}

function webhookEndpoint(webhookUrl) {
  const raw = String(webhookUrl || '').trim(); // `op read` output ends in a newline
  if (!raw) {
    throw new AnnounceError(
      'DISCORD_RELEASE_WEBHOOK_URL is not set. Set it as a repo secret and pass it to the workflow under `secrets:`.',
    );
  }
  let endpoint;
  try {
    endpoint = new URL(raw);
  } catch {
    throw new AnnounceError('DISCORD_RELEASE_WEBHOOK_URL is not a valid URL.');
  }
  endpoint.searchParams.set('wait', 'true');
  return endpoint;
}

async function readError(response) {
  const text = await response.text().catch(() => '');
  return `${response.status} ${response.statusText}`.trim() + (text ? `: ${text.slice(0, 500)}` : '');
}

/**
 * POSTs the payload. A 429 waits Discord's retry_after and a 5xx waits
 * briefly; each retries once. Any other non-2xx, or a second failure, throws
 * with the status and Discord's error body, never the URL.
 * @returns {Promise<object>} Discord's message object (wait=true)
 */
async function postWebhook(webhookUrl, payload, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const endpoint = webhookEndpoint(webhookUrl);
  const send = async () => {
    try {
      return await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      // Only the error code: a fetch error's message can carry the URL.
      const code = (err && err.cause && err.cause.code) || (err && err.name) || 'unknown error';
      throw new AnnounceError(`Could not reach Discord (${code}).`);
    }
  };

  let response = await send();
  if (response.status === 429 || response.status >= 500) {
    let seconds = RETRY_FALLBACK_SECONDS;
    if (response.status === 429) {
      const body = await response.clone().json().catch(() => ({}));
      const header = Number(response.headers.get('retry-after'));
      seconds = Number(body.retry_after) || (Number.isFinite(header) && header > 0 ? header : RETRY_FALLBACK_SECONDS);
    }
    console.log(`Discord returned ${response.status}; retrying once in ${seconds}s.`);
    await sleep(Math.ceil(seconds * 1000));
    response = await send();
  }
  if (!response.ok) {
    throw new AnnounceError(`Discord webhook returned ${await readError(response)}`);
  }
  return response.json().catch(() => ({}));
}

async function main(env = process.env) {
  if (!env.RELEASE_FILE) throw new AnnounceError('RELEASE_FILE is not set.');
  if (!env.REPOSITORY) throw new AnnounceError('REPOSITORY is not set.');
  const release = JSON.parse(fs.readFileSync(env.RELEASE_FILE, 'utf8'));

  if (release.isPrerelease && env.ANNOUNCE_PRERELEASES === 'false') {
    console.log(`::notice::Not announcing ${release.tagName}: it is a pre-release and announce-prereleases is false.`);
    return;
  }

  const payload = buildPayload(release, { repository: env.REPOSITORY, productName: env.PRODUCT_NAME });
  if (env.DRY_RUN === 'true') {
    console.log('Dry run: this payload would be posted.');
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const message = await postWebhook(env.DISCORD_RELEASE_WEBHOOK_URL, payload);
  console.log(`Posted "${payload.embeds[0].title}"${message && message.id ? ` (message ${message.id})` : ''}.`);
}

module.exports = { buildPayload, formatDescription, postWebhook, main, DESCRIPTION_LIMIT, COLOR_STABLE, COLOR_PRERELEASE };

if (require.main === module) {
  main().catch((err) => {
    // Errors that could involve the webhook URL are all AnnounceErrors with
    // URL-free messages; anything else (e.g. an unreadable RELEASE_FILE)
    // happens before the URL is used.
    const message = err instanceof AnnounceError ? err.message : `Unexpected error: ${err && err.stack}`;
    console.error(`::error::${message}`);
    process.exit(1);
  });
}
