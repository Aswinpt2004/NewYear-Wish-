import { useEffect, useRef, useState } from 'react';
import { CakeSlice, Camera, ChevronRight, Download, Flame, Gift, Heart, IceCreamBowl, Images, Mail, Moon, MoonStar, PartyPopper, Scissors, Sparkles, Utensils, Wind } from 'lucide-react';
import { CAKE, distance, partnerOf, type Action, type Role, type WorldState } from '../../shared/types';
import { lunchFinished } from '../../shared/lunch';
import { BALLOON_COUNT, TREATS } from '../../shared/treats';
import { NEW_YEAR, type NewYearContent } from '../../shared/newyear';
import { DESSERT, DESSERT_REACH, SPOONFULS } from '../../shared/dessert';
import { readJson } from '../api';
import { isGuest, words } from './words';
import { Dialog } from '../components';
import type { NearProp } from '../world/PhysicsWorld';
import type { Keepsake } from './Keepsakes';
import { audioManager } from '../audio';

export type Zone = 'cake'|'bench'|'lunch'|'rest'|'memory'|'letter'|'gifts'|'reasons'|'gallery'|'dessert'|null;
export type NewYearPanel = Keepsake|'explore'|'together'|'snapshot';

export function useNewYearSong(active:boolean, litAt:number|null|undefined, offset:React.MutableRefObject<number>, notice:(v:string)=>void) {
  const [fileReady,setReady] = useState(false);
  useEffect(()=>{
    if (!active) return;
    const controller = new AbortController();
    void fetch('/api/newyear',{signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error();
        const content = await readJson<{ music: string }>(response);
        if (!content) throw new Error();
        return content;
      })
      .then(({music})=>audioManager.loadRecording(music,controller.signal))
      .catch(()=>{if(!controller.signal.aborted) notice('Playing the music box instead of the missing song.')})
      .finally(()=>{if(!controller.signal.aborted) setReady(true)});
    return ()=>{controller.abort();setReady(false);void audioManager.loadRecording('',controller.signal)};
  },[active,notice]);
  useEffect(()=>{
    if(!active || !litAt || !fileReady) return;
    audioManager.playNewYear(litAt-offset.current);
    return ()=>audioManager.playNewYear(null);
  },[litAt,active,fileReady,offset]);
}

// One line for each spoonful, in the order they are shared.
const spoonLines = [
  'First spoonful. Quality check: passed.',
  'Brownie found. This is not a drill.',
  'Cream layer reached. Proceed with joy.',
  'Chocolate again. Nobody is complaining.',
  'Halfway. Sharing is still going well.',
  'The spoon has stopped asking questions.',
  'One more. It’s basically tradition.',
  'Bowl empty. Cause: chocolate. No regrets.',
];
const places = [
  ['reasons', Heart, '12 wishes for '+NEW_YEAR, 'Beyond the letter table', 'One for every month of your year'],
  ['gallery', Images, 'Our '+(NEW_YEAR-1), 'To the left of the entrance', 'A few moments worth keeping'],
  ['gifts', Gift, 'The gift room', 'To the right of the entrance', 'Wrapped up just for you'],
  ['letter', Mail, 'A New Year letter from Aswin', 'On the table to the right of the cake', 'Written for you. Take all the time you need'],
] as const;

export function Explore({role, world, act, open, close}:{role:Role;world:WorldState;act:(a:Action)=>void;open:(s:Keepsake)=>void;close:()=>void}) {
  const found=world.unwrapped??[],popped=world.popped?.length??0;
  return <Dialog title="My New Year Garden" onClose={close} className="destinations">
    <p className="panel-intro">{isGuest(role)?'All of this was made for you. Start with whatever makes you smile. There’s a favourite dessert by the path, lunch under the tree and a sky full of fireworks saved for later.':'Walk to each spot or open it here. Lunch is ready on the table to the left of the cake. Death by Chocolate is on its own table, left of the path to the lake. Go there together and feed each other a spoonful. Meet by the cake for a wish, then sit together by the lake for the fireworks. When the day is over, lie down in the flowers under the lanterns, to the left of the bench, and share your earphones.'}</p>
    {places.map(([key,Icon,title,hint,sweet])=>
      <button key={key} disabled={key==='letter' && role!=='Kunjii'} onClick={()=>open(key)}>
        <Icon size={22}/><span>{title}<small>{key==='letter' && role!=='Kunjii'?'Sealed for Kunjii':words(role,hint,sweet)}</small></span><ChevronRight size={16}/>
      </button>)}
    <p className="treat-count">Little gifts · {found.length}/{TREATS.length}</p>
    <p className="panel-intro">{words(role,'Walk up to any gift box and cut its ribbon. Each one hides something small.','Little surprises are hiding all over the garden, and every one is yours.')}</p>
    <ul className="treat-shelf">{TREATS.map(({icon,name},i)=><li key={name} className={found.includes(i)?'found':''} title={found.includes(i)?name:undefined}
      aria-label={found.includes(i)?name:'Still wrapped'}>{found.includes(i)?icon:<Gift size={17} strokeWidth={1.4}/>}</li>)}</ul>
    <p className="treat-count">Death by Chocolate · {world.spoonfuls??0}/{SPOONFULS} spoonfuls shared</p>
    <p className="treat-count">Balloons popped · {popped}/{BALLOON_COUNT}</p>
    <p className="panel-intro">{words(role,'Tap a balloon to pop it.','Pop as many as you like. It’s very good for the soul.')}</p>
    {popped>0&&<button className="refill" onClick={()=>{act({type:'balloons'});close()}}><PartyPopper size={17}/> Blow up new balloons</button>}
  </Dialog>;
}

// A short card on both screens whenever either player opens a gift box.
export function TreatReveal({world}:{world:WorldState}) {
  const [shown,setShown]=useState<number|null>(null);
  const [lines,setLines]=useState<string[]>([]);
  const seen=useRef<{round:number;list:number[]}|null>(null);
  // Personal lines stay on the server. Without them, each gift keeps its everyday line.
  useEffect(()=>{
    let active=true;
    fetch('/api/newyear',{cache:'no-store'}).then(async response=>{
      const data=response.ok?await readJson<NewYearContent>(response):null;
      if(active&&data?.treats)setLines(data.treats);
    }).catch(()=>{});
    return ()=>{active=false};
  },[]);
  useEffect(()=>{
    const list=world.unwrapped??[],before=seen.current;
    seen.current={round:world.createdAt,list};
    if(!before||before.round!==world.createdAt){setShown(null);return;}
    const fresh=list.filter(i=>!before.list.includes(i));
    if(!fresh.length)return;
    const i=fresh[fresh.length-1];
    // Wait for the lid to lift. Later gifts simply take over the card.
    setTimeout(()=>{if(seen.current?.round===world.createdAt)setShown(i)},1100);
  },[world.unwrapped,world.createdAt]);
  useEffect(()=>{
    if(shown===null)return;
    const timer=setTimeout(()=>setShown(null),5000);
    return ()=>clearTimeout(timer);
  },[shown]);
  if(shown===null||!TREATS[shown])return null;
  const {icon,name,line}=TREATS[shown];
  return <div className="treat-card" role="status" key={shown}><span aria-hidden="true">{icon}</span><div><strong>{name}</strong><p>{lines[shown]||line}</p></div></div>;
}

interface Shared { role: Role; world: WorldState; act:(a:Action)=>void }
export function Together({role,world,act,close}:Shared & {close:()=>void}) {
  const partner=partnerOf(role);
  const bothClose=distance(world.players[role].position,world.players[partner].position)<=3.5;
  const seated = Object.values(world.players).some(p=>['sit','eat','rest'].includes(p.animation));
  const send=(a:Action)=>{close();act(a)};
  return <Dialog title="Share a moment" onClose={close}>
    <p className="panel-intro">{!bothClose?words(role,'Walk closer to each other to share a moment.','A little wave works from anywhere.'):seated?words(role,'Stand up to dance or hold hands.','Comfy? Stay as long as you like.'):words(role,'Send a little invitation to '+partner+'.','Some moments are nicer with two.')}</p>
    <div className="pair-actions">
      <button onClick={()=>send({type:'wave'})} disabled={['sit','eat','rest'].includes(world.players[role].animation)}>Wave hello</button>
      {(['hug','hold','dance'] as const).map((kind,i)=><button key={kind} disabled={!bothClose||seated} onClick={()=>send({type:'request',kind})}>{['Hug','Hold hands','Dance together'][i]}</button>)}
      {world.ceremony.phase==='complete'&&<button disabled={!bothClose||seated} onClick={()=>send({type:'feed'})}>Share cake</button>}
    </div>
  </Dialog>
}

export function cakeAction(role:Role,world:WorldState):Action|null {
  const {phase,ready}=world.ceremony;
  if (phase==='waiting') return {type:'light'};
  if (phase==='lit'&&role==='Kunjii') return {type:'blow'};
  if (phase==='blown'&&!ready.includes(role)) return {type:'ready'};
  return null;
}

export function NewYearActions({role,world,act,zone,interact,near,play,now,open,photo,muted}:Shared & {
  zone:Zone;interact:()=>void; near:NearProp|null; play:()=>void; now:number;
  open:(panel:NewYearPanel|'music')=>void; photo:string; muted:boolean;
}) {
  const {ceremony,interaction,invitation,players}=world;
  const {phase,ready}=ceremony;
  const partner=partnerOf(role);
  const online=players[partner].online;
  const dining=players[role].animation==='eat';
  const seated=players[role].animation==='sit'||dining||players[role].animation==='rest';
  const lying=players[role].animation==='rest';
  const mealAt=world.lunch?.[role];
  const plateEmpty=dining&&(!mealAt||lunchFinished(mealAt,now));
  const complete=phase==='complete';
  const partnerByCake=online&&distance(players[partner].position,CAKE)<=3.5;
  const place=places.find(([id])=>id===zone);
  const prompt=cakeAction(role,world);
  const waitForWish=phase==='lit' && (now < (ceremony.litAt??0)+1500 || !prompt);
  const atCake=zone==='cake'&&!complete;
  const taking=!!world.photoAt && now>=world.photoAt-1200 && now<world.photoAt+350;
  // Offered anywhere for the first bite, then by the cake whenever they want more.
  const canShare=online&&complete&&(zone==='cake'||!world.fed.includes(role))&&!seated&&!['sit','eat','rest'].includes(players[partner].animation)&&distance(players[role].position,players[partner].position)<=3.5;
  return <>
    <div className="newyear-actions" aria-live="polite">
      {near&&!seated&&(!interaction||interaction.kind==='hold')&&!(atCake&&phase==='lit')&&<button className="primary" onClick={play}>
        {near.kind==='gift'?<><Scissors size={17}/> {words(role,'Cut the ribbon','Open your little gift')}</>:<><PartyPopper size={17}/> Pop a balloon</>} <span className="keycap">F</span>
      </button>}
      {interaction ? <>
        <p>{interaction.kind==='dance'?'The first dance of the year.':interaction.kind==='hug'?'A New Year hug.':interaction.dessert?spoonLines[(world.spoonfuls??1)-1]:interaction.kind==='feed'?'New Year cake tastes better shared.':interaction.from===role?'Lead the way, hand in hand.':partner+' is leading the way.'}</p>
        {(interaction.kind==='hold'||interaction.kind==='dance')&&<button onClick={()=>act({type:'release'})}>{interaction.kind==='hold'?'Let go gently':'End dance'}</button>}
      </> : invitation?.from===role ? <button onClick={()=>act({type:'release'})}>{words(role,'Waiting for '+partner,'Your invitation is on its way')} · Cancel</button>
      : dining ? <>
        <p>{plateEmpty?'All finished. Room for a little more?':'Mandi rice, chicken curry and pazham pori (banana fritters).'}</p>
        {plateEmpty&&<button className="primary" onClick={()=>act({type:'eat'})}><Utensils size={17}/> Have some more</button>}
        <button onClick={interact}>Stand up <span className="keycap">E</span></button>
      </>
      : lying ? <>
        <p>{world.songAt?'One song, one shared pair of earphones.':'One earphone is yours. The other is waiting for '+partner+'.'}</p>
        <button className="primary" onClick={()=>act({type:'goodnight'})}><MoonStar size={17}/> Say good night</button>
        <button onClick={interact}>Get up <span className="keycap">E</span></button>
      </>
      : zone==='rest' ? <button className="primary" onClick={interact}><MoonStar size={17}/> Lie down in the grass <span className="keycap">E</span></button>
      : zone==='lunch' ? <button className="primary" onClick={interact}><Utensils size={17}/> Sit down for lunch <span className="keycap">E</span></button>
      : atCake ? <div className="wish-prompt">
        <p>{!partnerByCake?words(role,'Waiting for '+partner+' by the cake','Isn’t it pretty? This cake is for you.'):phase==='waiting'?'Twelve candles, one for every month ahead':phase==='lit'?'Make a New Year wish, Kunjii…':ready.includes(role)?words(role,'Waiting for '+partner+' to cut together…','Almost cake time…'):ready.includes(partner)?words(role,partner+' is ready. Your turn!',partner+' is ready whenever you are.'):'Your wish is safe with the stars.'}</p>
        {prompt && <button className="primary" onClick={interact} disabled={!partnerByCake || waitForWish}>
          {phase==='waiting'?<><Flame size={18}/>Light 12 candles</>:phase==='lit'?<><Wind size={18}/>Blow out the candles</>:<><CakeSlice size={18}/>Cut together</>}<span className="keycap">E</span>
        </button>}
        {muted&&<button onClick={()=>open('music')}>{words(role,'Music off · Sound settings','There’s a song for this moment')}</button>}
      </div> : zone==='dessert' ? (world.spoonfuls??0)>=SPOONFULS ? <button className="primary" onClick={interact}><IceCreamBowl size={17}/> Fill the bowl again <span className="keycap">E</span></button>
        : online&&distance(players[partner].position,DESSERT)<=DESSERT_REACH&&!['sit','eat','rest'].includes(players[partner].animation) ? <button className="primary" onClick={interact}><IceCreamBowl size={17}/> Feed {partner} a spoonful <span className="keycap">E</span></button>
        : <p>{words(role,'Death by Chocolate, made for sharing. Waiting for '+partner+'.','Your favourite, saved for sharing.')}</p>
      : zone==='bench' ? <>
        {seated&&complete&&online&&players[partner].animation==='sit' ? <button className="primary" onClick={()=>act({type:'surprise'})}><Sparkles size={17}/>{world.surpriseAt?'Replay fireworks':'Watch fireworks together'}</button> : seated?<p>{complete?words(role,'Waiting for '+partner+' to sit beside you.','The best seat in the garden is yours.'):words(role,'Cut the cake together to unlock fireworks.','Such a lovely view. It suits you.')}</p>:null}
        <button onClick={interact}><Moon size={16}/>{seated?'Stand up':'Sit by the lake'}</button>
      </>
      : place ? <button onClick={interact}><Heart size={16}/>{place[2]} <span className="keycap">E</span></button>
      : canShare ? <button onClick={()=>act({type:'feed'})}><CakeSlice size={17}/> Give cake to {partner}{zone==='cake'&&<> <span className="keycap">E</span></>}</button>
      : <p>{isGuest(role)?complete?zone==='cake'?'There’s plenty of cake left for you.':'The lake looks lovely tonight.':online?'Twelve candles are waiting for your wish.':'Take your time. Everything here is yours.':complete&&zone==='cake'?'There’s more cake. Waiting for '+partner+'.':complete?'Sit together by the lake for fireworks.':online?'Meet by the New Year cake.':'Explore the garden while you wait.'}</p>}
    </div>
    <div className="newyear-tools">
      {photo&&<button className="photo-mini" aria-label="View latest photo" onClick={()=>open('snapshot')}><img src={photo} alt=""/></button>}
      <button className="icon-button" aria-label="Take a virtual photo" disabled={taking} onClick={()=>act({type:'photo'})}><Camera size={19}/></button>
      {online&&!interaction&&!invitation&&<button className="icon-button" aria-label="Together" title="Together" onClick={()=>open('together')}><Heart size={19}/></button>}
    </div>
    {taking&&<div className="photo-cue">Smile!</div>}
  </>
}

export function Snapshot({photo,close}:{photo:string;close:()=>void}) {
  return <Dialog title="A moment to keep" onClose={close} className="snapshot">
    <figure><img src={photo} alt="A photograph from the New Year garden"/><figcaption>Happy New Year {NEW_YEAR} ♡</figcaption></figure>
    <a download={`new-year-${NEW_YEAR}.png`} className="primary" href={photo}><Download size={16}/> Save photo</a>
    <p className="privacy-note">Save it if you love it. Only the latest photo stays here until you leave.</p>
  </Dialog>;
}

const lines = [
  'Happy New Year, Kunjii!',
  'Here’s to your dreams.',
  'Here’s to your laugh.',
  'Here’s to good days ahead.',
  `May ${NEW_YEAR} be kind to you.`,
];
export function Finale({elapsed}:{elapsed:number}) {
  const i=elapsed<8000?0:elapsed<16000?1:elapsed<24000?2:elapsed<32000?3:4;
  return <div className="newyear-finale">
    <div className="sky-wishes" aria-hidden="true">{['More laughter','New places','Good health','Sound sleep','Big wins','Calm days'].map((s,n)=><span key={s} style={{animationDelay:n*5+'s'}}>{s}</span>)}</div>
    <div aria-live="polite"><p className={'line-'+i} key={i}>{lines[i]}</p></div>
  </div>;
}
