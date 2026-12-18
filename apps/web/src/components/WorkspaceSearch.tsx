import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useApi } from '../hooks';
import { nodeLocation, guestLocation, serviceLocation } from '../resource-links';

const Query = createContext<string | null>(null);
export const WorkspaceQuery = Query.Provider;

// A page mounted outside the workspace (for example in a standalone picker)
// keeps its own filter. In the workspace the header drives the same filtering.
export function PageFilter({ apply, children }: { apply: (value: string) => void; children: ReactNode }) {
  const query = useContext(Query);
  const handler = useRef(apply);
  useEffect(() => {
    handler.current = apply;
  });
  useEffect(() => {
    if (query !== null) handler.current(query);
  }, [query]);
  return query === null ? children : null;
}

export default function WorkspaceSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const query = value.trim().toLowerCase();
  const { data, loading } = useApi<any>(open && query ? '/dashboard' : null, null, 0);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        event.preventDefault();
        field.current?.focus();
      }
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, []);
  const results: string[][] =
    open && query
      ? [
          ...(data?.nodes || []).map((n: any) => [n.name, nodeLocation(n.name)]),
          ...(data?.guests || []).map((g: any) => [g.name + ' · ' + g.id, guestLocation(g.type, g.node, g.id)]),
          ...(data?.resources || []).map((r: any) => [r.name + ' · ' + r.host, serviceLocation(r)]),
        ]
          .filter(([name]) => String(name).toLowerCase().includes(query))
          .slice(0, 7)
      : [];
  const clear = () => {
    onChange('');
    setOpen(false);
  };
  return (
    <div id="workspace-search">
      <div
        className="dash-search"
        onBlur={e => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
        onKeyDown={e => {
          if (e.key === 'Escape') {
            clear();
            field.current?.focus();
          }
        }}
      >
        <Search size={16} />
        <input
          type="search"
          ref={field}
          value={value}
          maxLength={200}
          onFocus={() => setOpen(true)}
          onChange={e => {
            onChange(e.target.value);
            setOpen(true);
          }}
          aria-label="Search resources"
          placeholder="Search nodes, VMs, containers, services…"
        />
        <kbd>Ctrl + K</kbd>
        {open && query && !loading && results.length > 0 && (
          <div>
            {results.map(([label, to], i) => (
              <Link key={to + i} to={to} onClick={clear}>
                {label}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
