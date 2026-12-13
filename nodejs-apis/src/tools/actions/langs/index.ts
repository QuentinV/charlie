import Polyglot from 'node-polyglot';
import fr from './fr.json';

const polyglot = new Polyglot({ phrases: fr });

export function t(key: string, params?: object) {
    return polyglot.t(key, params);
}

/**
 * One phrasing of a family, at random (`answers.done.1` … `answers.done.10`).
 *
 * The number of phrasings is read **from the file**, so adding a sentence needs no
 * code change, and no count can drift out of date. An unknown family is a
 * *programming* error and throws: polyglot answers a missing key with the key
 * itself, which would have the assistant say "answers.done.7" out loud.
 */
export function pick(key: string): string {
    const family = key
        .split('.')
        .reduce<any>((node, part) => node?.[part], fr);
    const variants = Object.keys(family ?? {});
    if (!variants.length) {
        throw new Error(`no phrasings under '${key}' in langs/fr.json`);
    }
    const chosen =
        variants[Math.floor(Math.random() * variants.length)] ?? variants[0];
    return t(`${key}.${chosen}`);
}
