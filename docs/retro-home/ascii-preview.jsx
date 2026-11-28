import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {GateSculpture} from './gate-sculpture.jsx';
function Preview(){const [motion,setMotion]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches);return <main className="animation-only"><header><span>GATEWRIGHT / MARCA EM ASCII</span><button onClick={()=>setMotion(v=>!v)}>{motion?'Ⅱ Pausar':'▷ Retomar'}</button></header><GateSculpture motion={motion}/><footer>Contexto entra. Trabalho segue.<br/><span>Marca original em 3D · fluxos de caracteres · animação ilustrativa.</span></footer></main>}
createRoot(document.getElementById('root')).render(<Preview/>);
