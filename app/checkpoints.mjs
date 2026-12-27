// Save points for a whole game. Each one is an ordinary git commit.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { project } from './projects.mjs';

const FIX = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.longpaths=true'];

const git = (...args) => new Promise((resolve, reject) => {
  execFile('git', [...FIX, ...args], { cwd: project().root, windowsHide: true, maxBuffer: 1 << 26 }, (error, out, err) => {
    if (!error) return resolve(out.trim());
    reject(new Error(error.code === 'ENOENT' ? 'Checkpoints need Git, which is not installed (git-scm.com)' : err.trim() || error.message));
  });
});

const started = () => existsSync(path.join(project().root, '.git'));

async function commit(message, always) {
  await git('add', '-A');
  if (!always && !(await git('status', '--porcelain'))) return false;
  const known = await git('config', 'user.email').catch(() => '');
  const who = known ? [] : ['-c', 'user.name=Spritez', '-c', 'user.email=spritez@localhost'];
  await git(...who, 'commit', '--allow-empty', '-m', message);
  return true;
}

export const checkpoints = {
  async list() {
    if (!started()) return [];
    const out = await git('log', '-n', '100', '--pretty=format:%H%x1f%ct%x1f%s').catch(() => '');
    return out.split('\n').filter(Boolean).map((line) => { const [id, at, message] = line.split('\x1f'); return { id, at: at * 1000, message }; });
  },
  async save(message) {
    if (!started()) await git('init');
    return commit(String(message || 'Checkpoint'), false);
  },
  /** Goes back to a checkpoint. What you had just before is saved as its own checkpoint first. */
  async restore(id) {
    if (!/^[0-9a-f]{40}$/.test(id)) throw new Error('Unknown checkpoint');
    const name = await git('log', '-1', '--pretty=%s', id);
    await commit(`Before going back to "${name}"`, false);
    await git('read-tree', '-u', '--reset', id);
    await commit(`Went back to "${name}"`, false);
  },
};
