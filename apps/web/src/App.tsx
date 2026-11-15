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
import { DeleteAccount, NotFound, Privacy, Terms } from './pages/Legal';

/** Public website routes. The player portal (/app/*) arrives in Phase 3. */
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
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
