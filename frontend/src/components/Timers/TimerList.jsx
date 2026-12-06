import React from 'react';
import {
    Box,
    IconButton,
    LinearProgress,
    Stack,
    Tooltip,
    Typography,
} from '@mui/material';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import CloseIcon from '@mui/icons-material/Close';
import { useTranslation } from 'react-i18next';
import {
    formatDurationShort,
    formatEndsAt,
    formatRemaining,
    hasRung,
    progress,
    remainingMs,
} from './utils';

/**
 * The live timers, soonest first.
 *
 * A row whose deadline passed shows "time's up" until the next poll sees it
 * gone from the server (which announced it out loud on the echo meanwhile) —
 * a row disappearing exactly at 00:00 looks like a glitch, this does not.
 */
export const TimerList = ({ timers, now, busy, onCancel }) => {
    const { t } = useTranslation();

    if (!timers?.length) {
        return (
            <Typography
                variant="body2"
                color="text.secondary"
                sx={{ py: 3, textAlign: 'center' }}
            >
                {t('timers.none')}
            </Typography>
        );
    }

    return (
        <Box>
            {timers.map((timer) => {
                const rung = hasRung(timer, now);
                // The row title is the name the user gave, else the delay: the
                // same rule the announcement follows on the echo.
                const title =
                    timer.label || formatDurationShort(timer.durationMs);
                const meta = [
                    t('timers.endsAt', { time: formatEndsAt(timer) }),
                    timer.user ? t('timers.by', { user: timer.user }) : null,
                ]
                    .filter(Boolean)
                    .join(' · ');

                return (
                    <Box
                        key={timer.id}
                        sx={{
                            mb: 1.5,
                            p: 1.25,
                            borderRadius: 2,
                            border: '1px solid',
                            borderColor: rung ? 'primary.main' : 'divider',
                            bgcolor: 'rgba(10, 10, 11, 0.45)',
                        }}
                    >
                        <Stack
                            direction="row"
                            alignItems="center"
                            spacing={1}
                        >
                            <Box
                                sx={{
                                    display: 'flex',
                                    color: rung
                                        ? 'primary.main'
                                        : 'text.secondary',
                                }}
                            >
                                {rung ? (
                                    <NotificationsActiveIcon fontSize="small" />
                                ) : (
                                    <TimerOutlinedIcon fontSize="small" />
                                )}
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
                            <Typography
                                variant="subtitle1"
                                sx={{
                                    fontWeight: 700,
                                    whiteSpace: 'nowrap',
                                    fontVariantNumeric: 'tabular-nums',
                                    color: rung
                                        ? 'primary.main'
                                        : 'text.primary',
                                }}
                            >
                                {rung
                                    ? t('timers.ringing')
                                    : formatRemaining(remainingMs(timer, now))}
                            </Typography>
                            {!rung && (
                                <Tooltip title={t('timers.cancel')}>
                                    <IconButton
                                        size="small"
                                        disabled={busy}
                                        onClick={() => onCancel(timer)}
                                        aria-label={t('timers.cancel')}
                                        sx={{ p: 1, flexShrink: 0 }}
                                    >
                                        <CloseIcon fontSize="inherit" />
                                    </IconButton>
                                </Tooltip>
                            )}
                        </Stack>
                        <LinearProgress
                            variant="determinate"
                            value={progress(timer, now) * 100}
                            sx={{ mt: 1, height: 6, opacity: rung ? 0.35 : 1 }}
                        />
                    </Box>
                );
            })}
        </Box>
    );
};

export default TimerList;
