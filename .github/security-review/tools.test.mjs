import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTool, TOOL_DEFINITIONS } from './tools.mjs';

function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'review-tools-'));
  mkdirSync(path.join(root, 'src'));
  writeFileSync(
    path.join(root, 'src', 'a.ts'),
    Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n')
  );
  const outside = mkdtempSync(path.join(tmpdir(), 'review-outside-'));
  writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  symlinkSync(
    path.join(outside, 'secret.txt'),
    path.join(root, 'src', 'leak.txt')
  );
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  return root;
}

test('the tool server offers only read_file and search_code', () => {
  assert.deepEqual(
    TOOL_DEFINITIONS.map((t) => t.name),
    ['read_file', 'search_code']
  );
});

test('read_file reads a window of numbered lines, capped at 400', () => {
  const root = repo();
  const out = runTool(root, 'read_file', {
    path: 'src/a.ts',
    start_line: 0,
    end_line: 0,
  });
  assert.match(out.text, /^src\/a\.ts \(lines 1-400 of 500\)\n1\tline 1\n/);
  const windowed = runTool(root, 'read_file', {
    path: 'src/a.ts',
    start_line: 10,
    end_line: 11,
  });
  assert.match(windowed.text, /10\tline 10\n11\tline 11$/);
});

test('read_file refuses paths and symlinks that leave the checkout', () => {
  const root = repo();
  for (const p of [
    '../etc/passwd',
    '/proc/self/environ',
    'src/leak.txt',
    '.git/config',
  ]) {
    const out = runTool(root, 'read_file', {
      path: p,
      start_line: 0,
      end_line: 0,
    });
    assert.equal(out.error, 'path is outside the repository', p);
    assert.equal(out.text, undefined);
  }
});

test('search_code greps the checkout and rejects an empty pattern', () => {
  const root = repo();
  assert.match(
    runTool(root, 'search_code', { pattern: 'line 49[0-9]', glob: 'src/**' })
      .text,
    /src\/a\.ts:490:line 490/
  );
  assert.equal(
    runTool(root, 'search_code', { pattern: 'nothing-matches-this', glob: '' })
      .text,
    '(no matches)'
  );
  assert.equal(
    runTool(root, 'search_code', { pattern: '', glob: '' }).error,
    'pattern is required'
  );
  assert.match(runTool(root, 'other', {}).error, /unknown tool/);
});
