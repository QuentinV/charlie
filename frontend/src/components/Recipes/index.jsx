import React, { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    Divider,
    IconButton,
    InputAdornment,
    Paper,
    Stack,
    TextField,
    Tooltip,
    Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import AddIcon from '@mui/icons-material/Add';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/Edit';
import ShoppingCartIcon from '@mui/icons-material/ShoppingCart';
import LinkIcon from '@mui/icons-material/Link';
import TimerOutlinedIcon from '@mui/icons-material/TimerOutlined';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { api, apiStrict } from '../../api/charlie';
import { RecipeBody } from '../RecipeBody';
import { RecipeDialog } from './RecipeDialog';
import { RecipeImage } from './RecipeImage';

/** A pasted link or a search term: the field accepts both. */
const isUrl = (value) => /^https?:\/\//i.test((value ?? '').trim());

/** "4.7" â†’ "4,7" (the tab speaks French). */
const frenchNumber = (value) => String(value).replace('.', ',');

/**
 * Seconds → "45 s" / "12 min" / "1 h 30".
 *
 * The words the recipe detail uses for its time chips, kept local for the same
 * reason `frenchNumber` is: a component file only exports components, so a
 * shared display helper is duplicated here rather than exported from
 * `RecipeBody`.
 */
const formatDuration = (seconds) => {
    if (!seconds) return '';
    if (seconds < 60) return `${seconds} s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest}` : `${hours} h`;
};

/**
 * Recettes tab.
 *
 * Search Marmiton (best-rated first), save a recipe to the household library,
 * read it, put its ingredients on the shopping list. The recipe itself is drawn
 * by `RecipeBody` â€” the same component the Scan tab uses, because a recipe read
 * from a photo and one imported from a page are the same shape.
 *
 * Nothing here decides policy: ranking, dedupe and the shopping merge live in
 * `skills/recipes/`, so the voice, the agent and this tab always agree.
 */
export const Recipes = () => {
    const { t } = useTranslation();
    /** A link from the Scan tab lands here with `?recipe=<id>`. */
    const [searchParams, setSearchParams] = useSearchParams();
    const requestedRecipeId = searchParams.get('recipe');
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState('rating');
    const [candidates, setCandidates] = useState([]);
    const [searching, setSearching] = useState(false);
    const [library, setLibrary] = useState([]);
    const [selected, setSelected] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    /** The hand-written editor: `null` closed, `{ record: null }` a new recipe. */
    const [editor, setEditor] = useState(null);
    /** A delete waits for the confirm dialog: the record it would remove. */
    const [removeTarget, setRemoveTarget] = useState(null);
    const [removeError, setRemoveError] = useState('');

    const openEditor = useCallback((record = null) => {
        setError('');
        setNotice('');
        setEditor({ record });
    }, []);

    const loadLibrary = useCallback(async () => {
        const res = await api('recipes?limit=50');
        setLibrary(res?.recipes ?? []);
    }, []);

    useEffect(() => {
        loadLibrary().catch(() =>
            setError(t('recipes.loadFailed'))
        );
    }, [loadLibrary, t]);

    // Opened from a link (`/recipes?recipe=<id>`, e.g. from the Scan tab):
    // fetch it and show it, so the hand-off lands on the recipe itself.
    useEffect(() => {
        if (!requestedRecipeId) return undefined;

        let cancelled = false;
        api(`recipes/${requestedRecipeId}`).then((res) => {
            if (!cancelled && res?.recipe) setSelected(res.recipe);
        });
        return () => {
            cancelled = true;
        };
    }, [requestedRecipeId]);

    /** Closing the dialog drops the deep link too, so a reload does not reopen it. */
    const closeRecipe = useCallback(() => {
        setSelected(null);
        if (!requestedRecipeId) return;

        const next = new URLSearchParams(searchParams);
        next.delete('recipe');
        setSearchParams(next, { replace: true });
    }, [requestedRecipeId, searchParams, setSearchParams]);

    /** One import path for both a saved candidate and a pasted link. */
    const importFrom = useCallback(
        async (payload, candidateId) => {
            setBusy(true);
            setError('');
            setNotice('');
            try {
                const res = await apiStrict('recipes/import', {
                    method: 'POST',
                    body: JSON.stringify(payload),
                });
                const record = res?.recipe;
                if (!record) return;
                setNotice(
                    t('recipes.imported', { title: record.recipe?.title ?? '' })
                );
                if (candidateId) {
                    setCandidates((current) =>
                        current.map((candidate) =>
                            candidate.id === candidateId
                                ? { ...candidate, stored: true }
                                : candidate
                        )
                    );
                }
                await loadLibrary();
                setSelected(record);
            } catch (e) {
                setError(e?.message ?? t('recipes.importFailed'));
            } finally {
                setBusy(false);
            }
        },
        [loadLibrary, t]
    );

    const search = useCallback(async () => {
        const term = query.trim();
        if (!term) return;

        setError('');
        setNotice('');
        // A pasted URL is an import, not a search: no site vocabulary needed.
        if (isUrl(term)) {
            setCandidates([]);
            await importFrom({ url: term });
            return;
        }

        setSearching(true);
        try {
            const res = await api(
                `recipes/search?q=${encodeURIComponent(term)}&sort=${sort}`
            );
            if (res?.error) {
                setError(res.error);
                setCandidates([]);
            } else {
                setCandidates(res?.candidates ?? []);
            }
        } catch (e) {
            setError(e?.message ?? t('recipes.searchFailed'));
        } finally {
            setSearching(false);
        }
    }, [query, sort, importFrom, t]);

    const addToShopping = useCallback(
        async (id) => {
            setBusy(true);
            setError('');
            setNotice('');
            try {
                const res = await apiStrict(
                    `recipes/${id}/actions/add-to-shopping`,
                    { method: 'POST', body: JSON.stringify({}) }
                );
                if (res?.ok === false) {
                    setError(res.error ?? t('recipes.actionFailed'));
                    return;
                }
                setNotice(res?.message ?? t('recipes.shoppingAdded'));
            } catch (e) {
                setError(e?.message ?? t('recipes.actionFailed'));
            } finally {
                setBusy(false);
            }
        },
        [t]
    );

    /**
     * Deleting a recipe is asked twice: the row's bin only **opens** the dialog,
     * and `DELETE /api/recipes/:id` is called from its confirm button alone — a
     * stray tap on a library row must not lose a hand-written recipe.
     */
    const askRemove = useCallback((record) => {
        setRemoveError('');
        setRemoveTarget(record);
    }, []);

    const cancelRemove = useCallback(() => {
        setRemoveTarget(null);
        setRemoveError('');
    }, []);

    const removeConfirmed = useCallback(async () => {
        const id = removeTarget?.id;
        if (!id) return;

        setBusy(true);
        setRemoveError('');
        try {
            await api(`recipes/${id}`, { method: 'DELETE' });
            // Whatever showed the deleted record goes away with it: an editor
            // left open on it would only fail its next save.
            if (selected?.id === id) setSelected(null);
            if (editor?.record?.id === id) setEditor(null);
            setNotice(
                t('recipes.deleted', {
                    title: removeTarget?.recipe?.title ?? '',
                })
            );
            setRemoveTarget(null);
            await loadLibrary();
        } catch (e) {
            // The row is still there: the same dialog retries, with the reason.
            setRemoveError(e?.message ?? t('recipes.deleteFailed'));
        } finally {
            setBusy(false);
        }
    }, [editor, loadLibrary, removeTarget, selected, t]);

    /**
     * The editor wrote a record (`POST /api/recipes`, or `PUT /api/recipes/:id`
     * when it was opened on a stored one): reload the library so the row is
     * there, and open the recipe on **what the server stored** — the folds and the
     * summary are computed there, not here.
     */
    const recipeSaved = useCallback(
        async (record) => {
            if (!record) return;
            setNotice(
                t(editor?.record?.id ? 'recipes.updated' : 'recipes.created', {
                    title: record.recipe?.title ?? '',
                })
            );
            await loadLibrary();
            setSelected(record);
        },
        [editor, loadLibrary, t]
    );

    return (
        <Stack spacing={2}>
            <Box>
                <Typography variant="h5">{t('recipes.title')}</Typography>
                <Typography variant="body2" color="text.secondary">
                    {t('recipes.subtitle')}
                </Typography>
            </Box>

            <Paper variant="outlined" sx={{ p: 1.5 }}>
                <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1}
                    alignItems={{ sm: 'center' }}
                >
                    <TextField
                        fullWidth
                        size="small"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') search();
                        }}
                        placeholder={t('recipes.searchPlaceholder')}
                        InputProps={{
                            startAdornment: (
                                <InputAdornment position="start">
                                    <SearchIcon fontSize="small" />
                                </InputAdornment>
                            ),
                        }}
                    />
                    <Button
                        variant="contained"
                        onClick={search}
                        disabled={searching || busy || !query.trim()}
                        sx={{ minWidth: 120 }}
                    >
                        {searching ? (
                            <CircularProgress size={18} color="inherit" />
                        ) : (
                            t('common.search')
                        )}
                    </Button>
                </Stack>
                <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                    <Chip
                        size="small"
                        label={t('recipes.sortRating')}
                        color={sort === 'rating' ? 'primary' : 'default'}
                        variant={sort === 'rating' ? 'filled' : 'outlined'}
                        onClick={() => setSort('rating')}
                    />
                    <Chip
                        size="small"
                        label={t('recipes.sortRelevance')}
                        color={sort === 'relevance' ? 'primary' : 'default'}
                        variant={sort === 'relevance' ? 'filled' : 'outlined'}
                        onClick={() => setSort('relevance')}
                    />
                </Stack>
            </Paper>

            {!!error && (
                <Alert severity="error" onClose={() => setError('')}>
                    {error}
                </Alert>
            )}
            {!!notice && (
                <Alert severity="success" onClose={() => setNotice('')}>
                    {notice}
                </Alert>
            )}
            {!!candidates.length && (
                <Box>
                    <Typography variant="subtitle1" gutterBottom>
                        {t('recipes.results')}
                    </Typography>
                    <Stack spacing={1}>
                        {candidates.map((candidate) => (
                            <Paper
                                key={candidate.id}
                                variant="outlined"
                                sx={{
                                    p: 1,
                                    display: 'flex',
                                    gap: 1.5,
                                    alignItems: 'center',
                                }}
                            >
                                {candidate.imageUrl && (
                                    <Box
                                        component="img"
                                        src={candidate.imageUrl}
                                        alt=""
                                        sx={{
                                            width: 72,
                                            height: 56,
                                            objectFit: 'cover',
                                            borderRadius: 1,
                                            flexShrink: 0,
                                            bgcolor: 'action.hover',
                                        }}
                                    />
                                )}
                                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                    <Typography variant="subtitle2" noWrap>
                                        {candidate.title}
                                    </Typography>
                                    <Stack direction="row" spacing={1}>
                                        {candidate.category && (
                                            <Typography
                                                variant="caption"
                                                color="text.secondary"
                                                noWrap
                                            >
                                                {candidate.category}
                                            </Typography>
                                        )}
                                        {candidate.rating?.value > 0 && (
                                            <Typography
                                                variant="caption"
                                                color="warning.main"
                                                noWrap
                                            >
                                                {t('recipe.rated', {
                                                    value: frenchNumber(
                                                        candidate.rating.value
                                                    ),
                                                    count: candidate.rating
                                                        .count,
                                                })}
                                            </Typography>
                                        )}
                                    </Stack>
                                </Box>
                                <Tooltip
                                    title={
                                        candidate.stored
                                            ? t('recipes.saved')
                                            : t('recipes.save')
                                    }
                                >
                                    {/* A span keeps the tooltip alive on the disabled state. */}
                                    <span>
                                        <IconButton
                                            size="small"
                                            color="primary"
                                            aria-label={
                                                candidate.stored
                                                    ? t('recipes.saved')
                                                    : t('recipes.save')
                                            }
                                            disabled={busy || candidate.stored}
                                            onClick={() =>
                                                importFrom(
                                                    { url: candidate.url },
                                                    candidate.id
                                                )
                                            }
                                        >
                                            {candidate.stored ? (
                                                <CheckCircleIcon fontSize="small" />
                                            ) : (
                                                <AddIcon fontSize="small" />
                                            )}
                                        </IconButton>
                                    </span>
                                </Tooltip>
                            </Paper>
                        ))}
                    </Stack>
                </Box>
            )}

            <Divider />
            <Box>
                <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    justifyContent="space-between"
                    sx={{ mb: 1 }}
                >
                    <Typography variant="subtitle1">
                        {t('recipes.library')}
                    </Typography>
                    <Button
                        size="small"
                        startIcon={<AddIcon />}
                        disabled={busy}
                        onClick={() => openEditor()}
                    >
                        {t('recipes.write')}
                    </Button>
                </Stack>
                {!library.length ? (
                    <Alert severity="info" variant="outlined">
                        {t('recipes.libraryEmpty')}
                    </Alert>
                ) : (
                    <Stack spacing={1}>
                        {library.map((record) => (
                            <Paper
                                key={record.id}
                                variant="outlined"
                                sx={{
                                    p: 1,
                                    display: 'flex',
                                    gap: 1.5,
                                    alignItems: 'center',
                                }}
                            >
                                {/* The household's photo when there is one, the
                                    page's otherwise: `photoUrl` is a route
                                    behind the auth gate, hence `RecipeImage`. */}
                                {(record.photoUrl ?? record.imageUrl) && (
                                    <RecipeImage
                                        url={record.photoUrl ?? record.imageUrl}
                                        sx={{
                                            width: 72,
                                            height: 56,
                                            objectFit: 'cover',
                                            borderRadius: 1,
                                            flexShrink: 0,
                                            bgcolor: 'action.hover',
                                        }}
                                    />
                                )}
                                <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                                    <Typography variant="subtitle2" noWrap>
                                        {record.recipe?.title}
                                    </Typography>
                                    {/* The row says the two times, not the
                                        summary: what it takes to cook is what
                                        the list is scanned for — the icon says
                                        which of the two it is. */}
                                    <Stack
                                        direction="row"
                                        spacing={1}
                                        alignItems="center"
                                        justifyContent="space-between"
                                        sx={{ mt: 0.5 }}
                                    >
                                        <Stack
                                            direction="row"
                                            spacing={0.5}
                                            useFlexGap
                                            flexWrap="wrap"
                                            sx={{ minWidth: 0 }}
                                        >
                                            {record.recipe?.prepTimeS > 0 && (
                                                <Chip
                                                    size="small"
                                                    variant="outlined"
                                                    icon={<TimerOutlinedIcon />}
                                                    label={formatDuration(
                                                        record.recipe
                                                            .prepTimeS
                                                    )}
                                                />
                                            )}
                                            {record.recipe?.cookTimeS > 0 && (
                                                <Chip
                                                    size="small"
                                                    variant="outlined"
                                                    icon={
                                                        <LocalFireDepartmentIcon />
                                                    }
                                                    label={formatDuration(
                                                        record.recipe
                                                            .cookTimeS
                                                    )}
                                                />
                                            )}
                                        </Stack>
                                        <Stack
                                            direction="row"
                                            spacing={0.5}
                                            sx={{ flexShrink: 0 }}
                                        >
                                            <Button
                                                size="small"
                                                onClick={() =>
                                                    setSelected(record)
                                                }
                                            >
                                                {t('recipes.open')}
                                            </Button>
                                            <Tooltip
                                                title={t(
                                                    'recipes.addToShopping'
                                                )}
                                            >
                                                <IconButton
                                                    size="small"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        addToShopping(record.id)
                                                    }
                                                >
                                                    <ShoppingCartIcon fontSize="small" />
                                                </IconButton>
                                            </Tooltip>
                                        </Stack>
                                    </Stack>
                                </Box>
                            </Paper>
                        ))}
                    </Stack>
                )}
            </Box>
            <Dialog
                open={!!selected}
                onClose={closeRecipe}
                fullWidth
                maxWidth="md"
            >
                <DialogTitle>{selected?.recipe?.title ?? ''}</DialogTitle>
                <DialogContent dividers>
                    <Stack spacing={2}>
                        {(selected?.photoUrl ?? selected?.imageUrl) && (
                            <RecipeImage
                                url={selected.photoUrl ?? selected.imageUrl}
                                sx={{
                                    maxHeight: 260,
                                    width: '100%',
                                    objectFit: 'contain',
                                    bgcolor: 'action.hover',
                                    borderRadius: 2,
                                }}
                            />
                        )}
                        {selected?.recipe && (
                            <RecipeBody
                                recipe={selected.recipe}
                                rating={selected.rating}
                            />
                        )}
                        {selected?.description && (
                            <Typography
                                variant="body2"
                                color="text.secondary"
                                sx={{ whiteSpace: 'pre-wrap' }}
                            >
                                {selected.description}
                            </Typography>
                        )}
                        {selected?.sourceUrl && (
                            <Button
                                size="small"
                                startIcon={<LinkIcon />}
                                href={selected.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                            >
                                {t('recipes.source')}
                            </Button>
                        )}
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button
                        startIcon={<EditIcon />}
                        disabled={busy || !selected?.id}
                        onClick={() => openEditor(selected)}
                    >
                        {t('common.edit')}
                    </Button>
                    <Button
                        startIcon={<ShoppingCartIcon />}
                        disabled={busy || !selected?.id}
                        onClick={() => addToShopping(selected.id)}
                    >
                        {t('recipes.addToShopping')}
                    </Button>
                    <Button
                        startIcon={<DeleteOutlineIcon />}
                        color="error"
                        disabled={busy || !selected?.id}
                        onClick={() => askRemove(selected)}
                    >
                        {t('common.delete')}
                    </Button>
                    <Button onClick={closeRecipe}>
                        {t('common.close')}
                    </Button>
                </DialogActions>
            </Dialog>
            <Dialog
                open={!!removeTarget}
                onClose={cancelRemove}
                maxWidth="xs"
                fullWidth
            >
                <DialogTitle>{t('recipes.deleteTitle')}</DialogTitle>
                <DialogContent>
                    <Stack spacing={2}>
                        {!!removeError && (
                            <Alert
                                severity="error"
                                onClose={() => setRemoveError('')}
                            >
                                {removeError}
                            </Alert>
                        )}
                        <DialogContentText>
                            {t('recipes.deleteWarning', {
                                title: removeTarget?.recipe?.title ?? '',
                            })}
                        </DialogContentText>
                    </Stack>
                </DialogContent>
                <DialogActions>
                    <Button onClick={cancelRemove} disabled={busy}>
                        {t('common.cancel')}
                    </Button>
                    <Button
                        color="error"
                        disabled={busy}
                        onClick={removeConfirmed}
                    >
                        {t('common.delete')}
                    </Button>
                </DialogActions>
            </Dialog>
            <RecipeDialog
                open={!!editor}
                record={editor?.record ?? null}
                onClose={() => setEditor(null)}
                onSaved={recipeSaved}
            />
        </Stack>
    );
};

export default Recipes;