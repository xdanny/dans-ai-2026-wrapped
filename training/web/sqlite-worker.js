// Loaded into a fresh blob worker with a verified inline sql.js runtime.
// Only the disposable example database exists here. The page kills stalled workers.
self.onmessage = async ({data:{seed,sql}}) => {
  let db, statement;
  try {
    const clean = sql.trim().replace(/;\s*$/, "");
    if (clean.length > 12000 || !/^(?:SELECT|WITH)\b/i.test(clean) || /[;\0]/.test(clean) ||
        /\b(?:ATTACH|DETACH|PRAGMA|BEGIN|VACUUM|INSERT|DELETE|UPDATE|DROP|RECURSIVE|LOAD_EXTENSION|READFILE|WRITEFILE|RANDOMBLOB|ZEROBLOB|PRINTF|FORMAT|GROUP_CONCAT|REPLACE|HEX|JSON_GROUP_ARRAY|JSON_GROUP_OBJECT)\b/i.test(clean)) {
      throw new Error("Try a single read-only SELECT on the sample tables.");
    }
    const sqlite = await initSqlJs();
    db = new sqlite.Database();
    db.run(seed);
    db.run("PRAGMA trusted_schema=OFF");
    db.run("PRAGMA query_only=ON");
    statement = db.prepare(clean);
    const columns = statement.getColumnNames();
    if (!columns.length || columns.length > 32) throw new Error("Select between 1 and 32 columns.");
    const rows = [];
    while (statement.step()) {
      if (rows.length >= 100) throw new Error("Limit the result to 100 rows.");
      const row = statement.get();
      for (const cell of row) {
        if ((cell !== null && typeof cell === "object") ||
            (typeof cell === "number" && !Number.isFinite(cell)) ||
            (typeof cell === "string" && cell.length > 16000)) {
          throw new Error("Select small numeric or text values only.");
        }
      }
      rows.push(row);
    }
    postMessage({columns, rows});
  } catch (error) {
    postMessage({error:error.message || "SQLite could not run this query."});
  } finally {
    if (statement) statement.free();
    if (db) db.close();
  }
};
