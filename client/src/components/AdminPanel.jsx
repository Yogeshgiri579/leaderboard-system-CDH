import React, { useState, useEffect, useCallback } from 'react';
import {
  fetchLeaderboard,
  fetchBadgesCatalog,
  verifyAdminSecret,
  resyncUser,
  updateUser,
  deleteUser,
  checkJobStatus,
} from '../services/api';
import UserSubmitModal from './UserSubmitModal';
import UserPostsModal from './UserPostsModal';
import HexBadge from './HexBadge';

const DEFAULT_BADGE_CATALOG = [
  { id: 'MOD_01', code: 'MODULE 01', title: 'FOUNDATIONS', subtitle: '& AI', color: '#00838f' },
  { id: 'MOD_02', code: 'MODULE 02', title: 'LINUX', subtitle: 'UBUNTU + GCP', color: '#d84315' },
  { id: 'MOD_03', code: 'MODULE 03', title: 'AWS', subtitle: 'SERVICES', color: '#ef6c00' },
  { id: 'MOD_04', code: 'MODULE 04', title: 'CI/CD', subtitle: 'GIT & JENKINS', color: '#c2185b' },
  { id: 'MOD_05', code: 'MODULE 05', title: 'DOCKER', subtitle: '& KUBERNETES', color: '#0288d1' },
  { id: 'MOD_06', code: 'MODULE 06', title: 'TF', subtitle: '& ANSIBLE', color: '#512da8' },
  { id: 'MOD_07', code: 'MODULE 07', title: 'PYTHON', subtitle: '& AUTOMATION', color: '#2e7d32' },
  { id: 'MOD_08', code: 'MODULE 08', title: 'AZURE', subtitle: 'AZOPS & GENAI', color: '#1565c0' },
  { id: 'MOD_09', code: 'MODULE 09', title: 'CAPSTONE', subtitle: '5 REAL PROJECTS', color: '#6a1b9a' },
  { id: 'MOD_10', code: 'MODULE 10', title: 'CAREER', subtitle: '& REFERRALS', color: '#b71c1c' },
];

const STORAGE_KEY = 'leadboard_admin_secret';

const STAGE_LABELS = {
  queued: 'Job Queued in Server Worker...',
  scraping: 'Scraping up to 20 recent LinkedIn posts via Apify...',
  analyzing: 'Auditing posts with AI Batch Inference...',
  evaluating_badges: 'Evaluating 10-Module Batch 45 Curriculum Badges...',
  ranking: 'Calculating cohort rank & awarding leaderboard points...',
  done: 'Verification & Badge Evaluation Complete!',
};

export default function AdminPanel() {
  const [secret, setSecret] = useState(() => sessionStorage.getItem(STORAGE_KEY) || '');
  const [inputSecret, setInputSecret] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [users, setUsers] = useState([]);
  const [badgeCatalog, setBadgeCatalog] = useState(DEFAULT_BADGE_CATALOG);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [search, setSearch] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Modals
  const [isSubmitOpen, setIsSubmitOpen] = useState(false);
  const [selectedUserPosts, setSelectedUserPosts] = useState(null);
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({
    name: '',
    batch: '',
    linkedinUrl: '',
    totalPoints: 0,
    weeklyPoints: 0,
    tags: '',
    unlockedBadgeIds: [],
  });
  const [savingEdit, setSavingEdit] = useState(false);

  // Full Resync Progress Modal state
  const [resyncModal, setResyncModal] = useState(null);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const [data, cat] = await Promise.all([
        fetchLeaderboard({ batch: 'All', timeframe: 'all-time' }),
        badgeCatalog.length ? Promise.resolve(null) : fetchBadgesCatalog().catch(() => null),
      ]);
      setUsers(data.users || []);
      const list = cat?.badges || cat?.catalog || cat?.modules;
      if (Array.isArray(list) && list.length > 0) setBadgeCatalog(list);
    } catch (err) {
      console.error('Failed to load users:', err);
    } finally {
      setLoadingUsers(false);
    }
  }, [badgeCatalog.length]);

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

  const pollJobUntilDone = async (jobId, user) => {
    const maxAttempts = 50;
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const job = await checkJobStatus(jobId);
        const stage = job.stage || (job.status === 'completed' ? 'done' : 'scraping');
        const progress = job.progress ?? (job.status === 'completed' ? 100 : Math.min(90, 20 + i * 5));

        if (job.status === 'completed') {
          setResyncModal({
            user: job.result?.user || user,
            stage: 'done',
            progress: 100,
            message: STAGE_LABELS.done,
            result: job.result || null,
            error: null,
            loading: false,
          });
          setStatusMsg(`Resync completed for ${user.name}!`);
          loadUsers();
          return;
        }
        if (job.status === 'failed') {
          setResyncModal((prev) => prev ? {
            ...prev,
            loading: false,
            error: job.error || 'Sync job failed.',
          } : null);
          setStatusMsg(`Resync failed for ${user.name}: ${job.error || 'Unknown error'}`);
          return;
        }

        setResyncModal((prev) => prev ? {
          ...prev,
          stage,
          progress,
          message: job.message || STAGE_LABELS[stage] || 'Syncing profile...',
        } : null);
      } catch {
        // continue polling
      }
    }
    setResyncModal((prev) => prev ? {
      ...prev,
      loading: false,
      error: 'Resync timed out. Please refresh to check updated scores.',
    } : null);
  };

  const handleResync = async (user) => {
    const uid = user._id || user.linkedinUrl;
    setResyncModal({
      user,
      stage: 'queued',
      progress: 10,
      message: STAGE_LABELS.queued,
      result: null,
      error: null,
      loading: true,
    });
    try {
      const res = await resyncUser(uid, secret);
      if (res.jobId) {
        pollJobUntilDone(res.jobId, user);
      } else {
        setResyncModal((prev) => prev ? { ...prev, stage: 'done', progress: 100, loading: false, result: res } : null);
        loadUsers();
      }
    } catch (err) {
      const msg = err.response?.data?.message || `Failed to resync ${user.name}`;
      setResyncModal((prev) => prev ? { ...prev, loading: false, error: msg } : null);
    }
  };

  const openEditModal = (user) => {
    setEditingUser(user);
    setEditForm({
      name: user.name || '',
      batch: user.batch || 'Batch 45',
      linkedinUrl: user.linkedinUrl || '',
      totalPoints: user.totalPoints ?? user.points ?? 0,
      weeklyPoints: user.weeklyPoints ?? 0,
      tags: Array.isArray(user.tags) ? user.tags.join(', ') : '',
      unlockedBadgeIds: Array.isArray(user.unlockedBadges)
        ? user.unlockedBadges.map((b) => b.badgeId || b.id).filter(Boolean)
        : [],
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    try {
      const uid = editingUser._id || editingUser.linkedinUrl;
      const tagsArray = editForm.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await updateUser(
        uid,
        {
          name: editForm.name,
          batch: editForm.batch,
          linkedinUrl: editForm.linkedinUrl,
          totalPoints: Number(editForm.totalPoints) || 0,
          weeklyPoints: Number(editForm.weeklyPoints) || 0,
          tags: tagsArray,
          unlockedBadgeIds: editForm.unlockedBadgeIds,
        },
        secret
      );
      setStatusMsg(`Updated ${editForm.name} successfully.`);
      setEditingUser(null);
      loadUsers();
    } catch (err) {
      setStatusMsg(err.response?.data?.message || 'Failed to update user.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (user) => {
    if (!window.confirm(`Delete "${user.name}" and all their posts from the leaderboard?`)) return;
    try {
      const uid = user._id || user.linkedinUrl;
      await deleteUser(uid, secret);
      setStatusMsg(`Deleted ${user.name}.`);
      loadUsers();
    } catch (err) {
      setStatusMsg(err.response?.data?.message || `Failed to delete ${user.name}.`);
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
              <div className="brand-sub">CRUD Users, Assign Badges &amp; Resync Profiles</div>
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
                <th style={{ padding: '0.75rem 1rem' }}>Points (All / Wk)</th>
                <th style={{ padding: '0.75rem 1rem' }}>Badges / Tags</th>
                <th style={{ padding: '0.75rem 1rem' }}>LinkedIn</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loadingUsers ? (
                <tr><td colSpan="6" style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>Loading users...</td></tr>
              ) : filteredUsers.length === 0 ? (
                <tr><td colSpan="6" style={{ padding: '1.5rem', textAlign: 'center', color: '#64748b' }}>No users found.</td></tr>
              ) : (
                filteredUsers.map((u) => {
                  const uid = u._id || u.linkedinUrl;
                  return (
                    <tr key={uid} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '0.75rem 1rem', fontWeight: 600, color: '#0f172a' }}>{u.name}</td>
                      <td style={{ padding: '0.75rem 1rem', color: '#475569' }}>{u.batch || 'Batch 45'}</td>
                      <td style={{ padding: '0.75rem 1rem', color: '#0f172a' }}>
                        {u.totalPoints ?? u.points ?? 0} / {u.weeklyPoints ?? 0}
                      </td>
                      <td style={{ padding: '0.75rem 1rem', color: '#475569', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {Array.isArray(u.tags) && u.tags.length > 0 ? u.tags.join(', ') : '—'}
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <a href={u.linkedinUrl} target="_blank" rel="noreferrer" style={{ color: '#2563eb', textDecoration: 'none' }}>
                          {u.linkedinUsername || 'Profile'}
                        </a>
                      </td>
                      <td style={{ padding: '0.75rem 1rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '0.4rem' }}>
                          <button
                            className="btn"
                            onClick={() => setSelectedUserPosts(u)}
                            style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', background: '#f1f5f9', color: '#0f172a' }}
                          >
                            Posts
                          </button>
                          <button
                            className="btn"
                            onClick={() => openEditModal(u)}
                            style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', background: '#e0f2fe', color: '#0369a1' }}
                          >
                            Edit
                          </button>
                          <button
                            className="btn btn-dark"
                            onClick={() => handleResync(u)}
                            style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem' }}
                          >
                            Resync
                          </button>
                          <button
                            className="btn"
                            onClick={() => handleDelete(u)}
                            style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', background: '#fee2e2', color: '#991b1b' }}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </main>

      {/* Edit User Modal */}
      {editingUser && (
        <div className="modal-overlay fade-in" onClick={() => !savingEdit && setEditingUser(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px', width: '95%', borderRadius: '16px' }}>
            <h3 style={{ margin: '0 0 1rem', fontSize: '1.125rem', color: '#0f172a' }}>Edit User: {editingUser.name}</h3>
            <form onSubmit={handleSaveEdit} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>Name</label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>Batch</label>
                <input
                  type="text"
                  value={editForm.batch}
                  onChange={(e) => setEditForm({ ...editForm, batch: e.target.value })}
                  style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>LinkedIn URL</label>
                <input
                  type="url"
                  required
                  value={editForm.linkedinUrl}
                  onChange={(e) => setEditForm({ ...editForm, linkedinUrl: e.target.value })}
                  style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>Total Points</label>
                  <input
                    type="number"
                    value={editForm.totalPoints}
                    onChange={(e) => setEditForm({ ...editForm, totalPoints: e.target.value })}
                    style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>Weekly Points</label>
                  <input
                    type="number"
                    value={editForm.weeklyPoints}
                    onChange={(e) => setEditForm({ ...editForm, weeklyPoints: e.target.value })}
                    style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                  />
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.35rem' }}>
                  Unlock 10-Module Badges (Click to toggle)
                </label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'center', background: '#0f172a', padding: '0.75rem', borderRadius: '10px' }}>
                  {badgeCatalog.map((b) => {
                    const isUnlocked = editForm.unlockedBadgeIds.includes(b.id);
                    return (
                      <div
                        key={b.id}
                        onClick={() => {
                          setEditForm((prev) => ({
                            ...prev,
                            unlockedBadgeIds: isUnlocked
                              ? prev.unlockedBadgeIds.filter((id) => id !== b.id)
                              : [...prev.unlockedBadgeIds, b.id],
                          }));
                        }}
                        style={{
                          cursor: 'pointer',
                          transform: isUnlocked ? 'scale(1.05)' : 'scale(0.95)',
                          transition: 'transform 0.15s ease',
                        }}
                        title={`Click to ${isUnlocked ? 'lock' : 'unlock'} ${b.title}`}
                      >
                        <HexBadge
                          badge={b}
                          isUnlocked={isUnlocked}
                          size="md"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: '#475569', marginBottom: '0.25rem' }}>Tags (comma-separated)</label>
                <input
                  type="text"
                  placeholder="e.g. Docker, Kubernetes, Terraform"
                  value={editForm.tags}
                  onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })}
                  style={{ width: '100%', padding: '0.5rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.5rem' }}>
                <button type="button" className="btn" onClick={() => setEditingUser(null)} disabled={savingEdit} style={{ background: '#f1f5f9', color: '#0f172a' }}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-dark" disabled={savingEdit}>
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full Resync Progress & Result Modal */}
      {resyncModal && (
        <div className="modal-overlay fade-in" onClick={() => !resyncModal.loading && setResyncModal(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '520px', width: '95%', borderRadius: '16px' }}>
            <h3 style={{ margin: '0 0 0.25rem', fontSize: '1.15rem', color: '#0f172a' }}>
              Resyncing: {resyncModal.user?.name}
            </h3>
            <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: '#64748b' }}>
              {resyncModal.message}
            </p>

            {/* Progress Bar */}
            <div style={{ width: '100%', height: '8px', background: '#e2e8f0', borderRadius: '999px', overflow: 'hidden', marginBottom: '1rem' }}>
              <div style={{ width: `${resyncModal.progress}%`, height: '100%', background: resyncModal.error ? '#dc2626' : '#0f172a', transition: 'width 0.4s ease' }} />
            </div>

            {resyncModal.error && (
              <div style={{ padding: '0.75rem', borderRadius: '8px', background: '#fee2e2', color: '#991b1b', fontSize: '0.85rem', marginBottom: '1rem' }}>
                {resyncModal.error}
              </div>
            )}

            {!resyncModal.loading && !resyncModal.error && (
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '1rem', marginBottom: '1rem', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', textAlign: 'center' }}>
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Scraped Posts</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#0f172a' }}>
                    {resyncModal.user?.totalPostsScraped ?? resyncModal.result?.totalPostsScraped ?? '—'}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Verified Posts</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#16a34a' }}>
                    {resyncModal.user?.verifiedPostsCount ?? resyncModal.result?.verifiedPostsCount ?? '—'}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Total Points</div>
                  <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#2563eb' }}>
                    {resyncModal.user?.totalPoints ?? resyncModal.user?.points ?? 0}
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              {!resyncModal.loading && !resyncModal.error && (
                <button
                  className="btn"
                  style={{ background: '#e0f2fe', color: '#0369a1' }}
                  onClick={() => {
                    const u = resyncModal.user;
                    setResyncModal(null);
                    setSelectedUserPosts(u);
                  }}
                >
                  View Scraped Posts &amp; Badges
                </button>
              )}
              <button
                className="btn btn-dark"
                disabled={resyncModal.loading}
                onClick={() => setResyncModal(null)}
              >
                {resyncModal.loading ? 'Syncing...' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      <UserSubmitModal
        isOpen={isSubmitOpen}
        onClose={() => setIsSubmitOpen(false)}
        onSuccess={() => {
          loadUsers();
          setStatusMsg('User profile submitted and synced!');
        }}
        onViewPosts={(u) => {
          if (u) setSelectedUserPosts(u);
        }}
      />

      <UserPostsModal
        user={selectedUserPosts}
        onClose={() => setSelectedUserPosts(null)}
      />
    </div>
  );
}
