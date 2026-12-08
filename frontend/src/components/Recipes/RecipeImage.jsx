import React from 'react';
import { Box } from '@mui/material';
import { useImageSrc } from '../../hooks/useImageSrc';

/**
 * A recipe's picture, whichever of the two it is: the page's own photo (a remote
 * URL the browser fetches) or the household's, which the API serves behind the
 * auth gate — hence the blob fetch in `useImageSrc`. Nothing is drawn until the
 * bytes are in hand, so the caller's `sx` (a size, a placeholder background) is
 * what shows in the meantime.
 *
 * The `src` is left off rather than set to an empty string: an `<img>` with an
 * empty src asks the page's own URL for an image.
 */
export const RecipeImage = ({ url, sx }) => {
    const src = useImageSrc(url);

    return (
        <Box
            component="img"
            src={src ?? undefined}
            alt=""
            sx={{ display: 'block', ...sx }}
        />
    );
};

export default RecipeImage;
