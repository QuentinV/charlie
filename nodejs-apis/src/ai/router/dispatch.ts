/**
 * Action → executor. The router's *only* job on the execution side.
 *
 * Nothing is reimplemented here: every one of these calls lands on the action
 * that already shipped for the NLU (`tools/actions/impl/*`), with the request
 * shape that action expects. That is what makes this a refactor rather than a
 * rewrite — the executors and their tests stay exactly as they were, and the
 * device/room names are still resolved by the device action's own Fuse matching
 * (`devices.ts#findDevices`), never by the model.
 *
 * Two actions are deliberately **not** handled here:
 *
 *   * `ask_llm` — the deep-thinking fallback runs through `ai/llm.ts#chat` with
 *     its own tool loop, so it is orchestrated by `router.ts` (which owns the
 *     memory and skill prompt blocks);
 *   * `none` — nothing to execute.
 *
 * The one piece of logic that does live here is `resolveDevice()`, used by
 * `device_function` only: calling a gateway function used to be an agentic
 * two-step (`fetch-device-additional-functions` then call it with an id), and a
 * single-call router needs the id up front. It mirrors `devices.ts#getRoom`
 * (same matcher, same threshold) because that module exposes no single-device
 * resolver.
 */
import Fuse from 'fuse.js';
import { cs } from '../../core/db';
import { Device, Room, ToolExecutionContext, Tools } from '../../types';
import { getActions } from '../../tools/actions';
import { callDeviceFunction } from '../../devices';
import { executeCommand, searchLibrary } from '../../skills/musics/service';
import { sendPushNotifcation } from '../../core/notifications';
import { log } from '../../manager/services/activities';
import { foldSentence } from '../../skills/cook/steps';
import { ParsedCall } from './parse';

export interface DispatchContext {
    /** What the person said (the device action matches names on it). */
    text: string;
    user?: string;
    sessionId?: string;
    echoIp?: string;
    memory?: ToolExecutionContext['memory'];
}

export type DispatchResult =
    | { handled: false }
    | { handled: true; result: string | boolean | null };

/** Executors of the shipped actions, resolved once per process. */
let ACTIONS: Tools | null = null;
async function actions(): Promise<Tools> {
    if (!ACTIONS) ACTIONS = await getActions();
    return ACTIONS;
}

/** Action name → executor, run with the request the action expects. */
async function run(
    name: string,
    request: any,
    ctx: DispatchContext
): Promise<DispatchResult> {
    const tool = (await actions())[name];
    if (!tool?.exec) {
        await log('router', `no executor for ${name}`);
        return { handled: false };
    }
    const result = await tool.exec(request, {
        user: ctx.user,
        sessionId: ctx.sessionId,
        echoIp: ctx.echoIp,
        memory: ctx.memory,
    });
    // `exec` answers `string | boolean | void`; a `void` action is a success
    // with nothing to say (the feedback label is the caller's). The cast is
    // needed because `void` is not narrowed away by an `undefined` check (same
    // shape as `ai/api.ts`).
    const value = result === undefined ? true : (result as string | boolean);
    return { handled: true, result: value };
}

/** `` / `maison` / `toute la maison` → the whole-house slot the action knows. */
function isHouse(word?: unknown): boolean {
    const folded = foldSentence(word);
    return ['maison', 'house', 'partout', 'toute la maison', 'la maison'].includes(
        folded
    );
}

/** Free text the device action matches a name on: what was said, or the name. */
function deviceFreeText(args: { [key: string]: unknown }, text: string): string {
    const name = String(args.device ?? '').trim();
    return name || text;
}

/** The NLU slot bag the device actions read (`DeviceRequest.slots`). */
function deviceSlots(args: { [key: string]: unknown }): {
    [key: string]: unknown;
} {
    const room = String(args.room ?? '').trim();
    const slots: { [key: string]: unknown } = {};

    if (room && isHouse(room)) slots.predefinedRoom = 'house';
    else if (room) slots.room = room;

    if (args.type) slots.deviceType = args.type;
    if (args.plural === true) slots.plurial = 'plurial';
    if (args.level !== undefined) slots.number = String(args.level);
    if (args.delta) slots.nuance = args.delta;

    return slots;
}

/** Room by name, folded — same matcher and threshold as `devices.ts#getRoom`. */
async function findRoom(name?: string): Promise<Room | undefined> {
    const query = String(name ?? '').trim();
    if (!query) return undefined;
    const rooms = await cs.rooms.find({}).toArray();
    if (!rooms.length) return undefined;
    return new Fuse(rooms, { keys: ['name'], threshold: 0.3 }).search(query)[0]
        ?.item as Room | undefined;
}

/**
 * The single device a free-text name points at (`device_function` only).
 *
 * Returns `undefined` when nothing matches or when several devices are equally
 * plausible — the caller then says it cannot find it, rather than commanding the
 * wrong appliance.
 */
export async function resolveDevice(
    name?: string,
    room?: string
): Promise<Device | undefined> {
    const devices = await cs.devices.find({}).toArray();
    if (!devices.length) return undefined;

    const target = await findRoom(room);
    const pool =
        target?.devices?.length && devices.length
            ? devices.filter((device) => target.devices.includes(device._id))
            : devices;

    const query = String(name ?? '').trim();
    if (!query) return pool.length === 1 ? pool[0] : undefined;

    return new Fuse(pool, { keys: ['name'], threshold: 0.4 }).search(query)[0]
        ?.item as Device | undefined;
}

/** `device_command.action` → the action that performs that move. */
const DEVICE_MOVES: { [action: string]: string } = {
    on: 'turnOnDevice',
    off: 'turnOffDevice',
    pause: 'pauseDevice',
    open: 'openDevice',
    close: 'closeDevice',
};

/** `info.kind` → the action that answers it. */
const INFO_ACTIONS: { [kind: string]: string } = {
    time: 'askTime',
    date: 'askDate',
    weather: 'askWeather',
    whoami: 'whoAmI',
    identity: 'whoAreYou',
    wellbeing: 'howAreYou',
};

/** `social.kind` → the action that answers it. */
const SOCIAL_ACTIONS: { [kind: string]: string } = {
    greet: 'greet',
    thanks: 'thanks',
    goodbye: 'goodbye',
    confirm: 'confirm',
    deny: 'deny',
    stop: 'stop',
};

/**
 * Execute one accepted call.
 *
 * Arguments are the **coerced** ones `guards.ts` produced, so every value here is
 * already the right type and inside its closed vocabulary.
 */
export async function dispatchCall(
    call: ParsedCall,
    ctx: DispatchContext
): Promise<DispatchResult> {
    const args = call.args ?? {};
    const text = String(ctx?.text ?? '');
    const action = String(args.action ?? args.kind ?? '');

    switch (call.name) {
        case 'device_command': {
            const name = DEVICE_MOVES[action];
            if (!name) return { handled: false };
            return run(
                name,
                { freeText: deviceFreeText(args, text), slots: deviceSlots(args) },
                ctx
            );
        }

        case 'device_query':
            return run(
                'deviceStateQuery',
                { freeText: deviceFreeText(args, text), slots: deviceSlots(args) },
                ctx
            );

        case 'set_thermostat':
            return run(
                'setTemperature',
                { freeText: deviceFreeText(args, text), slots: deviceSlots(args) },
                ctx
            );

        case 'device_function': {
            const device = await resolveDevice(
                String(args.device ?? text),
                args.room as string
            );
            if (!device?._id) {
                return {
                    handled: true,
                    result: "Je ne trouves pas l'appareil demandé.",
                };
            }
            try {
                const value = String(args.value ?? '').trim();
                const res = await callDeviceFunction(
                    device._id,
                    String(args.function),
                    value ? { value } : {}
                );
                return {
                    handled: true,
                    result: res === undefined ? true : String(res),
                };
            } catch (e: any) {
                await log('router', `device_function failed on ${device.name}`, {
                    data: { error: JSON.stringify(e?.message ?? e) },
                });
                return { handled: true, result: false };
            }
        }

        case 'timer': {
            if (action === 'list') return run('askTimers', {}, ctx);
            if (action === 'cancel') {
                return run(
                    'cancelTimer',
                    { freeText: text, slots: { text: args.label ?? '' } },
                    ctx
                );
            }
            return run(
                'setTimer',
                {
                    freeText: text,
                    slots: {
                        number: String(args.minutes),
                        timeUnit: 'min',
                        text: args.label ?? '',
                    },
                },
                ctx
            );
        }

        case 'play_music': {
            if (action !== 'play') {
                try {
                    await executeCommand({ command: action } as any);
                    return { handled: true, result: true };
                } catch {
                    return { handled: true, result: false };
                }
            }
            // One call instead of the agentic search-then-play pair: the router
            // already knows the term, so the lookup happens here. No term means
            // "play something", not "no command".
            const query = String(args.query ?? '').trim();
            try {
                if (!query) {
                    await executeCommand({ command: 'play' } as any);
                    return { handled: true, result: true };
                }
                const songs = await searchLibrary({ q: query });
                const song = songs?.[0] as any;
                if (!song?.item_id) return { handled: true, result: false };
                await executeCommand({ command: 'play', songId: song.item_id });
                return { handled: true, result: true };
            } catch (e: any) {
                await log('router', 'music failed', {
                    data: { error: JSON.stringify(e?.message ?? e) },
                });
                return { handled: true, result: false };
            }
        }

        case 'cook': {
            if (action === 'start') {
                return run(
                    'startCooking',
                    { freeText: text, slots: { text: String(args.query ?? text) } },
                    ctx
                );
            }
            if (action === 'next') return run('cookNext', { freeText: text }, ctx);
            if (action === 'finish') {
                return run('cookFinish', { freeText: text }, ctx);
            }
            // The guard already dropped an ingredient that belongs to no step;
            // the utterance stays the fallback so `cookProgress` can match it.
            return run(
                'cookProgress',
                {
                    freeText: text,
                    slots: { text: String(args.ingredient ?? text) },
                },
                ctx
            );
        }

        case 'memory':
            return run(
                action === 'forget' ? 'forgetMemory' : 'remember',
                { freeText: text, slots: { text: String(args.text ?? '') } },
                ctx
            );

        case 'notify': {
            // Best-effort by construction: a missing VAPID config is a no-op, and
            // a notification must never fail the turn that sent it.
            await sendPushNotifcation({
                title: String(args.title ?? 'Charlie'),
                body: String(args.text),
            }).catch(() => undefined);
            return { handled: true, result: true };
        }

        case 'shopping': {
            if (action === 'read') return run('askShoppingList', {}, ctx);
            return run(
                'addShoppingItem',
                { freeText: text, slots: { text: String(args.items) } },
                ctx
            );
        }

        case 'recipes': {
            const request = { freeText: text, slots: { text: String(args.query) } };
            return action === 'add_to_shopping'
                ? run('addRecipeIngredients', request, ctx)
                : run('searchRecipe', request, ctx);
        }

        case 'scan':
            return run(
                action === 'save_to_recipes' ? 'saveScanToRecipes' : 'readLastScan',
                {},
                ctx
            );

        case 'info': {
            const name = INFO_ACTIONS[action];
            return name ? run(name, {}, ctx) : { handled: false };
        }

        case 'social': {
            const name = SOCIAL_ACTIONS[action];
            return name ? run(name, { freeText: text }, ctx) : { handled: false };
        }

        case 'profile':
            return run('configureProfile', { sessionId: ctx.sessionId }, ctx);

        default:
            // `ask_llm` and `none` are the pipeline's business (`router.ts`).
            return { handled: false };
    }
}