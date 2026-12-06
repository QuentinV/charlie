import React, { useState } from 'react';
import {
    Box,
    Button,
    IconButton,
    Stack,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
} from '@mui/material';
import AddAlarmIcon from '@mui/icons-material/AddAlarm';
import MicIcon from '@mui/icons-material/Mic';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PRESET_MINUTES } from './utils';

/** Hard cap of the backend, mirrored here so the field can say so. */
const MAX_SECONDS = 24 * 3600;

/**
 * How a timer is started from the tab: one tap on a preset, or an amount with
 * its unit and an optional label ("pâtes").
 *
 * Creating the same timer again replaces the live one on the server — so a
 * second "5 min pour les pâtes" restarts it instead of ringing twice.
 */
export const TimerForm = ({ onCreate, disabled }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [amount, setAmount] = useState('');
    const [unit, setUnit] = useState('min');
    const [label, setLabel] = useState('');
    const [invalid, setInvalid] = useState(false);

    const secondsOf = (value, withUnit = unit) =>
        withUnit === 'min' ? value * 60 : value;

    const submit = async () => {
        const value = Number(String(amount).replace(',', '.'));
        if (!Number.isFinite(value) || value <= 0) {
            setInvalid(true);
            return;
        }
        if (secondsOf(value) > MAX_SECONDS) {
            setInvalid(true);
            return;
        }
        setInvalid(false);
        const body =
            unit === 'min' ? { minutes: value } : { seconds: value };
        const created = await onCreate({
            ...body,
            label: label.trim() || undefined,
        });
        if (created) {
            setAmount('');
            setLabel('');
        }
    };

    // A preset is fire-and-forget: the parent owns the error surface.
    const startPreset = (minutes) => {
        void onCreate({ minutes });
    };

    return (
        <Box>
            <Stack
                direction="row"
                spacing={1}
                useFlexGap
                flexWrap="wrap"
                sx={{ mb: 1.5 }}
            >
                {PRESET_MINUTES.map((minutes) => (
                    <Button
                        key={minutes}
                        size="small"
                        variant="outlined"
                        disabled={disabled}
                        onClick={() => startPreset(minutes)}
                        sx={{ borderRadius: 3, minWidth: 0 }}
                    >
                        {t('timers.minutesShort', { count: minutes })}
                    </Button>
                ))}
            </Stack>

            <Stack
                direction="row"
                spacing={1}
                alignItems="center"
                flexWrap="wrap"
                useFlexGap
            >
                <TextField
                    size="small"
                    label={t('timers.amount')}
                    value={amount}
                    error={invalid}
                    helperText={invalid ? t('timers.tooLong') : undefined}
                    onChange={(e) => {
                        setAmount(e.target.value);
                        setInvalid(false);
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') submit();
                    }}
                    slotProps={{
                        htmlInput: {
                            min: 0,
                            step: 'any',
                            inputMode: 'decimal',
                        },
                    }}
                    sx={{ width: 120, flexShrink: 0 }}
                />
                <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={unit}
                    onChange={(_e, value) => value && setUnit(value)}
                    aria-label={t('timers.unitAria')}
                >
                    <ToggleButton value="min" sx={{ px: 1.5 }}>
                        {t('timers.unit.min')}
                    </ToggleButton>
                    <ToggleButton value="sec" sx={{ px: 1.5 }}>
                        {t('timers.unit.sec')}
                    </ToggleButton>
                </ToggleButtonGroup>
                <TextField
                    size="small"
                    label={t('timers.label')}
                    placeholder={t('timers.labelPlaceholder')}
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') submit();
                    }}
                    sx={{ flexGrow: 1, minWidth: 140 }}
                />
                <Tooltip title={t('timers.askByVoice')}>
                    <IconButton
                        aria-label={t('timers.askByVoice')}
                        onClick={() => navigate('/ai')}
                        sx={{ color: 'primary.main' }}
                    >
                        <MicIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
                <Button
                    variant="contained"
                    size="small"
                    startIcon={<AddAlarmIcon />}
                    disabled={disabled || !String(amount).trim()}
                    onClick={submit}
                    aria-label={t('timers.start')}
                    sx={{ borderRadius: 3, whiteSpace: 'nowrap' }}
                >
                    {/* Icon-only on a phone: the fields need the width. */}
                    <Box
                        component="span"
                        sx={{ display: { xs: 'none', sm: 'inline' } }}
                    >
                        {t('timers.start')}
                    </Box>
                </Button>
            </Stack>
        </Box>
    );
};

export default TimerForm;
