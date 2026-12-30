"use strict";

function clipAudience(value) {
  if(value==="public")return txt("公開","Public");
  if(value==="friends")return txt("友だち限定","Friends only");
  return txt("リンク限定","Anyone with the link");
}

function videoAudienceOptions(share) {
  const choices=[["unlisted",clipAudience("unlisted")],["public",txt("みんなの動画で公開","Public in Community videos")]];
  if(currentPlayer || share?.audience==="friends")choices.splice(1,0,["friends",clipAudience("friends")]);
  return options(share?.audience==="friends"?choices.filter(c=>c[0]==="friends"):choices,share?.audience||"unlisted");
}

function setupVideoAudience(form) {
  const f=form.elements;
  function update(){
    const friends=f.audience.value==="friends",social=friends||f.audience.value==="public";
    if(f.includeSession){
      if(friends)f.includeSession.checked=false;
      f.includeSession.disabled=friends;
    }
    f.solo.closest("label").hidden=!social;
    f.solo.required=social;
    f.solo.checked=false;
    f.consent.checked=false;
    form.querySelector(".audience-help").textContent=friends?
      txt("現在と今後の友だち全員が、ログインして視聴・コメントできます。公開範囲を広げるには新しいコピーが必要です。","Current and future mutual friends can watch and comment when signed in. Share a new copy to reach a wider audience."):
      social?txt("誰でも視聴できます。プロフィールへの掲載は別途選べます。","Anyone can watch and comment. Featuring this video on your profile is a separate choice."):
      txt("リンクは転送できます。映っている方の同意がなければ、共有せずに端末に残してください。","Anyone can forward this link. Keep the recording private if you don’t have permission.");
  }
  update();
  form.onchange=e=>{
    if(e.target===f.audience){if(f.includeTags)f.includeTags.checked=false; update()}
    else if(e.target!==f.consent)f.consent.checked=false;
  };
}

function featuredClipList(items) {
  return '<div class="clip-grid">'+items.map(v=>
    link('<span class="clip-frame"><video muted playsinline preload="metadata" aria-hidden="true" src="/api/videos/'+v.id+'/media#t=0.1"></video><span>▷ '+time(v.duration)+'</span></span><strong>'+esc(v.title)+'</strong>'+
      (v.name?'<small>'+esc(v.name)+'</small>':""),"watch/"+v.id,"clip-tile")).join("")+'</div>';
}
async function loadFeaturedClips(box,id) {
  try{
    const {items}=await liveFetch("videos/featured/"+id);
    if(box.isConnected && items.length)box.innerHTML='<h2>'+txt("ピックアップ動画","Featured clips")+'</h2>'+featuredClipList(items);
  }catch{if(box.isConnected)box.innerHTML=meta(txt("動画を読み込めませんでした","Couldn’t load featured clips."))}
}
async function mountShareVideos() {
  const box=document.getElementById("share-videos");
  if(!box || ["team","teams","author","players"].includes(qs().get("view")))return;
  const group=document.createElement("section");
  group.className="section stack";
  box.replaceChildren(group);
  group.innerHTML='<div class="sectionhead"><h2>'+txt("テニス動画","Tennis videos")+'</h2>'+link(txt("動画を選ぶ","Choose a video"),"video","btn small")+'</div>'+
    meta(txt("動画は共有するまで端末内だけ。自分だけが映った動画を選びましょう。公開動画は6本までプロフィールに掲載できます。","Your recordings stay on this device until you share. Choose a clip showing only you. Feature up to six public videos on your profile."))+
    '<div data-friend-clips></div><div data-my-clips></div>';
  const personal=group.querySelector("[data-my-clips]");
  const friends=group.querySelector("[data-friend-clips]");
  await Promise.all([
    liveFetch("videos/friends").then(({items})=>{
      if(items.length)friends.innerHTML='<h3>'+txt("友だちの動画","From friends")+'</h3>'+featuredClipList(items);
    }).catch(()=>{friends.innerHTML=meta(txt("友だちの動画を読み込めませんでした。","Couldn’t load friends’ videos."))}),
    loadManagedVideos(personal)
  ]);
}

function featureControl(v) {
  if(v.audience!=="public")return "";
  if(!currentPlayer?.listed)return link(txt("プロフィールを公開して動画を掲載","Set up a public profile to feature clips"),"account","link");
  if(v.featured)return '<button type="button" class="btn small" data-unfeature="'+v.id+'">'+txt("プロフィールから外す","Unpin from profile")+'</button>';
  return '<button type="button" class="btn small" data-feature="'+v.id+'">'+txt("プロフィールに掲載","Feature on profile")+'</button>';
}

async function setVideoFeature(id,featured,button) {
  button.disabled=true;
  try {
    await liveFetch("videos/"+id+"/feature",{featured,solo:featured,consent:featured});
    if(!button.isConnected)return;
    if(featured)closeModal();
    const box=document.querySelector("[data-my-clips],#managed-videos");
    if(box)await loadManagedVideos(box);
    toast(featured?txt("プロフィールに掲載しました","Featured on your profile"):txt("プロフィールから外しました。動画は引き続き公開中です。","Unpinned. The video is still public."));
  }catch{
    const message=txt("掲載できませんでした。公開設定と上限6本をご確認ください。","Check that your profile and clip are public and you have fewer than six featured clips.");
    const status=button.form?.querySelector('[role="status"]');
    if(status)status.textContent=message;else toast(message);
  }finally{button.disabled=false}
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-feature],[data-unfeature]");
  if(!b)return;
  if(b.dataset.unfeature)return setVideoFeature(b.dataset.unfeature,false,b);
  const id=b.dataset.feature;
  block(txt("プロフィールに掲載","Feature on profile"),
    '<form id="pin-clip" class="stack"><video class="player" controls playsinline preload="metadata" src="/api/videos/'+id+'/media"></video>'+
    meta(txt("動画と公開コメントがあなたの名前・レベルと結びつきます。掲載を外しても動画は公開されたままです。","Anyone viewing your profile can open this video and its discussion. Unpinning leaves the original public."))+
    '<label><input type="checkbox" required name="solo"> '+txt("映っているのは自分だけです。この動画を公開プロフィールに掲載します。","Only I appear in this clip. Show it on my public profile.")+'</label>'+
    '<button class="btn primary">'+txt("掲載する","Feature clip")+'</button><p role="status"></p></form>');
  document.getElementById("pin-clip").onsubmit=e=>{
    e.preventDefault();
    if(e.target.elements.solo.checked)setVideoFeature(id,true,e.target.querySelector("button"));
  };
});
