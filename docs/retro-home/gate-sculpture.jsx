import {useEffect,useRef} from 'react';
const C=142,R=82;
const contours=[[[5.18,8.06],[15.98,8.06],[19.58,11.66],[9.14,11.66],[9.14,20.3],[5.18,16.88]],[[12.56,14.72],[23,14.72],[23,19.4],[19.22,23],[19.22,18.5],[12.56,18.5]]];
export function GateSculpture({motion=true,className='sculpture-only'}){
 const canvas=useRef(null);
 useEffect(()=>{
  const el=canvas.current,ctx=el.getContext('2d'),mesh=document.createElement('canvas');mesh.width=C;mesh.height=R;const m=mesh.getContext('2d',{willReadFrequently:true});let raf,last=0,disposed=false,visible=true;
  const render=now=>{
   if(disposed)return;if(motion&&now-last<65){raf=requestAnimationFrame(render);return;}last=now;
   const box=el.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);if(!box.width||!box.height)return;
   if(el.width!==Math.round(box.width*dpr)||el.height!==Math.round(box.height*dpr)){el.width=Math.round(box.width*dpr);el.height=Math.round(box.height*dpr);}
   const t=motion?now*.00017:.7,ay=-.43+Math.sin(t)*.1,ax=.18+Math.cos(t*.7)*.025;
   const project=([x,y,z])=>{x-=14;y=15.5-y;const xx=x*Math.cos(ay)+z*Math.sin(ay),zz=-x*Math.sin(ay)+z*Math.cos(ay),yy=y*Math.cos(ax)-zz*Math.sin(ax),depth=y*Math.sin(ax)+zz*Math.cos(ax);return [C/2+xx*3.25,R/2-yy*3.35,depth];};
   const faces=[];for(const poly of contours){faces.push({v:poly.map(([x,y])=>project([x,y,-2.3])),color:'#5b6a72'});for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];faces.push({v:[project([...a,-2.3]),project([...b,-2.3]),project([...b,2.3]),project([...a,2.3])],color:i%3===0?'#c0a3dd':i%3===1?'#8bbdc4':'#aa9b72'});}faces.push({v:poly.map(([x,y])=>project([x,y,2.3])),color:'#c7ed99'});}
   faces.sort((a,b)=>a.v.reduce((s,p)=>s+p[2],0)/a.v.length-b.v.reduce((s,p)=>s+p[2],0)/b.v.length);m.clearRect(0,0,C,R);
   for(const face of faces){m.beginPath();face.v.forEach(([x,y],i)=>i?m.lineTo(x,y):m.moveTo(x,y));m.closePath();m.fillStyle=face.color;m.fill();m.strokeStyle=face.color;m.lineWidth=.35;m.stroke();}
   const pixels=m.getImageData(0,0,C,R).data,ch=Math.min(box.height/(R+4),box.width/(C*.65+4)),cw=ch*.65,ox=(box.width-C*cw)/2,oy=(box.height-R*ch)/2;
   ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,box.width,box.height);ctx.font=`${ch*1.12}px "Plex Mono",monospace`;ctx.textAlign='center';ctx.textBaseline='middle';
   // Packets run behind the solid letter and reappear in its open passages.
   const phase=motion?now/105:50;
   for(let lane=0;lane<3;lane++){const row=28+lane*14;for(let x=3;x<C-3;x++){if(pixels[(row*C+x)*4+3]>80)continue;const distance=(x-phase-lane*46+C*100)%C;if(distance<13){ctx.fillStyle=`rgba(${lane===0?'198,160,237':lane===1?'199,237,153':'131,200,217'},${(1-distance/14)*.8})`;ctx.fillText(distance<1.7?'>':distance<5?'1':'.',ox+x*cw,oy+row*ch);}else if(x%5===0){ctx.fillStyle='#647e4e22';ctx.fillText('.',ox+x*cw,oy+row*ch);}}}
   for(let y=0;y<R;y++)for(let x=0;x<C;x++){const p=(y*C+x)*4;if(pixels[p+3]<90)continue;const density=(pixels[p]+pixels[p+1]+pixels[p+2])/765,scan=motion?Math.max(0,1-Math.abs(y-(now/130)%R)/3):0;const chars='.:+*oxO#@',seed=((x*17+y*31)%19)/19;const glyph=chars[Math.min(8,Math.floor(density*6+seed*2))];ctx.fillStyle=`rgba(${pixels[p]},${pixels[p+1]},${pixels[p+2]},${.68+seed*.17+scan*.15})`;ctx.fillText(glyph,ox+x*cw,oy+y*ch);}
   ctx.font=`${ch*.95}px "Plex Mono",monospace`;ctx.fillStyle='#7c9569';ctx.fillText('CONTEXT   >   GATE   >   ACTION',box.width/2,oy+(R-1)*ch);el.dataset.frame=motion?String(Math.floor(now/65)):'paused';
   if(motion&&visible&&!document.hidden)raf=requestAnimationFrame(render);
  };
  const resume=()=>{cancelAnimationFrame(raf);if(!disposed&&visible&&!document.hidden)raf=requestAnimationFrame(render);};const resize=new ResizeObserver(resume);resize.observe(el);const intersection=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;resume();});intersection.observe(el);document.addEventListener('visibilitychange',resume);document.fonts.ready.then(resume);
  return()=>{disposed=true;cancelAnimationFrame(raf);resize.disconnect();intersection.disconnect();document.removeEventListener('visibilitychange',resume);};
 },[motion]);
 return <div className={`gate-sculpture ${className}`} role="img" aria-label="Marca original Gatewright extrudada em 3D e desenhada com caracteres ASCII. Fluxos de contexto atravessam suas passagens."><canvas ref={canvas} aria-hidden="true"/></div>;
}
