// Local preview uses the same Worker and SQL as the hosted D1 version.
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { readFileSync, mkdirSync, readdirSync } from "node:fs";
import { Readable } from "node:stream";
import worker from "../dist/server/index.js";
const local = new URL("../.local/", import.meta.url);
mkdirSync(local, { recursive: true });
const sqlite = new DatabaseSync(
  new URL("preview.sqlite", local).pathname.replaceAll("%20", " "),
);
sqlite.exec(
  "PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS preview_migrations(name TEXT PRIMARY KEY)",
);
const dir = new URL("../drizzle/", import.meta.url);
for (const name of readdirSync(dir)
  .filter((x) => x.endsWith(".sql"))
  .sort()) {
  if (
    !sqlite
      .prepare("SELECT name FROM preview_migrations WHERE name=?")
      .get(name)
  ) {
    sqlite.exec("BEGIN");
    try {
      sqlite.exec(readFileSync(new URL(name, dir), "utf8"));
      sqlite.prepare("INSERT INTO preview_migrations VALUES(?)").run(name);
      sqlite.exec("COMMIT");
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  }
}
const DB = {
  async batch(statements) {
    sqlite.exec("BEGIN");
    try {
      const results = statements.map(statement => statement.run());
      sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {
      bind(...v) {
        return {
          first: () => statement.get(...v),
          all: () => ({ results: statement.all(...v) }),
          run: () => ({ meta: statement.run(...v) }),
        };
      },
    };
  },
};
// Mirror the object-store operations used by the video routes.
const blobs = new URL("media/", local);
mkdirSync(blobs, { recursive: true });
const { writeFile, readFile, stat, unlink, mkdir, rm, open, rename } = await import("node:fs/promises");
function blobPath(key) {
  if (!/^clips\/[a-f0-9-]{36}$/.test(key)) throw Error("Invalid object key");
  return new URL(key.slice(6), blobs);
}
// Only server-generated object and upload IDs enter these local paths.
function localTransfer(key,id) {
  const target=blobPath(key);
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid upload ID");
  const dir=new URL(key.slice(6)+"-"+id+"/",blobs);
  return {dir,uploadId:id,async uploadPart(partNumber,bytes) {
    const etag=Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
    await writeFile(new URL(partNumber+"-"+etag,dir),bytes);
    return {partNumber,etag};
  }, async complete(parts) {
    const tmp=new URL("complete",dir),out=await open(tmp,"w");
    try {
      for(const part of parts) {
        if(!/^[a-f0-9]{64}$/.test(part.etag)) throw Error("Invalid part");
        await out.writeFile(await readFile(new URL(part.partNumber+"-"+part.etag,dir)));
      }
    }finally{await out.close();}
    await rename(tmp,target);await rm(dir,{recursive:true,force:true});
  },async abort(){await rm(dir,{recursive:true,force:true});}};
}
const BUCKET = {
  async createMultipartUpload(key) {
    const t=localTransfer(key,crypto.randomUUID());await mkdir(t.dir);return t;
  },
  resumeMultipartUpload:localTransfer,
  put: (key, bytes) => writeFile(blobPath(key), bytes),
  head: (key) => stat(blobPath(key)).catch(() => null),
  async get(key, { range }) {
    try {
      const bytes = await readFile(blobPath(key));
      return {
        body: bytes.subarray(range.offset, range.offset + range.length),
      };
    } catch {
      return null;
    }
  },
  delete: (key) =>
    unlink(blobPath(key)).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    }),
};
const port = Number(process.argv[2] || 43220);
createServer(async (req, res) => {
  try {
    const url = "http://127.0.0.1:" + port + req.url;
    const input = { method: req.method, headers: req.headers };
    if (!["GET", "HEAD"].includes(req.method)) {
      input.body = Readable.toWeb(req);
      input.duplex = "half";
    }
    const result = await worker.fetch(new Request(url, input), { DB, BUCKET });
    res.writeHead(result.status, Object.fromEntries(result.headers));
    if (result.body) Readable.fromWeb(result.body).pipe(res);
    else res.end();
  } catch {
    res.writeHead(500);
    res.end();
  }
}).listen(port, "127.0.0.1", () =>
  console.log("Preview: http://127.0.0.1:" + port),
);
