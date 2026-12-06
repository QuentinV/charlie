import { createHash } from 'crypto';
import { cs } from '../../core/db';
import { logEcho } from '../logs';
import {
    UiBundle,
    UiBundleIssue,
    sealBundle,
    stableStringify,
    validateBundle,
} from './schema';

/**
 * Storage for the per-device screen bundles.
 *
 * One document per device, keyed by its canonical MAC (`echo_ui` collection).
 * The document keeps the current bundle plus the previous one so a bad publish
 * can be rolled back without recompiling, and so the device can keep serving
 * its cached copy while a new revision is fetched.
 *
 * The document is the transport unit: `GET /echo/:id/ui` returns the bundle
 * exactly as stored, with its `hash` as the ETag. Nothing here talks to a
 * device — publishing only writes, the device pulls.
 */

export interface UiDocument {
    mac: string;
    rev: number;
    hash: string;
    bundle: UiBundle;
    updatedAt: Date;
    /** Previous revision, kept for rollback and for ETag-based 304s. */
    previous?: {
        rev: number;
        hash: string;
        bundle: UiBundle;
        updatedAt: Date;
    };
}

export interface UiRevision {
    rev: number;
    hash: string;
    updatedAt: Date;
}

export interface UiPublishResult {
    ok: boolean;
    rev?: number;
    hash?: string;
    issues?: UiBundleIssue[];
}

/** Canonical storage key: the MAC as the device reports it. */
function key(mac: string): string {
    return String(mac ?? '')
        .trim()
        .toLowerCase();
}

/**
 * Hash of the *content* of a bundle, ignoring the fields the store owns (`rev`,
 * `generatedAt`, `hash`). Two publishes that only differ by those are the same
 * UI, so the revision must not move and the device must not re-download.
 */
function contentHash(bundle: UiBundle): string {
    const { rev: _rev, generatedAt: _generatedAt, hash: _hash, ...content } =
        bundle as UiBundle;
    return createHash('sha256').update(stableStringify(content)).digest('hex');
}

/**
 * First revision of a document, seeded from the clock.
 *
 * The device compares revisions for **equality** (`echo_screen_fetch.cpp`,
 * `poll_revision`), so a document whose revision restarted at 1 after its store
 * was cleared would leave a panel holding a cached bundle from the earlier
 * epoch stuck on an equal-but-older revision - silently, and for good. Seconds
 * fit the firmware's `uint32_t` and only ever move up, so a fresh document can
 * never collide with something a device already has.
 */
function baseRev(now = Date.now()): number {
    return Math.max(1, Math.floor(now / 1000));
}

/** The next revision of a document: above its current one, and above anything
 * a device may have cached from an earlier store. */
function nextRev(current?: { rev?: number } | null): number {
    return Math.max((current?.rev ?? 0) + 1, baseRev());
}

/** Current revision metadata, or `null` when the device has no bundle yet. */
export async function getUiRevision(mac: string): Promise<UiRevision | null> {
    const doc = await cs.echoUi.findOne(
        { mac: key(mac) },
        { projection: { rev: 1, hash: 1, updatedAt: 1, _id: 0 } }
    );
    if (!doc) {
        return null;
    }
    return { rev: doc.rev, hash: doc.hash, updatedAt: doc.updatedAt };
}

/** Current bundle, or `null` when the device has none. */
export async function getUiBundle(mac: string): Promise<UiDocument | null> {
    const doc = await cs.echoUi.findOne({ mac: key(mac) });
    if (!doc) {
        return null;
    }
    return doc as UiDocument;
}

/**
 * Store a new bundle for a device.
 *
 * The bundle is validated (schema + cross-references + hash) and re-sealed so
 * the caller cannot publish a stale `hash`. The revision is bumped from the
 * stored document, so two concurrent publishes cannot collide on the same rev.
 * An unchanged bundle is not re-stored: publishing the same content twice keeps
 * the revision, so a device that already has it never re-downloads.
 */
export async function publishUiBundle(
    mac: string,
    input: unknown
): Promise<UiPublishResult> {
    const sealed = sealBundle(input as Omit<UiBundle, 'hash'>);
    const validation = validateBundle(sealed);
    if (!validation.ok) {
        return { ok: false, issues: validation.issues };
    }

    const bundle = validation.bundle as UiBundle;
    const current = await getUiBundle(mac);

    if (current && contentHash(current.bundle) === contentHash(bundle)) {
        return { ok: true, rev: current.rev, hash: current.hash };
    }

    const rev = nextRev(current);
    const updatedAt = new Date();
    const document: UiDocument = {
        mac: key(mac),
        rev,
        hash: bundle.hash,
        bundle: bundle,
        updatedAt,
        ...(current
            ? {
                  previous: {
                      rev: current.rev,
                      hash: current.hash,
                      bundle: current.bundle,
                      updatedAt: current.updatedAt,
                  },
              }
            : {}),
    };

    // The stored bundle carries the bumped rev and timestamp, so it is re-sealed
    // and its hash follows the content the device will actually download.
    document.bundle = sealBundle({
        ...bundle,
        rev,
        generatedAt: updatedAt.toISOString(),
    } as Omit<UiBundle, 'hash'>);
    document.hash = document.bundle.hash;

    await cs.echoUi.updateOne(
        { mac: document.mac },
        { $set: document },
        { upsert: true }
    );
    logEcho('', `[ui] bundle published for ${document.mac} rev ${rev}`);
    return { ok: true, rev, hash: document.hash };
}

/**
 * Move a device's revision without changing its UI.
 *
 * A device compares revisions, so moving the stamp is what makes a panel that
 * is stuck on an equal (but older) revision download again: the content is
 * untouched, only the stamp - and the hash/ETag that carry it - move.
 * `POST /echo/:id/ui/refresh` is the gesture, and the caller wakes the device
 * with `uiReload` so it re-fetches at once instead of on its next poll.
 *
 * `_id` is never `$set` back: Mongo refuses to modify it.
 */
export async function bumpUiRevision(mac: string): Promise<UiRevision | null> {
    const current = (await getUiBundle(mac)) as
        | (UiDocument & { _id?: unknown })
        | null;
    if (!current) {
        return null;
    }
    const { _id, ...fields } = current;

    const rev = nextRev(current);
    const updatedAt = new Date();
    const document: UiDocument = {
        ...fields,
        rev,
        bundle: sealBundle({
            ...current.bundle,
            rev,
            generatedAt: updatedAt.toISOString(),
        } as Omit<UiBundle, 'hash'>),
        updatedAt,
    };
    document.hash = document.bundle.hash;

    await cs.echoUi.updateOne({ mac: document.mac }, { $set: document });
    logEcho('', `[ui] bundle re-stamped for ${document.mac} rev ${rev}`);
    return { rev, hash: document.hash, updatedAt };
}

/** Roll back to the previous revision. Returns the restored revision. */
export async function rollbackUiBundle(mac: string): Promise<UiRevision | null> {
    const current = await getUiBundle(mac);
    if (!current?.previous) {
        return null;
    }
    const rev = nextRev(current);
    const updatedAt = new Date();
    const restored: UiDocument = {
        mac: current.mac,
        rev,
        hash: current.previous.hash,
        bundle: current.previous.bundle,
        updatedAt,
        previous: {
            rev: current.rev,
            hash: current.hash,
            bundle: current.bundle,
            updatedAt: current.updatedAt,
        },
    };

    /* Re-sealed, not served as-is: `/ui/rev` reports `document.rev`, while the
     * device renders the bundle's own `rev`. A restored bundle that kept the old
     * stamp would therefore look like a new revision on every poll - a download
     * loop - so the bundle and the document must agree. */
    restored.bundle = sealBundle({
        ...restored.bundle,
        rev,
        generatedAt: updatedAt.toISOString(),
    } as Omit<UiBundle, 'hash'>);
    restored.hash = restored.bundle.hash;

    await cs.echoUi.updateOne({ mac: restored.mac }, { $set: restored });
    logEcho('', `[ui] bundle rolled back for ${restored.mac} rev ${rev}`);
    return {
        rev: restored.rev,
        hash: restored.hash,
        updatedAt: restored.updatedAt,
    };
}

/** Forget a device's bundle (a device that was removed from the house). */
export async function clearUiBundle(mac: string): Promise<void> {
    await cs.echoUi.deleteOne({ mac: key(mac) });
}
