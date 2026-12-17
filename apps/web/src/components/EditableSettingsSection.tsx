import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil, Save } from 'lucide-react';
import { Card } from './UI';

/** Section drafts remain independent; autosave never submits invalid or unchanged values. */
export default function EditableSettingsSection<T extends object>({
  title,
  detail,
  icon: Icon,
  value,
  onSave,
  allowed = true,
  autoSave = false,
  embedded = false,
  children,
  after,
  className = '',
}: {
  title: string;
  detail: string;
  icon: any;
  value: T;
  onSave: (draft: T, changed?: Partial<T>) => Promise<void> | void;
  allowed?: boolean;
  autoSave?: boolean;
  embedded?: boolean;
  children: (draft: T, change: (patch: Partial<T>) => void, editing: boolean) => ReactNode;
  after?: ReactNode;
  className?: string;
}) {
  const [draft, setDraft] = useState(value),
    [editing, setEditing] = useState(autoSave),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false);
  const saving = useRef(false),
    dirty = useRef(false),
    current = useRef(value),
    baseline = useRef(value),
    form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (autoSave ? !dirty.current && !saving.current : !editing) {
      current.current = value;
      baseline.current = value;
      setDraft(value);
    }
  }, [value, editing, autoSave, busy]);
  const change = (patch: Partial<T>) => {
    current.current = { ...current.current, ...patch };
    dirty.current = JSON.stringify(current.current) !== JSON.stringify(baseline.current);
    setDraft(current.current);
    setSaved(false);
  };
  const save = async () => {
    if (!editing || !allowed || saving.current || (autoSave && !dirty.current) || !form.current?.reportValidity())
      return;
    saving.current = true;
    setBusy(true);
    setError('');
    setSaved(false);
    const submitted = { ...current.current };
    try {
      const changed = Object.fromEntries(
        Object.entries(submitted).filter(([key, value]) => value !== (baseline.current as any)[key]),
      ) as Partial<T>;
      await onSave(submitted, autoSave ? changed : undefined);
      baseline.current = submitted;
      dirty.current = false;
      if (!autoSave) setEditing(false);
      setSaved(true);
    } catch (e: any) {
      setError(e.message || 'This section could not be saved.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const Surface = embedded ? 'section' : Card,
    Heading = embedded ? 'h3' : 'h2';
  return (
    <Surface className={`${embedded ? 'settings-subsection' : 'settings-overview-card'} ${className}`}>
      <form
        ref={form}
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
        onBlur={
          autoSave
            ? () => {
                void save();
              }
            : undefined
        }
        onChange={
          autoSave
            ? e => {
                if ((e.target as HTMLElement).tagName === 'SELECT') void save();
              }
            : undefined
        }
        aria-label={title}
      >
        <div className="settings-card-heading">
          <span>
            <Icon size={23} />
          </span>
          <div>
            <Heading>{title}</Heading>
            <p>{detail}</p>
          </div>
          {allowed &&
            !autoSave &&
            (editing ? (
              <button
                type="submit"
                className="btn secondary settings-section-action"
                aria-label={`Save ${title}`}
                title={`Save ${title}`}
                aria-busy={busy}
                disabled={busy}
                data-icon-control
              >
                <Save size={18} />
              </button>
            ) : (
              <button
                type="button"
                className="btn secondary settings-section-action"
                aria-label={`Edit ${title}`}
                title={`Edit ${title}`}
                onClick={event => {
                  event.preventDefault();
                  current.current = value;
                  baseline.current = value;
                  dirty.current = false;
                  setDraft(value);
                  setSaved(false);
                  setError('');
                  setEditing(true);
                }}
                data-icon-control
              >
                <Pencil size={18} />
              </button>
            ))}
        </div>
        {children(draft, change, editing && allowed && !busy)}
        {autoSave && allowed && (
          <small className="settings-note">Changes save automatically when you leave a field.</small>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
            {autoSave && ' Your changes are retained. Leave the field again to retry.'}
          </p>
        )}
        {saved && <p role="status">{title} saved.</p>}
      </form>
      {after}
    </Surface>
  );
}
