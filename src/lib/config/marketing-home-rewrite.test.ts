import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

type Condition = { type: string; key?: string; value?: string };
type Rewrite = {
  source: string;
  destination: string;
  has: Condition[];
  missing: Condition[];
};

const env = { ...process.env };

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_BASE_DOMAIN;
});

afterEach(() => {
  process.env = { ...env };
});

async function rewrite(): Promise<Rewrite> {
  const rules = (await nextConfig.rewrites!()) as unknown as {
    beforeFiles: Rewrite[];
  };
  return rules.beforeFiles.find((r) => r.destination === '/marketing-home')!;
}

async function servesMarketingHome(url: string): Promise<boolean> {
  const { hostname, pathname, searchParams } = new URL(url);
  const rule = await rewrite();
  return (
    pathname === rule.source &&
    rule.has.every((c) => new RegExp(`^${c.value}$`).test(hostname)) &&
    rule.missing.every((c) => !searchParams.has(c.key!))
  );
}

describe('[PUB-007] the prerendered marketing home', () => {
  it('answers a bare visit and a campaign link on the main site', async () => {
    for (const url of [
      'https://www.convoreal.com/',
      'https://convoreal.com/',
      'https://www.convoreal.com/?utm_source=meta&fbclid=abc',
    ])
      expect(await servesMarketingHome(url)).toBe(true);
  });

  it('never answers for a tenant showcase or another host', async () => {
    for (const url of [
      'https://acme.convoreal.com/',
      'https://app.convoreal.com/',
      'https://wwwxconvoreal.com/',
      'https://www.convoreal.com/?__tenant=acme',
    ])
      expect(await servesMarketingHome(url)).toBe(false);
  });

  it('leaves showcase links and auth redirects on the dynamic page', async () => {
    for (const query of [
      'property_id=PROP-1',
      'ref=x',
      'account_id=x',
      'agent_id=x',
      '__seller=x',
      'code=x&invite=y',
    ])
      expect(
        await servesMarketingHome(`https://www.convoreal.com/?${query}`)
      ).toBe(false);
  });

  it('follows a self-hosted base domain', async () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'example.in';
    expect(await servesMarketingHome('https://www.example.in/')).toBe(true);
    expect(await servesMarketingHome('https://www.convoreal.com/')).toBe(false);
  });

  it('keeps showcase code and request data out of the route', () => {
    const page = readFileSync(
      join(process.cwd(), 'src/app/marketing-home/page.tsx'),
      'utf8'
    );
    expect(page).toContain("dynamic = 'force-static'");
    expect(page).not.toMatch(/components\/showcase|next\/headers|searchParams/);
  });
});
