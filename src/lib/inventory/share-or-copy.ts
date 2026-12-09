export async function shareOrCopyText(
  text: string,
  nav: Pick<Navigator, 'clipboard'> & { share?: Navigator['share'] }
): Promise<'shared' | 'cancelled' | 'copied'> {
  if (nav.share) {
    const outcome = await nav.share({ text }).then(
      () => 'shared' as const,
      (err: unknown) =>
        err instanceof Error && err.name === 'AbortError'
          ? ('cancelled' as const)
          : ('failed' as const)
    );
    if (outcome !== 'failed') return outcome;
  }
  await nav.clipboard.writeText(text);
  return 'copied';
}
