import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const config = JSON.parse(
  readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')
) as { ignoreCommand: string };

describe('vercel.json', () => {
  it('keeps ignoreCommand within the 256 characters Vercel accepts', () => {
    expect(config.ignoreCommand.length).toBeLessThanOrEqual(256);
  });

  it('builds when the hosted MCP tool definitions change', () => {
    expect(config.ignoreCommand).not.toMatch(/':!mcp'/);
  });
});
