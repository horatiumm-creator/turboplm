export function getSafeRedirect(state: unknown): string {
  if (!state || typeof state !== 'object' || !('from' in state)) return '/';
  const from = (state as { from?: { pathname?: unknown; search?: unknown } }).from;
  if (
    !from ||
    typeof from.pathname !== 'string' ||
    !from.pathname.startsWith('/') ||
    from.pathname.startsWith('//') ||
    from.pathname.includes('\\') ||
    (from.search !== undefined &&
      (typeof from.search !== 'string' || !from.search.startsWith('?')))
  ) {
    return '/';
  }

  try {
    const origin = globalThis.location?.origin ?? 'http://localhost';
    const target = new URL(`${from.pathname}${from.search ?? ''}`, origin);
    return target.origin === origin ? `${target.pathname}${target.search}` : '/';
  } catch {
    return '/';
  }
}
