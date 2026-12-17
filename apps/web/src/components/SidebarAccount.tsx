import './sidebar-account.css';
import { useEffect, useRef, useState } from 'react';
import { CircleUserRound, LogOut, Moon, Sun } from 'lucide-react';
import { SavedPicture } from './ProfilePanels';
import { loadAppearance, saveAppearance, resolvedTheme } from '../appearance';

export default function SidebarAccount({
  labels = false,
  user,
  openAccount,
  signOut,
  theme = false,
}: {
  labels?: boolean;
  user?: { sub?: string; id?: string; profile?: { pictureVersion?: string } };
  openAccount?: () => void;
  signOut?: () => void;
  theme?: boolean;
}) {
  const [menu, setMenu] = useState<'account' | null>(null);
  const [mode, setMode] = useState(() => resolvedTheme(loadAppearance().theme));
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement | null>(null);
  const accountId = user?.sub || user?.id;
  const version = user?.profile?.pictureVersion;

  useEffect(() => {
    const sync = () => setMode(resolvedTheme(loadAppearance().theme));
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    window.addEventListener('iclusters-appearance', sync);
    media?.addEventListener?.('change', sync);
    return () => {
      window.removeEventListener('iclusters-appearance', sync);
      media?.removeEventListener?.('change', sync);
    };
  }, []);
  useEffect(() => {
    if (!menu) return;
    root.current?.querySelector<HTMLButtonElement>('.sidebar-popover button')?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);
  function toggle(name: 'account', button: HTMLButtonElement) {
    trigger.current = button;
    setMenu(menu === name ? null : name);
    setError('');
  }
  function close() {
    setMenu(null);
    trigger.current?.focus();
  }
  return (
    <div
      ref={root}
      className={theme ? 'header-theme' : 'sidebar-account'}
      onBlur={e => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setMenu(null);
      }}
      onKeyDown={e => {
        if (menu && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          const items = Array.from(root.current!.querySelectorAll<HTMLButtonElement>('.sidebar-popover button'));
          if (!items.length) return;
          e.preventDefault();
          const i = items.indexOf(document.activeElement as HTMLButtonElement);
          items[
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? items.length - 1
                : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          ].focus();
        }
      }}
    >
      {!theme ? (
        <button
          type="button"
          className="nav-item profile-trigger"
          aria-label="User profile"
          title="User profile"
          aria-expanded={menu === 'account'}
          aria-haspopup="menu"
          onClick={e => toggle('account', e.currentTarget)}
        >
          {accountId && version ? (
            <SavedPicture size={36} id={accountId} version={version} fallback={<CircleUserRound size={36} />} />
          ) : (
            <CircleUserRound size={36} />
          )}
          {labels && <span>Profile</span>}
        </button>
      ) : (
        <button
          type="button"
          className="theme-mode-switch"
          role="switch"
          aria-label="Theme mode"
          title="Theme mode"
          aria-checked={mode === 'dark'}
          onClick={() => {
            setError('');
            try {
              const appearance = loadAppearance();
              saveAppearance({ ...appearance, theme: resolvedTheme(appearance.theme) === 'dark' ? 'light' : 'dark' });
            } catch (err) {
              setError(String(err));
            }
          }}
        >
          <span className="theme-switch-track" aria-hidden="true">
            <Moon size={15} />
            <Sun size={15} />
            <span className="theme-switch-thumb" />
          </span>
        </button>
      )}
      {menu && (
        <div className="sidebar-popover" role="menu" aria-orientation="vertical" aria-label="User profile">
          <button
            role="menuitem"
            onClick={() => {
              close();
              openAccount?.();
            }}
          >
            <CircleUserRound size={18} />
            View account
          </button>
          <button
            role="menuitem"
            onClick={() => {
              close();
              signOut?.();
            }}
          >
            <LogOut size={18} />
            Sign out
          </button>
        </div>
      )}
      {theme && error && (
        <p className="theme-switch-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
