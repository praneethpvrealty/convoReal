export function linkedConversationId(params: {
  get(name: string): string | null;
}): string | null {
  return params.get('c') || params.get('conversation') || null;
}
