import WorkspaceSearch, { WorkspaceQuery } from './WorkspaceSearch';
import MobileBridge, { hasMobileBridge } from './MobileBridge';
import SidebarAccount from './SidebarAccount';
import { PageRefreshContext, usePageRefreshController } from './PageRefresh';
import RefreshButton from './RefreshButton';
import ClusterSwitcher from './ClusterSwitcher';
import GuestRestartActivity from './GuestRestartActivity';
import { ProductVisit } from './ProductFeedback';
import PageBreadcrumbs from './PageBreadcrumbs';
import { productLogo } from '../product-logo';
import { lockPageScroll } from '../scroll-lock';
import PersistentShell from './PersistentShell';
import PageIcon, { pageIconForPath } from './PageIcon';
import BrandIcon from './BrandIcon';
import HeaderNotifications from './HeaderNotifications';
import LanguageSelector from './LanguageSelector';
import { canAccessPage } from '../permissions';
import { applyAppearance, watchSystemTheme, loadSidebarDisplay } from '../appearance';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Boxes,
  Container,
  Database,
  Network,
  HardDriveDownload,
  CalendarClock,
  History,
  RotateCcw,
  Activity,
  Bell,
  Users,
  Settings,
  Terminal,
  FolderOpen,
  PanelLeftOpen,
  PanelLeftClose,
  X,
  Cloud,
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import UpdateButton from './UpdateButton';
import { useApi, configureRefresh, refreshResources } from '../hooks';
import { api, clearTokens } from '../api';

const sections = [
  { title: 'OVERVIEW', items: [['Dashboard', '/', LayoutDashboard]] },
  {
    title: 'INFRASTRUCTURE',
    items: [
      ['Proxmox', '/proxmox', Boxes],
      ['Docker', '/docker', Container],
      ['Storage', '/storage', Database],
      ['Network', '/network', Network],
    ],
  },
  { title: 'DATA PROTECTION', items: [['Backups', '/backups', HardDriveDownload]] },
  {
    title: 'MONITORING',
    items: [
      ['Monitoring', '/monitoring', Activity],
      ['Alerts', '/alerts', Bell],
    ],
  },
  {
    title: 'TOOLS',
    items: [
      ['Shell', '/tools/shell', Terminal],
      ['SFTP Files', '/tools/sftp', FolderOpen],
    ],
  },
  {
    title: 'MANAGEMENT',
    items: [
      ['Users', '/users', Users],
      ['Settings', '/settings', Settings],
    ],
  },
];

export default function Layout() {
  useEffect(() => {
    applyAppearance();
    return watchSystemTheme();
  }, []);
  const [collapsed, setCollapsed] = useState(() => loadSidebarDisplay() === 'collapsed');
  useEffect(() => {
    const changed = () => setCollapsed(loadSidebarDisplay() === 'collapsed');
    window.addEventListener('iclusters-sidebar', changed);
    return () => window.removeEventListener('iclusters-sidebar', changed);
  }, []);
  function toggleDesktop() {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem('iclusters_sidebar', collapsed ? 'open' : 'collapsed');
    } catch {
      /* The toggle still works for this visit. */
    }
  }
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 800px)').matches);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeMenu = () => {
    setMenuOpen(false);
    toggleRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const query = window.matchMedia('(max-width: 800px)');
    const change = () => {
      setMobile(query.matches);
      setMenuOpen(false);
    };
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  const navigate = useNavigate();
  const location = useLocation();
  const [search, setSearch] = useState('');
  useEffect(() => setSearch(''), [location.pathname, location.search]);
  const pageRefresh = usePageRefreshController();
  const { data: session } = useApi<any>('/auth/me', null);
  const { data: configuration } = useApi<any>('/settings', null);
  useEffect(() => {
    if (configuration?.settings) configureRefresh(configuration.settings.refresh);
  }, [configuration?.settings?.refresh]);
  useEffect(() => {
    if (menuOpen) toggleRef.current?.focus({ preventScroll: true });
    setMenuOpen(false);
  }, [location.pathname, location.search]);
  useEffect(() => {
    if (!mobile || !menuOpen) return;
    const unlock = lockPageScroll();
    const controls = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('a,button') || []);
    controls()[0]?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu();
      }
      if (event.key === 'Tab') {
        const items = controls(),
          first = items[0],
          last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      unlock();
      document.removeEventListener('keydown', key);
    };
  }, [mobile, menuOpen]);
  const navigationOpen = mobile ? menuOpen : !collapsed;
  const NavIcon = navigationOpen ? PanelLeftClose : PanelLeftOpen;
  const showLabels = mobile || !collapsed;
  const signOut = async () => {
    try {
      await api('/account/logout', { method: 'POST', body: '{}' });
      clearTokens();
      window.location.assign('/');
    } catch (e: any) {
      window.alert(e.message || 'Sign-out could not be confirmed. Retry when connected.');
    }
  };
  return (
    <div className="app-shell">
      {hasMobileBridge() && <MobileBridge />}
      {mobile && menuOpen && <button className="nav-backdrop" aria-label="Close navigation" onClick={closeMenu} />}
      <aside
        id="primary-navigation"
        ref={menuRef}
        className={`sidebar${!mobile && collapsed ? ' collapsed' : ''}${mobile && menuOpen ? ' mobile-open' : ''}`}
        inert={mobile && !menuOpen}
        role={mobile && menuOpen ? 'dialog' : undefined}
        aria-modal={mobile && menuOpen ? true : undefined}
        aria-label="Main navigation"
      >
        <div className="brand">
          <div className="brand-icon">
            <img className="iclusters-product-logo" src={productLogo} alt="" />
          </div>
          {showLabels && (
            <b title={configuration?.settings?.siteName}>{configuration?.settings?.siteName || 'i-Clusters'}</b>
          )}
          {mobile && (
            <button className="icon-btn nav-close" aria-label="Close navigation" onClick={closeMenu}>
              <X size={20} />
            </button>
          )}
        </div>
        <nav className="nav-scroll" aria-label="Pages">
          {sections.map(sec => (
            <div className="nav-section" key={sec.title}>
              {showLabels && <div className="nav-title">{sec.title}</div>}
              {sec.items
                .filter(([, path]: any) => canAccessPage(path, session?.user?.role))
                .map(([label, path, Icon]: any) => (
                  <NavLink
                    key={path}
                    aria-label={label}
                    title={showLabels ? undefined : label}
                    to={path}
                    end={path === '/'}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                  >
                    {path === '/proxmox' || path === '/docker' ? (
                      <BrandIcon brand={path.slice(1)} size={18} />
                    ) : (
                      <PageIcon name={pageIconForPath(path)} size={20} />
                    )}
                    {showLabels && <span>{label}</span>}
                  </NavLink>
                ))}
            </div>
          ))}
        </nav>
        {location.pathname === '/' && <div id="overview-cluster" />}
        <SidebarAccount
          key={String(mobile && menuOpen)}
          labels={showLabels}
          user={session?.user}
          signOut={signOut}
          openAccount={() => {
            if (mobile) closeMenu();
            navigate('/account');
          }}
        />
      </aside>
      <div className="main-shell" inert={mobile && menuOpen}>
        <header className="topbar">
          <button
            ref={toggleRef}
            className="icon-btn nav-toggle"
            aria-label={navigationOpen ? 'Close navigation' : 'Open navigation'}
            aria-controls="primary-navigation"
            aria-expanded={navigationOpen}
            onClick={() => (mobile ? setMenuOpen(v => !v) : toggleDesktop())}
          >
            <NavIcon size={19} aria-hidden="true" />
          </button>
          <ClusterSwitcher owner={session?.user?.role === 'owner'} />
          <RefreshButton
            local
            indicator
            className="icon-btn global-refresh"
            aria-label="Refresh"
            title="Refresh"
            onClick={() => pageRefresh.refresh(() => refreshResources(['']))}
          />
          <WorkspaceSearch value={search} onChange={setSearch} />
          <div className="top-actions">
            {session?.user?.role === 'owner' && <UpdateButton />}
            <HeaderNotifications />
            <LanguageSelector compact />
            <SidebarAccount theme />
          </div>
        </header>
        <PageRefreshContext.Provider value={pageRefresh}>
          <WorkspaceQuery value={search}>
            <main className="content">
              <PageBreadcrumbs />
              {['operator', 'admin', 'owner'].includes(session?.user?.role) && (
                <GuestRestartActivity key={session.user.sub || session.user.id} />
              )}
              <ProductVisit path={location.pathname} search={location.search} />
              <PersistentShell
                authorized={['operator', 'admin', 'owner'].includes(session?.user?.role)}
                consoleOnly={session?.user?.role === 'operator'}
              />
              <div key={location.pathname}>
                <Outlet />
              </div>
            </main>
          </WorkspaceQuery>
        </PageRefreshContext.Provider>
      </div>
    </div>
  );
}
