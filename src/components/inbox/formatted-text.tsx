import { Fragment, type ReactNode } from 'react';
import { BRANDING } from '@/config/branding';
import { memberLinkPath } from '@/lib/pulse/internal-view';
import {
  parseWhatsAppFormatting,
  type TextSegment,
} from '@/lib/conversations/text-format';

function wrap(segment: TextSegment, links: boolean): ReactNode {
  let node: ReactNode = segment.text;
  if (segment.mono)
    node = (
      <code className="rounded bg-black/20 px-1 font-mono text-[0.85em]">
        {node}
      </code>
    );
  if (segment.strike) node = <s>{node}</s>;
  if (segment.italic) node = <em>{node}</em>;
  if (segment.bold) node = <strong className="font-semibold">{node}</strong>;
  if (links && segment.href)
    node = (
      <a
        href={memberLinkPath(segment.href, BRANDING.baseDomain) ?? segment.href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-all underline underline-offset-2 hover:opacity-80"
      >
        {node}
      </a>
    );
  return node;
}

export function FormattedText({
  text,
  links = false,
}: {
  text: string;
  links?: boolean;
}) {
  return (
    <>
      {parseWhatsAppFormatting(text).map((segment, i) => (
        <Fragment key={i}>{wrap(segment, links)}</Fragment>
      ))}
    </>
  );
}
