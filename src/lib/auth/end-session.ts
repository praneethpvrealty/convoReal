interface SessionAuth {
  signOut(options?: {
    scope?: 'global' | 'local' | 'others';
  }): Promise<{ error: unknown }>;
}

export async function endSession(auth: SessionAuth): Promise<void> {
  const { error } = await auth.signOut();
  if (error) await auth.signOut({ scope: 'local' });
}
