import { verifySSHHostKey } from './ssh-host-trust.js';
import { passwordAuthentication } from './ssh-password.js';
import { deflateSync } from 'node:zlib';
import { Client } from 'ssh2';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { get, mutate } from './store.js';
import { agentNodes, beginConnectorUpdate, endConnectorUpdate } from './node-agents.js';
import { connectorRelease, connectorSource } from './connector-release.js';
const remote = readFileSync(new URL('./agent-assets/update-connector.py', import.meta.url), 'utf8');
const fail = (message, status = 400) => Object.assign(Error(message), { status });
const quote = value => "'" + value.replace(/'/g, "'\"'\"'") + "'";
export function executeConnectorUpdate(client, username, password, command) {
  return new Promise((resolve, reject) => {
    let output = '',
      settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) return reject(error);
      try {
        const result = JSON.parse(output);
        if (!result.installed) throw Error();
        resolve(result);
      } catch {
        reject(fail('Connector update could not be verified. Inspect the connector service on this host.', 422));
      }
    };
    const timer = setTimeout(() => {
      client.end();
      finish(fail('SSH update timed out. Inspect the connector before retrying.', 504));
    }, 90000);
    const shell = username === 'root' ? command : "sudo -k -S -p '' /bin/sh -c " + quote(command);
    client.exec(shell, (error, stream) => {
      if (error) return finish(fail('SSH update could not start', 422));
      stream.on('data', chunk => {
        output = (output + chunk.toString()).slice(-8192);
      });
      stream.stderr?.on('data', () => {});
      stream.on('error', () =>
        finish(fail('SSH update connection was interrupted. Inspect the connector before retrying.', 422)),
      );
      stream.on('close', code => {
        if (code !== 0) {
          let message = 'Connector update failed. Check root/sudo access, the selected host and connector service.';
          try {
            const error = JSON.parse(output).error;
            if (
              [
                'This SSH host is not the selected paired connector',
                'Existing standard connector installation required',
                'Update failed; previous connector script restored. Inspect its service on this host.',
              ].includes(error)
            )
              message = error;
          } catch {}
          return finish(fail(message, 422));
        }
        finish();
      });
      stream.end(username === 'root' ? '' : password + '\n');
    });
  });
}
export function createConnectorUpdater({
  persistence = { get, mutate },
  nodes = agentNodes,
  begin = beginConnectorUpdate,
  end = endConnectorUpdate,
  clientFactory = () => new Client(),
  run = executeConnectorUpdate,
  heartbeatTimeout = 90000,
  now = () => Date.now(),
  sleep = ms => new Promise(r => setTimeout(r, ms)),
} = {}) {
  const running = new Map();
  const registered = id => {
    const agent = (persistence.get().nodeAgents || []).find(n => n.id === id);
    if (!agent) throw fail('Paired connector not found', 404);
    return agent;
  };
  const write = (id, change) =>
    persistence.mutate(s => {
      s.connectorUpdates ??= {};
      const prior = s.connectorUpdates[id];
      s.connectorUpdates[id] = { ...prior, ...change };
      if (['completed', 'failed', 'unverified'].includes(change.state) && change.state !== prior?.state) {
        s.headerActivitySequence = (s.headerActivitySequence || 0) + 1;
        s.headerActivities ??= [];
        s.headerActivities.unshift({
          id: crypto.randomUUID(),
          sequence: s.headerActivitySequence,
          time: new Date(now()).toISOString(),
          title: `Connector update: ${change.state}`,
          message: change.message,
          category: 'node-agents',
          severity: change.state === 'completed' ? 'info' : 'warning',
          status: change.state === 'completed' ? 'success' : 'failed',
          link: '/settings?tab=Connections&connector=' + encodeURIComponent(id),
          audience: 'private',
          userId: null,
        });
        s.headerActivities = s.headerActivities.slice(0, 500);
      }
    });
  const fresh = (id, job) =>
    nodes().some(
      n =>
        n.id === id &&
        n.online &&
        n.version === job.version &&
        n.revision === job.revision &&
        Date.parse(n.lastSeen) >= Date.parse(job.startedAt),
    );
  function status(id) {
    registered(id);
    const job = persistence.get().connectorUpdates?.[id];
    if (!job) return null;
    if (['verifying', 'unverified'].includes(job.state) && fresh(id, job)) {
      write(id, {
        state: 'completed',
        message: 'Connector updated and fresh heartbeat verified.',
        finishedAt: new Date(now()).toISOString(),
      });
      return persistence.get().connectorUpdates[id];
    }
    if (!running.has(id) && ['connecting', 'installing', 'verifying'].includes(job.state))
      return {
        ...job,
        state: 'unverified',
        message: 'Update tracking was interrupted. Check the connector heartbeat and service before retrying.',
      };
    return job;
  }
  async function perform(agent, input) {
    const client = clientFactory();
    try {
      await new Promise((resolve, reject) => {
        client.once('ready', resolve);
        client.once('error', () =>
          reject(
            fail('SSH authentication or host verification failed. Check the address, fingerprint and password.', 422),
          ),
        );
        client.connect({
          host: input.host,
          port: input.port,
          username: input.username,
          ...passwordAuthentication(client, input.password),
          readyTimeout: 12000,
          keepaliveInterval: 10000,
          hostVerifier: key => verifySSHHostKey(input, key),
        });
      });
      if (!(persistence.get().nodeAgents || []).some(n => n.id === agent.id && n.tokenHash === agent.tokenHash))
        throw fail('Connector pairing changed; no update was performed', 409);
      write(agent.id, { state: 'installing', message: 'Verifying pairing and replacing only the connector script.' });
      const payload = deflateSync(
        Buffer.from(
          JSON.stringify({
            id: agent.id,
            tokenHash: agent.tokenHash,
            ...connectorRelease,
            sourceEncoding: 'utf8',
            source: connectorSource,
          }),
        ),
        { level: 9 },
      ).toString('base64');
      await run(client, input.username, input.password, 'python3 -c ' + quote(remote) + ' ' + quote(payload));
      input.password = '';
      client.end();
      write(agent.id, { state: 'verifying', message: 'Connector restarted. Waiting for its fresh heartbeat.' });
      const deadline = now() + heartbeatTimeout;
      while (now() < deadline) {
        if (fresh(agent.id, persistence.get().connectorUpdates[agent.id])) {
          write(agent.id, {
            state: 'completed',
            message: 'Connector updated and fresh heartbeat verified.',
            finishedAt: new Date(now()).toISOString(),
          });
          return;
        }
        await sleep(1000);
      }
      write(agent.id, {
        state: 'unverified',
        message:
          'Script installed, but a fresh heartbeat was not verified. Check HTTPS connectivity and the connector service before retrying.',
      });
    } catch (error) {
      write(agent.id, {
        state: 'failed',
        message: error?.status
          ? error.message
          : 'Connector update failed. Verify the SSH address, fingerprint, credentials and selected pairing. Inspect the host service before retrying.',
      });
    } finally {
      input.password = '';
      client.end();
      running.delete(agent.id);
      end(agent.id);
    }
  }
  return {
    status,
    request(id, input) {
      const agent = registered(id);
      if (input?.confirm !== true) throw fail('Confirm updating only the selected connector');
      if (input.revision !== connectorRelease.revision)
        throw fail('Connector release changed. Refresh before updating.', 409);
      if (
        typeof input.host !== 'string' ||
        !/^[A-Za-z0-9.:[\]_-]{1,253}$/.test(input.host) ||
        !Number.isInteger(Number(input.port ?? 22)) ||
        Number(input.port ?? 22) < 1 ||
        Number(input.port ?? 22) > 65535
      )
        throw fail('Enter a valid SSH address and port');
      if (
        typeof input.username !== 'string' ||
        !input.username ||
        input.username.length > 100 ||
        typeof input.password !== 'string' ||
        !input.password ||
        input.password.length > 2048 ||
        /[\r\n]/.test(input.password)
      )
        throw fail('Enter fresh SSH credentials without line breaks');
      if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(input.fingerprint || '')) throw fail('Verify the host fingerprint first');
      if (running.has(id)) throw fail('Connector update is already running', 409);
      if (nodes().some(n => n.id === id && n.version > connectorRelease.version))
        throw fail('Installed connector is newer than this i-Clusters release. Update i-Clusters first.', 409);
      begin(id);
      try {
        const job = {
          state: 'connecting',
          message: 'Connecting to the selected paired host.',
          startedAt: new Date(now()).toISOString(),
          ...connectorRelease,
        };
        write(id, job);
        const credentials = {
          host: input.host,
          port: Number(input.port ?? 22),
          username: input.username,
          password: input.password,
          fingerprint: input.fingerprint,
        };
        const pending = Promise.resolve()
          .then(() => perform(agent, credentials))
          .catch(() => {});
        running.set(id, pending);
        return job;
      } catch (error) {
        end(id);
        throw error;
      }
    },
    wait: id => running.get(id),
  };
}
export const connectorUpdater = createConnectorUpdater();
