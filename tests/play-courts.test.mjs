import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = ["courts","areas","play-courts"].map(name =>
  readFileSync(new URL("../dist/"+name+".js",import.meta.url),"utf8")).join("\n");
const { tokyoCourts, directoryCourt, courtOperators, courtOperatorLink, courtMatches } =
  runInNewContext(source+"\n;({tokyoCourts,directoryCourt,courtOperators,courtOperatorLink,courtMatches})",
    {txt:(ja,en)=>en});

test("Official links resolve only for unique venues in the directory",()=>{
  const linked=new Set();
  for (const operator of courtOperators) {
    assert.equal(new URL(operator.url).protocol,"https:");
    for (const venue of operator.venues) {
      assert.ok(!linked.has(venue),venue);
      linked.add(venue);
      const row=directoryCourt(venue);
      assert.equal(row?.[2],venue);
      const link=courtOperatorLink(row);
      assert.ok(link.includes(operator.url));
      assert.ok(link.includes(operator.guide?"Booking guide":"Check slots"));
    }
  }
  assert.equal(courtMatches("","",true).length,linked.size);
  assert.equal(courtMatches("","",false).length,tokyoCourts.length);
  for (const venue of ["光が丘テニスクラブ","エフ・テニススクール東綾瀬公園","光が丘公園近く"]) {
    assert.equal(courtOperatorLink(["","",venue]),"");
  }
});

test("Court lookup supports bilingual stations, venues, wards and area filters",()=>{
  const ariake=directoryCourt("有明テニスの森公園");
  for (const query of ["Ariake Tennis Park","有明テニスの森駅","Ariake Tennis no Mori Station","江東区","Koto Ward","有明"]) {
    assert.ok(courtMatches(query,"koto",true).includes(ariake),query);
    assert.ok(!courtMatches(query,"shibuya",false).includes(ariake));
  }
  assert.equal(courtMatches("missing venue","",false).length,0);
  assert.equal(courtMatches("光が丘テニスクラブ","",true).length,0);
});
