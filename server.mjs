// Static dashboard server (zero deps). Data by CoinGecko API.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const types = { ".html":"text/html; charset=utf-8", ".json":"application/json", ".js":"text/javascript", ".png":"image/png", ".md":"text/plain; charset=utf-8" };
const root = new URL(".", import.meta.url).pathname;
createServer(async (req,res)=>{
  let p = decodeURIComponent(new URL(req.url,"http://x").pathname);
  if (p==="/") p="/index.html";
  const file = join(root, normalize(p).replace(/^(\.\.[/\\])+/, ""));
  try { const body = await readFile(file); res.writeHead(200,{"Content-Type":types[extname(file)]||"application/octet-stream"}); res.end(body); }
  catch { res.writeHead(404,{"Content-Type":"text/plain"}); res.end("Not found"); }
}).listen(Number(process.env.PORT)||8899, ()=>console.log("Launchpad survival dashboard listening"));
