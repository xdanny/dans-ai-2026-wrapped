// The unmodified, hash-checked sql.js distribution embeds SQLite WebAssembly.
importScripts("sqlite.js");
let session;
async function openPool(seed) {
  const sqlite = await initSqlJs();
  const db = new sqlite.Database();
  db.run(seed);
  db.run("PRAGMA trusted_schema = OFF");
  db.run("PRAGMA query_only = ON");
  const rows = db.exec("SELECT s.name, COUNT(r.ID) FROM swimmer s LEFT JOIN record r ON s.ID = r.Swimmer_ID GROUP BY s.ID, s.name ORDER BY s.ID")[0].values;
  return {db, rows, sqlite:db.exec("SELECT sqlite_version()")[0].values[0][0]};
}
self.onmessage = async ({ data:{seed, statement, filter, index} }) => {
  try {
    // All three questions are fixed at build time. There is no free-form input.
    session ??= openPool(seed);
    const {db, rows, sqlite} = await session;
    const matches = db.exec(statement)[0].values.map(row => row[0]);
    self.postMessage({index, filter, rows, matches, sqlite});
  } catch {
    self.postMessage({index, failed:true});
  }
};
