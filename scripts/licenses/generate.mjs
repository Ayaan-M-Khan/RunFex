// Writes the licence files, or with --check compares them and applies the policy without writing them.
//   node scripts/licenses/generate.mjs [--check] [--report file.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, compare, readInputs } from './lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const reportFile = args.includes('--report') ? args[args.indexOf('--report') + 1] : null;
if (args.includes('--report') && !reportFile) { console.error('--report needs a file name.'); process.exit(2); }

const { files, report } = build(readInputs(root));
let stale = [];
if (check) stale = compare(root, files);
else {
  fs.rmSync(path.join(root, 'public/licenses/texts'), { recursive: true, force: true });
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
}
const violations = [...stale.map((message) => ({ rule: 'stale', component: null, message: `${message}. Run npm run licenses:generate.` })), ...report.violations];
const passed = violations.length === 0;
if (reportFile) fs.writeFileSync(reportFile, `${JSON.stringify({ passed, violations, needs_human_judgement: report.judgement, warnings: report.warnings, counts: report.counts }, null, 2)}\n`);

for (const w of report.warnings) console.log(`Build tool: ${w.message}`);
for (const j of report.judgement) console.log(`For a person to decide: ${j.message}`);
for (const v of violations) console.error(`Failed: ${v.message}`);
console.log(`${violations.length} failed, ${report.judgement.length} for a person to decide, ${report.warnings.length} about build tools.${check ? '' : ` Wrote ${Object.keys(files).length} files.`}`);
process.exitCode = passed ? 0 : 1;
