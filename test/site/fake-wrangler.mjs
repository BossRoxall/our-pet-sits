// Stands in for Cloudflare's command: remembers in a file what a real account would.
import fs from 'node:fs';
import path from 'node:path';

const file = process.env.FAKE_ACCOUNT;
const a = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2).join(' ');
a.ran.push(args);
let code = 0;
const no = (text) => {
  console.error(text);
  code = 1;
};
if (args.startsWith('whoami')) a.signedIn || no('Not logged in');
else if (args.startsWith('login')) a.signedIn = true;
else if (args.startsWith('r2 bucket info')) a.bucket || no('The specified bucket does not exist. [code: 10006]');
else if (args.startsWith('r2 bucket create')) {
  if (!a.r2) no('Please enable R2 through the Cloudflare Dashboard. [code: 10042]');
  else if (a.bucket) no('already exists [code: 10073]');
  else a.bucket = true;
} else if (args.startsWith('r2 object put')) {
  const to = path.join(a.store, process.argv[5].slice(process.argv[5].indexOf('/')));
  if (a.failOn && to.endsWith(a.failOn)) no('It broke off.');
  else {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(process.argv[process.argv.indexOf('--file') + 1], to);
  }
} else if (args.startsWith('r2 object delete')) {
  // It was never really there.
} else if (args.startsWith('deploy') && args.endsWith('--dry-run')) console.log('--dry-run: exiting now.');
else if (args.startsWith('deploy')) {
  a.deploys++;
  fs.writeFileSync(
    process.env.WRANGLER_OUTPUT_FILE_PATH,
    `{"type":"wrangler-session"}\n{"type":"deploy","targets":["https://pet-sits.example.workers.dev"]}\n`,
  );
} else if (args.startsWith('secret list'))
  console.log(JSON.stringify(Object.keys(a.secrets).map((name) => ({ name, type: 'secret_text' }))));
else if (args.startsWith('secret put')) a.secrets[process.argv[4]] = fs.readFileSync(0, 'utf8');
else no(`unknown: ${args}`);
fs.writeFileSync(file, JSON.stringify(a));
process.exitCode = code;
