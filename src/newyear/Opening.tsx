import { memo, useEffect, useState } from 'react';
import { ArrowRight, Heart, Maximize, Minimize, Sparkles } from 'lucide-react';
import { NEW_YEAR } from '../../shared/newyear';
import { CoverSky } from './CoverSky';

export function CoverMark() {
  return <div className="cover-mark"><img src="/newyear.svg" width="43" height="43" alt=""/>New Year {NEW_YEAR}</div>;
}

export function ChapterMark() {
  return <div className="chapter-mark">
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M31 5a19 19 0 1 0 11.5 27A17.8 17.8 0 0 1 31 5Z" stroke="currentColor" strokeWidth="1.6"/>
      <path fill="currentColor" d="M32 10q.9 9 8 10-7.1 1-8 10-1-9-8-10 7-1 8-10ZM41 3q.4 4.5 4 5-3.6.5-4 5-.5-4.5-4-5 3.5-.5 4-5Z"/>
      <circle cx="20" cy="27" r="1.5" fill="currentColor"/>
    </svg>New Year {NEW_YEAR}
  </div>;
}

export function Fullscreen({notice}:{notice:(s:string)=>void}) {
  const [full,setFull] = useState(!!document.fullscreenElement);
  useEffect(()=>{
    const sync = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange',sync);
    return () => document.removeEventListener('fullscreenchange',sync);
  },[]);
  if (!document.fullscreenEnabled) return null;
  return <button className="icon-button" aria-label={full ? 'Exit fullscreen' : 'Enter fullscreen'} onClick={async()=>{
    try { if(full) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { notice('This browser could not change the screen size.'); }
  }}>{full?<Minimize size={18}/>:<Maximize size={18}/>}</button>;
}

const Dust = memo(function Dust(){
  return <div className="dust" aria-hidden="true">{Array.from({length:48},(_,i)=>
    <i key={i} style={{left:(i*67%97)+'%',top:(i*31%93+4)+'%', animationDuration:6+i%8+'s',animationDelay:-i%11+'s'}}>
      {i%13===3?<Heart size={12} strokeWidth={1.25}/>:i%6===2?'✦':'•'}
    </i>)}</div>;
});
// Midnight in the visitor's own time zone.
const midnight = new Date(NEW_YEAR, 0, 1).getTime();
function Countdown() {
  const [now,setNow] = useState(Date.now);
  const arrived = now >= midnight;
  useEffect(()=>{
    if(arrived) return;
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[arrived]);
  if(arrived) return <p className="year-arrived">{NEW_YEAR} is here. Let’s make it ours.</p>;
  const left=Math.ceil((midnight-now)/1000);
  const parts:[string,number][]=[['days',Math.floor(left/86400)],['hours',Math.floor(left/3600)%24],['minutes',Math.floor(left/60)%60],['seconds',left%60]];
  return <div className="countdown-clock" role="timer" aria-label={'Countdown to '+NEW_YEAR}>
    {parts.map(([label,value])=><div key={label}><strong>{String(value).padStart(2,'0')}</strong><span>{label}</span></div>)}
  </div>;
}

export const Opening = memo(function Opening({onEnter,still}:{onEnter:()=>void;still:boolean}) {
  return <section className="newyear-cover" aria-labelledby="greeting">
    <CoverSky still={still}/>
    <svg className="skyline" viewBox="0 0 1440 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path fill="#141b45" d="M0 220V120h70V86h64v52h52V64h20V40h8v24h22v74h66V98h84v44h58V72l34-24 34 24v70h60v-34h92v30h54V58h70v80h46v-26h86v30h60V80h30V52h10v28h32v62h72v-38h80v32h54V66l32-20 32 20v72h60v-30h70v112Z"/>
      <path fill="#090d28" d="M0 220v-58h98v-26h84v34h88v-46h62v40h104v-22h76v36h112v-52h58v44h98v-26h90v34h106v-48h70v40h102v-24h84v32h98v-40h110v82Z"/>
      <g fill="#ffd98c">{Array.from({length:64},(_,i)=><rect key={i} x={i*22.4+8} y={176+i*37%34} width="4" height="6" opacity={.35+i%4*.18}/>)}</g>
    </svg>
    <div className="newyear-greeting">
      <h1 id="greeting"><span>Happy New Year</span>{' '}<strong>{NEW_YEAR}</strong>{' '}<em>Kunjii!</em></h1>
      <Countdown/>
      <p>I couldn’t fit a whole year of love in a card.<br/>So I built you a little world to start it in.</p>
      <button className="enter-world" onClick={onEnter}>
        <Sparkles size={20} strokeWidth={1.9}/> Step Into {NEW_YEAR} <ArrowRight size={19} strokeWidth={2}/>
      </button>
    </div>
  </section>;
});

const loadingLines = ['Loading the midnight fireworks…', 'Setting out twelve candles…', 'Saving you a seat by the lake…'];
export function Preparing() {
  const [step,setStep] = useState(0);
  useEffect(()=>{
    const timer=setInterval(()=>setStep(i=>(i+1)%loadingLines.length),3200);
    return ()=>clearInterval(timer);
  },[]);
  return <section className="preparing" role="status"><Dust/><span>{NEW_YEAR}</span><p key={step}>{loadingLines[step]}</p></section>;
}
