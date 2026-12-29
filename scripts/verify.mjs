import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const isWindows = process.platform === 'win32';

const steps = [
  { name: 'governance-gate', script: 'npm run test:governance-gate', timeoutMs: 120_000 },
  { name: 'runtime-config', script: 'npm run test:runtime-config', timeoutMs: 120_000 },
  { name: 'ocr-device-uat-contract', script: 'npm run test:ocr-device-uat-contract', timeoutMs: 120_000 },
  { name: 'joel-scheduler-contract', script: 'npm run test:joel-scheduler-contract', timeoutMs: 120_000 },
  { name: 'download-apk-contract', script: 'npm run test:download-apk-contract', timeoutMs: 120_000 },
  { name: 'admin-users-reset-contract', script: 'npm run test:admin-users-reset-contract', timeoutMs: 120_000 },
  { name: 'password-change-complete-contract', script: 'npm run test:password-change-complete-contract', timeoutMs: 120_000 },
  { name: 'profile-recovery-contract', script: 'npm run test:profile-recovery-contract', timeoutMs: 120_000 },
  { name: 'pwa-manifest-contract', script: 'npm run test:pwa-manifest-contract', timeoutMs: 120_000 },
  { name: 'release-health', script: 'npm run test:release-health', timeoutMs: 120_000 },
  { name: 'password-policy', script: 'npm run test:password-policy', timeoutMs: 120_000 },
  { name: 'recovery-pin-contract', script: 'npm run test:recovery-pin-contract', timeoutMs: 120_000 },
  { name: 'batch-export-contract', script: 'npm run test:batch-export-contract', timeoutMs: 120_000 },
  { name: 'provision-users', script: 'npm run test:provision-users', timeoutMs: 120_000 },
  { name: 'seed-users', script: 'npm run test:seed-users', timeoutMs: 120_000 },
  { name: 'docker-ensure', script: 'npm run test:docker-ensure', timeoutMs: 120_000 },
  { name: 'lint', script: 'npm run lint', timeoutMs: 360_000 },
  { name: 'typecheck', script: 'npm run typecheck', timeoutMs: 360_000 },
  {
    name: 'build',
    script: 'npm run build',
    timeoutMs: 600_000,
    env: { CI: null, SENATLA_API_MODE: 'local', VERCEL: '0' },
  },
  { name: 'tests', script: 'npm run test:ci', timeoutMs: 900_000, env: { CI: 'true' }, successPattern: /TOTAL:\s+[1-9]\d*\s+SUCCESS\b/, failurePattern: /TOTAL:\s+\d+\s+FAILED\b/i },
];

function now() {
  return new Date().toISOString();
}

function formatDuration(startedAt) {
  return `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
}

function killProcessTree(child) {
  return new Promise((resolve) => {
    if (!child.pid) {
      resolve();
      return;
    }

    const fallback = setTimeout(resolve, 15000);

    if (isWindows) {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
      killer.on('close', () => {
        clearTimeout(fallback);
        resolve();
      });
      killer.on('error', () => {
        clearTimeout(fallback);
        resolve();
      });
      return;
    }

    // The shell and browser descendants share a process group. Terminate the
    // whole group; otherwise a timed-out Karma process can survive CI cleanup.
    clearTimeout(fallback);
    const terminate = (signal) => {
      try { process.kill(-child.pid, signal); } catch (error) {
        if (error.code !== 'ESRCH') console.error('[verify] Process-group cleanup failed.');
      }
    };
    terminate('SIGTERM');
    setTimeout(() => {
      terminate('SIGKILL');
      resolve();
    }, 250);
  });
}

function buildChildEnv(step) {
  const childEnv = {
    ...process.env,
    ...step.env,
    SENATLA_API_MODE: process.env.SENATLA_API_MODE ?? 'local',
  };

  for (const key of Object.keys(childEnv)) {
    const normalizedKey = key.toLowerCase();
    if (normalizedKey.startsWith('npm_') || normalizedKey === 'init_cwd' || childEnv[key] === null) {
      delete childEnv[key];
    }
  }

  return childEnv;
}

export function runStep(step, { echo = true } = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let settled = false;
    let output = '';
    let successSeen = false;
    let failureSeen = false;
    console.log(`[verify] ${now()} START ${step.name}: ${step.script}`);

    const command = isWindows ? 'cmd.exe' : 'sh';
    const args = isWindows ? ['/d', '/s', '/c', step.script] : ['-c', step.script];

    const shouldCaptureOutput = Boolean(step.successPattern || step.failurePattern);
    const child = spawn(command, args, {
      env: buildChildEnv(step),
      shell: false,
      detached: !isWindows,
      stdio: shouldCaptureOutput ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });

    const capture = (chunk, writer) => {
      const text = chunk.toString();
      output += text;
      // Make evidence sticky before trimming the rolling buffer. A verbose
      // runner must never erase an earlier failure marker.
      successSeen ||= Boolean(step.successPattern?.test(output));
      failureSeen ||= Boolean(step.failurePattern?.test(output));
      if (output.length > 200_000) {
        output = output.slice(-100_000);
      }
      if (echo) writer.write(chunk);
    };

    if (shouldCaptureOutput) {
      child.stdout?.on('data', (chunk) => capture(chunk, process.stdout));
      child.stderr?.on('data', (chunk) => capture(chunk, process.stderr));
    }

    const hasSuccessEvidence = () => successSeen && !failureSeen;
    const detachChild = () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    };

    const timer = setTimeout(async () => {
      if (settled) {
        return;
      }
      settled = true;
      console.error(`[verify] ${now()} TIMEOUT ${step.name} after ${formatDuration(startedAt)}`);
      await killProcessTree(child);
      detachChild();
      resolve(false);
    }, step.timeoutMs);

    child.on('error', (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      console.error(`[verify] ${now()} ERROR ${step.name}: ${error.message}`);
      resolve(false);
    });

    child.on('close', (code, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);

      const evidenceOk = (!step.successPattern || hasSuccessEvidence()) && !failureSeen;
      if (code === 0 && signal === null && evidenceOk) {
        console.log(`[verify] ${now()} PASS ${step.name} in ${formatDuration(startedAt)}`);
        resolve(true);
        return;
      }

      if (code === 0 && !evidenceOk) {
        console.error(`[verify] ${now()} FAIL ${step.name}: expected nonzero test count and clean completion evidence missing`);
      }
      console.error(`[verify] ${now()} FAIL ${step.name} in ${formatDuration(startedAt)} code=${code ?? 'null'} signal=${signal ?? 'null'}`);
      resolve(false);
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`[verify] ${now()} Senatla Ops deterministic release gate`);

  for (const step of steps) {
    const passed = await runStep(step);
    if (!passed) {
      console.error(`[verify] ${now()} Gate failed at ${step.name}`);
      process.exit(1);
    }
  }

  console.log(`[verify] ${now()} PASS release gate: ${steps.map(({ name }) => name).join(', ')}`);
}
