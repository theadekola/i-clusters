import { translate, useLocale } from '../i18n/locale';
import LanguageSelector from './LanguageSelector';
import { useState } from 'react';
import { Palette, Paintbrush, PanelLeft, Sun, Moon, Monitor, Check, Pencil, Save } from 'lucide-react';
import { themePresets, type AppearanceSettings } from '../appearance';
import { Card } from './UI';
function Block({ title, detail, icon: Icon, children, className = '', editing, onEdit, onSave, error, disabled }: any) {
  return (
    <Card className={`settings-overview-card appearance-settings-card ${className}`}>
      <div className="settings-card-heading">
        <span>
          <Icon size={23} />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{detail}</p>
        </div>
        {onEdit && (
          <button
            type="button"
            className="btn secondary settings-section-action"
            aria-label={`${editing ? 'Save' : 'Edit'} ${title}`}
            title={`${editing ? 'Save' : 'Edit'} ${title}`}
            disabled={disabled}
            onClick={editing ? onSave : onEdit}
            data-icon-control
          >
            {editing ? <Save size={18} /> : <Pencil size={18} />}
          </button>
        )}
      </div>
      {children}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}
function Choice({ label, detail, icon: Icon, selected, disabled, onClick }: any) {
  return (
    <button
      type="button"
      className={`appearance-choice ${selected ? 'selected' : ''}`}
      aria-pressed={!!selected}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={25} />
      <b>{label}</b>
      {detail && <small>{detail}</small>}
      {selected && <Check size={15} className="appearance-choice-check" />}
    </button>
  );
}
function Toggle({ label, detail, checked, disabled, onChange }: any) {
  return (
    <label className="settings-toggle">
      <span>
        <b>{label}</b>
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={e => onChange(e.target.checked)}
      />
      <span className="settings-switch-track" aria-hidden="true" />
    </label>
  );
}
export default function AppearanceSettings({
  value,
  sidebar,
  busy,
  search,
  onChange,
  onSidebar,
  onReset,
}: {
  value: AppearanceSettings;
  sidebar: string;
  busy: boolean;
  search: string;
  onChange: (value: AppearanceSettings) => void;
  onSidebar: (value: string) => void;
  onReset: () => void;
}) {
  useLocale();
  const [draftSidebar, setDraftSidebar] = useState(sidebar),
    [active, setActive] = useState<string[]>([]),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [message, setMessage] = useState('');
  const locked = busy,
    visible = (text: string) => (text + ' ' + translate(text)).toLowerCase().includes(search.toLowerCase());
  const apply = (title: string, action: () => void) => {
    setMessage('');
    try {
      action();
      setErrors(previous => ({ ...previous, [title]: '' }));
      setMessage(`${title} saved.`);
      return true;
    } catch (e: any) {
      setErrors(previous => ({ ...previous, [title]: e.message || 'Could not save this section.' }));
      return false;
    }
  };
  const update = (key: keyof AppearanceSettings, next: any) =>
    apply('Appearance', () => onChange({ ...value, [key]: next }));
  const editProps = (title: string) => ({
    disabled: busy,
    editing: active.includes(title),
    error: errors[title],
    onEdit: () => {
      setDraftSidebar(sidebar);
      setActive([title]);
      setMessage('');
    },
    onSave: () => {
      if (apply(title, () => onSidebar(draftSidebar))) setActive([]);
    },
  });
  return (
    <>
      {message && <p role="status">{message}</p>}
      {errors.Appearance && (
        <p role="alert" className="error">
          {errors.Appearance}
        </p>
      )}
      <div className="appearance-workspace">
        {visible('Theme Mode dark light system') && (
          <Block title="Theme Mode" detail="Choose from the themes supported by i-Clusters." icon={Palette}>
            <div className="appearance-options">
              <Choice
                label="Light"
                detail="Bright surfaces and dark text"
                icon={Sun}
                selected={value.theme === 'light'}
                disabled={locked}
                onClick={() => update('theme', 'light')}
              />
              <Choice
                label="Dark"
                detail="Dark surfaces and light text"
                icon={Moon}
                selected={value.theme === 'dark'}
                disabled={locked}
                onClick={() => update('theme', 'dark')}
              />
              <Choice
                label="System"
                detail="Follow your device’s theme"
                icon={Monitor}
                selected={value.theme === 'system'}
                disabled={locked}
                onClick={() => update('theme', 'system')}
              />
            </div>
            <small className="settings-note">
              System follows your device’s colour preference, including changes while i-Clusters is open. Terminal
              sessions retain their own dark theme.
            </small>
          </Block>
        )}
        {(visible('Theme Colour themes backgrounds') ||
          themePresets.some(preset => visible(preset.name) || visible(preset.detail))) && (
          <Block
            title="Theme Colour"
            detail="Choose a complete theme with matching backgrounds, surfaces and accents."
            icon={Paintbrush}
          >
            <label className="theme-selector">
              Theme
              <select
                aria-label="Theme Colour"
                disabled={locked}
                value={value.preset}
                onChange={event => {
                  const control = event.currentTarget;
                  const preset = themePresets.find(item => item.id === event.target.value);
                  if (!preset) return;
                  const saved = apply('Theme Colour', () =>
                    onChange({
                      ...value,
                      theme: preset.id === 'warm' ? 'light' : value.theme,
                      preset: preset.id,
                      accent: preset.accent,
                    }),
                  );
                  if (
                    saved &&
                    control &&
                    value.animations &&
                    value.smoothTransitions &&
                    !value.reduceMotion &&
                    window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches
                  ) {
                    control
                      .closest('.card')
                      ?.animate?.([{ outlineColor: preset.accent }, { outlineColor: 'transparent' }], {
                        duration: 420,
                      });
                  }
                }}
              >
                {themePresets.map(preset => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
              <small>{themePresets.find(preset => preset.id === value.preset)?.detail}</small>
            </label>
            <small className="settings-note">
              Applies immediately and is saved in this browser. Light, Dark and System modes work with every theme.
            </small>
            {errors['Theme Colour'] && (
              <p className="error" role="alert">
                {errors['Theme Colour']}
              </p>
            )}
          </Block>
        )}
        {visible('Sidebar display expanded collapsed section labels mobile navigation') && (
          <Block
            {...editProps('Sidebar')}
            title="Sidebar"
            detail="Customize navigation in this browser."
            icon={PanelLeft}
          >
            <label>
              Sidebar Display
              <select
                aria-label="Sidebar Display"
                disabled={locked || !active.includes('Sidebar')}
                value={active.includes('Sidebar') ? draftSidebar : sidebar}
                onChange={e => setDraftSidebar(e.target.value)}
              >
                <option value="expanded">Expanded</option>
                <option value="collapsed">Collapsed</option>
              </select>
            </label>
            <Toggle
              label="Show Section Labels"
              checked={value.sectionLabels}
              disabled={locked}
              onChange={(v: boolean) => update('sectionLabels', v)}
            />
            <div className="settings-fact">
              <span>Sidebar position</span>
              <b>Left</b>
            </div>
            <small className="settings-note">Use the navigation toggle to open or close the sidebar.</small>
          </Block>
        )}
        {visible('Language interface translation English French Spanish German Portuguese') && <LanguageSelector />}
      </div>
    </>
  );
}
