import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

export function createLocalDatabase() {
  const sql = new DatabaseSync(":memory:");
  const migrations = new URL("../drizzle/", import.meta.url);
  const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", migrations), "utf8"));
  for (const { tag } of journal.entries) {
    sql.exec(readFileSync(new URL(tag + ".sql", migrations), "utf8"));
  }

  // Reuse the Worker's queries and transactions in tests and local preview.
  function prepare(query, args = []) {
    const statement = sql.prepare(query);
    return {
      bind: (...values) => prepare(query, values),
      first: () => statement.get(...args) ?? null,
      all: () => ({ results: statement.all(...args) }),
      run: () => ({ meta: { changes: Number(statement.run(...args).changes) } }),
    };
  }

  function batch(statements) {
    sql.exec("BEGIN");
    try {
      const results = statements.map(statement => statement.all());
      sql.exec("COMMIT");
      return results;
    } catch (error) {
      sql.exec("ROLLBACK");
      throw error;
    }
  }

  return { prepare, batch };
}
