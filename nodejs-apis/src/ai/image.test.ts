/**
 * Bounding an image to the vision model's context: the header readers (no
 * decode), the filter and arguments handed to ffmpeg, and the decision
 * `resizeImageForModel` makes — resize only what is measurably too big, never
 * touch what already fits or what cannot be read. No image library and no real
 * ffmpeg: the runner is injected, so the suite stays pure.
 */
import { settings } from '../manager/services/settings';
import {
    imageMaxSide,
    imageSize,
    parseDataUrl,
    resizeArgs,
    resizeImageForModel,
    scaleFilter,
    toDataUrl,
    withinMaxSide,
} from './image';

/** A PNG header (signature + IHDR): exactly what `imageSize` reads. */
function png(width: number, height: number): Buffer {
    const b = Buffer.alloc(24);
    b.writeUInt32BE(0x89504e47, 0);
    b.writeUInt32BE(0x0d0a1a0a, 4);
    b.write('IHDR', 12, 'ascii');
    b.writeUInt32BE(width, 16);
    b.writeUInt32BE(height, 20);
    return b;
}

/** A JPEG with an (empty) APP0, then a SOF0 carrying the frame size. */
function jpeg(width: number, height: number): Buffer {
    return Buffer.from([
        0xff, 0xd8, // SOI
        0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 (empty)
        0xff, 0xc0, 0x00, 0x11, 0x08, // SOF0: length 17, precision 8
        (height >> 8) & 0xff,
        height & 0xff,
        (width >> 8) & 0xff,
        width & 0xff,
        0x03,
    ]);
}

function gif(width: number, height: number): Buffer {
    const b = Buffer.alloc(10);
    b.write('GIF89a', 0, 'ascii');
    b.writeUInt16LE(width, 6);
    b.writeUInt16LE(height, 8);
    return b;
}

/** A WebP inside a RIFF container, VP8X variant. */
function webp(width: number, height: number): Buffer {
    const b = Buffer.alloc(30);
    b.write('RIFF', 0, 'ascii');
    b.write('WEBP', 8, 'ascii');
    b.write('VP8X', 12, 'ascii');
    const w = width - 1;
    const h = height - 1;
    b[24] = w & 0xff;
    b[25] = (w >> 8) & 0xff;
    b[26] = (w >> 16) & 0xff;
    b[27] = h & 0xff;
    b[28] = (h >> 8) & 0xff;
    b[29] = (h >> 16) & 0xff;
    return b;
}

const dataUrl = (bytes: Buffer, mime = 'image/png') => toDataUrl(mime, bytes);
describe('imageSize', () => {
    test('reads the frame size out of each accepted format', () => {
        expect(imageSize(png(4000, 3000))).toEqual({
            width: 4000,
            height: 3000,
        });
        expect(imageSize(jpeg(1600, 1200))).toEqual({
            width: 1600,
            height: 1200,
        });
        expect(imageSize(gif(320, 240))).toEqual({ width: 320, height: 240 });
        expect(imageSize(webp(1920, 1080))).toEqual({
            width: 1920,
            height: 1080,
        });
    });

    test('is undefined for anything it does not recognize', () => {
        expect(imageSize(Buffer.from('un jpeg de test'))).toBeUndefined();
        expect(imageSize(Buffer.alloc(0))).toBeUndefined();
    });
});

describe('data URLs', () => {
    test('round-trip a payload', () => {
        const bytes = jpeg(10, 10);
        expect(parseDataUrl(dataUrl(bytes))).toEqual({
            mime: 'image/png',
            bytes,
        });
    });

    test('ignore an http URL and a payload that is not base64 data', () => {
        expect(parseDataUrl('http://cam/a.jpg')).toBeUndefined();
        expect(parseDataUrl('data:image/png;base64,')).toBeUndefined();
    });
});

describe('imageMaxSide', () => {
    test('defaults to 1536, then reads the setting and the env', () => {
        (settings as any).vision = undefined;
        delete process.env.VISION_IMAGE_MAX_SIDE;
        expect(imageMaxSide()).toBe(1536);

        (settings as any).vision = { maxImageSide: 2048 };
        expect(imageMaxSide()).toBe(2048);

        (settings as any).vision = undefined;
        process.env.VISION_IMAGE_MAX_SIDE = '1024';
        expect(imageMaxSide()).toBe(1024);

        delete process.env.VISION_IMAGE_MAX_SIDE;
    });
});

describe('ffmpeg arguments', () => {
    test('fit a maxSide box, keep the ratio, never upscale', () => {
        const filter = scaleFilter(1536);
        expect(filter).toContain('min(1536,iw)');
        expect(filter).toContain('min(1536,ih)');
        expect(filter).toContain('force_original_aspect_ratio=decrease');
    });

    test('read stdin and write one JPEG frame on stdout', () => {
        const args = resizeArgs(1536);
        expect(args).toContain('pipe:0');
        expect(args).toContain('pipe:1');
        expect(args[args.indexOf('-f') + 1]).toBe('mjpeg');
        expect(args).toContain(scaleFilter(1536));
    });
});

describe('withinMaxSide', () => {
    test('is true only when the longest side fits', () => {
        expect(withinMaxSide({ width: 800, height: 600 }, 1536)).toBe(true);
        expect(withinMaxSide({ width: 4000, height: 3000 }, 1536)).toBe(false);
        expect(withinMaxSide(undefined, 1536)).toBe(false);
    });
});

describe('resizeImageForModel', () => {
    const RESIZED = Buffer.from('resized-jpeg-bytes');

    test('leaves an http URL and a small image alone, and runs nothing', async () => {
        const run = jest.fn();

        expect(await resizeImageForModel('http://cam/a.jpg', 1536, run)).toBe(
            'http://cam/a.jpg'
        );

        const small = dataUrl(png(800, 600));
        expect(await resizeImageForModel(small, 1536, run)).toBe(small);
        expect(run).not.toHaveBeenCalled();
    });

    test('leaves an unreadable image alone (no size = no guess)', async () => {
        const run = jest.fn();
        const unknown = dataUrl(Buffer.from('not an image'));

        expect(await resizeImageForModel(unknown, 1536, run)).toBe(unknown);
        expect(run).not.toHaveBeenCalled();
    });

    test('downscales an oversized image into a JPEG data URL', async () => {
        const run = jest.fn().mockResolvedValue(RESIZED);

        const result = await resizeImageForModel(
            dataUrl(png(4000, 3000)),
            1536,
            run
        );

        expect(run).toHaveBeenCalledWith(resizeArgs(1536), png(4000, 3000));
        expect(result).toBe(toDataUrl('image/jpeg', RESIZED));
    });

    test('keeps the original when ffmpeg produced nothing', async () => {
        const run = jest.fn().mockResolvedValue(undefined);
        const big = dataUrl(png(4000, 3000));

        expect(await resizeImageForModel(big, 1536, run)).toBe(big);
    });
});


