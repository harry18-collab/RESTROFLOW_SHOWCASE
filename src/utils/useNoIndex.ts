import { useEffect } from 'react';

/**
 * Ask search engines not to list or follow this page (owner pages, password
 * links). Adds <meta name="robots" content="noindex, nofollow"> while mounted.
 * Access control does not depend on this: the server checks every request.
 */
export function useNoIndex(active = true): void {
  useEffect(() => {
    if (!active) return;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, [active]);
}
