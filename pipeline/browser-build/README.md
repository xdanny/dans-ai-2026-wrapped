# DuckDB in the Taxi notebook

The committed `../timing/engine/` runs the timed pilot and the student export replay in a browser. It opens a local database or five Parquet files only after SHA-256 checks. The analyst questions come from the frozen contract. The reader never runs a generated shell command. None of the engine, workers, tables or extensions require a CDN at demo time.

A current browser with WebAssembly, workers and Web Crypto needs HTTPS or localhost. Open `python3 lab.py` from the repository root. Start the engine with the query button in `pipeline/timing/`, or select **Checks** for a student attempt in `pipeline/studio/traces.html`. The browser only fetches the engine after a click. A student replay reconstructs the five tables in memory from the exports. The timed pilot opens its original database.

## Verify the shipped bytes

From this directory on a Mac run the following command. On Linux use `sha256sum -c` in place of `shasum -a 256 -c`.

~~~sh
(cd ../timing/engine && shasum -a 256 -c ../../browser-build/checksums.txt)
~~~

## Rebuild with network access

Use Node.js 22 or later. This fetches pinned npm packages and the official signed DuckDB Parquet extension. The build will stop if the extension digest differs. Compare the output before committing it.

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
node build.mjs
git diff -- checksums.txt
~~~

`@duckdb/duckdb-wasm` 1.32.0 embeds DuckDB v1.4.3. We ship the single-threaded EH worker and the matching `wasm_eh` extension. The separate `js-sha256` npm entry pins the license of the code embedded by the upstream worker. The engine includes [DuckDB, Apache Arrow and dependency notices](../timing/engine/notices.txt). The project does not redistribute model weights.

[DuckDB-Wasm instantiation](https://duckdb.org/docs/stable/clients/wasm/instantiation) explains the worker and bundle selection. See also [WebAssembly extensions](https://duckdb.org/docs/lts/clients/wasm/extensions).
