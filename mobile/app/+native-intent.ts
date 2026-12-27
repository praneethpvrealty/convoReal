/**
 * Deep-link rewriter (expo-router convention file).
 *
 * Incoming OS links — https://convoreal.com/... App Links,
 * convoreal:// scheme links, or Expo Go dev links — pass through
 * redirectSystemPath before routing. The web app addresses records
 * with QUERY params (?property_id=..., ?c=...), which don't map to
 * app routes by themselves, so translate the known shapes here.
 *
 * Returned paths are app routes with group segments stripped:
 * /(app)/property/[id] -> "/property/<id>".
 */
export function redirectSystemPath({
  path,
}: {
  path: string;
  initial: boolean;
}): string {
  try {
    const url = new URL(path, 'https://convoreal.com');
    if (url.protocol === 'convoreal:' && url.host === 'google-calendar') {
      return '/calendar-feed';
    }
    const q = url.searchParams;
    const audience =
      q.get('audience') === '1' || q.get('shareAudience') === '1'
        ? '?audience=1'
        : '';

    const sharePropertyId = q.get('sharePropertyId');
    if (sharePropertyId) return `/property/${sharePropertyId}${audience}`;

    const propertyId = q.get('property_id') || q.get('propertyId');
    if (propertyId) return `/property/${propertyId}${audience}`;

    const contactId = q.get('contact_id') || q.get('contactId');
    if (contactId) return `/contact/${contactId}`;

    const conversationId =
      q.get('c') || q.get('conversation_id') || q.get('conversationId');
    if (conversationId) return `/conversation/${conversationId}`;

    // Path-style web pages -> nearest app screen.
    const p = url.pathname.replace(/\/+$/, '');

    // SEO listing URLs (/property/<title-words>-<uuid>) end in the
    // listing id. These paths are deliberately NOT claimed as App
    // Links (buyers must get the browser showcase), but they still
    // arrive here via convoreal:// scheme links and devices where the
    // user manually enabled unverified link handling.
    const propertyPath = p.match(
      /^\/property\/.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
    );
    if (propertyPath) {
      return `/property/${propertyPath[1].toLowerCase()}${audience}`;
    }

    if (p === '/inventory' || p === '/properties') return '/properties';
    if (p === '/deals' && q.get('view') === 'journey') return '/journey';
    if (p === '/pipelines' || p === '/deals') return '/deals';
    if (p === '/contacts') return '/contacts';
    if (p === '/calendar') return '/calendar';
    if (p === '/journey') return '/journey';
    if (p === '/today' || p === '/focus') return '/focus';
    if (p === '/radar') return '/radar';
    if (p === '/requirements') return '/requirements';
    if (p === '/broadcasts') return '/broadcasts';
    if (p === '/pulse') return '/pulse';
    if (p === '/settings') return '/more';
    if (p === '' || p === '/' || p === '/dashboard') return '/';

    return '/';
  } catch {
    return '/';
  }
}
