/**
 * Parser for FunctionGemma's function-call dialect.
 *
 * The model does **not** answer with JSON, and llama.cpp has no native handler
 * for it (the native formats are Llama 3.x, Hermes, Functionary, Qwen 2.5,
 * Mistral Nemo, Firefunction, Command-R, DeepSeek and GPT-OSS/Harmony;
 * FunctionGemma falls back to the Generic handler). Its chat template emits and
 * expects this syntax, rendered by `llama-server --jinja`:
 *
 *     <start_function_call>call:timer{action:<escape>start<escape>,minutes:8}<end_function_call>
 *     <start_function_call>call:device_command{action:<escape>off<escape>,room:<escape>la cuisine<escape>}<end_function_call>
 *
 * So the answer is read from `content` (never from `tool_calls`) and parsed
 * here: an `<escape>`-delimited string is opaque (it may contain commas,
 * braces, colons and quotes), a bare token is a number or a boolean, and one
 * turn may carry several calls in a row — "mets un minuteur de 10 minutes et
 * baisse la lumière" is two intents, executed in the order the model emitted
 * them.
 *
 * Everything here is pure and unit-tested (`parse.test.ts`).
 */

/** Special tokens of the dialect. */
export const CALL_START = '<start_function_call>';
export const CALL_END = '<end_function_call>';
const ESCAPE = '<escape>';
/** Marker between `CALL_START` and the action name. */
const CALL_PREFIX = 'call:';

export interface ParsedCall {
    name: string;
    args: { [key: string]: unknown };
}

export interface ParseResult {
    calls: ParsedCall[];
    /**
     * Calls the parser threw away: an unreadable name, or a call whose braces
     * never close (the model was cut by `max_tokens`). The caller logs this — a
     * silently dropped call is a turn that did nothing.
     */
    dropped: number;
}

/** Valid action name (a colon allows the namespaced form the model sometimes emits). */
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;

/**
 * Read every function call of an answer.
 *
 * Tolerant by design: text around the calls is ignored (the model sometimes adds
 * a sentence first), an unparsable or truncated call is counted in `dropped`
 * instead of aborting the whole answer, and a call with no argument block
 * (`call:none`) yields empty args.
 */
export function parseFunctionCalls(content: unknown): ParseResult {
    const raw = typeof content === 'string' ? content : '';
    const calls: ParsedCall[] = [];
    let dropped = 0;
    let cursor = 0;

    while (cursor < raw.length) {
        const start = raw.indexOf(CALL_START, cursor);
        if (start < 0) break;

        let nameStart = start + CALL_START.length;
        // Skip whitespace, then the optional `call:` marker (some templates and
        // hand-written examples omit it).
        while (nameStart < raw.length && /\s/.test(raw[nameStart])) nameStart++;
        if (raw.startsWith(CALL_PREFIX, nameStart)) {
            nameStart += CALL_PREFIX.length;
        }

        const brace = raw.indexOf('{', nameStart);
        const end = raw.indexOf(CALL_END, nameStart);

        // No argument block: `call:none` (or a call cut before its `{`).
        if (brace < 0 || (end >= 0 && end < brace)) {
            const name = readName(raw.slice(nameStart, end >= 0 ? end : raw.length));
            if (name && end >= 0) {
                calls.push({ name, args: {} });
                cursor = end + CALL_END.length;
            } else {
                dropped++;
                cursor = end >= 0 ? end + CALL_END.length : raw.length;
            }
            continue;
        }

        const name = readName(raw.slice(nameStart, brace));
        const block = scanBraces(raw, brace);
        if (!name) {
            dropped++;
            cursor = block.closed ? block.end : raw.length;
            if (!block.closed) break;
            continue;
        }
        if (!block.closed) {
            // Truncated by `max_tokens`: the tail of the answer is not a call.
            dropped++;
            break;
        }

        // A call with no parameters renders `{}` — an empty map is a legitimate
        // answer (`none`, `profile`), not a parse failure.
        const args = parseObject(block.body) ?? {};
        calls.push({ name, args });
        cursor = block.end;
    }

    return { calls, dropped };
}

/** Trimmed, validated action name (quotes and stray escapes removed). */
function readName(raw: string): string | undefined {
    const clean = unescape(raw)
        .trim()
        .replace(/^["']|["']$/g, '');
    return NAME_RE.test(clean) ? clean : undefined;
}

/**
 * Scan a `{…}` (or `[…]`) block from its opening bracket, treating
 * `<escape>…<escape>` spans as opaque — a spoken device name may contain `}`,
 * `,` or `:`.
 */
function scanBraces(
    raw: string,
    start: number
): { body: string; end: number; closed: boolean } {
    let depth = 0;
    let index = start;

    while (index < raw.length) {
        if (raw.startsWith(ESCAPE, index)) {
            const close = raw.indexOf(ESCAPE, index + ESCAPE.length);
            if (close < 0) {
                return { body: raw.slice(start + 1), end: raw.length, closed: false };
            }
            index = close + ESCAPE.length;
            continue;
        }
        const char = raw[index];
        if (char === '{' || char === '[') {
            depth++;
        } else if (char === '}' || char === ']') {
            depth--;
            if (depth === 0) {
                return {
                    body: raw.slice(start + 1, index),
                    end: index + 1,
                    closed: true,
                };
            }
        }
        index++;
    }

    return { body: raw.slice(start + 1), end: raw.length, closed: false };
}

/** `key:value,…` → object. `undefined` when the block holds no pair at all. */
function parseObject(body: string): { [key: string]: unknown } | undefined {
    const out: { [key: string]: unknown } = {};
    let found = false;

    for (const chunk of splitTopLevel(body, ',')) {
        if (!chunk.trim()) continue;
        const pair = splitTopLevel(chunk, ':');
        if (pair.length < 2) continue;
        const key = unescape(pair[0])
            .trim()
            .replace(/^["']|["']$/g, '');
        if (!key) continue;
        // A value may itself contain a colon (`sauce: tomate`), so everything
        // after the first separator belongs to it.
        out[key] = parseValue(pair.slice(1).join(':'));
        found = true;
    }

    return found ? out : undefined;
}

/** One value: escaped string, nested object/array, boolean, number or bare word. */
function parseValue(raw: string): unknown {
    const value = raw.trim();
    if (!value) return '';

    if (value.startsWith(ESCAPE)) {
        return unescape(value).trim();
    }
    if (value.startsWith('{')) {
        const inner = scanBraces(value, 0);
        return parseObject(inner.body) ?? {};
    }
    if (value.startsWith('[')) {
        const close = value.lastIndexOf(']');
        const inner = close > 0 ? value.slice(1, close) : value.slice(1);
        return splitTopLevel(inner, ',')
            .filter((item) => item.trim())
            .map(parseValue);
    }
    if (value === 'true' || value === 'True') return true;
    if (value === 'false' || value === 'False') return false;

    if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);

    return unescape(value).replace(/^["']|["']$/g, '');
}

/**
 * Split on `separator`, at depth 0 only: a separator inside `<escape>…<escape>`,
 * a nested object or an array does not split.
 */
function splitTopLevel(raw: string, separator: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    let index = 0;

    while (index < raw.length) {
        if (raw.startsWith(ESCAPE, index)) {
            const close = raw.indexOf(ESCAPE, index + ESCAPE.length);
            const end = close < 0 ? raw.length : close + ESCAPE.length;
            current += raw.slice(index, end);
            index = end;
            continue;
        }
        const char = raw[index];
        if (char === '{' || char === '[') {
            depth++;
        } else if (char === '}' || char === ']') {
            depth = Math.max(0, depth - 1);
        }
        if (char === separator && depth === 0) {
            parts.push(current);
            current = '';
        } else {
            current += char;
        }
        index++;
    }

    parts.push(current);
    return parts;
}

/**
 * Replace `<escape>text<escape>` by `text`, and drop a lone trailing `<escape>`
 * (a value cut by `max_tokens`). Text outside any marker is kept verbatim.
 */
export function unescape(raw: unknown): string {
    const source = typeof raw === 'string' ? raw : String(raw ?? '');
    if (!source.includes(ESCAPE)) return source;

    const out: string[] = [];
    let cursor = 0;

    while (cursor < source.length) {
        const open = source.indexOf(ESCAPE, cursor);
        if (open < 0) {
            out.push(source.slice(cursor));
            break;
        }
        out.push(source.slice(cursor, open));
        const close = source.indexOf(ESCAPE, open + ESCAPE.length);
        if (close < 0) {
            out.push(source.slice(open + ESCAPE.length));
            break;
        }
        out.push(source.slice(open + ESCAPE.length, close));
        cursor = close + ESCAPE.length;
    }

    return out.join('');
}