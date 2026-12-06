/**
 * Getting an image under the vision model's context budget.
 *
 * A photo straight from a phone is far bigger than the router's visual encoder
 * can fit: Qwen3-VL turns an image into roughly one token per 28x28 patch, so a
 * full 2048x1536 snapshot is ~4 000 image tokens — more than the vision model's
 * whole context (4 096) — and llama.cpp answers `send_error: request (… tokens)
 * exceeds the available context size`, so the scan fails before the model reads
 * anything. Every image handed to `describeImage` / `visionJson` is therefore
 * downscaled to a bounded size first, which also makes a read cheaper (fewer
 * image tokens is less prefill), and the two calls of a scan still hit the
 * router's prompt cache because the same source bytes always produce the same
 * resized bytes.
 *
 * The resize shells out to **ffmpeg**, already in the api image (the webcam
 * helper and the audio recorder use it): no native dependency. Only `data:`
 * URLs are touched — their bytes are in hand; an http(s) URL is handed to the
 * model untouched. An unreadable image (an unknown format, a missing ffmpeg) is
 * returned unchanged: resizing is an optimisation, never a reason to fail.
 */
import { ChildProcess, spawn } from 'child_process';
import { settings } from '../manager/services/settings';

/** Longest side sent to the model, when no setting/env says otherwise. */
const DEFAULT_MAX_SIDE = 1536;

/**
 * The bounded size, tunable from the settings (`vision.maxImageSide`) or
 * `VISION_IMAGE_MAX_SIDE`. A larger side reads small text better, at the cost of
 * image tokens: 1536 keeps a whole page comfortably inside the vision context
 * (`llm/presets/charlie.ini`).
 */
export function imageMaxSide(): number {
    const fromSettings = Number(settings.vision?.maxImageSide);
    if (Number.isFinite(fromSettings) && fromSettings > 0) {
        return Math.floor(fromSettings);
    }
    const fromEnv = Number(process.env.VISION_IMAGE_MAX_SIDE);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
    return DEFAULT_MAX_SIDE;
}

/** A `data:` URL split into its mime and bytes; undefined for anything else. */
export function parseDataUrl(
    image: string
): { mime: string; bytes: Buffer } | undefined {
    const match = image.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
    return match
        ? { mime: match[1], bytes: Buffer.from(match[2], 'base64') }
        : undefined;
}

/** The `data:` URL of a byte buffer: the shape `image_url` expects. */
export function toDataUrl(mime: string, bytes: Buffer): string {
    return `data:${mime};base64,${bytes.toString('base64')}`;
}

/** True when the longest side is already within the cap (unknown size = false). */
export function withinMaxSide(
    size: { width: number; height: number } | undefined,
    maxSide: number
): boolean {
    return !!size && Math.max(size.width, size.height) <= maxSide;
}

/** The `-vf` filter: fit a `maxSide`-wide box, keep the ratio, never upscale. */
export function scaleFilter(maxSide: number): string {
    return (
        `scale='min(${maxSide},iw)':'min(${maxSide},ih)':` +
        'force_original_aspect_ratio=decrease:force_divisible_by=2'
    );
}

/** The ffmpeg argument list: stdin bytes in, one JPEG frame on stdout. */
export function resizeArgs(maxSide: number): string[] {
    return [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-vf',
        scaleFilter(maxSide),
        '-frames:v',
        '1',
        '-f',
        'mjpeg',
        '-c:v',
        'mjpeg',
        // A document is text, not a photograph: quality 3 keeps glyphs crisp.
        '-q:v',
        '3',
        'pipe:1',
    ];
}

/** Width/height read straight from the header: a resize needs no decode. */
export function imageSize(
    bytes: Buffer
): { width: number; height: number } | undefined {
    return (
        pngSize(bytes) ?? jpegSize(bytes) ?? gifSize(bytes) ?? webpSize(bytes)
    );
}

/** PNG: the 8-byte signature, then the IHDR chunk's width and height. */
function pngSize(b: Buffer): { width: number; height: number } | undefined {
    if (b.length < 24) return undefined;
    if (b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a)
        return undefined;
    if (b.toString('ascii', 12, 16) !== 'IHDR') return undefined;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** GIF: the logical screen descriptor, right after the 6-byte signature. */
function gifSize(b: Buffer): { width: number; height: number } | undefined {
    if (b.length < 10) return undefined;
    const sig = b.toString('ascii', 0, 6);
    if (sig !== 'GIF87a' && sig !== 'GIF89a') return undefined;
    return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
}

/** JPEG: walk the markers to the first SOF, which carries the frame size. */
function jpegSize(b: Buffer): { width: number; height: number } | undefined {
    if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
    let i = 2;
    while (i + 9 < b.length) {
        if (b[i] !== 0xff) {
            i++;
            continue;
        }
        const marker = b[i + 1];
        if (marker === 0xff) {
            i++;
            continue; // fill byte: the marker is the next one
        }
        // Markers with no payload: SOI, TEM, the restart markers.
        if (
            marker === 0xd8 ||
            marker === 0x01 ||
            (marker >= 0xd0 && marker <= 0xd7)
        ) {
            i += 2;
            continue;
        }
        // EOI or the start of the scan: no SOF was seen, so the size is unknown.
        if (marker === 0xd9 || marker === 0xda) return undefined;
        const len = b.readUInt16BE(i + 2);
        // SOF0..SOF15 hold the frame size (C4=DHT, C8=JPG, CC=DAC are not SOF).
        if (
            marker >= 0xc0 &&
            marker <= 0xcf &&
            marker !== 0xc4 &&
            marker !== 0xc8 &&
            marker !== 0xcc
        ) {
            return {
                height: b.readUInt16BE(i + 5),
                width: b.readUInt16BE(i + 7),
            };
        }
        i += 2 + len;
    }
    return undefined;
}

/** WebP: a RIFF container whose payload is VP8 (lossy), VP8L or VP8X. */
function webpSize(b: Buffer): { width: number; height: number } | undefined {
    if (b.length < 30) return undefined;
    if (b.toString('ascii', 0, 4) !== 'RIFF') return undefined;
    if (b.toString('ascii', 8, 12) !== 'WEBP') return undefined;
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') {
        // 4 bytes of flags, then 24-bit (width-1, height-1), little-endian.
        return {
            width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)),
            height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)),
        };
    }
    if (kind === 'VP8 ') {
        // 3 bytes of frame tag + 3 bytes of start code, then 14-bit size.
        return {
            width: b.readUInt16LE(26) & 0x3fff,
            height: b.readUInt16LE(28) & 0x3fff,
        };
    }
    if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return {
            width: 1 + (bits & 0x3fff),
            height: 1 + ((bits >> 14) & 0x3fff),
        };
    }
    return undefined;
}

/**
 * Run ffmpeg with `args`, feeding `input` on stdin, and resolve the bytes it
 * writes to stdout. Undefined on any failure: a missing binary, a bad input, or
 * a stuck decode killed by the timeout.
 */
export function runFfmpeg(
    args: string[],
    input: Buffer,
    timeoutMs = 20_000
): Promise<Buffer | undefined> {
    return new Promise((resolve) => {
        let child: ChildProcess;
        try {
            child = spawn(process.env.FFMPEG_PATH ?? 'ffmpeg', args, {
                windowsHide: true,
            });
        } catch {
            resolve(undefined);
            return;
        }

        const chunks: Buffer[] = [];
        let settled = false;
        const done = (out?: Buffer) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(out);
        };
        const timer = setTimeout(() => {
            child.kill();
            done(undefined);
        }, timeoutMs);

        child.stdout?.on('data', (c: Buffer) => chunks.push(c));
        // ffmpeg may refuse the input before reading it: a broken pipe is benign.
        child.stdin?.on('error', () => {});
        child.on('error', () => done(undefined));
        child.on('close', (code) =>
            done(
                code === 0 && chunks.length
                    ? Buffer.concat(chunks)
                    : undefined
            )
        );
        child.stdin?.end(input);
    });
}

/** The resized bytes (a JPEG), or undefined when ffmpeg could not produce them. */
export function resizeImageBuffer(
    bytes: Buffer,
    maxSide: number
): Promise<Buffer | undefined> {
    return runFfmpeg(resizeArgs(maxSide), bytes);
}

/**
 * The image to send to the model. It is returned untouched when it already fits
 * (judged on the header, so nothing is re-encoded needlessly), when it is not a
 * `data:` URL, or when its size is unknown; otherwise it comes back as a
 * downscaled JPEG. `run` is injectable so the decision can be tested without a
 * binary.
 */
export async function resizeImageForModel(
    image: string,
    maxSide = imageMaxSide(),
    run: (args: string[], input: Buffer) => Promise<Buffer | undefined> =
        runFfmpeg
): Promise<string> {
    const parsed = parseDataUrl(image);
    if (!parsed || !Number.isFinite(maxSide) || maxSide <= 0) return image;

    const size = imageSize(parsed.bytes);
    // Unknown dimensions are never the reason a read failed: leave them alone.
    if (!size || withinMaxSide(size, maxSide)) return image;

    const resized = await run(resizeArgs(maxSide), parsed.bytes);
    return resized?.length ? toDataUrl('image/jpeg', resized) : image;
}


