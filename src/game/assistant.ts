// The yard assistant. Two ways to answer a question about the site on screen:
//  - reply(): built in, instant, works everywhere. It recognises what the question is about and
//    reads the answer straight out of the site data.
//  - brief(): the same data as a compact summary, for when Claude is asked instead.
// Answers name things by id (TRK-2016, FL-02, Bay 2, #SHP-78015) so the panel can turn them into links.

import { needsBay, bestBay, waitOnSite } from '@/sim/engine';
import { insights } from '@/sim/insights';
import { condition, serviceDue } from '@/sim/fleet';
import { dayPlan, forecast } from '@/sim/calendar';
import { customerName } from '@/sim/accounts';
import { isCold, coldLeft, COLD_LIMIT } from '@/sim/goods';
import { CARRIERS } from '@/sim/data';
import { siteKpis, shipState, bayState, forkliftState, arrivals, effects, hhmm, mins, num, openBays, bayFree, bayNo, INCIDENT_NAMES } from '@/sim/select';
import { chapter, chapterGoals, storyAt, game, levelOf, BADGES, CHAPTERS } from './index';
import { t } from '@/i18n';
import type { Before } from '@/sim/insights';
import type { Bay, Forklift, Shipment, Site, Sku, World } from '@/sim/types';

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const join = (list: string[]): string => list.join(' ');
const waited = (sh: Shipment, now: number): number => Math.round(waitOnSite(sh, now) / 60);

/* ---------- what each kind of question gets ---------- */

function summary(site: Site, now: number): string {
  const k = siteKpis(site, now);
  const fx = effects(site, now).map((e) => e.label);
  return join([
    t('{site} at {time}: {a} of {b} bays busy, {n} trucks on site and {m} due within half an hour.', { site: site.name, time: hhmm(now), a: k.baysBusy, b: k.bays, n: k.trucks, m: k.arriving }),
    t('{a} of {b} forklifts are working. Stock is {p} full.', { a: k.flWorking, b: k.forklifts, p: pct(k.fill) }),
    t('On-time delivery over 30 days is {p}.', { p: `${(k.otd * 100).toFixed(1)}%` }),
    fx.length ? t('In force now: {list}.', { list: fx.join(t(', ')) }) : '',
    season(site),
    site.accounts.length ? t('Signed customers: {list}.', { list: site.accounts.map((a) => customerName(a.customer)).join(t(', ')) }) : '',
  ].filter(Boolean));
}
// Today's season, and the next one coming, in a sentence.
function season(site: Site): string {
  const [today, ...ahead] = forecast(site.calendar, site.day, 5);
  const next = ahead.find((d) => d.id && d.id !== today.id);
  return [today.id ? t('Today is {season}: {tip}', { season: t(today.name ?? ''), tip: t(today.tip ?? '') }) : '',
    next ? t('{season} starts on day {n}.', { season: t(next.name ?? ''), n: next.day }) : ''].filter(Boolean).join(' ');
}

function waiting(site: Site, now: number): string {
  const list = needsBay(site, now);
  const here = list.filter((s) => s.truckId).sort((a, b) => waited(b, now) - waited(a, now));
  const free = openBays(site).filter((b) => bayFree(site, b, now));
  if (!list.length) return t('No truck is waiting for a bay. {n} of {m} bays are free.', { n: free.length, m: openBays(site).length });
  const lines: string[] = [];
  if (here.length) {
    const sh = here[0];
    lines.push(t('{truck} has waited longest: {n} min, {job} {p} pallets of {name}.', { truck: sh.truck, n: waited(sh, now), job: sh.dir === 'OUT' ? t('to load') : t('to unload'), p: sh.pallets, name: t(site.skuById[sh.skuId].name) }));
    if (here.length > 1) lines.push(t('Also waiting: {list}.', { list: here.slice(1, 4).map((s) => t('{truck} ({a} min)', { truck: s.truck, a: waited(s, now) })).join(t(', ')) }));
  }
  const soon = list.filter((s) => !s.truckId);
  if (soon.length) lines.push(t('Needing a bay soon: {list}.', { list: soon.slice(0, 3).map((s) => s.truck).join(t(', ')) }));
  if (free.length && list[0]) {
    const best = bestBay(site, list[0], now);
    if (best) lines.push(t('Bay {n} is the shortest run for {truck}.', { n: best.n, truck: list[0].truck }));
  } else if (!free.length) lines.push(t('Every bay is taken right now.'));
  return join(lines);
}

function stock(site: Site): string {
  const low = site.skus.filter((s) => s.pallets <= s.low);
  const total = site.skus.reduce((n, s) => n + s.pallets, 0), cap = site.skus.reduce((n, s) => n + s.capacity, 0);
  const lines = [t('{n} of {m} pallet positions are filled ({p}).', { n: num(total), m: num(cap), p: pct(total / cap) })];
  if (!low.length) lines.push(t('Nothing is below its reorder point.'));
  for (const s of low) lines.push(t('{name} is low: {n} pallets against a reorder point of {r}, with {i} on the way in.', { name: t(s.name), n: s.pallets, r: s.low, i: s.inbound }));
  const tight = site.skus.filter((s) => s.pallets > s.low && s.pallets - s.reserved <= s.low);
  for (const s of tight) lines.push(t('{name} will drop below its reorder point once promised orders are picked.', { name: t(s.name) }));
  return join(lines);
}

function sku(s: Sku): string {
  return join([
    t('{name}: {n} pallets ({u} units) at {where}, {p} of its space.', { name: t(s.name), n: s.pallets, u: num(s.pallets * s.unitsPer), where: t(s.location), p: pct(s.pallets / s.capacity) }),
    t('{r} pallets are promised to outbound orders and {i} are inbound.', { r: s.reserved, i: s.inbound }),
    s.pallets <= s.low ? t('That is at or below the reorder point of {n}.', { n: s.low }) : t('The reorder point is {n}.', { n: s.low }),
  ]);
}

function bays(site: Site, now: number): string {
  const lines = openBays(site).map((b) => {
    const st = bayState(site, b, now);
    const sh = b.shipmentId ? site.shipById.get(b.shipmentId) : null;
    return sh ? t('Bay {n}: {label}{a}, {truck}.', { n: b.n, label: st.label, a: st.n ? ` ${st.k}/${st.n}` : '', truck: sh.truck }) : t('Bay {n}: {label}.', { n: b.n, label: st.label });
  });
  const free = openBays(site).filter((b) => bayFree(site, b, now)).length;
  return join([t('{n} of {m} bays are free.', { n: free, m: openBays(site).length }), ...lines]);
}

function bay(site: Site, b: Bay, now: number): string {
  const st = bayState(site, b, now);
  const sh = b.shipmentId ? site.shipById.get(b.shipmentId) : null;
  if (!sh) return t('Bay {n}: {state}. It has served {m} shipments today.', { n: b.n, state: st.label, m: b.served });
  const crew = site.forklifts.filter((f) => f.task?.bayId === b.id).map((f) => f.id);
  return join([
    t('Bay {n}: {state}, {truck} with #{id} ({p} pallets of {name}).', { n: b.n, state: `${st.label}${st.n ? ` ${st.k}/${st.n}` : ''}`, truck: sh.truck, id: sh.id, p: sh.pallets, name: t(site.skuById[sh.skuId].name) }),
    crew.length ? t('Working it: {list}.', { list: crew.join(t(', ')) }) : t('No forklift is on it this minute.'),
  ]);
}

function fleet(site: Site): string {
  const lines = site.forklifts.map((f) => `${f.id}: ${forkliftState(site, f).label}, ${Math.round(f.battery)}%.`);
  const lowest = [...site.forklifts].sort((a, b) => a.battery - b.battery)[0];
  const due = site.forklifts.filter(serviceDue);
  return join([...lines, lowest.battery < 35 ? t('{id} has the lowest battery and will go to charge below 20%.', { id: lowest.id }) : '',
    due.length ? t('Due for a service: {list}.', { list: due.map((f) => f.id).join(t(', ')) }) : '']);
}

function forklift(site: Site, f: Forklift, now: number): string {
  return join([
    t('{id}: {state}. Battery {p}%.', { id: f.id, state: forkliftState(site, f).label, p: Math.round(f.battery) }),
    f.downUntil ? t('Back in service in {n} min.', { n: mins(f.downUntil - now) }) : '',
    f.pin ? t('It has been sent to bay {n}.', { n: bayNo(f.pin) }) : '',
    f.serviceUntil ? t('Being serviced: back in {n} min, as good as new.', { n: mins(f.serviceUntil - now) }) : serviceDue(f) ? t('Condition {n}%: it is due for a service.', { n: condition(f) }) : t('Condition {n}%.', { n: condition(f) }),
    t('It has moved {n} pallets over {km} km today.', { n: f.moved ?? f.trips, km: (f.dist / 1000).toFixed(1) }),
  ].filter(Boolean));
}

function shipment(site: Site, sh: Shipment, now: number): string {
  const st = shipState(site, sh, now);
  const b = sh.bayId ? site.bayById[sh.bayId] : null;
  return join([
    t('#{id} on {truck}: {state}, {note}.', { id: sh.id, truck: sh.truck, state: st.label, note: st.note ?? '' }),
    t('{dir} {place}, {p} pallets of {name}.', { dir: sh.dir === 'OUT' ? t('Going to') : t('Coming from'), place: sh.place, p: sh.pallets, name: t(site.skuById[sh.skuId].name) }),
    b && !sh.ev.departed ? t('It is on bay {n}.', { n: b.n }) : '',
    sh.dir === 'OUT' && sh.promised ? t('Promised for {time}.', { time: hhmm(sh.promised) }) : '',
  ].filter(Boolean));
}

function onTime(site: Site, now: number): string {
  const k = siteKpis(site, now), st = site.stats;
  const lateList = site.history.filter((s) => s.onTime === false).slice(0, 3);
  const running = site.shipments.filter((s) => s.late && !s.ev.arrived).slice(0, 3);
  return join([
    t('Today {a} of {b} deliveries arrived on time. Over 30 days it is {p}.', { a: st.onTime, b: st.delivered, p: `${(k.otd * 100).toFixed(1)}%` }),
    lateList.length ? t('Delivered late: {list}.', { list: lateList.map((s) => `#${s.id}`).join(t(', ')) }) : '',
    running.length ? t('Running late on the road: {list}.', { list: running.map((s) => s.truck).join(t(', ')) }) : '',
    game.streak > 1 ? t('Your on-time streak is {n}.', { n: game.streak }) : '',
  ].filter(Boolean));
}

function coming(site: Site, now: number): string {
  const list = arrivals(site).slice(0, 4);
  if (!list.length) return t('No truck is booked to arrive yet.');
  return join([t('Next to arrive:'), ...list.map((s) => `${s.truck} ${s.arriveAt > now ? t('in {n} min', { n: mins(s.arriveAt - now) }) : t('now')} (${s.dir === 'OUT' ? t('to load') : t('to unload')} ${s.pallets}${s.late ? `, ${t('late')}` : ''}).`)]);
}

function bottleneck(site: Site, now: number, before: Before): string {
  const r = insights(site, now, before);
  return join(r.findings.slice(0, 3).map((f) => `${t(f.title)}: ${t(...f.text)}`));
}

function incidents(site: Site, now: number): string {
  const open = site.incidents.filter((i) => i.state === 'open');
  const fx = effects(site, now);
  if (!open.length && !fx.length) return t('Nothing is wrong right now. No incident is open.');
  return join([
    open.length ? t('{n} waiting for your call: {list}.', { n: open.length, list: open.map((i) => t(INCIDENT_NAMES[i.kind])).join(t(', ')) }) : '',
    fx.length ? t('In force now: {list}.', { list: fx.map((e) => e.label).join(t(', ')) }) : '',
  ].filter(Boolean));
}

function advice(site: Site, now: number, before: Before): string {
  const steps: string[] = [];
  const open = site.incidents.filter((i) => i.state === 'open');
  if (open.length) steps.push(t('Answer the open incident first ({kind}); it defaults in {n} min.', { kind: t(INCIDENT_NAMES[open[0].kind]), n: mins(open[0].deadline - now) }));
  const list = needsBay(site, now).filter((s) => s.truckId);
  if (list.length && !site.auto) {
    const best = bestBay(site, list[0], now);
    steps.push(best ? t('Send {truck} to bay {n}: it is the shortest run to its product.', { truck: list[0].truck, n: best.n }) : t('{truck} is waiting but no bay is free; rush the bay closest to finishing.', { truck: list[0].truck }));
  }
  const slow = site.bays.flatMap((b) => {
    const sh = b.shipmentId && b.docked ? site.shipById.get(b.shipmentId) : null;
    const since = sh ? now - (sh.ev.docked ?? now) : 0;
    return sh && since > 14 * 60 ? [{ b, sh, since }] : [];
  })[0];
  if (slow) steps.push(t('Bay {n} has had {truck} for {m} min. Rushing it or sending a forklift there would help.', { n: slow.b.n, truck: slow.sh.truck, m: mins(slow.since) }));
  const warm = site.shipments.filter((s) => s.cls === 'chilled' && (s.warm ?? 0) > 0 && !s.spoiled && s.bayId && !isCold(site, site.bayById[s.bayId]) && coldLeft(s) < 0.5).sort((a, b) => coldLeft(a) - coldLeft(b))[0];
  if (warm?.bayId) steps.push(t('The chilled load at bay {n} has {m} min left in the open. Rush that bay or send a forklift to it.', { n: site.bayById[warm.bayId].n, m: mins(coldLeft(warm) * COLD_LIMIT) }));
  const due = site.forklifts.filter(serviceDue).sort((a, b) => b.wear - a.wear)[0];
  if (due) steps.push(t('{id} is down to {n}% condition. Book a service while the yard is quiet, before it breaks down by itself.', { id: due.id, n: condition(due) }));
  const r = insights(site, now, before);
  const f = r.findings.find((x) => x.lab);
  if (f) steps.push(`${t(f.title)}: ${t(...f.text)} ${t('The What-if lab can test a fix.')}`);
  if (!steps.length) steps.push(site.auto ? t('The yard is running itself well. Switch autopilot off if you want to earn full XP.') : t('Nothing needs you this minute. Keep an eye on the dispatch list.'));
  // the story's open chapter is always something to work towards
  const ch = game.run ? null : chapter();
  const todo = ch ? chapterGoals(ch).filter((g) => !g.done) : [];
  if (ch && todo.length) steps.push(t('For the story (“{title}”): {list}.', { title: t(ch.title), list: todo.map((g) => (g.n > 1 ? `${g.text} (${g.v}/${g.n})` : g.text)).join('; ') }));
  return join(steps);
}

function network(world: World, now: number): string {
  return join(world.sites.map((s) => {
    const k = siteKpis(s, now);
    return t('{site}: {a}/{b} bays busy, {n} trucks on site, {p} on time today.', { site: s.name, a: k.baysBusy, b: k.bays, n: k.trucks, p: s.stats.delivered ? pct(s.stats.onTime / s.stats.delivered) : '–' });
  }));
}

function career(): string {
  const lv = levelOf(game.xp);
  return join([
    t('You are level {n} with {xp} XP and {c} coins. Trucks turned: {t}. Best on-time streak: {s}.', { n: lv.level, xp: num(game.xp), c: num(game.coins), t: game.counters.trucks, s: game.best }),
    t('Story: chapter {a} of {b}. Badges: {c} of {d}.', { a: Math.min(storyAt() + 1, CHAPTERS.length), b: CHAPTERS.length, c: BADGES.filter((x) => game.badges[x.id]).length, d: BADGES.length }),
  ]);
}

const HELP = 'I can tell you about trucks waiting, bays, forklifts, stock, late deliveries, what is coming next, what is holding the yard back, and what to do next. You can also name a truck, shipment, forklift, bay or product.';

/* ---------- working out what a question is about ---------- */

/** What a question is asked about. */
interface Asked { world: World; site: Site; now: number; before: Before }
const TOPICS: [about: RegExp, answer: (c: Asked) => string][] = [
  [/help|what can you|what do you|مساعد|ماذا تستطيع|ماذا يمكنك/, () => t(HELP)],
  [/should i|what next|what now|recommend|advice|advise|suggest|priorit|ماذا افعل|ما العمل|نصيح|اقترح|اولوي/, (c) => advice(c.site, c.now, c.before)],
  [/bottleneck|holding|slow|limit|why|efficien|capacity|اختناق|بطي|لماذا|السبب|يعط|يؤخر|يوخر/, (c) => bottleneck(c.site, c.now, c.before)],
  [/wait|queue|longest|holding bay|needs? a bay|انتظ|طابور/, (c) => waiting(c.site, c.now)],
  [/incident|problem|wrong|rain|weather|broke|jam|damage|rush order|حادث|حوادث|مشكل|مطر|عطل|طارئ|طوارئ/, (c) => incidents(c.site, c.now)],
  [/late|delay|on.?time|otd|deliver|promis|streak|تاخ|متاخ|تسليم|الوقت|سلسل/, (c) => onTime(c.site, c.now)],
  [/arriv|next truck|coming|due|inbound|expected|schedule|قادم|وصول|يصل|تصل|التالي|القادمة/, (c) => coming(c.site, c.now)],
  [/stock|inventory|low|reorder|pallet|units|product|مخزون|منخفض|بضاع|منتج|منص|اصناف|صنف/, (c) => stock(c.site)],
  [/forklift|battery|charg|fleet|رافع|بطاري|شحن(?![ةا])/, (c) => fleet(c.site)],
  [/bay|dock|door|رصيف|ارصفه|ارصفة|باب/, (c) => bays(c.site, c.now)],
  [/site|network|compare|other warehouse|riverside|northgate|harbor|مواقع|مستودعات|قارن|الشبكة/, (c) => network(c.world, c.now)],
  [/level|xp|coin|score|badge|career|مستوى|مستواي|عملات|نقاط|شارة|وسام|اوسمة/, () => career()],
  [/status|summary|overview|how.*(going|doing|things)|busy|truck|الوضع|ملخص|شاحن|الحال/, (c) => summary(c.site, c.now)],
];

// Answer a question about `site`. Returns plain text.
// Lower case, Western digits, and Arabic without its marks, so one spelling of a keyword is enough.
const plain = (s: string): string => s.toLowerCase()
  .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[\u064B-\u0652\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا');

export function reply(question: string, world: World, site: Site, before: Before = null): string {
  const q = plain(question);
  const now = world.t;
  const ctx: Asked = { world, site, now, before };
  // something named outright wins over any topic
  const trk = q.match(/(?:trk[-\s]?|شاحنة\s*)(\d{3,5})/);
  const shp = q.match(/(?:shp[-\s]?|#|شحنة\s*)(\d{4,6})/);
  if (trk || shp) {
    const all = [...site.shipments, ...site.history];
    const sh = all.find((s) => (trk && s.truck === `TRK-${trk[1]}`) || (shp && s.id === `SHP-${shp[1]}`));
    return sh ? shipment(site, sh, now) : t('I cannot find that truck or shipment at {site}. It may be at another site or too long ago.', { site: site.name });
  }
  const fl = q.match(/(?:fl[-\s]?|رافعة\s*)0?(\d)(?!\d)/);
  if (fl) {
    const f = site.forklifts.find((x) => x.idx === Number(fl[1]) - 1);
    return f ? forklift(site, f, now) : t('{site} has no forklift with that number.', { site: site.name });
  }
  const bn = q.match(/(?:bay|dock|رصيف)\s*(\d)/);
  if (bn) {
    const b = site.bays.find((x) => x.n === Number(bn[1]) && !x.locked);
    return b ? bay(site, b, now) : t('{site} has no working bay with that number.', { site: site.name });
  }
  const words = (name: string): string[] => plain(name).split(/[\s()]+/).filter((w) => w.length > 4);
  const named = site.skus.find((s) => [s.name, t(s.name)].some((name) => q.includes(plain(name)) || words(name).some((w) => q.includes(w))));
  if (named) return sku(named);
  for (const [re, fn] of TOPICS) if (re.test(q)) return fn(ctx);
  return `${summary(site, now)} ${t(HELP)}`;
}

/* ---------- the same data, packed for Claude ---------- */

export function brief(world: World, site: Site, before: Before = null): Record<string, unknown> {
  const now = world.t;
  const k = siteKpis(site, now);
  const r = insights(site, now, before);
  const ship = (s: Shipment): Record<string, unknown> => ({ id: s.id, truck: s.truck, dir: s.dir === 'OUT' ? 'outbound' : 'inbound', status: shipState(site, s, now).label, note: shipState(site, s, now).note, product: site.skuById[s.skuId].name, pallets: s.pallets, place: s.place, bay: s.bayId ? t('Bay {n}', { n: site.bayById[s.bayId].n }) : null, dueOnSite: hhmm(s.arriveAt), promised: s.promised ? hhmm(s.promised) : undefined, runningLate: s.late || undefined, rushOrder: s.vip || undefined });
  return {
    app: 'Warehouse Jobz Ops (simulated warehouse yard)',
    time: hhmm(now), site: { id: site.id, name: site.name, address: site.address }, dispatch: site.auto ? 'autopilot gives trucks their bays; incidents wait for the player' : 'manual: the player gives every truck its bay',
    kpis: { stockPallets: k.pallets, palletCapacity: k.cap, trucksOnSite: k.trucks, dueWithin30Min: k.arriving, baysBusy: k.baysBusy, baysOpen: k.bays, onTime30Days: `${(k.otd * 100).toFixed(1)}%`, deliveredToday: site.stats.delivered, onTimeToday: site.stats.onTime, outboundTrucksToday: k.outTrucks, palletsPutAwayToday: k.putaways },
    bays: openBays(site).map((b) => { const st = bayState(site, b, now); const sh = b.shipmentId ? site.shipById.get(b.shipmentId) : null; return { bay: t('Bay {n}', { n: b.n }), state: st.label, progress: st.n ? `${st.k}/${st.n}` : undefined, truck: sh?.truck, shipment: sh?.id }; }),
    waitingForBay: needsBay(site, now).map((s) => ({ truck: s.truck, shipment: s.id, onSite: !!s.truckId, waitedMin: waited(s, now), bestBay: bestBay(site, s, now)?.n ?? null })),
    forklifts: site.forklifts.map((f) => ({ id: f.id, state: forkliftState(site, f).label, battery: Math.round(f.battery), conditionPct: condition(f), serviceDue: serviceDue(f) || undefined, sentToBay: f.pin ? site.bayById[f.pin]?.n : undefined, palletsMovedToday: f.moved ?? f.trips })),
    inventory: site.skus.map((s) => ({ product: s.name, location: s.location, beingMoved: s.moveUntil > now || undefined, pallets: s.pallets, capacity: s.capacity, reorderPoint: s.low, promisedOut: s.reserved, inbound: s.inbound, low: s.pallets <= s.low || undefined })),
    shipments: site.shipments.slice(0, 14).map(ship),
    recentlyFinished: site.history.slice(0, 6).map((s) => ({ id: s.id, truck: s.truck, dir: s.dir === 'OUT' ? 'outbound' : 'inbound', onTime: s.onTime ?? undefined, turnaroundMin: s.ev.departed && s.ev.arrived ? Math.round((s.ev.departed - s.ev.arrived) / 60) : undefined })),
    incidents: site.incidents.filter((i) => i.state !== 'done').map((i) => ({ kind: INCIDENT_NAMES[i.kind], state: i.state === 'open' ? 'waiting for a decision' : 'in force', minutesLeft: mins(Math.max(i.deadline, i.until) - now) })),
    conditions: effects(site, now).map((e) => e.label),
    lastHours: { hours: r.hours, forkliftsBusy: pct(r.flBusy), baysInUse: pct(r.bayOcc), trucksTurned: r.turns.n, avgTurnaroundMin: Math.round(r.turns.avg), avgWaitForBayMin: Math.round(r.turns.wait), findings: r.findings.map((f) => `${f.title}: ${t(...f.text)}`) },
    otherSites: world.sites.filter((s) => s !== site).map((s) => { const o = siteKpis(s, now); return { id: s.id, name: s.name, baysBusy: `${o.baysBusy}/${o.bays}`, trucksOnSite: o.trucks, lowStockProducts: o.low }; }),
    calendar: { day: site.day, today: dayPlan(site.calendar, site.day).id ?? 'ordinary day', ahead: forecast(site.calendar, site.day + 1, 4).map((d) => ({ day: d.day, season: d.id ?? 'ordinary', trucksVsOrdinary: `${Math.round((d.mul - 1) * 100)}%` })) },
    customers: site.accounts.map((a) => ({ name: customerName(a.customer), goods: a.cls ?? 'ordinary', loadsPerDay: a.perDay, onTime: a.onTime, late: a.late, missed: a.missed, payPerOnTimeLoad: a.pay, penaltyPerLateLoad: a.penalty })),
    offersToday: site.offers.map((o) => ({ name: customerName(o.customer), goods: o.cls ?? 'ordinary', loadsPerDay: o.perDay, days: o.days, pay: o.pay, penalty: o.penalty, bonus: o.bonus })),
    hauliers: CARRIERS.map((c, i) => ({ name: c.name, standingOutOf100: Math.round(site.rep[i]) })),
    player: { level: levelOf(game.xp).level, coins: game.coins, onTimeStreak: game.streak },
  };
}

// Standing instructions for Claude, sent as the first turn of every call.
export const RULES = [
  'You are the assistant built into Warehouse Jobz Ops, a 3D warehouse yard dashboard that runs a live simulation. A dispatcher is asking you about the yard.',
  'Each question comes with the current yard data as JSON. Answer only from that data; if it does not hold the answer, say so plainly. Do not invent trucks, times or numbers.',
  'Be brief: at most about 70 words, plain sentences, no Markdown, no lists unless asked. Lead with the answer.',
  'Refer to things exactly by their ids as written in the data (TRK-2016, #SHP-78015, FL-02, Bay 2) so the page can link them.',
  'If the dispatcher asks what to do, give the one or two most useful actions available in the app: assign a waiting truck to a bay, rush a bay, send a forklift to a bay, answer an incident, have a forklift serviced before it breaks down, swap a busy product into a storage area nearer the bays, sign a customer in Plan, buy an upgrade, or test a change in the What-if lab.',
  'Reply in the language the question is written in.',
].join('\n');
