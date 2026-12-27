import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Vec3 } from '../../shared/types';
import { Instanced, seeded } from './SceneObjects';
import { LightHalos } from './SceneFinish';
import { NEW_YEAR } from '../../shared/newyear';
import { DESSERT, DessertTable } from './DessertTable';
import { yearTubes } from './YearFigures';

export const NEWYEAR_STOPS: {zone: 'gifts'|'reasons'|'gallery'|'dessert'; at: Vec3; title: string}[] = [
  {zone: 'dessert', at: DESSERT, title: 'Death by Chocolate'},
  {zone: 'gifts', at: [6,0,5], title: 'New Year gifts'},
  {zone: 'reasons', at: [6,0,-5], title: '12 wishes'},
  {zone: 'gallery', at: [-5,0,8], title: 'Our '+(NEW_YEAR-1)},
];

type Placement = {p: number[]; s?: number[]; r?: number[]; color?: string};
const icing = '#fff0d5';
const gold = '#f9be69';
const blush = '#e3e9f7';
const lilac = '#86a6ec';
const blushDeep = '#3450b4';
const violet = '#6b50c8';
const partyPalette = [icing, blush, lilac, gold, blushDeep, violet];

function artTexture(w:number,h:number, draw:(ctx:CanvasRenderingContext2D)=>void) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  draw(canvas.getContext('2d')!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Glowing tube numerals hang above the painted script.
function Marquee() {
  const figures=useMemo(()=>yearTubes(NEW_YEAR,.8,.05),[]);
  const map = useMemo(()=>artTexture(1024,768,ctx=>{
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.font='italic 104px "Georgia", serif';
    ctx.shadowColor='#471e32';
    ctx.fillStyle='#fff0cd';
    ctx.shadowBlur=28;
    ctx.strokeStyle='#472237bb';ctx.lineWidth=10;
    ctx.strokeText('Happy New Year',512,558);ctx.fillText('Happy New Year',512,558);
    const halo=ctx.createRadialGradient(506,326,15,506,326,272);
    halo.addColorStop(0,'#fc9b564a');halo.addColorStop(1,'#f9843800');
    ctx.fillStyle=halo;ctx.fillRect(204,40,601,568);
    ctx.shadowColor='#ffb255';ctx.shadowBlur=10;
    ctx.font='58px Georgia, serif';
    ctx.fillStyle='#fff0cd';
    ctx.fillText('✦',150,470); ctx.fillText('✦',874,470);
    ctx.strokeStyle='#49203a';ctx.lineWidth=8;ctx.shadowColor='#311b33';
    ctx.strokeText('·  Aswin & Kunjii  ·',512,657);ctx.fillText('·  Aswin & Kunjii  ·',512,657);
  }),[]);
  useEffect(()=>()=>map.dispose(),[map]);
  return <group position={[0,3.26,-3.28]}>
    {[-.96,.96].map(x=><mesh key={x} position={[x,.83,.03]}>
      <cylinderGeometry args={[.007,.007,.36,5]}/><meshStandardMaterial color="#d2a469" metalness={.57}/>
    </mesh>)}
    <mesh geometry={figures} position={[0,-.15,.03]}>
      <meshStandardMaterial color="#ffe3a0" metalness={.5} roughness={.24} emissive="#ffb238" emissiveIntensity={1.25} fog={false}/>
    </mesh>
    <mesh>
      <planeGeometry args={[3.9,2.925]}/>
      <meshBasicMaterial map={map} transparent depthWrite={false} toneMapped={false} fog={false}/>
    </mesh>
  </group>;
}

export function Sign({title, at}:{title:string;at:Vec3}){
  const map=useMemo(()=>artTexture(512,128,ctx=>{
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.beginPath();ctx.roundRect(12,20,488,88,44);
    ctx.fillStyle='#241635e6';ctx.fill();
    ctx.strokeStyle='#f9ce9f';ctx.lineWidth=3;ctx.stroke();
    ctx.font='italic 55px Georgia, serif';
    ctx.fillStyle='#fff2d7';ctx.fillText(title,256,64,440);
  }),[title]);
  useEffect(()=>()=>map.dispose(),[map]);
  return <sprite position={at} scale={[2.05,.51,1]}><spriteMaterial map={map} transparent depthWrite={false} toneMapped={false}/></sprite>;
}

// Nested petals face along local +Z so the same rose can follow the arch.
function roseGeometry(){
  const vertices:number[]=[],indices:number[]=[];
  for(let j=0;j<15;j++){
    const f=j/15,a=j*2.399,base=vertices.length/3;
    for(let y=0;y<3;y++)for(let x=0;x<=5;x++){
      const u=x/2.5-1,v=y*.5;
      const r=.112+.43*f+v*(.115+.34*f)-.09*u*u;
      const angle=a+u*(.68+.27*(1-f))+.36*v;
      vertices.push(r*Math.cos(angle),r*Math.sin(angle),.08+v*(.89-.41*f-.19*u*u));
      const i=base+y*6+x;
      if(x<5&&y<2)indices.push(i,i+6,i+7,i,i+7,i+1);
    }
  }
  const mesh=new THREE.BufferGeometry();
  mesh.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  mesh.setIndex(indices);mesh.computeVertexNormals();return mesh;
}
const Arch = memo(function Arch(){
  const {clusters,branches,roses,lights,bulbs}=useMemo(()=>{
    const clusters:Placement[]=[], roses:Placement[]=[], branches:Placement[]=[], lights:Placement[]=[], bulbs:Placement[]=[];
    const onArch=(t:number,r:number,z:number):Vec3=>[Math.cos(t)*r,1.96+Math.sin(t)*r,z-3.34];
    for(let i=0;i<110;i++) {
      const t=i/109*Math.PI;
      const height=.05+seeded(i+200)*.105, r=seeded(i+410);
      const isFloral = (i>26&&i<66)||(i>90&&i<108);
      if(isFloral) {
        const [x,y,z]=onArch(t,2.68+r*.3,seeded(i+70)*.15);
        for(let k=0;k<4;k++){
          const a=k*2.4+i;
          branches.push({p:[x+.1*Math.cos(a),y+.1*Math.sin(a),z],s:[.073,height*1.78,.043],color:['#356254','#224638','#6c9053'][k%3],r:[.32,r,a]});
        }
        if(i%3!==0){
          const scale=.125+.091*seeded(i+608);
          roses.push({p:[x,y,z+.145],s:[scale,scale,scale],r:[r*.68-.51,.38*Math.sin(i),t],color:[icing,blush,blushDeep,'#ffd98c'][i%4]});
        }
      } else if(i%2===0) {
        const radius=.12+.16*seeded(i*117);
        clusters.push({p:onArch(t,2.66+r*.28,seeded(i+50)*.3),s:[radius,radius*1.1,radius],color:partyPalette[i/2%5]});
      }
      if(i%3===0) bulbs.push({p:onArch(t,2.51,.20)});
    }
    for(const s of [-1,1]) for(let i=0;i<12;i++){
      lights.push({p:[s*2.62,i*.175,-3.23]});
      if(i<4||i>9)clusters.push({p:[s*(2.61+seeded(120*i)*.33),i*.18+.09, -3.30+seeded(i)*.4],s:[.17,.19,.17],color:partyPalette[(i+1)%5]});
    }
    return {clusters,branches,roses,lights,bulbs};
  },[]);
  const ring=useMemo(()=>new THREE.SphereGeometry(1,14,10),[]);
  const leaf=useMemo(()=>new THREE.SphereGeometry(1,7,4),[]);
  const rose=useMemo(roseGeometry,[]);
  const stars=useMemo(()=>new THREE.SphereGeometry(.027,7,5),[]);
  const sparkles=useMemo(()=>[...lights,...bulbs],[lights,bulbs]);
  return <>
    <Marquee/>
    {[-2.66,2.66].map(x=><mesh key={x} position={[x,.98,-3.34]}><cylinderGeometry args={[.055,.07,1.96,10]}/><meshStandardMaterial color={gold} metalness={.5} roughness={.4}/></mesh>)}
    {[2.66,2.55].map(r=><mesh key={r} position={[0,1.96,-3.34]}><torusGeometry args={[r,.031,7,64,Math.PI]}/><meshStandardMaterial color={gold} metalness={.4} emissive="#975125" emissiveIntensity={.5}/></mesh>)}
    <Instanced items={branches} geometry={leaf} color="#fff"/>
    <Instanced items={roses} geometry={rose} color="#fff" double shadows={false}/>
    <Instanced items={clusters} geometry={ring} color="#fff" roughness={.28}/>
    <Instanced items={sparkles} geometry={stars} color={icing} emissive={gold} emissiveIntensity={5}/>
    <LightHalos positions={sparkles}/>
  </>;
});

function Stations() {
  const cards=useMemo(()=>new THREE.BoxGeometry(1,1,1),[]);
  const seals=useMemo(()=>new THREE.SphereGeometry(1,8,6),[]);
  const lights=useMemo(()=>new THREE.SphereGeometry(.038,6,6).scale(.72,1.46,.72),[]);
  const candles=useMemo(()=>new THREE.CylinderGeometry(.053,.06,.239,10),[]);
  const {frames,flowers,lanterns,wax}=useMemo(()=>{
    const wax:Placement[]=[],frames:Placement[]=[],flowers:Placement[]=[],lanterns:Placement[]=[];
    const marker=(x:number,z:number)=>{
      wax.push({p:[x,.099,z]});
      lanterns.push({p:[x,.27,z]});
    };
    for(let i=0;i<12;i++) for(const side of [-1,1]) marker(side*(i<5?1.4:2.18),-4-i*.78);
    for(let i=0;i<9;i++) for(const side of [-1,1]) marker(side*2.38,4.45+i);
    // A hanging row of instant prints and a rack of sealed love notes.
    for(const {zone,at:[x,,z]} of NEWYEAR_STOPS){
      if(zone==='gifts'||zone==='dessert') continue;
      const isAlbum=zone==='gallery';
      const yaw=isAlbum?2.28:-.83;
      const add=(dx:number,y:number,dz:number,s:number[],color:string,roll=0,batch=frames)=>{
        batch.push({p:[x+Math.cos(yaw)*dx+Math.sin(yaw)*dz,y,z+Math.cos(yaw)*dz-Math.sin(yaw)*dx],s,color,r:[0,yaw,roll]});
      };
      for(const side of [-1,1])add(side*.87,.9,0,[.06,1.8,.06],gold);
      add(0,1.57,0,[1.8,.028,.03],gold);
      if(!isAlbum)add(0,1.05,0,[1.8,.028,.03],gold);
      for(let i=0;i<(isAlbum?3:8);i++){
        const dx=isAlbum?(i-1)*.53:(i%4-1.5)*.42;
        const y=isAlbum?1.3:i<4?1.43:.91;
        const tilt=.15*Math.sin(i*5-1);
        add(dx,y,.055,isAlbum?[.45,.54,.04]:[.36,.28,.04],isAlbum?icing:partyPalette[i%3],tilt);
        add(dx,1.57-(i<4?0:.52),.085,[.043,.14,.04],gold,0);
        if(isAlbum) {
          add(dx,y+.037,.08,[.375,.37,.025],[blushDeep,violet,blush][i],tilt);
          add(dx,y+.04,.096,[.083,.083,.025],gold,0,flowers);
        } else add(dx,y,.08,[.048,.048,.023],blushDeep,0,flowers);
      }
    }
    return {frames,flowers,lanterns,wax};
  },[]);
  return <>
    <Instanced items={frames} geometry={cards} color="#fff"/>
    <Instanced items={flowers} geometry={seals} color="#fff"/>
    <Instanced items={wax} geometry={candles} color="#ffcf96" emissive="#f77928" emissiveIntensity={.32} shadows={false}/>
    <Instanced items={lanterns} geometry={lights} shadows={false} color={icing} emissive={gold} emissiveIntensity={4}/>
    <LightHalos positions={lanterns} size={.91}/>
    {NEWYEAR_STOPS.map(({zone,at:[x,,z],title})=><Sign key={zone} title={title} at={[x,zone==='gifts'?1.42:zone==='dessert'?1.78:2.13,z]}/>)}
    <Sign title="A letter for you" at={[6,1.48,0]}/>
  </>;
}

export const NewYearDecor=memo(function NewYearDecor(){
  return <>
    <Arch/>
    <Stations/>
    <DessertTable/>
  </>;
});
