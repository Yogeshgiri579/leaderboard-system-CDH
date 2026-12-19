import React, { useState, useEffect, useCallback } from 'react';
import {
  fetchLeaderboard,
  verifyAdminSecret,
  resyncUser,
  checkJobStatus,
} from '../services/api';
import UserSubmitModal from './UserSubmitModal';

const STORAGE_KEY = 'leadboard_admin_secret';

export default function AdminPanel() {
  const [secret, setSecret] = useState(() => sessionStorage.getItem(STORAGE_KEY) || '');
  const [inputSecret, setInputSecret] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [search, setSearch] = useState('');
  const [syncingIds, setSyncingIds] = useState({});
  const [statusMsg, setStatusMsg] = useState('');
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const data = await fetchLeaderboard({ batch: 'All', timeframe: 'all-time' });
      setUsers(data.users || []);
    } catch (err) {
      console.error('Failed to load users:', err);
    } finally {
      setLoadingUsers(false);
    }
  }, []);

  useEffect(() => {
    if (!secret) return;
    setAuthLoading(true);
    verifyAdminSecret(secret)
      .then(() => {
        setIsAuthenticated(true);
        loadUsers();
      })
      .catch(() => {
        sessionStorage.removeItem(STORAGE_KEY);
        setSecret('');
        setIsAuthenticated(false);
      })
      .finally(() => setAuthLoading(false));
  }, [secret, loadUsers]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      await verifyAdminSecret(inputSecret.trim());
      sessionStorage.setItem(STORAGE_KEY, inputSecret.trim());
      setSecret(inputSecret.trim());
      setIsAuthenticated(true);
    } catch {
      setAuthError('Invalid admin secret. Please try again.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem(STORAGE_KEY);
    setSecret('');
    setIsAuthenticated(false);
  };

  const pollJobUntilDone = async (jobId, userId, userName) => {
    const maxAttempts = 40;
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const job = await checkJobStatus(jobId);
        if (job.status === 'completed') {
          setStatusMsg(`Resync completed for ${userName}!`);
          setSyncingIds((prev) => ({ ...prev, [userId]: false }));
          loadUsers();
          return;
        }
        if (job.status === 'failed') {
          setStatusMsg(`Resync failed for ${userName}: ${job.error || 'Unknown error'}`);
          setSyncingIds((prev) => ({ ...prev, [userId]: false }));
          return;
        }
      } catch {
        // continue polling
      }
    }
    setStatusMsg(`Resync timed out for ${userName}. Check server logs.`);
    setSyncingIds((prev) => ({ ...prev, [userId]: false }));
  };

  const handleResync = async (user) => {
    const uid = user._id || user.linkedinUrl;
    setSyncingIds((prev) => ({ ...prev, [uid]: true }));
    setStatusMsg(`Queuing resync for ${user.name}...`);
    try {
      const res = await resyncUser(uid, secret);
      if (res.jobId) {
        setStatusMsg(`Syncing ${user.name} in background...`);
        pollJobUntilDone(res.jobId, uid, user.name);
      } else {
        setStatusMsg(`Resync triggered for ${user.name}.`);
        setSyncingIds((prev) => ({ ...prev, [uid]: false }));
        loadUsers();
      }
    } catch (err) {
      setStatusMsg(err.response?.data?.message || `Failed to resync ${user.name}`);
      setSyncingIds((prev) => ({ ...prev, [uid]: false }));
    }
  };

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      (u.name && u.name.toLowerCase().includes(q)) ||
      (u.batch && u.batch.toLowerCase().includes(q)) ||
      (u.linkedinUsername && u.linkedinUsername.toLowerCase().includes(q))
    );
  });

  if (!isAuthenticated) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', padding: '1rem' }}>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '2rem', width: '100%', maxWidth: '400px', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem', color: '#0f172a' }}>Admin Panel</h2>
          <p style={{ margin: '0 0 1.25rem', fontSize: '0.875rem', color: '#64748b' }}>Enter your admin secret to manage and resync profiles.</p>
          <form onSubmit={handleLogin}>
            <input
              type="password"
              placeholder="Admin Secret"
              value={inputSecret}
              onChange={(e) => setInputSecret(e.target.value)}
              required
              style={{ width: '100%', padding: '0.625rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', marginBottom: '0.75rem', boxSizing: 'border-box' }}
            />
            {authError && <div style={{ color: '#dc2626', fontSize: '0.8125rem', marginBottom: '0.75rem' }}>{authError}</div>}
            <button type="submit" className="btn btn-dark" disabled={authLoading} style={{ width: '100%', justifyContent: 'center' }}>
              {authLoading ? 'Verifying...' : 'Sign In'}
            </button>
          </form>
          <div style={{ marginTop: '1rem', textAlign: 'center' }}>
            <a href="/" style={{ fontSize: '0.8125rem', color: '#475569', textDecoration: 'none' }}>← Back to Leaderboard</a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-wrap">
      <header className="header">
        <div className="header-inner">
          <div className="brand">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span className="brand-name">CloudDevOpsHub</span>
                <span className="brand-tag">Admin Panel</span>
              </div>
              <div className="brand-sub">Submit &amp; Resync User Profiles</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
            <a href="/" className="btn" style={{ background: '#f1f5f9', color: '#0f172a', textDecoration: 'none' }}>View Leaderboard</a>
            <button className="btn btn-dark" onClick={() => setIsSubmitOpen(true)}>+ Submit Profile</button>
            <button className="btn" onClick={handleLogout} style={{ background: '#fee2e2', color: '#991b1b' }}>Logout</button>
          </div>
        </div>
      </header>

      <main className="main" style={{ paddingTop: '1.5rem', paddingBottom: '3rem' }}>
        {statusMsg && (
          <div style={{ marginBottom: '1rem', padding: '0.75rem 1rem', borderRadius: '8px', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e40af', fontSize: '0.875rem' }}>
            {statusMsg}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '1rem', flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: '1.125rem', color: '#0f172a' }}>Registered Users ({filteredUsers.length})</h2>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              type="text"
              placeholder="Search name, batch, handle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', minWidth: '240px' }}
            />
            <button className="btn" onClick={loadUsers} style={{ background: '#f1f5f9', color: '#0f172a' }}>Refresh</button>
          </div>
        </div>

        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #e2e8f0', background: '#f8fafc', color: '#475569' }}>
                <th style={{ padding: '0.75rem 1rem' }}>Name</th>
                <th style={{ padding: '0.75rem 1rem' }}>Batch</th>
                <th style={{ padding: '0.75rem 1rem' }}>Points (All-Time)</th>
                <th style={{ padding: '0.75rem 1rem' }}>LinkedIn</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loadingUsers ? (
                <tr><td colSpan="5" style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>Loading users...</td></tr>
              ) : filteredUsers.length === 0 ? (
                <tr><td colSpan="5" style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>No users found.</td></tr>
              ) : (
                filteredUsers.map((u) => {
                  const uid = u._id || u.linkedinUrl;
                  const isSyncing = !!syncingIds[uid];
                  return (
                    <tr key={uid} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '0.75rem 1rem', fontWeight: 600, color: '#0f172a' }}>{u.name}</td>
                      <td style={{ padding: '0.75rem 1rem', color: '#475569' }}>{u.batch || 'Batch 45'}</td>
                      <td style={{ padding: '0.75rem 1rem', color: '#0f172a' }}>{u.totalPoints ?? u.points ?? 0}</td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <a href={u.linkedinUrl} target="_blank" rel="noreferrer" style={{ color: '#2563eb', textDecoration: 'none' }}>
                          {u.linkedinUsername || 'Profile'}
                        </a>
                      </td>
                      <td style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>
                        <button
                          className="btn btn-dark"
                          disabled={isSyncing}
                          onClick={() => handleResync(u)}
                          style={{ padding: '0.375rem 0.75rem', fontSize: '0.8125rem' }}
                        >
                          {isSyncing ? 'Syncing...' : 'Resync'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </main>

      <UserSubmitModal
        isOpen={isSubmitOpen}
        onClose={() => setIsSubmitOpen(false)}
        onSuccess={() => {
          loadUsers();
          setStatusMsg('User profile submitted and synced!');
        }}
      />
    </div>
  );
}
