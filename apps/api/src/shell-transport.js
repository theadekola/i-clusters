// @ts-nocheck -- known type errors; remove this line once the file type-checks.
import { shellSession, writeShellInput, closeShell, sessionOS, openGuestUpdate } from './ssh-access.js';
import { updateShellPresence } from './ssh-idle.js';
import { streamShellOutput } from './ssh-stream.js';

export async function shellAction(action, user, login, { id, body = {}, cursor, host }, response) {
  const session = shellSession(id, user);
  if (session.sessionId !== login)
    throw Object.assign(Error('SSH session unavailable. Reconnect to continue.'), { status: 404 });
  if (action === 'close') {
    closeShell(id, user);
    return { ok: true };
  }
  if (session.mode !== 'shell') throw Object.assign(Error('Not a shell session'), { status: 400 });
  session.lastContact = Date.now();
  switch (action) {
    case 'os':
      return { id: await sessionOS(id, user) };
    case 'target':
      return { target: session.target };
    case 'guest-update':
      return openGuestUpdate(id, user, login, async () => host);
    case 'output':
      if (!session.closed && session.hiddenAt == null) session.touched = Date.now();
      streamShellOutput(null, response, session, { cursor });
      return;
    case 'read': {
      if (session.releaseOutput) throw Object.assign(Error('Shell output is already streaming'), { status: 409 });
      const output = session.output;
      session.output = '';
      return { output, closed: session.closed };
    }
    case 'write':
      writeShellInput(session, body.input);
      if (body.presence) updateShellPresence(session, body.presence);
      if (body.input) updateShellPresence(session, 'active');
      if (Number.isInteger(body.cols) && Number.isInteger(body.rows)) {
        session.stream.setWindow(Math.min(100, Math.max(10, body.rows)), Math.min(300, Math.max(20, body.cols)), 0, 0);
      }
      return { ok: true };
    default:
      throw Object.assign(Error('Unknown terminal operation'), { status: 400 });
  }
}
