// Load only after a click. Both the database and the three fixed queries are pinned.
const product = new URL("../study/pilot/product/", import.meta.url);
const engine = new URL("./engine/", import.meta.url);
let opening;
async function checked(name, expected) {
    const response = await fetch(new URL(name,product));
    if (!response.ok) throw new Error("Missing file " + name);
    const data = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",data));
    const actual = Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
    if (expected !== actual) throw new Error("File failed its integrity check");
    return data;
}
export async function questions() {
    const source = await checked("model-inputs/analyst-questions.sql","d2e6a86d8b364f65a1a49bb4b7e29ecf11cb929063ae778bf4ba7c9ac5c4778c");
    const text = new TextDecoder().decode(source);
    return new Map([...text.matchAll(/^-- name: (\w+)\r?\n([^;]+;)/gm)].map(([,name,sql])=>[name,sql]));
}
async function connect() {
    const [duckdb, data] = await Promise.all([import("./engine/duckdb.mjs"),checked("serving.duckdb","4ffccaee4a2d1b12e87a0d9216027c578c552b7298a6e2e7c1a9fb51fd06e0e4")]);
    const worker = new Worker(new URL("worker.js",engine));
    try {
        const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(),worker);
        await db.instantiate(new URL("duckdb-eh.wasm",engine).href);
        await db.registerFileBuffer("serving.duckdb",new Uint8Array(data));
        const connection = await db.connect();
        await connection.query("ATTACH 'serving.duckdb' AS pilot (READ_ONLY)");
        await connection.query("USE pilot");
        return {connection, db, sql: await questions()};
    } catch (e) {
        worker.terminate();
        throw e;
    }
}
export async function run(name) {
    opening ??= connect().catch(error=>{opening=null;throw error;});
    const {connection, db, sql} = await opening;
    if (!sql.has(name)) throw new Error("Unknown question");
    const answer = await connection.query(sql.get(name));
    return format(answer,await db.getVersion());
}
function format(answer, engine) {
    const columns = answer.schema.fields.map(f=>f.name);
    const rows = answer.toArray().map(row=>columns.map(c=>{
        const v=row[c];
        if (c==="service_date") return new Date(Number(v)).toISOString().slice(0,10);
        if (c==="total_revenue") {
            const scale=answer.schema.fields[columns.indexOf(c)].type.scale;
            return typeof scale==="number" ? Number(String(v))/10**scale : Number(v);
        }
        return typeof v==="bigint" ? Number(v):v;
    }));
    return {columns, rows, engine};
}

// Read the five original exports as data. Never evaluate project source, dbt
// macros, shell commands or student-generated SQL in the viewer.
export const tables=["trip_facts","quarantined_trips","hourly_zone_metrics","daily_route_metrics","data_quality_summary"];
const objects=new URL("../study/results/objects/",import.meta.url);
export async function replayExports(hashes){
    const files=await Promise.all(tables.map(async name=>{
        const hash=hashes["exports/"+name+".parquet"];
        if(!/^[a-f0-9]{64}$/.test(hash))throw Error("Missing export");
        return new Uint8Array(await checked(new URL(hash+".parquet",objects),hash));
    }));
    const sql=await questions();
    const duckdb=await import("./engine/duckdb.mjs");
    const worker=new Worker(new URL("worker.js",engine));
    try {
        const db=new duckdb.AsyncDuckDB(new duckdb.VoidLogger(),worker);
        await db.instantiate(new URL("duckdb-eh.wasm",engine).href);
        const con=await db.connect();
        // Keep extension lookup on the same origin even at a Pages subpath.
        const repository=engine.href.slice(0,-1).replaceAll("'","''");
        await con.query("SET custom_extension_repository = '"+repository+"'");
        await con.query("SET autoload_known_extensions = false");
        await con.query("LOAD parquet");
        const counts={},queries={};
        for(const [i,name] of tables.entries()){
            await db.registerFileBuffer(name+".parquet",files[i]);
            await con.query("CREATE TABLE "+name+" AS SELECT * FROM read_parquet('"+name+".parquet')");
            counts[name]=Number((await con.query("SELECT count(*) AS n FROM "+name)).toArray()[0].n);
        }
        const engineVersion=await db.getVersion();
        for(const [q,statement] of sql)queries[q]=format(await con.query(statement),engineVersion);
        return {counts,queries,engine:engineVersion};
    } finally {worker.terminate()}
}
