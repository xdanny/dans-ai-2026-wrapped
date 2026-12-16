// Build the single-thread, offline DuckDB browser runner. No CDN or extension downloads.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const out = resolve("../timing/engine");
mkdirSync(out, { recursive: true });
const built = await build({entryPoints:["entry.mjs"],bundle:true,minify:true,legalComments:"eof",platform:"browser",format:"esm",outfile:out+"/duckdb.mjs",metafile:true});
const dist = "node_modules/@duckdb/duckdb-wasm/dist/";
copyFileSync(dist+"duckdb-eh.wasm",out+"/duckdb-eh.wasm");
const worker=readFileSync(dist+"duckdb-browser-eh.worker.js","utf8");
writeFileSync(out+"/worker.js",worker.replace(/^\/\/# sourceMappingURL=.*/gm,""));
const notices=["DUCKDB-LICENSE.txt","node_modules/apache-arrow/NOTICE.txt","node_modules/apache-arrow/LICENSE.txt","node_modules/js-sha256/LICENSE.txt"];
const deps=new Set(Object.keys(built.metafile.inputs).filter(k=>k.startsWith("node_modules/")).map(k=>k.split("/")[1]));
for(const pkg of deps){
    if (pkg==="apache-arrow"||pkg==="@duckdb")continue;
    const name=Object.keys(built.metafile.inputs).find(f=>f.startsWith("node_modules/"+pkg+"/"));
    const base=name.split("/").slice(0,pkg.startsWith("@")?3:2).join("/");
    const {existsSync}=await import("node:fs");
    const license=["LICENSE","LICENSE.txt","LICENSE.md","LICENSE.MIT","LICENSE-MIT"].map(n=>base+"/"+n).find(existsSync);
    if(!license)throw Error("Check license for "+name);
    notices.push(license);
}
writeFileSync(out+"/notices.txt",notices.map(file=>file+"\n\n"+readFileSync(file,"utf8")).join("\n\n-----\n\n"));
const extension="v1.4.3/wasm_eh/parquet.duckdb_extension.wasm";
const url="https://extensions.duckdb.org/"+extension;
const wasm=await fetch(url);
if (!wasm.ok) throw Error("Download failed "+wasm.status);
const binary=new Uint8Array(await wasm.arrayBuffer());
if(createHash("sha256").update(binary).digest("hex")!=="22765c8f7dc741cda2b571a66ac7bb355295d7d69a6c37e5315b265672984f55")throw Error("Parquet extension fingerprint mismatch");
mkdirSync(out+"/v1.4.3/wasm_eh",{recursive:true});
writeFileSync(out+"/"+extension,binary);
const digest=name=>createHash("sha256").update(readFileSync(out+"/"+name)).digest("hex");
writeFileSync("checksums.txt",["duckdb-eh.wasm","duckdb.mjs","worker.js","notices.txt",extension].map(n=>digest(n)+"  "+n).join("\n")+"\n");
console.log("Bundled DuckDB with",Array.from(deps).join(", "));
