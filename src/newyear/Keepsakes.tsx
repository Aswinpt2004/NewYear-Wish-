import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, CakeSlice, Check, ChevronLeft, ChevronRight, Flower2, LockKeyhole, Mail, Moon, PartyPopper, Sparkles, Stars, Sun } from 'lucide-react';
import { MONTHS, NEW_YEAR, type NewYearContent, type NewYearFrame, type NewYearLetter } from '../../shared/newyear';
import { ROLES, type Role } from '../../shared/types';
import { readJson } from '../api';
import { isGuest, words } from './words';
import { audioManager } from '../audio';
import { Dialog } from '../components';
import './keepsakes.css';

export type Keepsake = 'reasons' | 'gallery' | 'gifts' | 'letter';
interface Props {
  section: Keepsake;
  role: Role;
  onClose: () => void;
  onLetter: (open: boolean) => void;
}

const titles = {
  reasons: `12 wishes for ${NEW_YEAR}`,
  gallery: `Our ${NEW_YEAR-1}`,
  gifts: 'The New Year gift room',
  letter: 'A New Year letter from Aswin',
};

const number = (n: number) => String(n).padStart(2, '0');
const media = (name: string) => '/api/photos/' + encodeURIComponent(name);

function PrivateFile<T>({ url, children }: { url: string; children: (data: T) => ReactNode }) {
  const [content, setContent] = useState<T | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    let active = true;
    setFailed(false);
    fetch(url, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data = await readJson<T>(response);
        if (!data) throw new Error();
        return data;
      })
      .then(data => { if (active) setContent(data); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [url, attempt]);
  if (failed) return <div className="ks-status" role="alert">
    <p>This keepsake couldn’t be opened.</p>
    <button className="ks-action" onClick={() => setAttempt(count => count + 1)}>Try again</button>
  </div>;
  if (!content) return <div className="ks-status" role="status">Unwrapping your surprise…</div>;
  return children(content);
}

// A device that was offline during a reset catches up the next time it joins.
export function syncKeepsakeReset(resetAt: number) {
  try {
    if (localStorage.getItem('newyear.resetAt') === String(resetAt)) return;
    for (const role of ROLES) {
      localStorage.removeItem('newyear.reasons.' + role);
      localStorage.removeItem('newyear.gifts.' + role);
    }
    localStorage.setItem('newyear.resetAt', String(resetAt));
  } catch { /* The open panel is closed on reset even without storage. */ }
}

// Save only the opened numbers on this device, never personal text or media.
function useOpened(key: string, count: number) {
  const [opened, setOpened] = useState<number[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(saved)) return [...new Set<number>(saved.filter(n => Number.isInteger(n) && n >= 0 && n < count))];
    } catch { /* Storage can be unavailable in a private window. */ }
    return [];
  });
  function mark(index: number) {
    audioManager.chime();
    if (opened.includes(index)) return;
    const next = [...opened, index];
    setOpened(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep progress in the open panel. */ }
  }
  return { opened, mark };
}

// Keep focus on the selected object when returning to the collection.
function useSelection(key: string, count: number) {
  const { opened, mark } = useOpened(key, count);
  const [active, setActive] = useState<number | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (active === null && previous.current !== null) {
      grid.current?.querySelector<HTMLButtonElement>('[data-item="' + previous.current + '"]')?.focus();
    } else if (active !== null && previous.current === null) {
      back.current?.focus();
    }
    previous.current = active;
  }, [active]);
  function select(index: number | null) {
    setActive(index);
    if (index !== null) mark(index);
  }
  return { opened, active, select, grid, back };
}

function Reasons({ reasons, role }: { reasons: string[]; role: Role }) {
  const { opened, active, select, grid, back } = useSelection('newyear.reasons.' + role, reasons.length);
  if (active !== null) return <div className="ks-detail">
    <button ref={back} className="ks-back" onClick={() => select(null)}><ArrowLeft size={16}/> All 12 wishes</button>
    <div aria-live="polite" aria-atomic="true">
      <div className="ks-paper ks-card" key={active}>
        <div className="ks-kicker"><Sparkles size={14}/> {MONTHS[active]} <Sparkles size={14}/></div>
        <p>{reasons[active]}</p>
        <span>Aswin</span>
      </div>
    </div>
    <div className="ks-nav">
      <button aria-label="Previous wish" onClick={() => select((active + reasons.length - 1) % reasons.length)}><ChevronLeft/></button>
      <span>{opened.length} of {reasons.length} opened</span>
      <button aria-label="Next wish" onClick={() => select((active + 1) % reasons.length)}><ChevronRight/></button>
    </div>
  </div>;
  return <>
    <p className="ks-hint">{opened.length === reasons.length ? 'That’s the whole year. May it be a good one.' : words(role, 'One wish for every month. Open them in any order.', 'A little something for every month of your year.')}</p>
    <div className="ks-notes" ref={grid}>
      {reasons.map((_, i) => <button key={i} data-item={i} className={opened.includes(i) ? 'ks-open' : ''}
        aria-label={'Wish for ' + MONTHS[i] + (opened.includes(i) ? ', opened' : '')} onClick={() => select(i)}>
        <span>{MONTHS[i].slice(0, 3)}</span>
        {opened.includes(i) && <Check size={14} strokeWidth={2.5}/>}
      </button>)}
      <div className="ks-count" aria-label={opened.length + ' of 12 opened'}><Sparkles size={15}/> {opened.length}/12</div>
    </div>
  </>;
}

const drawings = [PartyPopper, Sun, Flower2, Moon, Sparkles, CakeSlice];
function Photo({ frame, index, role }: { frame: NewYearFrame; index: number; role: Role }) {
  const [missing, setMissing] = useState(false);
  const Drawing = drawings[index % drawings.length];
  if (frame.photo && !missing) return <img src={media(frame.photo)} alt={frame.caption} onError={() => setMissing(true)}/>;
  return <div className={'ks-placeholder ks-tint-' + index % 5}>
    <div aria-hidden="true"><Stars/><Drawing size={54} strokeWidth={1.1}/><Sparkles/></div>
    <span>{isGuest(role) ? 'A lovely memory belongs here' : <>Photo {index + 1} goes here{missing && ' · ' + frame.photo}</>}</span>
  </div>;
}

function Album({ frames, role }: { frames: NewYearFrame[]; role: Role }) {
  const [page, setPage] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const current = frames[page];
  const advance = (by: number) => setPage(previous => (previous + by + frames.length) % frames.length);
  return <div className="ks-album" onKeyDown={event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      advance(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }}>
    <div className="ks-scene" aria-live="polite" aria-atomic="true" onTouchStart={event => {
      const point = event.touches[0];
      touch.current = { x: point.clientX, y: point.clientY };
    }} onTouchEnd={event => {
      if (!touch.current) return;
      const dx = event.changedTouches[0].clientX - touch.current.x;
      const dy = event.changedTouches[0].clientY - touch.current.y;
      if (Math.abs(dx) > Math.max(50, Math.abs(dy) * 1.7)) advance(dx < 0 ? 1 : -1);
      touch.current = null;
    }}>
      <figure key={page}>
        <div className="ks-print ks-paper"><Photo frame={current} index={page} role={role}/></div>
        <figcaption><h3>{current.caption}</h3><p>{current.text}</p></figcaption>
      </figure>
    </div>
    <div className="ks-nav">
      <button aria-label="Previous photo" onClick={() => advance(-1)}><ChevronLeft/></button>
      <div className="ks-timeline" role="group" aria-label="Photo timeline">
        {frames.map((frame, i) => <button key={i} aria-label={'Photo ' + (i + 1) + ', ' + frame.caption}
          aria-current={i === page ? 'step' : undefined} onClick={() => setPage(i)}>{number(i + 1)}</button>)}
      </div>
      <button aria-label="Next photo" onClick={() => advance(1)}><ChevronRight/></button>
    </div>
  </div>;
}

function Letter({ role, onLetter }: Pick<Props, 'role' | 'onLetter'>) {
  const [unsealed, setUnsealed] = useState(false);
  const callback = useRef(onLetter);
  callback.current = onLetter;
  const paper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!unsealed) return;
    callback.current(true);
    paper.current?.focus({ preventScroll: true });
    return () => callback.current(false);
  }, [unsealed]);
  if (role !== 'Kunjii') return <div className="ks-status">
    <Mail size={42} strokeWidth={1.1}/><h3>For Kunjii’s eyes only</h3>
    <p>This letter opens only for Kunjii’s character.</p>
  </div>;
  if (!unsealed) return <div className="ks-letter">
    <button className="ks-envelope" aria-label="Break the seal and open your New Year letter" onClick={() => { audioManager.chime(); setUnsealed(true); }}>
      <span className="ks-seal"><Sparkles size={25} strokeWidth={1.3}/></span>
      <span>For Kunjii</span>
    </button>
    <p className="ks-hint">Written just for you. Open it whenever you feel like it.</p>
  </div>;
  return <div ref={paper} tabIndex={-1} className="ks-unsealed">
    <PrivateFile<NewYearLetter> url="/api/newyear/letter">{letter => <article className="ks-paper ks-page">
      <div className="ks-kicker">A <Sparkles size={13}/> K</div>
      <h3>{letter.salutation}</h3>
      {letter.paragraphs.map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      <p className="ks-signature">{letter.signature}</p>
      {!letter.ready && <small>Sample letter · Ready for Aswin’s own words</small>}
    </article>}</PrivateFile>
  </div>;
}

// Ids are saved on each device, so they stay fixed. 0 was a second copy of the letter, 1 a photo album, 3 a recording.
const presents = [
  { id: 2, name: 'A little mischief' },
  { id: 4, name: 'A secret' },
];
function Parcel({ index }: { index: number }) {
  return <span className={'ks-box ks-box-' + index} aria-hidden="true"><i/><b><i/></b></span>;
}

function Gifts({ gifts, role }: Pick<Props, 'role'> & { gifts: NewYearContent['gifts'] }) {
  const { opened, active, select, grid, back } = useSelection('newyear.gifts.' + role, 5);
  const remaining = presents.slice(0, -1).filter(({ id }) => !opened.includes(id)).length;
  const locked = gifts.lockFinal && remaining > 0;
  if (active !== null) return <div className={'ks-detail ks-present-' + active}>
    <button ref={back} className="ks-back" onClick={() => select(null)}><ArrowLeft size={16}/> All gifts</button>
    <div className="ks-unwrapping"><Parcel index={active}/></div>
    <div className="ks-reveal">
      {active === 2 && <div className="ks-paper ks-card ks-mischief">
        <div className="ks-kicker"><Sparkles size={15}/> New Year resolution <Sparkles size={15}/></div>
        <p>{gifts.message}</p><span>Signed, Aswin</span>
      </div>}
      {active === 4 && <div className="ks-ticket ks-paper">
        <div className="ks-kicker"><Stars size={17}/> New Year {NEW_YEAR} <Stars size={17}/></div>
        <h3>One treat</h3><p>{gifts.secret}</p>
        <div><span>For Kunjii</span><Sparkles size={18}/><span>No expiry</span></div>
      </div>}
    </div>
  </div>;
  return <>
    <p className="ks-hint" aria-live="polite">{locked
      ? isGuest(role) ? 'A little mischief first. The secret is worth the wait.' : 'Open ' + remaining + (remaining === 1 ? ' more gift' : ' more gifts') + ' to unlock the secret.'
      : gifts.lockFinal ? 'The secret is yours to open.' : words(role, 'Pick any ribbon to unwrap your gift.', 'All wrapped up, just for you.')}</p>
    <div className="ks-gifts" ref={grid}>
      {presents.map(({ id: i, name }) => <button key={i} data-item={i} disabled={i === 4 && locked} onClick={() => select(i)}
        aria-label={name + (opened.includes(i) ? ', opened' : '')}>
        <Parcel index={i}/>
        <span>{i === 4 && locked ? <LockKeyhole size={13}/> : opened.includes(i) && <Check size={14}/>} {name}</span>
      </button>)}
    </div>
  </>;
}

export function Keepsakes({ section, role, onClose, onLetter }: Props) {
  return <Dialog className={'keepsakes ks-' + section + '-panel'} title={titles[section]} onClose={onClose}>
    {section === 'letter' ? <Letter role={role} onLetter={onLetter}/> :
      <PrivateFile<NewYearContent> key={section + role} url="/api/newyear">{data => {
        if (section === 'reasons') return <Reasons reasons={data.reasons} role={role}/>;
        if (section === 'gallery') return <Album frames={data.gallery} role={role}/>;
        return <Gifts gifts={data.gifts} role={role}/>;
      }}</PrivateFile>}
  </Dialog>;
}
