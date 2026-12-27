interface PublicEmailLinkProps {
  email: string;
  subject?: string;
  className?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function PublicEmailLink({
  email,
  subject,
  className = 'text-primary font-medium hover:underline',
}: PublicEmailLinkProps) {
  const query = subject ? `?subject=${encodeURIComponent(subject)}` : '';
  const href = escapeHtml(`mailto:${email}${query}`);

  return (
    <span
      dangerouslySetInnerHTML={{
        __html: `<!--email_off--><a href="${href}" class="${escapeHtml(className)}">${escapeHtml(email)}</a><!--/email_off-->`,
      }}
    />
  );
}
