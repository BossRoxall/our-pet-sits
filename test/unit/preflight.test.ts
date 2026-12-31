// What preflight decides from what it found: a new version, finishing one that stopped part way, or a reason to stop.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSETS, decide, type Facts, type Plan } from '../../scripts/lib/preflight.ts';
import type { Commit } from '../../scripts/lib/versions.ts';

const SHA = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
const c = (subject: string, sha = subject): Commit => ({ sha, subject, body: '' });

/** A clean new 0.11.0 over v0.10.0, with `part` changed. */
function facts(part: Partial<Facts> = {}): Facts {
  return {
    ref: 'refs/heads/main',
    sha: SHA,
    tip: SHA,
    ci: 'success',
    tags: [
      { version: '0.10.0', sha: 'a10', ancestor: true },
      { version: '0.9.0', sha: 'a9', ancestor: true },
    ],
    commits: (v) => (v === '0.10.0' ? [c('feat(photos): ask once'), c('wip')] : []),
    releases: {},
    feed: { arm64: '0.10.0', x64: '0.10.0' },
    missing: [],
    cloudflare: true,
    ...part,
  };
}
/** v0.11.0 on top of v0.10.0, made at `a11`, with `since` after it. */
const after11 = (since: Commit[] = []): Partial<Facts> => ({
  tags: [
    { version: '0.11.0', sha: 'a11', ancestor: true },
    { version: '0.10.0', sha: 'a10', ancestor: true },
  ],
  commits: (v) =>
    v === '0.10.0' ? [c('feat(photos): ask once'), c('wip', 'w1'), ...since] : v === '0.11.0' ? since : [],
});
const draft = (assets: string[]) => ({ '0.11.0': { draft: true, prerelease: false, assets } });

const stops = (plan: Plan, pattern: RegExp) => {
  assert.ok('stop' in plan, `expected a stop, got ${JSON.stringify(plan)}`);
  assert.match(plan.stop, pattern);
};
const made = (plan: Plan) => {
  assert.ok(!('stop' in plan), `expected a plan, got ${'stop' in plan ? plan.stop : ''}`);
  return plan;
};

test('the files a version has: four for the two kinds of Mac, and their SHA256SUMS', () => {
  assert.deepEqual(ASSETS('0.11.0'), [
    'Our-Pet-Sits-0.11.0-mac-arm64.zip',
    'Our-Pet-Sits-0.11.0-mac-arm64.dmg',
    'Our-Pet-Sits-0.11.0-mac-x64.zip',
    'Our-Pet-Sits-0.11.0-mac-x64.dmg',
    'SHA256SUMS',
  ]);
});

test('with nothing in the way it makes the next version from the commits since the newest tag', () => {
  const plan = made(decide(facts()));
  assert.equal(plan.mode, 'new');
  assert.equal(plan.version, '0.11.0');
  assert.equal(plan.sha, SHA);
  assert.equal(plan.build, true);
  assert.equal(plan.notes, '## Features\n\n- photos: ask once\n');
  assert.deepEqual(
    plan.ignored.map((x) => x.subject),
    ['wip'],
  );
});

test('it runs only from main, on main’s tip', () => {
  stops(decide(facts({ ref: 'refs/heads/x' })), /refs\/heads\/x/);
  stops(decide(facts({ tip: 'ffffffffff' })), /1a2b3c4.*fffffff|fffffff.*1a2b3c4/);
});

test('every secret must be set, and Cloudflare must let it see the storage', () => {
  stops(decide(facts({ missing: ['MAC_CERT_P12'] })), /MAC_CERT_P12/);
  stops(decide(facts({ missing: ['MAC_CERT_P12', 'APPLE_API_KEY'] })), /MAC_CERT_P12, APPLE_API_KEY/);
  stops(decide(facts({ cloudflare: false })), /pet-sits-updates/);
});

test('the newest tag must be behind the commit', () => {
  const tags = [{ version: '0.10.0', sha: 'a10', ancestor: false }];
  stops(decide(facts({ tags })), /v0\.10\.0/);
  stops(decide(facts({ tags: [] })), /no version tag/i);
});

test('a tag from before the pipeline, with no Release, is out when a feed has it', () => {
  const plan = made(decide(facts({ feed: { arm64: '0.10.0', x64: '0.8.0' } })));
  assert.equal(plan.mode, 'new');
  assert.equal(plan.version, '0.11.0');
});

test('after a Rollback the next version goes past the rolled-back one', () => {
  const plan = made(
    decide(
      facts({
        ...after11([c('fix(store): keep the copy')]),
        releases: { '0.11.0': { draft: false, prerelease: true, assets: ASSETS('0.11.0') } },
        feed: { arm64: '0.10.0', x64: '0.10.0' },
      }),
    ),
  );
  assert.equal(plan.mode, 'new');
  assert.equal(plan.version, '0.11.1');
  assert.equal(plan.notes, '## Fixes\n\n- store: keep the copy\n');
});

test('a rolled-back Release is published, so it is out even though both feeds are below it', () => {
  const feed = { arm64: '0.10.0', x64: '0.10.0' };
  const rolled = { '0.11.0': { draft: false, prerelease: true, assets: ASSETS('0.11.0') } };
  // Nothing since its tag, so with nothing to finish there is nothing to make.
  stops(decide(facts({ ...after11(), releases: rolled, feed })), /Nothing since v0\.11\.0/);
  // Left as a draft, the same Release would be taken as unfinished and sent out again.
  const plan = made(
    decide(facts({ ...after11(), releases: { '0.11.0': { ...rolled['0.11.0'], draft: true } }, feed })),
  );
  assert.equal(plan.mode, 'resume');
});

test('a draft with every file is finished without building it again', () => {
  const plan = made(decide(facts({ ...after11(), releases: draft(ASSETS('0.11.0')) })));
  assert.equal(plan.mode, 'resume');
  assert.equal(plan.version, '0.11.0');
  assert.equal(plan.sha, 'a11');
  assert.equal(plan.build, false);
});

test('a draft missing files, or no Release at all, is built again', () => {
  const two = ASSETS('0.11.0').slice(0, 2);
  const plan = made(decide(facts({ ...after11(), releases: draft(two) })));
  assert.equal(plan.mode, 'resume');
  assert.equal(plan.build, true);
  const none = made(decide(facts(after11())));
  assert.equal(none.mode, 'resume');
  assert.equal(none.version, '0.11.0');
  assert.equal(none.build, true);
});

test('a draft both feeds already serve is still unfinished: publishing it may be all that failed', () => {
  const plan = made(
    decide(facts({ ...after11(), releases: draft(ASSETS('0.11.0')), feed: { arm64: '0.11.0', x64: '0.11.0' } })),
  );
  assert.deepEqual([plan.mode, plan.version, plan.build], ['resume', '0.11.0', false]);
});

test('a draft a feed has gone past is left alone', () => {
  const plan = decide(
    facts({ ...after11([c('fix(a): b')]), releases: draft([]), feed: { arm64: '0.11.1', x64: '0.11.0' } }),
  );
  // Not a resume: 0.11.1 is worked out, and stops because it isn't newer than what is out.
  stops(plan, /0\.11\.1 is already out/);
});

test('a finish has the notes up to its own tag, whatever came after it', () => {
  const plan = made(decide(facts({ ...after11([c('docs(a): b'), c('tidy', 'w2')]), releases: draft([]) })));
  assert.equal(plan.mode, 'resume');
  assert.equal(plan.notes, '## Features\n\n- photos: ask once\n');
  assert.deepEqual(
    plan.ignored.map((x) => x.sha),
    ['w1'],
  );
  assert.equal(plan.waiting, 0);
});

test('a finish of the only tag has the notes from the start', () => {
  const plan = made(
    decide(
      facts({
        tags: [{ version: '0.1.0', sha: 'a1', ancestor: true }],
        commits: (v) => (v === null ? [c('feat(a): first')] : []),
        feed: { arm64: null, x64: null },
      }),
    ),
  );
  assert.deepEqual([plan.mode, plan.version, plan.sha], ['resume', '0.1.0', 'a1']);
  assert.equal(plan.notes, '## Features\n\n- a: first\n');
});

test('an unfinished version is finished from its tag, whatever has been merged since', () => {
  const since = [c('feat(a): later'), c('chore(deps): bump later'), c('docs(b): later still'), c('tidy', 'w2')];
  const plan = made(decide(facts({ ...after11(since), releases: draft(ASSETS('0.11.0')) })));
  assert.deepEqual([plan.mode, plan.version, plan.sha, plan.build], ['resume', '0.11.0', 'a11', false]);
  assert.equal(plan.notes, '## Features\n\n- photos: ask once\n');
  assert.doesNotMatch(plan.notes, /later/);
  assert.deepEqual(
    plan.ignored.map((x) => x.sha),
    ['w1'],
  );
  // The feat and the deps bump would make a release, so they wait for the next run. The rest make nothing.
  assert.equal(plan.waiting, 2);
});

test('commits that make nothing make no release', () => {
  stops(decide(facts({ commits: () => [c('docs(a): b'), c('ci(deps): c')] })), /Nothing since v0\.10\.0/);
});

test('CI must have passed on the commit, and the stop says what it would have made', () => {
  for (const ci of ['other', 'none'] as const) stops(decide(facts({ ci })), /1a2b3c4.*0\.11\.0/);
});

test('the version must be newer than what each kind of Mac has now', () => {
  stops(decide(facts({ feed: { arm64: '0.12.0', x64: '0.10.0' } })), /0\.12\.0/);
  stops(decide(facts({ feed: { arm64: '0.10.0', x64: '0.11.0' } })), /0\.11\.0/);
  // A kind of Mac with no list yet has nothing to be newer than.
  const releases = { '0.10.0': { draft: false, prerelease: false, assets: [] } };
  assert.equal(made(decide(facts({ releases, feed: { arm64: null, x64: null } }))).version, '0.11.0');
});
