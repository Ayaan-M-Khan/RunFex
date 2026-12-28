/** The colored tile with initials that stands for an AI or a tool. These aren’t the companies’ logos. */
import { esc } from './format.js';
import { ICON } from './icons.js';

export const HUE = { Anthropic: 'clay', OpenAI: 'mint', Google: 'blue', GitHub: 'slate', Anysphere: 'slate', 'Perplexity AI': 'teal', 'Your own': 'violet', 'RunFex': 'brand', 'Meridian': 'brand' };

export const MONO = { 'claude-code': 'CC', codex: 'Cx', 'gemini-cli': 'Ge', 'antigravity-cli': 'Ag', 'copilot-cli': 'GH', 'cursor-cli': 'Cu', anthropic: 'An', openai: 'OA', 'claude-api': 'An', 'cloud-runner': 'CR' };
export function monogram(name) {
  const words = String(name ?? '').replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return esc(words[0].slice(0, 2).replace(/^./, (c) => c.toUpperCase()));
  return esc((words[0][0] + words[1][0]).toUpperCase());
}
/** A vendor-tinted monogram tile. It is a label, not the vendor's logo. */
export function logo(item, size = '') {
  const hue = HUE[item.vendor] ?? 'slate';
  const inner = item.kind === 'builtin' ? ICON.spark : MONO[item.adapter] ?? monogram(item.adapter_name ?? item.name);
  return `<span class="logo ${size} hue-${hue}" aria-hidden="true">${inner}</span>`;
}
export const engineLogo = (e, size = '') => logo({ vendor: e.vendor, name: e.label, adapter: e.id }, size);
const ENGINE_VENDOR = { 'claude-code': 'Anthropic', 'claude-api': 'Anthropic', codex: 'OpenAI', 'gemini-cli': 'Google', 'antigravity-cli': 'Google', 'copilot-cli': 'GitHub', 'cursor-cli': 'Anysphere' };
export const engineById = (id, label) => engineLogo({ id, label, vendor: ENGINE_VENDOR[id] }, 'xs');
