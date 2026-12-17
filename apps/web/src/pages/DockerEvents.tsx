import { PageFilter } from '../components/WorkspaceSearch';
import BrandIcon from '../components/BrandIcon';
import RefreshButton from '../components/RefreshButton';
import { cardValue } from '../components/ReportLoading';
import { useRefreshHandler } from '../hooks';
import { InspectableRow, SelectionBody } from '../components/TableActions';
import ReportLoading from '../components/ReportLoading';
import Pagination from '../components/Pagination';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Calendar, Info, TriangleAlert, OctagonAlert, X } from 'lucide-react';
import { api } from '../api';
import { describeDockerEvent } from '../docker-event-presentation';
import { Card, Badge } from '../components/UI';
const severity = (e: any) =>
  e.Action === 'oom' || (e.Action === 'die' && e.Actor?.Attributes?.exitCode && e.Actor.Attributes.exitCode !== '0')
    ? 'Error'
    : e.Action === 'health_status: unhealthy'
      ? 'Warning'
      : 'Info';
const time = (e: any) => Number(e.time || e.timeNano / 1e9 || 0);
export default function DockerEvents({
  renderActions,
  navigation,
  hostSelector,
  host,
}: {
  renderActions?: (actions: React.ReactNode) => React.ReactNode;
  navigation?: import('react').ReactNode;
  hostSelector?: import('react').ReactNode;
  host: any;
}) {
  const [rowsPerPage, setRowsPerPage] = useState(15);
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [hours, setHours] = useState('24'),
    [live, setLive] = useState(true),
    [search, setSearch] = useState(''),
    [type, setType] = useState('all'),
    [source, setSource] = useState('all'),
    [object, setObject] = useState('all'),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<any>(null),
    [timeline, setTimeline] = useState(false),
    [cutoff, setCutoff] = useState(0),
    [copy, setCopy] = useState('');
  const pending = useRef(false),
    requestId = useRef(0),
    detailHeading = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) {
      detailHeading.current?.focus({ preventScroll: true });
      detailHeading.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [selected]);
  const refresh = useCallback(async () => {
    if (pending.current || !host) return;
    pending.current = true;
    const ticket = ++requestId.current;
    setLoading(true);
    try {
      const result = await api(`/docker/events?hours=${hours}`);
      if (ticket === requestId.current) {
        setData(result);
        setError('');
      }
    } catch (e: any) {
      if (ticket === requestId.current) setError(e.message);
    } finally {
      if (ticket === requestId.current) {
        pending.current = false;
        setLoading(false);
      }
    }
  }, [hours, host?.hostname]);
  useRefreshHandler('/docker/events', refresh);
  useEffect(() => {
    pending.current = false;
    setData(null);
    setCutoff(0);
    setPage(0);
    setSelected(null);
    refresh();
  }, [refresh]);
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [live, refresh]);
  const all = (Array.isArray(data?.events) ? data.events : [])
    .filter((e: any) => time(e) > cutoff)
    .sort((a: any, b: any) => time(b) - time(a));
  const name = (e: any) => e.Actor?.Attributes?.name || e.Actor?.ID || e.id || 'Not reported';
  const filtered = all.filter(
    (e: any) =>
      (type === 'all' || severity(e) === type) &&
      (source === 'all' || e.Type === source) &&
      (object === 'all' || name(e) === object) &&
      `${name(e)} ${e.Type} ${e.Action || e.status} ${JSON.stringify(e.Actor?.Attributes || {})}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / rowsPerPage)),
    current = Math.min(page, pages - 1),
    detail = selected,
    explanation = detail ? describeDockerEvent(detail) : null;
  const reset = () => {
    setSearch('');
    setType('all');
    setSource('all');
    setObject('all');
    setPage(0);
    setCutoff(0);
  };
  const counts = ['Info', 'Warning', 'Error'].map(t => filtered.filter((e: any) => severity(e) === t).length),
    top = Object.entries(
      filtered.reduce((acc: any, e: any) => {
        acc[name(e)] = (acc[name(e)] || 0) + 1;
        return acc;
      }, Object.create(null)),
    )
      .sort((a: any, b: any) => b[1] - a[1])
      .slice(0, 5);
  const bins = Array.from({ length: 12 }, (_, i) => {
      const start = (data?.since || 0) + (i * ((data?.until || 0) - (data?.since || 0))) / 12,
        end = start + ((data?.until || 0) - (data?.since || 0)) / 12;
      return { start, count: filtered.filter((e: any) => time(e) >= start && time(e) < end).length };
    }),
    max = Math.max(1, ...bins.map(b => b.count));
  const headerActions = (
    <>
      <button
        className="btn secondary"
        disabled={!all.length}
        onClick={() => {
          setCutoff(data.until);
          setSelected(null);
        }}
      >
        Clear View
      </button>
      <label className="event-live">
        <input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)} /> Auto-refresh (10s)
      </label>
    </>
  );
  return (
    <div className="docker-events">
      {renderActions ? (
        renderActions(headerActions)
      ) : (
        <div className="volume-header docker-page-header">
          <div>
            <h2>
              <BrandIcon brand="docker" size={24} />
              Events
            </h2>
            <p className="muted">Docker Engine events retained by the connected daemon.</p>
          </div>
          {hostSelector}
          <div className="header-actions">{headerActions}</div>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!host && <p className="muted">Connect Docker Engine to read events.</p>}

      <div className="event-summary metric-grid">
        {[
          [Calendar, 'Total Events', filtered.length],
          [Info, 'Info', counts[0]],
          [TriangleAlert, 'Warnings', counts[1]],
          [OctagonAlert, 'Errors', counts[2]],
          [
            Activity,
            'Last Event',
            filtered[0] ? new Date(time(filtered[0]) * 1000).toLocaleTimeString() : 'None reported',
          ],
        ].map(([Icon, title, value]: any) => (
          <Card className="docker-section-stat" key={title}>
            <span className="docker-section-stat-icon">
              <Icon size={24} />
            </span>
            <div>
              <small>{title}</small>
              <strong>{cardValue(value, { data, error, loading })}</strong>
            </div>
          </Card>
        ))}
      </div>
      {navigation}
      <div className={`compose-workspace${detail ? ' has-event-details' : ''}`}>
        <Card>
          <div className="header-actions">
            <button className={`btn ${!timeline ? 'primary' : 'secondary'} small`} onClick={() => setTimeline(false)}>
              Event Log
            </button>
            <button className={`btn ${timeline ? 'primary' : 'secondary'} small`} onClick={() => setTimeline(true)}>
              Event Timeline
            </button>
          </div>
          <section className="event-filter-toolbar" aria-label="Event filters">
            <div className="volume-toolbar">
              <h3>Event Filters</h3>
              <button className="btn secondary small" onClick={reset}>
                Reset
              </button>
            </div>
            <div className="event-filters">
              <label>
                Time Range
                <select value={hours} onChange={e => setHours(e.target.value)}>
                  {['1', '24', '168'].map(h => (
                    <option key={h} value={h}>
                      Last {h} hours
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Type
                <select
                  value={type}
                  onChange={e => {
                    setType(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="all">All Types</option>
                  {['Info', 'Warning', 'Error'].map(t => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                Source
                <select
                  value={source}
                  onChange={e => {
                    setSource(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="all">All Sources</option>
                  {Array.from(new Set(all.map((e: any) => e.Type)))
                    .filter(Boolean)
                    .map((s: any) => (
                      <option key={s}>{s}</option>
                    ))}
                </select>
              </label>
              <label>
                Object
                <select
                  value={object}
                  onChange={e => {
                    setObject(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="all">All Objects</option>
                  {Array.from(new Set(all.map(name))).map((n: any) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
          </section>
          <div className="volume-toolbar event-toolbar">
            <PageFilter
              apply={value => {
                setSearch(value);
                setPage(0);
              }}
            >
              <input
                aria-label="Search events"
                placeholder="Search event or object..."
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
              />
            </PageFilter>
            {!renderActions && (
              <RefreshButton indicator className="btn secondary small" disabled={loading || !host} onClick={refresh}>
                {loading ? 'Refreshing...' : 'Refresh'}
              </RefreshButton>
            )}
          </div>
          <div className="table-wrap">
            {timeline ? (
              <ol className="event-timeline">
                {filtered.slice(current * rowsPerPage, current * rowsPerPage + rowsPerPage).map((e: any, i: number) => (
                  <li key={i}>
                    <span>
                      {new Date(time(e) * 1000).toLocaleString()} · {describeDockerEvent(e).title} · {name(e)}
                    </span>
                    <button
                      className="btn secondary small"
                      onClick={() => {
                        setSelected(e);
                        setCopy('');
                      }}
                    >
                      View
                    </button>
                    <Badge tone={severity(e) === 'Error' ? 'red' : severity(e) === 'Warning' ? 'yellow' : 'green'}>
                      {severity(e)}
                    </Badge>
                  </li>
                ))}
              </ol>
            ) : (
              <table className="single-line-table docker-event-table">
                <thead>
                  <tr>
                    {['Time', 'Type', 'Source', 'Object', 'Action', 'Details'].map(t => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <SelectionBody>
                  {filtered
                    .slice(current * rowsPerPage, current * rowsPerPage + rowsPerPage)
                    .map((e: any, i: number) => (
                      <InspectableRow
                        onInspect={() => {
                          setSelected(e);
                          setCopy('');
                        }}
                        aria-label={`View event ${name(e)}`}
                        key={`${e.timeNano}-${e.Actor?.ID}-${i}`}
                      >
                        <td>{new Date(time(e) * 1000).toLocaleString()}</td>
                        <td>
                          <Badge
                            tone={severity(e) === 'Error' ? 'red' : severity(e) === 'Warning' ? 'yellow' : 'green'}
                          >
                            {severity(e)}
                          </Badge>
                        </td>
                        <td>{e.Type || 'Not reported'}</td>
                        <td>
                          <span className="event-object" title={name(e)}>
                            {name(e)}
                          </span>
                        </td>
                        <td title={e.Action || e.status}>{describeDockerEvent(e).title}</td>
                        <td>
                          <button
                            className="btn secondary small"
                            onClick={() => {
                              setSelected(e);
                              setCopy('');
                            }}
                          >
                            View
                          </button>
                        </td>
                      </InspectableRow>
                    ))}
                </SelectionBody>
              </table>
            )}
          </div>
          {!filtered.length && (
            <p className="muted">{loading ? <ReportLoading /> : 'No matching events returned for this period.'}</p>
          )}
          <Pagination
            className="vm-pagination"
            label="Events"
            total={filtered.length}
            page={current}
            pageSize={rowsPerPage}
            onPageChange={setPage}
            onPageSizeChange={setRowsPerPage}
          />
        </Card>
        {detail && explanation && (
          <div className="docker-side">
            <Card className="docker-event-details">
              <div className="docker-event-detail-heading" ref={detailHeading} tabIndex={-1}>
                <h3>Event Details</h3>
                <button
                  className="btn secondary small"
                  aria-label="Close event details"
                  onClick={() => {
                    setSelected(null);
                    setCopy('');
                  }}
                >
                  <X size={16} />
                  Close
                </button>
              </div>
              <h4>{explanation.title}</h4>
              <Badge tone={severity(detail) === 'Error' ? 'red' : severity(detail) === 'Warning' ? 'yellow' : 'green'}>
                {severity(detail)}
              </Badge>
              <p>{explanation.description}</p>
              <p className="muted">{explanation.outcome}</p>
              <dl className="task-details">
                {Object.entries({
                  Time: new Date(time(detail) * 1000).toLocaleString(),
                  Source: detail.Type,
                  Object: name(detail),
                  'Reported exit code': detail.Actor?.Attributes?.exitCode,
                  ID: detail.Actor?.ID || detail.id,
                })
                  .filter(([k, v]) => k !== 'Reported exit code' || v !== undefined)
                  .map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{String(v ?? 'Not reported')}</dd>
                    </div>
                  ))}
              </dl>
              {explanation.command && (
                <details>
                  <summary>Command recorded by Docker</summary>
                  <pre className="event-json">{explanation.command}</pre>
                  <small className="muted">This is recorded event data. Viewing it does not run the command.</small>
                </details>
              )}
              <details>
                <summary>Technical event data</summary>
                <pre className="event-json">{JSON.stringify(detail, null, 2)}</pre>
                <button
                  className="btn secondary small"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(JSON.stringify(detail, null, 2));
                      setCopy('Copied');
                    } catch {
                      setCopy('Copy unavailable; select the event JSON manually');
                    }
                  }}
                >
                  Copy Event
                </button>
                <small role="status">{copy}</small>
              </details>
            </Card>
          </div>
        )}
      </div>
      <div className="volume-bottom">
        <Card>
          <h3>Events by Type</h3>
          {['Info', 'Warning', 'Error'].map((t, i) => (
            <p key={t}>
              {t}: <b>{counts[i]}</b>
            </p>
          ))}
          <small className="muted">
            Severity is derived from actions: OOM and non-zero exits are errors; unhealthy health checks are warnings.
          </small>
        </Card>
        <Card>
          <h3>Events Timeline</h3>
          <div className="event-bars">
            {bins.map((b, i) => (
              <div key={i} title={`${new Date(b.start * 1000).toLocaleString()}: ${b.count}`}>
                <span style={{ height: `${(b.count / max) * 100}%` }} />
              </div>
            ))}
          </div>
          <small className="muted">Counts matching the current filters.</small>
        </Card>
        <Card>
          <h3>Top Objects by Events</h3>
          {top.map(([n, c]: any) => (
            <p className="event-ranking" key={n}>
              <span>{n}</span>
              <b>{c}</b>
            </p>
          ))}
        </Card>
      </div>
      <p className="muted small">
        Docker may return only its most recent retained events. Clear View hides events locally; Reset restores them. It
        does not delete daemon logs.
      </p>
    </div>
  );
}
