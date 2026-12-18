import express from 'express';
import fs from 'node:fs';
import {
  closeTargetSessions,
  connectSSH,
  closeSessionAccess,
  openShellOwner,
  activeShellStatus,
  closeShell,
} from './ssh-access.js';
import { shellAction } from './shell-transport.js';
import { sshKeyFingerprint } from './ssh-host-trust.js';

const socket = process.argv[2];
if (!socket || process.env.ICLUSTERS_SHELL_SOCKET) throw Error('Expected a private terminal socket path');
const app = express();
app.use(express.json({ limit: '3mb' }));
app.post('/', async (req, res) => {
  const { action, user, login, profile, params } = req.body;
  const owner = JSON.stringify([profile, user]);
  try {
    if (action === 'count') return res.json(activeShellStatus(owner, login));
    if (action === 'revoke-target') {
      await closeTargetSessions(owner, params.target);
      return res.json({ ok: true });
    }
    if (action === 'revoke') {
      closeSessionAccess(owner, login);
      return res.json({ ok: true });
    }
    if (action === 'owns') return res.json({ owns: openShellOwner(params.id) === owner });
    if (action === 'open') {
      // The controller checks enrolled host pins before handing off a login.
      // Independently verify the key presented on this actual SSH connection.
      const result = await connectSSH(
        { ...params, mode: 'shell' },
        owner,
        login,
        (input, key) => sshKeyFingerprint(key) === input.fingerprint,
      );
      if (res.destroyed) {
        closeShell(result.id, owner);
        return;
      }
      return res.json(result);
    }
    const result = await shellAction(action, owner, login, params, res);
    if (result) res.json(result);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    res.status(error.status || 400).json({ error: error.message, code: error.code, fingerprint: error.fingerprint });
  }
});
process.umask(0o077);
fs.rmSync(socket, { force: true });
const server = app.listen(socket);
process.once('SIGTERM', () => {
  server.close();
  process.exit(0);
});
