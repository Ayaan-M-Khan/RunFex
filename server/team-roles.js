/** The roles of an AI team (team.js), and which AIs suit each. Nothing is imported here, so anything can read it early. */
export const ROLES = {
  planner: { title: 'Planner', does: 'Plans the work', prefer: ['codex', 'claude-code', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'cursor-cli', 'claude-api'] },
  builder: { title: 'Builder', does: 'Does the work and applies fixes', prefer: ['claude-code', 'claude-api', 'cursor-cli', 'copilot-cli', 'codex', 'gemini-cli', 'antigravity-cli'] },
  reviewer: { title: 'Reviewer', does: 'Checks the work', prefer: ['codex', 'claude-code', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'claude-api', 'cursor-cli'] },
  debugger: { title: 'Debugger', does: 'Finds the cause of problems', prefer: ['gemini-cli', 'antigravity-cli', 'codex', 'claude-code', 'copilot-cli', 'cursor-cli', 'claude-api'] },
};

/**
 * Roles you can add, off by default. They only work in a folder: after the build, one writes tests and the other
 * documentation, before anything is checked and reviewed.
 */
export const EXTRA_ROLES = {
  tester: { title: 'Tester', does: 'Writes tests for the work', prefer: ['codex', 'claude-code', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'cursor-cli'] },
  writer: { title: 'Writer', does: 'Updates the documentation', prefer: ['claude-code', 'gemini-cli', 'antigravity-cli', 'codex', 'copilot-cli', 'cursor-cli'] },
};
export const ANY_ROLE = { ...ROLES, ...EXTRA_ROLES };
/** Roles whose AI may change files. */
export const EDITS = ['builder', 'tester', 'writer'];

export const MAX_ROUNDS = 3;
