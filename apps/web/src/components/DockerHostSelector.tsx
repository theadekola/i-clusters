import { clusterStorageKey } from '../cluster-context';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useApi } from '../hooks';
import { api, setDockerHost } from '../api';
export default function DockerHostSelector({
  compact = false,
  onSelected,
}: { compact?: boolean; onSelected?: () => void } = {}) {
  const live = useApi<any>('/docker/hosts', { hosts: [] }),
    selected = localStorage.getItem(clusterStorageKey('iclusters_docker_host')) || '',
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const known = live.data.hosts.some((h: any) => h.id === selected);
  const choose = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api(`/docker/hosts/${encodeURIComponent(id || 'direct')}/verify`);
      if (!result.host?.version) throw Error('The selected host did not report a Docker Engine version.');
      setDockerHost(id);
      onSelected?.();
    } catch (e: any) {
      setError(e.message || 'Docker host verification failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`docker-host-selector ${compact ? 'compact' : 'header-actions'}`}>
      {!compact && (
        <Link className="btn secondary" to="/settings?tab=Connections&section=setup">
          Manage Connections
        </Link>
      )}
      <label>
        <span className="docker-picker-heading">
          Docker host <small role="status">{busy ? 'Verifying Docker host…' : ''}</small>
        </span>
        <select
          aria-label="Docker host for resource views"
          disabled={busy}
          value={selected}
          onChange={e => choose(e.target.value)}
        >
          <option value="" disabled={!live.data.directEnabled}>
            {live.data.directEnabled ? 'Direct Engine' : 'Select a Docker host'}
          </option>
          {selected && !known && <option value={selected}>Selected host unavailable</option>}
          {live.data.hosts.map((h: any) => (
            <option key={h.id} value={h.id} disabled={!h.online}>
              {h.name || h.node || 'Docker host'}
              {h.online ? '' : ' (offline)'}
            </option>
          ))}
        </select>
      </label>
      {(error || live.error) && (
        <small role="alert" className="error">
          {error || live.error}
        </small>
      )}
    </div>
  );
}
