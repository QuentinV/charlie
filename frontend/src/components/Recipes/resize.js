/**
 * A recipe photo, small enough to live in a document.
 *
 * The browser does the work: the phone's camera hands over a 3–8 MB JPEG, and
 * what a recipe needs is a thumbnail — a household library is read whole and
 * stored per recipe, so a photo that is only ever shown at 260 px inside a dialog
 * has no business being megabytes. The target is **40–60 kB**, reached by
 * shrinking the pixels first (a smaller side is where the bytes are) and the JPEG
 * quality second, and the ladder is walked down until the picture fits.
 *
 * Only the resize happens here. The recipe is written by `skills/recipes`, and
 * the route that serves the result re-checks the format and the size
 * (`draft.ts#normalizeRecipeImage`): a client is never the only guard.
 */

/** The budget aimed for, in bytes — the "40–60 kB" the recipe store expects. */
const TARGET_BYTES = 55 * 1024;

/** The point past which nothing is stored: `MAX_RECIPE_IMAGE_BYTES` on the server. */
export const MAX_IMAGE_BYTES = 300 * 1024;

/**
 * The ladder: the same picture at decreasing sizes, the first one being the
 * largest a recipe ever stores.
 *
 * A smaller side is tried before a lower quality, because the first one is what
 * actually removes bytes — quality only decides what the remaining pixels cost.
 */
const SIDES = [1024, 768, 560, 400];

/** Quality steps per side (`0.8` is visually indistinguishable at these sizes). */
const QUALITIES = [0.8, 0.65, 0.55, 0.45];

/** Bytes behind a data URL: base64 is 4 characters for 3 bytes. */
const dataUrlBytes = (dataUrl) => {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    return Math.floor((base64.length * 3) / 4);
};

/** The size the picture keeps, capped to `maxSide` — never upscaled. */
const scaledSize = (source, maxSide) => {
    const longest = Math.max(source.width, source.height);
    const scale = longest > maxSide ? maxSide / longest : 1;
    return {
        width: Math.max(1, Math.round(source.width * scale)),
        height: Math.max(1, Math.round(source.height * scale)),
    };
};

/** The picture drawn at `side` and encoded as JPEG at `quality`. */
const encode = (bitmap, side, quality) => {
    const { width, height } = scaledSize(bitmap, side);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);

    return canvas.toDataURL('image/jpeg', quality);
};

/**
 * A picked `File` → a data URL weighing about `TARGET_BYTES`.
 *
 * Throws for a file the browser cannot decode (a HEIC from an iPhone, a PDF the
 * picker let through) and for a picture no step of the ladder could bring under
 * the cap: the dialog shows the reason, and neither is worth storing anyway.
 * `createImageBitmap` applies the EXIF orientation, so a photo taken sideways is
 * not stored sideways.
 */
export const resizeRecipeImage = async (file) => {
    const bitmap = await createImageBitmap(file);

    try {
        let smallest = null;
        for (const side of SIDES) {
            for (const quality of QUALITIES) {
                const dataUrl = encode(bitmap, side, quality);
                const bytes = dataUrlBytes(dataUrl);

                if (bytes <= TARGET_BYTES) return { dataUrl, bytes };
                if (!smallest || bytes < smallest.bytes) {
                    smallest = { dataUrl, bytes };
                }
                // A picture still four times over budget will not be rescued by
                // a lower quality: drop to the next size instead.
                if (bytes > TARGET_BYTES * 4) break;
            }
        }

        // Nothing reached the target: the smallest attempt is still a photo, and
        // worth keeping when it fits the cap.
        if (smallest && smallest.bytes <= MAX_IMAGE_BYTES) return smallest;
        // A picture this detailed has no business in a recipe: the dialog says
        // so rather than storing something the server would refuse.
        throw Object.assign(new Error('the photo is still too heavy'), {
            code: 'too-big',
        });
    } finally {
        bitmap.close?.();
    }
};
