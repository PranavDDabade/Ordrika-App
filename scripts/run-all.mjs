import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const isWindows = process.platform === 'win32';

const PROCESSES =
  mode === 'start'
    ? [
        { name: 'server', args: ['--prefix', 'server', 'start'] },
        {
          name: 'client',
          args: ['--prefix', 'client', 'run', 'preview', '--', '--port', '5174'],
        },
      ]
    : [
        { name: 'server', args: ['--prefix', 'server', 'run', 'dev'] },
        { name: 'client', args: ['--prefix', 'client', 'run', 'dev'] },
      ];

const children = [];
let shuttingDown = false;

function pipeWithPrefix(stream, label, writer) {
  if (!stream) return;
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  rl.on('line', (line) => {
    writer.write(`[${label}] ${line}\n`);
  });
}

function terminateChild(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (isWindows && child.pid) {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of children) {
    terminateChild(child);
  }

  setTimeout(() => process.exit(exitCode), 300);
}

for (const proc of PROCESSES) {
  const command = isWindows ? 'cmd.exe' : 'npm';
  const commandArgs = isWindows ? ['/d', '/s', '/c', 'npm.cmd', ...proc.args] : proc.args;
  const child = spawn(command, commandArgs, {
    cwd: ROOT_DIR,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });

  children.push(child);
  pipeWithPrefix(child.stdout, proc.name, process.stdout);
  pipeWithPrefix(child.stderr, proc.name, process.stderr);

  child.on('error', (err) => {
    process.stderr.write(`[${proc.name}] Failed to start: ${err.message}\n`);
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    if (code && code !== 0) {
      process.stderr.write(
        `[${proc.name}] Exited with code ${code}${signal ? ` (${signal})` : ''}. Stopping remaining services...\n`
      );
      shutdown(code);
    }
  });
}

process.on('SIGINT', () => {
  process.stdout.write('\nStopping server and client...\n');
  shutdown(0);
});

process.on('SIGTERM', () => {
  shutdown(0);
});
