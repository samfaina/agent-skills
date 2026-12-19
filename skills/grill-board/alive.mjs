// Whether a process is still running. One of another user can't be signalled, but is there.
export function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error.code === 'EPERM';
  }
}
