import '../pages/settings-overview.css';
import './configuration-panel.css';
import { confirmChoice } from '../confirm-choice';
import ReportLoading from './ReportLoading';
import TrueNASCertificateGuide from './TrueNASCertificateGuide';
import NotificationFilterPicker from './NotificationFilterPicker';
import { notificationChannels, channelGuides } from '../notification-channels';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useApi } from '../hooks';
import { Modal } from './UI';
export default function ConfigurationDialog({
  service,
  onClose,
  onSaved,
}: {
  service: string;
  onClose: () => void;
  onSaved?: () => void;
}) {
  return service ? <ConfigurationPanel key={service} service={service} onClose={onClose} onSaved={onSaved} /> : null;
}
function ConfigurationPanel({
  service,
  onClose,
  onSaved,
}: {
  service: string;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const live = useApi<any>('/configuration/' + encodeURIComponent(service), null, 0),
    [values, setValues] = useState<any>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [dirty, setDirty] = useState(false),
    [models, setModels] = useState<string[]>([]),
    [customModel, setCustomModel] = useState(false),
    [operation, setOperation] = useState(''),
    [success, setSuccess] = useState(''),
    [verifiedDraft, setVerifiedDraft] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null),
    feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || message) {
      feedback.current?.focus({ preventScroll: true });
      feedback.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [error, message]);
  useEffect(() => {
    if (live.data && !dirty) {
      setValues(Object.fromEntries(live.data.fields.map((f: any) => [f.key, f.type === 'password' ? '' : f.value])));
      setDirty(false);
      setCustomModel(false);
    }
  }, [live.data, dirty]);
  const providers = live.data?.providers || {
    openai: {
      label: 'OpenAI',
      types: ['responses', 'chat-completions'],
      defaultModel: 'gpt-5-mini',
      models: ['gpt-5-mini'],
    },
  };
  const providerId =
      values.AI_PROVIDER || live.data?.fields.find((f: any) => f.key === 'AI_PROVIDER')?.value || 'openai',
    provider = providers[providerId] || providers.openai;
  const savedProvider = live.data?.fields.find((f: any) => f.key === 'AI_PROVIDER')?.value || 'openai',
    providerChanged = service === 'ai' && providerId !== savedProvider;
  const close = async () => {
    if (!busy && (!dirty || (await confirmChoice('Discard unsaved configuration changes?')))) {
      setValues({});
      onClose();
    }
  };
  const change = (key: string, value: any) => {
    setSuccess('');
    setVerifiedDraft(null);
    if (key === 'OPENAI_API_KEY' || key === 'AI_PROVIDER') setModels([]);
    if (key === 'AI_PROVIDER') {
      const next = providers[value];
      setCustomModel(false);
      setValues((old: any) => ({
        ...old,
        AI_PROVIDER: value,
        N8N_WEBHOOK_URL: '',
        OPENAI_API_KEY: '',
        OPENAI_API_TYPE: next.types[0],
        OPENAI_MODEL: next.defaultModel,
      }));
    } else setValues((old: any) => ({ ...old, [key]: value }));
    setDirty(true);
    setMessage('');
    setError('');
  };
  const draft = () =>
    Object.fromEntries(
      Object.entries(values).filter(
        ([key, value]) =>
          (key !== 'N8N_WEBHOOK_URL' || providerId === 'n8n') &&
          !(live.data.fields.find((f: any) => f.key === key)?.type === 'password' && value === ''),
      ),
    );
  const valid = () => {
    if (live.data.fields.some((f: any) => f.type === 'multiselect' && !(values[f.key] ?? f.value))) {
      setError('Select at least one notification type.');
      return false;
    }
    const complete =
      !!panel.current &&
      [...panel.current.querySelectorAll<HTMLInputElement>('input,select,textarea')].every(el => el.reportValidity());
    if (!complete) setError('Complete the highlighted required fields before continuing.');
    return complete;
  };
  const loadModels = async () => {
    if (busy || !live.data || live.error) return;
    const key = panel.current?.querySelector<HTMLInputElement>('input[type="password"]');
    if (key && !key.reportValidity()) return;
    setBusy(true);
    setOperation('models');
    setError('');
    setMessage('');
    try {
      const result = await api('/configuration/ai/models', {
        method: 'POST',
        body: JSON.stringify({ configuration: { ...draft(), OPENAI_MODEL: values.OPENAI_MODEL || 'gpt-5-mini' } }),
      });
      setModels(result.result.models || []);
      setMessage(
        result.result.models?.length
          ? 'Models loaded. Select one and use Test Connection to check model access and API compatibility.'
          : 'No text models were listed for this key. Enter a custom model ID, then test it.',
      );
    } catch (e: any) {
      setError(e.message || 'Models could not be loaded. You can still enter a custom model ID.');
    } finally {
      setBusy(false);
      setOperation('');
    }
  };
  const save = async () => {
    if (busy || !live.data || live.error) return;
    if (!valid()) return;
    setBusy(true);
    setOperation('save');
    setError('');
    setMessage('');
    try {
      const body = draft(),
        verified = verifiedDraft === JSON.stringify(body);
      const result = await api('/configuration/' + service, { method: 'PUT', body: JSON.stringify(body) });
      live.setData(result.result);
      setMessage('Configuration saved securely and applied. Use Test Connection to verify it.');
      setValues({});
      setDirty(false);
      setSuccess(
        verified ? 'Connection verified and configuration saved successfully.' : 'Configuration saved successfully.',
      );
      window.dispatchEvent(new Event('iclusters-settings'));
      onSaved?.();
    } catch (e: any) {
      setError(e.message || 'Configuration could not be saved.');
    } finally {
      setBusy(false);
      setOperation('');
    }
  };
  const test = async () => {
    if (busy || !live.data || live.error) return;
    if (!valid()) return;
    const sends = notificationChannels.includes(service),
      external = sends || service === 'ai';
    if (
      external &&
      !(await confirmChoice(
        service === 'ai'
          ? `Send a small test request using these ${provider.label} settings? API usage may be billed. This does not save your changes.`
          : 'Send one real test notification using the entered connection details? This does not save or enable this channel.',
      ))
    )
      return;
    setBusy(true);
    setOperation('test');
    setVerifiedDraft(null);
    setError('');
    setMessage('');
    try {
      const result = await api('/configuration/' + service + '/test', {
        method: 'POST',
        body: JSON.stringify({
          confirm: external,
          ...(service === 'ai' || dirty || live.data.disabled ? { configuration: draft() } : {}),
        }),
      });
      setMessage(result.result?.message || (sends ? 'Test notification delivered.' : 'Connection verified.'));
      setVerifiedDraft(JSON.stringify(draft()));
      if (!dirty && !live.data.disabled)
        setSuccess(sends ? 'Test notification delivered successfully.' : 'Connection verified successfully.');
      else
        setMessage(
          'Connection test successful. ' +
            (result.result?.message || 'The entered connection details were verified.') +
            (result.result?.message?.includes('Save Configuration')
              ? ''
              : ' Save Configuration to apply these settings.'),
        );
      onSaved?.();
    } catch (e: any) {
      setError(
        /^Connection test failed\b/i.test(e.message || '')
          ? e.message
          : 'Connection test failed. ' + (e.message || 'Check the entered settings and try again.'),
      );
    } finally {
      setBusy(false);
      setOperation('');
    }
  };
  const disable = async () => {
    if (
      !(await confirmChoice(
        'Disconnect this integration in i-Clusters? Automatic delivery or provider discovery for it will stop. External services are not deleted.',
      ))
    )
      return;
    setBusy(true);
    setOperation('disconnect');
    setError('');
    try {
      const result = await api('/configuration/' + service, { method: 'DELETE' });
      live.setData(result.result);
      setDirty(false);
      setModels([]);
      setVerifiedDraft(null);
      setMessage('Integration disconnected.');
      window.dispatchEvent(new Event('iclusters-settings'));
      onSaved?.();
    } catch (e: any) {
      setError(e.message || 'Integration could not be disconnected.');
    } finally {
      setBusy(false);
      setOperation('');
    }
  };
  const renderFields = (fields: any[]) =>
    fields.map((f: any) => {
      const options = service === 'ai' && f.key === 'OPENAI_API_TYPE' ? provider.types : f.options;
      if (
        service === 'ai' &&
        ((f.key === 'N8N_WEBHOOK_URL' && providerId !== 'n8n') || (f.key === 'OPENAI_MODEL' && providerId === 'n8n'))
      )
        return null;
      const saved = f.hasValue && !(service === 'ai' && f.type === 'password' && providerChanged);
      return f.type === 'multiselect' ? (
        <NotificationFilterPicker
          key={f.key}
          label={f.label}
          value={values[f.key] ?? f.value}
          disabled={busy}
          onChange={value => change(f.key, value)}
        />
      ) : (
        <label key={f.key}>
          <span>
            {f.label}
            {f.required ? ' *' : ''}
          </span>
          {service === 'ai' && f.key === 'OPENAI_MODEL' ? (
            <>
              <select
                aria-label="Model"
                required
                disabled={busy}
                value={customModel ? '__custom' : (values[f.key] ?? f.value)}
                onChange={e => {
                  if (e.target.value === '__custom') {
                    setCustomModel(true);
                    change(f.key, '');
                  } else {
                    setCustomModel(false);
                    change(f.key, e.target.value);
                  }
                }}
              >
                {[...new Set([values[f.key] ?? f.value, ...(models.length ? models : provider.models || [])])]
                  .filter(Boolean)
                  .map((model: any) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                <option value="__custom">Custom model…</option>
              </select>
              {customModel && (
                <input
                  aria-label="Custom model ID"
                  required
                  disabled={busy}
                  maxLength={150}
                  value={values[f.key] ?? ''}
                  placeholder="Enter a model ID"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={e => change(f.key, e.target.value)}
                />
              )}
            </>
          ) : f.type === 'select' ? (
            <select
              aria-label={f.label}
              required={f.required}
              disabled={busy || (service === 'ai' && f.key === 'OPENAI_API_TYPE' && options.length === 1)}
              value={options.includes(values[f.key] ?? f.value) ? (values[f.key] ?? f.value) : ''}
              onChange={e => change(f.key, e.target.value)}
            >
              <option value="" disabled>
                Choose {f.label.toLowerCase()}
              </option>
              {options.map((v: string) => (
                <option key={v} value={v}>
                  {f.optionLabels?.[v] ||
                    (f.key.endsWith('_NOTIFICATION_FILTER')
                      ? (
                          {
                            all: 'All severities and recoveries',
                            critical: 'Critical only',
                            warning: 'Warning only',
                            info: 'Info only',
                            resolved: 'Recoveries only',
                            unknown: 'Unknown severity only',
                          } as any
                        )[v]
                      : f.key === 'TRUENAS_VERIFY_TLS'
                        ? v === 'true'
                          ? 'Enabled'
                          : 'Accept self-signed certificates'
                        : service === 'ai' && f.key === 'OPENAI_API_TYPE'
                          ? v === 'responses'
                            ? 'OpenAI Responses API'
                            : 'OpenAI Chat Completions API'
                          : v)}
                </option>
              ))}
            </select>
          ) : f.type === 'textarea' ? (
            <textarea
              aria-label={f.label}
              disabled={busy}
              rows={4}
              maxLength={65536}
              value={values[f.key] ?? ''}
              onChange={e => change(f.key, e.target.value)}
            />
          ) : (
            <input
              aria-label={f.label}
              autoComplete="off"
              spellCheck={false}
              type={f.type}
              disabled={busy || values[f.key] === null}
              required={f.required && !(f.type === 'password' && saved)}
              maxLength={4096}
              min={f.type === 'number' ? 1 : undefined}
              max={f.type === 'number' ? 65535 : undefined}
              value={values[f.key] ?? ''}
              placeholder={f.type === 'password' && saved ? 'Saved securely. Leave blank to keep.' : ''}
              onChange={e => change(f.key, e.target.value)}
            />
          )}{' '}
          {f.type === 'password' && saved && !f.required && (
            <span className="configuration-clear">
              <input
                type="checkbox"
                disabled={busy}
                checked={values[f.key] === null}
                onChange={e => change(f.key, e.target.checked ? null : '')}
              />
              Clear saved {f.label.toLowerCase()}
            </span>
          )}
        </label>
      );
    });
  return (
    <Modal open title={`Configure ${live.data?.name || service}`} onClose={close} success={success}>
      <div
        className={service === 'ai' ? 'configuration-dialog ai-configuration' : 'configuration-dialog'}
        ref={panel}
        onKeyDown={e => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type !== 'checkbox') {
            e.preventDefault();
            void save();
          }
        }}
      >
        {channelGuides[service] && <p className="configuration-channel-guide">{channelGuides[service]}</p>}
        {notificationChannels.includes(service) && (
          <p>
            Each condition is delivered separately. Discord, Slack, Teams and email use coloured cards; Telegram,
            Pushover, Gotify and IFTTT use matching coloured status markers. Custom webhook data includes card colours
            for your receiver.
          </p>
        )}
        <p>
          Enter connection details here. Saved credentials are encrypted on the i-Clusters server and never returned to
          this form. Changes apply without a restart.
        </p>
        {live.error && (
          <p className="error" role="alert">
            {live.error}
          </p>
        )}
        {live.loading && !live.data && (
          <p role="status">
            <ReportLoading />
          </p>
        )}
        {live.error && (
          <button type="button" className="btn secondary" onClick={() => live.refresh()}>
            Retry Configuration
          </button>
        )}
        {live.data && !live.error && (
          <>
            <div className="configuration-fields">{renderFields(live.data.fields.filter((f: any) => !f.advanced))}</div>
            {service === 'truenas' && (
              <details className="cluster-ca-help">
                <summary>Advanced certificate settings (optional)</summary>
                <div className="configuration-fields">
                  {renderFields(live.data.fields.filter((f: any) => f.advanced))}
                </div>
                <p>
                  Self-signed certificates are accepted by default. HTTPS encrypts traffic; server identity is checked
                  only when verification is enabled. A CA upload is optional.
                </p>
                <TrueNASCertificateGuide />
              </details>
            )}
            {service === 'ai' && providerId === 'n8n' && (
              <p>
                Use a published POST webhook with Header Auth. Set the Authorization header to Bearer followed by your
                API key. Connect a local model in n8n and return its reply as JSON with an answer field.
              </p>
            )}
            {service === 'ai' && providerId !== 'n8n' && (
              <>
                <div className="configuration-model-actions">
                  <button
                    type="button"
                    className="btn secondary"
                    aria-busy={operation === 'models'}
                    disabled={busy}
                    onClick={loadModels}
                  >
                    {operation === 'models' ? 'Loading Models…' : 'Load Models'}
                  </button>
                  <small className="settings-note">
                    Load models available to your API key, or enter a custom ID. Choose one model for assistant
                    requests. Model listings do not guarantee support for the selected API type.
                  </small>
                </div>
                <small className="settings-note">
                  {provider.label} receives your assistant message and current infrastructure measurements. The API type
                  and suggested models match the selected provider. Load Models uses that provider’s API key; Test
                  Connection checks access. API usage may be billed. Only an owner can change this configuration.
                </small>
              </>
            )}
            {service === 'email' && (
              <small className="settings-note">
                Port 465 uses TLS. Other ports require STARTTLS. Certificate checks remain enabled. SMTP authentication
                is optional only when your relay allows it.
              </small>
            )}
            {service === 'truenas' && (
              <small className="settings-note">
                Enter the TrueNAS HTTPS address and API key, choose the API protocol, then test and save. Configure a
                private CA under Advanced certificate settings if your server uses one.
              </small>
            )}
            {notificationChannels.includes(service) && (
              <small className="settings-note">
                Saving makes this channel available to enabled automatic notification delivery. Test Connection sends
                one explicit message. Select one or more notification types for automatic delivery on this channel;
                global minimum severity, recovery and delivery switches still apply. Explicit tests bypass these
                filters.
              </small>
            )}
            {(error || message || operation === 'test') && (
              <div
                ref={feedback}
                tabIndex={-1}
                className={`configuration-feedback ${error ? 'failed' : operation === 'test' ? 'testing' : 'passed'}`}
              >
                <p role={error ? 'alert' : 'status'}>
                  {error || message || 'Testing connection… Waiting for the provider to respond.'}
                </p>
              </div>
            )}
            <div className="configuration-actions">
              <button
                type="button"
                className="btn primary"
                aria-busy={operation === 'save'}
                disabled={busy || !dirty}
                onClick={save}
              >
                {operation === 'save' ? 'Working…' : 'Save Configuration'}
              </button>
              <button
                type="button"
                className="btn secondary"
                aria-busy={operation === 'test'}
                disabled={busy}
                onClick={test}
              >
                {operation === 'test' ? 'Testing Connection…' : 'Test Connection'}
              </button>
              <button type="button" className="btn secondary" disabled={busy} onClick={close}>
                Close
              </button>
              <button
                type="button"
                className="btn danger"
                aria-busy={operation === 'disconnect'}
                disabled={busy || live.data.disabled}
                onClick={disable}
              >
                Disconnect
              </button>
            </div>
            <small className="settings-note">
              Test the entered settings before saving. A successful test does not save or enable them. Blank password
              fields keep saved credentials
              {service === 'ai' ? ' for the same provider. Changing AI provider requires its own API key.' : '.'}
            </small>
          </>
        )}
      </div>
    </Modal>
  );
}
