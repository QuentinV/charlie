/**
 * Registry of the screen templates Charlie can publish to an Echo.
 *
 * A template is a pure function from its input to a sealed `ui.bundle/1`; the
 * device has no idea which one it is running. Adding one here is what makes it
 * addressable by name (the publisher, a REST route or a test can pick it).
 */
import { UiBundle } from '../schema';
import { CookTemplateInput, COOK_TEMPLATE_ID, renderCookBundle } from './cook';

export interface UiTemplate<TInput = unknown> {
    /** Stable key (`echo-cook`), also used in logs. */
    id: string;
    /** Human name, shown by a future template picker. */
    label: string;
    render(input: TInput): UiBundle;
}

export const COOK_TEMPLATE: UiTemplate<CookTemplateInput> = {
    id: COOK_TEMPLATE_ID,
    label: 'Echo-Cook (cuisine)',
    render: renderCookBundle,
};

export const UI_TEMPLATES: { [id: string]: UiTemplate<any> } = {
    [COOK_TEMPLATE.id]: COOK_TEMPLATE,
};

/** Look a template up by name; `undefined` when it does not exist. */
export function findTemplate(id: string): UiTemplate<any> | undefined {
    return UI_TEMPLATES[String(id ?? '').trim()];
}

export * from './cook';
export * from './text';