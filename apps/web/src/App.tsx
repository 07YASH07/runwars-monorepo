import { Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import Home from './pages/Home';
import About from './pages/About';
import Features from './pages/Features';
import HowItWorks from './pages/HowItWorks';
import Leaderboard from './pages/Leaderboard';
import Community from './pages/Community';
import Player from './pages/Player';
import News from './pages/News';
import Download from './pages/Download';
import Contact from './pages/Contact';
import { AccountDeleted, DeleteAccount, NotFound, Privacy, Terms } from './pages/Legal';
import { LoginPage, RegisterPage } from './portal/AuthPages';
import { PortalLayout } from './portal/PortalLayout';
import Dashboard from './portal/Dashboard';
import Activities from './portal/Activities';
import Zones from './portal/Zones';
import Feed from './portal/Feed';
import Friends from './portal/Friends';
import Settings from './portal/Settings';
import Battles from './portal/Battles';
import MyReports from './portal/MyReports';
import Notifications from './portal/Notifications';

/** Public website routes plus the signed-in player portal under /app. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="about" element={<About />} />
        <Route path="features" element={<Features />} />
        <Route path="how-it-works" element={<HowItWorks />} />
        <Route path="leaderboard" element={<Leaderboard />} />
        <Route path="community" element={<Community />} />
        <Route path="players/:id" element={<Player />} />
        <Route path="news" element={<News />} />
        <Route path="download" element={<Download />} />
        <Route path="contact" element={<Contact />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="terms" element={<Terms />} />
        <Route path="delete-account" element={<DeleteAccount />} />
        <Route path="account-deleted" element={<AccountDeleted />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="app" element={<PortalLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="activities" element={<Activities />} />
          <Route path="zones" element={<Zones />} />
          <Route path="battles" element={<Battles />} />
          <Route path="reports" element={<MyReports />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="feed" element={<Feed />} />
          <Route path="friends" element={<Friends />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
