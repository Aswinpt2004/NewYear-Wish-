import { useState } from 'react';
import { RotateCcw, Utensils } from 'lucide-react';
import { audioManager } from '../audio';

const spoonfuls = [
  'First spoonful. Quality check: passed.',
  'Brownie found. This is not a drill.',
  'Cream layer reached. Proceed with joy.',
  'Chocolate again. Nobody is complaining.',
  'Halfway. Sharing is optional.',
  'The spoon has stopped asking questions.',
  'One more. It’s basically tradition.',
  'Bowl empty. Cause: chocolate. No regrets.',
];
const chunks = [[92, 80], [150, 74], [206, 82], [80, 142], [132, 150], [190, 140], [104, 206], [160, 212], [210, 202]];

/** Kunjii's favourite, one spoonful at a time. Each device has its own bowl. */
export function Dessert() {
  const [eaten, setEaten] = useState(0);
  const done = eaten === spoonfuls.length, drop = eaten / spoonfuls.length * 186;
  return <div className="dessert">
    <p className="ks-hint">Kunjii’s favourite: brownie, chocolate mousse and cream, in the big bowl.</p>
    <svg viewBox="0 0 300 330" role="img" aria-label={done ? 'An empty dessert bowl' : 'A glass bowl of Death by Chocolate'}>
      <defs>
        <clipPath id="bowl"><path d="M42 0H258L248 216Q244 242 214 242H86Q56 242 52 216Z"/></clipPath>
        <clipPath id="level"><rect className="dessert-level" x="0" y="0" width="300" height="250" style={{ transform: `translateY(${drop + 50}px)` }}/></clipPath>
      </defs>
      <g clipPath="url(#bowl)">
        <g clipPath="url(#level)">
          <rect x="40" y="50" width="220" height="200" fill="#83482f"/>
          <path d="M40 104q28-12 55 0t55-2 55 3 55-3v26q-28 11-55 0t-55 3-55-3-55 2Z" fill="#fff5e4"/>
          <path d="M40 168q28 11 55 0t55 3 55-3 55 2v24q-28-10-55 1t-55-2-55 3-55-2Z" fill="#fff5e4"/>
          {chunks.map(([x, y], i) => <path key={i} d={`M${x - 22} ${y - 4}l9-12 18 3 14-3 6 13-8 13-17 3-16-2Z`} fill={i % 2 ? '#2a140d' : '#3a1c11'}/>)}
        </g>
      </g>
      {!done && <g className="dessert-top" style={{ transform: `translateY(${drop}px) scaleX(${1 - eaten * .012})` }}>
        <path d="M54 56q12-22 40-18 12-22 42-16 26-16 48 4 30-6 40 14 20 2 22 16-48 14-96 14t-96-14Z" fill="#fff8ec"/>
        {[[84, 44], [106, 34], [126, 42], [146, 24], [166, 36], [188, 30], [204, 44], [224, 48], [72, 54], [152, 48], [116, 54], [182, 52]].map(([x, y], i) => <path key={i} d={`M${x - 6} ${y}l5-6 8 2 1 7-8 3Z`} fill={i % 2 ? '#2a140d' : '#5a2f1b'}/>)}
      </g>}
      <path d="M38 40H262L250 218Q246 246 214 246H86Q54 246 50 218Z" fill="#dce9ff1c" stroke="#e8f0ffb0" strokeWidth="3"/>
      <path d="M62 62 68 200" stroke="#ffffff80" strokeWidth="6" strokeLinecap="round"/>
      <path d="M142 247v42q-6 14-52 20v7h120v-7q-46-6-52-20v-42Z" fill="#dce9ff33" stroke="#e8f0ff90" strokeWidth="2"/>
    </svg>
    <p className="dessert-line" aria-live="polite">{eaten ? spoonfuls[eaten - 1] : 'Two spoons are on the table. One is yours.'}</p>
    <button className="primary" onClick={() => { audioManager.chime(); setEaten(done ? 0 : eaten + 1); }}>
      {done ? <><RotateCcw size={17}/> Fill the bowl again</> : <><Utensils size={17}/> Take a spoonful</>}
    </button>
  </div>;
}
