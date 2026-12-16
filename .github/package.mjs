// Only files named and hashed in release.sha256 can enter the site.
import {createHash} from "node:crypto";
import {constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {dirname, extname, join} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const mode = process.argv[2] ?? "package";
if (!["package", "--check", "--serve"].includes(mode) || process.argv.length > 3) {
  throw Error("Run node .github/package.mjs [--check | --serve]");
}

const sections = ["01-skill-distillation", "02-fine-tuning", "03-hyperplane"];
const types = new Map(Object.entries({
  ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".txt":"text/plain; charset=utf-8",
  ".svg":"image/svg+xml", ".jpg":"image/jpeg", ".png":"image/png", ".woff2":"font/woff2",
  ".js":"text/javascript", ".mjs":"text/javascript", ".json":"application/json", ".wasm":"application/wasm",
  ".vtt":"text/vtt", ".mp4":"video/mp4", ".parquet":"application/octet-stream", ".duckdb":"application/octet-stream"
}));

function read(name) {
  let path = root;
  for (const part of name.split("/")) {
    if (!readdirSync(path).includes(part)) throw Error("Missing file or wrong case in " + name);
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw Error("Symlink in " + name);
  }
  if (!lstatSync(path).isFile()) throw Error("Expected an ordinary file at " + name);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw Error("Changed during packaging " + name);
    return readFileSync(fd);
  } finally { closeSync(fd); }
}

const assets = new Map(), names = new Set();
const manifest = read(".github/release.sha256").toString("utf8").replace(/\n$/, "");
for (const row of manifest.split("\n")) {
  const match = /^([a-f0-9]{64})  ([a-zA-Z0-9_][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*)*)$/.exec(row);
  if (!match) throw Error("Malformed SHA-256 entry");
  const [, digest, name] = match;
  const parts = name.split("/");
  if (name !== "index.html" && (parts.length < 2 || !["shared", ...sections].includes(parts[0]))) throw Error("Out of scope " + name);
  const skillFile = /^01-skill-distillation\/skills\/(trace-extraction|dbt-duckdb)\/(SKILL\.md|agents\/openai\.yaml)$/.test(name);
  const type = skillFile || parts.at(-1) === "LICENSE" ? types.get(".txt") : types.get(extname(name));
  if (!type || names.has(name.toLowerCase()) ||
      parts.some(p => /^(?:_.*|node_modules|quail-mlx|tests?|checks|tools|logs|raw|weights|archives?|checkpoints?|fixtures?|(?:auth|private|secrets?|credentials?|config)(?:\..*)?|package(?:-lock)?\.json)$/i.test(p))) {
    throw Error("Unsupported or duplicate entry " + name);
  }
  const bytes = read(name);
  if (createHash("sha256").update(bytes).digest("hex") !== digest) throw Error("Changed asset " + name);
  assets.set(name, {bytes, type});
  names.add(name.toLowerCase());
}
for (const page of ["", ...sections, "01-skill-distillation/sql", "03-hyperplane/play"]) {
  if (!assets.has((page ? page + "/" : "") + "index.html")) throw Error("Missing page " + page);
}
const {verify} = await import("./verify.mjs");
await verify(assets);
console.log("Verified " + assets.size + " static assets.");

if (mode === "package") {
  const out = join(root, "_site");
  mkdirSync(out); // A clean checkout is required. Never delete or mix in existing files.
  for (const [name, {bytes}] of assets) {
    const target = join(out, name);
    mkdirSync(dirname(target), {recursive:true});
    writeFileSync(target, bytes, {flag:"wx"});
  }
  writeFileSync(join(out, ".nojekyll"), "");
}

if (mode === "--serve") {
  // A local preview serves exactly the same verified bytes, with no disk access.
  const port = Number(process.env.PORT ?? 8714);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid PORT");
  const host = "127.0.0.1:" + port;
  createServer((request, response) => {
    const fail = code => response.writeHead(code).end();
    if (request.headers.host !== host) return fail(403);
    if (!["GET", "HEAD"].includes(request.method)) return fail(405);
    const raw = request.url.split("?")[0];
    if (!/^\/[a-zA-Z0-9_./-]*$/.test(raw) || raw.startsWith("//")) return fail(404);
    const path = raw.slice(1);
    if (assets.has(path + "/index.html")) return response.writeHead(308, {Location:raw + "/" + request.url.slice(raw.length)}).end();
    const file = assets.get(raw.endsWith("/") ? path + "index.html" : path);
    if (!file) return fail(404);
    const headers = {"Content-Type":file.type, "Accept-Ranges":"bytes", "X-Content-Type-Options":"nosniff",
      "Cross-Origin-Resource-Policy":"same-origin", "Referrer-Policy":"no-referrer", "Cache-Control":"no-store"};
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(range?.[1] || 0);
    const end = Math.min(file.bytes.length-1, Number(range?.[2] || Infinity));
    if (request.headers.range && (!range || start>end)) return fail(416);
    if (range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + file.bytes.length;
    headers["Content-Length"] = end + 1 - start;
    response.writeHead(range ? 206 : 200, headers);
    response.end(request.method === "HEAD" ? undefined : file.bytes.subarray(start, end+1));
  }).listen(port,"127.0.0.1",()=>console.log("Local preview at http://" + host + "/"));
}
