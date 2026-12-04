const { spawn } = require('node:child_process');
const path = require('node:path');

const electronExe = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'electron.exe');
const child = spawn(electronExe, ['.', '--smoke-test'], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
});

let stdout = '';
let stderr = '';

child.stdout.on('data', (d) => { stdout += d.toString(); });
child.stderr.on('data', (d) => { stderr += d.toString(); });

child.on('close', (code) => {
  console.log('Exit code:', code);
  console.log('STDOUT:\n', stdout);
  console.log('STDERR:\n', stderr);
});
