import { useState, useEffect } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import api from '../utils/api';
import { toast } from '../components/Toast/toast';
import { TbShield, TbEdit, TbEye, TbUserPlus, TbKey, TbExternalLink, TbClock, TbUsersGroup, TbChevronDown, TbChevronRight, TbBell, TbPlayerPause, TbPlayerPlay, TbActivity, TbUsers, TbSettings, TbPlugConnected, TbStack2 } from 'react-icons/tb';
import RobotHead from '../components/RobotHead';
import AiSettingsSection from './admin/AiSettingsSection';
import AiHistorySection from './admin/AiHistorySection';
import InventorySection from './admin/InventorySection';
import TelemetrySection from './admin/TelemetrySection';
import { ICON_SIZE } from '../components/actionIcons';
import ConfirmDeleteButton from '../components/ConfirmDeleteButton/ConfirmDeleteButton';
import ConfirmDialog from '../components/ConfirmDialog/ConfirmDialog';
import Paged from '../components/Pager/Paged';
import ApiTokensPanel from '../components/ApiTokens/ApiTokensPanel';
import { formatDuration, formatBytes } from '../utils/formatHuman';
import { headerShellStyle, headerTitleStyle, BackButton, PrimaryButton } from '../components/PageHeader/PageHeader';
// Cloud edition contributes extra admin links here (e.g. Billing). Empty in OSS builds.
import { adminLinks as cloudAdminLinks } from '../cloud';

const _hs0 = { padding: 60, textAlign: 'center', color: 'var(--state-danger)' };
const _hs1 = { minHeight: 'var(--app-h)', backgroundColor: 'var(--bg-app)' };
const _hs2 = { flex: 1 };
const _hs3 = { maxWidth: 900, margin: '0 auto', padding: '32px 20px' };
const _hs4 = { fontSize: 14, fontWeight: 600, marginBottom: 14, display: 'flex', alignItems: 'center', gap: 8 };
const _hs5 = { height: 1, background: 'var(--border-default)', margin: '14px 0' };
const _hs6 = { display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 24 };
const _hs7 = { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' };
const _hs8 = { fontSize: 14, fontWeight: 600, marginBottom: 12 };
const _hs9 = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 };
const _hs10 = { display: 'flex', gap: 8, justifyContent: 'flex-end' };
const _hs11 = { textAlign: 'center', color: 'var(--text-disabled)', marginTop: 40 };
const _hs12 = { width: '100%', borderCollapse: 'collapse', backgroundColor: 'var(--bg-panel)', borderRadius: 8, overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.08)' };
const _hs13 = { borderBottom: '2px solid #e2e8f0' };
const _hs14 = { borderBottom: '1px solid #f1f5f9' };
const _hs15 = { display: 'flex', gap: 4 };
const _hs16 = { display: 'flex', gap: 4, marginTop: 4 };
const _hs17 = { display: 'flex', flexDirection: 'column', gap: 8 };
const _hs18 = { display: 'flex', justifyContent: 'space-between', alignItems: 'center' };
const _hs19 = { fontSize: 13, fontWeight: 500, color: 'var(--text-primary)' };
const _hs20 = { fontSize: 11, color: 'var(--text-disabled)' };
const _hs21 = { display: 'flex', alignItems: 'center', gap: 12 };
const _hs22 = { flex: 1 };
const _hs23 = { fontSize: 12, color: 'var(--text-muted)' };
const _hs24 = { fontSize: 11, color: 'var(--text-muted)', margin: 0 };
const _hs25 = { display: 'flex', gap: 10, marginBottom: 14 };
const _hs26 = { display: 'flex', flexDirection: 'column', gap: 8 };
const _hs27 = { display: 'flex', justifyContent: 'space-between', alignItems: 'center' };
const _hs28 = { fontSize: 13, fontWeight: 500, color: 'var(--text-primary)' };
const _hs29 = { fontSize: 11, color: 'var(--text-disabled)' };
const _hs30 = { display: 'flex', alignItems: 'center', gap: 10 };
const _hs31 = { fontSize: 12, color: 'var(--text-secondary)' };
const _hs32 = { display: 'flex', alignItems: 'center', gap: 12 };
const _hs33 = { fontSize: 12, color: 'var(--text-secondary)', minWidth: 30 };
const _hs34 = { flex: 1 };
const _hs35 = { fontSize: 12, color: 'var(--text-primary)', fontWeight: 500, minWidth: 56, textAlign: 'right' };
const _hs36 = { display: 'flex', alignItems: 'center', gap: 10 };
const _hs37 = { fontSize: 11, color: 'var(--state-success)' };
const _hs38 = { fontSize: 11, color: 'var(--text-muted)', margin: 0 };

// Admin console tabs. The active one lives in the URL (?tab=) so a section
// can be linked to directly (e.g. from the alerts page to Admin › Alerts).
const ADMIN_TABS = [
  { key: 'users', label: 'Users', icon: TbUsers },
  { key: 'settings', label: 'Settings', icon: TbSettings },
  { key: 'groups', label: 'Groups', icon: TbUsersGroup },
  { key: 'resources', label: 'Resources', icon: TbStack2 },
  { key: 'alerts', label: 'Alerts', icon: TbBell },
  { key: 'usage', label: 'Usage', icon: TbActivity },
  { key: 'api', label: 'API tokens', icon: TbPlugConnected },
  { key: 'ai', label: 'AI', icon: RobotHead },
];
const tabBar = {
  display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 20, padding: 4,
  background: 'var(--bg-panel)', border: '1px solid var(--border-default)', borderRadius: 8,
};
const tabBtn = (active) => ({
  display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 14px', fontSize: 13,
  borderRadius: 6, border: 'none', cursor: 'pointer',
  background: active ? 'var(--bg-active)' : 'transparent',
  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
  fontWeight: active ? 600 : 500,
});

const ROLES = [
  { value: 'admin', label: 'Admin', color: 'var(--state-danger)', icon: TbShield, desc: 'Full access + user management' },
  { value: 'editor', label: 'Editor', color: '#f59e0b', icon: TbEdit, desc: 'Create/edit reports, models, datasources' },
  { value: 'viewer', label: 'Viewer', color: 'var(--accent-primary)', icon: TbEye, desc: 'View reports only' },
];

export default function Admin() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab = ADMIN_TABS.some((t) => t.key === tabParam) ? tabParam : 'users';
  const switchTab = (key) => setSearchParams(key === 'users' ? {} : { tab: key }, { replace: true });
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ email: '', password: '', displayName: '', role: 'viewer' });
  const [resetPw, setResetPw] = useState(null); // userId
  const [newPw, setNewPw] = useState('');
  const [settings, setSettings] = useState(null);
  const [savingTimeout, setSavingTimeout] = useState(false);
  const [savingCache, setSavingCache] = useState(false);
  const [flushingCache, setFlushingCache] = useState(false);
  const [askFlush, setAskFlush] = useState(false);

  useEffect(() => {
    api.get('/admin/users')
      .then((res) => setUsers(res.data.users))
      .catch(() => navigate('/'))
      .finally(() => setLoading(false));
    api.get('/admin/settings')
      .then((res) => setSettings(res.data))
      .catch(() => { /* admin gate handled by users fetch */ });
  }, [navigate]);

  const saveQueryTimeout = async (seconds) => {
    if (!settings) return;
    setSavingTimeout(true);
    try {
      const res = await api.put('/admin/settings/query-timeout', { queryTimeoutMs: seconds * 1000 });
      setSettings({ ...settings, queryTimeoutMs: res.data.queryTimeoutMs });
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to save');
    } finally {
      setSavingTimeout(false);
    }
  };

  const saveQueryCache = async ({ enabled, ttlSeconds }) => {
    if (!settings) return;
    setSavingCache(true);
    try {
      const body = {};
      if (enabled !== undefined) body.enabled = enabled;
      if (ttlSeconds !== undefined) body.ttlMs = ttlSeconds * 1000;
      const res = await api.put('/admin/settings/query-cache', body);
      setSettings({ ...settings, ...res.data });
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to save');
    } finally {
      setSavingCache(false);
    }
  };

  const flushQueryCache = async () => {
    setAskFlush(false);
    if (!settings) return;
    setFlushingCache(true);
    try {
      const res = await api.post('/admin/settings/query-cache/flush');
      setSettings({
        ...settings,
        queryCacheStats: { ...(settings.queryCacheStats || {}), size: 0 },
        preAggCacheStats: { ...(settings.preAggCacheStats || {}), size: 0 },
        // Surface the count inline instead of through a blocking
        // `alert(...)` that left the button stuck in "Flushing…" until
        // the user dismissed the popup.
        _lastFlushed: { evicted: res.data.evicted, evictedPreAgg: res.data.evictedPreAgg, at: Date.now() },
      });
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to delete cache');
    } finally {
      setFlushingCache(false);
    }
  };

  const savePublicSharing = async (policy) => {
    try {
      const res = await api.put('/admin/settings/public-sharing', { policy });
      setSettings((prev) => ({ ...prev, publicSharingPolicy: res.data.publicSharingPolicy }));
      toast('Public sharing policy saved', 'success');
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to save');
    }
  };

  const updateRole = async (userId, role) => {
    try {
      await api.put(`/admin/users/${userId}/role`, { role });
      setUsers((prev) => prev.map((u) => u.id === userId ? { ...u, role } : u));
    } catch (err) {
      toast(err.response?.data?.error || 'Failed');
    }
  };

  const deleteUser = async (userId) => {
    await api.delete(`/admin/users/${userId}`);
    setUsers((prev) => prev.filter((u) => u.id !== userId));
  };

  const createUser = async () => {
    try {
      const res = await api.post('/admin/users', createForm);
      setUsers((prev) => [...prev, { ...res.data.user, created_at: new Date().toISOString() }]);
      setShowCreate(false);
      setCreateForm({ email: '', password: '', displayName: '', role: 'viewer' });
    } catch (err) {
      toast(err.response?.data?.error || 'Failed');
    }
  };

  const resetPassword = async (userId) => {
    try {
      await api.put(`/admin/users/${userId}/password`, { password: newPw });
      setResetPw(null);
      setNewPw('');
      toast('Password reset', 'success');
    } catch (err) {
      toast(err.response?.data?.error || 'Failed');
    }
  };

  if (user?.role !== 'admin') {
    return <div style={_hs0}>Admin access required</div>;
  }

  return (
    <div style={_hs1}>
      {askFlush && (
        <ConfirmDialog
          title="Drop every cached query result?"
          body="This clears the cache for the whole instance. The next refresh on every report re-hits the source database, so the first queries after this will be slow."
          confirmLabel="Drop cache"
          danger
          onConfirm={flushQueryCache}
          onCancel={() => setAskFlush(false)}
        />
      )}
      <header style={headerShellStyle}>
        <BackButton to="/" />
        <h1 style={{ ...headerTitleStyle, display: 'flex', alignItems: 'center', gap: 8 }}>
          <TbShield size={18} color="var(--accent-primary)" /> Admin Console
        </h1>
        <div style={_hs2} />
        {/* Cloud-only links (Billing, etc.) sit in the header next to Add User. Empty in OSS. */}
        {(cloudAdminLinks || []).map((link) => {
          const Icon = link.icon || TbExternalLink;
          return (
            <Link key={link.to} to={link.to} style={cloudHeaderLink}>
              <Icon size={16} />
              <span>{link.label}</span>
            </Link>
          );
        })}
        {tab === 'users' && (
          <PrimaryButton onClick={() => setShowCreate(true)}>
            <TbUserPlus size={16} /> Add User
          </PrimaryButton>
        )}
      </header>

      <main style={_hs3}>
        <nav style={tabBar} aria-label="Admin sections">
          {ADMIN_TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button key={t.key} onClick={() => switchTab(t.key)} style={tabBtn(tab === t.key)}
                aria-current={tab === t.key ? 'page' : undefined}>
                <Icon size={15} /> {t.label}
              </button>
            );
          })}
        </nav>

        {/* System settings — bounds and defaults come from the server
            (clamp lives in settingsHelper). */}
        {tab === 'settings' && settings && (
          <div style={formCard}>
            <h3 style={_hs4}>
              <TbClock size={16} color="var(--accent-primary)" /> System Settings
            </h3>
            {/* Storage usage summary — uploaded source files (disk) +
                in-memory caches (RAM). Mirrors what the cloud edition's
                StorageBar shows on the Datasources page, scoped down to
                "this instance" since OSS has no per-tenant breakdown. */}
            <StorageUsageRow
              uploadedFileCount={settings.storage?.uploadedFileCount ?? 0}
              uploadedBytes={settings.storage?.uploadedBytes ?? 0}
              ramBytes={settings.queryCacheStats?.bytes ?? 0}
              rollupBytes={settings.rollupStorage?.bytes ?? 0}
              rollupCount={settings.rollupStorage?.rollups ?? 0}
            />
            <QueryTimeoutControl
              valueMs={settings.queryTimeoutMs}
              minMs={settings.queryTimeoutMinMs}
              maxMs={settings.queryTimeoutMaxMs}
              defaultMs={settings.queryTimeoutDefaultMs}
              onSave={saveQueryTimeout}
              saving={savingTimeout}
            />
            <div style={_hs5} />
            <QueryCacheControl
              enabled={settings.queryCacheEnabled}
              ttlMs={settings.queryCacheTtlMs}
              minMs={settings.queryCacheTtlMinMs}
              maxMs={settings.queryCacheTtlMaxMs}
              stats={settings.queryCacheStats}
              preAggStats={settings.preAggCacheStats}
              lastFlushed={settings._lastFlushed}
              onSave={saveQueryCache}
              onFlush={() => setAskFlush(true)}
              saving={savingCache}
              flushing={flushingCache}
            />
            <div style={_hs5} />
            <PublicSharingControl
              policy={settings.publicSharingPolicy}
              onSave={savePublicSharing}
            />
          </div>
        )}
        {tab === 'settings' && <TelemetrySection />}

        {tab === 'users' && (<>
        {/* Role legend */}
        <div style={_hs6}>
          {ROLES.map((r) => {
            const Icon = r.icon;
            return (
              <div key={r.value} style={_hs7}>
                <Icon size={14} color={r.color} /> <strong style={{ color: r.color }}>{r.label}</strong> — {r.desc}
              </div>
            );
          })}
        </div>

        {/* Create user modal */}
        {showCreate && (
          <div style={formCard}>
            <h3 style={_hs8}>New User</h3>
            <div style={_hs9}>
              <input placeholder="Email" value={createForm.email}
                onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} style={inputStyle} />
              <input placeholder="Password" type="password" value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} style={inputStyle} />
              <input placeholder="Display name" value={createForm.displayName}
                onChange={(e) => setCreateForm({ ...createForm, displayName: e.target.value })} style={inputStyle} />
              <select value={createForm.role} onChange={(e) => setCreateForm({ ...createForm, role: e.target.value })} style={inputStyle}>
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
            <div style={_hs10}>
              <button className="btn-hover" onClick={() => setShowCreate(false)} style={secondaryBtn}>Cancel</button>
              <button className="btn-hover btn-hover-primary" onClick={createUser} style={primaryBtn}>Create</button>
            </div>
          </div>
        )}

        {/* Users table */}
        {loading ? (
          <div style={_hs11}>Loading...</div>
        ) : (
          <Paged items={users} pageSize={20}>{(pageUsers) => (
          <table className="stack-table" style={_hs12}>
            <thead>
              <tr style={_hs13}>
                <th style={thStyle}>User</th>
                <th style={thStyle}>Email</th>
                <th style={thStyle}>Role</th>
                <th style={thStyle}>Created</th>
                <th style={thStyle}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageUsers.map((u) => {
                const roleDef = ROLES.find((r) => r.value === u.role) || ROLES[2];
                return (
                  <tr key={u.id} style={_hs14}>
                    <td data-label="User" style={tdStyle}>{u.display_name || u.email.split('@')[0]}</td>
                    <td data-label="Email" style={tdStyle}>{u.email}</td>
                    <td data-label="Role" style={tdStyle}>
                      <select value={u.role} onChange={(e) => updateRole(u.id, e.target.value)}
                        style={{ ...inputStyle, padding: '4px 8px', color: roleDef.color, fontWeight: 600, width: 100 }}>
                        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                    </td>
                    <td data-label="Created" style={tdStyle}>{new Date(u.created_at).toLocaleDateString()}</td>
                    <td data-label="" data-actions="" style={tdStyle}>
                      <div style={_hs15}>
                        <button className="btn-hover btn-hover-accent" onClick={() => { setResetPw(u.id); setNewPw(''); }} title="Reset password" style={iconBtn}>
                          <TbKey size={14} />
                        </button>
                        {u.id !== user.id && (
                          <ConfirmDeleteButton
                            variant="icon"
                            size={ICON_SIZE.modal}
                            label="Delete user"
                            onConfirm={() => deleteUser(u.id)}
                          />
                        )}
                      </div>
                      {resetPw === u.id && (
                        <div style={_hs16}>
                          <input type="password" placeholder="New password" value={newPw}
                            onChange={(e) => setNewPw(e.target.value)} style={{ ...inputStyle, padding: '4px 6px', fontSize: 12, width: 120 }} />
                          <button className="btn-hover btn-hover-primary" onClick={() => resetPassword(u.id)} style={{ ...primaryBtn, padding: '4px 8px', fontSize: 11 }}>Set</button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          )}</Paged>
        )}
        </>)}

        {tab === 'groups' && <GroupsSection />}
        {tab === 'resources' && <InventorySection />}
        {tab === 'alerts' && <AlertsSection />}
        {tab === 'usage' && <UsageSection />}
        {tab === 'api' && <ApiTokensSection />}
        {tab === 'ai' && <><AiSettingsSection /><AiHistorySection /></>}
      </main>
    </div>
  );
}

// Every threshold alert on the instance — the admin view of who watches
// what, on which cadence, with a pause switch and delete. Self-contained
// like GroupsSection.
function AlertsSection() {
  const [alerts, setAlerts] = useState([]);
  const load = () => {
    api.get('/alerts')
      .then((res) => setAlerts(res.data.alerts || []))
      .catch(() => { /* admin gate handled by the page's users fetch */ });
  };
  useEffect(load, []);

  const toggle = async (a) => {
    try {
      await api.put(`/alerts/${a.id}`, { enabled: !a.enabled });
      load();
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to update the alert');
    }
  };
  const remove = async (a) => {
    try {
      await api.delete(`/alerts/${a.id}`);
      load();
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to delete the alert');
    }
  };

  const OPS_TEXT = { gt: '>', gte: '>=', lt: '<', lte: '<=', eq: '=', neq: '!=' };
  const BADGES = {
    ok: { label: 'OK', color: 'var(--state-success)', bg: 'var(--state-success-soft)' },
    triggered: { label: 'Triggered', color: 'var(--state-danger)', bg: 'var(--state-danger-soft)' },
    error: { label: 'Error', color: '#b45309', bg: '#fef3c7' },
  };

  return (
    <div style={formCard}>
      <h3 style={_hs4}>
        <TbBell size={16} color="var(--accent-primary)" /> Alerts
      </h3>
      <p style={_hs24}>
        Every threshold alert on this instance, whoever created it. Alerts run with
        their creator&apos;s identity — <Link to="/alerts">open the alerts page</Link> to
        create or edit yours.
      </p>
      {alerts.length === 0 ? (
        <div style={_hs20}>No alerts on this instance.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <Paged items={alerts} pageSize={20}>{(pageAlerts) => pageAlerts.map((a) => {
            const b = BADGES[a.last_state] || { label: 'Never run', color: 'var(--text-muted)', bg: 'var(--bg-subtle)' };
            return (
              <div key={a.id} style={{
                display: 'flex', alignItems: 'center', gap: 10,
                border: '1px solid var(--border-default)', borderRadius: 6, padding: '8px 12px',
                opacity: a.enabled ? 1 : 0.55,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                    {a.name}
                    <span style={{
                      fontSize: 10, fontWeight: 700, textTransform: 'uppercase',
                      padding: '2px 7px', borderRadius: 10, color: b.color, background: b.bg,
                    }}>{b.label}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    {a.owner_email || a.user_id} · {a.model_name || a.model_id} — {a.measure_name}{' '}
                    {OPS_TEXT[a.op] || a.op} {a.threshold}
                    {a.last_checked_at ? ` · last check ${a.last_checked_at}` : ''}
                  </div>
                </div>
                <button
                  onClick={() => toggle(a)}
                  title={a.enabled ? 'Pause this alert' : 'Resume this alert'}
                  style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    padding: '6px 8px', borderRadius: 6, cursor: 'pointer',
                    background: 'var(--bg-subtle)', border: '1px solid var(--border-default)',
                    color: a.enabled ? 'var(--text-secondary)' : 'var(--accent-primary)',
                  }}
                >
                  {a.enabled ? <TbPlayerPause size={15} /> : <TbPlayerPlay size={15} />}
                </button>
                <ConfirmDeleteButton variant="icon" label="Delete alert" onConfirm={() => remove(a)} />
              </div>
            );
          })}</Paged>
        </div>
      )}
    </div>
  );
}

// Admin › API. Two instance-level decisions — is the API on at all, and which
// roles may hold a token — sitting above the admin's own token list. The list
// itself is the same panel every allowed user gets from the account menu.
const API_MIN_ROLE_OPTIONS = [
  { value: 'admin', label: 'Admins only' },
  { value: 'editor', label: 'Admins and editors' },
  { value: 'viewer', label: 'Everyone' },
];

function ApiTokensSection() {
  const [enabled, setEnabled] = useState(false);
  const [minRole, setMinRole] = useState('admin');
  // Remounts the panel after a settings change so it re-reads what it may do.
  const [panelKey, setPanelKey] = useState(0);

  useEffect(() => {
    api.get('/admin/settings')
      .then((res) => {
        setEnabled(!!res.data.apiEnabled);
        setMinRole(res.data.apiMinRole || 'admin');
      })
      .catch(() => { /* admin gate handled by the page's users fetch */ });
  }, []);

  const save = async (patch) => {
    try {
      const res = await api.put('/admin/settings/api', patch);
      setEnabled(res.data.apiEnabled);
      setMinRole(res.data.apiMinRole);
      setPanelKey((k) => k + 1);
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to update the API settings');
    }
  };

  return (
    <>
      <div style={formCard}>
        <h3 style={_hs4}>
          <TbPlugConnected size={16} color="var(--accent-primary)" /> API access
        </h3>
        <div style={apiSettingRow}>
          <div style={_hs22}>
            <div style={_hs19}>Enable the API</div>
            <p style={_hs24}>
              Off by default. This instance holds credentials to every database it
              connects to, so the surface that answers to a bearer string is opt-in.
              Switching it off refuses every existing token at once — there is
              nothing to revoke.
            </p>
          </div>
          <button
            onClick={() => save({ enabled: !enabled })}
            aria-pressed={enabled}
            style={{ ...apiToggle, ...(enabled ? apiToggleOn : null) }}
          >
            {enabled ? 'Enabled' : 'Disabled'}
          </button>
        </div>
        <div style={_hs5} />
        <div style={apiSettingRow}>
          <div style={_hs22}>
            <div style={_hs19}>Who may hold a token</div>
            <p style={_hs24}>
              A token acts as the user who created it and never grants more than
              that account has. Lowering this bar lets more people automate; it
              does not widen what any of them can reach.
            </p>
          </div>
          <select
            value={minRole}
            onChange={(e) => save({ minRole: e.target.value })}
            disabled={!enabled}
            style={{ ...inputStyle, width: 220, opacity: enabled ? 1 : 0.5 }}
          >
            {API_MIN_ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>

      <div style={formCard}>
        <h3 style={_hs4}>
          <TbPlugConnected size={16} color="var(--accent-primary)" /> Your API tokens
        </h3>
        <ApiTokensPanel key={panelKey} embedded />
      </div>

      <AllApiTokens refreshKey={panelKey} />
    </>
  );
}

// Every token on the instance, whoever created it. Read-and-revoke: there is
// no way to mint one on someone else's behalf, which would forge an identity
// the admin does not hold. Sorted by last use, so dormant integrations and
// never-used tokens collect at the bottom.
function AllApiTokens({ refreshKey }) {
  const [tokens, setTokens] = useState([]);

  const load = () => {
    api.get('/admin/api-tokens')
      .then((res) => setTokens(res.data.tokens || []))
      .catch(() => { /* admin gate handled by the page's users fetch */ });
  };
  useEffect(load, [refreshKey]);

  const revoke = async (t) => {
    try {
      await api.delete(`/admin/api-tokens/${t.id}`);
      load();
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to revoke the token');
    }
  };

  const isExpired = (t) => t.expires_at && new Date(`${t.expires_at}Z`) < new Date();

  return (
    <div style={formCard}>
      <h3 style={_hs4}>
        <TbPlugConnected size={16} color="var(--accent-primary)" /> Tokens on this instance
      </h3>
      <p style={{ ..._hs24, marginBottom: 14 }}>
        Every token anyone has created here. You can revoke any of them — that cuts
        one integration without switching the API off or changing anyone&apos;s role.
        Creating a token stays personal: nobody can issue one in someone else&apos;s name.
      </p>
      {tokens.length === 0 ? (
        <div style={_hs20}>No API tokens on this instance.</div>
      ) : (
        <div style={_hs26}>
          <Paged items={tokens} pageSize={20}>{(page) => page.map((t) => {
            const dead = !!t.revoked_at || isExpired(t);
            return (
              <div key={t.id} style={{ ...invRow, opacity: dead ? 0.55 : 1 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={invName}>
                    {t.name}
                    <code style={{ fontSize: 11, color: 'var(--text-muted)' }}>…{t.token_hint}</code>
                    {t.revoked_at && <span style={invDeadTag}>revoked</span>}
                    {!t.revoked_at && isExpired(t) && <span style={invDeadTag}>expired</span>}
                  </div>
                  <div style={_hs29}>
                    {t.owner_email || t.user_id} ({t.owner_role || 'unknown role'}) ·{' '}
                    {t.scopes.split(',').join(' · ')}
                    {t.expires_at ? ` · expires ${t.expires_at}` : ''}
                    {t.last_used_at ? ` · last used ${t.last_used_at}` : ' · never used'}
                  </div>
                </div>
                {!dead && (
                  <ConfirmDeleteButton variant="icon" label="Revoke token" onConfirm={() => revoke(t)} />
                )}
              </div>
            );
          })}</Paged>
        </div>
      )}
    </div>
  );
}

const invRow = { display: 'flex', alignItems: 'center', gap: 10, border: '1px solid var(--border-default)', borderRadius: 6, padding: '8px 12px' };
const invName = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 };
const invDeadTag = { fontSize: 11, color: 'var(--state-danger)' };

const apiSettingRow = { display: 'flex', alignItems: 'center', gap: 12 };
const apiToggle = { padding: '7px 16px', fontSize: 13, fontWeight: 600, borderRadius: 6, cursor: 'pointer', minWidth: 100, background: 'var(--bg-subtle)', border: '1px solid var(--border-default)', color: 'var(--text-secondary)' };
const apiToggleOn = { background: 'var(--state-success-soft)', border: '1px solid var(--state-success)', color: 'var(--state-success)' };

// Usage & observability — what is actually read, what is slow, how fresh
// each report's cache is. Reads GET /admin/usage (utils/usage.js events,
// 30-day retention); the window selector re-queries.
const USAGE_WINDOWS = [
  { days: 1, label: '24 h' }, { days: 7, label: '7 days' }, { days: 30, label: '30 days' },
];
const SERVED_LABEL = { rollup: 'rollup', cache: 'cache', live: 'live', error: 'error', timeout: 'timeout' };
const SERVED_COLOR = {
  rollup: 'var(--state-success)', cache: '#0891b2', live: 'var(--accent-primary)',
  error: 'var(--state-danger)', timeout: 'var(--state-danger)',
};
const usageTile = {
  flex: 1, minWidth: 120, padding: '10px 12px', borderRadius: 8,
  background: 'var(--bg-subtle)', border: '1px solid var(--border-default)',
};
const usageTileValue = { fontSize: 20, fontWeight: 700, color: 'var(--text-primary)', lineHeight: 1.2 };
const usageTileLabel = { fontSize: 11, color: 'var(--text-muted)', marginTop: 2 };
const usageTable = { width: '100%', borderCollapse: 'collapse', fontSize: 12 };
const usageTh = { textAlign: 'left', fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, padding: '6px 8px', borderBottom: '1px solid var(--border-default)' };
const usageTd = { padding: '6px 8px', borderBottom: '1px solid var(--border-subtle, var(--border-default))', color: 'var(--text-secondary)', verticalAlign: 'top' };
const usageSubTitle = { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)', margin: '16px 0 6px' };
const fmtMs = (ms) => (ms == null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s` : `${Math.round(ms)} ms`);
const fmtWhen = (iso) => (iso ? String(iso).replace('T', ' ').replace(/\.\d+Z$/, '').replace(/Z$/, '') : '—');
const pct = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : '—');

function UsageSection() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let stale = false;
    api.get(`/admin/usage?days=${days}`)
      .then((res) => { if (!stale) { setData(res.data); setErr(null); } })
      .catch((e) => { if (!stale) setErr(e.response?.data?.error || 'Failed to load usage'); });
    return () => { stale = true; };
  }, [days]);

  const t = data?.totals || {};
  const queries = t.queries || 0;
  const ServedBadge = ({ served }) => (
    <span style={{
      fontSize: 10, fontWeight: 700, textTransform: 'uppercase', padding: '1px 6px', borderRadius: 8,
      color: SERVED_COLOR[served] || 'var(--text-muted)', background: 'var(--bg-subtle)', border: '1px solid var(--border-default)',
    }}>{SERVED_LABEL[served] || served || '—'}</span>
  );

  return (
    <div style={formCard}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <h3 style={{ ..._hs4, marginBottom: 0 }}>
          <TbActivity size={16} color="var(--accent-primary)" /> Usage
        </h3>
        <div style={{ display: 'flex', gap: 4 }}>
          {USAGE_WINDOWS.map((w) => (
            <button
              key={w.days}
              onClick={() => setDays(w.days)}
              style={{
                padding: '4px 10px', fontSize: 12, borderRadius: 6, cursor: 'pointer',
                border: '1px solid ' + (days === w.days ? 'var(--accent-primary)' : 'var(--border-default)'),
                background: days === w.days ? 'var(--bg-active)' : 'var(--bg-panel)',
                color: days === w.days ? 'var(--accent-primary)' : 'var(--text-secondary)',
                fontWeight: days === w.days ? 600 : 400,
              }}
            >{w.label}</button>
          ))}
        </div>
      </div>
      <p style={_hs24}>
        What gets read, what is slow, and how fresh each report&apos;s cache is. Events are
        kept 30 days; a query slower than {fmtMs(data?.slowQueryMs || 2000)} counts as slow.
      </p>
      {err && <div style={{ ..._hs20, color: 'var(--state-danger)', marginTop: 8 }}>{err}</div>}
      {data && (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
            <div style={usageTile}><div style={usageTileValue}>{t.views || 0}</div><div style={usageTileLabel}>report views</div></div>
            <div style={usageTile}><div style={usageTileValue}>{queries}</div><div style={usageTileLabel}>queries · avg {fmtMs(t.avgQueryMs)}</div></div>
            <div style={usageTile}>
              <div style={usageTileValue}>{pct((t.fromRollup || 0) + (t.fromCache || 0), queries)}</div>
              <div style={usageTileLabel}>served from cache (rollup {t.fromRollup || 0} · cache {t.fromCache || 0} · live {t.live || 0})</div>
            </div>
            <div style={usageTile}>
              <div style={{ ...usageTileValue, color: t.slow ? 'var(--state-danger)' : undefined }}>{t.slow || 0}</div>
              <div style={usageTileLabel}>slow queries · {t.failed || 0} failed</div>
            </div>
            <div style={usageTile}><div style={usageTileValue}>{t.builds || 0}</div><div style={usageTileLabel}>cache builds</div></div>
          </div>

          <div style={usageSubTitle}>Most viewed reports</div>
          {data.topReports.length === 0 ? <div style={_hs20}>No report views in this window.</div> : (
            <Paged items={data.topReports} pageSize={10} resetKey={days}>{(rows) => (<table className="scroll-x" style={usageTable}>
              <thead><tr><th style={usageTh}>Report</th><th style={usageTh}>Views</th><th style={usageTh}>Readers</th><th style={usageTh}>Last viewed</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.reportId}>
                    <td style={usageTd}>{r.title ? <Link to={`/view/${r.reportId}`}>{r.title}</Link> : <span style={{ color: 'var(--text-disabled)' }}>deleted report</span>}</td>
                    <td style={usageTd}>{r.views}</td>
                    <td style={usageTd}>{r.viewers}</td>
                    <td style={usageTd}>{fmtWhen(r.lastViewedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>)}</Paged>
          )}

          <div style={usageSubTitle}>Slowest queries</div>
          {data.slowQueries.length === 0 ? <div style={_hs20}>No queries in this window.</div> : (
            <Paged items={data.slowQueries} pageSize={10} resetKey={days}>{(rows) => (<table className="scroll-x" style={usageTable}>
              <thead><tr><th style={usageTh}>When</th><th style={usageTh}>Duration</th><th style={usageTh}>Served</th><th style={usageTh}>Model / report</th><th style={usageTh}>User</th><th style={usageTh}>Rows</th></tr></thead>
              <tbody>
                {rows.map((q, i) => (
                  <tr key={i}>
                    <td style={usageTd}>{fmtWhen(q.ts)}</td>
                    <td style={{ ...usageTd, fontWeight: 600, color: q.durationMs >= data.slowQueryMs ? 'var(--state-danger)' : 'var(--text-primary)' }}>{fmtMs(q.durationMs)}</td>
                    <td style={usageTd}><ServedBadge served={q.served} />{q.detail && q.served !== 'rollup' ? <div style={{ ..._hs20, marginTop: 2, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={q.detail}>{q.detail}</div> : null}</td>
                    <td style={usageTd}>{q.modelName || q.modelId}{q.reportTitle ? <div style={_hs20}>{q.reportTitle}</div> : null}</td>
                    <td style={usageTd}>{q.userEmail || <span style={{ color: 'var(--text-disabled)' }}>anonymous</span>}</td>
                    <td style={usageTd}>{q.rows ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>)}</Paged>
          )}

          <div style={usageSubTitle}>Per model</div>
          {data.byModel.length === 0 ? <div style={_hs20}>No queries in this window.</div> : (
            <Paged items={data.byModel} pageSize={10} resetKey={days}>{(rows) => (<table className="scroll-x" style={usageTable}>
              <thead><tr><th style={usageTh}>Model</th><th style={usageTh}>Queries</th><th style={usageTh}>Rollup</th><th style={usageTh}>Cache</th><th style={usageTh}>Live</th><th style={usageTh}>Avg</th><th style={usageTh}>Max</th></tr></thead>
              <tbody>
                {rows.map((m) => (
                  <tr key={m.modelId}>
                    <td style={usageTd}>{m.modelName || m.modelId}</td>
                    <td style={usageTd}>{m.queries}</td>
                    <td style={usageTd}>{pct(m.fromRollup, m.queries)}</td>
                    <td style={usageTd}>{pct(m.fromCache, m.queries)}</td>
                    <td style={usageTd}>{pct(m.live, m.queries)}</td>
                    <td style={usageTd}>{fmtMs(m.avgMs)}</td>
                    <td style={usageTd}>{fmtMs(m.maxMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>)}</Paged>
          )}

          <div style={usageSubTitle}>Report freshness</div>
          {data.freshness.length === 0 ? <div style={_hs20}>No reports.</div> : (
            <Paged items={data.freshness} pageSize={10} resetKey={days}>{(rows) => (<table className="scroll-x" style={usageTable}>
              <thead><tr><th style={usageTh}>Report</th><th style={usageTh}>Model</th><th style={usageTh}>Mode</th><th style={usageTh}>Cache built</th><th style={usageTh}>Last viewed</th><th style={usageTh}>Views</th></tr></thead>
              <tbody>
                {rows.map((f) => (
                  <tr key={f.reportId}>
                    <td style={usageTd}><Link to={`/view/${f.reportId}`}>{f.title || f.reportId}</Link></td>
                    <td style={usageTd}>{f.modelName || '—'}</td>
                    <td style={usageTd}>{f.liveMode ? 'live query' : 'rollup cache'}</td>
                    <td style={usageTd}>{f.liveMode ? '—' : (f.cacheBuiltAt ? fmtWhen(f.cacheBuiltAt) : <span style={{ color: 'var(--text-disabled)' }}>never</span>)}</td>
                    <td style={usageTd}>{fmtWhen(f.lastViewedAt)}</td>
                    <td style={usageTd}>{f.views}</td>
                  </tr>
                ))}
              </tbody>
            </table>)}</Paged>
          )}

          <div style={usageSubTitle}>Recent cache builds</div>
          {data.builds.length === 0 ? <div style={_hs20}>No cache build in this window.</div> : (
            <Paged items={data.builds} pageSize={10} resetKey={days}>{(rows) => (<table className="scroll-x" style={usageTable}>
              <thead><tr><th style={usageTh}>When</th><th style={usageTh}>Model</th><th style={usageTh}>Duration</th><th style={usageTh}>Result</th></tr></thead>
              <tbody>
                {rows.map((b, i) => (
                  <tr key={i}>
                    <td style={usageTd}>{fmtWhen(b.ts)}</td>
                    <td style={usageTd}>{b.modelName || b.modelId}</td>
                    <td style={usageTd}>{fmtMs(b.durationMs)}</td>
                    <td style={{ ...usageTd, color: b.status === 200 ? 'var(--state-success)' : 'var(--state-danger)' }}>{b.detail || (b.status === 200 ? 'ok' : 'failed')}</td>
                  </tr>
                ))}
              </tbody>
            </table>)}</Paged>
          )}
        </>
      )}
    </div>
  );
}

// User groups — back the `group:<name>` RLS patterns. Kept self-contained
// (own fetch + state) so the section can move or lazy-load without touching
// the users table above.
function GroupsSection() {
  const [groups, setGroups] = useState([]);
  const [newName, setNewName] = useState('');
  const [openId, setOpenId] = useState(null); // expanded group id
  const [members, setMembers] = useState({}); // { groupId: [{id,email,display_name}] }
  const [memberEmail, setMemberEmail] = useState('');

  useEffect(() => {
    api.get('/admin/groups')
      .then((res) => setGroups(res.data.groups || []))
      .catch(() => { /* admin gate handled by the page's users fetch */ });
  }, []);

  const createGroup = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const res = await api.post('/admin/groups', { name });
      setGroups((prev) => [...prev, res.data.group].sort((a, b) => a.name.localeCompare(b.name)));
      setNewName('');
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to create group');
    }
  };

  const deleteGroup = async (id) => {
    try {
      await api.delete(`/admin/groups/${id}`);
      setGroups((prev) => prev.filter((g) => g.id !== id));
      if (openId === id) setOpenId(null);
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to delete group');
    }
  };

  const toggleOpen = async (id) => {
    if (openId === id) { setOpenId(null); return; }
    setOpenId(id);
    setMemberEmail('');
    try {
      const res = await api.get(`/admin/groups/${id}/members`);
      setMembers((prev) => ({ ...prev, [id]: res.data.members }));
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to load members');
    }
  };

  const addMember = async (id) => {
    const email = memberEmail.trim();
    if (!email) return;
    try {
      const res = await api.post(`/admin/groups/${id}/members`, { email });
      setMembers((prev) => {
        const cur = prev[id] || [];
        if (cur.some((m) => m.id === res.data.member.id)) return prev;
        return { ...prev, [id]: [...cur, res.data.member].sort((a, b) => a.email.localeCompare(b.email)) };
      });
      setGroups((prev) => prev.map((g) => g.id === id ? { ...g, member_count: (members[id] || []).length + 1 } : g));
      setMemberEmail('');
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to add member');
    }
  };

  const removeMember = async (id, userId) => {
    try {
      await api.delete(`/admin/groups/${id}/members/${userId}`);
      setMembers((prev) => ({ ...prev, [id]: (prev[id] || []).filter((m) => m.id !== userId) }));
      setGroups((prev) => prev.map((g) => g.id === id ? { ...g, member_count: Math.max(0, g.member_count - 1) } : g));
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to remove member');
    }
  };

  return (
    <div style={formCard}>
      <h3 style={_hs4}>
        <TbUsersGroup size={16} color="var(--accent-primary)" /> Groups
      </h3>
      <p style={_hs24}>
        Reference a group from any model&apos;s row-level security as <code>group:name</code> —
        membership changes apply everywhere, without editing the models.
      </p>
      <div style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
        <input
          placeholder="New group name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') createGroup(); }}
          style={{ ...inputStyle, flex: 1, maxWidth: 280 }}
        />
        <button className="btn-hover btn-hover-primary" onClick={createGroup} style={primaryBtn}>Create</button>
      </div>
      {groups.length === 0 ? (
        <div style={_hs20}>No groups yet.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <Paged items={groups} pageSize={20}>{(pageGroups) => pageGroups.map((g) => (
            <div key={g.id} style={{ border: '1px solid var(--border-default)', borderRadius: 6, padding: '8px 12px' }}>
              <div style={_hs18}>
                <button
                  className="btn-hover"
                  onClick={() => toggleOpen(g.id)}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, padding: 0, color: 'var(--text-primary)', fontSize: 13, fontWeight: 500 }}
                >
                  {openId === g.id ? <TbChevronDown size={14} /> : <TbChevronRight size={14} />}
                  {g.name}
                  <span style={_hs20}>{g.member_count} member{g.member_count === 1 ? '' : 's'}</span>
                </button>
                <ConfirmDeleteButton
                  variant="icon"
                  size={ICON_SIZE.modal}
                  label="Delete group"
                  onConfirm={() => deleteGroup(g.id)}
                />
              </div>
              {openId === g.id && (
                <div style={{ marginTop: 8, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {(members[g.id] || []).map((m) => (
                    <div key={m.id} style={{ ..._hs18, fontSize: 12, color: 'var(--text-secondary)' }}>
                      <span>{m.email}{m.display_name ? ` — ${m.display_name}` : ''}</span>
                      <button
                        className="btn-hover btn-hover-danger"
                        onClick={() => removeMember(g.id, m.id)}
                        title="Remove from group"
                        style={iconBtn}
                      >×</button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                    <input
                      placeholder="user@email.com"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') addMember(g.id); }}
                      style={{ ...inputStyle, padding: '4px 8px', fontSize: 12, flex: 1, maxWidth: 240 }}
                    />
                    <button
                      className="btn-hover btn-hover-primary"
                      onClick={() => addMember(g.id)}
                      style={{ ...primaryBtn, padding: '4px 10px', fontSize: 11 }}
                    >Add</button>
                  </div>
                </div>
              )}
            </div>
          ))}</Paged>
        </div>
      )}
    </div>
  );
}

const primaryBtn = { padding: '8px 16px', fontSize: 13, fontWeight: 600, border: 'none', borderRadius: 6, background: 'var(--accent-primary)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center' };
const secondaryBtn = { padding: '8px 16px', fontSize: 13, background: 'var(--bg-panel)', color: 'var(--text-secondary)', border: '1px solid var(--border-default)', borderRadius: 6, cursor: 'pointer' };
const inputStyle = { padding: '8px 10px', border: '1px solid var(--border-default)', borderRadius: 6, fontSize: 13, outline: 'none', boxSizing: 'border-box' };
const formCard = { backgroundColor: 'var(--bg-panel)', padding: 20, borderRadius: 8, border: '1px solid var(--border-default)', marginBottom: 20 };
const thStyle = { padding: '10px 14px', textAlign: 'left', fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' };
const tdStyle = { padding: '10px 14px', fontSize: 13, color: 'var(--text-secondary)' };
const iconBtn = { background: 'transparent', border: '1px solid var(--border-default)', borderRadius: 4, padding: '4px 6px', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center' };
// Query timeout slider — value is held locally so the user can scrub the
// slider freely; we only POST when they click Save (or when they nudge the
// number input and blur). Server clamps to [minMs, maxMs] regardless.
function QueryTimeoutControl({ valueMs, minMs, maxMs, defaultMs, onSave, saving }) {
  const minS = Math.round(minMs / 1000);
  const maxS = Math.round(maxMs / 1000);
  const defaultS = Math.round(defaultMs / 1000);
  const [seconds, setSeconds] = useState(Math.round(valueMs / 1000));
  useEffect(() => { setSeconds(Math.round(valueMs / 1000)); }, [valueMs]);
  const dirty = seconds !== Math.round(valueMs / 1000);
  return (
    <div style={_hs17}>
      <div style={_hs18}>
        <label style={_hs19}>
          Query timeout
        </label>
        <span style={_hs20}>
          min {minS}s · default {defaultS}s · max {maxS}s
        </span>
      </div>
      <div style={_hs21}>
        <input
          type="range" min={minS} max={maxS} step={5}
          value={seconds}
          onChange={(e) => setSeconds(parseInt(e.target.value, 10))}
          style={_hs22}
        />
        <input
          type="number" min={minS} max={maxS}
          value={seconds}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10);
            if (Number.isFinite(n)) setSeconds(Math.max(minS, Math.min(maxS, n)));
          }}
          style={{ ...inputStyle, width: 80, padding: '6px 8px', textAlign: 'center' }}
        />
        <span style={_hs23}>seconds</span>
        <button
          className="btn-hover btn-hover-primary"
          onClick={() => onSave(seconds)}
          disabled={!dirty || saving}
          style={{ ...primaryBtn, padding: '6px 14px', fontSize: 12, opacity: (!dirty || saving) ? 0.5 : 1, cursor: (!dirty || saving) ? 'default' : 'pointer' }}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <p style={_hs24}>
        Visual queries are cancelled when they exceed this limit. Lower values protect the database under load; higher values allow heavier reports to finish.
      </p>
    </div>
  );
}

// Compact 3-stat row: uploaded source files (disk) + query cache (RAM)
// + rollup storage (local disk). Instance-wide totals so the admin sees
// at a glance how heavy the install is. No quota — OSS has no billing.
function StorageUsageRow({ uploadedFileCount, uploadedBytes, ramBytes, rollupBytes, rollupCount }) {
  const cell = {
    flex: 1, padding: '10px 12px',
    background: 'var(--bg-subtle)', borderRadius: 6,
    border: '1px solid var(--border-default)',
  };
  const label = { fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 };
  const value = { fontSize: 16, fontWeight: 600, color: 'var(--text-primary)', marginTop: 4 };
  const sub = { fontSize: 11, color: 'var(--text-disabled)', marginTop: 2 };
  return (
    <div style={_hs25}>
      <div style={cell}>
        <div style={label}>Uploaded files</div>
        <div style={value}>{formatBytes(uploadedBytes)}</div>
        <div style={sub}>{uploadedFileCount} file{uploadedFileCount === 1 ? '' : 's'} on disk</div>
      </div>
      <div style={cell}>
        <div style={label}>Rollup storage</div>
        <div style={value}>{formatBytes(rollupBytes)}</div>
        <div style={sub}>{rollupCount} rollup{rollupCount === 1 ? '' : 's'} on local disk</div>
      </div>
      <div style={cell}>
        <div style={label}>Query cache</div>
        <div style={value}>{formatBytes(ramBytes)}</div>
        <div style={sub}>SQL result cache in RAM</div>
      </div>
    </div>
  );
}

// Query cache control — toggle + TTL slider + Flush button. Same shape
// as QueryTimeoutControl: local state for the slider so the user can
// scrub freely; explicit Save commits. Toggle saves immediately because
// it has no intermediate state to validate.
function QueryCacheControl({ enabled, ttlMs, minMs, maxMs, stats, preAggStats, lastFlushed, onSave, onFlush, saving, flushing }) {
  const minS = Math.round(minMs / 1000);
  const maxS = Math.round(maxMs / 1000);
  const [seconds, setSeconds] = useState(Math.round(ttlMs / 1000));
  useEffect(() => { setSeconds(Math.round(ttlMs / 1000)); }, [ttlMs]);
  const dirty = seconds !== Math.round(ttlMs / 1000);
  const sqlEntries = stats?.size ?? 0;
  const rollupCount = preAggStats?.size ?? 0;
  return (
    <div style={_hs26}>
      <div style={_hs27}>
        <label style={_hs28}>
          Query result cache
        </label>
        <span style={_hs29}>
          {sqlEntries} entries · {formatBytes(stats?.bytes ?? 0)} in RAM
          {rollupCount > 0 ? ` · ${rollupCount} rollup${rollupCount === 1 ? '' : 's'} on local disk` : ''}
        </span>
      </div>
      <div style={_hs30}>
        <input
          type="checkbox"
          id="query-cache-enabled"
          checked={!!enabled}
          onChange={(e) => onSave({ enabled: e.target.checked })}
          disabled={saving}
        />
        <label htmlFor="query-cache-enabled" style={_hs31}>
          Cache visual query results across the whole instance — when off, every refresh re-hits the source DB
        </label>
      </div>
      {enabled && (
        <div style={_hs32}>
          <span style={_hs33}>TTL</span>
          <input
            type="range" min={minS} max={maxS} step={5}
            value={seconds}
            onChange={(e) => setSeconds(parseInt(e.target.value, 10))}
            style={_hs34}
          />
          <span style={_hs35}>
            {formatDuration(seconds)}
          </span>
          <button
            className="btn-hover btn-hover-primary"
            onClick={() => onSave({ ttlSeconds: seconds })}
            disabled={!dirty || saving}
            style={{ ...primaryBtn, padding: '6px 14px', fontSize: 12, opacity: (!dirty || saving) ? 0.5 : 1, cursor: (!dirty || saving) ? 'default' : 'pointer' }}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}
      <div style={_hs36}>
        <button
          className="btn-hover"
          onClick={onFlush}
          disabled={flushing}
          style={{ ...secondaryBtn, padding: '6px 12px', fontSize: 12, opacity: flushing ? 0.5 : 1 }}
        >
          {flushing ? 'Deleting…' : 'Delete Cache'}
        </button>
        {lastFlushed && (
          <span style={_hs37}>
            Deleted {(lastFlushed.evicted || 0) + (lastFlushed.evictedPreAgg || 0)} entries
          </span>
        )}
      </div>
      <p style={_hs38}>
        Saved a model? Updated a datasource? Those automatically drop the relevant entries. Use Flush only after an out-of-band schema change you couldn't capture through the UI.
      </p>
    </div>
  );
}

const cloudHeaderLink = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '8px 14px', fontSize: 13, fontWeight: 600,
  textDecoration: 'none',
  color: 'var(--text-secondary)',
  background: 'var(--bg-panel)', border: '1px solid var(--border-default)',
  borderRadius: 6, marginRight: 8,
};

// Instance-wide public-sharing policy. 'disabled' doubles as a kill switch:
// already-public reports stop serving anonymously until the policy relaxes.
function PublicSharingControl({ policy, onSave }) {
  return (
    <div style={_hs21}>
      <div style={_hs22}>
        <div style={_hs19}>Public report links</div>
        <p style={_hs24}>
          Who can share a report publicly. &quot;Nobody&quot; also stops serving
          links that are already public. Signed embed links are minted per
          report and are not affected.
        </p>
      </div>
      <select
        value={policy || 'everyone'}
        onChange={(e) => onSave(e.target.value)}
        style={{ ...inputStyle, width: 220 }}
      >
        <option value="everyone">Model owners and admins</option>
        <option value="admins">Admins only</option>
        <option value="disabled">Nobody (kill switch)</option>
      </select>
    </div>
  );
}
