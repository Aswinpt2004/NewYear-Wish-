import * as THREE from 'three';

// Single-stroke digits in a box .6 wide and 1 tall. The arch, the cake and
// the fireworks all trace the same strokes, so any year can be shown.
type Stroke = [number, number, ...number[][]];
const strokes: Stroke[] = [
  [.3, 1, [-.1, 1, -.1, 0, .3, 0], [.7, 0, .7, 1, .3, 1]],
  [.1, .78, [.35, 1], [.35, 0]],
  [.02, .72, [.02, 1.08, .58, 1.1, .58, .72], [.58, .45, .2, .25, 0, 0], [.6, 0]],
  [.04, .86, [.2, 1.08, .56, 1.02, .55, .76], [.54, .56, .36, .53, .22, .53], [.42, .53, .6, .46, .6, .27], [.6, -.06, .16, -.08, 0, .16]],
  [.45, 0, [.45, 1], [0, .3], [.6, .3]],
  [.54, 1, [.1, 1], [.06, .56], [.25, .7, .6, .66, .6, .33], [.6, -.04, .16, -.08, 0, .14]],
  [.5, .94, [.2, 1.05, 0, .7, 0, .33], [0, -.1, .6, -.1, .6, .32], [.6, .7, .05, .7, .01, .34]],
  [0, 1, [.6, 1], [.4, .65, .26, .35, .22, 0]],
  [.3, .53, [-.08, .6, -.02, 1, .3, 1], [.62, 1, .68, .6, .3, .53], [-.12, .45, -.1, 0, .3, 0], [.7, 0, .72, .45, .3, .53]],
  [.1, .06, [.4, -.05, .6, .3, .6, .67], [.6, 1.1, 0, 1.1, 0, .68], [0, .3, .55, .3, .59, .66]],
];
const ADVANCE = .8;

export interface YearPoint { x: number; y: number; center: number }
function digits(year: number, count: number): YearPoint[][] {
  const text = String(year);
  return [...text].map((digit, i) => {
    const [x, y, ...parts] = strokes[Number(digit)], path = new THREE.Path();
    path.moveTo(x, y);
    for (const p of parts) if (p.length === 2) path.lineTo(p[0], p[1]); else path.bezierCurveTo(p[0], p[1], p[2], p[3], p[4], p[5]);
    const center = (i - (text.length - 1) / 2) * ADVANCE;
    return path.getSpacedPoints(count - 1).map(point => ({ x: point.x - .3 + center, y: point.y, center }));
  });
}

/** Points along every digit, centred on x = 0 with the base at y = 0. */
export const yearPoints = (year: number, perDigit: number) => digits(year, perDigit).flat();

/** The year as rounded tubes, in one geometry. */
export function yearTubes(year: number, height: number, radius: number) {
  const position: number[] = [], normal: number[] = [], index: number[] = [];
  const add = (part: THREE.BufferGeometry) => {
    const base = position.length / 3;
    position.push(...part.attributes.position.array); normal.push(...part.attributes.normal.array);
    for (const i of part.index!.array) index.push(base + i);
    part.dispose();
  };
  for (const digit of digits(year, 60)) {
    const points = digit.map(({ x, y }) => new THREE.Vector3(x * height, y * height, 0));
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'centripetal'), 120, radius, 10));
    for (const end of [points[0], points[points.length - 1]]) add(new THREE.SphereGeometry(radius, 10, 8).translate(end.x, end.y, end.z));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setIndex(index);
  return geometry;
}
