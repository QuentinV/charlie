import React, { useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    IconButton,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import AddAPhotoOutlinedIcon from '@mui/icons-material/AddAPhotoOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useTranslation } from 'react-i18next';
import { apiStrict } from '../../api/charlie';
import { RecipeImage } from './RecipeImage';
import { resizeRecipeImage } from './resize';

/** A blank ingredient row: a recipe needs at least one, so the form starts with one. */
const emptyIngredient = () => ({
    name: '',
    quantity: '',
    unit: '',
    note: '',
});

/**
 * What the form holds when nothing is being edited.
 *
 * `photo` is the household's own picture, and it has three states the server
 * reads as three different instructions: `undefined` (untouched — keep what is
 * stored), `null` (removed) and a resized `{dataUrl, bytes}` (set/replace).
 */
const emptyForm = () => ({
    title: '',
    persons: '',
    quantity: '',
    yieldName: '',
    prepTime: '',
    cookTime: '',
    ingredients: [emptyIngredient()],
    steps: '',
    photo: undefined,
});

/** Minutes typed in the form -> seconds a `Recipe` stores. */
const secondsOf = (minutes) => {
    const value = Number(String(minutes).replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? Math.round(value * 60) : 0;
};

/** Seconds a `Recipe` stores -> the minutes the form shows. */
const minutesOf = (seconds) => (seconds > 0 ? String(Math.round(seconds / 60)) : '');

/** A stored record (or a bare `Recipe`) -> the form's strings. */
const formOf = (record) => {
    const recipe = record?.recipe ?? record ?? {};
    const yields = recipe.estimatedFor;
    const ingredients = (recipe.ingredients ?? []).map((line) => ({
        name: line.name ?? '',
        quantity:
            line.quantity === undefined || line.quantity === null
                ? ''
                : String(line.quantity),
        unit: line.unit ?? '',
        note: line.note ?? '',
    }));

    return {
        title: recipe.title ?? '',
        persons: yields?.persons ? String(yields.persons) : '',
        quantity: yields?.quantity ? String(yields.quantity) : '',
        yieldName: yields?.name ?? '',
        prepTime: minutesOf(recipe.prepTimeS),
        cookTime: minutesOf(recipe.cookTimeS),
        ingredients: ingredients.length ? ingredients : [emptyIngredient()],
        steps: (recipe.steps ?? []).join('\n'),
        // Reopening an existing recipe never carries a picture with it: the
        // stored one is only replaced if the household picks another.
        photo: undefined,
    };
};

/** The body both routes expect: a `Recipe` draft, nothing else. */
const draftOf = (form) => ({
    recipe: {
        title: form.title,
        estimatedFor: {
            persons: form.persons,
            quantity: form.quantity,
            name: form.yieldName.trim() || undefined,
        },
        prepTimeS: secondsOf(form.prepTime),
        cookTimeS: secondsOf(form.cookTime),
        // A row without a name is a row nobody filled in: the two empty ones a
        // human leaves behind are not ingredients.
        ingredients: form.ingredients
            .filter((line) => line.name.trim())
            .map((line) => ({
                name: line.name,
                quantity: line.quantity,
                unit: line.unit,
                note: line.note,
            })),
        steps: form.steps.split('\n').filter((step) => step.trim()),
    },
});
/**
 * Write or change a recipe, by hand.
 *
 * `record` is the library record being edited (anything the browser holds), or
 * `null` for a new one: the same form, the same route shape (`POST /api/recipes`
 * versus `PUT /api/recipes/:id`). The validation that matters lives in
 * `skills/recipes/draft.ts` — this only refuses to send the two things a recipe
 * cannot be without (a title, an ingredient), so a typo never costs a round trip.
 *
 * An error is shown **inside** the dialog, not in the tab: a rejected draft is a
 * problem with the fields in front of the user.
 */
export const RecipeDialog = ({ open, record, onClose, onSaved }) => {
    const { t } = useTranslation();
    const [form, setForm] = useState(emptyForm);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    /** A photo is being resized in the browser: the save button waits for it. */
    const [resizing, setResizing] = useState(false);
    /** Why the last picked file was refused (a HEIC, a picture too detailed). */
    const [photoError, setPhotoError] = useState('');
    const isEdit = !!record?.id;

    // Reopening always starts from what is stored, never from a stale draft.
    useEffect(() => {
        if (!open) return;
        setForm(record ? formOf(record) : emptyForm());
        setError('');
        setPhotoError('');
    }, [open, record]);

    const patch = (fields) => setForm((current) => ({ ...current, ...fields }));

    /**
     * What the preview shows: the photo just picked, the one the server serves
     * today (`photoUrl`), or — after a removal — the page's own picture, which is
     * what the record falls back to (`imageUrl` is provenance and an edit never
     * destroys it).
     */
    const previewUrl =
        form.photo === undefined
            ? (record?.photoUrl ?? record?.imageUrl)
            : (form.photo?.dataUrl ?? record?.imageUrl);
    /**
     * There is something to remove — and only that: an untouched recipe offers it
     * when the server has a photo, a touched one when a picture is currently
     * picked (after a removal, there is nothing left to remove).
     */
    const canRemove = form.photo === undefined ? !!record?.photoUrl : !!form.photo;

    /** A picked file, resized here — the server caps what it accepts, not more. */
    const pickPhoto = async (event) => {
        const file = event.target.files?.[0];
        // Same file twice in a row must be possible after a failure.
        event.target.value = '';
        if (!file) return;

        setPhotoError('');
        setResizing(true);
        try {
            patch({ photo: await resizeRecipeImage(file) });
        } catch (e) {
            setPhotoError(
                e?.code === 'too-big'
                    ? t('recipes.photo.tooBig')
                    : t('recipes.photo.failed')
            );
        } finally {
            setResizing(false);
        }
    };

    const patchIngredient = (index, fields) =>
        setForm((current) => ({
            ...current,
            ingredients: current.ingredients.map((line, i) =>
                i === index ? { ...line, ...fields } : line
            ),
        }));

    const removeIngredient = (index) =>
        setForm((current) => ({
            ...current,
            ingredients: current.ingredients.filter((_, i) => i !== index),
        }));

    const addIngredient = () =>
        setForm((current) => ({
            ...current,
            ingredients: [...current.ingredients, emptyIngredient()],
        }));

    const namedIngredients = form.ingredients.filter((line) =>
        line.name.trim()
    );
    const canSave = !!form.title.trim() && namedIngredients.length > 0;

    const save = async () => {
        if (!canSave) return;

        setBusy(true);
        setError('');
        try {
            const body = JSON.stringify({
                ...draftOf(form),
                // The photo rides beside the recipe, and only when it was
                // touched: absent = keep the stored one, `null` = remove it. It
                // never enters the `Recipe` payload.
                ...(form.photo === undefined
                    ? {}
                    : { imageData: form.photo?.dataUrl ?? null }),
            });
            const res = isEdit
                ? await apiStrict(`recipes/${record.id}`, {
                      method: 'PUT',
                      body,
                  })
                : await apiStrict('recipes', { method: 'POST', body });
            onSaved?.(res?.recipe ?? null);
            onClose();
        } catch (e) {
            setError(e?.message ?? t('recipes.saveFailed'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
            <DialogTitle>
                {isEdit ? t('recipes.editTitle') : t('recipes.newTitle')}
            </DialogTitle>
            <DialogContent dividers>
                <Stack spacing={2}>
                    {!!error && (
                        <Alert severity="error" onClose={() => setError('')}>
                            {error}
                        </Alert>
                    )}
                    <TextField
                        autoFocus
                        fullWidth
                        size="small"
                        label={t('recipes.field.title')}
                        value={form.title}
                        onChange={(e) => patch({ title: e.target.value })}
                    />

                    {/* The household's own photo: resized here (the browser is
                        the only place that can), sent in the envelope beside the
                        recipe, and never carried inside it. */}
                    <Stack direction="row" spacing={2} alignItems="center">
                        <Box
                            sx={{
                                width: 120,
                                height: 90,
                                flexShrink: 0,
                                borderRadius: 1,
                                border: '1px dashed',
                                borderColor: 'divider',
                                bgcolor: 'action.hover',
                                overflow: 'hidden',
                            }}
                        >
                            {!!previewUrl && (
                                <RecipeImage
                                    url={previewUrl}
                                    sx={{
                                        width: '100%',
                                        height: '100%',
                                        objectFit: 'cover',
                                    }}
                                />
                            )}
                        </Box>
                        <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                            <Stack
                                direction="row"
                                spacing={1}
                                useFlexGap
                                flexWrap="wrap"
                            >
                                <Button
                                    size="small"
                                    variant="outlined"
                                    component="label"
                                    startIcon={<AddAPhotoOutlinedIcon />}
                                    disabled={busy || resizing}
                                >
                                    {previewUrl
                                        ? t('recipes.photo.change')
                                        : t('recipes.photo.add')}
                                    <input
                                        type="file"
                                        accept="image/*"
                                        hidden
                                        onChange={pickPhoto}
                                    />
                                </Button>
                                {canRemove && (
                                    <Button
                                        size="small"
                                        color="error"
                                        startIcon={<DeleteOutlineIcon />}
                                        disabled={busy || resizing}
                                        onClick={() => patch({ photo: null })}
                                    >
                                        {t('recipes.photo.remove')}
                                    </Button>
                                )}
                            </Stack>
                            <Typography
                                variant="caption"
                                color={photoError ? 'error' : 'text.secondary'}
                            >
                                {photoError ||
                                    (resizing
                                        ? t('recipes.photo.resizing')
                                        : form.photo?.bytes
                                          ? t('recipes.photo.size', {
                                                size: Math.round(
                                                    form.photo.bytes / 1024
                                                ),
                                            })
                                          : t('recipes.photo.hint'))}
                            </Typography>
                        </Stack>
                    </Stack>

                    {/* What the dish yields and how long it takes: the two
                        things a `Recipe` carries beside its lines. */}
                    <Stack
                        direction={{ xs: 'column', sm: 'row' }}
                        spacing={1}
                        useFlexGap
                        flexWrap="wrap"
                    >
                        <TextField
                            size="small"
                            type="number"
                            label={t('recipes.field.persons')}
                            value={form.persons}
                            onChange={(e) => patch({ persons: e.target.value })}
                            slotProps={{
                                htmlInput: { min: 0, inputMode: 'numeric' },
                            }}
                            sx={{ width: { xs: '100%', sm: 120 } }}
                        />
                        <TextField
                            size="small"
                            type="number"
                            label={t('recipes.field.yieldQuantity')}
                            value={form.quantity}
                            onChange={(e) =>
                                patch({ quantity: e.target.value })
                            }
                            slotProps={{
                                htmlInput: { min: 0, inputMode: 'numeric' },
                            }}
                            sx={{ width: { xs: '100%', sm: 120 } }}
                        />
                        <TextField
                            size="small"
                            label={t('recipes.field.yieldName')}
                            value={form.yieldName}
                            onChange={(e) =>
                                patch({ yieldName: e.target.value })
                            }
                            sx={{ flexGrow: 1, minWidth: 140 }}
                        />
                        <TextField
                            size="small"
                            type="number"
                            label={t('recipes.field.prepTime')}
                            value={form.prepTime}
                            onChange={(e) =>
                                patch({ prepTime: e.target.value })
                            }
                            slotProps={{
                                htmlInput: { min: 0, inputMode: 'numeric' },
                            }}
                            sx={{ width: { xs: '100%', sm: 150 } }}
                        />
                        <TextField
                            size="small"
                            type="number"
                            label={t('recipes.field.cookTime')}
                            value={form.cookTime}
                            onChange={(e) =>
                                patch({ cookTime: e.target.value })
                            }
                            slotProps={{
                                htmlInput: { min: 0, inputMode: 'numeric' },
                            }}
                            sx={{ width: { xs: '100%', sm: 150 } }}
                        />
                    </Stack>

                    <Divider />

                    <Box>
                        <Typography variant="subtitle2" gutterBottom>
                            {t('recipe.ingredients')}
                        </Typography>
                        <Stack spacing={1}>
                            {form.ingredients.map((line, index) => (
                                <Stack
                                    key={index}
                                    direction="row"
                                    spacing={1}
                                    useFlexGap
                                    flexWrap="wrap"
                                    alignItems="center"
                                >
                                    <TextField
                                        size="small"
                                        label={t('common.name')}
                                        value={line.name}
                                        onChange={(e) =>
                                            patchIngredient(index, {
                                                name: e.target.value,
                                            })
                                        }
                                        sx={{ flexGrow: 1, minWidth: 140 }}
                                    />
                                    <TextField
                                        size="small"
                                        label={t('shopping.quantity')}
                                        value={line.quantity}
                                        onChange={(e) =>
                                            patchIngredient(index, {
                                                quantity: e.target.value,
                                            })
                                        }
                                        slotProps={{
                                            htmlInput: {
                                                min: 0,
                                                step: 'any',
                                                inputMode: 'decimal',
                                            },
                                        }}
                                        sx={{ width: 100 }}
                                    />
                                    <TextField
                                        size="small"
                                        label={t('shopping.unit')}
                                        value={line.unit}
                                        onChange={(e) =>
                                            patchIngredient(index, {
                                                unit: e.target.value,
                                            })
                                        }
                                        sx={{ width: 120 }}
                                    />
                                    <TextField
                                        size="small"
                                        label={t('shopping.note')}
                                        value={line.note}
                                        onChange={(e) =>
                                            patchIngredient(index, {
                                                note: e.target.value,
                                            })
                                        }
                                        sx={{ flexGrow: 1, minWidth: 120 }}
                                    />
                                    <Tooltip title={t('common.delete')}>
                                        {/* A span keeps the tooltip alive on the
                                            disabled state (the last row). */}
                                        <span>
                                            <IconButton
                                                size="small"
                                                color="error"
                                                aria-label={t('common.delete')}
                                                disabled={
                                                    form.ingredients.length === 1
                                                }
                                                onClick={() =>
                                                    removeIngredient(index)
                                                }
                                            >
                                                <DeleteOutlineIcon fontSize="small" />
                                            </IconButton>
                                        </span>
                                    </Tooltip>
                                </Stack>
                            ))}
                        </Stack>
                        <Button
                            size="small"
                            startIcon={<AddIcon />}
                            sx={{ mt: 1 }}
                            onClick={addIngredient}
                        >
                            {t('recipes.addIngredient')}
                        </Button>
                    </Box>

                    <Divider />

                    <TextField
                        fullWidth
                        multiline
                        minRows={4}
                        label={t('recipe.steps')}
                        helperText={t('recipes.stepsHint')}
                        value={form.steps}
                        onChange={(e) => patch({ steps: e.target.value })}
                    />
                </Stack>
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} disabled={busy}>
                    {t('common.cancel')}
                </Button>
                <Button
                    variant="contained"
                    disabled={busy || resizing || !canSave}
                    onClick={save}
                >
                    {t('common.save')}
                </Button>
            </DialogActions>
        </Dialog>
    );
};

export default RecipeDialog;