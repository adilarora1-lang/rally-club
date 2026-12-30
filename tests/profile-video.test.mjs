import test from "node:test";
import assert from "node:assert/strict";
import {workerFixture} from "./worker-fixture.mjs";

async function setup(t){
  const BUCKET={head:()=>({size:8}),get:()=>({body:new Uint8Array(8)}),delete:()=>{}};
  const {device}=workerFixture(t,"videos",{BUCKET});
  const a=device("owner"),b=device("friend"),c=device("other"),guest=device();
  const person=async (p,name,listed=true)=>{
    const r=await p("/me",{name,listed,years:3,level:"5"},"profiles");
    return (await r.json()).profile.id;
  };
  const id=await person(a,"Host"),friend=await person(b,"Guest");
  const create=async()=>"/"+(await (await a("",{title:"My swing",mime:"video/webm",bytes:8,duration:7})).json()).id;
  const friends=async (p,action,id)=>assert.equal((await p("/friends",{id,action},"profiles")).status,200);
  return {a,b,c,guest,id,friend,person,create,friends};
}
const post={audience:"public",tags:[],solo:true,consent:true};
const feature={featured:true,solo:true,consent:true};
const items=async (p,path)=>(await (await p(path)).json()).items;

test("Profile clips require a separate solo confirmation, public share, ownership and listed profile",async t=>{
  const {a,b,guest,id,person,create}=await setup(t);
  const v=await create(),show=()=>items(guest,"/featured/"+id);
  const pin=choice=>a(v+"/feature",choice);
  assert.equal((await a(v+"/publish",{...post,audience:"unlisted"})).status,200);
  assert.equal((await pin(feature)).status,409);
  assert.equal((await a(v+"/publish",post)).status,200);
  assert.deepEqual(await show(),[]);
  assert.equal((await b(v+"/feature",feature)).status,403);
  assert.equal((await pin({...feature,solo:false})).status,403);
  assert.equal((await pin(feature)).status,200);
  assert.deepEqual(await show(),[{title:"My swing",duration:7,id:v.slice(1)}]);
  await pin({featured:false});
  assert.deepEqual(await show(),[]);
  assert.equal((await guest(v)).status,200);
  await pin(feature);
  await person(a,"Host",false);
  assert.deepEqual(await show(),[]);
  assert.equal((await pin(feature)).status,409);
  await person(a,"Host",true);
  assert.deepEqual(await show(),[]);
  await pin(feature);
  await a(v+"/publish",{...post,audience:"unlisted"});
  assert.deepEqual(await show(),[]);
  await a(v+"/publish",post);
  assert.deepEqual(await show(),[]);
  await pin(feature);await a(v+"/remove",{});
  assert.deepEqual(await show(),[]);
});
test("Friends access is checked for lists, playback, metadata and discussion on every request",async t=>{
  const {a,b,c,id,guest,friend,create,friends}=await setup(t);
  const v=await create(),choice={...post,audience:"friends"};
  assert.equal((await a(v+"/publish",{...choice,solo:false})).status,403);
  assert.equal((await a(v+"/publish",{...choice,sessionId:crypto.randomUUID()})).status,403);
  assert.equal((await a(v+"/publish",choice)).status,200);
  assert.equal((await a(v+"/feature",feature)).status,409);
  const comment={author:"Friend",at:1,body:"Nice rally"};
  const hidden=async p=>{
    for(const path of ["","/friends","/featured/"+id])assert.deepEqual(await items(p,path),[]);
    assert.equal((await p(v)).status,404);
    assert.equal((await p(v+"/media")).status,404);
    assert.equal((await p(v+"/comments",comment)).status,404);
  };
  await friends(a,"request",friend);
  await hidden(b);await hidden(guest);await hidden(c);
  await friends(b,"accept",id);
  assert.equal((await items(b,"/friends"))[0].id,v.slice(1));
  assert.equal((await b(v+"/media")).status,200);
  assert.equal((await b(v+"/comments",comment)).status,200);
  assert.equal((await a(v+"/publish",post)).status,409);
  await friends(a,"remove",friend);
  await hidden(b);
  assert.equal((await a(v+"/remove",{})).status,200);
  assert.equal((await a(v)).status,404);
});
