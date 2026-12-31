const process = require('process');
const fs = require('fs-extra');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

const dest = 'c:\\metal-p3\\api';
const normalizedDest = path.resolve(dest).toLowerCase();
const nodeExecutable = fs.realpathSync(process.execPath);
const normalizedNodeExecutable = path.resolve(nodeExecutable).toLowerCase();

function resolveInterpreter(interpreter) {
  if (!interpreter) return '';
  try {
    return path.resolve(fs.realpathSync(interpreter)).toLowerCase();
  } catch (e) {
    return interpreter.toLowerCase();
  }
}

function getPort3333Pid() {
  try {
    const netstat = execSync('netstat -ano', { encoding: 'utf8' });
    const match = netstat.split('\n').find((line) => line.includes(':3333') && line.includes('LISTENING'));
    if (match) {
      return Number(match.trim().split(/\s+/).pop());
    }
  } catch (e) {
    // No process on port 3333
  }
  return null;
}

function findPm2Processes(portPid) {
  try {
    const output = execSync('pm2 jlist', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const start = output.indexOf('[');
    const end = output.lastIndexOf(']');
    if (start === -1 || end === -1) return [];
    const list = JSON.parse(output.slice(start, end + 1));
    return list.filter((proc) => {
      const cwd = proc.pm2_env?.pm_cwd ? path.resolve(proc.pm2_env.pm_cwd).toLowerCase() : '';
      const execPath = proc.pm2_env?.pm_exec_path ? path.resolve(proc.pm2_env.pm_exec_path).toLowerCase() : '';
      return (
        cwd === normalizedDest ||
        cwd.startsWith(normalizedDest + path.sep) ||
        execPath === normalizedDest ||
        execPath.startsWith(normalizedDest + path.sep) ||
        (portPid && proc.pid === portPid)
      );
    });
  } catch (e) {
    return [];
  }
}

const portPid = getPort3333Pid();
const pm2Processes = findPm2Processes(portPid);

// Stop any matching PM2 process cleanly so PM2 does not auto-restart it mid-deploy
for (const proc of pm2Processes) {
  if (proc.pm2_env?.status !== 'stopped') {
    console.log(`Stopping PM2 process "${proc.name}" (id ${proc.pm_id})...`);
    execSync(`pm2 stop ${proc.pm_id}`, { stdio: 'inherit' });
  }
}

// Fallback: kill any remaining non-PM2 process holding port 3333 before copying
const remainingPid = getPort3333Pid();
if (remainingPid) {
  try {
    console.log(`Killing process on port 3333 (PID ${remainingPid})...`);
    execSync(`taskkill /F /PID ${remainingPid}`, { stdio: 'inherit' });
  } catch (e) {
    // Process already exited — safe to continue
  }
}

// Use robocopy to overwrite dist files in place — it has native Windows retry/wait logic
// for locked files and does not require deleting the destination first.
// /E = copy subdirs, /IS + /IT = overwrite all files regardless of timestamp/size
// /R:10 /W:5 = retry up to 10 times, wait 5s between retries
// /NP = no progress output; robocopy exit codes 0-7 are all success states
console.log('Copying API files...');
const result = spawnSync('robocopy', ['.\\dist\\apps\\api', dest, '/E', '/IS', '/IT', '/R:10', '/W:5', '/NP'], {
  stdio: 'inherit',
});
if (result.status >= 8) {
  throw new Error(`robocopy failed with exit code ${result.status}`);
}

// Copy and update .env for production database path
const envSrcContent = fs.readFileSync('.env', 'utf8');
const envDestContent = envSrcContent.replace(/DATABASE_URL=.*/, 'DATABASE_URL="file:C:/metal-p3/data/prod.db"');
fs.writeFileSync(path.join(dest, '.env'), envDestContent);
fs.copySync('prisma', path.join(dest, 'prisma'));
fs.copySync('prisma.config.ts', path.join(dest, 'prisma.config.ts'));
fs.copySync('package.json', path.join(dest, 'package.json'));
fs.copySync('package-lock.json', path.join(dest, 'package-lock.json')); // Fixed typo in filename as well
fs.copySync('decorate-angular-cli.js', path.join(dest, 'decorate-angular-cli.js'));

console.log(`Deploying API using Node ${process.version} (${nodeExecutable})...`);

process.chdir(dest);
execSync('npm install', { stdio: 'inherit' });
execSync('npm rebuild better-sqlite3', { stdio: 'inherit' });
execSync('npx prisma db push', { stdio: 'inherit' });
execSync('npx prisma generate', { stdio: 'inherit' });

if (pm2Processes.length > 0) {
  for (const proc of pm2Processes) {
    const currentInterpreter = resolveInterpreter(proc.pm2_env?.exec_interpreter);
    if (currentInterpreter !== normalizedNodeExecutable) {
      const scriptPath = proc.pm2_env?.pm_exec_path || path.join(dest, 'main.js');
      console.log(
        `Recreating PM2 process "${proc.name}" (id ${proc.pm_id}) with interpreter ${nodeExecutable} (was ${proc.pm2_env?.exec_interpreter || 'default'})...`
      );
      execSync(`pm2 delete ${proc.pm_id}`, { stdio: 'inherit' });
      execSync(
        `pm2 start "${scriptPath}" --name "${proc.name}" --cwd "${dest}" --interpreter "${nodeExecutable}"`,
        { stdio: 'inherit' }
      );
    } else {
      console.log(`Starting PM2 process "${proc.name}" (id ${proc.pm_id})...`);
      execSync(`pm2 restart ${proc.pm_id} --update-env`, { stdio: 'inherit' });
    }
  }
  execSync('pm2 save', { stdio: 'inherit' });
} else {
  console.log(`No existing PM2 process found for ${dest}; skipping PM2 restart.`);
}
