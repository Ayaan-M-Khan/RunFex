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
  tester: { title: 'Test engineer', does: 'Writes tests for the work', prefer: ['codex', 'claude-code', 'gemini-cli', 'antigravity-cli', 'copilot-cli', 'cursor-cli'] },
  writer: { title: 'Documentation writer', does: 'Updates the documentation', prefer: ['claude-code', 'gemini-cli', 'antigravity-cli', 'codex', 'copilot-cli', 'cursor-cli'] },
};
export const ANY_ROLE = { ...ROLES, ...EXTRA_ROLES };
/** Roles whose AI may change files. */
export const EDITS = ['builder', 'tester', 'writer'];

export const MAX_ROUNDS = 3;

const STEPS = [
  { key: 'plan', role: 'planner', label: 'Plan', verb: 'Planning', weight: 13 },
  { key: 'build', role: 'builder', label: 'Build', verb: 'Building', weight: 40 },
  { key: 'tests', role: 'tester', label: 'Write tests', verb: 'Writing tests', weight: 14 },
  { key: 'docs', role: 'writer', label: 'Write documentation', verb: 'Writing documentation', weight: 8 },
  { key: 'test', role: 'check', label: 'Run check', verb: 'Running the check', weight: 5 },
  { key: 'review', role: 'reviewer', label: 'Review', verb: 'Reviewing', weight: 12 },
];
const ROUND = [
  { key: 'debug', role: 'debugger', label: 'Debug', verb: 'Debugging', weight: 10 },
  { key: 'fix', role: 'builder', label: 'Fix', verb: 'Fixing', weight: 12 },
  { key: 'retest', role: 'check', label: 'Check again', verb: 'Running the check again', weight: 6 },
  { key: 'check', role: 'reviewer', label: 'Final check', verb: 'Final check', weight: 10 },
];

/** A step's key without its round: "fix-2" is the fix step of the second round. */
export const stepOf = (key) => String(key).replace(/-[23]$/, '');
/** Its label without the round, so statistics count a step as one, whichever round it was. */
export const plainLabel = (label) => String(label).replace(/ \(round [23]\)$/, '');
export const cleanRounds = (v) => (Number.isInteger(v) && v >= 1 && v <= MAX_ROUNDS ? v : 1);
export const cleanExtras = (v) => Object.keys(EXTRA_ROLES).filter((r) => Array.isArray(v) && v.includes(r));

/** The steps of one fix round: "fix" in the first, "fix-2" in the second. */
export const roundSteps = (n, check) => ROUND.filter((s) => check || s.role !== 'check')
  .map((s) => (n === 1 ? s : { ...s, key: `${s.key}-${n}`, label: `${s.label} (round ${n})`, verb: `${s.verb} (round ${n})` }));

/**
 * Every step a team may take, with the progress it goes from and to. RunFex itself runs the check steps (checks.js).
 * Later rounds are only added to a task when they're needed, so they share the last tenth.
 */
export function stagesFor({ check = false, extras = [], rounds = 1 } = {}) {
  const first = [...STEPS.filter((s) => (s.role === 'check' ? check : !Object.hasOwn(EXTRA_ROLES, s.role) || extras.includes(s.role))), ...roundSteps(1, check)];
  const later = Array.from({ length: rounds - 1 }, (_, i) => roundSteps(i + 2, check)).flat();
  const spread = (list, from, to) => {
    const total = list.reduce((n, s) => n + s.weight, 0);
    let at = 0;
    return list.map(({ weight, ...s }) => {
      const start = at;
      at += weight;
      return { ...s, from: Math.round(from + ((to - from) * start) / total), to: Math.round(from + ((to - from) * at) / total) };
    });
  };
  return [...spread(first, 2, later.length ? 90 : 99), ...spread(later, 90, 99)];
}
