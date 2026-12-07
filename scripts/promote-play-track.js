#!/usr/bin/env node
/**
 * TK ForgeWorks Play track promoter (TKFW-118): moves a build that is already
 * on one Google Play track to another, with the same versionCodes and release
 * notes. Nothing is built or uploaded.
 *
 * Run by .github/workflows/promote-play-track.yml after
 * google-github-actions/auth has exchanged the run's OIDC token for an
 * androidpublisher-scoped access token. No dependencies; Node 22+ (global
 * fetch).
 *
 * Environment:
 *   PACKAGE_NAME        Android application id (required)
 *   FROM_TRACK          internal, alpha, beta or production (required)
 *   TO_TRACK            internal, alpha, beta or production (required)
 *   VERSION_CODE        optional; default: the from-track's one live release
 *                       (the single `completed` or `inProgress` one)
 *   USER_FRACTION       optional, 0 < f <= 1; required for production
 *   RELEASE_STATUS      optional: completed, inProgress or draft; default
 *                       `completed`, or `inProgress` when USER_FRACTION < 1
 *   CONFIRM             must equal PACKAGE_NAME when TO_TRACK is production;
 *                       ignored otherwise
 *   DRY_RUN             anything but 'false' validates the edit and discards it
 *   VALIDATE_ONLY       'true' checks the inputs, prints the plan and exits
 *                       without calling Play (the workflow runs this before
 *                       it authenticates)
 *   PLAY_ACCESS_TOKEN   OAuth access token with the androidpublisher scope
 *   ANDROIDPUBLISHER_API_URL  API root; defaults to Google's. The tests point
 *                       it at a local stand-in.
 *   GITHUB_STEP_SUMMARY when set, a summary table is appended to it
 *
 * API flow (Android Publisher v3 edits): insert an edit, read the from-track,
 * pick the release, write the to-track with that one release, then validate
 * and delete the edit (dry run) or commit it. Any failure after the edit
 * exists deletes it (best effort) and fails with Play's error message. With
 * managed publishing on, a commit stages the change for review in the Play
 * Console rather than sending it live.
 *
 * The access token is a credential. It goes only into the Authorization
 * header; nothing here prints it, including in error messages.
 *
 * Canonical home: tkforgeworks/.github. Call the promote-play-track.yml
 * reusable workflow rather than copying this file into repos.
 */

'use strict';

const fs = require('node:fs');

const API_ROOT = 'https://androidpublisher.googleapis.com/androidpublisher/v3';
const TRACKS = ['internal', 'alpha', 'beta', 'production'];
const STATUSES = ['completed', 'inProgress', 'draft'];
const LIVE_STATUSES = ['completed', 'inProgress'];
const PACKAGE_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

class PromoteError extends Error {}

function parseFraction(raw) {
  const text = String(raw).trim();
  const value = /^(\d+(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN;
  if (!(value > 0 && value <= 1)) {
    throw new PromoteError(`user-fraction must be a number with 0 < f <= 1 (e.g. 0.1, or 1 for a full rollout); got '${text}'.`);
  }
  return value;
}

/**
 * Checks the inputs and works out the release status. Pure: no I/O.
 * Every rule that does not need Play is enforced here, so a bad run fails
 * before the workflow authenticates.
 */
function parseOptions(env) {
  const packageName = String(env.PACKAGE_NAME || '').trim();
  const fromTrack = String(env.FROM_TRACK || '').trim();
  const toTrack = String(env.TO_TRACK || '').trim();
  const rawVersion = String(env.VERSION_CODE || '').trim();
  const rawFraction = String(env.USER_FRACTION || '').trim();
  const rawStatus = String(env.RELEASE_STATUS || '').trim();

  if (!PACKAGE_PATTERN.test(packageName)) {
    throw new PromoteError(`package-name must be an Android application id such as com.example.app; got '${packageName}'.`);
  }
  for (const [name, track] of [['from-track', fromTrack], ['to-track', toTrack]]) {
    if (!TRACKS.includes(track)) {
      throw new PromoteError(`${name} must be one of ${TRACKS.join(', ')}; got '${track}'.`);
    }
  }
  if (fromTrack === toTrack) {
    throw new PromoteError(`from-track and to-track are both '${fromTrack}'; promote to a different track.`);
  }

  let versionCode;
  if (rawVersion) {
    if (!/^[1-9]\d*$/.test(rawVersion)) {
      throw new PromoteError(`version-code must be a positive whole number; got '${rawVersion}'.`);
    }
    versionCode = rawVersion;
  }

  const userFraction = rawFraction ? parseFraction(rawFraction) : undefined;

  if (toTrack === 'production') {
    if (userFraction === undefined) {
      throw new PromoteError(
        'Promoting to production needs user-fraction: a staged rollout fraction such as 0.1, or 1 typed explicitly for a full rollout.',
      );
    }
    if (String(env.CONFIRM || '').trim() !== packageName) {
      throw new PromoteError(`Promoting to production needs confirm set to the package name, ${packageName}.`);
    }
  }

  let status = rawStatus;
  if (!status) {
    status = userFraction !== undefined && userFraction < 1 ? 'inProgress' : 'completed';
  } else if (!STATUSES.includes(status)) {
    throw new PromoteError(`release-status must be one of ${STATUSES.join(', ')}; got '${status}'.`);
  }
  const staged = userFraction !== undefined && userFraction < 1;
  if (status === 'inProgress' && !staged) {
    throw new PromoteError('release-status inProgress is a staged rollout: set user-fraction below 1 (e.g. 0.1).');
  }
  if (status !== 'inProgress' && staged) {
    throw new PromoteError(`user-fraction ${userFraction} is a staged rollout, which needs release-status inProgress (or leave release-status empty), not ${status}.`);
  }

  return {
    packageName,
    fromTrack,
    toTrack,
    versionCode,
    userFraction: staged ? userFraction : undefined,
    status,
    dryRun: env.DRY_RUN !== 'false',
  };
}

function codesOf(release) {
  return (release.versionCodes || []).map(String);
}

function describeRelease(release) {
  const fraction = release.userFraction !== undefined ? ` at ${release.userFraction}` : '';
  return `"${release.name || '(no name)'}" versionCodes [${codesOf(release).join(', ')}] ${release.status}${fraction}`;
}

function listReleases(releases) {
  return releases.length ? releases.map((r) => `\n  - ${describeRelease(r)}`).join('') : ' none';
}

/**
 * The from-track release to promote. With a version code, the release that
 * carries it; without one, the track's single live (completed or inProgress)
 * release. No match, or more than one live release, throws with the list.
 */
function pickRelease(track, versionCode) {
  const releases = (track && track.releases) || [];
  const name = (track && track.track) || 'the from-track';
  if (versionCode) {
    const matches = releases.filter((r) => codesOf(r).includes(versionCode));
    if (!matches.length) {
      throw new PromoteError(`versionCode ${versionCode} is not on ${name}. Its releases:${listReleases(releases)}`);
    }
    return matches.find((r) => LIVE_STATUSES.includes(r.status)) || matches[0];
  }
  const live = releases.filter((r) => LIVE_STATUSES.includes(r.status));
  if (live.length !== 1) {
    const why = live.length ? 'has more than one live release' : 'has no completed or inProgress release';
    throw new PromoteError(`${name} ${why}; set version-code to choose one. Its releases:${listReleases(releases)}`);
  }
  return live[0];
}

/** The one release written to the to-track. Pure: no I/O. */
function buildTargetRelease(source, options) {
  const release = {};
  if (source.name) release.name = source.name;
  release.versionCodes = codesOf(source);
  if (source.releaseNotes && source.releaseNotes.length) release.releaseNotes = source.releaseNotes;
  release.status = options.status;
  if (options.status === 'inProgress') release.userFraction = options.userFraction;
  return release;
}

async function playError(response) {
  const text = await response.text().catch(() => '');
  let message = text.slice(0, 500);
  try {
    const parsed = JSON.parse(text);
    if (parsed && parsed.error && parsed.error.message) message = parsed.error.message;
  } catch {
    // not JSON; keep the text
  }
  return `${response.status} ${response.statusText}`.trim() + (message ? `: ${message}` : '');
}

function playClient({ token, packageName, apiRoot = API_ROOT, fetchImpl = fetch }) {
  const base = `${apiRoot.replace(/\/+$/, '')}/applications/${encodeURIComponent(packageName)}/edits`;
  return async function call(method, path, body, what) {
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      const code = (err && err.cause && err.cause.code) || (err && err.name) || 'unknown error';
      throw new PromoteError(`Could not reach the Play API to ${what} (${code}).`);
    }
    if (!response.ok) {
      throw new PromoteError(`Play API could not ${what}: ${await playError(response)}`);
    }
    const text = await response.text().catch(() => '');
    return text ? JSON.parse(text) : {};
  };
}

/**
 * Runs the edit. Returns what was read and written; throws a PromoteError
 * with Play's message on failure, after deleting the edit.
 */
async function promote(options, { token, apiRoot, fetchImpl, log = console.log } = {}) {
  const call = playClient({ token, packageName: options.packageName, apiRoot, fetchImpl });
  const edit = await call('POST', '', undefined, 'create an edit');
  const id = encodeURIComponent(edit.id);
  let finished = false;
  try {
    const from = await call('GET', `/${id}/tracks/${options.fromTrack}`, undefined, `read the ${options.fromTrack} track`);
    const source = pickRelease({ track: options.fromTrack, ...from }, options.versionCode);
    let before = null;
    try {
      before = await call('GET', `/${id}/tracks/${options.toTrack}`, undefined, `read the ${options.toTrack} track`);
    } catch {
      // Only for the "replaces" line; a track Play has never used may 404.
    }
    const target = buildTargetRelease(source, options);
    await call('PUT', `/${id}/tracks/${options.toTrack}`, { track: options.toTrack, releases: [target] }, `update the ${options.toTrack} track`);

    if (options.dryRun) {
      await call('POST', `/${id}:validate`, undefined, 'validate the edit');
      finished = true;
      try {
        await call('DELETE', `/${id}`, undefined, 'delete the edit');
      } catch (err) {
        log(`::warning::Dry run validated, but the edit was not deleted (${err.message}). Play discards unused edits on its own.`);
      }
    } else {
      await call('POST', `/${id}:commit`, undefined, 'commit the edit');
      finished = true;
    }
    return { source, target, before: (before && before.releases) || [], committed: !options.dryRun };
  } catch (err) {
    if (!finished) {
      await call('DELETE', `/${id}`, undefined, 'delete the edit').catch(() => {});
    }
    throw err;
  }
}

function percent(fraction) {
  return `${Math.round(fraction * 10000) / 100} %`;
}

function plan(options) {
  const what = options.versionCode ? `versionCode ${options.versionCode}` : `the live release`;
  const fraction = options.userFraction !== undefined ? ` to ${percent(options.userFraction)} of users` : '';
  return `${options.dryRun ? 'Dry run: ' : ''}promote ${what} of ${options.packageName} from ${options.fromTrack} to ${options.toTrack} as ${options.status}${fraction}.`;
}

function summary(options, result) {
  const { target } = result;
  const fraction = target.userFraction !== undefined ? `${target.userFraction} (${percent(target.userFraction)})` : 'none (all users)';
  const outcome = result.committed
    ? 'Committed. With managed publishing on, the change waits for review in the Play Console.'
    : 'Dry run: Play validated the edit, which was then discarded.';
  const replaces = result.before.length ? result.before.map(describeRelease).join('; ') : 'nothing';
  return [
    `### Play promotion: ${result.committed ? 'committed' : 'dry run'}`,
    '',
    '| | |',
    '|---|---|',
    `| Package | \`${options.packageName}\` |`,
    `| Tracks | ${options.fromTrack} → ${options.toTrack} |`,
    `| Release | ${target.name || '(no name)'} |`,
    `| versionCodes | ${target.versionCodes.join(', ')} |`,
    `| Status | ${target.status} |`,
    `| User fraction | ${fraction} |`,
    `| Replaces on ${options.toTrack} | ${replaces} |`,
    `| Result | ${outcome} |`,
    '',
  ].join('\n');
}

async function main(env = process.env, { fetchImpl } = {}) {
  const options = parseOptions(env);
  console.log(plan(options));
  if (env.VALIDATE_ONLY === 'true') return;

  const token = String(env.PLAY_ACCESS_TOKEN || '').trim();
  if (!token) {
    throw new PromoteError('PLAY_ACCESS_TOKEN is not set: the auth step must request an access token with the androidpublisher scope.');
  }
  const result = await promote(options, { token, apiRoot: env.ANDROIDPUBLISHER_API_URL || API_ROOT, fetchImpl });

  console.log(`From ${options.fromTrack}: ${describeRelease(result.source)}`);
  console.log(`${options.toTrack} had: ${result.before.length ? result.before.map(describeRelease).join('; ') : 'no releases'}`);
  console.log(`${options.toTrack} ${result.committed ? 'now has' : 'would have'}: ${describeRelease(result.target)}`);
  console.log(
    result.committed
      ? 'Committed. With managed publishing on, the change waits for review in the Play Console.'
      : 'Dry run: Play validated the edit, which was then discarded. Nothing changed.',
  );
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, summary(options, result));
  return result;
}

module.exports = { parseOptions, pickRelease, buildTargetRelease, promote, summary, main, PromoteError, API_ROOT };

if (require.main === module) {
  main().catch((err) => {
    // Every error that happens once the token is in use is a PromoteError
    // whose message never includes it.
    const message = err instanceof PromoteError ? err.message : `Unexpected error: ${err && err.stack}`;
    console.error(`::error::${message.replace(/\n/g, '%0A')}`);
    process.exit(1);
  });
}
