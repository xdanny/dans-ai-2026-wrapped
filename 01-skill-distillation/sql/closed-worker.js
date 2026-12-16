/* This worker runs one bundled snapshot of DuckDB at a time. Its only remote
   reads during setup are the WASM engine and one signed local extension.
   The controller closes even those routes before sending the user's SQL. */
(() => {
  const base = new URL("../engine/", self.location.href);
  const allow = new Set([
    new URL("duckdb-eh.wasm", base).href,
    new URL("v1.4.3/wasm_eh/parquet.duckdb_extension.wasm", base).href
  ]);
  function check(method, input) {
    if (method !== "GET" || !allow.has(new URL(input, base).href)) {
      throw new Error("This playground only reads the included tables.");
    }
  }
  const get = self.fetch.bind(self);
  self.fetch = (input, options) => {
    check(options?.method ?? input.method ?? "GET", input.url ?? input);
    return get(input, {...options, redirect:"error"});
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    check(method, url);
    return open.call(this, method, url, ...rest);
  };
  importScripts(new URL("worker.js", base).href);
  for (const name of ["WebSocket", "EventSource", "Worker", "importScripts"]) {
    Object.defineProperty(self, name, {value:undefined});
  }
  const run = self.onmessage;
  self.onmessage = event => {
    if (event.data === "close-network") {
      allow.clear();
      return;
    }
    return run.call(self, event);
  };
})();
