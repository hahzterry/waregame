// Top bar: brand, search, site switcher, live clock with speed control, autopilot switch, alerts, player level.

import { useEffect, useRef, useState } from 'react';
import { world, useUI, useTick } from '@/state/store';
import { ltr, t } from '@/i18n';
import { siteKpis, alerts, search, hhmm } from '@/sim/select';
import { Icon, Logo, PauseGlyph, PlayGlyph } from './icons';
import { ModeSwitch, PlayerChip } from './Game';
import { usePopover } from './hooks';
import type { Sel } from '@/sim/types';
import type { Hit, Kpis } from '@/sim/select';

const pick = (siteIdx: number, sel: Sel | null): void => {
  const ui = useUI.getState();
  ui.setSite(siteIdx);
  ui.select(sel);
};

function Search() {
  const [q, setQ] = useState('');
  const [open, setOpen, ref] = usePopover();
  const input = useRef<HTMLInputElement>(null);
  const results = open ? search(world, q) : [];
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || document.querySelector('[aria-modal="true"]')) return;
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const choose = (r: Hit): void => { pick(r.siteIdx, r.sel); setQ(''); setOpen(false); input.current?.blur(); };
  return (
    <div className="search" ref={ref}
      onKeyDown={(e) => { if (e.key === 'Tab') requestAnimationFrame(() => { if (!ref.current?.contains(document.activeElement)) setOpen(false); }); }}>
      <Icon name="search" size={17} />
      <input id="search" ref={input} type="search" autoComplete="off" value={q}
        placeholder={t('Search sites, trucks, forklifts, pallets, shipments...')} aria-label={t('Search')}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) choose(results[0]); }} />
      <kbd>/</kbd>
      {open && q.trim() && (
        <div className="pop pop--search" role="listbox">
          {results.length ? results.map((r) => (
            <button key={`${r.siteIdx}${r.kind}${r.title}`} type="button" className="pop__row" role="option" aria-selected="false" onClick={() => choose(r)}>
              <span className="pop__kind">{t(r.kind)}</span>
              <span className="pop__text"><b>{r.title}</b><small>{r.sub}</small></span>
            </button>
          )) : <p className="pop__empty">{t('Nothing matches “{q}”. Try a truck or shipment number, a product or a site.', { q: q.trim() })}</p>}
        </div>
      )}
    </div>
  );
}

function SiteSwitch() {
  useTick();
  const siteIdx = useUI((s) => s.siteIdx);
  const [open, setOpen, ref] = usePopover();
  const site = world.sites[siteIdx];
  const k = siteKpis(site, world.t);
  const line = (kp: Kpis): string => t('{p}% full · {a}/{b} docked', { p: Math.round(kp.fill * 100), a: kp.docked, b: kp.bays });
  return (
    <div className="site" ref={ref}>
      <button type="button" className="site__main" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="site__code">{site.id}</span>
        <span className="site__text"><b>{site.name}</b><small>{line(k)}</small></span>
      </button>
      <button type="button" className="site__btn" aria-label={t('Next site')} title={t('Next site')}
        onClick={() => useUI.getState().setSite((siteIdx + 1) % world.sites.length)}><Icon name="chevR" size={16} /></button>
      <button type="button" className="site__btn site__btn--menu" aria-label={t('All sites')} title={t('All sites')} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevD" size={16} /></button>
      {open && (
        <div className="pop pop--site" role="listbox">
          {world.sites.map((s, i) => (
            <button key={s.id} type="button" className="pop__row" role="option" aria-selected={i === siteIdx}
              onClick={() => { useUI.getState().setSite(i); setOpen(false); }}>
              <span className="site__code">{s.id}</span>
              <span className="pop__text"><b>{s.name}</b><small>{line(siteKpis(s, world.t))}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// The speeds the button steps through.
const NEXT_SPEED: Record<number, number> = { 1: 2, 2: 4, 4: 1 };

function Live() {
  useTick();
  const speed = useUI((s) => s.speed);
  const replay = useUI((s) => s.replay) != null;
  const last = useRef(1);
  if (speed) last.current = speed;
  const setSpeed = useUI.getState().setSpeed;
  return (
    <div className={`live${speed ? '' : ' live--paused'}${replay ? ' live--replay' : ''}`}>
      <i className="live__dot" />
      <span className="live__label">{replay ? t('Replay') : speed ? t('Live') : t('Paused')}</span>
      <b className="num">{hhmm(world.t)}</b>
      <span className="live__sep" />
      <button type="button" className="live__btn" aria-label={speed ? t('Pause') : t('Resume')} title={speed ? t('Pause') : t('Resume')}
        onClick={() => setSpeed(speed ? 0 : last.current)}>{speed ? <PauseGlyph /> : <PlayGlyph />}</button>
      <button type="button" className="live__btn live__btn--speed" title={t('Simulation speed')} aria-label={t('Speed {n}×, change', { n: last.current })}
        onClick={() => setSpeed(NEXT_SPEED[last.current] ?? 1)}>{ltr(`${last.current}×`)}</button>
    </div>
  );
}

function Alerts() {
  useTick();
  const siteIdx = useUI((s) => s.siteIdx);
  const [open, setOpen, ref] = usePopover();
  const list = alerts(world.sites[siteIdx], world.t);
  return (
    <div className="alerts" ref={ref}>
      <button type="button" className="iconbtn" aria-label={t('Alerts, {n} open', { n: list.length })} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bell" size={19} />
        {list.length > 0 && <i className="alerts__dot" />}
      </button>
      {open && (
        <div className="pop pop--alerts">
          <p className="pop__title">{t('Alerts at {site}', { site: world.sites[siteIdx].name })}</p>
          {list.length ? list.map((a) => (
            <button key={a.key} type="button" className="pop__row" onClick={() => { useUI.getState().select(a.sel); setOpen(false); }}>
              <i className={`dot dot--${a.tone}`} />
              <span className="pop__text"><b>{a.title}</b><small>{a.text}</small></span>
            </button>
          )) : <p className="pop__empty">{t('Nothing needs attention right now.')}</p>}
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  return (
    <header className="topbar">
      <div className="brand"><Logo /><h1>Warehouse Jobz Ops</h1></div>
      <Search />
      <div className="topbar__right">
        <SiteSwitch />
        <Live />
        <ModeSwitch />
        <Alerts />
        <PlayerChip />
      </div>
    </header>
  );
}
