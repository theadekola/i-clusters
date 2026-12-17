import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
export function writeDurableJson(file, value, { backup = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    if (backup && fs.existsSync(file)) {
      fs.copyFileSync(file, file + '.previous');
      fs.chmodSync(file + '.previous', 0o600);
      const prior = fs.openSync(file + '.previous', 'r');
      try {
        fs.fsyncSync(prior);
      } finally {
        fs.closeSync(prior);
      }
    }
    fs.renameSync(tmp, file);
    const dir = fs.openSync(path.dirname(file), 'r');
    try {
      fs.fsyncSync(dir);
    } finally {
      fs.closeSync(dir);
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
export function readDurableJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    if (fs.existsSync(file + '.previous')) {
      try {
        const restored = JSON.parse(fs.readFileSync(file + '.previous', 'utf8'));
        writeDurableJson(file, restored, { backup: false });
        return restored;
      } catch {}
    }
    throw Error('Persisted state is unreadable. Restore a verified controller backup before continuing.');
  }
}
