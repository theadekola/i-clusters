import RefreshButton from './RefreshButton';
import ReportLoading from './ReportLoading';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks';
import { taskState } from '../proxmox-state';
import { taskLabel } from '../task-presentation';
import { Card, Badge, Modal } from './UI';
export default function ProviderJobs({ tasksOpen, closeTasks }: { tasksOpen: boolean; closeTasks: () => void }) {
  const jobsSection = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.location.hash === '#truenas-jobs') jobsSection.current?.scrollIntoView?.();
  }, []);
  const live = useApi<any>('/tasks', null, 10000),
    jobs = live.data?.truenas || [],
    tasks = live.data?.proxmox || [];
  const available = (provider: string) => live.data?.providerInventory?.[provider]?.complete === true;
  const unavailable = (provider: string) =>
    live.data?.providerInventory?.[provider]?.configured === false
      ? 'Provider not configured.'
      : 'Provider report unavailable.';
  const errors = (
    <>
      {live.error && (
        <p role="alert" className="error">
          {live.error}
        </p>
      )}
      {(live.data?.errors || []).map((e: any, i: number) => (
        <p role="alert" key={i}>
          {typeof e === 'string' ? e : e.error || e.message || 'Provider jobs unavailable'}
        </p>
      ))}
    </>
  );
  return (
    <section id="truenas-jobs" ref={jobsSection}>
      <RefreshButton
        indicator
        className="btn secondary"
        aria-busy={live.loading}
        disabled={live.loading}
        onClick={() => live.refresh()}
      >
        Refresh Jobs
      </RefreshButton>
      {errors}
      <Card>
        <h2>TrueNAS Jobs</h2>
        {!!jobs.length && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Method</th>
                  <th>State</th>
                  <th>Progress</th>
                  <th>Error</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j: any) => (
                  <tr key={j.id}>
                    <td>{j.id}</td>
                    <td>{j.method}</td>
                    <td>
                      <Badge
                        tone={
                          j.state === 'SUCCESS' ? 'green' : ['FAILED', 'ABORTED'].includes(j.state) ? 'red' : 'blue'
                        }
                      >
                        {j.state || 'Unknown'}
                      </Badge>
                    </td>
                    <td>
                      {Number.isFinite(j.progress?.percent) ? `${j.progress.percent}%` : 'Not reported'}{' '}
                      {j.progress?.description || ''}
                    </td>
                    <td>{j.error || j.exception || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!jobs.length && (
          <p>
            {live.loading && !live.data ? (
              <ReportLoading />
            ) : available('truenas') ? (
              'No TrueNAS jobs reported.'
            ) : (
              unavailable('truenas')
            )}{' '}
            {live.data?.providerInventory?.truenas?.configured === false && (
              <Link to="/settings?tab=Connections">Manage Connections</Link>
            )}
          </p>
        )}
      </Card>
      <Modal open={tasksOpen} title="Proxmox Tasks" onClose={closeTasks}>
        <div className="proxmox-task-report">
          {errors}
          <Link to="/proxmox?tab=Tasks%20%26%20Logs">Open Tasks &amp; Logs</Link>
          <p>
            {live.loading && !live.data ? (
              <ReportLoading />
            ) : available('proxmox') ? (
              `${tasks.length} tasks reported.`
            ) : (
              unavailable('proxmox')
            )}
          </p>
          {!!tasks.length && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Node</th>
                    <th>Started</th>
                    <th>State</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((task: any) => (
                    <tr key={task.upid}>
                      <td>
                        {taskLabel(task.type || '')} {task.id}
                      </td>
                      <td>{task.node}</td>
                      <td>{task.starttime ? new Date(task.starttime * 1000).toLocaleString() : 'Not reported'}</td>
                      <td>{taskState(task)}</td>
                      <td>{task.exitstatus || task.status || 'Not reported'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {live.loading && live.data && (
            <p className="muted">Refreshing provider reports; showing the previous response.</p>
          )}
        </div>
      </Modal>
    </section>
  );
}
