import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Lakeside, noiseTile, skyFragment } from './BlueHour';
import { seeded } from './SceneObjects';
import { BURST_AT, crossed, sprayCues, sprayCycle, SPRAYS } from './FireworkTiming';
import { audioManager } from '../audio';
import { NEW_YEAR } from '../../shared/newyear';
import { yearPoints } from './YearFigures';

const vertexShader=`
  varying vec3 vDirection;
  void main(){
    vDirection=position;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }
`;
export const NewYearSky=memo(function NewYearSky({reducedMotion}:{reducedMotion:boolean}){
  const noise=useMemo(noiseTile,[]);
  const uniforms=useMemo(()=>({grain:{value:noise}}),[noise]);
  useEffect(()=>()=>noise.dispose(),[noise]);
  const positions=useMemo(()=>{
    const points=[];
    for(let i=0;i<1850;i++){
      const a=seeded(i*3)*Math.PI*2;
      const y=.065+seeded(i*3+1)**1.45*.925;
      const r=Math.sqrt(1-y*y);
      const x=Math.cos(a)*r,z=Math.sin(a)*r;
      if(x<-.23&&x>-.33&&y<.18&&y>.09&&z<0)continue;
      points.push(110*x,110*y,110*z);
    }
    return new Float32Array(points);
  },[]);
  const sky=useRef<THREE.Group>(null);
  const material=useRef<THREE.PointsMaterial>(null);
  useFrame(({camera,clock})=>{
    if(sky.current) sky.current.position.copy(camera.position);
    if(material.current) material.current.opacity=.76+(reducedMotion?0:Math.sin(clock.elapsedTime*1.2)*.15);
  });
  return <><Lakeside still={reducedMotion} noise={noise}/><group ref={sky}>
    <mesh><sphereGeometry args={[140,32,20]}/><shaderMaterial vertexShader={vertexShader} uniforms={uniforms} fragmentShader={skyFragment} side={THREE.BackSide} depthWrite={false}/></mesh>
    <points>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[positions,3]}/></bufferGeometry>
      <pointsMaterial ref={material} size={.35} transparent color="#fff4ce" fog={false} depthWrite={false} toneMapped={false}/>
    </points>
  </group></>;
});

const figures=()=>yearPoints(NEW_YEAR,98);

function makeSparks(count:number) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(count*3),3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array(count*3),3).setUsage(THREE.DynamicDrawUsage));
  return geometry;
}
const colors=['#ffc65c','#9dbcff','#ff9f7a','#fff0bd'].map(c=>new THREE.Color(c));

// Where and how high each spray opens. The sound uses the same side of the sky.
const spraySeed=(cycle:number,j:number)=>cycle*61+j*11;
const sprayX=(seed:number,j:number)=>(j%2?-1:1)*(4.2+seeded(seed)*9.1);

export function NewYearFireworks({surpriseAt,cutAt,serverTime,reducedMotion}:{
  surpriseAt?:number|null;cutAt?:number|null;serverTime:React.MutableRefObject<number>;reducedMotion:boolean
}){
  const number=useRef<THREE.Points>(null), sprays=useRef<THREE.Points>(null);
  const heard=useRef({age:-1,t:-1});
  const targets=useMemo(figures,[]);
  const sparks=useMemo(()=>makeSparks(targets.length*3),[targets]);
  const spraysGeometry=useMemo(()=>makeSparks(SPRAYS*90*3),[]);
  const flare=useMemo(()=>{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const ctx=canvas.getContext('2d')!;
    const gradient=ctx.createRadialGradient(32,32,0,32,32,32);
    gradient.addColorStop(0,'white');gradient.addColorStop(.12,'#ffffffee');
    gradient.addColorStop(.26,'#ffffff44');gradient.addColorStop(1,'#ffffff00');
    ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
    return new THREE.CanvasTexture(canvas);
  },[]);
  useEffect(()=>()=>{flare.dispose();sparks.dispose();spraysGeometry.dispose();},[flare,sparks,spraysGeometry]);
  useFrame(({camera,size})=>{
    if(!number.current||!sprays.current)return;
    const age=surpriseAt?(serverTime.current-surpriseAt)/1000:-1;
    const finale=age>=0&&age<42;
    const t=finale?age:cutAt?(serverTime.current-cutAt)/1000-4.5:-1;
    number.current.visible=finale;
    sprays.current.visible=!reducedMotion&&(finale||(t>=0&&t<14));
    const last=heard.current;
    heard.current={age,t};
    if(!reducedMotion&&crossed(last.age,age,0))audioManager.fireworkLaunch(0);
    if(crossed(last.age,age,reducedMotion?0:1))audioManager.fireworkBurst(0,true);
    if(sprays.current.visible)for(const {spray,cycle,kind} of sprayCues(last.t,t)){
      const pan=sprayX(spraySeed(cycle,spray),spray)/18;
      if(kind==='launch')audioManager.fireworkLaunch(pan);else audioManager.fireworkBurst(pan);
    }
    if(finale){
      const {position,color}=sparks.attributes;
      // Four digits must also fit the narrow view of an upright phone.
      const view=2*Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov/2))*(camera.position.z+35)*size.width/size.height;
      const scale=Math.min(3.7,view*.86/3);
      for(let i=0;i<targets.length*3;i++){
        const target=targets[i%targets.length], x=target.x*scale, y=target.y*scale;
        const f=reducedMotion?1:Math.min(1,Math.max(0,(age-1-seeded(i)*.5)*.76));
        const spread=1-(1-f)**3;
        const scatter=i<targets.length?.03:.22;
        const pulse=reducedMotion?1:.7+Math.sin(age*4+i*.67)*.28;
        const py=1+Math.sin(Math.min(1,age)*Math.PI*.5)*5.3;
        const c=i%4?colors[3]:colors[0];
        const l=i<targets.length?pulse:pulse*.44;
        const center=target.center*scale;
        position.setXYZ(i,center+(x-center)*spread+(seeded(i*5)-.5)*scatter,(reducedMotion?6.3:py)+y*spread+(seeded(i*7)-.5)*scatter,-35);
        color.setXYZ(i,c.r*l,c.g*l,c.b*l);
      }
      position.needsUpdate=color.needsUpdate=true;
    }
    if(!sprays.current.visible)return;
    const {position,color}=spraysGeometry.attributes;
    for(let i=0;i<SPRAYS*90*3;i++){
      const k=Math.floor(i/3), j=Math.floor(k/90);
      const cycle=sprayCycle(t,j);
      const seed=spraySeed(Math.floor(cycle),j);
      const life=cycle%1;
      const phase=life-BURST_AT;
      const x=sprayX(seed,j),y=4.8+seeded(seed+1)*5.8;
      const tt=Math.max(0,phase-.009*(i%3));
      const angle=k*2.3999, radius=(1-Math.exp(-5*tt))*(1+seeded(k)*3.4);
      const cx=x+Math.cos(angle)*radius;
      const cy=y*Math.min(1,life/BURST_AT)+Math.sin(angle)*radius-tt*tt*6.8;
      const intensity=phase<0?.016:(1-tt)**2*(1-(i%3)*.32);
      const c=colors[Math.floor(seeded(seed+2)*4)];
      position.setXYZ(i,cx,cy,-32+Math.sin(k)*radius);
      color.setXYZ(i,c.r*intensity,c.g*intensity,c.b*intensity);
    }
    position.needsUpdate=color.needsUpdate=true;
  });
  return <>
    <points ref={number} geometry={sparks} visible={false} frustumCulled={false}>
      <pointsMaterial vertexColors map={flare} size={.49} depthWrite={false} transparent toneMapped={false} fog={false} blending={THREE.AdditiveBlending}/>
    </points>
    <points ref={sprays} geometry={spraysGeometry} visible={false} frustumCulled={false}>
      <pointsMaterial vertexColors map={flare} size={.32} depthWrite={false} transparent toneMapped={false} fog={false} blending={THREE.AdditiveBlending}/>
    </points>
  </>;
}
