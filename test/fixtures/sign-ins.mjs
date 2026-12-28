/**
 * For tests about something else than sign-in rules: plan sign-ins may do every kind of work, and the Claude API's
 * cost was agreed to for work you start and the daily summary. The rules themselves are tested in provider-rules.test.js.
 * Call it after setting ACC_DATA_DIR or ACC_DB_PATH: it opens the database.
 */
export async function anySignIn() {
  const { saveBilling, setPlanRulesForTests } = await import('../../server/provider-rules.js');
  setPlanRulesForTests({ any: { scheduled: true, team: true } });
  saveBilling({ engine: 'claude-api', ok: true });
  saveBilling({ summary: true });
}
