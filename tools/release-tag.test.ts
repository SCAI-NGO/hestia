// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let root: string;
let work: string;

function run(command: string[], cwd = work) {
  // Nobody's own Git settings, and no name to put on a tag: GitHub's machines have none either.
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, {
    cwd,
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
  });
  return { exitCode, stdout: stdout.toString().trim(), stderr: stderr.toString().trim() };
}

function git(...args: string[]): string {
  const { exitCode, stdout, stderr } = run(['git', ...args]);
  if (exitCode !== 0) throw new Error(stderr);
  return stdout;
}

function commit(version: string, changelog: string): string {
  writeFileSync(join(work, 'version.txt'), `${version}\n`);
  writeFileSync(join(work, 'CHANGELOG.md'), `# Changelog\n\n${changelog}\n`);
  git('add', '.');
  git('-c', 'user.name=A', '-c', 'user.email=a@example.org', 'commit', '-qm', 'x', '--allow-empty');
  return git('rev-parse', 'HEAD');
}

const release = () => run(['bash', join(import.meta.dir, 'release-tag.sh')]);
const tagsAtOrigin = () => git('ls-remote', '--tags', '--refs', 'origin').replace(/^\S+\s+/gm, '');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-tag-'));
  work = join(root, 'work');
  run(['git', 'init', '-q', '--bare', 'origin.git'], root);
  run(['git', 'init', '-q', 'work'], root);
  git('remote', 'add', 'origin', join(root, 'origin.git'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('a version whose entry is dated gets an annotated tag on this commit', () => {
  const head = commit('0.1.0', '## 0.1.0 (2026-12-30)');
  expect(release()).toMatchObject({ exitCode: 0, stdout: 'tag=v0.1.0' });
  expect(git('ls-remote', 'origin', 'refs/tags/v0.1.0^{}')).toStartWith(head);
  expect(git('cat-file', '-t', 'v0.1.0')).toBe('tag');
});

test('a pre-release needs no dated entry', () => {
  commit('0.1.0-pre.2', '## 0.1.0 (unreleased)');
  expect(release()).toMatchObject({ exitCode: 0, stdout: 'tag=v0.1.0-pre.2' });
  expect(tagsAtOrigin()).toBe('refs/tags/v0.1.0-pre.2');
});

test.each([
  ['unreleased', '## 0.2.0 (unreleased)\n\n## 0.1.0 (2026-12-30)'],
  ['missing', '## 0.1.0 (2026-12-30)'],
  ['of a version that only looks alike', '## 0.2.01 (2026-12-30)\n\n## 0x2.0 (2026-12-30)'],
])('a version whose entry is %s gets none', (_, changelog) => {
  commit('0.2.0', changelog);
  expect(release()).toMatchObject({ exitCode: 0, stdout: '' });
  expect(tagsAtOrigin()).toBe('');
});

test('a tag that exists stays where it is, and later commits are no release', () => {
  const released = commit('0.1.0-pre.2', '## 0.1.0 (unreleased)');
  release();
  commit('0.1.0-pre.2', '## 0.1.0 (unreleased)\n\nMore.');
  // As on GitHub, where each run starts from a clone without tags.
  git('tag', '-d', 'v0.1.0-pre.2');
  expect(release()).toMatchObject({ exitCode: 0, stdout: '' });
  expect(git('ls-remote', 'origin', 'refs/tags/v0.1.0-pre.2^{}')).toStartWith(released);
});

test('running again on the released commit names the tag again, so that the images can be built', () => {
  commit('0.1.0', '## 0.1.0 (2026-12-30)');
  release();
  git('tag', '-d', 'v0.1.0');
  expect(release()).toMatchObject({ exitCode: 0, stdout: 'tag=v0.1.0' });
});

test.each(['1.0', 'v1.0.0', '1.0.0-rc.1', '1.0.0-pre', ''])(
  'refuses the version "%s"',
  (version) => {
    commit(version, '## 1.0.0 (2026-12-30)');
    expect(release()).toMatchObject({ exitCode: 1, stdout: '' });
  },
);

test('fails when it cannot see which tags there are', () => {
  commit('0.1.0', '## 0.1.0 (2026-12-30)');
  git('remote', 'set-url', 'origin', join(root, 'nowhere.git'));
  const { exitCode, stdout } = release();
  expect(exitCode).not.toBe(0);
  expect(stdout).toBe('');
});
