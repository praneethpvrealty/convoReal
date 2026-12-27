import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { confinedRealPath } from './lib.mjs';

export const MAX_TOOL_RESULT_CHARS = 24_000;
export const MAX_FILE_LINES = 400;

export const TOOL_DEFINITIONS = [
  {
    name: 'read_file',
    description:
      'Read a file from the pull request head checkout. Returns numbered lines. Use start_line and end_line (1-based, inclusive) to read a window; pass 0 for both to read from the top, at most 400 lines at a time.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'start_line', 'end_line'],
      properties: {
        path: { type: 'string', description: 'Repository-relative path' },
        start_line: {
          type: 'integer',
          description: 'First line to read, or 0',
        },
        end_line: { type: 'integer', description: 'Last line to read, or 0' },
      },
    },
  },
  {
    name: 'search_code',
    description:
      'Search the head checkout with git grep (extended regex, case-sensitive). Returns path:line:text, at most 200 matches. Use glob to narrow by path, for example src/app/api/**, or pass an empty string for the whole tree.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['pattern', 'glob'],
      properties: {
        pattern: { type: 'string' },
        glob: { type: 'string' },
      },
    },
  },
];

function clip(text, max = MAX_TOOL_RESULT_CHARS) {
  return text.length > max
    ? `${text.slice(0, max)}\n[output truncated at ${max} characters]`
    : text;
}

export function runTool(root, name, input) {
  if (name === 'read_file') {
    if (typeof input?.path !== 'string') return { error: 'path is required' };
    const resolved = confinedRealPath(root, input.path);
    if (!resolved) return { error: 'path is outside the repository' };
    let fd;
    try {
      fd = openSync(resolved, 'r');
    } catch {
      return { error: `no such file: ${input.path}` };
    }
    let lines;
    try {
      const stats = fstatSync(fd);
      if (!stats.isFile()) return { error: `not a file: ${input.path}` };
      if (stats.size > 2_000_000) return { error: 'file too large to read' };
      lines = readFileSync(fd, 'utf8').split('\n');
    } finally {
      closeSync(fd);
    }
    const start = Math.max(1, Number(input.start_line) || 1);
    const requestedEnd = Number(input.end_line) || 0;
    const end = Math.min(
      lines.length,
      requestedEnd > 0 ? requestedEnd : start + MAX_FILE_LINES - 1,
      start + MAX_FILE_LINES - 1
    );
    const body = lines
      .slice(start - 1, end)
      .map((l, i) => `${start + i}\t${l}`)
      .join('\n');
    return {
      text: clip(
        `${input.path} (lines ${start}-${end} of ${lines.length})\n${body}`
      ),
    };
  }
  if (name === 'search_code') {
    if (typeof input?.pattern !== 'string' || input.pattern === '') {
      return { error: 'pattern is required' };
    }
    const args = ['grep', '-n', '-I', '-E', '--', input.pattern];
    if (input.glob) args.push(input.glob);
    try {
      const out = execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
      const lines = out.split('\n').filter(Boolean);
      const shown = lines.slice(0, 200).join('\n');
      return {
        text: clip(
          lines.length > 200
            ? `${shown}\n[${lines.length - 200} more matches not shown]`
            : shown || '(no matches)'
        ),
      };
    } catch (err) {
      if (err.status === 1) return { text: '(no matches)' };
      return { error: `search failed: ${err.message}` };
    }
  }
  return { error: `unknown tool ${name}` };
}
