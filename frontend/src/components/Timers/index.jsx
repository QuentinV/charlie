import React, { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Chip,
    CircularProgress,
    Paper,
    Snackbar,
    Stack,
    Typography,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import { api, apiStrict } from '../../api/charlie';
import { TimerForm } from './TimerForm';
import { TimerList } from './TimerList';
import { TimerHistory } from './TimerHistory';
import { formatDurationShort, sortTimers } from './utils';

/** The countdown tick: the browser redraws the remaining time itself, from the
 *  authoritative `expiresAt` of each timer. */
const TICK_MS = 1000;

/**
 * Poll cadence. The only thing that can change the list behind this tab's back
 * is an external actor — a voice command on an echo, or another device. It is
 * cheap: `GET /api/timers` reads an in-memory Map, with no database involved.
 */
const POLL_MS = 5000;

/**
 * Timers tab.
 *
 * Everything a timer *does* happens server-side: it lives in memory there
 * (`skills/timers/`) and, when it expires, Charlie announces it out loud on the
 * echo that asked for it. This page shows the live ones (and the last rings), so
 * tap and cancels one — through the very same API the voice and the agent use
 * (`GET|POST /api/timers`, `DELETE /api/timers/:id`).
 */
export const Timers = () => {
    const { t } = useTranslation();
    const [timers, setTimers] = useState([]);
    const [finished, setFinished] = useState([]);
    const [now, setNow] = useState(() => Date.now());
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');

    const apply = useCallback((res) => {
        if (res?.timers) setTimers(sortTimers(res.timers));
        // The rings are already newest-first server-side; no sorting here.
        if (res?.finished) setFinished(res.finished);
    }, []);

    const load = useCallback(
        async (silent = false) => {
            try {
                apply(await api('timers'));
            } catch {
                // A network failure has no message worth showing raw.
                if (!silent) setError(t('timers.loadFailed'));
            } finally {
                if (!silent) setLoading(false);
            }
        },
        [apply, t]
    );

    /**
     * `POST /api/timers` answers the created timer. A refusal (beyond the 24 h
     * cap) is a 400 carrying the reason, hence `apiStrict`, which throws with
     * the server's message.
     */
    const create = useCallback(
        async (payload) => {
            setBusy(true);
            setError('');
            try {
                const res = await apiStrict('timers', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                });
                const timer = res?.timer;
                if (!timer) return false;

                // The response is the whole record, and starting a timer of an
                // existing label replaces it: upsert on id, then keep the order.
                setTimers((prev) =>
                    sortTimers([
                        ...prev.filter((x) => x.id !== timer.id),
                        timer,
                    ])
                );
                setNow(Date.now());
                setNotice(
                    t('timers.created', {
                        duration: formatDurationShort(timer.durationMs),
                    })
                );
                return true;
            } catch (e) {
                setError(e?.message ?? t('timers.createFailed'));
                return false;
            } finally {
                setBusy(false);
            }
        },
        [t]
    );

    const cancel = useCallback(
        async (timer) => {
            setBusy(true);
            setError('');
            try {
                await apiStrict(`timers/${timer.id}`, { method: 'DELETE' });
                setTimers((prev) => prev.filter((x) => x.id !== timer.id));
            } catch {
                setError(t('timers.cancelFailed'));
            } finally {
                setBusy(false);
            }
        },
        [t]
    );

    useEffect(() => {
        load();
    }, [load]);

    // Pick up timers started elsewhere: a voice command on an echo, another tab.
    useEffect(() => {
        const poll = setInterval(() => load(true), POLL_MS);
        return () => clearInterval(poll);
    }, [load]);

    useEffect(() => {
        const tick = setInterval(() => setNow(Date.now()), TICK_MS);
        return () => clearInterval(tick);
    }, []);

    return (
        <Box>
            <Paper sx={{ p: 2 }}>
                <Stack
                    direction="row"
                    alignItems="center"
                    spacing={1}
                    mb={2}
                    flexWrap="wrap"
                >
                    <Typography variant="h5" fontWeight={700}>
                        {t('nav.timers')}
                    </Typography>
                    <Chip
                        size="small"
                        color="primary"
                        variant="outlined"
                        label={t('timers.count', { count: timers.length })}
                    />
                </Stack>

                <TimerForm onCreate={create} disabled={busy} />

                {error && (
                    <Alert
                        severity="error"
                        sx={{ mt: 2 }}
                        onClose={() => setError('')}
                    >
                        {error}
                    </Alert>
                )}

                <Box sx={{ mt: 2 }}>
                    {loading ? (
                        <CircularProgress size={22} />
                    ) : (
                        <TimerList
                            timers={timers}
                            now={now}
                            busy={busy}
                            onCancel={cancel}
                        />
                    )}
                    <TimerHistory timers={finished} />
                </Box>
            </Paper>

            <Snackbar
                open={!!notice}
                autoHideDuration={3000}
                onClose={() => setNotice('')}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
                sx={{ mb: { xs: 9, sm: 0 } }}
            >
                <Alert
                    severity="success"
                    variant="filled"
                    onClose={() => setNotice('')}
                >
                    {notice}
                </Alert>
            </Snackbar>
        </Box>
    );
};

export default Timers;
