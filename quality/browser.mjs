import {chromium} from "playwright";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";

export const root = resolve(fileURLToPath(new URL("../",import.meta.url)));
export async function launch(options={}){
  const selected=process.env.BROWSER_CHANNEL ||
    (!existsSync(chromium.executablePath()) && process.platform==="darwin"?"chrome":null);
  return chromium.launch({headless:true,...(selected?{channel:selected}:{}),...options});
}
