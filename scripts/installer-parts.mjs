/**
 * Keeps the WinShell plug-in, which has no license, out of the installer and uninstaller. electron-builder's script
 * calls it for the shortcuts and has no option for that, and NSIS packs a plug-in as soon as one line calls it. So this
 * changes those lines in node_modules to the macros in build/installer.nsh. electron-builder runs it before each build
 * (build.beforePack in package.json). A call it doesn't know stops the build, so a new version can't bring WinShell back.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const MACROS = {
  SetLnkAUMI: 'shortcutSetAppId',
  UninstShortcut: 'shortcutUnpin',
  UninstAppUserModelId: 'appIdForget',
};

/** One of electron-builder's NSIS files with its WinShell calls replaced. */
export function withoutWinShell(text, name = 'script') {
  return text.replace(/^([ \t]*)WinShell::(\w*)/gim, (line, indent, call) => {
    if (!Object.hasOwn(MACROS, call)) throw new Error(`${name} calls WinShell in a way RunFex has no replacement for: ${line.trim()}`);
    return `${indent}!insertmacro ${MACROS[call]}`;
  });
}

export const templatesDir = () => path.join(path.dirname(createRequire(import.meta.url).resolve('app-builder-lib/package.json')), 'templates', 'nsis');

/** Changes the files in place; doing it again changes nothing. Returns the names of the files it changed. */
export function replaceWinShell(dir = templatesDir()) {
  const changed = [];
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(nsh|nsi)$/i.test(f));
  if (!files.length) throw new Error(`No installer scripts in ${dir}.`);
  for (const f of files) {
    const file = path.join(dir, f);
    const text = fs.readFileSync(file, 'utf8');
    const next = withoutWinShell(text, f);
    if (/WinShell::/i.test(next)) throw new Error(`${f} still calls WinShell.`);
    if (next === text) continue;
    fs.writeFileSync(file, next);
    changed.push(f);
  }
  return changed;
}

export default function beforePack(context) {
  if (context.electronPlatformName === 'win32') replaceWinShell();
}
