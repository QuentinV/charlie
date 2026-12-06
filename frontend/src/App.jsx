import React from 'react';
import {
    BrowserRouter as Router,
    Routes,
    Route,
    useLocation,
} from 'react-router-dom';
import { theme } from './theme';
import { HomePage } from './pages/Home';
import { NotFoundPage } from './pages/NotFound';
import {
    Box,
    Button,
    CircularProgress,
    ThemeProvider,
    CssBaseline,
    Typography,
    useMediaQuery,
    useTheme,
} from '@mui/material';
import { Menu } from './components/Menu';
import { Footer } from './components/Footer';
import { BottomNav } from './components/BottomNav';
import { DiscoveryPage } from './pages/Discovery';
import { ProvidersPage } from './pages/Providers';
import { AutomationsPage } from './pages/Automations';
import { RoomPage } from './pages/Room';
import { DevicePage } from './pages/Device';
import { AiPage } from './pages/AiPage';
import { ShoppingPage } from './pages/Shopping';
import { RecipesPage } from './pages/Recipes';
import { VisionPage } from './pages/Vision';
import { TimersPage } from './pages/Timers';
import { DashboardPage } from './pages/Dashboard';
import { useUnit } from 'effector-react';
import { ActivitiesPage } from './pages/Activities';
import { EchoPage } from './pages/Echo';
import { MemoryPage } from './pages/Memory';
import { settings } from './state/settings';
import { useSetting } from './state/settingsHooks';
import SettingsPage from './pages/Settings';
import { MusicsPage } from './pages/Musics';
import { auth } from './state/auth';
import { AuthGate } from './components/AuthGate';
import { subscribePush } from './api/push';
import { useTranslation, withTranslation } from 'react-i18next';

// Probe protection status before anything else: when auth is enabled every
// other endpoint (settings included) requires a token.
auth.checkFx();

// Without a boundary, any uncaught error in a route (render or effect) makes
// React unmount the whole tree — i.e. a blank page. This keeps the shell and
// shows the actual error instead.
class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { error: null };
    }

    static getDerivedStateFromError(error) {
        return { error };
    }

    componentDidCatch(error, info) {
        console.error('Page error:', error, info);
    }

    render() {
        if (this.state.error) {
            return (
                <Box
                    sx={{
                        p: 3,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        alignItems: 'flex-start',
                    }}
                >
                    <Typography variant="h6" color="error">
                        {this.props.t('errors.pageError')}
                    </Typography>
                    <Typography
                        variant="body2"
                        sx={{
                            fontFamily: 'monospace',
                            whiteSpace: 'pre-wrap',
                            opacity: 0.8,
                        }}
                    >
                        {String(
                            this.state.error?.message ?? this.state.error
                        )}
                    </Typography>
                    <Button
                        variant="outlined"
                        onClick={() => this.setState({ error: null })}
                    >
                        {this.props.t('common.retry')}
                    </Button>
                </Box>
            );
        }
        return this.props.children;
    }
}

const LocalizedErrorBoundary = withTranslation()(ErrorBoundary);

function LoadingScreen() {
    const { t } = useTranslation();
    return (
        <Box
            sx={{
                height: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <CircularProgress
                aria-label={t('common.loading')}
                size={48}
                thickness={4}
            />
        </Box>
    );
}

export default function App() {
    const authState = useUnit(auth.$auth);
    const loadingSettings = useUnit(settings.loadFx.pending);
    const settingsLoaded = useUnit(settings.$loaded);
    const showAiAsk = useSetting('experimental.ai.ask.show');

    // Settings are themselves protected: only fetch them once the app is
    // usable (protection off, or a valid token is stored).
    const canLoadSettings =
        !authState.loading && (!authState.enabled || authState.authenticated);

    React.useEffect(() => {
        if (canLoadSettings && !settingsLoaded && !loadingSettings) {
            settings.loadFx();
        }
    }, [canLoadSettings, settingsLoaded, loadingSettings]);

    React.useEffect(() => {
        if (canLoadSettings) subscribePush();
    }, [canLoadSettings]);

    if (authState.loading) {
        return (
            <ThemeProvider theme={theme}>
                <CssBaseline />
                <LoadingScreen />
            </ThemeProvider>
        );
    }

    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            <Router>
                <AuthGate>
                    {settingsLoaded ? (
                        <AppLayout showAiAsk={showAiAsk} />
                    ) : (
                        <LoadingScreen />
                    )}
                </AuthGate>
            </Router>
        </ThemeProvider>
    );
}

/** @param {{ showAiAsk?: boolean }} props */
function AppLayout({ showAiAsk }) {
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
    const location = useLocation();
    const isAiRoute = location.pathname === '/ai';
    const isHomeRoute = location.pathname === '/';
    const showAi = showAiAsk && !isAiRoute;
    // The add-room shortcut is a home-page action only.
    const showAddRoom = isHomeRoute;

    return (
        <Box
            sx={{
                flexGrow: 1,
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                minHeight: 0,
            }}
        >
            <Box sx={{ flexGrow: 0 }}>
                <Menu />
            </Box>
            <Box
                sx={{
                    px: { xs: 1.5, sm: 2, md: 3 },
                    py: { xs: 1.5, sm: 2 },
                    flexGrow: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'auto',
                    minHeight: 0,
                    minWidth: 0,
                    maxWidth: { md: '1200px', lg: '1400px' },
                    mx: 'auto',
                    width: '100%',
                    boxSizing: 'border-box',
                    pb: { xs: 2, sm: 2, md: 3 },
                }}
                className="overlay smooth-scroll"
            >
                <Box sx={{ flexGrow: 1, minHeight: 0 }} className="page-enter">
                    <LocalizedErrorBoundary key={location.pathname}>
                    <Routes>
                        <Route path="/" element={<HomePage />} />
                        <Route path="/discovery" element={<DiscoveryPage />} />
                        <Route path="/room/:id" element={<RoomPage />} />
                        <Route path="/device/:id" element={<DevicePage />} />
                        <Route
                            path="/automations"
                            element={<AutomationsPage />}
                        />
                        <Route path="/ai" element={<AiPage />} />
                        <Route
                            path="/activities"
                            element={<ActivitiesPage />}
                        />
                        <Route path="/memory" element={<MemoryPage />} />
                        <Route path="/shopping" element={<ShoppingPage />} />
                        <Route path="/recipes" element={<RecipesPage />} />
                        <Route path="/timers" element={<TimersPage />} />
                        <Route path="/vision" element={<VisionPage />} />
                        <Route path="/echos" element={<EchoPage />} />
                        <Route path="/dashboard" element={<DashboardPage />} />
                        <Route path="/musics" element={<MusicsPage />} />
                        <Route path="/settings" element={<SettingsPage />} />
                        <Route path="/providers" element={<ProvidersPage />} />
                        <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                    </LocalizedErrorBoundary>
                </Box>
            </Box>
            {/* Bottom action row: add room (home only) + AI chat (gated by its setting) */}
            {(showAddRoom || showAi) && (
                <Box
                    sx={{
                        flexGrow: 0,
                        marginTop: 'auto',
                        display: 'flex',
                        width: '100%',
                        px: { xs: 2, sm: 3 },
                        pb: { xs: 1, sm: 2 },
                        boxSizing: 'border-box',
                    }}
                >
                    <Box sx={{ width: '100%', maxWidth: 1400, mx: 'auto' }}>
                        <Footer showAi={showAi} showAddRoom={showAddRoom} />
                    </Box>
                </Box>
            )}
            {isMobile && <BottomNav />}
        </Box>
    );
}
