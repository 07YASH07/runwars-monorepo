import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Notice, Section } from '@strideclash/ui';
import { config } from '../config';
import { usePageTitle } from '../components/Layout';
import { clearSignOutIntent } from '../portal/auth';

const LAST_UPDATED = '15 November 2026';

function DraftNotice() {
  return (
    <Notice tone="warning" title="Draft">
      This document describes how StrideClash works today. It is a draft and will be reviewed before StrideClash leaves
      beta.
    </Notice>
  );
}

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  usePageTitle(title);
  return (
    <Section level={1} eyebrow="Legal" title={title}>
      <p className="muted small">Last updated {LAST_UPDATED}</p>
      <DraftNotice />
      <div className="prose">{children}</div>
    </Section>
  );
}

function ContactLine() {
  return config.supportEmail ? (
    <>
      email us at <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>
    </>
  ) : (
    <>
      use the options on our <Link to="/contact">contact page</Link>
    </>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Privacy policy">
      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> your email address and a securely hashed password, or your Google account
          identity if you sign in with Google.
        </li>
        <li>
          <strong>Profile:</strong> display name, runner class, colour, bio, and any profile or cover photo you upload.
        </li>
        <li>
          <strong>Activities:</strong> the GPS route, distance, activity type and time of each run, walk or ride you
          record, and the zones it claims.
        </li>
        <li>
          <strong>Live position:</strong> while the app is open and connected, your current position is shared with
          other players so they can see active runners on the map.
        </li>
        <li>
          <strong>Community content:</strong> posts, photos, likes, comments and who you follow.
        </li>
        <li>
          <strong>Notifications:</strong> a device token so we can send you alerts, such as when a rival takes one of
          your zones.
        </li>
      </ul>

      <h2>What other players can see</h2>
      <p>
        Your display name, runner class, colour, bio, photos, totals (distance, activities, zones and area), your
        zones on the map, your posts, comments and likes, and your followers and following lists. Your detailed GPS
        routes are private to you.
      </p>

      <h2>How we use it</h2>
      <p>
        To run the game: calculating distances and zones, deciding zone battles, building leaderboards, showing the
        community feed and sending notifications. We do not sell your data and we do not show advertising.
      </p>

      <h2>Where it is stored</h2>
      <p>
        We use service providers to run StrideClash: Render (application hosting), Supabase (database), Google
        Firebase (Google sign-in and photo storage) and Expo (push notifications). They process data on our behalf.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>You can edit your profile and delete your posts and comments in the app at any time.</li>
        <li>You can turn off notifications and location access in your phone’s settings.</li>
        <li>
          You can delete your account and data yourself — see <Link to="/delete-account">account deletion</Link>.
        </li>
      </ul>

      <h2>Contact</h2>
      <p>
        For privacy questions, <ContactLine />.
      </p>
    </LegalPage>
  );
}

export function Terms() {
  return (
    <LegalPage title="Terms of use">
      <h2>The beta</h2>
      <p>
        StrideClash is beta software. Features may change, and game data such as zones, rankings and coins may be
        adjusted or reset while we fix problems.
      </p>

      <h2>Play safely</h2>
      <p>
        You are responsible for your own safety. Obey traffic laws, stay aware of your surroundings, respect private
        property and never enter places you are not allowed to be. Don’t use the app while driving.
      </p>

      <h2>Play fair</h2>
      <p>
        Record only real activities you did yourself. Faking GPS data, using vehicles for runs or walks, or using more
        than one account to gain an advantage is not allowed. We may remove results or suspend accounts that break
        these rules.
      </p>

      <h2>Your content</h2>
      <p>
        You keep ownership of what you post. By posting, you let us display it within StrideClash. Don’t post content
        that is illegal, hateful, harassing, sexually explicit or that infringes someone else’s rights; we may remove it.
      </p>

      <h2>Coins and rewards</h2>
      <p>Arena coins and unlockable items have no cash value and cannot be bought, sold or exchanged for money.</p>

      <h2>Contact</h2>
      <p>
        Questions about these terms? <ContactLine />.
      </p>
    </LegalPage>
  );
}

export function DeleteAccount() {
  usePageTitle('Delete your account');
  return (
    <Section level={1} eyebrow="Your data" title="Delete your StrideClash account">
      <div className="prose">
        <h2>How to delete your account</h2>
        <p>
          <Link to="/login?next=%2Fapp%2Fsettings">Log in on this website</Link> and open <strong>Settings → Security →
          Delete account</strong>. You confirm with your password and by typing DELETE. Deletion happens immediately and
          cannot be undone.
        </p>
        <Notice tone="warning" title="Accounts that use Google sign-in">
          The website does not support Google sign-in yet, and deletion from inside the Android app arrives with the next
          app update. Until then, <ContactLine /> from the email address on your account and we will delete it for you.
        </Notice>

        <h2>What deletion removes</h2>
        <p>
          Your profile, recorded activities and routes, zones, posts (including other people’s comments and likes on
          them), your comments, likes and follows, your XP, achievements, notifications and season results. Zones you
          held disappear from the map and you are removed from leaderboards. Every device signed in to your account is
          signed out.
        </p>
        <p>
          Photos you uploaded (avatar, cover and post photos) are deleted from our photo storage. When that cannot happen
          automatically, our team removes them within 30 days.
        </p>

        <h2>What we keep</h2>
        <p>
          Some records involve other players or our safety work, so they are kept without your profile: battles you took
          part in (so your opponent keeps their history; the outline of your zone is erased), reports and moderation
          decisions, and our staff audit log. They refer to your account only by an internal id. We also keep a record
          that the account was deleted, with no email or name in it.
        </p>

        <h2>Before you go</h2>
        <p>
          You can also just delete individual posts or comments, sign out of every device from Settings, or turn off
          location access and notifications in your phone’s settings, without closing your account.
        </p>
      </div>
    </Section>
  );
}

export function AccountDeleted() {
  usePageTitle('Account deleted');
  useEffect(() => clearSignOutIntent(), []);
  return (
    <Section level={1} eyebrow="Your data" title="Your account has been deleted">
      <div className="prose">
        <p role="status">Your StrideClash account and its data have been permanently deleted, and every device has been signed out.</p>
        <p>
          Thanks for running with us. <Link to="/">Back to the home page</Link>
        </p>
      </div>
    </Section>
  );
}

export function NotFound() {
  usePageTitle('Page not found');
  return (
    <Section level={1} title="Page not found">
      <p className="muted">We couldn’t find that page.</p>
      <Link to="/">Go to the home page</Link>
    </Section>
  );
}
