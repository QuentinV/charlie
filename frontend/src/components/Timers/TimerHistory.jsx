import React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import HistoryIcon from '@mui/icons-material/History';
import { useTranslation } from 'react-i18next';
import { formatClockTime, formatDurationShort } from './utils';

/**
 * The last rings, newest first (the server's order), below the live list.
 *
 * It is a short in-memory history: the brain keeps the last few rings
 * (`skills/timers/service.ts#TIMER_HISTORY`) and drops them on restart, so this
 * answers "what just went off", it is not a log — the durable record stays the
 * activity log. Rendered only when there is something to show: an empty section
 * would just add noise under the (already explicit) "no timer running".
 */
export const TimerHistory = ({ timers }) => {
    const { t } = useTranslation();

    if (!timers?.length) return null;

    return (
        <Box sx={{ mt: 3 }}>
            <Typography
                variant="subtitle2"
                color="text.secondary"
                sx={{ mb: 1, fontWeight: 600 }}
            >
                {t('timers.history')}
            </Typography>
            {timers.map((timer, index) => {
                // Same title rule as a live row and the echo announcement: the
                // name the user gave, else the delay.
                const title =
                    timer.label || formatDurationShort(timer.durationMs);
                const meta = [
                    t('timers.firedAt', {
                        time: formatClockTime(timer.firedAt),
                    }),
                    timer.user ? t('timers.by', { user: timer.user }) : null,
                ]
                    .filter(Boolean)
                    .join(' · ');

                return (
                    // Two rings in the same millisecond share `firedAt`: the
                    // index keeps the React key unique either way.
                    <Box
                        key={`${timer.firedAt}-${index}`}
                        sx={{
                            mb: 1.5,
                            p: 1.25,
                            borderRadius: 2,
                            border: '1px solid',
                            borderColor: 'divider',
                            bgcolor: 'rgba(10, 10, 11, 0.25)',
                            opacity: 0.85,
                        }}
                    >
                        <Stack direction="row" alignItems="center" spacing={1}>
                            <Box
                                sx={{
                                    display: 'flex',
                                    color: 'text.secondary',
                                }}
                            >
                                <HistoryIcon fontSize="small" />
                            </Box>
                            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                <Typography
                                    variant="body2"
                                    fontWeight={600}
                                    noWrap
                                >
                                    {title}
                                </Typography>
                                <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    noWrap
                                    sx={{ display: 'block' }}
                                >
                                    {meta}
                                </Typography>
                            </Box>
                        </Stack>
                    </Box>
                );
            })}
        </Box>
    );
};

export default TimerHistory;
