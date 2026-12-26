import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareSource } from '../../scripts/flow-source.mjs';

test('Studio build hooks load before either worker or registry generation', () => {
  const probe = `
    import { registerHooks } from 'node:module';
    registerHooks({
      resolve(specifier, context, next) {
        const result = next(specifier, context);
        if (result.url.includes('/generated/')) throw Error('Premature import of ' + result.url);
        return result;
      },
    });
    const { isWorkbenchAsset, packageBoundary } = await import('@wubl/host/build');
    if (!isWorkbenchAsset('/web/src/strict.ts') || !packageBoundary()) throw Error('Missing build hooks');
  `;
  execFileSync(process.execPath, ['--input-type=module', '--eval', probe]);
});

function repository(dir) {
  mkdirSync(dir);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Tester', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  function commit(value) {
    writeFileSync(join(dir, 'value'), value);
    git('add', 'value');
    git('commit', '-qm', value);
    return git('rev-parse', 'HEAD');
  }
  const first = commit('one');
  const second = commit('two');
  git('tag', '-a', 'annotated', '-m', 'test');
  const tag = git('rev-parse', 'annotated');
  return { first, second, tag };
}

test('installer checks identity offline, preserves edits, and rejects synthetic or unpinned sources', t => {
  const parent = mkdtempSync(join(tmpdir(), 'flow pin-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const upstream = join(parent, 'repository');
  const { first, second, tag } = repository(upstream);
  const pin = revision => writeFileSync(join(parent, 'flow.json'), JSON.stringify({ revision }));
  const env = process.env;
  t.after(() => { process.env = env; });
  // Install from a local Git fixture only, even if a parent has configured other remotes.
  process.env = { ...env, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'url.file://' + upstream + '.insteadOf',
    GIT_CONFIG_VALUE_0: 'https://github.com/sandwichfarm/flow.git' };
  const path = join(parent, 'flow');
  const value = join(path, 'value');
  pin('main');
  assert.throws(() => prepareSource(parent, true), /full FLOW commit/);
  pin(tag);
  assert.throws(() => prepareSource(parent, true), /differs/);
  assert.equal(existsSync(path), false);
  assert.equal(readdirSync(parent).some(name => name.startsWith('.flow-')), false);
  pin(first);
  prepareSource(parent, true);
  assert.equal(readFileSync(value, 'utf8'), 'one');
  renameSync(upstream, upstream + '-offline');
  prepareSource(parent, true);
  renameSync(upstream + '-offline', upstream);
  pin(second);
  writeFileSync(value, 'local changes');
  assert.throws(() => prepareSource(parent, false), /Preserve/);
  assert.equal(readFileSync(value, 'utf8'), 'local changes');
  writeFileSync(value, 'one');
  prepareSource(parent, true);
  assert.equal(readFileSync(value, 'utf8'), 'two');
  renameSync(path, path + '-saved');
  symlinkSync(upstream, path, 'junction');
  prepareSource(parent, false);
  assert.throws(() => prepareSource(parent, true), /CI requires/);
});
