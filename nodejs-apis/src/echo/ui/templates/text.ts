/**
 * Text hygiene for the screen templates.
 *
 * A bundle is authored in HTML here but rendered by the ESP32 with the
 * firmware's own DejaVu Latin-1 subset. Three things must therefore be true of
 * every string baked into a page:
 *
 *   * every glyph exists in the font — anything outside Latin-1 renders as a
 *     box on the panel;
 *   * no `{{path}}` survives by accident — the device would treat a recipe step
 *     containing braces as a variable reference;
 *   * the value is HTML-escaped — the compiler runs cheerio over the markup, so
 *     `M&M's <fines>` must not become markup (and `"` must not end an attribute).
 *
 * Everything here is pure and unit-tested (`text.test.ts`); `cook.ts` is the
 * only caller.
 */

/** Characters outside Latin-1 that have an obvious printable replacement. */
const SUBSTITUTIONS: { [char: string]: string } = {
    '\u2018': "'",
    '\u2019': "'",
    '\u201A': "'",
    '\u201B': "'",
    '\u201C': '"',
    '\u201D': '"',
    '\u201E': '"',
    '\u201F': '"',
    '\u2012': '-',
    '\u2013': '-',
    '\u2014': '-',
    '\u2015': '-',
    '\u2026': '...',
    '\u2022': '-',
    '\u00A0': ' ',
    '\u0153': 'oe',
    '\u0152': 'Oe',
    '\u00E6': 'ae',
    '\u00C6': 'Ae',
    '\u00F8': 'o',
    '\u00D8': 'O',
    '\u00DF': 'ss',
    '\u0142': 'l',
    '\u0141': 'L',
    '\u0111': 'd',
    '\u0110': 'D',
    '\u0131': 'i',
    '\u0130': 'I',
    '\u015F': 's',
    '\u015E': 'S',
    '\u011F': 'g',
    '\u011E': 'G',
    '\u00D7': 'x',
    '\u00F7': '/',
};

/**
 * Latin-1 only, single line, no control characters.
 *
 * Accented Latin-1 letters (`é`, `à`, `ç`, `°`) are kept — the bundled fonts
 * have them. Anything else is transliterated when it has an ASCII form
 * (`’` → `'`, `œ` → `oe`, `–` → `-`) and replaced by `?` otherwise.
 */
export function latin1Safe(input: unknown): string {
    let out = '';
    for (const char of String(input ?? '')) {
        const code = char.codePointAt(0) ?? 0;
        if (code === 9 || code === 10 || code === 13) {
            out += ' ';
            continue;
        }
        if (code < 0x20 || code === 0x7f) {
            continue;
        }
        const mapped = SUBSTITUTIONS[char];
        if (mapped !== undefined) {
            out += mapped;
            continue;
        }
        if (code <= 0xff) {
            out += char;
            continue;
        }
        // Last resort: strip combining marks so `ū` becomes `u`, `ñ` stays (it
        // is Latin-1), `①` becomes `?`.
        const folded = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (folded && folded !== char && /^[\x20-\x7E]+$/.test(folded)) {
            out += folded;
            continue;
        }
        out += '?';
    }
    return out;
}

/** Collapse whitespace, transliterate and clip to `maxLength` characters. */
export function cleanText(value: unknown, maxLength = 400): string {
    const collapsed = latin1Safe(value).replace(/\s+/g, ' ').trim();
    return clip(collapsed, maxLength);
}

/** `value` clipped to `maxLength` characters, with a plain `...` suffix. */
export function clip(value: string, maxLength: number): string {
    if (maxLength <= 0 || value.length <= maxLength) {
        return value;
    }
    const keep = Math.max(0, maxLength - 3);
    return `${value.slice(0, keep).trimEnd()}...`;
}

/** `&`, `<`, `>` and `"` escaped for an HTML text node or attribute value. */
export function escapeHtml(value: string): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Disarm the device's `{{path}}` template syntax.
 *
 * The compiler turns `{{a.b}}` into a variable reference; text that merely
 * contains braces (a recipe note, a brand name) must stay literal. A space
 * between the braces is enough for the device to render them as text.
 */
export function templateSafe(value: string): string {
    return String(value ?? '')
        .replace(/\{\{/g, '{ {')
        .replace(/\}\}/g, '} }');
}

/** Clean, disarm and escape one value for use in markup. The usual entry point. */
export function bake(value: unknown, maxLength = 400): string {
    return escapeHtml(templateSafe(cleanText(value, maxLength)));
}

/** Ids that may appear in an action's params (`sourceKey`, recipe id, slug). */
export function isSafeId(value: unknown): boolean {
    return /^[A-Za-z0-9_.:-]{1,48}$/.test(String(value ?? ''));
}