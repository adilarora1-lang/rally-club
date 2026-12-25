// Push only. Do not intercept requests or cache private account responses.
self.addEventListener("push",event=>{
  let data;
  try { data=event.data.json(); } catch {}
  const en=data?.lang==="en";
  event.waitUntil(self.registration.showNotification("Rally Club",{
    body:data?.test ? (en?"Test notification. Game alerts are on.":"テスト通知です。新着ゲーム通知をオンにしました。") :
      en?"A new game matches your saved preferences. Tap to see open places.":"保存した条件に合う募集が届きました。タップして空きを確認しましょう。",
    icon:"/assets/mark.svg",
    data:{lang:en?"en":"ja"}
  }));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const lang=event.notification.data?.lang==="en"?"en":"ja";
  event.waitUntil(self.clients.openWindow("/?lang="+lang+"#alerts"));
});
