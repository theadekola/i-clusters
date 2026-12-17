import { PageFilter } from '../components/WorkspaceSearch';
import { isActionCancelled } from '../action-cancellation';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import { reportValue } from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import PageIcon from '../components/PageIcon';
import { Link, useSearchParams } from 'react-router-dom';
import Audit from './Audit';
import { useEffect, useState } from 'react';
import {
  Users as UsersIcon,
  UserCheck,
  ShieldCheck,
  User,
  UserX,
  Search,
  RefreshCw,
  Plus,
  LayoutGrid,
  List,
  Eye,
  X,
  Shield,
  Clock,
  CheckCircle,
  Info,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useApi, useResourceRefresh } from '../hooks';
import { confirmedApi } from '../api';
import { canToggleAccount } from '../permissions';
import { Card, Badge, Modal, Tabs } from '../components/UI';
import { AccountPage, Avatar, date, factor, ranks, roleNames } from '../components/AccountPage';
function Accounts({ navigation }: { navigation?: import('react').ReactNode }) {
  const reports = useResourceRefresh(['/users', '/auth/me', '/audit']);
  const live = useApi<any>('/users', null),
    session = useApi<any>('/auth/me', null),
    [search, setSearch] = useState(''),
    [role, setRole] = useState('all'),
    [status, setStatus] = useState('all'),
    [twoFactor, setTwoFactor] = useState('all'),
    [grid, setGrid] = useState(false),
    [page, setPage] = useState(0),
    [size, setSize] = useState(8),
    [create, setCreate] = useState(false),
    [confirm, setConfirm] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('account');
  const accounts = live.data?.users || [],
    actor = session.data?.user,
    available = !!live.data && !live.error,
    admin = ['owner', 'admin'].includes(actor?.role);
  const rows = accounts.filter(
    (u: any) =>
      (role === 'all' ||
        (role === 'regular'
          ? !['owner', 'admin'].includes(u.role)
          : role === 'administrators'
            ? ['owner', 'admin'].includes(u.role)
            : u.role === role)) &&
      (status === 'all' || u.status === status) &&
      (twoFactor === 'all' || factor(u) === twoFactor) &&
      `${u.name} ${u.username || ''} ${u.email || ''} ${roleNames[u.role] || u.role}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    current = Math.min(page, pages - 1),
    shown = rows.slice(current * size, current * size + size),
    selected = accounts.find((u: any) => u.id === selectedId);
  useEffect(() => setPage(0), [search, role, status, twoFactor, size]);
  useEffect(() => {
    setConfirm(null);
    setError('');
    setMessage('');
  }, [selectedId]);
  const choose = (user: any) => {
    const next = new URLSearchParams(params);
    next.set('account', user.id);
    next.delete('section');
    setParams(next);
  };
  const reset = () => {
    setSearch('');
    setRole('all');
    setStatus('all');
    setTwoFactor('all');
  };
  const toggle = async () => {
    if (!confirm || !canToggleAccount(confirm, actor) || busy) return;
    const now = accounts.find((u: any) => u.id === confirm.id);
    if (!available || !now || now.status !== confirm.status) {
      setError('Account changed. Refresh and review its current status before continuing.');
      setConfirm(null);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await confirmedApi(`/users/${encodeURIComponent(confirm.id)}/toggle`, { method: 'POST', body: '{}' });
      setMessage(`Account ${confirm.status === 'active' ? 'deactivated' : 'activated'}.`);
      setConfirm(null);
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const add = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || !admin) return;
    const form = e.currentTarget,
      values = Object.fromEntries(new FormData(form)) as any;
    if (
      !values.name.trim() ||
      !values.username.trim() ||
      values.password.length < 12 ||
      new TextEncoder().encode(values.password).length > 72
    ) {
      setError('Enter a name, username and password of at least 12 characters and at most 72 bytes.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await confirmedApi('/users', {
        method: 'POST',
        body: JSON.stringify({ ...values, name: values.name.trim(), username: values.username.trim() }),
      });
      form.reset();
      setCreate(false);
      setMessage('User created.');
      await live.refresh();
    } catch (e: any) {
      if (isActionCancelled(e)) return;
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const count = (fn: (u: any) => boolean) => accounts.filter(fn).length,
    percent = (v: number) =>
      accounts.length ? `${((v / accounts.length) * 100).toFixed(1)}% of total` : 'No accounts';
  const stats = [
    [UsersIcon, 'Total Users', accounts.length, 'Across all roles', 'purple', 'all', 'all'],
    [
      UserCheck,
      'Active Users',
      count(u => u.status === 'active'),
      percent(count(u => u.status === 'active')),
      'green',
      'all',
      'active',
    ],
    [
      ShieldCheck,
      'Administrators',
      count(u => ['owner', 'admin'].includes(u.role)),
      'Owners and administrators',
      'yellow',
      'administrators',
      'all',
    ],
    [
      User,
      'Regular Users',
      count(u => !['owner', 'admin'].includes(u.role)),
      percent(count(u => !['owner', 'admin'].includes(u.role))),
      'blue',
      'regular',
      'all',
    ],
    [
      UserX,
      'Inactive Users',
      count(u => u.status === 'inactive'),
      percent(count(u => u.status === 'inactive')),
      'red',
      'all',
      'inactive',
    ],
  ];
  if (selectedId) {
    if (!selected || !available)
      return (
        <section className="account-page">
          <div className="page-header">
            <h1>View account</h1>
            <Link className="btn secondary" to="/users?tab=Accounts">
              Accounts
            </Link>
          </div>
          {live.loading && !live.data ? (
            <ReportLoading />
          ) : (
            <p role="alert">
              {live.error || 'Account information is unavailable. Refresh to try again.'}{' '}
              <button className="btn secondary" onClick={live.refresh}>
                Retry
              </button>
            </p>
          )}
        </section>
      );
    return (
      <AccountPage
        key={selected.id}
        selected={selected}
        actor={actor}
        self={selected.id === (actor?.sub || actor?.id)}
        managed
        onSaved={live.refresh}
      >
        {message && <p role="status">{message}</p>}
        {error && !confirm && <p role="alert">{error}</p>}
        <div className="users-detail-actions">
          <button
            className={`btn ${selected.status === 'active' ? 'danger' : 'primary'}`}
            aria-busy={!!busy}
            disabled={busy || !available || !canToggleAccount(selected, actor)}
            onClick={() => {
              setError('');
              setConfirm({ ...selected });
            }}
          >
            <UserX size={15} />
            {selected.status === 'active' ? 'Deactivate User' : 'Activate User'}
          </button>
          {!canToggleAccount(selected, actor) && (
            <small className="muted">This account is protected by role or self-account restrictions.</small>
          )}
        </div>
        <Modal
          open={!!confirm && confirm.id === selected.id}
          onClose={() => {
            if (!busy) setConfirm(null);
          }}
          title={confirm?.status === 'active' ? 'Deactivate User' : 'Activate User'}
        >
          <p>
            {confirm?.status === 'active' ? 'Deactivate' : 'Activate'} <strong>{confirm?.name}</strong> (
            {confirm?.username || confirm?.email})?
          </p>
          <p className="muted">
            {confirm?.status === 'active'
              ? 'This account will no longer be able to access i-Clusters.'
              : 'This account will be able to sign in again.'}
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="header-actions">
            <button className="btn secondary" aria-busy={busy} disabled={busy} onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              className={`btn ${confirm?.status === 'active' ? 'danger' : 'primary'}`}
              aria-busy={busy}
              disabled={busy}
              onClick={toggle}
            >
              {busy ? 'Updating...' : 'Confirm account change'}
            </button>
          </div>
        </Modal>
      </AccountPage>
    );
  }
  return (
    <section className="users-redesign">
      <div className="page-header">
        <div>
          <h1>
            <PageIcon name="users" className="page-title-icon" />
            Users
          </h1>
          <p>Manage user accounts, roles and permissions.</p>
        </div>
        <div className="header-actions">
          <RefreshButton
            className="btn secondary"
            aria-busy={live.loading || busy || reports.refreshing}
            disabled={live.loading || busy || reports.refreshing}
            onClick={reports.refresh}
          >
            <RefreshCw size={15} /> Refresh
          </RefreshButton>
          <button
            className="btn primary"
            aria-busy={!!busy}
            disabled={!admin || busy}
            onClick={() => {
              setError('');
              setCreate(true);
            }}
          >
            <Plus size={16} /> Add User
          </button>
        </div>
      </div>
      <div className="users-stats metric-grid">
        {stats.map(([Icon, label, value, sub, tone, r, s]: any) => (
          <button
            key={label}
            className={`card users-stat ${tone}`}
            onClick={() => {
              reset();
              setRole(r);
              setStatus(s);
            }}
            disabled={!available}
          >
            <span className="users-stat-icon">
              <Icon size={26} />
            </span>
            <span>
              <small>{label}</small>
              <strong>{cardValue(available ? value : 'Unknown', live)}</strong>
              <small>{available ? sub : 'Account data unavailable'}</small>
            </span>
          </button>
        ))}
      </div>
      {navigation}
      {(live.error || session.error || error) && (
        <div className="users-error" role="alert">
          {error || live.error || session.error}
          <button
            className="btn secondary"
            onClick={() => {
              setError('');
              live.refresh();
              session.refresh();
            }}
          >
            Retry
          </button>
        </div>
      )}
      {message && (
        <div role="status" className="users-message">
          {message}
        </div>
      )}
      <div className="users-workspace details-closed">
        <Card className="users-list">
          <div className="users-toolbar">
            <PageFilter apply={setSearch}>
              <label className="users-search">
                <Search size={15} />
                <input
                  aria-label="Search users"
                  placeholder="Search users..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onInput={e => setSearch(e.currentTarget.value)}
                />
              </label>
            </PageFilter>
            <select aria-label="Filter role" value={role} onChange={e => setRole(e.target.value)}>
              <option value="all">All Roles</option>
              <option value="administrators">Administrators</option>
              <option value="regular">Regular Users</option>
              {Object.entries(roleNames).map(([v, n]: any) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
            <select aria-label="Filter status" value={status} onChange={e => setStatus(e.target.value)}>
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <select
              aria-label="Filter two-factor status"
              value={twoFactor}
              onChange={e => setTwoFactor(e.target.value)}
            >
              <option value="all">All 2FA Status</option>
              {['Enabled', 'Disabled', 'Not reported'].map(v => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <button className="users-icon" aria-label="Reset filters" title="Reset filters" onClick={reset}>
              <RefreshCw size={15} />
            </button>
            <div className="users-view">
              <button
                className={`users-icon ${!grid ? 'active' : ''}`}
                aria-label="List view"
                aria-pressed={!grid}
                onClick={() => setGrid(false)}
              >
                <List size={16} />
              </button>
              <button
                className={`users-icon ${grid ? 'active' : ''}`}
                aria-label="Card view"
                aria-pressed={grid}
                onClick={() => setGrid(true)}
              >
                <LayoutGrid size={16} />
              </button>
            </div>
          </div>
          {live.loading && !live.data ? (
            <p className="users-empty">
              <ReportLoading />
            </p>
          ) : !available ? (
            <p className="users-empty">Account information is unavailable. Refresh to try again.</p>
          ) : !shown.length ? (
            <p className="users-empty">No matching users.</p>
          ) : grid ? (
            <div className="users-card-grid">
              {shown.map((u: any) => (
                <button key={u.id} className="users-account-card" onClick={() => choose(u)}>
                  <Avatar user={u} />
                  <strong>{u.name}</strong>
                  <small>{u.username || u.email}</small>
                  <Badge tone={u.status === 'active' ? 'green' : 'red'}>{u.status}</Badge>
                  <small>
                    {roleNames[u.role] || u.role} · 2FA {factor(u)}
                  </small>
                  <span>View account</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="users-table-scroll">
              <table className="users-table">
                <thead>
                  <tr>
                    {['User', 'Role', 'Status', '2FA', 'Last Login', 'Created', 'Actions'].map(h => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {shown.map((u: any) => (
                    <InspectableRow onInspect={() => choose(u)} aria-label={`View user ${u.name}`} key={u.id}>
                      <td>
                        <span className="resource-identity users-identity">
                          <Avatar user={u} />
                          <span>
                            <strong>{u.name}</strong>
                            <small>{u.username || u.email}</small>
                          </span>
                        </span>
                      </td>
                      <td>
                        <Badge
                          tone={
                            ['owner', 'admin'].includes(u.role) ? 'purple' : u.role === 'operator' ? 'blue' : 'gray'
                          }
                        >
                          {roleNames[u.role] || u.role}
                        </Badge>
                      </td>
                      <td>
                        <Badge tone={u.status === 'active' ? 'green' : 'red'}>{u.status}</Badge>
                      </td>
                      <td>
                        <span className={`users-factor ${u.twoFactor === true ? 'positive' : 'muted'}`}>
                          <Shield size={13} />
                          {factor(u)}
                        </span>
                      </td>
                      <td>{date(u.lastLogin)}</td>
                      <td>{date(u.createdAt)}</td>
                      <td>
                        <button
                          className="btn secondary"
                          aria-label={`View account for ${u.name}`}
                          onClick={() => choose(u)}
                        >
                          View account
                        </button>
                      </td>
                    </InspectableRow>
                  ))}
                </SelectionBody>
              </table>
            </div>
          )}
          <Pagination
            className="users-pagination"
            label="Users"
            total={rows.length}
            page={current}
            pageSize={size}
            onPageChange={setPage}
            onPageSizeChange={setSize}
            previousLabel="Previous users"
            nextLabel="Next users"
          />
        </Card>
      </div>
      <div className="users-note">
        <Info size={20} />
        <div>
          <strong>Account access</strong>
          <p>
            Create accounts with the access they need. Owners cannot be deactivated, and administrators can change
            lower-privilege accounts.
          </p>
        </div>
      </div>
      <Modal
        open={create}
        onClose={() => {
          if (!busy) setCreate(false);
        }}
        title="Add User"
      >
        <form className="users-create" onSubmit={add}>
          <label>
            Name
            <input name="name" required autoComplete="name" maxLength={200} />
          </label>
          <label>
            Username
            <input
              name="username"
              required
              autoComplete="username"
              autoCapitalize="none"
              minLength={3}
              maxLength={64}
              pattern={'[A-Za-z0-9][A-Za-z0-9_.\\-]{2,63}'}
            />
          </label>
          <label>
            Role
            <select name="role" defaultValue="viewer">
              {Object.entries(roleNames)
                .filter(([v]) => v !== 'owner' && ranks[v] <= (ranks[actor?.role] || 0))
                .map(([v, n]: any) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Password
            <input name="password" type="password" required minLength={12} autoComplete="new-password" />
          </label>
          <small className="muted">
            Use at least 12 characters and at most 72 bytes. Passwords are never displayed in the account list.
          </small>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="header-actions">
            <button
              type="button"
              className="btn secondary"
              aria-busy={busy}
              disabled={busy}
              onClick={() => setCreate(false)}
            >
              Cancel
            </button>
            <button className="btn primary" aria-busy={busy} disabled={busy}>
              {busy ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}

export default function Users() {
  const session = useApi<any>('/auth/me', null),
    [params, setParams] = useSearchParams(),
    role = session.data?.user?.role,
    accounts = !session.data?.user?.clusterRoles && ['owner', 'admin'].includes(role),
    audit = ['owner', 'admin', 'operator', 'auditor'].includes(role);
  if (!session.data)
    return (
      <Card>
        <p>{session.error || 'Checking user management access...'}</p>
        {session.error && (
          <button className="btn secondary" onClick={() => session.refresh()}>
            Retry
          </button>
        )}
      </Card>
    );
  if (!audit)
    return (
      <Card>
        <h1>Access denied</h1>
        <p>Your role cannot access user management or audit history.</p>
      </Card>
    );
  const tab = params.get('tab') === 'Audit Logs' || !accounts ? 'Audit Logs' : 'Accounts';
  const change = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', value);
    setParams(next);
  };
  const navigation = (
    <div className="tabs users-management-tabs" aria-label="User management sections">
      <button
        className={tab === 'Accounts' ? 'tab active' : 'tab'}
        disabled={!accounts}
        title={accounts ? 'Manage accounts' : 'Account management requires an administrator'}
        onClick={() => change('Accounts')}
      >
        Accounts
      </button>
      <button className={tab === 'Audit Logs' ? 'tab active' : 'tab'} onClick={() => change('Audit Logs')}>
        Audit Logs
      </button>
    </div>
  );
  return (
    <section className="users-management">
      {tab === 'Accounts' ? <Accounts navigation={navigation} /> : <Audit navigation={navigation} />}
    </section>
  );
}
