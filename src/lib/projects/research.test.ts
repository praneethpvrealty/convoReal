import { beforeEach, describe, expect, it, vi } from 'vitest';

const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock('@/lib/ai/gemini', () => ({ generateText }));

import { webSourcesFromCandidate } from '@/lib/ai/gemini-web-sources';
import { buildProjectResearchPrompt, researchProject } from './research';

describe('[PRP-077] looking a project up on the web', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks with web search on, never in JSON mode, and names the place', async () => {
    generateText.mockImplementation(async (_prompt, _system, opts) => {
      opts.onSources([
        { title: 'builder.example', uri: 'https://redirect.example/a' },
        { title: '', uri: 'https://redirect.example/b' },
      ]);
      return '{"builder":"Lakeshore Homes","towers":6}';
    });

    const research = await researchProject({
      name: 'Lakeshore Greens',
      sublocality: 'Hoodi',
      city: 'Bengaluru',
    });

    expect(generateText).toHaveBeenCalledWith(
      expect.stringContaining('"Lakeshore Greens" in Hoodi, Bengaluru'),
      expect.stringContaining('never invent a RERA registration number'),
      expect.objectContaining({ feature: 'project_research', webSearch: true })
    );
    expect(research).toMatchObject({
      builder: 'Lakeshore Homes',
      towers: 6,
      sources: ['builder.example'],
    });
  });

  it('returns nothing when the model finds no such project', async () => {
    generateText.mockResolvedValue('{}');
    expect(await researchProject({ name: 'Nowhere Heights' })).toBeNull();
  });

  it('leaves the place out of the question when none is given', () => {
    expect(buildProjectResearchPrompt({ name: 'Lakeshore Greens' })).toContain(
      '"Lakeshore Greens" and report'
    );
  });

  it('reads each cited page once from a search-backed answer', () => {
    expect(
      webSourcesFromCandidate({
        groundingMetadata: {
          groundingChunks: [
            { web: { uri: 'https://a.example/1', title: 'a.example' } },
            { web: { uri: 'https://a.example/1', title: 'a.example' } },
            { web: { title: 'no-uri.example' } },
            { retrievedContext: {} },
          ],
        },
      })
    ).toEqual([{ uri: 'https://a.example/1', title: 'a.example' }]);
    expect(webSourcesFromCandidate(undefined)).toEqual([]);
  });
});
