import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import * as api from '../services/api';
import { getSessionToken } from '../services/firebase';
import './AdminStats.css';

const NO_SOURCE = '(direct / none)';
const formatNumber = value => Number(value).toLocaleString('en-US');

/** One row per source with its count in each window, biggest 30-day source first. */
function mergeSources(windows, field) {
  const bySource = new Map();
  windows.forEach((window, index) => {
    for (const { source, count } of window[field]) {
      const key = source ?? NO_SOURCE;
      if (!bySource.has(key)) bySource.set(key, windows.map(() => 0));
      bySource.get(key)[index] = count;
    }
  });
  return [...bySource.entries()]
    .map(([source, counts]) => ({ source, counts }))
    .sort((a, b) => b.counts[b.counts.length - 1] - a.counts[a.counts.length - 1]
      || b.counts[0] - a.counts[0]
      || a.source.localeCompare(b.source));
}

function SourceTable({ title, windows, field }) {
  const rows = useMemo(() => mergeSources(windows, field), [windows, field]);

  return (
    <section className="admin-card">
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="admin-empty">Nothing recorded yet.</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>utm_source</th>
              {windows.map(window => <th key={window.days}>{window.days} days</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.source}>
                <td className={row.source === NO_SOURCE ? 'admin-muted' : ''}>{row.source}</td>
                {row.counts.map((count, index) => (
                  <td key={windows[index].days}>{formatNumber(count)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Totals({ windows }) {
  const rows = [
    { label: 'Total searches', value: w => w.totalSearches, strong: true },
    { label: 'Anonymous (free) searches', value: w => w.anonymousSearches, indent: true },
    { label: 'Logged-in searches', value: w => w.loggedInSearches, indent: true },
    { label: 'Unique anonymous visitors who searched', value: w => w.uniqueAnonymousVisitors, strong: true },
    { label: 'New signups', value: w => w.totalSignups, strong: true },
  ];

  return (
    <section className="admin-card">
      <h2>Totals</h2>
      <table className="admin-table">
        <thead>
          <tr>
            <th />
            {windows.map(window => <th key={window.days}>Last {window.days} days</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.label} className={row.indent ? 'admin-indent' : ''}>
              <td className={row.strong ? 'admin-strong' : ''}>{row.label}</td>
              {windows.map(window => (
                <td key={window.days} className={row.strong ? 'admin-strong' : ''}>
                  {formatNumber(row.value(window))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function AdminStats() {
  const { isAuthConfigured, user, initializing, signInWithGoogle, signOut } = useAuth();
  const [stats, setStats] = useState(null);
  const [state, setState] = useState('idle'); // idle | loading | ready | forbidden | error
  const [signInError, setSignInError] = useState('');

  useEffect(() => {
    document.title = 'SiteScope stats';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    api.setAuthTokenProvider(getSessionToken);
    return () => meta.remove();
  }, []);

  const load = useCallback(async () => {
    setState('loading');
    try {
      setStats(await api.getAdminStats());
      setState('ready');
    } catch (err) {
      setState(err.response?.status === 403 ? 'forbidden' : 'error');
    }
  }, []);

  useEffect(() => {
    if (user) load();
  }, [user, load]);

  const handleSignIn = async () => {
    setSignInError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      if (err.code !== 'auth/popup-closed-by-user') setSignInError('Sign-in failed. Try again.');
    }
  };

  let body;
  if (!isAuthConfigured) {
    body = <p className="admin-note">Sign-in is not configured in this environment.</p>;
  } else if (initializing) {
    body = <p className="admin-note">Loading…</p>;
  } else if (!user) {
    body = (
      <section className="admin-card admin-narrow">
        <h2>Sign in</h2>
        <p>Use the admin account to view stats.</p>
        <button type="button" className="admin-button" onClick={handleSignIn}>
          Sign in with Google
        </button>
        {signInError && <p className="admin-error">{signInError}</p>}
      </section>
    );
  } else if (state === 'forbidden') {
    body = (
      <section className="admin-card admin-narrow">
        <h2>Not authorized</h2>
        <p>{user.email} is not an admin account, or its email is not verified.</p>
        <button type="button" className="admin-button admin-button--plain" onClick={signOut}>
          Sign out
        </button>
      </section>
    );
  } else if (state === 'error') {
    body = (
      <section className="admin-card admin-narrow">
        <h2>Could not load stats</h2>
        <p>The server did not answer. It may be waking up — try again in a moment.</p>
        <button type="button" className="admin-button" onClick={load}>Try again</button>
      </section>
    );
  } else if (!stats) {
    body = <p className="admin-note">Loading stats…</p>;
  } else {
    body = (
      <>
        <Totals windows={stats.windows} />
        <div className="admin-grid">
          <SourceTable title="Searches by utm_source" windows={stats.windows} field="searchesBySource" />
          <SourceTable title="New signups by utm_source" windows={stats.windows} field="signupsBySource" />
        </div>
        {stats.truncated && (
          <p className="admin-error">
            Very high volume: only the first 50,000 rows per table were read, so totals may be low.
          </p>
        )}
        <p className="admin-footnote">
          A search is an address search that reached the parcel lookup; clicking a parcel on the map
          is not counted. Sources are each visitor&rsquo;s first landing link. Updated{' '}
          {new Date(stats.generatedAt).toLocaleString()} (refreshes at most once a minute).
        </p>
      </>
    );
  }

  return (
    <div className="admin-page">
      <header className="admin-header">
        <div>
          <h1>SiteScope stats</h1>
          {user && <span className="admin-muted">{user.email}</span>}
        </div>
        <div className="admin-header-actions">
          {user && state === 'ready' && (
            <button type="button" className="admin-button admin-button--plain" onClick={load}>
              Refresh
            </button>
          )}
          <a href="/app" className="admin-link">&larr; Back to SiteScope</a>
        </div>
      </header>
      {state === 'loading' && stats && <p className="admin-note">Refreshing…</p>}
      {body}
    </div>
  );
}
