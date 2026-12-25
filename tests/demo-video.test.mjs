import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../dist/server/index.js";

function get(path, range, method = "GET") {
  return worker.fetch(new Request("https://example.org/" + path, {
    method, headers: range ? { Range: "bytes=" + range } : {}
  }), {});
}

test("Public video review opens separately from account and match data", async () => {
  for (const name of ["review.html", "review.js", "review-data.js"]) {
    const response = await get(name);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), readFileSync(new URL("../dist/"+name, import.meta.url), "utf8"));
  }
});

for (const name of ["backhands", "match"]) {
  test(name + " supports playback, seeking, Safari probes and invalid ranges", async () => {
    const path = "assets/" + name + ".mp4";
    const expected = readFileSync(new URL("../dist/" + path, import.meta.url));
    const n = expected.length;
    const head = await get(path, null, "HEAD");
    assert.equal(head.headers.get("content-type"), "video/mp4");
    assert.equal(head.headers.get("content-length"), String(n));
    assert.equal(head.body, null);
    assert.deepEqual(Buffer.from(await (await get(path)).arrayBuffer()), expected);
    for (const [range, start, end] of [["0-1",0,1],["31-138",31,138],["-57",n-57,n-1],[(n-7)+"-",n-7,n-1],[(n-12)+"-"+n,n-12,n-1]]) {
      const r = await get(path,range);
      assert.equal(r.status,206);
      assert.equal(r.headers.get("content-range"), `bytes ${start}-${end}/${n}`);
      assert.deepEqual(Buffer.from(await r.arrayBuffer()),expected.subarray(start,end+1));
    }
    assert.equal((await get(path,n+"-")).status,416);
    assert.equal((await get(path,"99-3")).status,416);
  });
}
