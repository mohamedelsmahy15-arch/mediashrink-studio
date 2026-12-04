const { spawn } = require('node:child_process');
const path = require('node:path');

const electronExe = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
console.log('Spawning electron:', electronExe);

const child = spawn(electronExe, ['.'], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

child.stdout.on('data', (d) => {
  console.log('[STDOUT]', d.toString());
});

child.stderr.on('data', (d) => {
  console.log('[STDERR]', d.toString());
});

child.on('error', (err) => {
  console.error('[SPAWN_ERROR]', err);
});

child.on('close', (code) => {
  console.log('[CLOSED] Exit code:', code);
});

setTimeout(() => {
  console.log('5 seconds elapsed. Checking child status...');
  if (!child.killed) {
    console.log('Child is still alive! PID:', child.pid);
  }
}, 5000);
