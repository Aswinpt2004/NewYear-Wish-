import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { DESSERT, SPOONFULS } from '../../shared/dessert';
import type { Interaction } from '../../shared/types';
import { FEED } from './CakeMotion';
import { LightHalos, SoftShadow } from './SceneFinish';
import { Instanced, seeded } from './SceneObjects';

// Death by Chocolate: brownie, chocolate mousse and cream in a glass trifle bowl.
type Item = { p: number[]; s?: number[]; r?: number[]; color?: string };
const TAU = Math.PI * 2, TOP = .84, BOWL_Z = .17, BOWL = 1.18, BOTTOM = .127, DEPTH = .25;

/** World position of the next spoonful, at the surface of what is left. */
export const scoopPoint = (eaten: number, out: THREE.Vector3) =>
  out.set(DESSERT[0], DESSERT[1] + TOP + BOWL * (BOTTOM + DEPTH * (1 - eaten / SPOONFULS) + .05), DESSERT[2] + BOWL_Z + .03);

/** The spoon in the feeder's hand. Its tip lies SPOON ahead of the fingers, along -Z. */
export const SPOON = .13;
export const DessertSpoon = memo(function DessertSpoon({ morsel }: { morsel: React.Ref<THREE.Group> }) {
  return <>
    <mesh position={[0, 0, -.025]}><boxGeometry args={[.009, .005, .17]}/><meshStandardMaterial color="#e3b361" metalness={.6} roughness={.25}/></mesh>
    <mesh position={[0, 0, -SPOON]} scale={[.021, .006, .031]}><sphereGeometry args={[1, 16, 10]}/><meshStandardMaterial color="#e3b361" metalness={.6} roughness={.25}/></mesh>
    <group ref={morsel} position={[0, .008, -SPOON]} visible={false}>
      <mesh scale={[.02, .014, .026]}><sphereGeometry args={[1, 16, 10]}/><meshStandardMaterial color="#83482f" roughness={.45}/></mesh>
      <mesh position={[.003, .012, .004]} scale={[.014, .009, .015]}><sphereGeometry args={[1, 14, 10]}/><meshStandardMaterial color="#fff8ec" roughness={.6}/></mesh>
      {[[-.008, .014, -.009], [.008, .019, .006], [-.004, .02, .009]].map((p, i) => <mesh key={i} position={p as [number, number, number]} rotation={[i, i * 2, 0]} scale={.0055}><dodecahedronGeometry args={[1, 0]}/><meshStandardMaterial color="#2a140d" roughness={.8}/></mesh>)}
    </group>
  </>;
});
const lathe = (points: number[][], segments = 56) => new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), segments);

// The layers as they press against the glass, wrapped once around the bowl.
function layers() {
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const wave = (x: number, seed: number) => 7 * Math.sin(x / 1024 * TAU * 5 + seed) + 5 * Math.sin(x / 1024 * TAU * 11 + seed * 2);
  const band = (y: number, color: string, seed: number) => {
    c.fillStyle = color; c.beginPath(); c.moveTo(0, 256);
    for (let x = 0; x <= 1024; x += 8) c.lineTo(x, y + wave(x, seed));
    c.lineTo(1024, 256); c.fill();
  };
  const brownie = (y: number, seed: number) => {
    for (let i = 0; i < 17; i++) {
      const x = i * 60 + seeded(seed + i) * 26, w = 24 + seeded(seed + i + 40) * 20, h = 13 + seeded(seed + i + 80) * 9;
      c.fillStyle = i % 2 ? '#2a140d' : '#3a1c11'; c.beginPath();
      for (let k = 0; k < 9; k++) { const a = k / 9 * TAU, r = .8 + seeded(seed + i * 9 + k) * .35; c.lineTo(x + Math.cos(a) * w * r, y + Math.sin(a) * h * r); }
      c.fill();
      c.fillStyle = '#6b3b2466'; for (let k = 0; k < 12; k++) c.fillRect(x + (seeded(i * 31 + k) - .5) * w * 1.4, y + (seeded(i * 17 + k) - .5) * h * 1.3, 3, 2);
    }
  };
  band(-20, '#83482f', 0); brownie(16, 3);
  band(45, '#fff5e4', 2); band(82, '#8d4f34', 4); brownie(112, 90);
  band(143, '#fff5e4', 1); band(178, '#83482f', 5); brownie(222, 200);
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  return map;
}

export function DessertTable({ eaten, sharing, serverTime }: { eaten: number; sharing?: Interaction | null; serverTime: React.MutableRefObject<number> }) {
  const contents = useRef<THREE.Group>(null), body = useRef<THREE.Mesh>(null), topping = useRef<THREE.Group>(null), shown = useRef(eaten);
  useFrame((_, delta) => {
    // The spoonful leaves the bowl when the spoon lifts it, not when it is offered.
    const waiting = !!sharing?.dessert && serverTime.current < sharing.startAt + FEED.pick * 1000;
    shown.current = THREE.MathUtils.lerp(shown.current, eaten - +waiting, 1 - Math.exp(-delta * 6));
    const left = THREE.MathUtils.clamp(1 - shown.current / SPOONFULS, 0, 1);
    if (!contents.current || !body.current || !topping.current) return;
    contents.current.visible = left > .02;
    body.current.scale.y = Math.max(.001, left); body.current.position.y = BOTTOM + DEPTH * left / 2;
    data.map.repeat.y = left;
    topping.current.position.y = -DEPTH * (1 - left);
    const narrow = 1 - .07 * (1 - left); topping.current.scale.set(narrow, 1, narrow);
  });
  const data = useMemo(() => {
    const crumbs: Item[] = [], cream: Item[] = [];
    for (let i = 0; i < 90; i++) {
      const r = .195 * Math.sqrt(seeded(i * 3)), a = i * 2.4, s = .006 + seeded(i * 3 + 1) * .013;
      crumbs.push({ p: [r * Math.sin(a), .374 + .055 * (1 - (r / .2) ** 2), r * Math.cos(a)], s: [s, s * .8, s], r: [i, i * 2, 0], color: ['#2a140d', '#40200f', '#5a2f1b'][i % 3] });
    }
    for (let i = 0; i < 9; i++) {
      const a = i * TAU / 8, r = i === 8 ? 0 : .085;
      cream.push({ p: [r * Math.sin(a), i === 8 ? .405 : .375, r * Math.cos(a)], s: [.058, .042, .058], r: [0, a, 0] });
    }
    const lights: Item[] = [.6, 2.3, 4.1, 5.6].map(a => ({ p: [.42 * Math.sin(a), TOP + .1, .42 * Math.cos(a)] }));
    return {
      crumbs, cream, lights, map: layers(), chunk: new THREE.DodecahedronGeometry(1, 0), puff: new THREE.SphereGeometry(1, 14, 10),
      cloth: lathe([[0, TOP], [.56, TOP], [.585, TOP - .02], [.6, TOP - .16], [.64, TOP - .34]], 64),
      glass: lathe([[0, .012], [.12, .012], [.125, 0], [.13, .008], [.05, .026], [.024, .045], [.024, .09], [.05, .112], [.17, .12], [.2, .15], [.214, .4], [.22, .402]]),
      flame: new THREE.SphereGeometry(.013, 8, 6).scale(.8, 1.8, .8), wax: new THREE.CylinderGeometry(.022, .024, .08, 14),
    };
  }, []);
  useEffect(() => () => data.map.dispose(), [data]);
  return <group position={DESSERT}>
    <SoftShadow y={-.02} width={1.7} depth={1.7} opacity={.8}/>
    <mesh position={[0, .41, 0]} castShadow><cylinderGeometry args={[.05, .07, .82, 18]}/><meshStandardMaterial color="#d99d53" metalness={.5} roughness={.35}/></mesh>
    <mesh position={[0, .015, 0]}><cylinderGeometry args={[.24, .3, .05, 28]}/><meshStandardMaterial color="#d99d53" metalness={.5} roughness={.35}/></mesh>
    <mesh geometry={data.cloth} castShadow receiveShadow><meshStandardMaterial color="#34479c" roughness={.6} side={THREE.DoubleSide}/></mesh>
    <mesh position={[0, TOP + .003, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><circleGeometry args={[.4, 48]}/><meshStandardMaterial color="#fff1dc" roughness={.75}/></mesh>
    <group position={[0, TOP + .004, BOWL_Z]} scale={BOWL}>
      <SoftShadow y={.002} width={.5} opacity={.5}/>
      <group ref={contents}>
      <mesh ref={body} position={[0, .252, 0]} castShadow><cylinderGeometry args={[.206, .19, .25, 56]}/><meshStandardMaterial map={data.map} roughness={.55}/></mesh>
      <group ref={topping}>
      <mesh position={[0, .375, 0]} scale={[.204, .05, .204]}><sphereGeometry args={[1, 32, 12]}/><meshStandardMaterial color="#83482f" roughness={.45}/></mesh>
      <Instanced items={data.cream} geometry={data.puff} color="#fff8ec" roughness={.6}/>
      <Instanced items={data.crumbs} geometry={data.chunk} color="#fff" roughness={.8} shadows={false}/>
      </group></group>
      <mesh geometry={data.glass}><meshStandardMaterial color="#eaf3ff" transparent opacity={.2} roughness={.05} metalness={.1} side={THREE.DoubleSide} depthWrite={false}/></mesh>
      <mesh position={[0, .402, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[.218, .004, 8, 56]}/><meshStandardMaterial color="#f4f8ff" transparent opacity={.6} roughness={.08}/></mesh>
    </group>
    {[-1, 1].map(s => <group key={s} position={[s * .34, TOP + .012, .16]} rotation={[0, s * .25, 0]}>
      <mesh position={[0, 0, .05]}><boxGeometry args={[.012, .006, .2]}/><meshStandardMaterial color="#e3b361" metalness={.6} roughness={.25}/></mesh>
      <mesh position={[0, .002, -.075]} scale={[.026, .007, .038]}><sphereGeometry args={[1, 14, 8]}/><meshStandardMaterial color="#e3b361" metalness={.6} roughness={.25}/></mesh>
    </group>)}
    <Instanced items={data.lights.map(({ p: [x, y, z] }) => ({ p: [x, y - .055, z] }))} geometry={data.wax} color="#ffe7a6" emissive="#ff8b1b" emissiveIntensity={.4} shadows={false}/>
    <Instanced items={data.lights} geometry={data.flame} color="#fff4cc" emissive="#ffbb58" emissiveIntensity={6} shadows={false}/>
    <LightHalos positions={data.lights} size={.5}/>
  </group>;
}
