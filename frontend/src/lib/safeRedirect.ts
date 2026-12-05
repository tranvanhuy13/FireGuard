const FALLBACK = '/dashboard';
const BASE = 'https://fireguard.invalid';

/** Resolve only root-relative, same-origin destinations after login. */
export function getSafeRedirect(redirect: string | null): string {
  if (!redirect || /[\u0000-\u001f\u007f\\]/.test(redirect)) return FALLBACK;
  const value = redirect.trim();
  if (!value.startsWith('/') || value.startsWith('//')) return FALLBACK;
  try {
    const url = new URL(value, BASE);
    // Normalize dot segments before checking, and never return a protocol-relative path.
    if (url.origin !== BASE || url.pathname.startsWith('//')) return FALLBACK;
    const pathname = decodeURIComponent(url.pathname).toLowerCase();
    if (pathname.startsWith('//') || /[\u0000-\u001f\u007f\\]/.test(pathname)) return FALLBACK;
    if (pathname === '/login' || pathname.startsWith('/login/')) return FALLBACK;
    return url.pathname + url.search + url.hash;
  } catch {
    return FALLBACK;
  }
}
