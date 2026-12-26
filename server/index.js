import { startServer } from './app.js';

// Ctrl+C or a stop request closes it like quitting does, ending the AI apps it runs (local/cli.js).
for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(0));

const host = process.env.HOST || '127.0.0.1';
const { port, setupCode } = await startServer({ host, port: Number(process.env.PORT || 4317) });

console.log(`[acc] RunFex running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
if (setupCode) console.log(`[acc] First run: create your account in the browser with setup code ${setupCode}`);
