import { useEffect, useState } from 'react';
import { apiBlob } from '../api/charlie';

/** `/api/recipes/x/image` → `recipes/x/image`, the path `api()` works in. */
const pathOf = (url) => (url?.startsWith('/api/') ? url.slice('/api/'.length) : null);

/**
 * An `<img src>` for any picture the UI holds: a remote URL (a recipe page's own
 * photo) is used as it is, a `data:` URL is already the bytes, and a path under
 * `/api/` is **fetched** — the API is behind the auth gate and an `<img>` cannot
 * carry the Authorization header, so the bytes come back as an object URL.
 *
 * The URL is revoked when the picture changes or the component unmounts, so
 * browsing a list never leaks blob URLs. `null` means "not loaded yet" for an API
 * path (the caller shows its placeholder) — the same shape as
 * `components/Vision/utils.js#useScanImage`, kept general because both tabs now
 * display a picture served by the API.
 */
export const useImageSrc = (url) => {
    const path = pathOf(url);
    const [src, setSrc] = useState(() => (path ? null : (url ?? null)));

    useEffect(() => {
        if (!path) {
            setSrc(url ?? null);
            return undefined;
        }

        let created = null;
        let cancelled = false;
        setSrc(null);

        apiBlob(path).then((blobUrl) => {
            if (cancelled) {
                if (blobUrl) URL.revokeObjectURL(blobUrl);
                return;
            }
            created = blobUrl;
            setSrc(blobUrl);
        });

        return () => {
            cancelled = true;
            if (created) URL.revokeObjectURL(created);
        };
    }, [path, url]);

    return src;
};

export default useImageSrc;
