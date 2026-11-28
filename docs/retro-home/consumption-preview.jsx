import {useState,useRef} from 'react';
import {CircleHelp} from 'lucide-react';
const colors=['#c7ed99','#c6a0ed','#83c8d9'];
const money=v=>(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
function dataFor(days){
  const weights=days===7?[8,13,10,18,14,23,17]:Array.from({length:30},(_,i)=>4+((i*13+i*i)%22));
  const total=days===7?1284:4836,sum=weights.reduce((a,b)=>a+b,0);let assigned=0;
  return weights.map((weight,i)=>{const cents=i===weights.length-1?total-assigned:Math.round(weight/sum*total);assigned+=cents;const codex=Math.round(cents*.43),claude=Math.round(cents*.34);const date=new Date(Date.UTC(2026,10,27-days+1+i,12));return{cents,models:[codex,claude,cents-codex-claude],date:date.toLocaleDateString('pt-BR',{day:'2-digit',month:'short',timeZone:'UTC'})};});
}
export function ConsumptionPreview({initialPeriod=7,period:controlledPeriod,onPeriodChange}){
 const [localPeriod,setLocalPeriod]=useState(initialPeriod),[hover,setHover]=useState(null),[selected,setSelected]=useState(null),refs=useRef([]);
 const period=controlledPeriod??localPeriod;const setPeriod=p=>{setLocalPeriod(p);onPeriodChange?.(p);};
 const rows=dataFor(period),total=rows.reduce((a,b)=>a+b.cents,0),ceiling=Math.ceil(Math.max(...rows.map(r=>r.cents))/100)*100,active=hover??selected;
 const plot={x:36,y:8,w:370,h:156},gap=period===7?15:4,width=(plot.w-gap*(period-1))/period;
 const choose=i=>setSelected(v=>v===i?null:i);
 return <section id="consumo" className="panel usage-panel consumption-fixed"><div className="panel-header"><h2><span className="section-index">02 /</span> Consumo</h2><div className="period" aria-label="Período do consumo">{[7,30].map(p=><button key={p} aria-pressed={period===p} onClick={()=>{setPeriod(p);setHover(null);setSelected(null);}}>{p}d</button>)}</div></div>
 <div className="cost-summary"><strong>{money(total)}</strong><span>estimativa no período</span></div>
 <svg className="consumption-chart" viewBox="0 0 420 187" role="group" aria-label={`Consumo diário nos últimos ${period} dias`}>
  {[0,.5,1].map(t=><g key={t}><path d={`M${plot.x} ${plot.y+t*plot.h}h${plot.w}`} stroke="#263122" strokeWidth=".7"/><text x="1" y={plot.y+t*plot.h+3} fill="#8b9b7f" fontSize="8" fontFamily="Plex Mono,monospace">{t===1?'R$ 0':t===0?`R$ ${ceiling/100}`:''}</text></g>)}
  {rows.map((r,i)=>{const x=plot.x+i*(width+gap),count=Math.round(r.cents/ceiling*24),first=Math.round(count*r.models[0]/r.cents),second=Math.round(count*r.models[1]/r.cents);return <g key={`${period}-${i}`} ref={el=>refs.current[i]=el} className="consumption-day" role="button" tabIndex="0" aria-label={`${r.date}: ${money(r.cents)}`} aria-pressed={selected===i} onMouseEnter={()=>setHover(i)} onMouseLeave={()=>setHover(null)} onFocus={()=>setHover(i)} onBlur={()=>setHover(null)} onClick={()=>choose(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose(i);}if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();refs.current[(i+(e.key==='ArrowRight'?1:-1)+rows.length)%rows.length]?.focus();}}}>
   <rect x={x-2} y={plot.y} width={width+4} height={plot.h} fill={active===i?'#ffffff08':'transparent'} stroke={selected===i?'#718561':'none'} strokeWidth=".6"/>
   {Array.from({length:count},(_,j)=><rect key={j} x={x} y={plot.y+plot.h-(j+1)*6.5} width={width} height="4.5" fill={colors[j<first?0:j<first+second?1:2]} opacity={(active===null||active===i) ? .95 : .45}/>)}
  </g>})}
  <text x={plot.x} y="182" fill="#8b9b7f" fontSize="8" fontFamily="Plex Mono,monospace">{rows[0].date}</text><text x={plot.x+plot.w} y="182" textAnchor="end" fill="#8b9b7f" fontSize="8" fontFamily="Plex Mono,monospace">{rows.at(-1).date}</text>
 </svg>
 <div className="consumption-detail">{active===null?<span>Passe o cursor ou selecione um dia.</span>:<><span>{rows[active].date}</span><strong>{money(rows[active].cents)}</strong><span>total do dia</span></>}</div>
 <div className="chart-legend">{['Codex','Claude','Gemini'].map((n,i)=><span key={n}><i style={{background:colors[i]}}/>{n}</span>)}</div><footer className="panel-foot">Cache contado uma única vez.<CircleHelp size={12}/></footer></section>;
}
