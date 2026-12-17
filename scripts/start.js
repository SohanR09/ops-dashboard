// Installs node modules, then starts the server.
// Used by ../run.sh, but also works on its own: `node scripts/start.js`.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const isWindows = process.platform === 'win32';

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, stdio: 'inherit', shell: isWindows });
    child.on('error', reject);
    child.on('exit', (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} failed (${signal ?? `exit code ${code}`})`)));
  });
}

try {
  console.log('Installing node modules...');
  await run('npm', ['install', '--no-audit', '--no-fund']);
} catch (e) {
  console.error(`\n${e.message}`);
  process.exit(1);
}

console.log('Starting the server...');
const server = spawn(process.execPath, ['src/server.js'], { cwd: root, stdio: 'inherit' });

// Pass Ctrl+C / kill through to the server so it shuts down cleanly.
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));
server.on('exit', (code, signal) => process.exit(signal ? 0 : code ?? 0));
