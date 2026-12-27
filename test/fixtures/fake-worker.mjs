/**
 * Test stand-in for the Claude Code CLI that works on files: the task's instructions hold a line
 *   OPS:{"write":{"a.txt":"…"},"rename":{"A.txt":"a.txt"},"delete":["b.txt"],"wait":"/path/to/file","fail":"message"}
 * and it does that in the folder it runs in, as its edits would, when it was allowed to edit. `wait`: it goes on once
 * that file exists.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
if (args[0] === '--version') {
  console.log('9.9.9 (Claude Code)');
  process.exit(0);
}
if (args[0] === 'auth') {
  out({ loggedIn: true, authMethod: 'claude.ai', email: 'test@example.com', subscriptionType: 'max' });
  process.exit(0);
}
const prompt = fs.readFileSync(0, 'utf8');
const ops = JSON.parse(/^OPS:(\{.*\})$/m.exec(prompt)?.[1] ?? '{}');
const tools = args[args.indexOf('--tools') + 1];
if (process.env.FAKE_WORKER_LOG) {
  fs.appendFileSync(process.env.FAKE_WORKER_LOG, `${JSON.stringify({ cwd: process.cwd(), tools, system: args[args.indexOf('--system-prompt') + 1], files: fs.readdirSync('.').sort() })}\n`);
}
if (ops.wait) while (!fs.existsSync(ops.wait)) await new Promise((r) => setTimeout(r, 20));
if (args.includes('acceptEdits')) {
  for (const [file, text] of Object.entries(ops.write ?? {})) {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, text);
  }
  for (const [from, to] of Object.entries(ops.rename ?? {})) fs.renameSync(from, to);
  for (const file of ops.delete ?? []) fs.rmSync(file, { recursive: true });
}
if (ops.hang) await new Promise((r) => setTimeout(r, 60_000));
out({ type: 'result', subtype: ops.fail ? 'error' : 'success', is_error: Boolean(ops.fail), result: ops.fail ?? 'done' });
