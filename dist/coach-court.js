"use strict";

// Refine an approximate outline against bright court paint in a paused frame.
// Require support along each line and keep the manual outline on weak frames.
function coachCourtLines(image,court){
  if(!court)return null;
  const {width:w,height:h,data}=image;
  const luma=new Uint8Array(w*h);
  for(let i=0;i<luma.length;i++)luma[i]=Math.min(data[i*4],data[i*4+1],data[i*4+2]);
  const ends=l=>[[l.x*w,l.y*h],[(l.x+l.w)*w,(l.y+l.dy)*h]];
  const [a,b]=ends(court.far),[c,d]=ends(court.near);
  const radius=Math.round(w*.013);
  function line(p,q){
    const dx=q[0]-p[0],dy=q[1]-p[1],len=Math.hypot(dx,dy);
    if(len<40)return null;
    const nx=-dy/len,ny=dx/len;
    const samples=[];
    for(let i=1;i<80;i++){
      const t=i/80, x=p[0]+dx*t,y=p[1]+dy*t;
      const light=k=>{
        const col=Math.round(x+nx*k),row=Math.round(y+ny*k);
        return col<0||col>=w||row<0||row>=h?255:luma[row*w+col];
      };
      const row=[];
      for(let k=-radius;k<=radius;k++){
        const u=light(k);
        row.push(Math.max(0,Math.min(36,u-Math.max(light(k-4),light(k+4))-3)));
      }
      samples.push(row);
    }
    let best=0,fit;
    for(let l=-radius;l<=radius;l++)for(let r=-radius;r<=radius;r++){
      let value=0,count=0;
      for(let i=1;i<80;i++){
        const v=samples[i-1][radius+Math.round(l+(r-l)*i/80)];
        value+=v;
        if(v>=6)count++;
      }
      if(value>best){best=value;fit={count,p:[p[0]+nx*l,p[1]+ny*l],q:[q[0]+nx*r,q[1]+ny*r]}}
    }
    return fit;
  }
  const far=line(a,b),near=line(c,d),left=line(a,c),right=line(b,d);
  function cross({p:a,q:b},{p:c,q:d}){
    const dx=d[0]-c[0],dy=d[1]-c[1];
    const t=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/((b[0]-a[0])*dy-(b[1]-a[1])*dx);
    return {x:(a[0]+(b[0]-a[0])*t)/w,y:(a[1]+(b[1]-a[1])*t)/h};
  }
  if([far,near,left,right].some(l=>!l || l.count<30))return null;
  const corners=[cross(far,left),cross(far,right),cross(near,left),cross(near,right)];
  if(corners.some(({x,y},i)=>Math.hypot(x*w-[a,b,c,d][i][0],y*h-[a,b,c,d][i][1])>radius*1.6))return null;
  return rallyCourt(corners);
}
