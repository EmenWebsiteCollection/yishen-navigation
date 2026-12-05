// SQL is supplied by the community modules. User values stay in bind parameters.
export function createPostgresDatabase(sql) {
  async function within(run, attempt = 0) {
    try {
      return await sql.begin("isolation level repeatable read", async transaction => {
        await transaction.unsafe("SET LOCAL search_path TO yimen_community, pg_catalog");
        return run(transaction);
      });
    } catch (error) {
      if (error.code === "40001" && attempt < 2) return within(run,attempt+1);
      throw error;
    }
  }

  function prepare(query,values = []) {
    let index = 0;
    const statement = query.replace(/\?/g, () => "$" + ++index);
    const execute = transaction => transaction.unsafe(statement,values);
    return {
      bind: (...bindings) => prepare(query,bindings),
      execute,
      first: () => within(async transaction => (await execute(transaction))[0] ?? null),
      // 与 dev/local-db.mjs 的适配器保持同样形状：identityQueue 用 .all() 取 {results}。
      all: () => within(async transaction => ({results:await execute(transaction)})),
      run: () => within(async transaction => ({meta:{changes:(await execute(transaction)).count}})),
    };
  }

  function batch(statements) {
    return within(async transaction => {
      const results = [];
      for (const prepared of statements) {
        results.push({results:await prepared.execute(transaction)});
      }
      return results;
    });
  }

  return {prepare,batch};
}
