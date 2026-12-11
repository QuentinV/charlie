import {
    carryOverCandidates,
    continuationTarget,
    findIntent,
    firstTrigger,
    intentConfigByName,
    stripClauseTail,
} from './nlu';

describe('findIntent', () => {
    test('setTemperature (capability-driven climate commands)', async () => {
        // "mets la clim à 22" — the AC synonym + the number slot. The device is
        // resolved by the action (defaulting to thermostat) so the trigger may
        // legitimately consume the device word.
        const ac = await findIntent('mets la clim à 22');
        expect(ac?.name).toBe('setTemperature');
        expect(ac?.slots?.number).toBe('22');

        // when the device word stays in the free text, the slot resolves too
        const explicit = await findIntent('mets la temperature de la clim à 22');
        expect(explicit?.name).toBe('setTemperature');
        expect(explicit?.slots?.deviceType).toBe('thermostat');

        expect((await findIntent('règle la température à 20'))?.name).toBe(
            'setTemperature'
        );
        expect((await findIntent('chauffe à 23 degrés'))?.name).toBe(
            'setTemperature'
        );

        // the specific climate trigger must not steal the generic pause intent
        expect((await findIntent('mets en pause la télé'))?.name).toBe(
            'pauseDevice'
        );
    });

    test('greet', async () => {
        expect(await findIntent('salut')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('salút')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('bonjour')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('bonjôur')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('bonjourrr')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('Bonjour !')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('coucou')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('coucouuu')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('hello')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('hey')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('Bonsoir')).toStrictEqual({
            name: 'greet',
        });

        expect(await findIntent('Bonjour Charlie')).toStrictEqual({
            name: 'greet',
            freeText: 'Charlie',
        });

        expect(await findIntent('salut ça va')).toStrictEqual({
            name: 'greet',
            freeText: 'ça va',
        });

        expect(await findIntent('salut comment ça va')).toStrictEqual({
            name: 'greet',
            freeText: 'comment ça va',
        });

        expect(await findIntent('salut Comment ça Va')).toStrictEqual({
            name: 'greet',
            freeText: 'Comment ça Va',
        });

        // Negative tests case
        expect(await findIntent('saaaaallutuututuutut')).toBeUndefined();
        expect(await findIntent('pouet')).toBeUndefined();
        expect(await findIntent('bro')).toBeUndefined();
        expect(await findIntent('heyho')).toBeUndefined();
    });

    test('pauseDevice ', async () => {
        expect(await findIntent('stop')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('stoppe')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('arrête')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('arrête tout')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('laisse tomber')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('oublie')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('oublie ça')).toStrictEqual({
            name: 'pauseDevice',
            freeText: 'ça',
            slots: { text: 'ca' },
        });

        expect(await findIntent(`non c'est bon`)).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('ça suffit')).toStrictEqual({
            name: 'pauseDevice',
        });

        expect(await findIntent('arrête la musique')).toStrictEqual({
            name: 'pauseDevice',
            freeText: 'la musique',
            slots: { text: 'musique' },
        });

        expect(await findIntent('stop la musique')).toStrictEqual({
            name: 'pauseDevice',
            freeText: 'la musique',
            slots: { text: 'musique' },
        });

        expect(await findIntent('stoppe la musique')).toStrictEqual({
            name: 'pauseDevice',
            freeText: 'la musique',
            slots: { text: 'musique' },
        });

        expect(await findIntent('stop la mus')).toStrictEqual({
            name: 'pauseDevice',
            freeText: 'la mus',
            slots: { text: 'mus' },
        });
    });

    test('turnOnDevice', async () => {
        expect(await findIntent('allume la lumière du salon')).toStrictEqual({
            name: 'turnOnDevice',
            freeText: 'la lumière du salon',
            slots: {
                deviceType: 'light',
                room: 'salon',
            },
        });

        expect(await findIntent('allume les lumières')).toStrictEqual({
            name: 'turnOnDevice',
            freeText: 'les lumières',
            slots: {
                deviceType: 'light',
                plurial: 'plurial',
            },
        });

        expect(await findIntent('allume toutes les lumières')).toStrictEqual({
            name: 'turnOnDevice',
            freeText: 'toutes les lumières',
            slots: {
                deviceType: 'light',
                plurial: 'plurial',
            },
        });

        expect(await findIntent('allume la lumière du cabannon')).toStrictEqual(
            {
                name: 'turnOnDevice',
                freeText: 'la lumière du cabannon',
                slots: {
                    deviceType: 'light',
                    room: 'cabannon',
                },
            }
        );

        expect(
            await findIntent('allume la lumière de la salle à manger')
        ).toStrictEqual({
            name: 'turnOnDevice',
            freeText: 'la lumière de la salle à manger',
            slots: {
                deviceType: 'light',
                room: 'salle a manger',
            },
        });

        expect(await findIntent('ouvre le volet du salon')).toStrictEqual({
            name: 'openDevice',
            freeText: 'le volet du salon',
            slots: {
                deviceType: 'shutter',
                room: 'salon',
            },
        });

        expect(await findIntent('ouvre la maison')).toStrictEqual({
            name: 'openDevice',
            freeText: 'la maison',
            slots: {
                predefinedRoom: 'house',
            },
        });

        expect(await findIntent('ouvre les volets de la maison')).toStrictEqual(
            {
                name: 'openDevice',
                freeText: 'les volets de la maison',
                slots: {
                    deviceType: 'shutter',
                    plurial: 'plurial',
                    predefinedRoom: 'house',
                },
            }
        );
    });

    test('turnOffDevice', async () => {
        expect(await findIntent('éteint la lumière du salon')).toStrictEqual({
            name: 'turnOffDevice',
            freeText: 'la lumière du salon',
            slots: {
                deviceType: 'light',
                room: 'salon',
            },
        });

        expect(await findIntent('éteins les lumières')).toStrictEqual({
            name: 'turnOffDevice',
            freeText: 'les lumières',
            slots: {
                deviceType: 'light',
                plurial: 'plurial',
            },
        });

        expect(await findIntent('coupe la lumière du cabannon')).toStrictEqual({
            name: 'turnOffDevice',
            freeText: 'la lumière du cabannon',
            slots: {
                deviceType: 'light',
                room: 'cabannon',
            },
        });

        expect(
            await findIntent('désactives la lumière de la salle à manger')
        ).toStrictEqual({
            name: 'turnOffDevice',
            freeText: 'la lumière de la salle à manger',
            slots: {
                deviceType: 'light',
                room: 'salle a manger',
            },
        });

        expect(await findIntent('ferme le volet du salon')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'le volet du salon',
            slots: {
                deviceType: 'shutter',
                room: 'salon',
            },
        });
    });

    test('play music', async () => {
        expect(
            await findIntent('joue la musique par grand corps malade')
        ).toStrictEqual({
            name: 'playMusic',
            freeText: 'par grand corps malade',
            slots: {
                text: 'grand corps malade',
            },
        });
    });

    test('wait', async () => {
        expect(await findIntent('attend 1 minute')).toStrictEqual({
            name: 'wait',
            freeText: '1 minute',
            slots: {
                number: '1',
                timeUnit: 'min',
            },
        });

        expect(await findIntent('attend une heure')).toStrictEqual({
            name: 'wait',
            freeText: 'une heure',
            slots: {
                number: '1',
                timeUnit: 'hour',
            },
        });
    });

    test('set timer', async () => {
        expect(await findIntent('rappelle moi dans 5 minutes')).toStrictEqual({
            name: 'setTimer',
            freeText: '5 minutes',
            slots: {
                number: '5',
                timeUnit: 'min',
            },
        });

        expect(
            await findIntent('mets un minuteur de 10 minutes pour les pâtes')
        ).toStrictEqual({
            name: 'setTimer',
            freeText: 'de 10 minutes pour les pâtes',
            slots: {
                number: '10',
                timeUnit: 'min',
                // "pour" is a filling word (`synFillingWords`), like "par": the
                // slot holds the subject only, so it agrees with the cancel
                // phrasing right below.
                text: 'pates',
            },
        });

        expect(await findIntent('minuteur de 20 minutes')).toStrictEqual({
            name: 'setTimer',
            freeText: '20 minutes',
            slots: {
                number: '20',
                timeUnit: 'min',
            },
        });
    });

    test('ask and cancel timers', async () => {
        expect(await findIntent('quels minuteurs')).toStrictEqual({
            name: 'askTimers',
        });

        expect(await findIntent('annule le minuteur des pâtes')).toStrictEqual({
            name: 'cancelTimer',
            freeText: 'des pâtes',
            slots: {
                text: 'pates',
            },
        });

        // The leftover word is the timer itself ("annule le minuteur"): the
        // whole utterance is a trigger, so no label is set at all and the live
        // timer is the one cancelled. `timerLabel` guards the same case when a
        // label does come out of a shorter trigger.
        expect(await findIntent('arrête le minuteur')).toStrictEqual({
            name: 'cancelTimer',
        });
    });

    test('lead-ins, politeness and separators', async () => {
        expect(await findIntent('Charlie, allume la lumière')).toStrictEqual({
            name: 'turnOnDevice',
            freeText: 'la lumière',
            slots: { deviceType: 'light' },
        });
        expect(
            await findIntent('peux-tu allumer la lumière du salon')
        ).toStrictEqual({
            name: 'turnOnDevice',
            freeText: 'la lumière du salon',
            slots: { deviceType: 'light', room: 'salon' },
        });
        expect(
            await findIntent("arrête la musique s'il te plaît")
        ).toStrictEqual({
            name: 'pauseDevice',
            freeText: 'la musique',
            slots: { text: 'musique' },
        });
    });

    test('questions', async () => {
        expect(await findIntent('quelle heure est-il ?')).toStrictEqual({
            name: 'askTime',
            freeText: 'est il',
        });
        expect(await findIntent('quel jour on est ?')).toStrictEqual({
            name: 'askDate',
            freeText: 'on est',
        });
        expect(await findIntent('quel temps fait-il ?')).toStrictEqual({
            name: 'askWeather',
            freeText: 'fait il',
        });
        expect(await findIntent('comment ça va ?')).toStrictEqual({
            name: 'howAreYou',
        });
        expect(await findIntent('qui es-tu ?')).toStrictEqual({
            name: 'whoAreYou',
        });
    });

    test('device state query', async () => {
        expect(
            await findIntent('est-ce que la lumière du salon est allumée ?')
        ).toStrictEqual({
            name: 'deviceStateQuery',
            freeText: 'la lumière du salon est allumée',
            slots: { deviceType: 'light', state: 'state', room: 'salon' },
        });
        expect(
            await findIntent('est ce que les volets du salon sont fermés')
        ).toStrictEqual({
            name: 'deviceStateQuery',
            freeText: 'les volets du salon sont fermés',
            slots: {
                plurial: 'plurial',
                deviceType: 'shutter',
                state: 'state',
                room: 'salon',
            },
        });
    });

    test('brightness and volume', async () => {
        expect(await findIntent('mets la lumière à 50')).toStrictEqual({
            name: 'setBrightness',
            freeText: '50',
            slots: { number: '50' },
        });
        expect(
            await findIntent('augmente la luminosité du salon')
        ).toStrictEqual({
            name: 'brightnessUp',
            freeText: 'du salon',
            slots: { room: 'salon' },
        });
        expect(await findIntent('baisse le volume du salon')).toStrictEqual({
            name: 'volumeDown',
            freeText: 'du salon',
            slots: { room: 'salon' },
        });
        expect(await findIntent('mets le volume à 20')).toStrictEqual({
            name: 'setVolume',
            freeText: '20',
            slots: { number: '20' },
        });
    });

    test('device move nuance (un peu / beaucoup)', async () => {
        // "un peu" / "beaucoup" become a `nuance` slot (slightly / strongly) that
        // the action turns into a signed level change. Like every slot, the
        // phrase stays in `freeText`; the action strips it for the device search
        // only (see `stripNuance`).
        expect(await findIntent('ferme un peu le volet')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'un peu le volet',
            slots: { nuance: 'slightly', deviceType: 'shutter' },
        });
        expect(await findIntent('ouvre un peu le volet')).toStrictEqual({
            name: 'openDevice',
            freeText: 'un peu le volet',
            slots: { nuance: 'slightly', deviceType: 'shutter' },
        });
        expect(await findIntent('ferme beaucoup le volet')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'beaucoup le volet',
            slots: { nuance: 'strongly', deviceType: 'shutter' },
        });
        expect(await findIntent('ferme un petit peu le volet')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'un petit peu le volet',
            slots: { nuance: 'slightly', deviceType: 'shutter' },
        });
        // A device with no known type (a gate) is not a deviceType: it lands in
        // freeText/room, as it does without the nuance.
        expect(await findIntent('ferme un peu le portail')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'un peu le portail',
            slots: { nuance: 'slightly', room: 'portail' },
        });
        // Regression: a bare move is untouched.
        expect(await findIntent('ferme le volet')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'le volet',
            slots: { deviceType: 'shutter' },
        });
        expect(await findIntent('ferme le portail')).toStrictEqual({
            name: 'closeDevice',
            freeText: 'le portail',
            slots: { room: 'portail' },
        });
    });
    
    test('small talk', async () => {
        expect(await findIntent('merci')).toStrictEqual({ name: 'thanks' });
        expect(await findIntent('merci beaucoup')).toStrictEqual({
            name: 'thanks',
        });
        expect(await findIntent('au revoir')).toStrictEqual({
            name: 'goodbye',
        });
        expect(await findIntent('oui')).toStrictEqual({ name: 'confirm' });
        expect(await findIntent(`d'accord`)).toStrictEqual({ name: 'confirm' });
        expect(await findIntent('non')).toStrictEqual({ name: 'deny' });
        expect(await findIntent(`non c'est bon`)).toStrictEqual({
            name: 'pauseDevice',
        });
    });

    test('voice profile', async () => {
        expect(await findIntent('configure mon profil')).toStrictEqual({
            name: 'configureProfile',
        });
        expect(await findIntent('configurer mon profil')).toStrictEqual({
            name: 'configureProfile',
        });
        expect(await findIntent('enregistre ma voix')).toStrictEqual({
            name: 'configureProfile',
        });
        expect(await findIntent('je veux configurer mon profil')).toStrictEqual(
            {
                name: 'configureProfile',
            }
        );
        expect(await findIntent('qui suis-je ?')).toStrictEqual({
            name: 'whoAmI',
        });
        expect(await findIntent('qui suis je')).toStrictEqual({
            name: 'whoAmI',
        });
        expect(await findIntent('tu me reconnais')).toStrictEqual({
            name: 'whoAmI',
        });
    });

    test('shopping list requests', async () => {
        // "ajoute du lait à ma liste de courses": the trigger consumes the verb,
        // the action strips the list mention from the slot text.
        const add = await findIntent('ajoute du lait à ma liste de courses');
        expect(add?.name).toBe('addShoppingItem');
        // The destination belongs to the command, not to the item: it is stripped
        // as a phrase from the slot, so the article cannot be eaten out of it
        // ("lait a liste" was the old, silent result).
        expect(add?.slots?.text).toBe('lait');

        expect((await findIntent('ajoute des pommes et du pain'))?.name).toBe(
            'addShoppingItem'
        );
        expect((await findIntent('rajoute du beurre'))?.name).toBe(
            'addShoppingItem'
        );
        expect((await findIntent('mets sur la liste du pain'))?.name).toBe(
            'addShoppingItem'
        );

        expect(
            (await findIntent('qu est ce qu il y a dans la liste de courses'))
                ?.name
        ).toBe('askShoppingList');
        expect((await findIntent('lis moi la liste de courses'))?.name).toBe(
            'askShoppingList'
        );
    });

    test('shopping triggers do not steal the existing intents', async () => {
        expect((await findIntent('ajoute mon profil'))?.name).toBe(
            'configureProfile'
        );
        expect((await findIntent('mets en pause la télé'))?.name).toBe(
            'pauseDevice'
        );
        expect((await findIntent('mets la clim à 22'))?.name).toBe(
            'setTemperature'
        );
        expect((await findIntent('mets la lumière à 50'))?.name).toBe(
            'setBrightness'
        );
        expect((await findIntent('allume la lumière du salon'))?.name).toBe(
            'turnOnDevice'
        );
    });

    test('shopping context: elliptical commands and focus fallback', async () => {
        // Active context: the scoped intents become matchable.
        const take = await findIntent('coche le lait', {
            contexts: ['shopping'],
        });
        expect(take?.name).toBe('takeShoppingItem');
        expect(take?.slots?.text).toBe('lait');

        // A bare verb: the item comes from the focus.
        const bare = await findIntent('coche', {
            contexts: ['shopping'],
            focus: { text: 'beurre' },
        });
        expect(bare?.name).toBe('takeShoppingItem');
        expect(bare?.slots?.text).toBe('beurre');

        // An explicit object wins over the focus.
        const explicit = await findIntent('coche les tomates', {
            contexts: ['shopping'],
            focus: { text: 'beurre' },
        });
        expect(explicit?.slots?.text).toBe('tomates');

        expect(
            (await findIntent('vide la liste', { contexts: ['shopping'] }))?.name
        ).toBe('clearList');

        // Without the context, the verb means nothing.
        expect(await findIntent('coche le lait')).toBeUndefined();
    });

    test('intent carry-over ("et le salon aussi")', async () => {
        // The trigger of the previous intent is its "verb".
        expect(firstTrigger('turnOnDevice')).toBe('allume');
        expect(firstTrigger('addShoppingItem')).toBe('ajoute du');
        expect(intentConfigByName('doesNotExist')).toBeUndefined();

        // A continuation is *spoken*, and its particles are stripped anywhere in
        // the phrase — the infix "aussi" used to break the match, so
        // "et ajoute aussi du chocolat" matched nothing at all.
        expect(continuationTarget('et le salon aussi')).toBe('le salon');
        expect(continuationTarget('et aussi du chocolat')).toBe('du chocolat');
        expect(continuationTarget('et ajoute aussi du chocolat')).toBe(
            'ajoute du chocolat'
        );
        expect(continuationTarget('pareil pour la chambre')).toBe('la chambre');
        expect(continuationTarget('la meme chose pour le bureau')).toBe(
            'le bureau'
        );
        expect(continuationTarget('et puis du pain')).toBe('du pain');

        // Never a continuation: a question, or a remainder that names nothing.
        expect(continuationTarget('et toi ?')).toBeUndefined();
        expect(continuationTarget('et alors')).toBeUndefined();
        expect(continuationTarget('allume le salon')).toBeUndefined();

        // The ladder: as spoken, then with the trigger in front, then without
        // the target's own article. First match wins, so a variant that cannot
        // match costs nothing ("ajoute du du lait" is absorbed by the slot
        // filter; "allume salon" is a last resort that still resolves).
        expect(carryOverCandidates('allume', 'le salon')).toEqual([
            'le salon',
            'allume le salon',
            'allume salon',
        ]);
        expect(carryOverCandidates('ajoute du', 'du lait')).toEqual([
            'du lait',
            'ajoute du du lait',
            'ajoute du lait',
        ]);
    });

    test('a continuation resolves in every workspace (regression)', async () => {
        // The exact turns of a real log: the shopping list had **no** carry-over
        // (a per-workspace `repeatLast` lived in the devices table only), so
        // three of these six turns resolved to nothing, silently.
        const carry = async (
            text: string,
            lastIntent: string,
            contexts: string[],
            focus: Record<string, string> = {}
        ) => {
            const direct = await findIntent(text, { contexts, focus });
            if (direct) return direct;
            const target = continuationTarget(text);
            if (!target) return undefined;
            const trigger = firstTrigger(lastIntent) ?? '';
            for (const candidate of carryOverCandidates(trigger, target)) {
                const matched = await findIntent(candidate, { contexts, focus });
                if (matched) return matched;
            }
            return undefined;
        };

        const spoken = await carry(
            'et aussi du chocolat',
            'addShoppingItem',
            ['shopping'],
            { text: 'lait' }
        );
        expect(spoken?.name).toBe('addShoppingItem');
        expect(spoken?.slots?.text).toBe('chocolat');

        const withVerb = await carry('et ajoute aussi du chocolat', 'addShoppingItem', ['shopping']);
        expect(withVerb?.name).toBe('addShoppingItem');
        expect(withVerb?.slots?.text).toBe('chocolat');

        const milk = await carry('et du lait', 'addShoppingItem', ['shopping'], {
            text: 'chocolat',
        });
        expect(milk?.name).toBe('addShoppingItem');
        expect(milk?.slots?.text).toBe('lait');

        // Devices keep working — without the `repeatLast` intent it used to take.
        const room = await carry('et le salon aussi', 'turnOnDevice', ['devices']);
        expect(room?.name).toBe('turnOnDevice');
        expect(room?.slots?.room).toBe('salon');

        // An explicit verb still wins over the carry-over.
        expect(
            (await carry('et vide la liste', 'addShoppingItem', ['shopping']))
                ?.name
        ).toBe('clearList');

        // A refusal stays a refusal: no "toi" in the shopping list.
        expect(
            await carry('et toi ?', 'addShoppingItem', ['shopping'])
        ).toBeUndefined();
        expect(
            await carry('et alors', 'addShoppingItem', ['shopping'])
        ).toBeUndefined();

        // Nothing matches the phrase without its frame, in any workspace.
        expect(await findIntent('et le salon aussi', { contexts: ['devices'] }))
            .toBeUndefined();
        expect(
            await findIntent('et aussi du chocolat', { contexts: ['shopping'] })
        ).toBeUndefined();
    });

    test('a command prefaced by an agreement still matches (regression)', async () => {
        // "ok ajoute la" used to match `confirm` at an exact 1.0 on its first
        // word, and throw the command away into that intent's freeText: the house
        // got an "d'accord" for a request nobody ever ran.
        const prefaced = await findIntent('ok ajoute du lait');
        expect(prefaced?.name).toBe('addShoppingItem');
        expect(prefaced?.slots?.text).toBe('lait');

        const longer = await findIntent("d'accord mets le son plus fort");
        expect(longer?.name).toBe('setVolume');

        // A bare agreement is still a confirmation: `prepared()` falls back to
        // the whole sentence when nothing is left to match.
        for (const word of ['ok', 'oui', "d'accord", 'parfait', 'vas y']) {
            expect((await findIntent(word))?.name).toBe('confirm');
        }
    });

    test('the recipe follow-ups resolve in the recipes workspace (regression)', async () => {
        // A real log: "je cherche une recette de muffins" → searchRecipe, then
        // "sauvegarde la" → **nothing at all**. The workspace existed in the
        // memory (`ws=recipes`) but no context answered for it, and no verb was
        // tied to the recipe the conversation was about.
        const recipes = { contexts: ['recipes'], focus: { recipe: 'muffins' } };

        // The save verbs mean the recipe you are looking at — "ajoute la" too:
        // the house asked for the recipe, never for a recipe's worth of groceries.
        for (const phrase of [
            'sauvegarde la',
            'sauvegarde la recette',
            'enregistre la',
            'garde la',
            'ajoute la',
            'ok ajoute la',
        ]) {
            const res = await findIntent(phrase, recipes);
            expect(res?.name).toBe('saveRecipe');
            expect(res?.slots?.text).toBe('muffins');
        }

        // The ingredients are asked for by name, and they say where they go.
        for (const phrase of [
            'ajoute les ingredients aux courses',
            'mets les ingredients a la liste',
            'ajoute ses ingredients',
        ]) {
            const res = await findIntent(phrase, recipes);
            expect(res?.name).toBe('addRecipeIngredients');
            expect(res?.slots?.text).toBe('muffins');
        }

        // Outside the workspace, the save verbs keep their scan meaning, and the
        // elliptical forms resolve to nothing (there is no recipe at hand).
        expect((await findIntent('enregistre la recette'))?.name).toBe(
            'saveScanToRecipes'
        );
        expect((await findIntent('enregistre la recette', recipes))?.name).toBe(
            'saveRecipe'
        );
        expect(await findIntent('sauvegarde la')).toBeUndefined();
        expect(await findIntent('ajoute la')).toBeUndefined();
    });

    test('a phrasing the miner found is declared (regression)', async () => {
        // `mine.logic.ts` reports a **fuzzy** win on a `text` slot: a phrasing
        // nobody wrote down. Its first finding was "je cherche une recette",
        // reached through <cherche moi une recette> at 0.79. It is declared now, so
        // the same utterance matches exactly and the miner stops proposing it.
        const exact = await findIntent('je cherche une recette de muffins', {
            withConfidence: true,
        });
        expect(exact?.trigger).toBe('je cherche une recette');
        expect(exact?.confidence).toBe(1);
        expect(exact?.slots?.text).toBe('muffins');

        expect(
            (
                await findIntent('je cherche des recettes de pates', {
                    withConfidence: true,
                })
            )?.trigger
        ).toBe('je cherche des recettes');

        // A typo stays a fuzzy win *by nature*: the report is read by a human, it
        // is not a to-do list.
        const typo = await findIntent('je cherches une recette de muffins', {
            withConfidence: true,
        });
        expect(typo?.confidence).toBeGreaterThan(0.9);
        expect(typo?.confidence).toBeLessThan(1);
    });

    test('a destination is stripped by the intent that owns it (regression)', async () => {
        // `ends:` replaced a global table: the phrase closing the utterance belongs
        // to the intent that owns a destination, not to every text slot.
        expect(
            (await findIntent('ajoute du lait a la liste'))?.slots?.text
        ).toBe('lait');
        expect(
            (await findIntent('mets les ingredients du gratin sur la liste'))
                ?.slots?.text
        ).toBe('gratin');

        // An intent with no `ends:` keeps those words: they are part of its object.
        // And the leftover shows *why* the phrase must be stripped as a **phrase**
        // by its owner: the filling-word filter takes the "la" out of "à la liste",
        // which is exactly how the item came out "lait a liste".
        expect((await findIntent('oublie le lait a la liste'))?.slots?.text).toBe(
            'lait a liste'
        );
        // And the trigger of `askShoppingList` lives at the end of its own phrase,
        // which is why the strip never ran before matching.
        expect(
            (await findIntent('il y a quoi dans ma liste de courses'))?.name
        ).toBe('askShoppingList');
    });

    test('the ingredient verbs are reachable cold (regression)', async () => {
        // A phrase that **names its recipe** is self-sufficient: from an echo, with
        // no prior search and no tab open, it has to resolve. That is why the intent
        // stays global (and why no test used to protect it — nothing pinned it).
        const named = await findIntent(
            'ajoute les ingredients de la recette au poulet basquaise'
        );
        expect(named?.name).toBe('addRecipeIngredients');
        expect(named?.slots?.text).toContain('poulet basquaise');

        // A phrase that leans on the conversation resolves too, and carries **no
        // invented query**: the object comes from the focus, or the action asks
        // which recipe. "ajoute ses ingredients" used to become an item literally
        // called "ingredients" in the shopping list.
        for (const phrase of [
            'ajoute ses ingredients',
            'mets ses ingredients',
            'ajoute les ingredients aux courses',
        ]) {
            const res = await findIntent(phrase);
            expect(res?.name).toBe('addRecipeIngredients');
            expect(res?.slots?.text).toBeUndefined();
        }

        // With a recipe in focus, the same phrases carry it.
        const focused = await findIntent('ajoute ses ingredients', {
            contexts: ['recipes'],
            focus: { recipe: 'muffins' },
        });
        expect(focused?.slots?.text).toBe('muffins');

        // The generic shopping intent still owns its own phrasings.
        expect((await findIntent('ajoute du lait'))?.slots?.text).toBe('lait');
        expect((await findIntent('ajoute mon profil'))?.name).toBe(
            'configureProfile'
        );

        // A destination phrase is stripped from the slot, never matched away: the
        // `askShoppingList` trigger lives at the *end* of its own phrase.
        expect(
            (await findIntent('ajoute du lait a la liste'))?.slots?.text
        ).toBe('lait');
        expect(
            (await findIntent('il y a quoi dans ma liste de courses'))?.name
        ).toBe('askShoppingList');
    });

    test('a slot stops where the next clause begins (regression)', async () => {
        // A free-text value used to keep the word that opened the *following*
        // clause: the room came out as "salon a", "bureau a 30", the timer label
        // as "pates a" — none of which resolves to anything, so a perfectly
        // correct command ended in "précise la pièce".
        const climate = await findIntent('mets la clim du salon a 22');
        expect(climate?.name).toBe('setTemperature');
        expect(climate?.slots?.number).toBe('22');
        expect(climate?.slots?.room).toBe('salon');

        expect((await findIntent('ferme le volet du bureau a 30'))?.slots?.room)
            .toBe('bureau');
        expect((await findIntent('baisse le son du salon a 20'))?.slots?.room)
            .toBe('salon');
        expect(
            (await findIntent('mets la lumiere du salon a 50'))?.slots?.room
        ).toBe('salon');

        const timer = await findIntent('mets le minuteur des pates a 5 minutes');
        expect(timer?.name).toBe('setTimer');
        expect(timer?.slots?.text).toBe('pates');

        // A clause opener is never a name — not even when it is all that is left.
        const bare = await findIntent('mets la clim a 22');
        expect(bare?.slots?.number).toBe('22');
        expect(bare?.slots?.room).toBeUndefined();

        // A **name** keeps its "à": the cut needs a number behind the opener.
        expect(
            (await findIntent('allume la lumiere de la salle a manger'))?.slots
                ?.room
        ).toBe('salle a manger');
    });

    test('stripClauseTail', () => {
        expect(stripClauseTail('salon a 22')).toBe('salon');
        expect(stripClauseTail('bureau a 30')).toBe('bureau');
        expect(stripClauseTail('pates a')).toBe('pates');
        expect(stripClauseTail('pates a 5 minutes')).toBe('pates');
        expect(stripClauseTail('de la chambre a 20')).toBe('de la chambre');
        // A name, and a value with nothing to cut, are returned untouched.
        expect(stripClauseTail('salle a manger')).toBe('salle a manger');
        expect(stripClauseTail('lait')).toBe('lait');
        expect(stripClauseTail('')).toBe('');
        // An opener with nothing before it is not a value…
        expect(stripClauseTail('a')).toBe('');
        // …but a value is never wiped to remove one ("a 2 euros" stays whole).
        expect(stripClauseTail('a 2 euros')).toBe('a 2 euros');
    });
});
