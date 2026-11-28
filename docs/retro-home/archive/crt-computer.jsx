import {useEffect,useRef} from 'react';

const COLS=128,ROWS=70;
const GATE_MARK='M5.18 8.06h10.8l3.6 3.6H9.14v8.64l-3.96-3.42zM12.56 14.72H23v4.68L19.22 23v-4.5h-6.66z';
function makeModel(){
  const surface=document.createElement('canvas');surface.width=COLS;surface.height=ROWS;
  const c=surface.getContext('2d',{willReadFrequently:true});
  const poly=(points,fill,stroke)=>{c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle=fill;c.fill();if(stroke){c.strokeStyle=stroke;c.lineWidth=.65;c.stroke();}};
  const line=(a,b,color,width=.6)=>{c.beginPath();c.moveTo(...a);c.lineTo(...b);c.strokeStyle=color;c.lineWidth=width;c.stroke();};
  // The model is sampled into text cells: none of these solid surfaces are
  // drawn directly in the final picture.
  poly([[29,16],[48,4],[105,16],[81,27]],'#b49a71','#d2b98e');
  poly([[81,27],[105,16],[106,49],[81,59]],'#785b70','#a17e8d');
  poly([[29,16],[81,27],[81,59],[28,48]],'#a2ae91','#d1d9ba');
  poly([[33,21],[77,30],[77,53],[32,44]],'#394237','#b4bea5');
  poly([[35,23],[75,31],[75,50],[34,42]],'#070e08','#536b44');
  for(let row=0;row<10;row++)line([85,29+row*2.4],[101,22+row*2.4],'#443545',.85);
  line([31,47],[77,56],'#6b765d',.7);
  for(let x=33;x<46;x+=2){const y=48+(x-33)*.19;c.fillStyle='#435237';c.fillRect(x,y,.8,1);}
  for(const x of [69,73]){const y=48+(x-33)*.19;c.fillStyle='#526342';c.fillRect(x,y,1.6,1);}
  poly([[29,48],[81,59],[106,49],[103,54],[81,64],[24,52]],'#6e5660','#9c8b7e');
  poly([[24,52],[81,64],[84,67],[21,55]],'#a49c7f','#c9b99b');
  poly([[81,64],[103,54],[103,57],[84,67]],'#635164','#9b8395');
  line([31,53],[72,61],'#372d39',1);
  const pixels=c.getImageData(0,0,COLS,ROWS).data;
  const glass=document.createElement('canvas');glass.width=COLS;glass.height=ROWS;
  const g=glass.getContext('2d',{willReadFrequently:true});
  g.beginPath();g.moveTo(35,23);g.lineTo(75,31);g.lineTo(75,50);g.lineTo(34,42);g.closePath();g.fill();
  const glassPixels=g.getImageData(0,0,COLS,ROWS).data;
  const logo=document.createElement('canvas');logo.width=COLS;logo.height=ROWS;
  const l=logo.getContext('2d',{willReadFrequently:true});
  l.setTransform(1.45,.28,0,.72,34,20.4);l.fill(new Path2D(GATE_MARK));
  const logoPixels=l.getImageData(0,0,COLS,ROWS).data;
  return {pixels,glassPixels,logoPixels};
}
function hash(x,y,t){let v=(x*374761393+y*668265263+t*1442695041)|0;v=Math.imul(v^(v>>>13),1274126177);return((v^(v>>>16))>>>0)/4294967295;}
export function CrtComputer({motion=true,className='crt-only'}){
 const canvas=useRef(null);
 useEffect(()=>{
  const el=canvas.current,ctx=el.getContext('2d'),model=makeModel(),cache=document.createElement('canvas');
  let frame,last=0,disposed=false,visible=true,layout=null;
  const chars=' .:-=+*oxO#@',noiseChars='.:+*';
  function resize(){
    const r=el.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);
    if(!r.width||!r.height)return;
    el.width=Math.round(r.width*dpr);el.height=Math.round(r.height*dpr);cache.width=el.width;cache.height=el.height;
    const cell=Math.min(r.height/(ROWS+5),r.width/(COLS*.66+6)),cw=cell*.66,ch=cell;
    layout={dpr,cw,ch,ox:(r.width-COLS*cw)/2,oy:(r.height-ROWS*ch)/2,font:`${cell*1.1}px "Plex Mono",monospace`};
    const b=cache.getContext('2d');b.setTransform(dpr,0,0,dpr,0,0);b.font=layout.font;b.textAlign='center';b.textBaseline='middle';
    for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
      const p=(y*COLS+x)*4;if(model.pixels[p+3]<35||model.glassPixels[p+3]>100)continue;
      const light=(model.pixels[p]+model.pixels[p+1]+model.pixels[p+2])/3/255;
      const char=chars[Math.max(1,Math.min(chars.length-1,Math.floor(light*(chars.length-1)*1.25)))];
      b.fillStyle=`rgba(${model.pixels[p]},${model.pixels[p+1]},${model.pixels[p+2]},${.25+light*.72})`;b.fillText(char,layout.ox+x*cw,layout.oy+y*ch);
    }
    // Labels are text, like the rest of the computer.
    b.font=`${cell*.92}px "Plex Mono",monospace`;b.fillStyle='#98aa80';[...'GATEWRIGHT'].forEach((char,i)=>b.fillText(char,layout.ox+(47+i*1.7)*cw,layout.oy+(50+(i*1.7)*.2)*ch));
    draw(performance.now(),true);
  }
  function draw(now,force=false){
    if(disposed||!layout)return;
    if(!force&&motion&&now-last<90){frame=requestAnimationFrame(draw);return;}
    last=now;const{dpr,cw,ch,ox,oy,font}=layout;
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,el.width,el.height);ctx.drawImage(cache,0,0);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
    const tick=motion?Math.floor(now/95):7,scan=motion?21+((now/180)%32):35;
    for(let y=21;y<53;y++)for(let x=32;x<78;x++){
      const p=(y*COLS+x)*4;if(model.glassPixels[p+3]<100)continue;
      const n=hash(x,y,tick),band=Math.max(0,1-Math.abs(y-scan)/1.6),isLogo=model.logoPixels[p+3]>110;
      if(isLogo){
        ctx.fillStyle=`rgba(203,242,158,${.75+n*.14+band*.1})`;ctx.shadowColor='#b5ec80';ctx.shadowBlur=2;
        ctx.fillText(n>.88?'@':'#',ox+x*cw,oy+y*ch);ctx.shadowBlur=0;
      }else if(n>.28){
        ctx.fillStyle=`rgba(137,182,108,${.035+n*.1+band*.11})`;
        ctx.fillText(noiseChars[Math.floor(n*noiseChars.length)%noiseChars.length],ox+x*cw,oy+y*ch);
      }
    }
    ctx.font=`${ch*.67}px "Plex Mono",monospace`;ctx.fillStyle='#73995a';[...'GATEWRIGHT'].forEach((char,i)=>ctx.fillText(char,ox+(46+i*1.8)*cw,oy+(42.5+i*.36)*ch));
    ctx.font=font;ctx.fillStyle=motion&&Math.sin(now/1000)>.95?'#d9f5a8':'#a8d775';ctx.fillText('*',ox+76*cw,oy+56*ch);
    el.dataset.frame=String(tick);
    if(motion&&visible&&!document.hidden)frame=requestAnimationFrame(draw);
  }
  const resume=()=>{cancelAnimationFrame(frame);if(!disposed&&visible&&!document.hidden)frame=requestAnimationFrame(draw);};
  const observer=new ResizeObserver(resize);observer.observe(el);
  const intersection=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;resume();});intersection.observe(el);
  document.fonts.ready.then(()=>{if(!disposed)resize();});document.addEventListener('visibilitychange',resume);
  return()=>{disposed=true;cancelAnimationFrame(frame);observer.disconnect();intersection.disconnect();document.removeEventListener('visibilitychange',resume);};
 },[motion]);
 return <div className={`crt-computer ${className}`} role="img" aria-label="Monitor CRT desenhado em caracteres ASCII, com a marca original Gatewright na tela e ruído de televisão suave."><canvas ref={canvas} aria-hidden="true"/></div>;
}
