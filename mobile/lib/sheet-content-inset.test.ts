import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

function styleAfter(file: string, marker: string, prop: string): string {
  const text = source(file);
  const from = text.indexOf(marker);
  expect(from, `${file} has no ${marker}`).toBeGreaterThan(-1);
  const start = text.indexOf(`${prop}={{`, from);
  expect(start, `${file} has no ${prop} after ${marker}`).toBeGreaterThan(-1);
  return text.slice(start, text.indexOf('}}', start));
}

describe('sheet content inset', () => {
  it('[UIX-062] the invoice editor keeps its fields off the screen edges', () => {
    const editor = source('components/invoice-editor-sheet.tsx');
    expect(editor).toContain('contentContainerStyle={styles.body}');
    expect(editor).toMatch(/body: \{[^}]*paddingHorizontal: spacing\.lg/);
  });

  it.each([
    ['app/(app)/voice-campaigns.tsx', 'title="New voice campaign"'],
    ['app/(app)/announcements.tsx', 'title="New announcement"'],
    ['app/(app)/greetings.tsx', 'title="New greeting"'],
    ['app/(app)/greetings.tsx', 'title={`Edit "'],
    ['app/(app)/greetings.tsx', 'title={`Send "'],
    ['components/owner-report-sheet.tsx', 'title="Report to owner"'],
    [
      'components/owner-details-request-sheet.tsx',
      'title="Ask for property details"',
    ],
    ['components/gate-requests-sheet.tsx', 'title={property.title}'],
  ])('[UIX-062] %s %s insets its scrolling content', (file, marker) => {
    expect(styleAfter(file, marker, 'contentContainerStyle')).toContain(
      'paddingHorizontal: spacing.lg'
    );
  });

  it('[UIX-062] the voice campaign property picker insets its list', () => {
    expect(
      styleAfter(
        'app/(app)/voice-campaigns.tsx',
        'title="Select property"',
        'style'
      )
    ).toContain('paddingHorizontal: spacing.lg');
  });

  it('[UIX-062] the owner report insets its load error too', () => {
    const sheet = source('components/owner-report-sheet.tsx');
    const error = sheet.slice(sheet.indexOf('error && !isFetching'));
    expect(error.slice(0, error.indexOf('</View>'))).toContain(
      'paddingHorizontal: spacing.lg'
    );
  });
});
