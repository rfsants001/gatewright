import {useEffect,useRef} from 'react';
const nodes=[
  {id:'claude',x:82,y:58,label:'CLAUDE',color:'#c6a0ed'},
  {id:'codex',x:48,y:173,label:'CODEX',color:'#c7ed99'},
  {id:'gemini',x:142,y:264,label:'GEMINI',color:'#83c8d9'},
  {id:'mcp',x:287,y:147,label:'MCP',color:'#e8f4dd'},
  {id:'framework',x:412,y:40,label:'FRAMEWORKS',color:'#e9b878'},
  {id:'harness',x:423,y:251,label:'HARNESS',color:'#c7ed99'},
  {id:'tools',x:558,y:102,label:'FERRAMENTAS',color:'#83c8d9'},
  {id:'project',x:584,y:231,label:'PROJETO',color:'#c6a0ed'},
];
const edges=[['claude','mcp'],['codex','mcp'],['gemini','mcp'],['mcp','framework'],['mcp','harness'],['framework','tools'],['tools','mcp'],['tools','project'],['harness','project']];
const route=['claude','mcp','framework','tools','mcp','codex','mcp','harness','project','tools','mcp','gemini','mcp','claude'];
const byId=Object.fromEntries(nodes.map(n=>[n.id,n]));
export function Constellation({motion=true,className='portal'}){
  const svg=useRef(null),light=useRef(null),stars=useRef({});
  useEffect(()=>{
    let raf,disposed=false,visible=true,start=performance.now();
    const draw=now=>{
      if(disposed)return;
      const t=motion?(now-start)/1350:1.55,leg=Math.floor(t)%(route.length-1),fraction=t-Math.floor(t);
      const a=byId[route[leg]],b=byId[route[leg+1]],x=a.x+(b.x-a.x)*fraction,y=a.y+(b.y-a.y)*fraction;
      light.current?.setAttribute('transform',`translate(${x} ${y})`);
      for(const n of nodes){const d=Math.hypot(n.x-x,n.y-y);stars.current[n.id]?.setAttribute('opacity',String(.65+.35*Math.max(0,1-d/50)));}
      if(motion&&visible)raf=requestAnimationFrame(draw);
    };
    const resume=()=>{cancelAnimationFrame(raf);if(!disposed&&!document.hidden&&visible)raf=requestAnimationFrame(draw);};
    const observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;resume();});observer.observe(svg.current);
    document.addEventListener('visibilitychange',resume);draw(performance.now());
    return()=>{disposed=true;cancelAnimationFrame(raf);observer.disconnect();document.removeEventListener('visibilitychange',resume);};
  },[motion]);
  return <div className={`${className} constellation`} aria-label="Comunicação entre IAs, MCP, frameworks, harness e ferramentas. Animação ilustrativa."><svg ref={svg} viewBox="0 0 640 302" role="img" aria-label="Constelação de ferramentas conectadas">
    <defs><filter id="star-bloom" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="4"/></filter><radialGradient id="packet-glow"><stop stopColor="#dcffb7" stopOpacity=".6"/><stop offset="1" stopColor="#c7ed99" stopOpacity="0"/></radialGradient></defs>
    <g fill="#7a9270" opacity=".38" fontFamily="Plex Mono,monospace" fontSize="10" aria-hidden="true">{[[25,55],[183,36],[253,276],[552,291],[600,42],[342,82],[355,278],[15,255],[617,148]].map(([x,y],i)=><text key={i} x={x} y={y}>{i%3===0?'+':'.'}</text>)}</g>
    <g fill="none" stroke="#759267" strokeWidth=".8" strokeOpacity=".35">{edges.map(([a,b])=><path key={a+b} d={`M${byId[a].x} ${byId[a].y} L${byId[b].x} ${byId[b].y}`}/>)}</g>
    {nodes.map(n=><g key={n.id} ref={el=>stars.current[n.id]=el} transform={`translate(${n.x} ${n.y})`}><circle r={n.id==='mcp'?15:10} fill={n.color} opacity=".09"/><path d="M0 -8L1.8 -1.8L8 0L1.8 1.8L0 8L-1.8 1.8L-8 0L-1.8 -1.8Z" fill={n.color}/><circle r="1.7" fill="#fff"/><text y={n.id==='framework'?-18:25} textAnchor="middle" fill={n.color} opacity=".85" fontFamily="Plex Mono,monospace" fontSize={n.id==='mcp'?11:9} letterSpacing="1.4">{n.label}</text></g>)}
    <g ref={light} aria-hidden="true"><circle r="17" fill="url(#packet-glow)"/><circle r="5" fill="#d8ffb4" opacity=".5" filter="url(#star-bloom)"/><circle r="2.8" fill="#f5ffe9"/><circle r="1.1" fill="#fff"/></g>
  </svg></div>;
}
