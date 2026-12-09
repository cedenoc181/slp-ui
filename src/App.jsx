import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useParams, matchPath } from 'react-router-dom';
import { trackPageview } from './data/services/analytics';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SHOW_ANALYTICS_LAB } from './data/constants/featureFlags';

import ApiTestPage from './components/ApiTestPage';
import ProtectedRoute from './components/ProtectedRoute';
import OffseasonGate from './components/OffseasonGate';


// Home page component imports//
import Header from './components/Header';
import FreeWeekBanner from './components/FreeWeekBanner';
import AlertSignInModal from './components/AlertSignInModal';
import Hero from './components/Hero';
import GameTicker from './components/GameTicker';
import ProofStrip from './components/ProofStrip';
import StatsPreview from './components/StatsPreview';
import PredictionsTeaser from './components/PredictionsTeaser';
import HowItWorks from './components/HowItWorks';
import TeamsCarousel from './components/TeamsCarousel';
// import About from './components/About';
// import Features from './components/Features';
// import FeaturedArticle from './components/FeaturedArticles';
import Footer from './components/Footer';
import NotFound from './components/NotFound';

// More info page imports//
import AboutPage from './components/pages/About-Us/AboutPage';
import FeaturesPage from './components/pages/About-Us/FeaturesPage';
import ContactPage from './components/pages/About-Us/ContactPage';
import UnsubscribePage from './components/pages/About-Us/UnsubscribePage';

// Account page imports
import AccountPage from './components/pages/Account/AccountPage';
import SettingsPage from './components/pages/Account/SettingsPage';
import ResetPasswordPage from './components/pages/Account/ResetPasswordPage';
import VerifyEmailPage from './components/pages/Account/VerifyEmailPage';

// Admin page imports//
import AdminPage from './components/pages/Admin/AdminPage';
import ArticleEditor from './components/pages/Admin/ArticleEditor';
import ModelPerformancePage from './components/pages/Admin/ModelPerformancePage';
import WinterMoneylinePage from './components/pages/Admin/WinterMoneylinePage';
import MarketWatchBoard from './components/pages/MarketWatch/MarketWatchBoard';
import MarketWatchGame from './components/pages/MarketWatch/MarketWatchGame';
import PredictionAuditPage from './components/pages/Admin/PredictionAuditPage';
import CampaignsPage from './components/pages/Admin/CampaignsPage';

// Education page imports//
import Glossary from './components/pages/Education/GlossaryPage';
import FAQPage from './components/pages/Education/FAQPage';
import HowToUsePage from './components/pages/Education/HowToUsePage';
import ResponsibleGaming from './components/pages/Education/responsibleGaming';

// Research page imports//
import Blogs from './components/pages/Research/blog';
import BlogPost from './components/pages/Research/blog-post';
import Articles from './components/pages/Research/articles';
import ArticlesPost from './components/pages/Research/ArticlesPost';
import DsBaseball from './components/pages/Research/ds_baseball';

// Legal page imports//
import TermsOfUse from './components/legal/termsofuse';
import PrivacyPolicy from './components/legal/PrivacyPolicy';

// Stats page imports//
import MLBStandings from './components/pages/Stats/mlb-standings/mlbStandings';
import MLBSchedule from './components/pages/Stats/mlb-schedule/mlbSchedule';
import MatchupDetail from './components/pages/Stats/mlb-schedule/MatchupDetail';
import MatchupDetailAnalysis from './components/pages/Stats/mlb-schedule/MatchupDetailAnalysis';
import TeamAnalytics from './components/pages/Stats/team-analytics/teamAnalytics';
import PlayerAnalytics from './components/pages/Stats/player-analytics/playerAnalytics';
import PlayerProfileStats from './components/pages/Stats/player-analytics/playerProfileStats';
import WinterLayout from './components/pages/Winter/WinterLayout';
import WinterGamePage from './components/pages/Winter/GamePage';
import WinterTeamPage from './components/pages/Winter/TeamPage';
import WinterPlayerPage from './components/pages/Winter/PlayerPage';
import AnalyticsLab from './components/pages/Stats/chart-explorer/analyticsLab';

// Predictions
import PredictionsOverview from './components/pages/predictions/PredictionsOverview';
import GameProps from './components/pages/predictions/GameProps';
import PitcherProps from './components/pages/predictions/PitcherProps';
import BatterProps from './components/pages/predictions/BatterProps';
import BetLibrary from './components/pages/predictions/BetLibrary';
import Lab from './components/pages/predictions/Lab';
import ScoutDesk from './components/pages/predictions/ScoutDesk';
import TrustLedger from './components/pages/predictions/TrustLedger';
import UpgradePage from './components/pages/Account/UpgradePage';

// Products directory
import ProductsPage from './components/pages/Products/ProductsPage';
import TerminalLanding from './components/pages/Products/TerminalLanding';
import TerminalPage from './components/pages/Terminal/TerminalPage';
import TerminalShell from './components/pages/Terminal/TerminalShell';
import TrustLedgerLanding from './components/pages/Products/TrustLedgerLanding';
import BetLibraryLanding from './components/pages/Products/BetLibraryLanding';
import CheckoutSuccessPage from './components/pages/Account/CheckoutSuccessPage';

// styling imports
import './styles/chalkboard.css';

// Home-page-styles//
import './styles/home-page-styling/header.css';
import './styles/home-page-styling/hero.css';
// import './styles/home-page-styling/featured-articles.css';
// import './styles/home-page-styling/about.css';
// import './styles/home-page-styling/features.css';
import './styles/home-page-styling/footer.css';

// Stats-page-styles//
import './styles/stats-page-styling/mlb-schedule.css';
import './styles/stats-page-styling/matchup-detail.css';
import './styles/stats-page-styling/team-analytics.css';
import './styles/stats-page-styling/mlb-standings.css';
import './styles/stats-page-styling/player-analytics.css';
import './styles/stats-page-styling/batter-stats.css';
import './styles/stats-page-styling/player-profile.css';
import './styles/stats-page-styling/chart-explorer.css';
import './styles/stats-page-styling/stats-terminal-theme.css';


//Insights-page-styles//
import './styles/insights-page-styling/blog-page.css';
import './styles/insights-page-styling/articles.css';
import './styles/insights-page-styling/ds_baseball-page.css';

//Education-page-styles//
import './styles/education-page-styling/faq.css';
import './styles/education-page-styling/glossary.css';
import './styles/education-page-styling/howtouse.css';
import './styles/education-page-styling/responsibleGaming-page.css';

//More-info-page-styles//
import './styles/more-page-styling/about-page.css';
import './styles/more-page-styling/features-page.css';
import './styles/more-page-styling/contact-page.css';

//Account-page-styles//
import './styles/account-page-styling/account-page.css';
import './styles/account-page-styling/settings-page.css';

//Products-page-styles//
import './styles/products-page-styling/products.css';

//Admin-page-styles//
import './styles/admin-page-styling/admin.css';

// Legal-page-styles//
import './styles/legal-page-styling/legal.css';


// Swaps a renamed path prefix, keeping the rest of the path, query and hash
// (e.g. /mlb-schedule/745123/analysis?x=1 → /schedule/745123/analysis?x=1).
function LegacyRedirect({ from, to }) {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${to}${pathname.slice(from.length)}${search}${hash}`} replace />;
}

// Signed-in visitors land on the Terminal instead of the marketing homepage.
function HomeRoute() {
  const { isAuthenticated } = useAuth();
  return isAuthenticated ? <Navigate to="/terminal" replace /> : <HomePage />;
}

// Signed-in users get every route inside the Terminal frame (top bar, ticker,
// rail) — the dashboard at /terminal, any feature page in its main area.
// Signed-out visitors get the routes as-is under the marketing Header. Nothing
// renders while a stored session is being restored, so a returning user never
// sees a page mount outside the frame and then remount inside it.
function AppFrame({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return null;
  return isAuthenticated ? <TerminalShell>{children}</TerminalShell> : children;
}

// /winter/:league (the retired league home) → that league on the Schedule.
function WinterLeagueRedirect() {
  const { league } = useParams();
  return <Navigate to={`/schedule?league=sdc&winter=${encodeURIComponent(league)}`} replace />;
}

// Admin-only pages that should look like they don't exist to anyone else.
function AdminOr404({ children }) {
  const { isAdmin, loading } = useAuth();
  if (loading) return null;
  return isAdmin ? children : <NotFound />;
}

// Home page component
function HomePage() {
  return (
    <>
      <GameTicker />
      <Hero />
      <ProofStrip />
      <PredictionsTeaser />
      <HowItWorks />
      <StatsPreview />
      <TeamsCarousel />
    </>
  );
}

const PAGE_TITLES = [
  { path: '/',                          title: 'Home' },
  { path: '/schedule',                 title: 'Schedule' },
  { path: '/schedule/:gameId',              title: 'Matchup Detail' },
  { path: '/schedule/:gameId/analysis',     title: 'Advanced Analysis' },
  { path: '/standings',                title: 'Standings' },
  { path: '/team-analytics',           title: 'Team Analytics' },
  { path: '/team-analytics/:teamName', title: 'Team Analytics', param: 'teamName' },
  { path: '/player-analytics',         title: 'Player Analytics' },
  { path: '/analytics-explorer',       title: 'Analytics Lab' },
  { path: '/player/:nameSlug',         title: 'Player Profile', param: 'nameSlug' },
  { path: '/winter/:league',                   title: 'Winter Ball' },
  { path: '/winter/:league/games/:gamePk',     title: 'Winter Ball Game' },
  { path: '/winter/:league/teams/:teamId',     title: 'Winter Ball Team' },
  { path: '/winter/:league/players/:playerId', title: 'Winter Ball Player' },
  { path: '/sandlot-insider',          title: 'Sandlot Insider' },
  { path: '/sandlot-insider/:slug',    title: 'Sandlot Insider Article' },
  { path: '/blogs',                    title: 'Blogs' },
  { path: '/blogs/:slug',              title: 'Blog Post' },
  { path: '/data-science',             title: 'Data Science' },
  { path: '/glossary',                 title: 'Glossary' },
  { path: '/faqs',                     title: 'FAQs' },
  { path: '/how-to-use',              title: 'How To Use' },
  { path: '/responsible-gaming',       title: 'Responsible Gaming' },
  { path: '/about',                    title: 'About Us' },
  { path: '/features',                 title: 'Features' },
  { path: '/contact',                  title: 'Contact' },
  // { path: '/account',                  title: 'My Account' },
  // { path: '/account/settings',         title: 'Account Settings' },
  { path: '/terms-of-use',            title: 'Terms of Use' },
  { path: '/privacy-policy',          title: 'Privacy Policy' },
  { path: '/admin',                    title: 'Admin' },
  { path: '/admin/new',               title: 'Admin – New Article' },
  { path: '/admin/edit/:id',          title: 'Admin – Edit Article' },
  { path: '/admin/prediction-audit',  title: 'Admin – Prediction Audit' },
  { path: '/admin/winter-moneyline',  title: 'Admin – Winter League Moneyline' },
  { path: '/market-watch',            title: 'Market Watch' },
  { path: '/market-watch/:gamePk',    title: 'Market Watch Game' },
  { path: '/market-watch/cbpc/:gamePk', title: 'Market Watch Winter Game' },
  { path: '/predictions',             title: 'Predictions' },
  { path: '/predictions/games',       title: 'Game Props' },
  { path: '/predictions/pitchers',    title: 'Pitcher Props' },
  { path: '/predictions/batters',     title: 'Batter Props' },
  { path: '/predictions/bet-library', title: 'Bet Library' },
  { path: '/predictions/lab',          title: 'Lab' },
  { path: '/predictions/scout-desk',   title: 'Scout AI' },
  { path: '/predictions/trust-ledger', title: 'Trust Ledger' },
  { path: '/products',                title: 'Products' },
  { path: '/products/predictions',    title: 'Predictions' },
  { path: '/products/terminal',       title: 'Terminal' },
  { path: '/terminal',                title: 'Terminal' },
  { path: '/products/trust-ledger',   title: 'Trust Ledger' },
  { path: '/products/bet-library',    title: 'Bet Library' },
  { path: '/unsubscribe',             title: 'Unsubscribe' },
  { path: '/verify-email',            title: 'Verify Email' },
];

const SITE_NAME = 'Sandlot Picks';

function formatParam(raw) {
  return raw
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function getPageTitle(pathname) {
  for (const entry of PAGE_TITLES) {
    const match = matchPath({ path: entry.path, end: true }, pathname);
    if (match) {
      if (entry.param) {
        const paramVal = match.params[entry.param];
        if (paramVal) {
          return `${formatParam(decodeURIComponent(paramVal))} – ${entry.title} | ${SITE_NAME}`;
        }
      }
      return `${entry.title} | ${SITE_NAME}`;
    }
  }
  return SITE_NAME;
}

// Analytics tracker component
function AnalyticsTracker() {
  const location = useLocation();

  useEffect(() => {
    const title = getPageTitle(location.pathname);
    document.title = title;
    trackPageview(location.pathname + location.search, title);
  }, [location]);

  return null;
}

function App() {
  return (
    <Router>
      <AuthProvider>
        <div className="App">
          <AnalyticsTracker />
          <Header />
          <FreeWeekBanner />
          <AlertSignInModal />
          <AppFrame>
          <Routes>
            <Route path="/" element={<HomeRoute />} />
          {/* test route */}
          <Route path="/api-test" element={<ApiTestPage />} />
          {/* More routes */}
          <Route path="/about" element={<AboutPage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/contact" element={<ContactPage />} />

          {/* Account routes */}
          <Route path="/account" element={<AccountPage />} />
          <Route path="/account/settings" element={
            <ProtectedRoute><SettingsPage /></ProtectedRoute>
          } />
          <Route path="/upgrade" element={<UpgradePage />} />
          <Route path="/upgrade/success" element={<ProtectedRoute><CheckoutSuccessPage /></ProtectedRoute>} />
          <Route path="/subscription/success" element={<ProtectedRoute><CheckoutSuccessPage /></ProtectedRoute>} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />

          {/* Stats routes */}
          <Route path="/schedule" element={<MLBSchedule />} />
          <Route path="/schedule/:gameId" element={<MatchupDetail />} />
          <Route path="/schedule/:gameId/analysis" element={<ProtectedRoute><MatchupDetailAnalysis /></ProtectedRoute>} />
          <Route path="/standings" element={<MLBStandings />} />
          {/* Pre-multi-league URLs (bookmarks, articles, search results) */}
          <Route path="/mlb-schedule/*" element={<LegacyRedirect from="/mlb-schedule" to="/schedule" />} />
          <Route path="/mlb-standings/*" element={<LegacyRedirect from="/mlb-standings" to="/standings" />} />
          <Route path="/team-analytics" element={<TeamAnalytics />} />
          <Route path="/team-analytics/:teamName" element={<TeamAnalytics />} />
          <Route path="/player-analytics" element={<PlayerAnalytics />} />
          <Route path="/analytics-explorer" element={SHOW_ANALYTICS_LAB ? <ProtectedRoute><AnalyticsLab /></ProtectedRoute> : <Navigate to="/team-analytics" replace />} />
          <Route path="/player/:nameSlug" element={<PlayerProfileStats />} />

          {/* Winter Ball: Caribbean winter leagues (CBPC), separate from MLB */}
          {/* The league home is retired: the Schedule (and Standings, Team /
              Player Analytics) show its data. Old links land on the Schedule. */}
          <Route path="/winter" element={<Navigate to="/schedule?league=sdc" replace />} />
          <Route path="/winter/:league" element={<WinterLayout />}>
            <Route index element={<WinterLeagueRedirect />} />
            <Route path="games/:gamePk" element={<WinterGamePage />} />
            <Route path="teams/:teamId" element={<WinterTeamPage />} />
            <Route path="players/:playerId" element={<WinterPlayerPage />} />
          </Route>

          {/* Predictions routes */}
          <Route path="/predictions" element={<PredictionsOverview />} />
          {/* Signed-in users: winter game predictions are free, MLB's stay premium (gated inside GameProps). */}
          <Route path="/predictions/games" element={<ProtectedRoute><OffseasonGate winter="free"><GameProps /></OffseasonGate></ProtectedRoute>} />
          <Route path="/predictions/pitchers" element={<ProtectedRoute require="premium"><OffseasonGate><PitcherProps /></OffseasonGate></ProtectedRoute>} />
          <Route path="/predictions/batters" element={<ProtectedRoute require="premium"><OffseasonGate><BatterProps /></OffseasonGate></ProtectedRoute>} />
          <Route path="/predictions/bet-library" element={<ProtectedRoute><BetLibrary /></ProtectedRoute>} />
          <Route path="/predictions/lab" element={<ProtectedRoute require="admin-tools"><Lab /></ProtectedRoute>} />
          {/* Signed-in users: the winter War Room is free, MLB stays premium (gated inside ScoutDesk). */}
          <Route path="/predictions/scout-desk" element={<ProtectedRoute><OffseasonGate winter="free"><ScoutDesk /></OffseasonGate></ProtectedRoute>} />
          {/* Not premium-gated at the route level: the premium/admin/early-access
              allowlist decision is server-side (403), so any authenticated user can
              land here and TrustLedger itself renders the locked/upsell state on 403. */}
          <Route path="/predictions/trust-ledger" element={<ProtectedRoute><TrustLedger /></ProtectedRoute>} />

          {/* Products directory — public, every product gets its own landing page */}
          <Route path="/products" element={<ProductsPage />} />
          {/* Alias of /predictions — kept so the Products directory can nest its
              URL, without moving the canonical /predictions route (other pages
              link straight to /predictions and its /predictions/* sub-routes). */}
          <Route path="/products/predictions" element={<PredictionsOverview />} />
          <Route path="/products/terminal" element={<TerminalLanding />} />

          {/* Terminal — the logged-in dashboard (free + premium panels) */}
          <Route path="/terminal" element={<ProtectedRoute><TerminalPage /></ProtectedRoute>} />
          <Route path="/products/trust-ledger" element={<TrustLedgerLanding />} />
          <Route path="/products/bet-library" element={<BetLibraryLanding />} />

          {/* Education routes */}
          <Route path="/glossary" element={<Glossary />} />
          <Route path="/faqs" element={<FAQPage />} />
          <Route path="/how-to-use" element={<HowToUsePage />} />
          <Route path="/responsible-gaming" element={<ResponsibleGaming />} />

          {/* Insights routes */}
          <Route path="/blogs" element={<Blogs />} />
          <Route path="/blogs/:slug" element={<BlogPost />} />
          <Route path="/sandlot-insider" element={<Articles />} />
          <Route path="/sandlot-insider/:slug" element={<ArticlesPost />} />
          <Route path="/data-science" element={<DsBaseball />} />

          {/* legal routes */}
          <Route path="/terms-of-use" element={<TermsOfUse />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />

          {/* Admin routes */}
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/new" element={<ArticleEditor />} />
          <Route path="/admin/edit/:id" element={<ArticleEditor />} />
          <Route path="/admin/model-performance" element={<ModelPerformancePage />} />
          <Route path="/admin/prediction-audit" element={<PredictionAuditPage />} />
          <Route path="/admin/campaigns" element={<CampaignsPage />} />
          {/* Admin only: the server also answers 403 to non-admins. */}
          <Route path="/admin/winter-moneyline" element={<ProtectedRoute require="admin"><WinterMoneylinePage /></ProtectedRoute>} />
          {/* Market Watch: admins only; anyone else gets the normal 404 (the API also answers 403). */}
          <Route path="/market-watch" element={<AdminOr404><MarketWatchBoard /></AdminOr404>} />
          <Route path="/market-watch/:gamePk" element={<AdminOr404><MarketWatchGame /></AdminOr404>} />
          <Route path="/market-watch/cbpc/:gamePk" element={<AdminOr404><MarketWatchGame sport="cbpc" /></AdminOr404>} />

          {/* Unsubscribe route */}
          <Route path="/unsubscribe" element={<UnsubscribePage />} />

          {/* 404 Catch-all route - must be last */}
          <Route path="*" element={<NotFound />} />
        </Routes>
          </AppFrame>
        <Footer />
      </div>
      </AuthProvider>
    </Router>
  );
}

export default App;
