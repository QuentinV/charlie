/**
 * Build and publish the Echo-Cook bundle of one device.
 *
 * Publishing is the only way to change what a panel shows: the device pulls
 * `/ui/rev`, downloads the bundle when the hash moved and swaps its defaults.
 * So every "enter cooking mode", "next step by voice" and "finish" ends here.
 *
 * The notifier is injected (`setUiNotifier`) instead of imported: `listen.ts`
 * already imports the AI flow, which imports the voice tools, which import this
 * module — a static import back into `listen.ts` would be a require cycle. Boot
 * wires the real sender (`echo/ui/notify.ts`) once.
 */
import { RecipeRecord } from '../../types';
import { listRecipes } from '../../skills/recipes';
import { logEcho } from '../logs';
import { COOK_MAX_RECIPES, COOK_TEMPLATE } from '../ui/templates';
import { CookRecipeCard } from '../ui/templates/cook';
import { publishUiBundle, UiPublishResult } from '../ui/store';
import { activeRecipe, buildRecap, getSession, sessionKey } from './session';

/** Sent right after a successful publish so an idle device picks it up at once. */
let notifier: ((mac: string) => boolean | void) | undefined;

/** Install the transport that tells a device a new revision exists. */
export function setUiNotifier(fn?: (mac: string) => boolean | void): void {
    notifier = fn;
}

function card(record: RecipeRecord): CookRecipeCard {
    return {
        id: record._id,
        title: record.recipe?.title ?? record.summary ?? 'Recette',
        summary: record.summary,
    };
}

/**
 * Publish the kitchen UI of `mac`.
 *
 * The library read is best-effort: a Mongo hiccup must not leave the panel
 * without a UI, so the last known state (a session, a recap) still renders with
 * an empty library.
 */
export async function publishCookUi(
    mac?: string | null
): Promise<UiPublishResult> {
    const key = sessionKey(mac);
    if (!key) {
        return { ok: false };
    }

    let recipes: RecipeRecord[] = [];
    try {
        recipes = await listRecipes({ limit: COOK_MAX_RECIPES });
    } catch (e: any) {
        logEcho('', `[cook] library read failed: ${e?.message ?? e}`);
    }

    const session = getSession(key);
    const recap = session?.finishedAt ? buildRecap(session) : undefined;
    const recipe = recap ? undefined : activeRecipe(session);

    try {
        const bundle = COOK_TEMPLATE.render({
            recipes: recipes.map(card),
            active: recipe,
            stepIndex: session?.stepIndex,
            recap,
            /* ECHO_UI_PROBE=1 publishes the tap probe as the main panel's default
             * page: a diagnostic for a panel whose touches land elsewhere. */
            probe: process.env.ECHO_UI_PROBE === '1',
        });
        const result = await publishUiBundle(key, bundle);
        if (result.ok) {
            // `notifyUiReload` answers false when the device is not on the
            // socket: without that bit the fast path looks identical to a missed
            // one, and the device would only pick the revision up on its poll.
            const notified = notifier ? notifier(key) : undefined;
            logEcho(
                '',
                `[cook] ui published for ${key} rev ${result.rev}${
                    recap ? ' (recap)' : recipe ? ` (step ${(session?.stepIndex ?? 0) + 1})` : ''
                }${notified === false ? ' (no uiReload: device not connected)' : ''}`
            );
        } else {
            logEcho(
                '',
                `[cook] bundle refused: ${(result.issues ?? [])
                    .map((issue) => `${issue.path}: ${issue.message}`)
                    .join('; ')}`
            );
        }
        return result;
    } catch (e: any) {
        logEcho('', `[cook] template failed: ${e?.message ?? e}`);
        return { ok: false };
    }
}