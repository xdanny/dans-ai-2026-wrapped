import { AsyncDuckDB, VoidLogger } from "../engine/duckdb.mjs";

const engine = new URL("../engine/", import.meta.url);
const data = new URL("../data/", import.meta.url);
const decoder = new TextDecoder();
const MAX_ROWS = 10000;
const MAX_CHARACTERS = 4_000_000;
const column = name => '"' + name.replaceAll('"', '""') + '"';

async function verifiedFile(path, hash, signal, base = data) {
  const url = new URL(path, base);
  if (!url.href.startsWith(base.href)) throw new Error("Unknown data file.");
  const response = await fetch(url, {signal, redirect:"error"});
  if (!response.ok) throw new Error("Couldn’t open " + path + ". Reload the page to try again.");
  const file = await response.arrayBuffer();
  const actual = new Uint8Array(await crypto.subtle.digest("SHA-256", file));
  const signature = Array.from(actual, byte => byte.toString(16).padStart(2, "0")).join("");
  if (hash !== signature) throw new Error("The data file differs from the verified copy. Reload to try again.");
  return new Uint8Array(file);
}

// Bind submitted SQL to this edition even when an older catalog is cached.
export async function readCatalog(hash, signal) {
  const bytes = await verifiedFile("catalog.json", hash, signal, new URL("./", import.meta.url));
  return JSON.parse(decoder.decode(bytes));
}

// DuckDB's lexer returns UTF-8 byte offsets. Only a final SQL delimiter can
// be stripped. Semicolons in strings, dollar quotes and comments stay intact.
async function statement(db, input, check) {
  if (!input.trim()) throw new Error("Enter a query to run.");
  if (input.length > 32768 || input.includes("\0")) throw new Error("Use at most 32,768 characters of SQL.");
  const {offsets, types} = await db.tokenize(input);
  const bytes = new TextEncoder().encode(input);
  const tokens = offsets.filter((offset, i) => types[i] !== 5);
  if (!tokens.length) throw new Error("Enter a query to run.");
  const delimiter = tokens.findIndex(i => bytes[i] === 59);
  if (delimiter !== -1 && delimiter !== tokens.length - 1) {
    if (check) throw new Error("Check result uses the whole editor. Keep one SELECT query to compare its rows.");
    throw new Error("Run one query at a time. Select a statement in the editor and press Run.");
  }
  const sql = delimiter < 0 ? input : decoder.decode(bytes.subarray(0, tokens[delimiter]));
  const first = decoder.decode(bytes.subarray(tokens[0], tokens[0] + 32));
  if (check && !/^(?:select|with)\b/i.test(first)) {
    throw new Error("Check result needs one SELECT query. It can start with WITH.");
  }
  // Keep the entire query inside its enclosing SELECT, including when a
  // reader edits nested CTEs. Ignore quoted strings and comments.
  let depth = 0;
  for (const i of tokens) {
    if (bytes[i] === 40) depth++;
    if (bytes[i] === 41 && --depth < 0) break;
  }
  if (depth !== 0) throw new Error("A parenthesis is missing or out of place.");
  if (!/^(?:(?:select|from|table|values|with|pivot|unpivot|show|describe|desc|summarize)\b|\()/i.test(first)) {
    throw new Error("This is a read-only database. Start with SELECT, WITH or SHOW TABLES.");
  }
  return sql;
}

async function materialize(db, con, dataset, signal) {
  if (dataset.file) {
    const bytes = await verifiedFile(dataset.file, dataset.sha256, signal);
    await db.registerFileBuffer("source.duckdb", bytes);
    await con.query("ATTACH 'source.duckdb' AS source (READ_ONLY)");
    const schema = dataset.period ? column(dataset.period) + "." : "";
    for (const name of dataset.tables) {
      await con.query(`CREATE TABLE ${column(name)} AS FROM source.${schema}${column(name)}`);
    }
    await con.query("DETACH source");
    await db.dropFile("source.duckdb");
    if (!dataset.rawFile) return;
  }
  const input = dataset.rawFile;
  const files = input ? [
    [input.name, input.file, await verifiedFile(input.file, input.sha256, signal, new URL("./", import.meta.url))]
  ] : await Promise.all(dataset.tables.map(async name => {
    const file = name + ".parquet";
    return [name, file, await verifiedFile(dataset.id + "/" + file, dataset.hashes[name], signal)];
  }));
  await con.query("SET custom_extension_repository = '" + engine.href.slice(0, -1).replaceAll("'", "''") + "'");
  await con.query("LOAD parquet");
  for (const [name, file, bytes] of files) {
    if (!/^[a-z][a-z0-9_]*$/.test(name) || file !== name + ".parquet") throw new Error("Unknown table.");
    await db.registerFileBuffer(file, bytes);
    await con.query(`CREATE TABLE ${column(name)} AS FROM read_parquet('${file}')`);
    await db.dropFile(file);
  }
}

async function inspect(con, tables) {
  const catalog = [];
  for (const name of tables) {
    const columns = (await con.query("DESCRIBE " + column(name))).toArray();
    const count = await con.query("SELECT COUNT(*) AS n FROM " + column(name));
    catalog.push({
      name,
      count: Number(count.get(0).n),
      columns: columns.map(row => ({name:row.column_name, type:row.column_type}))
    });
  }
  return catalog;
}

// Materialize the reader's SELECT once so the preview and both comparisons
// use the same rows, even for an expression such as random(). LIMIT applies
// only to the preview. Neither the inputs nor the check are converted to text.
async function comparison(con, dataset, model, text, fields, limit) {
  const step = dataset.pipeline?.steps.find(s => s.model === model);
  if (!step) throw new Error("Choose a model or test first.");
  const ctes = ["_candidate AS MATERIALIZED (\n" + text + "\n)"];
  let stats = "SELECT count(*), 0::BIGINT, 0::BIGINT, count(*) FROM _candidate";
  if (!step.test) {
    // dbt inlines classified into two downstream models. Reconstruct the
    // expected table using the independently calculated rejection reasons.
    const retail = dataset.id === "retail" || !!dataset.period;
    const reference = retail && model === "classified"
      ? "SELECT lines.*, exceptions.reason FROM lines LEFT JOIN exceptions USING (line_id)"
      : "SELECT * FROM " + column(step.model);
    const expected = (await con.query("DESCRIBE " + reference)).toArray();
    if (expected.length !== fields.length) {
      throw new Error(model + " needs " + expected.length + " columns. Your query returned " + fields.length + ".");
    }
    // The retail brief permits different widths for integer money and counts.
    // Comparing native integer values avoids lossy rounding or string equality.
    const integer = /^(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT)$/;
    expected.forEach(({column_name:name, column_type:type}, i) => {
      const field = fields[i];
      const compatible = retail && integer.test(type) && integer.test(field.type);
      if (field.name !== name || (field.type !== type && !compatible)) {
        throw new Error("Column " + (i + 1) + " in " + model + " should be " + name + " (" + type +
          "). Your query returned " + field.name + " (" + field.type + ").");
      }
    });
    ctes.push("_expected AS (" + reference + ")");
    stats = `SELECT (SELECT count(*) FROM _candidate),
                    (SELECT count(*) FROM _expected),
                    (SELECT count(*) FROM (FROM _expected EXCEPT ALL FROM _candidate)),
                    (SELECT count(*) FROM (FROM _candidate EXCEPT ALL FROM _expected))`;
  }
  return "WITH " + ctes.join(",\n") + `
    SELECT counts.*, preview.* FROM (` + stats + `) AS counts
    LEFT JOIN (SELECT COLUMNS(*)::VARCHAR FROM _candidate LIMIT ` + limit + ") AS preview ON true";
}

// DuckDB renders dates, exact decimals and large integers as text *before*
// Arrow can narrow them into JS numbers. Keep the SQL types separately.
async function query(db, dataset, sql, model) {
  const text = await statement(db, sql, model);
  const connection = await db.connect();
  try {
    await connection.query("BEGIN TRANSACTION READ ONLY");
    const source = "FROM (\n" + text + "\n) AS answer";
    const schema = await connection.query("DESCRIBE SELECT * " + source);
    if (schema.numRows > 128) throw new Error("Choose up to 128 result columns.");
    const fields = schema.toArray().map(row => ({name:row.column_name, type:row.column_type}));
    const maxRows = Math.min(MAX_ROWS, Math.floor(200000 / fields.length));
    const plan = model ? await comparison(connection, dataset, model, text, fields, maxRows + 1)
      : "SELECT COLUMNS(*)::VARCHAR " + source + " LIMIT " + (maxRows + 1);
    const stream = await connection.send(plan, true);
    const rows = [];
    let size = 0, check;
    for await (const chunk of stream) {
      if (model && !check && chunk.numRows) {
        const [actual, expected, missing, extra] = [0,1,2,3].map(i => Number(chunk.getChildAt(i).get(0)));
        check = {actual, expected, missing, extra};
        if (!actual) break; // The LEFT JOIN supplies one placeholder row.
      }
      const vectors = fields.map((_, i) => chunk.getChildAt(i + (model ? 4 : 0)));
      for (let i = 0; i < chunk.numRows; ++i) {
        if (rows.length === maxRows) return {fields, rows, more:true, check};
        const row = vectors.map(v => v.get(i));
        for (const item of row) size += item?.length ?? 0;
        if (size > MAX_CHARACTERS) {
          if (rows.length === 0) throw new Error("One row exceeds the display limit. Try selecting fewer or shorter values.");
          return {fields, rows, more:true, check};
        }
        rows.push(row);
      }
    }
    return {fields, rows, more:false, check};
  } finally {
    // Drop the whole connection and transaction even if parsing failed.
    if (!db.isDetached()) await connection.close();
  }
}

export function createDatabase(dataset) {
  const worker = new Worker(new URL("./closed-worker.js", import.meta.url));
  const db = new AsyncDuckDB(new VoidLogger(), worker);
  const controller = new AbortController();
  const {signal} = controller;
  const aborted = () => controller.abort(new Error("DuckDB stopped. Run your query again to restart it."));
  worker.addEventListener("error", aborted);
  // Terminating a worker can leave its current RPC waiting forever. Only
  // keep an abort listener while a load or query is actually in flight.
  async function operation(start) {
    signal.throwIfAborted();
    let cancel;
    const failure = new Promise((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, {once:true});
    });
    try {
      return await Promise.race([failure, start()]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  async function setup() {
    await db.instantiate(new URL("duckdb-eh.wasm", engine).href);
    await db.open({maximumThreads:1, opfs:{fileHandling:"manual"}, allowUnsignedExtensions:false});
    const con = await db.connect();
    await con.query("SET memory_limit='192MB'");
    await con.query("SET autoinstall_known_extensions=false");
    await con.query("SET autoload_known_extensions=false");
    await con.query("SET allow_community_extensions=false");
    await materialize(db, con, dataset, signal);
    await con.query("SET enable_external_access=false");
    await con.query("SET lock_configuration=true");
    worker.postMessage("close-network");
    const tables = await inspect(con, dataset.rawFile ? [...dataset.tables, dataset.rawFile.name] : dataset.tables);
    await con.close();
    return {version:await db.getVersion(), tables};
  }
  return {
    ready: operation(setup),
    run: (sql, model) => operation(() => query(db, dataset, sql, model)),
    stop() {
      controller.abort();
      db.terminate();
    }
  };
}
