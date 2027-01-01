import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('../app/(app)/conversation/[id].tsx', import.meta.url),
  'utf8'
);
const stack = source.slice(source.lastIndexOf('styles.composerStack,'));
const toolsRow = stack.indexOf('<View style={styles.composerTools}>');

function styleBlock(name: string): string {
  const start = source.indexOf(`\n  ${name}: {`);
  if (start === -1) throw new Error(`No style named ${name}`);
  return source.slice(start, source.indexOf('\n  },', start));
}

describe('[INB-074] chat composer layout', () => {
  it('gives the message box a row of its own above the tools', () => {
    const input = stack.indexOf('<ClearableTextInput');
    expect(input).toBeGreaterThan(-1);
    expect(toolsRow).toBeGreaterThan(input);
    expect(stack.lastIndexOf('<ClearableTextInput')).toBe(input);
    expect(styleBlock('composerStack')).not.toContain('flexDirection');
    expect(styleBlock('input')).not.toMatch(/\b(flex|width|maxWidth):/);
  });

  it('keeps every tool and send one tap away under the message box', () => {
    const tools = stack.slice(toolsRow, stack.indexOf('const styles'));
    for (const label of [
      'Attach a photo, video or document',
      'Send a template message',
      'Share properties into this chat',
      'Suggest replies',
      'Send message',
      'Record a voice note',
    ]) {
      expect(tools).toContain(label);
    }
    expect(styleBlock('composerTools')).toContain("flexDirection: 'row'");
    expect(styleBlock('sendButton')).toContain("marginLeft: 'auto'");
  });
});
