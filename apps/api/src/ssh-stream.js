// @ts-nocheck -- known type errors; remove this line once the file type-checks.
// Use UTF-16 offsets on both ends, so fragmented UTF-8 and repeated output
// never require guessing where to resume. Retain at most one scrollback window.
const windowSize = 262144;
export function appendShellOutput(session, text) {
  const combined = session.output + text;
  session.dropped = (session.dropped || 0) + Math.max(0, combined.length - windowSize);
  session.output = combined.slice(-windowSize);
  session.onOutput?.();
}

// Renew the authenticated HTTP request regularly; keep the underlying PTY open.
export function streamShellOutput(req, res, session, { lifetime = 15000, maxPending = 1048576, cursor } = {}) {
  const resumable = cursor !== undefined;
  let position = resumable ? Number(cursor) : 0;
  if (resumable && (!Number.isSafeInteger(position) || position < 0 || position > (session.offset || 0)))
    throw Object.assign(Error('Invalid terminal output position.'), { status: 400 });
  session.releaseOutput?.();
  let ended = false;
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const cleanup = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearInterval(heartbeat);
    res.off('close', cleanup);
    if (session.releaseOutput === finish) {
      session.releaseOutput = null;
      session.onOutput = null;
    }
  };
  const finish = () => {
    cleanup();
    if (!res.destroyed) res.end();
  };
  const flush = () => {
    if (ended) return;
    if (res.destroyed || res.writableEnded) {
      cleanup();
      return;
    }
    if (res.writableLength > maxPending) {
      cleanup();
      res.destroy();
      return;
    }
    let output = session.output;
    session.output = '';
    let gap = false;
    if (resumable) {
      session.offset = (session.offset || 0) + (session.dropped || 0) + output.length;
      session.history = ((session.dropped ? '' : session.history || '') + output).slice(-windowSize);
      const earliest = session.offset - session.history.length;
      gap = position < earliest;
      output = session.history.slice(Math.max(0, position - earliest));
      position = Math.max(earliest, position);
    }
    session.dropped = 0;
    // A control character can expand to six bytes in JSON. Split large bursts
    // without splitting a surrogate pair or exceeding the browser frame limit.
    while (output || session.closed) {
      let size = Math.min(output.length, 65536);
      if (size < output.length && /[\uD800-\uDBFF]/.test(output[size - 1])) size--;
      const closed = session.closed && size === output.length;
      position += size;
      res.write(
        JSON.stringify({
          output: output.slice(0, size),
          closed,
          ...(resumable ? { cursor: position, gap } : {}),
          ...(closed && session.updateResult ? { updateResult: session.updateResult } : {}),
        }) + '\n',
      );
      gap = false;
      output = output.slice(size);
      if (!output) break;
    }
    if (session.closed) finish();
  };
  const timer = setTimeout(finish, lifetime);
  timer.unref?.();
  const heartbeat = setInterval(() => {
    if (res.writableLength > maxPending) {
      cleanup();
      res.destroy();
      return;
    }
    res.write('{"output":"","closed":false,"heartbeat":true}\n');
  }, 5000);
  heartbeat.unref?.();
  session.releaseOutput = finish;
  session.onOutput = flush;
  res.on('close', cleanup);
  flush();
  return finish;
}
