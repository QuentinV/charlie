import { findIntent } from '../../../ai/nlu/nlu';
import { listTimers, resetTimersForTest } from '../../../skills/timers/service';
import timerTools from './timer';

jest.mock('../../../echo/announce', () => ({
    announce: jest.fn(async () => 1),
}));
// The timers also push the panel rack through `echo/service`, which reaches
// `echo/listen` and (below it) the ESM-only `uuid`: mocked like the
// announcement, so this suite stays about the action tools.
jest.mock('../../../echo/service', () => ({
    broadcastToConnectedEchos: jest.fn(async () => undefined),
    sendToConnectedEchos: jest.fn(async () => undefined),
}));
jest.mock('../../../manager/services/activities', () => ({
    log: jest.fn(async () => undefined),
}));

const { setTimer, askTimers, cancelTimer, wait } = timerTools;

describe('timer actions', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        resetTimersForTest();
    });

    afterEach(() => {
        resetTimersForTest();
        jest.useRealTimers();
    });

    test('setting a timer answers at once, with its delay', async () => {
        const answer = await setTimer.exec({
            slots: { timeUnit: 'min', number: '5' },
            echoIp: '192.168.1.5',
        });

        expect(answer).toContain('5 minutes');
        expect(listTimers()).toHaveLength(1);
        expect(listTimers()[0].echoIp).toBe('192.168.1.5');
    });

    test('names the subject when the user gave one', async () => {
        // The NLU hands over "pates": its filling words ("pour", "les") are
        // stripped at extraction time and the skill takes the slot as is.
        const answer = await setTimer.exec({
            slots: { timeUnit: 'min', number: '10', text: 'pates' },
        });

        expect(answer).toContain('10 minutes');
        expect(answer).toContain('pates');
    });

    test('explains a delay beyond the ceiling instead of shortening it', async () => {
        const answer = await setTimer.exec({
            slots: { timeUnit: 'hour', number: '30' },
        });

        expect(answer).toContain('24 heures');
        expect(listTimers()).toHaveLength(0);
    });

    test('says it did not understand when there is no duration', async () => {
        expect(await setTimer.exec({ slots: {} })).toBe(false);
        expect(listTimers()).toHaveLength(0);
    });

    test('reads back the live timers, and says when there are none', async () => {
        const empty = await askTimers.exec();
        expect(empty).toContain('aucun');

        await setTimer.exec({ slots: { timeUnit: 'min', number: '1' } });
        await setTimer.exec({ slots: { timeUnit: 'min', number: '2' } });

        const answer = await askTimers.exec();
        expect(answer).toContain('1 minute');
        expect(answer).toContain('2 minutes');
    });

    test('cancels the only timer when no name is given', async () => {
        await setTimer.exec({ slots: { timeUnit: 'min', number: '5' } });

        const answer = await cancelTimer.exec({});

        expect(answer).toContain('annulé');
        expect(listTimers()).toHaveLength(0);
    });

    test('asks which one to cancel when several are live and none is named', async () => {
        await setTimer.exec({ slots: { timeUnit: 'min', number: '1' } });
        await setTimer.exec({ slots: { timeUnit: 'min', number: '2' } });

        const answer = await cancelTimer.exec({});

        expect(answer).toContain('lequel annuler');
        expect(listTimers()).toHaveLength(2);
    });

    test('cancels by name', async () => {
        await setTimer.exec({
            slots: { timeUnit: 'min', number: '5', text: 'pates' },
        });

        const answer = await cancelTimer.exec({ slots: { text: 'pates' } });

        expect(answer).toContain('pates');
        expect(listTimers()).toHaveLength(0);
    });

    /**
     * The whole point of the label, and the regression that once put a word
     * table in the skill: both phrasings of one timer must agree. "mets un
     * minuteur de 5 minutes pour les pâtes" used to keep "pour pates" while
     * "annule le minuteur des pâtes" left "pates", and the cancel then matched
     * nothing. Real `findIntent` in, real actions out.
     */
    test('setting then cancelling by the spoken name matches', async () => {
        await setTimer.exec(
            findIntent('mets un minuteur de 5 minutes pour les pâtes') as any
        );
        expect(listTimers()).toHaveLength(1);

        const answer = await cancelTimer.exec(
            findIntent('annule le minuteur des pâtes') as any
        );

        expect(answer).toContain('pates');
        expect(listTimers()).toHaveLength(0);
    });

    test('wait stays a blocking delay, untouched', async () => {
        let done = false;
        const promise = wait
            .exec({ freeText: '1 seconde', slots: { timeUnit: 'sec', number: '1' } })
            .then((value) => {
                done = true;
                return value;
            });

        await Promise.resolve();
        expect(done).toBe(false);

        jest.advanceTimersByTime(1000);
        await expect(promise).resolves.toBe(true);
    });
});
