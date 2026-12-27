interface SessionAuth {
  signOut(options?: {
    scope?: 'global' | 'local' | 'others';
  }): Promise<{ error: unknown }>;
}

const REVOKE_TIMEOUT_MS = 2_000;

function removeStoredSession(auth: SessionAuth): Promise<void> {
  return (
    auth as SessionAuth & { _removeSession(): Promise<void> }
  )._removeSession();
}

export async function endSession(auth: SessionAuth): Promise<void> {
  const deadline = new Promise<null>((resolve) =>
    setTimeout(resolve, REVOKE_TIMEOUT_MS, null)
  );

  const everywhere = await Promise.race([auth.signOut(), deadline]);
  if (everywhere && !everywhere.error) return;

  if (everywhere) {
    const thisDevice = await Promise.race([
      auth.signOut({ scope: 'local' }),
      deadline,
    ]);
    if (thisDevice && !thisDevice.error) return;
  }

  await removeStoredSession(auth);
}
