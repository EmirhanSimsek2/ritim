import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

// Execute the actual Worker SQL against a disposable in-memory SQLite database.
// This adapter models D1's result shape and batch transaction, not the Cloudflare runtime.
export function sqliteD1({ maxQueries = Infinity } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  for (const migration of ['0001_initial.sql', '0002_habits.sql', '0003_notes.sql', '0004_inventory.sql', '0005_inventory_import_flag.sql', '0006_usage_counters.sql', '0007_device_tokens.sql', '0008_device_token_scopes.sql', '0009_course_photos.sql', '0010_push_notifications.sql', '0011_mcp_oauth.sql', '0012_mail_suggestions.sql', '0013_morning_digest_canvas.sql', '0014_canvas_grades_cache.sql', '0015_canvas_grade_notifications.sql', '0015_event_reminders.sql', '0016_suggestion_time_and_content_hash.sql'])
    sqlite.exec(readFileSync(new URL('../../migrations/' + migration, import.meta.url), 'utf8'));
  const metrics = { queries: 0, statements: 0, maxPayloadBytes: 0 };
  function query() {
    metrics.queries++;
    if (metrics.queries > maxQueries) throw Error('Too many D1 queries in one invocation');
  }
  function prepare(sql, values = []) {
    return {
      sql, values,
      bind(...bound) { return prepare(sql, bound); },
      async first(column) {
        query(); metrics.statements++;
        const row = sqlite.prepare(sql).get(...values);
        return row ? (column ? row[column] : { ...row }) : null;
      },
      async all() { query(); return execute(this); },
      async run() { query(); return execute(this); },
    };
  }
  function execute(statement) {
    metrics.statements++;
    const results = sqlite.prepare(statement.sql).all(...statement.values).map(row => ({ ...row }));
    metrics.maxPayloadBytes = Math.max(metrics.maxPayloadBytes,
      results.reduce((size, row) => size + (typeof row.payload === 'string' ? Buffer.byteLength(row.payload) : 0), 0));
    const changes = sqlite.prepare('SELECT changes() AS changes').get().changes;
    return { results, success: true, meta: { changes } };
  }
  const DB = {
    prepare,
    async batch(statements) {
      query();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(execute);
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { DB, sqlite, metrics,
    resetQueries() { metrics.queries = 0; metrics.statements = 0; metrics.maxPayloadBytes = 0; },
    close: () => sqlite.close() };
}
