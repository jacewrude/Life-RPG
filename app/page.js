"use client";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";

// ═══════════════════════════════════════════════════════════════════════════
//  THE RULES  (no screens in here, just the maths, so it can be tested alone)
//
//  One idea runs everything: the save stores only what YOU did — habits,
//  the days you logged them, training sessions, pauses. Everything else
//  (building XP, levels, the villagers, who is sick, who moved in) is
//  worked out fresh from that every time the app opens. Nothing derived is
//  ever stored, so nothing derived can ever get out of step or be counted
//  twice.
// ═══════════════════════════════════════════════════════════════════════════

// ── DAYS ───────────────────────────────────────────────────────────────────
// A day ends at your day-start hour, not at midnight. Log at 1am with a 2am
// start and it lands on the day you mean.
const DEFAULT_DAY_START = 2;

function pad2(n) { return String(n).padStart(2, "0"); }
function keyOf(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }

function todayKey(dayStart, now) {
  const d = now ? new Date(now) : new Date();
  d.setHours(d.getHours() - (Number.isFinite(dayStart) ? dayStart : DEFAULT_DAY_START));
  return keyOf(d);
}
function addDays(dk, n) {
  const [y, m, d] = dk.split("-").map(Number);
  return keyOf(new Date(y, m - 1, d + n));
}
function dayOfWeek(dk) {
  const [y, m, d] = dk.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
}
function daysBetween(a, b) {           // b - a, in whole days
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
function weekStart(dk) {               // Monday
  return addDays(dk, -((dayOfWeek(dk) + 6) % 7));
}
const MONTHS = ["January","February","March","April","May","June","July",
  "August","September","October","November","December"];
const DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
function prettyDay(dk) {
  const [, m, d] = dk.split("-").map(Number);
  return `${DOW[dayOfWeek(dk)]} ${MONTHS[m - 1].slice(0, 3)} ${d}`;
}
const isDayKey = (k) => typeof k === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k);

// ── THE BUILDINGS ──────────────────────────────────────────────────────────
// Seven, fixed. Six look after one need each; the Town Hall decides how many
// villagers have a home. "art" is the list of file names to try, newest art
// first, then the older art as a stand-in until the new pictures exist.
const BUILDINGS = [
  { id:"hall",    name:"Town Hall",  need:null,      art:["hall","tower"],    color:"#e0b25a",
    blurb:"More villagers can live here as it grows. Every habit's XP counts toward it." },
  { id:"ramen",   name:"Ramen Shop", need:"fed",     art:["ramen"],           color:"#e2622a",
    blurb:"Food. Eating well, cooking, water." },
  { id:"inn",     name:"Inn",        need:"rested",  art:["inn"],             color:"#d9a066",
    blurb:"Rest. Sleep, winding down, days off done right." },
  { id:"clinic",  name:"Clinic",     need:"healthy", art:["clinic"],          color:"#6cc49a",
    blurb:"Health. Vitamins, stretching, doctor stuff. Heals the sick." },
  { id:"dojo",    name:"Dojo",       need:"fit",     art:["dojo"],            color:"#d95a4a",
    blurb:"Fitness. Lifting, running, anything physical." },
  { id:"library", name:"Library",    need:"learning",art:["library","academy"],color:"#8fa8e0",
    blurb:"Learning. Reading, study, practising a skill." },
  { id:"bath",    name:"Bathhouse",  need:"fun",     art:["bathhouse"],       color:"#5ec2c9",
    blurb:"Fun. Hobbies, friends, things that recharge you." },
];
const BUILDING_IDS = BUILDINGS.map(b => b.id);
const buildingById = (id) => BUILDINGS.find(b => b.id === id) || BUILDINGS[0];

const NEEDS = [
  { id:"fed",      name:"Fed",      home:"ramen"   },
  { id:"rested",   name:"Rested",   home:"inn"     },
  { id:"healthy",  name:"Healthy",  home:"clinic"  },
  { id:"fit",      name:"Fit",      home:"dojo"    },
  { id:"learning", name:"Learning", home:"library" },
  { id:"fun",      name:"Fun",      home:"bath"    },
];

// ── THE NUMBERS ────────────────────────────────────────────────────────────
// Every tunable number lives here, in one place.
const EFFORT_NAMES = ["", "Easy", "Light", "Solid", "Hard", "Brutal"];
const xpFor = (effort) => 2 * Math.max(1, Math.min(5, Math.round(Number(effort)) || 3));

const BUILD_XP = [0, 60, 200, 500, 1000];      // a building's level, from its XP
const HALL_XP  = [0, 150, 500, 1200, 2500];    // Town Hall, from ALL XP
const SERVES   = [2, 4, 6, 9, 12];             // villagers served a night, by level
const RESTORE  = [15, 20, 25, 30, 40];         // how much each one gains
const HOMES    = [3, 5, 8, 11, 15];            // homes, by Town Hall level

const NEED_DECAY   = 7;      // every need falls this much every night
const HUNGRY_HIT   = 8;      // extra Health lost for each of Fed / Rested under 30
const SICK_HIT     = 25;     // happiness lost while sick
const SELF_HEAL    = 0.25;   // nightly chance to recover with no Clinic
const START_POP    = 3;
const START_NEED   = 70;

// Getting sick: a rule with a dice roll. The lower your Health, the worse
// the odds, every night.
function sickChance(health) {
  if (health < 15) return 0.60;
  if (health < 30) return 0.45;
  if (health < 50) return 0.33;
  return 0;
}
// Moving in and out, by village happiness.  every = one villager every N days.
function moveRule(happy) {
  if (happy >= 80) return { dir: +1, every: 3 };
  if (happy >= 40) return { dir: 0,  every: 0 };
  if (happy >= 30) return { dir: -1, every: 3 };
  if (happy >= 20) return { dir: -1, every: 2 };
  return { dir: -1, every: 1 };
}

function levelFrom(xp, table) {
  let lv = 1;
  for (let i = 0; i < table.length; i++) if (xp >= table[i]) lv = i + 1;
  return lv;
}
function band(xp, table) {
  const lv = levelFrom(xp, table);
  const from = table[lv - 1], to = lv < table.length ? table[lv] : null;
  return { lv, xp, from, to, need: to == null ? 0 : to - xp,
    pct: to == null ? 100 : Math.max(0, Math.min(100, ((xp - from) / (to - from)) * 100)) };
}

// ── HABITS ─────────────────────────────────────────────────────────────────
function getReps(t, dk) {
  const v = t && t.completions && t.completions[dk];
  return v === true ? 1 : (Number(v) || 0);
}
const targetOf = (t) => Math.max(1, Number(t.targetReps) || 1);
const isWeekly = (t) => t && t.freq === "weekly";
const weeklyTarget = (t) => Math.max(1, Math.min(7, Number(t.weeklyTarget) || 1));

// When a habit began counting. Days before this never count as missed.
function bornOn(t) {
  if (isDayKey(t.startDate)) return t.startDate;
  if (typeof t.createdAt === "string" && isDayKey(t.createdAt.slice(0, 10))) return t.createdAt.slice(0, 10);
  const ks = Object.keys(t.completions || {}).filter(isDayKey).sort();
  return ks[0] || null;
}
function isDueOn(t, dk) {
  if (!t || t.archived || isWeekly(t)) return false;
  const born = bornOn(t);
  if (born && dk < born) return false;
  const days = Array.isArray(t.days) && t.days.length ? t.days : [0,1,2,3,4,5,6];
  return days.includes(dayOfWeek(dk));
}
// "Done" for a forbidden habit means you left it alone.
function isDoneOn(t, dk) {
  if (t.vice) return getReps(t, dk) === 0;
  return getReps(t, dk) >= targetOf(t);
}
function weekReps(t, dk) {
  const ws = weekStart(dk);
  let n = 0;
  for (let i = 0; i < 7; i++) n += getReps(t, addDays(ws, i));
  return n;
}

// Old saves graded habits 1-10. Effort is 1-5. Each habit also needs a
// building; old ones are placed by name first, then by their old building.
const OLD_TYPE_HOME = { tower:"hall", dojo:"dojo", grounds:"dojo", barracks:"dojo",
  academy:"library", library:"library", hospital:"clinic", onsen:"bath", spring:"bath",
  ramen:"ramen", shrine:"inn", compound:"bath" };
const NAME_HOME = [
  [/sleep|bed\b|nap|wind ?down|no phone|screen/i, "inn"],
  [/eat|meal|cook|food|water|protein|breakfast|lunch|dinner|diet/i, "ramen"],
  [/vitamin|supplement|stretch|floss|teeth|doctor|meds|skin|hygiene/i, "clinic"],
  [/gym|lift|weight|workout|train|run|cardio|exercise|push|squat|walk|steps|yoga/i, "dojo"],
  [/read|book|study|learn|course|class|language|practi[cs]e|code|write/i, "library"],
  [/friend|family|call|game|music|guitar|draw|hobby|fun|date/i, "bath"],
];
function guessHome(t, oldVillage) {
  for (const [re, id] of NAME_HOME) if (re.test(t.name || "")) return id;
  const b = (oldVillage || []).find(v => v && v.id === t.buildingId);
  if (b && OLD_TYPE_HOME[b.type]) return OLD_TYPE_HOME[b.type];
  return "hall";
}
function effortFromImportance(imp) {
  const i = Math.max(1, Math.min(10, Math.round(Number(imp)) || 5));
  return Math.ceil(i / 2);
}

// ── OPENING A SAVE ─────────────────────────────────────────────────────────
// Everything already in the save is KEPT as it is, including things this
// version does not use. That is what makes going back to an old version
// safe: nothing it relies on is ever removed. This version only adds an
// "effort" and a "home" to each habit, and its own "town" section.
function openSave(raw, today) {
  const d = (raw && typeof raw === "object") ? raw : {};
  const tasks = (Array.isArray(d.tasks) ? d.tasks : []).filter(t => t && typeof t === "object")
    .map((t, i) => ({
      ...t,
      id: typeof t.id === "string" && t.id ? t.id : `h${i}x${Date.now().toString(36)}`,
      name: typeof t.name === "string" && t.name.trim() ? t.name : "Habit",
      completions: (t.completions && typeof t.completions === "object") ? t.completions : {},
      effort: Number.isFinite(Number(t.effort)) && t.effort >= 1 && t.effort <= 5
        ? Math.round(Number(t.effort)) : effortFromImportance(t.importance),
      home: BUILDING_IDS.includes(t.home) ? t.home : guessHome(t, d.village),
    }));
  const town0 = (d.town && typeof d.town === "object") ? d.town : {};
  const town = {
    ...town0,
    founded: isDayKey(town0.founded) ? town0.founded : today,
    pauses: Array.isArray(town0.pauses)
      ? town0.pauses.filter(p => p && isDayKey(p.from) && isDayKey(p.to)) : [],
    sessions: Array.isArray(town0.sessions) ? town0.sessions.filter(s => s && isDayKey(s.dk)) : [],
  };
  const settings = (d.settings && typeof d.settings === "object") ? d.settings : {};
  return {
    ...d,
    // The server refuses any save without these two, so they always exist.
    categories: Array.isArray(d.categories) && d.categories.length ? d.categories
      : [{ id:"life", name:"Life", value:0, maxValue:36, color:"#f5a524" }],
    tasks,
    town,
    settings,
  };
}
const dayStartOf = (data) => {
  const v = Number(data && data.settings && data.settings.dayStart);
  return Number.isFinite(v) && v >= 0 && v <= 6 ? v : DEFAULT_DAY_START;
};

// ── PAUSE ──────────────────────────────────────────────────────────────────
const PAUSE_MAX = 14, PAUSE_GAP = 2;
function isPausedOn(data, dk) {
  return (data.town.pauses || []).some(p => dk >= p.from && dk <= p.to);
}
function activePause(data, today) {
  return (data.town.pauses || []).find(p => today >= p.from && today <= p.to) || null;
}
// Can a new pause start today? Returns null if yes, or the day it can.
function nextPauseDay(data, today) {
  const ends = (data.town.pauses || []).map(p => p.to).filter(t => t < today).sort();
  const last = ends[ends.length - 1];
  if (!last) return null;
  const ok = addDays(last, PAUSE_GAP + 1);
  return ok > today ? ok : null;
}
function startPause(data, today, days) {
  if (activePause(data, today) || nextPauseDay(data, today)) return data;
  const n = Math.max(1, Math.min(PAUSE_MAX, Math.round(days) || 1));
  return { ...data, town: { ...data.town,
    pauses: [...data.town.pauses, { from: today, to: addDays(today, n - 1) }] } };
}
// Ending early: today still counts as paused (it has started), it just stops
// after tonight.
function endPause(data, today) {
  return { ...data, town: { ...data.town, pauses: data.town.pauses.map(p =>
    (today >= p.from && today <= p.to) ? { ...p, to: today } : p) } };
}

// ── LOGGING ────────────────────────────────────────────────────────────────
function setReps(data, id, dk, n) {
  return { ...data, tasks: data.tasks.map(t => {
    if (t.id !== id) return t;
    const c = { ...t.completions };
    if (n <= 0) delete c[dk]; else c[dk] = n;
    return { ...t, completions: c };
  }) };
}
// One tap. Counts up to the target, then the next tap clears it (so a mis-tap
// is always one more tap away from fixed). Forbidden habits flip.
function tapHabit(data, id, dk) {
  const t = data.tasks.find(x => x.id === id);
  if (!t) return data;
  const r = getReps(t, dk);
  if (t.vice) return setReps(data, id, dk, r > 0 ? 0 : 1);
  if (isWeekly(t)) return setReps(data, id, dk, r + 1 > 7 ? 0 : r + 1);
  return setReps(data, id, dk, r >= targetOf(t) ? 0 : r + 1);
}

// ── XP: worked out from history, never stored ──────────────────────────────
// Walk every day from the first habit to today. A done habit pays its XP to
// its building; a missed one takes the same back (never below zero). A
// training session on a habit pays it once more that day: double XP.
// Paused days cost nothing.
function trainedSet(data) {
  const s = new Set();
  for (const x of data.town.sessions || []) if ((x.sec || 0) >= 60) s.add(x.habit + "|" + x.dk);
  return s;
}
function ledger(data, today) {
  const tasks = data.tasks.filter(t => BUILDING_IDS.includes(t.home));
  let first = today;
  for (const t of tasks) { const b = bornOn(t); if (b && b < first) first = b; }
  if (daysBetween(first, today) > 1500) first = addDays(today, -1500);
  const trained = trainedSet(data);
  const xp = {}; BUILDING_IDS.forEach(id => xp[id] = 0);
  const byDay = {};            // dk -> { levels, hallLv }  (as of the START of that night)
  let earned = 0;
  for (let dk = first; dk <= today; dk = addDays(dk, 1)) {
    const paused = isPausedOn(data, dk);
    const past = dk < today;
    for (const t of tasks) {
      const pay = xpFor(t.effort);
      let delta = 0;
      if (isWeekly(t)) {
        const r = getReps(t, dk);
        if (r > 0) {
          // pay for reps up to the weekly target, counting days in order
          let soFar = 0;
          for (let i = 0; i < 7; i++) { const k = addDays(weekStart(dk), i); if (k >= dk) break; soFar += getReps(t, k); }
          const counted = Math.max(0, Math.min(r, weeklyTarget(t) - soFar));
          delta += counted * pay;
        }
        // Week over (Sunday passed): charge for each rep short.
        if (past && dayOfWeek(dk) === 0 && !paused) {
          const born = bornOn(t);
          if (!born || weekStart(dk) >= weekStart(born)) {
            const short = Math.max(0, weeklyTarget(t) - weekReps(t, dk));
            delta -= short * pay;
          }
        }
      } else if (isDueOn(t, dk)) {
        if (isDoneOn(t, dk)) delta += pay;
        else if (past && !paused) delta -= pay;
      } else if (!t.vice && getReps(t, dk) >= targetOf(t)) {
        delta += pay;          // done on a day off still counts
      }
      if (!t.vice && trained.has(t.id + "|" + dk)) delta += pay;
      if (delta > 0) earned += delta;
      xp[t.home] = Math.max(0, xp[t.home] + delta);
    }
    const total = BUILDING_IDS.reduce((s, id) => s + xp[id], 0);
    const levels = {};
    BUILDING_IDS.forEach(id => levels[id] = levelFrom(xp[id], BUILD_XP));
    byDay[dk] = { levels, hallLv: levelFrom(total, HALL_XP), xp: { ...xp }, total };
  }
  const now = byDay[today];
  return { first, byDay, xp: now.xp, total: now.total, earned,
    levels: now.levels, hallLv: now.hallLv };
}

// ── TONIGHT ────────────────────────────────────────────────────────────────
// How open each building is on a day: the share of its habits due that day
// that you did. null means none were due: a rest day for that building, and
// its need is left alone that night.
function openness(data, buildingId, dk) {
  let due = 0, done = 0;
  for (const t of data.tasks) {
    if (t.home !== buildingId || t.archived) continue;
    if (isWeekly(t)) {
      if (getReps(t, dk) > 0) { due++; done++; }
      continue;
    }
    if (!isDueOn(t, dk)) continue;
    due++;
    if (isDoneOn(t, dk)) done++;
  }
  return due === 0 ? null : done / due;
}
// A building counts toward the village only once it has a habit in it.
function builtSet(data) {
  const s = new Set();
  for (const t of data.tasks) if (!t.archived && BUILDING_IDS.includes(t.home)) s.add(t.home);
  return s;
}

// ── THE VILLAGE ────────────────────────────────────────────────────────────
// Replayed night by night from the day it was founded. The dice are seeded
// by the date and the villager, so the same history always gives the same
// village: open the app twice and nothing re-rolls.
const NAMES = ["Haru","Mei","Ren","Sora","Yui","Kenta","Aiko","Daichi","Hana","Taro",
  "Rin","Kaito","Emi","Sota","Nao","Jiro","Saki","Riku","Yuna","Kei","Mio","Shin",
  "Ami","Toma","Kana","Ryo","Noa","Yuto","Ema","Gen"];

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function roll(seed) {                     // 0..1, the same every time for a seed
  let t = (hashStr(seed) + 0x6D2B79F5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const clamp = (v) => Math.max(0, Math.min(100, v));

function happinessOf(v, built) {
  const needs = NEEDS.filter(n => built.has(n.home));
  const base = needs.length ? needs.reduce((s, n) => s + v.needs[n.id], 0) / needs.length : 60;
  return Math.round(clamp(base - (v.sick ? SICK_HIT : 0)));
}
function villageHappiness(vs, built) {
  if (!vs.length) return 0;
  return Math.round(vs.reduce((s, v) => s + happinessOf(v, built), 0) / vs.length);
}
function newVillager(serial, dk) {
  const needs = {}; NEEDS.forEach(n => needs[n.id] = START_NEED);
  return { id: "v" + serial, name: NAMES[serial % NAMES.length] + (serial >= NAMES.length ? " " + (Math.floor(serial / NAMES.length) + 1) : ""),
    serial, needs, sick: false, since: dk };
}

function simulate(data, today, led) {
  const L = led || ledger(data, today);
  const built = builtSet(data);
  const founded = data.town.founded;
  let serial = 0;
  let vs = [];
  for (let i = 0; i < START_POP; i++) vs.push(newVillager(serial++, founded));
  const events = [];
  const nights = [];             // { dk, happy, pop }
  let moveClock = 0;
  const nightOf = (dk) => {
    const lv = (L.byDay[dk] || L.byDay[today]);
    if (isPausedOn(data, dk)) { nights.push({ dk, happy: villageHappiness(vs, built), pop: vs.length, paused: true }); return; }

    // 1. every need falls (only for buildings that had something due)
    const open = {};
    for (const b of BUILDINGS) if (b.need) open[b.id] = built.has(b.id) ? openness(data, b.id, dk) : null;
    vs = vs.map(v => {
      const needs = { ...v.needs };
      for (const n of NEEDS) {
        if (!built.has(n.home)) continue;
        if (open[n.home] === null) continue;
        needs[n.id] = clamp(needs[n.id] - NEED_DECAY);
      }
      if (built.has("ramen") && needs.fed < 30) needs.healthy = clamp(needs.healthy - HUNGRY_HIT);
      if (built.has("inn") && needs.rested < 30) needs.healthy = clamp(needs.healthy - HUNGRY_HIT);
      return { ...v, needs };
    });

    // 2. each open building serves the villagers who need it most
    for (const b of BUILDINGS) {
      if (!b.need || open[b.id] == null || open[b.id] <= 0) continue;
      const blv = lv.levels[b.id];
      const seats = Math.round(SERVES[blv - 1] * open[b.id]);
      if (seats <= 0) continue;
      const order = [...vs].sort((a, c) =>
        (b.id === "clinic" ? (c.sick - a.sick) : 0) || (a.needs[b.need] - c.needs[b.need]) || (a.serial - c.serial));
      const served = new Set(order.slice(0, seats).map(v => v.id));
      vs = vs.map(v => {
        if (!served.has(v.id)) return v;
        const needs = { ...v.needs, [b.need]: clamp(v.needs[b.need] + RESTORE[blv - 1]) };
        if (b.id === "clinic" && v.sick) {
          events.push({ dk, kind: "healed", name: v.name });
          return { ...v, needs, sick: false };
        }
        return { ...v, needs };
      });
    }

    // 3. sickness: rule plus dice
    vs = vs.map(v => {
      if (v.sick) {
        if (!built.has("clinic") && roll(dk + v.id + "heal") < SELF_HEAL) {
          events.push({ dk, kind: "healed", name: v.name });
          return { ...v, sick: false };
        }
        return v;
      }
      const p = built.has("clinic") || built.has("ramen") || built.has("inn") ? sickChance(v.needs.healthy) : 0;
      if (p > 0 && roll(dk + v.id + "sick") < p) {
        events.push({ dk, kind: "sick", name: v.name });
        return { ...v, sick: true };
      }
      return v;
    });

    // 4. moving in and out
    const happy = villageHappiness(vs, built);
    const homes = HOMES[lv.hallLv - 1];
    if (vs.length > homes) {
      const gone = [...vs].sort((a, c) => happinessOf(a, built) - happinessOf(c, built))[0];
      vs = vs.filter(v => v !== gone);
      events.push({ dk, kind: "left", name: gone.name, why: "not enough homes" });
      moveClock = 0;
    } else {
      const rule = moveRule(happy);
      if (rule.dir === 0) moveClock = 0;
      else {
        moveClock = (moveClock * rule.dir > 0) ? moveClock + rule.dir : rule.dir;
        if (Math.abs(moveClock) >= rule.every) {
          moveClock = 0;
          if (rule.dir > 0 && vs.length < homes) {
            const v = newVillager(serial++, dk);
            vs.push(v);
            events.push({ dk, kind: "arrived", name: v.name });
          } else if (rule.dir < 0 && vs.length > 1) {
            const gone = [...vs].sort((a, c) => happinessOf(a, built) - happinessOf(c, built))[0];
            vs = vs.filter(v => v !== gone);
            events.push({ dk, kind: "left", name: gone.name, why: "unhappy" });
          }
        }
      }
    }
    nights.push({ dk, happy: villageHappiness(vs, built), pop: vs.length });
  };
  for (let dk = founded; dk < today; dk = addDays(dk, 1)) nightOf(dk);

  const homes = HOMES[L.hallLv - 1];
  return {
    villagers: vs.map(v => ({ ...v, happy: happinessOf(v, built) })),
    happy: villageHappiness(vs, built),
    homes, pop: vs.length, built, events, nights,
    sick: vs.filter(v => v.sick).length,
    needAvg: Object.fromEntries(NEEDS.map(n => [n.id,
      vs.length ? Math.round(vs.reduce((s, v) => s + v.needs[n.id], 0) / vs.length) : 0])),
    ledger: L,
  };
}

function moodWord(h) {
  if (h >= 80) return "Thriving";
  if (h >= 60) return "Content";
  if (h >= 40) return "Getting by";
  if (h >= 20) return "Unhappy";
  return "Miserable";
}

// ── TIME ───────────────────────────────────────────────────────────────────
function minutesBy(data, keyFn, filter) {
  const out = {};
  for (const s of data.town.sessions || []) {
    if (filter && !filter(s)) continue;
    const k = keyFn(s);
    out[k] = (out[k] || 0) + (s.sec || 0) / 60;
  }
  return out;
}
function fmtMin(m) {
  const v = Math.round(m || 0);
  if (v < 60) return `${v}m`;
  return `${Math.floor(v / 60)}h ${v % 60 ? (v % 60) + "m" : ""}`.trim();
}
function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ":" + pad2(m) : m) + ":" + pad2(x);
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE LOOK
// ═══════════════════════════════════════════════════════════════════════════
const BG     = "#0f0e0c";
const BG_UP  = "#1a1815";
const BG_UP2 = "#24211c";
const SOLID  = "#f4efe6";
const DIM    = "rgba(244,239,230,0.62)";
const FAINT  = "rgba(244,239,230,0.34)";
const HAIR   = "rgba(244,239,230,0.10)";
const ACCENT = "#f2a93b";
const GOOD   = "#7ccf8a";
const BAD    = "#ef6a55";
const FONT   = "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
const DISPLAY= "'Oswald', 'Arial Narrow', ui-sans-serif, sans-serif";       // tall, condensed, shouty
const MONO   = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
// Load the two web fonts once. If they fail, the fallbacks above still work.
if (typeof document !== "undefined" && !document.getElementById("v-fonts")) {
  const l = document.createElement("link");
  l.id = "v-fonts"; l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=JetBrains+Mono:wght@500;700&display=swap";
  document.head.appendChild(l);
}

const T = {
  h1:   { fontFamily: DISPLAY, fontSize: 30, fontWeight: 700, color: SOLID, letterSpacing: 0.6, lineHeight: 1.05, textTransform: "uppercase" },
  h2:   { fontFamily: DISPLAY, fontSize: 19, fontWeight: 600, color: SOLID, letterSpacing: 0.5, lineHeight: 1.15, textTransform: "uppercase" },
  body: { fontFamily: FONT, fontSize: 14, fontWeight: 500, color: DIM, lineHeight: 1.5 },
  small:{ fontFamily: FONT, fontSize: 12, fontWeight: 600, color: FAINT },
  label:{ fontFamily: MONO, fontSize: 10.5, fontWeight: 700, letterSpacing: 1.3, textTransform: "uppercase", color: FAINT },
  big:  (size = 44, color = SOLID) => ({ fontFamily: DISPLAY, fontSize: size, fontWeight: 700,
          letterSpacing: 0.2, color, lineHeight: 1, fontVariantNumeric: "tabular-nums" }),
};
const BTN = {
  solid: { background: ACCENT, color: "#1a1206", border: "none", borderRadius: 14,
    padding: "14px 18px", fontFamily: FONT, fontSize: 15, fontWeight: 800, cursor: "pointer" },
  ghost: { background: BG_UP, color: SOLID, border: `1px solid ${HAIR}`, borderRadius: 14,
    padding: "13px 16px", fontFamily: FONT, fontSize: 14, fontWeight: 700, cursor: "pointer" },
  outline: { background: "transparent", color: SOLID, border: `1.5px solid ${SOLID}`, borderRadius: 999,
    padding: "16px 20px", fontFamily: MONO, fontSize: 13, fontWeight: 700, letterSpacing: 2, textTransform: "uppercase", cursor: "pointer" },
  quiet: { background: "transparent", color: DIM, border: `1px solid ${HAIR}`, borderRadius: 999,
    padding: "14px 20px", fontFamily: MONO, fontSize: 12, fontWeight: 700, letterSpacing: 1.4, textTransform: "uppercase", cursor: "pointer" },
  chip: (on, color = ACCENT) => ({ background: on ? color : BG_UP, color: on ? "#1a1206" : DIM,
    border: `1px solid ${on ? color : HAIR}`, borderRadius: 999, padding: "8px 13px",
    fontFamily: FONT, fontSize: 13, fontWeight: 750, cursor: "pointer", whiteSpace: "nowrap" }),
};
const CARD = { background: BG_UP, borderRadius: 18, border: `1px solid ${HAIR}`, padding: 16 };

// ── A BAR ──────────────────────────────────────────────────────────────────
function Bar({ pct, color = ACCENT, h = 6 }) {
  return (
    <div style={{ height: h, borderRadius: h, background: "rgba(244,239,230,0.08)", overflow: "hidden" }}>
      <div style={{ width: `${Math.max(0, Math.min(100, pct))}%`, height: "100%", borderRadius: h,
        background: color, transition: "width .4s" }}/>
    </div>
  );
}
const needColor = (v) => v >= 60 ? GOOD : v >= 35 ? ACCENT : BAD;

// ── A SHEET THAT SLIDES UP ─────────────────────────────────────────────────
// It always starts below the phone's notch and status bar, so the close
// button is somewhere a thumb can actually reach. Tapping the dark area
// above it closes it too.
function Sheet({ title, onClose, children, full }) {
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 70,
      background: "rgba(5,5,4,0.72)", display: "flex", alignItems: "flex-end",
      paddingTop: "calc(env(safe-area-inset-top, 0px) + 28px)" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 560, margin: "0 auto",
        height: full ? "100%" : undefined, maxHeight: "100%", overflowY: "auto", background: BG,
        borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTop: `1px solid ${HAIR}`,
        paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)", WebkitOverflowScrolling: "touch",
        overscrollBehavior: "contain" }}>
        <div style={{ position: "sticky", top: 0, background: BG, zIndex: 2,
          display: "flex", alignItems: "center", padding: "14px 10px 8px 20px" }}>
          <div style={{ ...T.h2, flex: 1 }}>{title}</div>
          <button onClick={onClose} aria-label="Close" style={{ width: 48, height: 48, borderRadius: 24,
            background: "transparent", border: "none", color: SOLID, cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="close" size={22}/>
          </button>
        </div>
        <div style={{ padding: "4px 20px 0" }}>{children}</div>
      </div>
    </div>
  );
}

// ── ICONS ──────────────────────────────────────────────────────────────────
// Drawn lines, not emoji, so they look the same on every phone.
function Icon({ name, size = 22, color = "currentColor", stroke = 1.8 }) {
  const p = { fill: "none", stroke: color, strokeWidth: stroke, strokeLinecap: "round", strokeLinejoin: "round" };
  const paths = {
    village: <><path d="M3 10.5 12 4l9 6.5" {...p}/><path d="M5 9.5V20h14V9.5" {...p}/><path d="M10 20v-5h4v5" {...p}/><path d="M2 10.5h20" {...p}/></>,
    habits: <><circle cx="12" cy="12" r="8.5" {...p}/><path d="m8.3 12.3 2.5 2.5 5-5.2" {...p}/></>,
    train: <><circle cx="12" cy="13.5" r="7.5" {...p}/><path d="M12 13.5V9.5M10 2.8h4M18.5 6.5l1.3-1.3" {...p}/></>,
    time: <><path d="M4 20V10M10 20V4M16 20v-7M21 20H3" {...p}/></>,
    calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" {...p}/><path d="M3.5 10h17M8 3v4M16 3v4" {...p}/></>,
    settings: <><circle cx="12" cy="12" r="3" {...p}/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" {...p}/></>,
    close: <><path d="M6 6l12 12M18 6 6 18" {...p}/></>,
    lock: <><rect x="5" y="11" width="14" height="9.5" rx="2" {...p}/><path d="M8 11V8a4 4 0 0 1 8 0v3" {...p}/></>,
    pause: <><path d="M9 5v14M15 5v14" {...p}/></>,
    back: <><path d="M15 5 8 12l7 7" {...p}/></>,
    next: <><path d="m9 5 7 7-7 7" {...p}/></>,
    plus: <><path d="M12 5v14M5 12h14" {...p}/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: "block", flexShrink: 0 }}>{paths[name]}</svg>;
}

// A villager's face: the first frame of their walking sprite.
function VillagerFace({ v, size = 36 }) {
  const look = (v.serial % 4) + 1;
  return (
    <div style={{ width: size, height: size, borderRadius: size / 2, background: BG_UP2, overflow: "hidden",
      flexShrink: 0, position: "relative", filter: v.sick ? "saturate(0.3) brightness(0.8)" : "none" }}>
      <div style={{ position: "absolute", left: -size * 0.15, top: -size * 0.02, width: size * 1.3, height: size * 1.3,
        backgroundImage: `url(/villager-${look}-walk-south.png)`, backgroundSize: `${size * 1.3 * 6}px ${size * 1.3}px`,
        backgroundPosition: "0 0", imageRendering: "pixelated", backgroundRepeat: "no-repeat" }}/>
    </div>
  );
}

// ── BUILDING ART ───────────────────────────────────────────────────────────
// Tries the new picture for this exact level first (e.g. clinic-4.png), then
// older pictures, then draws a simple stand-in. Upload a file to public/ with
// the right name and it shows up, no code change needed.
function artCandidates(id, lv) {
  const b = buildingById(id);
  const out = [];
  for (const name of b.art) {
    out.push(`/${name}-${lv}.png`);
    for (let l = lv - 1; l >= 1; l--) out.push(`/${name}-${l}.png`);
  }
  return out;
}
const artMissing = new Set();
function BuildingArt({ id, lv, size = 120, dim }) {
  const list = useMemo(() => artCandidates(id, lv).filter(u => !artMissing.has(u)), [id, lv]);
  const [i, setI] = useState(0);
  useEffect(() => setI(0), [id, lv]);
  const b = buildingById(id);
  if (i >= list.length) {
    return (
      <div style={{ width: size, height: size, display: "flex", alignItems: "flex-end", justifyContent: "center",
        opacity: dim ? 0.45 : 1 }}>
        <svg viewBox="0 0 100 100" width={size} height={size}>
          <polygon points="50,62 92,78 50,94 8,78" fill="#5d5a52"/>
          <polygon points="8,78 50,94 50,98 8,82" fill="#3f3d37"/>
          <polygon points="50,94 92,78 92,82 50,98" fill="#4a4842"/>
          <polygon points="22,72 50,82 50,54 22,44" fill={shadeHex(b.color, -25)}/>
          <polygon points="50,82 78,72 78,44 50,54" fill={shadeHex(b.color, -45)}/>
          <polygon points="14,46 50,26 86,46 50,58" fill={shadeHex(b.color, 10)}/>
          <text x="50" y="74" textAnchor="middle" fontSize="9" fontWeight="800" fill="rgba(255,255,255,0.8)"
            fontFamily="sans-serif">{lv}</text>
        </svg>
      </div>
    );
  }
  return (
    <img src={list[i]} alt={b.name} width={size} height={size} draggable={false}
      onError={() => { artMissing.add(list[i]); setI(i + 1); }}
      style={{ width: size, height: size, objectFit: "contain", imageRendering: "pixelated",
        opacity: dim ? 0.45 : 1, display: "block", userSelect: "none" }}/>
  );
}
function shadeHex(hex, pct) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + (pct / 100) * (pct > 0 ? 255 - c : c))));
  return "#" + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map(x => x.toString(16).padStart(2, "0")).join("");
}

// ── A ROUND TAP BUTTON FOR ONE HABIT ───────────────────────────────────────
// White and ticked when done; a ring that fills as you go for multi-tap ones.
function Tick({ t, dk, onTap, size = 46 }) {
  const reps = getReps(t, dk);
  const target = t.vice ? 1 : isWeekly(t) ? weeklyTarget(t) : targetOf(t);
  const done = isWeekly(t) ? weekReps(t, dk) >= target : isDoneOn(t, dk);
  const shown = isWeekly(t) ? weekReps(t, dk) : reps;
  const slipped = t.vice && reps > 0;
  const frac = t.vice ? 0 : Math.min(1, shown / target);
  const r = size / 2 - 2, c = 2 * Math.PI * r, h = size / 2;
  return (
    <button onClick={onTap} aria-label={`Log ${t.name}`} style={{ width: size, height: size, flexShrink: 0,
      background: "transparent", border: "none", padding: 0, cursor: "pointer" }}>
      <svg width={size} height={size} style={{ display: "block" }}>
        <circle cx={h} cy={h} r={r} fill={slipped ? BAD : done ? SOLID : "rgba(244,239,230,0.07)"}
          stroke={done || slipped ? "none" : "rgba(244,239,230,0.16)"} strokeWidth="1.5"/>
        {!done && !slipped && frac > 0 && (
          <circle cx={h} cy={h} r={r} fill="none" stroke={SOLID} strokeWidth="2.5"
            strokeDasharray={`${c * frac} ${c}`} transform={`rotate(-90 ${h} ${h})`} strokeLinecap="round"/>
        )}
        {done && !slipped && <path d={`M${h - 7} ${h + 0.5} l5 5 l9.5 -10`} fill="none" stroke={BG} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"/>}
        {slipped && <path d={`M${h - 6} ${h - 6} l12 12 M${h + 6} ${h - 6} l-12 12`} fill="none" stroke={SOLID} strokeWidth="2.6" strokeLinecap="round"/>}
        {!done && !slipped && target > 1 && (
          <text x={h} y={h + 4} textAnchor="middle" fontFamily={MONO} fontSize="11.5" fontWeight="700" fill={DIM}>{shown}/{target}</text>
        )}
      </svg>
    </button>
  );
}

// One habit as a row. Tap the circle to log; tap the words to edit.
function HabitRow({ t, dk, onTap, onEdit, showHome }) {
  const b = buildingById(t.home);
  const due = isWeekly(t) || isDueOn(t, dk);
  const done = isWeekly(t) ? weekReps(t, dk) >= weeklyTarget(t) : isDoneOn(t, dk) && !t.vice;
  const bits = [];
  if (showHome) bits.push(b.name);
  if (t.vice) bits.push("Avoid");
  else if (isWeekly(t)) bits.push(`${weekReps(t, dk)}/${weeklyTarget(t)} this week`);
  else if (!due) bits.push("Not today");
  bits.push(EFFORT_NAMES[t.effort], `${xpFor(t.effort)} XP`);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "13px 0",
      borderBottom: `1px solid ${HAIR}`, opacity: due ? 1 : 0.5 }}>
      <div onClick={onEdit} style={{ flex: 1, minWidth: 0, cursor: "pointer" }}>
        <div style={{ fontFamily: DISPLAY, fontSize: 21, fontWeight: 600, letterSpacing: 0.5, textTransform: "uppercase",
          color: done ? FAINT : SOLID, textDecorationLine: done ? "line-through" : "none", textDecorationThickness: 1.5,
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1.15 }}>{t.name}</div>
        <div style={{ ...T.label, fontSize: 9.5, marginTop: 5 }}>{bits.join(" · ")}</div>
      </div>
      <Tick t={t} dk={dk} onTap={onTap}/>
    </div>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  SAVING
//  The server (app/api/storage) keeps ONE save. GET gives { data }. POST takes
//  the save itself, and refuses it unless it has "categories" and "tasks".
//  "rev" counts saves: if another device saved since we loaded, we take its
//  copy instead of writing over it. Every save also leaves a copy on this
//  phone (last 5 days), in case anything ever goes wrong.
// ═══════════════════════════════════════════════════════════════════════════
const SNAP_KEY = "life-rpg-snapshots";

function useSave() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [status, setStatus] = useState("ok");      // ok | saving | failed
  const rev = useRef(0);
  const chain = useRef(Promise.resolve());
  const latest = useRef(null);

  const fetchRemote = async () => {
    const res = await fetch("/api/storage", { cache: "no-store" });
    if (!res.ok) throw new Error("Server said " + res.status);
    const json = await res.json();
    return json && json.data && typeof json.data === "object" ? json.data : null;
  };
  const snapshot = (d) => {
    try {
      const day = keyOf(new Date());
      const arr = JSON.parse(localStorage.getItem(SNAP_KEY) || "[]").filter(x => x && x.day !== day);
      arr.push({ day, at: new Date().toISOString(), data: d });
      let keep = arr.slice(-5);
      while (keep.length) {
        try { localStorage.setItem(SNAP_KEY, JSON.stringify(keep)); break; }
        catch { keep = keep.slice(1); }
      }
    } catch {}
  };
  const adopt = (remote) => {
    rev.current = Number(remote.rev) || 0;
    const opened = openSave(remote, todayKey(dayStartOf(remote)));
    latest.current = opened;
    setData(opened);
  };

  const load = useCallback(async () => {
    try {
      const remote = await fetchRemote();
      if (remote) adopt(remote);
      else {
        const fresh = openSave(null, todayKey(DEFAULT_DAY_START));
        latest.current = fresh; rev.current = 0; setData(fresh);
      }
      setErr(null);
    } catch (e) {
      // Could not read: show an error and write NOTHING, so nothing is lost.
      setErr(String((e && e.message) || e));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // When you come back to the app, pick up anything saved on another device.
  useEffect(() => {
    const onVis = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const remote = await fetchRemote();
        if (remote && (Number(remote.rev) || 0) > rev.current) adopt(remote);
      } catch {}
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const persist = (d) => {
    chain.current = chain.current.then(async () => {
      setStatus("saving");
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const remote = await fetchRemote();
          const rr = Number(remote && remote.rev) || 0;
          if (remote && rr > rev.current) { adopt(remote); setStatus("synced"); return; }
          const next = rev.current + 1;
          const body = { ...latest.current, rev: next, savedAt: new Date().toISOString() };
          const res = await fetch("/api/storage", { method: "POST",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          const out = await res.json().catch(() => null);
          if (!res.ok || !out || out.ok !== true) throw new Error((out && out.error) || "not saved");
          rev.current = next;
          snapshot(body);
          setStatus("ok");
          return;
        } catch {
          await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
        }
      }
      setStatus("failed");
    });
    return chain.current;
  };

  const update = useCallback((fn) => {
    const cur = latest.current;
    if (!cur) return;
    const next = typeof fn === "function" ? fn(cur) : fn;
    if (!next || next === cur) return;
    latest.current = next;
    setData(next);
    persist(next);
  }, []);

  // First open: the village's founding day has to be written down once, or
  // it would move every day.
  const founded = useRef(false);
  useEffect(() => {
    if (!data || founded.current) return;
    founded.current = true;
    if (!data.town || !data.town._saved) update(d => ({ ...d, town: { ...d.town, _saved: true } }));
  }, [data, update]);

  return { data, update, err, status, retry: () => { setStatus("ok"); persist(latest.current); }, reload: load };
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE MAP  (Clash-style: one big field of grass you drag and pinch, trees
//  round the edge, buildings on plots, villagers walking between them)
//
//  Everything is drawn on one canvas. The ground is drawn once and kept;
//  buildings, trees and villagers are sorted front-to-back every frame so
//  whatever is nearer the bottom of the screen is drawn on top.
// ═══════════════════════════════════════════════════════════════════════════
const GRID = 26;                    // tiles along each side
const TW2 = 32, TH2 = 16;           // half a tile, in pixels
const PLOT = 4;                     // every building sits on 4 x 4 tiles
// Each building's plot (its top corner, in tiles). The door is on the
// front-left face, so the path leaves from the tile just outside it.
const MAP_PLOTS = {
  hall:    { c: 4,  r: 4  },
  inn:     { c: 12, r: 3  },
  ramen:   { c: 3,  r: 12 },
  dojo:    { c: 11, r: 11 },
  library: { c: 19, r: 10 },
  clinic:  { c: 10, r: 19 },
  bath:    { c: 18, r: 18 },
};
const HUB = { c: 9, r: 9 };          // the little square every path meets at
const doorOf = (p) => ({ c: p.c + 1, r: p.r + PLOT });

// Beyond the village field there's more land and forest, so wherever you
// drag there is never empty space.
const EXT = 8;
// Grid corner (c, r) to world pixels.
const WORLD_H = 2400;                 // tall, so you can zoom out on a phone
const ORIGIN_X = (GRID + 2 * EXT) * TW2, ORIGIN_Y = WORLD_H / 2 - GRID * TH2;
const wx = (c, r) => ORIGIN_X + (c - r) * TW2;
const wy = (c, r) => ORIGIN_Y + (c + r) * TH2;
const WORLD_W = (GRID + 2 * EXT) * TW2 * 2;
// The part you're allowed to look at: all of it, since it's all forest.
const VIEW_BOX = { x0: 0, x1: WORLD_W, y0: 0, y1: WORLD_H };
const FOREST_FILL = "#4c8636";

// Small, repeatable randomness for placing trees, so the map is the same
// every time you open it.
function rnd(a, b, salt) { return roll(`${a},${b},${salt}`); }

// Which tiles are taken by buildings.
function footprintSet() {
  const s = new Set();
  for (const p of Object.values(MAP_PLOTS))
    for (let c = p.c; c < p.c + PLOT; c++) for (let r = p.r; r < p.r + PLOT; r++) s.add(c + "," + r);
  return s;
}
// Shortest walk on the grid from a to b, around the buildings.
function walkPath(a, b, blocked) {
  const key = (c, r) => c + "," + r;
  const prev = new Map([[key(a.c, a.r), null]]);
  const q = [a];
  while (q.length) {
    const t = q.shift();
    if (t.c === b.c && t.r === b.r) break;
    for (const [dc, dr] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const n = { c: t.c + dc, r: t.r + dr };
      const k = key(n.c, n.r);
      if (n.c < 2 || n.r < 2 || n.c >= GRID - 2 || n.r >= GRID - 2) continue;
      if (blocked.has(k) || prev.has(k)) continue;
      prev.set(k, t); q.push(n);
    }
  }
  const out = [];
  for (let t = b; t; t = prev.get(key(t.c, t.r))) out.unshift(t);
  return out[0] && out[0].c === a.c && out[0].r === a.r ? out : [a, b];
}

// The fixed layout: paths, and where the trees and rocks go.
const MAP_LAYOUT = (() => {
  const blocked = footprintSet();
  const routes = {};
  const pathSet = new Set();
  for (const [id, p] of Object.entries(MAP_PLOTS)) {
    routes[id] = walkPath(doorOf(p), HUB, blocked);
    routes[id].forEach(t => pathSet.add(t.c + "," + t.r));
  }
  for (let c = HUB.c - 1; c <= HUB.c + 1; c++) for (let r = HUB.r - 1; r <= HUB.r + 1; r++) pathSet.add(c + "," + r);
  const props = [];
  const near = (c, r) => { for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) { const k = (c + dc) + "," + (r + dr); if (blocked.has(k) || pathSet.has(k)) return true; } return false; };
  for (let c = 0; c < GRID; c++) for (let r = 0; r < GRID; r++) {
    const edge = Math.min(c, r, GRID - 1 - c, GRID - 1 - r);
    const k = rnd(c, r, "prop");
    if (blocked.has(c + "," + r) || pathSet.has(c + "," + r)) continue;
    if (edge <= 1 && k < 0.55) props.push({ c, r, kind: rnd(c, r, "t") < 0.7 ? "tree-1" : "tree-2" });
    else if (edge === 2 && k < 0.22) props.push({ c, r, kind: rnd(c, r, "t") < 0.6 ? "tree-1" : "bush" });
    else if (edge > 2 && !near(c, r) && k < 0.045) props.push({ c, r, kind: ["bush", "rock", "tree-2", "bush"][Math.floor(rnd(c, r, "k") * 4)] });
  }
  // lanterns at the corners of the square
  props.push({ c: HUB.c - 2, r: HUB.r - 2, kind: "lantern" }, { c: HUB.c + 2, r: HUB.r + 2, kind: "lantern" });
  return { routes, pathSet, props, blocked };
})();

// ── IMAGES ─────────────────────────────────────────────────────────────────
// Loaded once and kept. For each one we also measure where the picture
// actually is inside its square (its "box"), so a building can be stood with
// its base exactly on its plot whatever empty space the file has round it.
const IMG = new Map();
function getImg(src, onLoad) {
  let e = IMG.get(src);
  if (!e) {
    e = { img: new Image(), ok: false, bad: false, box: null, waits: [] };
    IMG.set(src, e);
    e.img.onload = () => {
      e.ok = true;
      try {
        const cv = document.createElement("canvas");
        cv.width = e.img.width; cv.height = e.img.height;
        const x = cv.getContext("2d"); x.drawImage(e.img, 0, 0);
        const d = x.getImageData(0, 0, cv.width, cv.height).data;
        let l = cv.width, r = -1, t = cv.height, b = -1;
        for (let y = 0; y < cv.height; y++) for (let xx = 0; xx < cv.width; xx++) {
          if (d[(y * cv.width + xx) * 4 + 3] > 20) { if (xx < l) l = xx; if (xx > r) r = xx; if (y < t) t = y; if (y > b) b = y; }
        }
        e.box = r >= 0 ? { l, r, t, b } : { l: 0, r: cv.width, t: 0, b: cv.height };
      } catch { e.box = { l: 0, r: e.img.width, t: 0, b: e.img.height }; }
      e.waits.forEach(f => f()); e.waits = [];
    };
    e.img.onerror = () => { e.bad = true; e.waits.forEach(f => f()); e.waits = []; };
    e.img.src = src;
  }
  if (onLoad && !e.ok && !e.bad) e.waits.push(onLoad);
  return e;
}
// The best picture we have for a building at a level (falls back to lower
// levels and older art, same order as everywhere else).
function buildingImg(id, lv, onLoad) {
  for (const src of artCandidates(id, lv)) {
    const e = getImg(src, onLoad);
    if (e.ok) return e;
    if (!e.bad) return null;          // still loading: wait for it
  }
  return null;
}

const DIRS = { "1,0": "south-east", "-1,0": "north-west", "0,1": "south-west", "0,-1": "north-east" };

// ── VILLAGERS WALKING ──────────────────────────────────────────────────────
// Each one goes from a building to the square to another building, steps
// inside for a bit, then comes out and goes somewhere else. They head for
// whatever they need most, so a hungry village crowds the Ramen Shop.
function makeWalker(v, i, built) {
  return { id: v.id, look: (v.serial % 4) + 1, v, seed: i, route: null, t: 0, wait: 1 + i * 1.3, at: null };
}
function pickTarget(w, built, k) {
  const v = w.v;
  const opts = BUILDINGS.filter(b => b.id === "hall" || built.has(b.id));
  if (!opts.length) return "hall";
  // most-needed building wins half the time; otherwise anywhere
  const needs = NEEDS.filter(n => built.has(n.home)).sort((a, b) => v.needs[a.id] - v.needs[b.id]);
  if (needs.length && roll(w.id + k + "n") < 0.5) return needs[0].home;
  return opts[Math.floor(roll(w.id + k + "o") * opts.length)].id;
}
function planRoute(from, to) {
  const a = MAP_LAYOUT.routes[from] || [doorOf(MAP_PLOTS.hall)];
  const b = MAP_LAYOUT.routes[to] || [doorOf(MAP_PLOTS.hall)];
  return [...a, ...[...b].reverse().slice(1)];
}

function VillageCanvas({ data, sim, dk, onOpen, height }) {
  const ref = useRef(null);
  const view = useRef({ x: 0, y: 0, z: 0.6, ready: false });
  const live = useRef({ sim, data, dk });
  live.current = { sim, data, dk };
  const walkers = useRef([]);
  const groundCache = useRef(null);
  const [, bump] = useState(0);
  const hits = useRef([]);

  // keep the walker list in step with who lives in the village
  useEffect(() => {
    const healthy = sim.villagers.filter(v => !v.sick).slice(0, 18);
    const old = new Map(walkers.current.map(w => [w.id, w]));
    walkers.current = healthy.map((v, i) => { const w = old.get(v.id) || makeWalker(v, i, sim.built); w.v = v; return w; });
  }, [sim]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext("2d");
    let raf = 0, last = performance.now(), alive = true;
    const redraw = () => { groundCache.current = null; };
    ["grass-1", "grass-2", "path", "tree-1", "tree-2", "rock", "bush", "lantern"].forEach(n => getImg(`/${n}.png`, redraw));
    for (let i = 1; i <= 4; i++) for (const d of Object.values(DIRS)) getImg(`/villager-${i}-walk-${d}.png`);

    const fit = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      if (!view.current.ready) {
        const z = Math.min(1.1, r.width / (GRID * TW2 * 2 * 0.45));
        view.current = { z, x: r.width / 2 - wx(GRID / 2, GRID / 2) * z, y: r.height / 2 - wy(GRID / 2, GRID / 2) * z, ready: true };
      }
      clampView();
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (ro) ro.observe(cv);

    const drawGround = () => {
      const g = document.createElement("canvas");
      g.width = WORLD_W; g.height = WORLD_H;
      const x = g.getContext("2d");
      x.imageSmoothingEnabled = false;
      x.fillStyle = FOREST_FILL; x.fillRect(0, 0, WORLD_W, WORLD_H);
      const t1 = IMG.get("/grass-1.png"), t2 = IMG.get("/grass-2.png"), tp = IMG.get("/path.png");
      const inField = (c, r) => c >= 0 && r >= 0 && c < GRID && r < GRID;
      // tiles, back to front: the field, plus a ring of plain grass round it
      for (let s = -2 * EXT; s < 2 * (GRID + EXT) - 1; s++) {
        for (let c = -EXT; c < GRID + EXT; c++) {
          const r = s - c; if (r < -EXT || r >= GRID + EXT) continue;
          const isPath = MAP_LAYOUT.pathSet.has(c + "," + r);
          const e = isPath ? tp : (rnd(c, r, "g") < 0.35 ? t1 : t2);
          const X = wx(c, r), Y = wy(c, r);
          if (e && e.ok) x.drawImage(e.img, X - 32, Y - 22);
          else {
            x.fillStyle = isPath ? "#c9a777" : ((c + r) % 2 ? "#5d8f3e" : "#57873a");
            x.beginPath(); x.moveTo(X, Y); x.lineTo(X + TW2, Y + TH2); x.lineTo(X, Y + TH2 * 2); x.lineTo(X - TW2, Y + TH2); x.closePath(); x.fill();
          }
        }
      }
      // shade everything outside the field a little, so the village stands out
      x.save();
      x.beginPath();
      x.rect(0, 0, WORLD_W, WORLD_H);
      x.moveTo(wx(0, 0), wy(0, 0)); x.lineTo(wx(0, GRID), wy(0, GRID)); x.lineTo(wx(GRID, GRID), wy(GRID, GRID)); x.lineTo(wx(GRID, 0), wy(GRID, 0)); x.closePath();
      x.fillStyle = "rgba(20,40,14,0.22)"; x.fill("evenodd");
      x.restore();
      // the forest outside the field, thick, drawn once
      const trees = [IMG.get("/tree-1.png"), IMG.get("/tree-2.png"), IMG.get("/bush.png"), IMG.get("/rock.png")];
      const R = GRID + 2 * EXT + 30;
      for (let s = -2 * R; s < 2 * R; s++) {
        for (let c = -R; c < R; c++) {
          const r = s - c; if (r < -R || r >= R) continue;
          if (inField(c, r)) continue;
          const X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
          if (X < -60 || X > WORLD_W + 60 || Y < -20 || Y > WORLD_H + 140) continue;
          if (c >= -EXT && r >= -EXT && c < GRID + EXT && r < GRID + EXT && Math.min(c, r) > -3 && Math.max(c, r) < GRID + 2 && rnd(c, r, "gap") < 0.5) continue;
          const k = rnd(c, r, "forest");
          if (k > 0.62) continue;
          const pick = rnd(c, r, "kind");
          const e = pick < 0.78 ? trees[0] : pick < 0.86 ? trees[1] : pick < 0.95 ? trees[2] : trees[3];
          if (!e || !e.ok || !e.box) continue;
          const sc = (pick < 0.86 ? 1.15 : 0.85) * (0.9 + rnd(c, r, "sz") * 0.25);
          const bx = (e.box.l + e.box.r) / 2, by = e.box.b;
          x.drawImage(e.img, X - bx * sc + (rnd(c, r, "jx") - 0.5) * 14, Y + 4 - by * sc, e.img.width * sc, e.img.height * sc);
        }
      }
      groundCache.current = g;
    };

    const frame = (now) => {
      if (!alive) return;
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const { sim: S, data: D, dk: DK } = live.current;
      if (!groundCache.current) drawGround();
      const W = cv.width, H = cv.height, dpr = W / cv.getBoundingClientRect().width || 1;
      const v = view.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = FOREST_FILL; ctx.fillRect(0, 0, W, H);
      ctx.setTransform(v.z * dpr, 0, 0, v.z * dpr, v.x * dpr, v.y * dpr);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(groundCache.current, 0, 0);

      // everything that stands up, sorted back to front
      const items = [];
      const labels = [];
      const newHits = [];
      for (const b of BUILDINGS) {
        const p = MAP_PLOTS[b.id];
        const lv = b.id === "hall" ? S.ledger.hallLv : S.ledger.levels[b.id];
        const e = buildingImg(b.id, lv, () => {});
        const baseX = wx(p.c + PLOT / 2, p.r + PLOT / 2), baseY = wy(p.c + PLOT, p.r + PLOT) - 6;
        const empty = b.need && !S.built.has(b.id);
        items.push({ depth: p.c + p.r + PLOT * 2 - 0.5, draw: () => {
          if (e && e.box) {
            const bx = (e.box.l + e.box.r) / 2, by = e.box.b;
            const dx = baseX - bx, dy = baseY - by;
            ctx.globalAlpha = empty ? 0.45 : 1;
            ctx.drawImage(e.img, dx, dy);
            ctx.globalAlpha = 1;
            newHits.push({ id: b.id, x0: dx + e.box.l, x1: dx + e.box.r, y0: dy + e.box.t, y1: dy + e.box.b, d: p.c + p.r });
          } else {
            ctx.fillStyle = "rgba(0,0,0,0.25)";
            ctx.beginPath(); ctx.moveTo(wx(p.c, p.r), wy(p.c, p.r)); ctx.lineTo(wx(p.c + PLOT, p.r), wy(p.c + PLOT, p.r));
            ctx.lineTo(wx(p.c + PLOT, p.r + PLOT), wy(p.c + PLOT, p.r + PLOT)); ctx.lineTo(wx(p.c, p.r + PLOT), wy(p.c, p.r + PLOT)); ctx.fill();
            newHits.push({ id: b.id, x0: baseX - 64, x1: baseX + 64, y0: baseY - 100, y1: baseY, d: p.c + p.r });
          }
          // name tag: drawn last, so trees and roofs never hide it
          labels.push(() => {
          const tn = tonightOf(D, b.id, DK, lv);
          const label = empty ? `${b.name} · build` : `${b.name} · ${lv}`;
          // the tag stays readable however far out you zoom
          const k = Math.max(1, Math.min(2.2, 0.8 / view.current.z));
          ctx.save(); ctx.translate(baseX, baseY + 4); ctx.scale(k, k);
          ctx.font = "800 13px ui-sans-serif, -apple-system, system-ui, sans-serif";
          const tw = ctx.measureText(label).width + 24;
          ctx.fillStyle = "rgba(15,14,12,0.8)";
          roundRect(ctx, -tw / 2, 0, tw, 22, 11); ctx.fill();
          ctx.fillStyle = tn ? STATE_COLOR[tn.state] : ACCENT;
          ctx.beginPath(); ctx.arc(-tw / 2 + 11, 11, 4, 0, 7); ctx.fill();
          ctx.fillStyle = "#f4efe6"; ctx.textBaseline = "middle";
          ctx.fillText(label, -tw / 2 + 19, 11.5);
          ctx.restore();
          });
        } });
      }
      for (const pr of MAP_LAYOUT.props) {
        const e = IMG.get(`/${pr.kind}.png`);
        if (!e || !e.ok) continue;
        const X = wx(pr.c + 0.5, pr.r + 0.5), Y = wy(pr.c + 0.5, pr.r + 0.5);
        const s = pr.kind.startsWith("tree") ? 1.15 : 0.85;
        const sway = pr.kind.startsWith("tree") ? Math.sin(now / 900 + pr.c * 1.7 + pr.r) * 0.6 : 0;
        items.push({ depth: pr.c + pr.r + 1, draw: () => {
          const bx = e.box ? (e.box.l + e.box.r) / 2 : e.img.width / 2, by = e.box ? e.box.b : e.img.height;
          ctx.drawImage(e.img, X - bx * s + sway, Y + 4 - by * s, e.img.width * s, e.img.height * s);
        } });
      }
      // villagers
      for (const w of walkers.current) {
        if (!w.route) {
          w.wait -= dt;
          if (w.wait > 0) continue;
          const k = Math.floor(now / 1000);
          const from = w.at || "hall";
          let to = pickTarget(w, S.built, k);
          if (to === from) to = from === "hall" ? (pickTarget(w, S.built, k + 1)) : "hall";
          w.route = planRoute(from, to); w.to = to; w.t = 0;
        }
        w.t += dt * 1.6;                          // tiles per second
        const i = Math.floor(w.t);
        if (i >= w.route.length - 1) { w.at = w.to; w.route = null; w.wait = 2 + roll(w.id + now) * 5; continue; }
        const a = w.route[i], b = w.route[i + 1], f = w.t - i;
        const c = a.c + (b.c - a.c) * f + 0.5, r = a.r + (b.r - a.r) * f + 0.5;
        const dir = DIRS[(b.c - a.c) + "," + (b.r - a.r)] || "south";
        const e = IMG.get(`/villager-${w.look}-walk-${dir}.png`);
        const X = wx(c, r), Y = wy(c, r);
        items.push({ depth: c + r, draw: () => {
          ctx.fillStyle = "rgba(0,0,0,0.25)";
          ctx.beginPath(); ctx.ellipse(X, Y + 1, 9, 4, 0, 0, 7); ctx.fill();
          if (e && e.ok) {
            const frames = Math.max(1, Math.round(e.img.width / e.img.height));
            const fw = e.img.width / frames, fr = Math.floor(now / 110 + w.seed) % frames;
            const s = 0.62;
            ctx.drawImage(e.img, fr * fw, 0, fw, e.img.height, X - (fw * s) / 2, Y + 2 - e.img.height * s, fw * s, e.img.height * s);
          } else {
            ctx.fillStyle = "#e9d8b4"; ctx.beginPath(); ctx.arc(X, Y - 12, 6, 0, 7); ctx.fill();
          }
        } });
      }
      items.sort((a, b) => a.depth - b.depth);
      items.forEach(it => it.draw());
      labels.forEach(f => f());
      hits.current = newHits;
      cv.__map = { view: view.current, hits: newHits };   // lets the tests find buildings

      // evening and night: the light drops and the lanterns matter
      const hr = new Date().getHours() + new Date().getMinutes() / 60;
      const dark = hr >= 20 || hr < 5 ? 0.38 : hr >= 18 ? (hr - 18) / 2 * 0.38 : hr < 7 ? (7 - hr) / 2 * 0.38 : 0;
      if (dark > 0) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = `rgba(14,22,58,${dark})`; ctx.fillRect(0, 0, W, H);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { alive = false; cancelAnimationFrame(raf); ro && ro.disconnect(); };
  }, []);

  // ── drag, pinch, wheel, tap ──
  const pts = useRef(new Map());
  const gesture = useRef(null);
  const clampView = () => {
    const cv = ref.current; if (!cv) return;
    const r = cv.getBoundingClientRect(), v = view.current;
    const bw = VIEW_BOX.x1 - VIEW_BOX.x0, bh = VIEW_BOX.y1 - VIEW_BOX.y0;
    const zMin = Math.max(r.width / bw, r.height / bh);
    v.z = Math.max(zMin, Math.min(2.2, v.z));
    const minX = r.width - VIEW_BOX.x1 * v.z, maxX = -VIEW_BOX.x0 * v.z;
    const minY = r.height - VIEW_BOX.y1 * v.z, maxY = -VIEW_BOX.y0 * v.z;
    v.x = Math.max(minX, Math.min(maxX, v.x));
    v.y = Math.max(minY, Math.min(maxY, v.y));
  };
  const zoomAt = (px, py, factor) => {
    const v = view.current;
    const wxp = (px - v.x) / v.z, wyp = (py - v.y) / v.z;
    v.z = Math.min(2.2, v.z * factor);
    v.x = px - wxp * v.z; v.y = py - wyp * v.z;
    clampView();
  };
  const local = (e) => { const r = ref.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onDown = (e) => {
    ref.current.setPointerCapture && ref.current.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, local(e));
    const arr = [...pts.current.values()];
    gesture.current = arr.length === 1
      ? { kind: "pan", start: arr[0], vx: view.current.x, vy: view.current.y, moved: 0 }
      : { kind: "pinch", d: Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y), moved: 99 };
  };
  const onMove = (e) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, local(e));
    const g = gesture.current; if (!g) return;
    const arr = [...pts.current.values()];
    if (g.kind === "pan" && arr.length === 1) {
      const dx = arr[0].x - g.start.x, dy = arr[0].y - g.start.y;
      g.moved = Math.max(g.moved, Math.hypot(dx, dy));
      view.current.x = g.vx + dx; view.current.y = g.vy + dy; clampView();
    } else if (arr.length >= 2) {
      const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
      if (g.kind !== "pinch") gesture.current = { kind: "pinch", d, moved: 99 };
      else { zoomAt((arr[0].x + arr[1].x) / 2, (arr[0].y + arr[1].y) / 2, d / g.d); g.d = d; }
    }
  };
  const onUp = (e) => {
    const g = gesture.current;
    const p = pts.current.get(e.pointerId);
    pts.current.delete(e.pointerId);
    if (pts.current.size === 1 && g && g.kind === "pinch") {
      const only = [...pts.current.values()][0];
      gesture.current = { kind: "pan", start: only, vx: view.current.x, vy: view.current.y, moved: 99 };
      return;
    }
    if (pts.current.size === 0) gesture.current = null;
    if (g && g.kind === "pan" && g.moved < 8 && p) {
      const v = view.current;
      const X = (p.x - v.x) / v.z, Y = (p.y - v.y) / v.z;
      const hit = hits.current.filter(h => X >= h.x0 && X <= h.x1 && Y >= h.y0 && Y <= h.y1).sort((a, b) => b.d - a.d)[0];
      if (hit) onOpen(hit.id);
    }
  };
  const onWheel = (e) => { const p = local(e); zoomAt(p.x, p.y, e.deltaY < 0 ? 1.1 : 0.9); };

  return (
    <canvas ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onWheel={onWheel} aria-label="Village map"
      style={{ width: "100%", height, display: "block", touchAction: "none", cursor: "grab", background: FOREST_FILL }}/>
  );
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE VILLAGE
// ═══════════════════════════════════════════════════════════════════════════
function tonightOf(data, id, dk, lv) {
  const b = buildingById(id);
  if (!b.need) return null;
  const built = data.tasks.some(t => !t.archived && t.home === id);
  if (!built) return { state: "empty", text: "No habits yet" };
  const o = openness(data, id, dk);
  if (o === null) return { state: "rest", text: "Rest day: nothing due" };
  const seats = Math.round(SERVES[lv - 1] * o);
  if (o <= 0) return { state: "closed", text: "Closed so far. Do its habits today to open it tonight.", seats: 0 };
  return { state: o >= 1 ? "open" : "half", seats,
    text: `${o >= 1 ? "Open tonight" : "Partly open so far"}: serves ${seats}, +${RESTORE[lv - 1]} ${NEEDS.find(n => n.id === b.need).name} each` };
}
const STATE_COLOR = { open: GOOD, half: ACCENT, closed: BAD, rest: FAINT, empty: FAINT };

function VillageScreen({ data, sim, dk, today, onOpen, onSettings, status }) {
  const pause = activePause(data, today);
  const recent = sim.events.slice(-8).reverse();
  const isNew = data.town.founded === today;
  const glass = { background: "rgba(12,12,10,0.62)", backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
    border: "1px solid rgba(244,239,230,0.12)" };
  return (
    <div style={{ padding: "0 16px 30px" }}>
      {/* THE MAP, edge to edge, with the numbers floating on it */}
      <div style={{ margin: "0 -16px", position: "relative" }}>
        <VillageCanvas data={data} sim={sim} dk={today} onOpen={onOpen}
          height="max(420px, calc(100dvh - 150px - env(safe-area-inset-top, 0px)))"/>
        <div style={{ position: "absolute", top: 12, left: 12, right: 12, display: "flex", alignItems: "flex-start", gap: 8, pointerEvents: "none" }}>
          <div style={{ ...glass, borderRadius: 16, padding: "9px 14px 10px", pointerEvents: "auto" }}>
            <div style={{ ...T.label, fontSize: 9.5 }}>Your village</div>
            <div style={{ ...T.h2, fontSize: 21, marginTop: 2, color: needColor(sim.happy) }}>{moodWord(sim.happy)}</div>
          </div>
          <div style={{ flex: 1 }}/>
          <div style={{ ...glass, borderRadius: 999, padding: "0 4px 0 12px", height: 44, display: "flex", alignItems: "center", gap: 6, pointerEvents: "auto" }}>
            <SaveDot status={status}/>
            <button onClick={onSettings} aria-label="Settings" style={{ width: 40, height: 40, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="settings" size={21}/>
            </button>
          </div>
        </div>
        <div style={{ position: "absolute", left: 12, right: 12, bottom: 12, ...glass, borderRadius: 18, display: "flex", pointerEvents: "none" }}>
          <HudStat label="Happiness" value={sim.happy} color={needColor(sim.happy)} bar={sim.happy}/>
          <div style={{ width: 1, background: HAIR, margin: "10px 0" }}/>
          <HudStat label="Villagers" value={`${sim.pop}/${sim.homes}`} note={sim.pop >= sim.homes ? "full" : "homes"}/>
          <div style={{ width: 1, background: HAIR, margin: "10px 0" }}/>
          <HudStat label="Sick" value={sim.sick} color={sim.sick ? BAD : SOLID} note={sim.sick ? "clinic heals" : "all well"}/>
        </div>
        {pause && (
          <div style={{ position: "absolute", left: "50%", top: 70, transform: "translateX(-50%)", ...glass, borderRadius: 999,
            padding: "7px 14px", display: "flex", alignItems: "center", gap: 6, color: "#8fa8e0", ...T.label, whiteSpace: "nowrap" }}>
            <Icon name="pause" size={14}/> Paused to {prettyDay(pause.to)}
          </div>
        )}
      </div>
      <div style={{ ...T.label, textAlign: "center", margin: "12px 0 4px", fontSize: 9.5 }}>Drag · pinch · tap a building</div>

      {isNew && (
        <div style={{ ...CARD, marginTop: 14 }}>
          <div style={T.h2}>Day one</div>
          <div style={{ ...T.body, marginTop: 6 }}>
            Three villagers just moved in. Every night at {fmtHour(dayStartOf(data))}, each building serves them based on the habits you did that day. Do your habits and they thrive. Skip them and they get hungry, tired and sick.
          </div>
        </div>
      )}

      <div style={{ ...T.label, margin: "22px 0 8px" }}>What they need</div>
      <div style={CARD}>
        {NEEDS.map(n => {
          const b = buildingById(n.home);
          const built = sim.built.has(n.home);
          const v = sim.needAvg[n.id];
          return (
            <div key={n.id} onClick={() => onOpen(n.home)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", cursor: "pointer" }}>
              <div style={{ width: 74, fontFamily: FONT, fontSize: 14, fontWeight: 750, color: SOLID }}>{n.name}</div>
              <div style={{ flex: 1 }}>
                {built ? <Bar pct={v} color={needColor(v)} h={8}/> : <div style={T.small}>Add a habit to the {b.name}</div>}
              </div>
              <div style={{ width: 70, textAlign: "right", ...T.small, color: b.color }}>{b.name}</div>
            </div>
          );
        })}
      </div>

      <div style={{ ...T.label, margin: "22px 0 8px" }}>Villagers</div>
      <div style={CARD}>
        {sim.villagers.map(v => {
          const low = NEEDS.filter(n => sim.built.has(n.home)).sort((a, b) => v.needs[a.id] - v.needs[b.id])[0];
          return (
            <div key={v.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderBottom: `1px solid ${HAIR}` }}>
              <VillagerFace v={v} size={38}/>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: FONT, fontSize: 14.5, fontWeight: 750, color: SOLID }}>
                  {v.name}{v.sick && <span style={{ color: BAD, fontSize: 12, marginLeft: 6 }}>sick</span>}
                </div>
                <div style={T.small}>{low && v.needs[low.id] < 50 ? `Wants: ${low.name.toLowerCase()}` : "Doing fine"}</div>
              </div>
              <div style={{ width: 70 }}><Bar pct={v.happy} color={needColor(v.happy)}/></div>
              <div style={{ width: 26, textAlign: "right", ...T.small, color: SOLID }}>{v.happy}</div>
            </div>
          );
        })}
      </div>

      {recent.length > 0 && (
        <>
          <div style={{ ...T.label, margin: "22px 0 8px" }}>Lately</div>
          <div style={CARD}>
            {recent.map((e, i) => (
              <div key={i} style={{ ...T.body, padding: "5px 0" }}>
                <span style={{ ...T.small, display: "inline-block", width: 92 }}>{prettyDay(e.dk)}</span>
                {e.kind === "arrived" && <><b style={{ color: GOOD }}>{e.name}</b> moved in</>}
                {e.kind === "left" && <><b style={{ color: BAD }}>{e.name}</b> moved out ({e.why})</>}
                {e.kind === "sick" && <><b style={{ color: BAD }}>{e.name}</b> got sick</>}
                {e.kind === "healed" && <><b style={{ color: GOOD }}>{e.name}</b> got better</>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
function HudStat({ label, value, color = SOLID, bar, note }) {
  return (
    <div style={{ flex: 1, padding: "10px 12px 11px", minWidth: 0 }}>
      <div style={{ ...T.label, fontSize: 9 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
        <div style={T.big(26, color)}>{value}</div>
        {note && <div style={{ ...T.label, fontSize: 8.5 }}>{note}</div>}
      </div>
      {bar != null && <div style={{ marginTop: 6 }}><Bar pct={bar} color={color} h={4}/></div>}
    </div>
  );
}
function Stat({ label, value, color = SOLID, sub }) {
  return (
    <div style={{ ...CARD, flex: 1, padding: 12, minWidth: 0 }}>
      <div style={T.label}>{label}</div>
      <div style={{ ...T.big(28, color), margin: "6px 0 8px" }}>{value}</div>
      {sub}
    </div>
  );
}
function SaveDot({ status }) {
  const map = { ok: [GOOD, "Saved"], saving: [ACCENT, "Saving"], synced: [GOOD, "Synced"], failed: [BAD, "Not saved"] };
  const [c, t] = map[status] || map.ok;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 7, height: 7, borderRadius: 4, background: c }}/>
      <span style={{ ...T.small, color: status === "failed" ? BAD : FAINT }}>{t}</span>
    </div>
  );
}
const fmtHour = (h) => h === 0 ? "midnight" : `${h}am`;

// ── ONE BUILDING ───────────────────────────────────────────────────────────
function BuildingSheet({ data, sim, id, dk, onClose, onTap, onEdit, onNew }) {
  const b = buildingById(id);
  const isHall = id === "hall";
  const xp = isHall ? sim.ledger.total : sim.ledger.xp[id];
  const bd = band(xp, isHall ? HALL_XP : BUILD_XP);
  const [peek, setPeek] = useState(null);
  const habits = data.tasks.filter(t => !t.archived && t.home === id);
  const tn = tonightOf(data, id, dk, bd.lv);
  return (
    <Sheet title={b.name} onClose={onClose} full>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 4 }}>
        <BuildingArt id={id} lv={peek || bd.lv} size={210} dim={!!peek && peek > bd.lv}/>
        {peek && peek > bd.lv && <div style={{ ...T.small, marginTop: 4 }}>Level {peek}: locked</div>}
        <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
          {[1,2,3,4,5].map(l => (
            <button key={l} onClick={() => setPeek(l === bd.lv ? null : l)}
              style={{ ...BTN.chip((peek || bd.lv) === l, b.color), padding: "6px 11px", opacity: l > bd.lv ? 0.6 : 1 }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>{l > bd.lv && <Icon name="lock" size={12}/>}{l}</span>
            </button>
          ))}
        </div>
      </div>
      <div style={{ ...CARD, marginTop: 16 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <div style={T.h2}>Level {bd.lv}{bd.to == null ? " · max" : ""}</div>
          <div style={T.small}>{xp} XP</div>
        </div>
        <div style={{ margin: "10px 0 8px" }}><Bar pct={bd.pct} color={b.color} h={8}/></div>
        <div style={T.small}>{bd.to == null ? "Fully built." : `${bd.need} XP to level ${bd.lv + 1}`}</div>
        <div style={{ ...T.body, marginTop: 10 }}>
          {isHall
            ? <>Homes: <b style={{ color: SOLID }}>{HOMES[bd.lv - 1]}</b>{bd.lv < 5 && <> (level {bd.lv + 1}: {HOMES[bd.lv]})</>}. Grows from the XP of every habit you have.</>
            : <>Serves <b style={{ color: SOLID }}>{SERVES[bd.lv - 1]}</b> villagers a night, <b style={{ color: SOLID }}>+{RESTORE[bd.lv - 1]}</b> each{bd.lv < 5 && <> (level {bd.lv + 1}: {SERVES[bd.lv]}, +{RESTORE[bd.lv]})</>}.</>}
        </div>
        {tn && <div style={{ ...T.body, marginTop: 8, color: STATE_COLOR[tn.state] }}>● {tn.text}</div>}
      </div>
      <div style={{ ...T.body, margin: "14px 2px 6px" }}>{b.blurb}</div>
      <div style={{ ...T.label, margin: "16px 0 4px" }}>Habits here</div>
      {habits.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>None yet.</div>}
      {habits.map(t => <HabitRow key={t.id} t={t} dk={dk} onTap={() => onTap(t.id)} onEdit={() => onEdit(t.id)}/>)}
      <button onClick={() => onNew(id)} style={{ ...BTN.ghost, width: "100%", marginTop: 14 }}>+ Add a habit here</button>
    </Sheet>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  HABITS  (styled after (Not Boring) Habits: tall capitals, a week of day
//  circles, white for done, and nothing on screen that doesn't need to be)
// ═══════════════════════════════════════════════════════════════════════════
function dayDoneFrac(data, dk) {
  const due = data.tasks.filter(t => !t.archived && isDueOn(t, dk));
  if (!due.length) return null;
  return due.filter(t => isDoneOn(t, dk)).length / due.length;
}

// The last 7 days as circles. Tap one to look at (and fix) that day.
function WeekStrip({ data, today, dk, setDk }) {
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDays(today, -i));
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
      {days.map(d => {
        const f = dayDoneFrac(data, d);
        const all = f != null && f >= 1;
        const sel = d === dk;
        const r = 17, c = 2 * Math.PI * r;
        return (
          <button key={d} onClick={() => setDk(d)} aria-label={prettyDay(d)}
            style={{ background: "transparent", border: "none", padding: 0, cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", width: 42 }}>
            <svg width="40" height="40">
              <circle cx="20" cy="20" r={r} fill={all ? SOLID : sel ? "rgba(244,239,230,0.1)" : "rgba(244,239,230,0.05)"} stroke="none"/>
              {!all && f > 0 && <circle cx="20" cy="20" r={r} fill="none" stroke={SOLID} strokeWidth="2" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 20 20)" strokeLinecap="round"/>}
              {all ? <path d="m13.5 20.5 4.5 4.5 8.5-9" fill="none" stroke={BG} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/>
                : <text x="20" y="24.5" textAnchor="middle" fontFamily={MONO} fontSize="12" fontWeight="700" fill={sel ? SOLID : FAINT}>{Number(d.slice(8))}</text>}
            </svg>
            <div style={{ ...T.label, fontSize: 9, marginTop: 5, color: sel ? SOLID : FAINT }}>{d === today ? "Today" : DOW[dayOfWeek(d)]}</div>
            <div style={{ width: 16, height: 2, borderRadius: 1, marginTop: 4, background: sel ? ACCENT : "transparent" }}/>
          </button>
        );
      })}
    </div>
  );
}

function TodayScreen({ data, today, dk, setDk, onTap, onEdit, onNew }) {
  const live = data.tasks.filter(t => !t.archived);
  const due = live.filter(t => isWeekly(t) || isDueOn(t, dk));
  const off = live.filter(t => !due.includes(t));
  const daily = due.filter(t => !isWeekly(t));
  const doneN = daily.filter(t => isDoneOn(t, dk)).length;
  const back = daysBetween(dk, today);
  return (
    <div style={{ padding: "0 18px 40px" }}>
      <div style={{ padding: "22px 0 14px", display: "flex", alignItems: "flex-end" }}>
        <div style={{ flex: 1 }}>
          <div style={T.label}>{prettyDay(dk)}</div>
          <div style={{ ...T.h1, fontSize: 34, marginTop: 6 }}>{back === 0 ? "Today" : back === 1 ? "Yesterday" : `${back} days ago`}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={T.big(34, doneN && doneN === daily.length ? GOOD : SOLID)}>{doneN}<span style={{ color: FAINT, fontSize: 20 }}>/{daily.length}</span></div>
          <div style={{ ...T.label, marginTop: 3 }}>done</div>
        </div>
      </div>
      <WeekStrip data={data} today={today} dk={dk} setDk={setDk}/>
      {back > 0 && <div style={{ ...T.label, textAlign: "center", margin: "10px 0 0", color: ACCENT }}>Editing a past day. The village replays it.</div>}

      {BUILDINGS.map(b => {
        const list = due.filter(t => t.home === b.id);
        if (!list.length) return null;
        return (
          <div key={b.id} style={{ marginTop: 22 }}>
            <div style={{ ...T.label, color: b.color }}>{b.name}</div>
            {list.map(t => <HabitRow key={t.id} t={t} dk={dk} onTap={() => onTap(t.id, dk)} onEdit={() => onEdit(t.id)}/>)}
          </div>
        );
      })}
      {live.length === 0 && (
        <div style={{ textAlign: "center", padding: "50px 10px 10px" }}>
          <div style={T.h1}>No habits yet</div>
          <div style={{ ...T.label, marginTop: 10, lineHeight: 1.7 }}>Think small. Start with 1 minute, 1 mile, 1 meal.</div>
        </div>
      )}
      <button onClick={() => onNew(null)} style={{ ...BTN.outline, width: "100%", marginTop: 28 }}>New habit</button>
      {off.length > 0 && (
        <div style={{ marginTop: 30 }}>
          <div style={T.label}>Not on today</div>
          {off.map(t => <HabitRow key={t.id} t={t} dk={dk} showHome onTap={() => onTap(t.id, dk)} onEdit={() => onEdit(t.id)}/>)}
        </div>
      )}
    </div>
  );
}

// ── PIECES SHARED BY "NEW HABIT" AND "EDIT HABIT" ───────────────────────────
function DayCircles({ days, onChange }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 4 }}>
      {DOW.map((n, i) => {
        const on = days.includes(i);
        return (
          <button key={i} onClick={() => onChange(on ? days.filter(x => x !== i) : [...days, i].sort())}
            style={{ width: 42, height: 42, borderRadius: 21, border: "none", cursor: "pointer",
              background: on ? SOLID : "rgba(244,239,230,0.09)", color: on ? BG : DIM,
              fontFamily: MONO, fontSize: 13, fontWeight: 700 }}>{n[0]}</button>
        );
      })}
    </div>
  );
}
function EffortCircles({ value, onChange }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
      {[1,2,3,4,5].map(e => {
        const on = value === e;
        return (
          <button key={e} onClick={() => onChange(e)} style={{ flex: 1, background: "transparent", border: "none", cursor: "pointer", padding: 0 }}>
            <div style={{ width: 54, height: 54, margin: "0 auto", borderRadius: 27, display: "flex", alignItems: "center", justifyContent: "center",
              background: on ? SOLID : "rgba(244,239,230,0.08)", color: on ? BG : DIM, fontFamily: DISPLAY, fontSize: 24, fontWeight: 700 }}>{e}</div>
            <div style={{ ...T.label, fontSize: 9, marginTop: 8, color: on ? SOLID : FAINT }}>{EFFORT_NAMES[e]}</div>
          </button>
        );
      })}
    </div>
  );
}
function BuildingPicker({ value, onChange }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
      {BUILDINGS.map(b => {
        const on = value === b.id;
        return (
          <button key={b.id} onClick={() => onChange(b.id)} style={{ background: on ? "rgba(244,239,230,0.08)" : "transparent",
            border: `1.5px solid ${on ? SOLID : HAIR}`, borderRadius: 18, padding: "6px 4px 10px", cursor: "pointer", color: SOLID }}>
            <div style={{ display: "flex", justifyContent: "center" }}><BuildingArt id={b.id} lv={1} size={72}/></div>
            <div style={{ fontFamily: DISPLAY, fontSize: 14, fontWeight: 600, letterSpacing: 0.4, textTransform: "uppercase", marginTop: 2 }}>{b.name}</div>
            <div style={{ ...T.label, fontSize: 8.5, marginTop: 3, color: on ? b.color : FAINT }}>{b.need ? NEEDS.find(n => n.id === b.need).name : "Homes"}</div>
          </button>
        );
      })}
    </div>
  );
}
function OftenPicker({ f, set }) {
  const mode = f.vice ? "avoid" : f.freq === "weekly" ? "weekly" : "days";
  return (
    <div style={{ display: "flex", background: "rgba(244,239,230,0.07)", borderRadius: 999, padding: 3 }}>
      {[["days", "Set days"], ["weekly", "X a week"], ["avoid", "Avoid"]].map(([k, l]) => (
        <button key={k} onClick={() => { set("freq", k === "weekly" ? "weekly" : "daily"); set("vice", k === "avoid"); }}
          style={{ flex: 1, border: "none", borderRadius: 999, padding: "10px 0", cursor: "pointer", fontFamily: MONO, fontSize: 11, fontWeight: 700,
            letterSpacing: 1, textTransform: "uppercase", background: mode === k ? SOLID : "transparent", color: mode === k ? BG : DIM }}>{l}</button>
      ))}
    </div>
  );
}
const blankHabit = (home) => ({ name: "", home: home || null, effort: 3, days: [0,1,2,3,4,5,6], targetReps: 1,
  freq: "daily", weeklyTarget: 3, vice: false });

// ── NEW HABIT: one question per screen ─────────────────────────────────────
const SUGGESTIONS = ["Stretch", "Read 10 pages", "In bed by 11", "Drink water", "Lift", "Meditate", "Cook dinner", "Call mom"];
function NewHabitFlow({ home, onSave, onClose }) {
  const [f, setF] = useState(() => blankHabit(home));
  const [step, setStep] = useState(0);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const days = f.days && f.days.length ? f.days : [0,1,2,3,4,5,6];
  const steps = [
    { title: "Start a new habit", tip: "Think small. Start with 1 minute, 1 mile, 1 meal.", ok: !!f.name.trim(),
      body: (
        <div style={{ textAlign: "center" }}>
          <input value={f.name} onChange={e => set("name", e.target.value)} placeholder="Name your habit" autoFocus
            onKeyDown={e => { if (e.key === "Enter" && f.name.trim()) next(); }}
            style={{ width: "100%", background: "transparent", border: "none", outline: "none", textAlign: "center", color: SOLID,
              fontFamily: DISPLAY, fontSize: 34, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.6, caretColor: ACCENT }}/>
          {!f.name && (
            <div style={{ marginTop: 14 }}>
              {SUGGESTIONS.map(s => (
                <div key={s} onClick={() => set("name", s)} style={{ fontFamily: DISPLAY, fontSize: 26, fontWeight: 600, textTransform: "uppercase",
                  color: "rgba(244,239,230,0.28)", lineHeight: 1.35, cursor: "pointer" }}>{s}</div>
              ))}
            </div>
          )}
        </div>
      ) },
    { title: "Where does it live?", tip: "Each building looks after one need of your villagers.", ok: !!f.home,
      body: <BuildingPicker value={f.home} onChange={v => set("home", v)}/> },
    { title: "How hard is it?", tip: `Worth ${xpFor(f.effort)} XP a day. Missing it costs the same.`, ok: true,
      body: <EffortCircles value={f.effort} onChange={v => set("effort", v)}/> },
    { title: "Set a routine", tip: "Cues matter when learning a new habit. You can change this later.", ok: f.vice || f.freq === "weekly" || days.length > 0,
      body: (
        <div>
          <OftenPicker f={f} set={set}/>
          <div style={{ marginTop: 26 }}>
            {!f.vice && f.freq !== "weekly" && <DayCircles days={days} onChange={v => set("days", v)}/>}
            {f.freq === "weekly" && !f.vice && <Stepper label="Times a week" value={f.weeklyTarget || 3} min={1} max={7} onChange={v => set("weeklyTarget", v)}/>}
            {!f.vice && f.freq !== "weekly" && <Stepper label="Taps to finish" value={f.targetReps || 1} min={1} max={20} onChange={v => set("targetReps", v)}/>}
            {f.vice && <div style={{ ...T.label, textAlign: "center", lineHeight: 1.7 }}>A day you leave it alone counts as done. Tap it only if you slip.</div>}
          </div>
        </div>
      ) },
  ];
  const s = steps[step];
  function next() {
    if (!s.ok) return;
    if (step === 0 && !f.home) set("home", guessHome({ name: f.name }));
    if (step < steps.length - 1) setStep(step + 1);
    else onSave({ ...f, name: f.name.trim(), days });
  }
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 75, background: "radial-gradient(70% 45% at 50% 42%, #2a2824 0%, #121110 70%)",
      display: "flex", flexDirection: "column", paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 8px" }}>
        <button onClick={() => step ? setStep(step - 1) : onClose()} aria-label="Back" style={{ width: 48, height: 48, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon name="back" size={24}/>
        </button>
        <div style={{ display: "flex", gap: 6 }}>
          {steps.map((_, i) => <div key={i} style={{ width: i === step ? 18 : 6, height: 6, borderRadius: 3, background: i === step ? SOLID : "rgba(244,239,230,0.2)", transition: "width .2s" }}/>)}
        </div>
        <button onClick={onClose} aria-label="Close" style={{ width: 48, height: 48, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon name="close" size={22}/>
        </button>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: "18px 22px 10px", display: "flex", flexDirection: "column" }}>
        <div style={{ ...T.h1, textAlign: "center" }}>{s.title}</div>
        <div style={{ ...T.label, textAlign: "center", marginTop: 12, lineHeight: 1.7, padding: "0 10px" }}>{s.tip}</div>
        <div style={{ marginTop: 34 }}>{s.body}</div>
      </div>
      <div style={{ padding: "12px 22px 18px" }}>
        <button onClick={next} disabled={!s.ok} style={{ ...BTN.outline, width: "100%", opacity: s.ok ? 1 : 0.3 }}>
          {step < steps.length - 1 ? "Continue" : "Add habit"}
        </button>
      </div>
    </div>
  );
}

// ── EDITING A HABIT: everything on one page, like a settings screen ─────────
function HabitEditor({ data, id, home, onSave, onDelete, onClose }) {
  const orig = id ? data.tasks.find(t => t.id === id) : null;
  const [f, setF] = useState(() => orig ? { ...orig } : blankHabit(home));
  const [sure, setSure] = useState(false);
  if (!orig) return <NewHabitFlow home={home} onSave={onSave} onClose={onClose}/>;
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const days = Array.isArray(f.days) && f.days.length ? f.days : [0,1,2,3,4,5,6];
  const Row = ({ label, children }) => (
    <div style={{ padding: "16px 0", borderBottom: `1px solid ${HAIR}` }}>
      <div style={{ ...T.label, marginBottom: 12 }}>{label}</div>{children}
    </div>
  );
  return (
    <Sheet title="Edit habit" onClose={onClose} full>
      <Row label="Name">
        <input value={f.name} onChange={e => set("name", e.target.value)}
          style={{ width: "100%", boxSizing: "border-box", background: "transparent", border: "none", outline: "none", color: SOLID,
            fontFamily: DISPLAY, fontSize: 26, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, padding: 0, caretColor: ACCENT }}/>
      </Row>
      <Row label="Building"><BuildingPicker value={f.home} onChange={v => set("home", v)}/></Row>
      <Row label={`Effort · ${xpFor(f.effort)} XP`}><EffortCircles value={f.effort} onChange={v => set("effort", v)}/></Row>
      <Row label="Routine">
        <OftenPicker f={f} set={set}/>
        <div style={{ marginTop: 16 }}>
          {!f.vice && f.freq !== "weekly" && <DayCircles days={days} onChange={v => set("days", v)}/>}
          {f.freq === "weekly" && !f.vice && <Stepper label="Times a week" value={f.weeklyTarget || 3} min={1} max={7} onChange={v => set("weeklyTarget", v)}/>}
          {!f.vice && f.freq !== "weekly" && <Stepper label="Taps to finish" value={f.targetReps || 1} min={1} max={20} onChange={v => set("targetReps", v)}/>}
        </div>
      </Row>
      <button onClick={() => f.name.trim() && onSave({ ...f, name: f.name.trim(), days })} style={{ ...BTN.solid, width: "100%", marginTop: 22 }}>Save</button>
      <button onClick={() => sure ? onDelete(orig.id) : setSure(true)}
        style={{ ...BTN.quiet, width: "100%", marginTop: 10, color: BAD }}>
        {sure ? "Tap again to delete it and its history" : "Delete habit"}
      </button>
    </Sheet>
  );
}
function Stepper({ label, value, min, max, onChange }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 12 }}>
      <div style={{ ...T.body, flex: 1 }}>{label}</div>
      <button onClick={() => onChange(Math.max(min, value - 1))} style={{ ...BTN.ghost, padding: "8px 14px" }}>−</button>
      <div style={{ ...T.big(22), width: 34, textAlign: "center" }}>{value}</div>
      <button onClick={() => onChange(Math.min(max, value + 1))} style={{ ...BTN.ghost, padding: "8px 14px" }}>+</button>
    </div>
  );
}

function SettingsSheet({ data, today, update, onClose }) {
  const ds = dayStartOf(data);
  const pause = activePause(data, today);
  const wait = nextPauseDay(data, today);
  const [len, setLen] = useState(7);
  const backup = () => {
    try {
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `village-backup-${today}.json`;
      a.click();
    } catch {}
  };
  return (
    <Sheet title="Settings" onClose={onClose}>
      <div style={{ ...T.label, margin: "6px 0 8px" }}>When does your day end?</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {[0,1,2,3,4,5,6].map(h => (
          <button key={h} onClick={() => update(d => ({ ...d, settings: { ...d.settings, dayStart: h } }))}
            style={BTN.chip(ds === h)}>{fmtHour(h)}</button>
        ))}
      </div>
      <div style={{ ...T.small, marginTop: 8 }}>Anything you log before {fmtHour(ds)} counts for the day before. The village settles up at {fmtHour(ds)} too.</div>

      <div style={{ ...T.label, margin: "26px 0 8px" }}>Pause the village</div>
      {pause ? (
        <>
          <div style={T.body}>Paused through {prettyDay(pause.to)}.</div>
          <button onClick={() => update(d => endPause(d, today))} style={{ ...BTN.ghost, width: "100%", marginTop: 10 }}>End pause after tonight</button>
        </>
      ) : wait ? (
        <div style={T.body}>You can pause again on {prettyDay(wait)}.</div>
      ) : (
        <>
          <div style={T.body}>For vacations or sick days. Logging still earns XP, missed habits cost nothing, and the village stays exactly as it is. Up to {PAUSE_MAX} days, then a {PAUSE_GAP}-day wait before the next one.</div>
          <Stepper label="Days" value={len} min={1} max={PAUSE_MAX} onChange={setLen}/>
          <button onClick={() => update(d => startPause(d, today, len))} style={{ ...BTN.solid, width: "100%", marginTop: 12 }}>
            Pause from today through {prettyDay(addDays(today, len - 1))}
          </button>
        </>
      )}

      <div style={{ ...T.label, margin: "26px 0 8px" }}>Your data</div>
      <div style={T.body}>Saved online after every change, plus a copy on this phone each day.</div>
      <button onClick={backup} style={{ ...BTN.ghost, width: "100%", marginTop: 10 }}>Download a backup file</button>
    </Sheet>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  TRAINING  (a timer tied to a habit; finishing one doubles its XP today)
//  The running timer is kept on the phone by its start time, so closing the
//  app does not stop it: open it again and the clock has kept going.
// ═══════════════════════════════════════════════════════════════════════════
const TIMER_KEY = "life-rpg-timer";
const readTimer = () => { try { return JSON.parse(localStorage.getItem(TIMER_KEY) || "null"); } catch { return null; } };
const writeTimer = (t) => { try { t ? localStorage.setItem(TIMER_KEY, JSON.stringify(t)) : localStorage.removeItem(TIMER_KEY); } catch {} };

// Total seconds the clock has run (not counting time on pause).
function elapsedOf(tm, now) {
  if (!tm) return 0;
  return (tm.acc || 0) + (tm.runningSince ? (now - tm.runningSince) / 1000 : 0);
}
// Where an interval timer is: which round, work or rest, seconds left.
function phaseOf(tm, el) {
  if (tm.mode !== "intervals") return { phase: "up", left: null, round: 1, workDone: el, over: false };
  const W = tm.work * 60, R = tm.rest * 60, N = tm.rounds;
  const cycle = W + R;
  const total = N * W + (N - 1) * R;
  if (el >= total) return { phase: "done", left: 0, round: N, workDone: N * W, over: true };
  const round = Math.floor(el / cycle) + 1;
  const into = el - (round - 1) * cycle;
  const workDone = (round - 1) * W + Math.min(into, W);
  if (into < W) return { phase: "work", left: W - into, round, workDone, over: false };
  return { phase: "rest", left: cycle - into, round, workDone, over: false };
}
function beep(freq = 880, ms = 180) {
  try {
    const A = window.AudioContext || window.webkitAudioContext;
    const ctx = beep.ctx || (beep.ctx = new A());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    o.start(); o.stop(ctx.currentTime + ms / 1000);
  } catch {}
  try { navigator.vibrate && navigator.vibrate(120); } catch {}
}

function TrainScreen({ data, today, update, toast }) {
  const habits = data.tasks.filter(t => !t.archived && !t.vice);
  const [tm, setTm] = useState(() => readTimer());
  const [pick, setPick] = useState(() => (readTimer() || {}).habit || null);
  const [mode, setMode] = useState("up");
  const [work, setWork] = useState(25), [rest, setRest] = useState(5), [rounds, setRounds] = useState(4);
  const [now, setNow] = useState(Date.now());
  const lastPhase = useRef(null);

  useEffect(() => {
    if (!tm || !tm.runningSince) return;
    const it = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(it);
  }, [tm]);

  const save = (next) => { setTm(next); writeTimer(next); };
  const el = elapsedOf(tm, now);
  const ph = tm ? phaseOf(tm, el) : null;

  // Beep when an interval changes over, and finish by itself at the end.
  useEffect(() => {
    if (!tm || !ph) return;
    const key = ph.phase + ph.round;
    if (lastPhase.current && lastPhase.current !== key) beep(ph.phase === "rest" ? 520 : 880);
    lastPhase.current = key;
    if (ph.over) finish(true);
  });

  const start = () => {
    if (!pick) return;
    beep(660, 60);
    save({ habit: pick, mode: mode === "intervals" ? "intervals" : "up", work, rest, rounds,
      dk: today, acc: 0, runningSince: Date.now(), startedAt: Date.now() });
    setNow(Date.now());
  };
  const pauseResume = () => {
    if (!tm) return;
    if (tm.runningSince) save({ ...tm, acc: elapsedOf(tm, Date.now()), runningSince: null });
    else save({ ...tm, runningSince: Date.now() });
  };
  const finish = (auto) => {
    const cur = readTimer();
    if (!cur) return;
    const p = phaseOf(cur, elapsedOf(cur, Date.now()));
    const sec = Math.round(cur.mode === "intervals" ? p.workDone : elapsedOf(cur, Date.now()));
    writeTimer(null); setTm(null); lastPhase.current = null;
    if (sec < 60) { toast("Under a minute, so it wasn't saved"); return; }
    const session = { id: "s" + Date.now().toString(36), habit: cur.habit, dk: cur.dk, sec, at: new Date(cur.startedAt).toISOString() };
    update(d => {
      let n = { ...d, town: { ...d.town, sessions: [...(d.town.sessions || []), session] } };
      const t = n.tasks.find(x => x.id === cur.habit);
      if (t && !isWeekly(t) && !isDoneOn(t, cur.dk)) n = setReps(n, t.id, cur.dk, targetOf(t));
      if (t && isWeekly(t) && getReps(t, cur.dk) === 0) n = setReps(n, t.id, cur.dk, 1);
      return n;
    });
    const t = data.tasks.find(x => x.id === cur.habit);
    beep(990, 300);
    toast(`${fmtMin(sec / 60)} on ${t ? t.name : "training"}: double XP`);
    void auto;
  };
  const cancel = () => { writeTimer(null); setTm(null); lastPhase.current = null; };

  const habit = tm ? data.tasks.find(t => t.id === tm.habit) : null;
  if (tm) {
    const color = ph.phase === "rest" ? "#8fa8e0" : ACCENT;
    const big = ph.phase === "up" ? fmtClock(el) : fmtClock(Math.ceil(ph.left));
    return (
      <div style={{ padding: "0 16px 30px", minHeight: "100%", display: "flex", flexDirection: "column" }}>
        <div style={{ textAlign: "center", padding: "24px 0 0" }}>
          <div style={T.label}>Training</div>
          <div style={{ ...T.h1, marginTop: 6 }}>{habit ? habit.name : "Habit"}</div>
          {habit && <div style={{ ...T.small, marginTop: 4, color: buildingById(habit.home).color }}>{buildingById(habit.home).name}</div>}
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "30px 0" }}>
          {ph.phase !== "up" && (
            <div style={{ ...T.label, color, fontSize: 13, marginBottom: 10 }}>
              {ph.phase === "work" ? "Work" : "Rest"} · round {ph.round} of {tm.rounds}
            </div>
          )}
          <div style={{ ...T.big(84, tm.runningSince ? SOLID : FAINT), letterSpacing: -3 }}>{big}</div>
          {ph.phase !== "up" && <div style={{ ...T.small, marginTop: 12 }}>Total work: {fmtClock(ph.workDone)}</div>}
          {!tm.runningSince && <div style={{ ...T.small, marginTop: 12, color: ACCENT }}>Paused</div>}
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={pauseResume} style={{ ...BTN.ghost, flex: 1, padding: "16px 0" }}>{tm.runningSince ? "Pause" : "Resume"}</button>
          <button onClick={() => finish(false)} style={{ ...BTN.solid, flex: 1.4, padding: "16px 0" }}>Finish</button>
        </div>
        <button onClick={cancel} style={{ background: "none", border: "none", color: FAINT, fontFamily: FONT, fontSize: 13, marginTop: 14, cursor: "pointer" }}>
          Throw this session away
        </button>
      </div>
    );
  }

  const todaySecs = (data.town.sessions || []).filter(s => s.dk === today).reduce((a, s) => a + s.sec, 0);
  return (
    <div style={{ padding: "0 16px 30px" }}>
      <div style={{ padding: "18px 0 6px" }}>
        <div style={T.label}>Training</div>
        <div style={{ ...T.h1, marginTop: 4 }}>Put the phone down</div>
        <div style={{ ...T.body, marginTop: 6 }}>Time a habit and it earns <b style={{ color: ACCENT }}>double XP</b> today. {todaySecs > 0 && `${fmtMin(todaySecs / 60)} trained today.`}</div>
      </div>

      <div style={{ ...T.label, margin: "20px 0 8px" }}>1. Which habit?</div>
      {habits.length === 0 && <div style={T.body}>Add a habit first.</div>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {habits.map(t => (
          <button key={t.id} onClick={() => setPick(t.id)} style={BTN.chip(pick === t.id, buildingById(t.home).color)}>{t.name}</button>
        ))}
      </div>

      <div style={{ ...T.label, margin: "22px 0 8px" }}>2. What kind of timer?</div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => setMode("up")} style={{ ...BTN.chip(mode === "up"), flex: 1, padding: "12px 0" }}>Count up</button>
        <button onClick={() => setMode("intervals")} style={{ ...BTN.chip(mode === "intervals"), flex: 1, padding: "12px 0" }}>Countdown / intervals</button>
      </div>
      {mode === "up" && <div style={{ ...T.small, marginTop: 8 }}>Runs until you tap Finish.</div>}
      {mode === "intervals" && (
        <div style={{ ...CARD, marginTop: 12 }}>
          <Stepper label="Work (minutes)" value={work} min={1} max={120} onChange={setWork}/>
          <Stepper label="Rest (minutes)" value={rest} min={0} max={30} onChange={setRest}/>
          <Stepper label="Rounds" value={rounds} min={1} max={20} onChange={setRounds}/>
          <div style={{ ...T.small, marginTop: 10 }}>
            {rounds === 1 ? `A single ${work}-minute countdown.` : `${rounds} × ${work} min with ${rest} min breaks. ${fmtMin(rounds * work + (rounds - 1) * rest)} in all.`} Only work time counts.
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 12, flexWrap: "wrap" }}>
            {[[25,5,4,"Focus 25/5"],[50,10,2,"Deep 50/10"],[1,1,10,"Sets 1/1 ×10"],[20,0,1,"20 min"]].map(([w,r,n,l]) => (
              <button key={l} onClick={() => { setWork(w); setRest(r); setRounds(n); }} style={BTN.chip(false)}>{l}</button>
            ))}
          </div>
        </div>
      )}
      <button onClick={start} disabled={!pick} style={{ ...BTN.solid, width: "100%", marginTop: 22, padding: "17px 0", fontSize: 17, opacity: pick ? 1 : 0.4 }}>
        Start
      </button>
    </div>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  TIME  (where your trained minutes went)
// ═══════════════════════════════════════════════════════════════════════════
function StatsScreen({ data, today }) {
  const [range, setRange] = useState("week");
  const sessions = data.town.sessions || [];
  const from = range === "today" ? today : range === "week" ? addDays(today, -6) : range === "month" ? addDays(today, -29) : "0000-00-00";
  const inRange = (s) => s.dk >= from && s.dk <= today;
  const total = sessions.filter(inRange).reduce((a, s) => a + s.sec, 0) / 60;
  const byHabit = minutesBy(data, s => s.habit, inRange);
  const byHome = {};
  for (const [hid, m] of Object.entries(byHabit)) {
    const t = data.tasks.find(x => x.id === hid);
    const h = t ? t.home : "hall";
    byHome[h] = (byHome[h] || 0) + m;
  }
  const habitRows = Object.entries(byHabit).sort((a, b) => b[1] - a[1]);
  const maxH = habitRows.length ? habitRows[0][1] : 1;
  const longest = sessions.filter(inRange).sort((a, b) => b.sec - a.sec)[0];
  const n = sessions.filter(inRange).length;

  // 12 weeks of days, minutes per day, as a grid
  const perDay = minutesBy(data, s => s.dk);
  const startGrid = addDays(weekStart(today), -77);
  const cols = [];
  for (let w = 0; w < 12; w++) {
    const col = [];
    for (let i = 0; i < 7; i++) { const dk = addDays(startGrid, w * 7 + i); col.push({ dk, m: perDay[dk] || 0, future: dk > today }); }
    cols.push(col);
  }
  const heat = (m) => m <= 0 ? "rgba(244,239,230,0.06)" : m < 15 ? "rgba(242,169,59,0.30)" : m < 45 ? "rgba(242,169,59,0.55)" : m < 90 ? "rgba(242,169,59,0.8)" : ACCENT;

  return (
    <div style={{ padding: "0 16px 30px" }}>
      <div style={{ padding: "18px 0 10px" }}>
        <div style={T.label}>Time</div>
        <div style={{ ...T.h1, marginTop: 4 }}>Where your time went</div>
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
        {[["today","Today"],["week","7 days"],["month","30 days"],["all","All"]].map(([k, l]) => (
          <button key={k} onClick={() => setRange(k)} style={{ ...BTN.chip(range === k), flex: 1, textAlign: "center" }}>{l}</button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 10 }}>
        <Stat label="Trained" value={fmtMin(total)}/>
        <Stat label="Sessions" value={n}/>
        <Stat label="Longest" value={longest ? fmtMin(longest.sec / 60) : "-"}/>
      </div>

      <div style={{ ...T.label, margin: "22px 0 8px" }}>Last 12 weeks</div>
      <div style={{ ...CARD, display: "flex", gap: 4, justifyContent: "space-between" }}>
        {cols.map((col, i) => (
          <div key={i} style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
            {col.map(c => (
              <div key={c.dk} title={`${c.dk}: ${fmtMin(c.m)}`} style={{ aspectRatio: "1 / 1", borderRadius: 3,
                background: c.future ? "transparent" : heat(c.m), outline: c.dk === today ? `1.5px solid ${SOLID}` : "none" }}/>
            ))}
          </div>
        ))}
      </div>

      <div style={{ ...T.label, margin: "22px 0 8px" }}>By building</div>
      <div style={CARD}>
        {BUILDINGS.filter(b => byHome[b.id]).length === 0 && <div style={T.body}>No sessions yet. Start one on the Train tab.</div>}
        {BUILDINGS.filter(b => byHome[b.id]).sort((a, b) => byHome[b.id] - byHome[a.id]).map(b => (
          <div key={b.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 0" }}>
            <div style={{ width: 86, ...T.body, color: b.color, fontWeight: 750 }}>{b.name}</div>
            <div style={{ flex: 1 }}><Bar pct={(byHome[b.id] / total) * 100} color={b.color} h={8}/></div>
            <div style={{ width: 58, textAlign: "right", ...T.small, color: SOLID }}>{fmtMin(byHome[b.id])}</div>
          </div>
        ))}
      </div>

      <div style={{ ...T.label, margin: "22px 0 8px" }}>By habit</div>
      <div style={CARD}>
        {habitRows.length === 0 && <div style={T.body}>Nothing in this range.</div>}
        {habitRows.map(([hid, m]) => {
          const t = data.tasks.find(x => x.id === hid);
          const c = t ? buildingById(t.home).color : FAINT;
          return (
            <div key={hid} style={{ padding: "7px 0" }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}>
                <span style={{ ...T.body, color: SOLID, fontWeight: 700 }}>{t ? t.name : "Deleted habit"}</span>
                <span style={{ ...T.small, color: SOLID }}>{fmtMin(m)}</span>
              </div>
              <Bar pct={(m / maxH) * 100} color={c}/>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//  CALENDAR
// ═══════════════════════════════════════════════════════════════════════════
function dayScore(data, dk) {
  const due = data.tasks.filter(t => !t.archived && isDueOn(t, dk));
  if (!due.length) return null;
  return due.filter(t => isDoneOn(t, dk)).length / due.length;
}
function CalendarScreen({ data, today, onPickDay }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const lead = (dayOfWeek(first) + 6) % 7;
  const count = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= count; d++) cells.push(`${month}-${pad2(d)}`);
  const shift = (n) => { const dt = new Date(y, m - 1 + n, 1); setMonth(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`); };
  const [sel, setSel] = useState(today);
  const due = data.tasks.filter(t => !t.archived && isDueOn(t, sel));
  const paused = isPausedOn(data, sel);
  const mins = (data.town.sessions || []).filter(s => s.dk === sel).reduce((a, s) => a + s.sec, 0) / 60;
  return (
    <div style={{ padding: "0 16px 30px" }}>
      <div style={{ display: "flex", alignItems: "center", padding: "18px 0 12px" }}>
        <button onClick={() => shift(-1)} style={{ ...BTN.ghost, padding: "8px 13px" }}>‹</button>
        <div style={{ flex: 1, textAlign: "center", ...T.h2 }}>{MONTHS[m - 1]} {y}</div>
        <button onClick={() => shift(1)} style={{ ...BTN.ghost, padding: "8px 13px" }}>›</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 5 }}>
        {["M","T","W","T","F","S","S"].map((l, i) => <div key={i} style={{ ...T.label, textAlign: "center", paddingBottom: 4 }}>{l}</div>)}
        {cells.map((dk, i) => {
          if (!dk) return <div key={i}/>;
          const s = dk <= today ? dayScore(data, dk) : null;
          const bg = s == null ? BG_UP : s >= 1 ? GOOD : s >= 0.5 ? ACCENT : s > 0 ? "rgba(239,106,85,0.6)" : "rgba(239,106,85,0.25)";
          return (
            <button key={dk} onClick={() => setSel(dk)} style={{ aspectRatio: "1 / 1", borderRadius: 10, border: dk === sel ? `2px solid ${SOLID}` : `1px solid ${HAIR}`,
              background: bg, color: s != null && s >= 0.5 ? "#15120a" : DIM, fontFamily: FONT, fontSize: 13, fontWeight: 800,
              cursor: "pointer", opacity: dk > today ? 0.35 : 1, position: "relative", padding: 0 }}>
              {Number(dk.slice(8))}
              {isPausedOn(data, dk) && <span style={{ position: "absolute", top: 3, right: 3 }}><Icon name="pause" size={9}/></span>}
            </button>
          );
        })}
      </div>
      <div style={{ ...CARD, marginTop: 16 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <div style={T.h2}>{prettyDay(sel)}</div>
          <div style={T.small}>{paused ? "Paused · " : ""}{mins > 0 ? `${fmtMin(mins)} trained` : ""}</div>
        </div>
        {due.length === 0 && <div style={{ ...T.body, marginTop: 8 }}>Nothing was due.</div>}
        {due.map(t => (
          <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: `1px solid ${HAIR}` }}>
            <span style={{ width: 20, color: isDoneOn(t, sel) ? GOOD : sel < today ? BAD : FAINT, fontWeight: 900 }}>{isDoneOn(t, sel) ? "✓" : sel < today ? "✕" : "·"}</span>
            <span style={{ ...T.body, color: SOLID, flex: 1 }}>{t.name}</span>
            <span style={{ ...T.small, color: buildingById(t.home).color }}>{buildingById(t.home).name}</span>
          </div>
        ))}
        {sel <= today && daysBetween(sel, today) <= 7 && (
          <button onClick={() => onPickDay(sel)} style={{ ...BTN.ghost, width: "100%", marginTop: 12 }}>Change this day</button>
        )}
      </div>
    </div>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE APP
// ═══════════════════════════════════════════════════════════════════════════
const TABS = [
  { id: "village", label: "Village", icon: "village" },
  { id: "today",   label: "Habits",  icon: "habits" },
  { id: "train",   label: "Train",   icon: "train" },
  { id: "stats",   label: "Time",    icon: "time" },
  { id: "calendar",label: "Calendar",icon: "calendar" },
];

export default function App() {
  const { data, update, err, status, retry, reload } = useSave();
  const [tab, setTab] = useState(() => { try { return (readTimer() && "train") || localStorage.getItem("life-rpg-tab") || "village"; } catch { return "village"; } });
  const [clock, setClock] = useState(Date.now());
  const [dk, setDk] = useState(null);           // the day the Habits tab shows
  const [open, setOpen] = useState(null);       // a building
  const [edit, setEdit] = useState(undefined);  // { id } or { home } for new
  const [settings, setSettings] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);

  // Paint the whole page dark, so no strip of another color shows at the
  // edges or when you pull the page past its end.
  useEffect(() => {
    try {
      document.documentElement.style.background = BG;
      document.body.style.background = BG;
      document.body.style.overscrollBehavior = "none";
      document.documentElement.style.overscrollBehavior = "none";
      let m = document.querySelector('meta[name="theme-color"]');
      if (!m) { m = document.createElement("meta"); m.name = "theme-color"; document.head.appendChild(m); }
      m.content = BG;
    } catch {}
  }, []);
  useEffect(() => { try { localStorage.setItem("life-rpg-tab", tab); } catch {} }, [tab]);
  useEffect(() => { const it = setInterval(() => setClock(Date.now()), 30000); return () => clearInterval(it); }, []);

  const today = data ? todayKey(dayStartOf(data), clock) : null;
  const shownDay = dk && today && dk <= today ? dk : today;
  const sim = useMemo(() => data ? simulate(data, today) : null, [data, today]);

  const toast = useCallback((m) => { setToastMsg(m); setTimeout(() => setToastMsg(null), 2600); }, []);
  const tap = useCallback((id, day) => update(d => tapHabit(d, id, day || todayKey(dayStartOf(d)))), [update]);
  const saveHabit = (h) => {
    update(d => {
      if (h.id && d.tasks.some(t => t.id === h.id)) return { ...d, tasks: d.tasks.map(t => t.id === h.id ? { ...t, ...h } : t) };
      const id = "h" + Date.now().toString(36);
      return { ...d, tasks: [...d.tasks, { ...h, id, completions: {}, createdAt: new Date().toISOString(), startDate: todayKey(dayStartOf(d)), order: d.tasks.length }] };
    });
    setEdit(undefined);
  };
  const deleteHabit = (id) => { update(d => ({ ...d, tasks: d.tasks.filter(t => t.id !== id) })); setEdit(undefined); };

  if (err) return (
    <Center>
      <div style={{ ...T.h1, marginBottom: 10 }}>Couldn't reach your save</div>
      <div style={{ ...T.body, marginBottom: 18 }}>Nothing was changed, so nothing is lost. Check your connection and try again.</div>
      <button onClick={reload} style={BTN.solid}>Try again</button>
    </Center>
  );
  if (!data || !sim) return <Center><div style={T.label}>Opening the gates…</div></Center>;

  return (
    <div style={{ position: "fixed", inset: 0, background: BG, color: SOLID, fontFamily: FONT,
      display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div key={tab} style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch",
        paddingTop: "env(safe-area-inset-top, 0px)", overscrollBehavior: "contain" }}>
        <div style={{ maxWidth: 560, margin: "0 auto", minHeight: "100%" }}>
          {status === "failed" && (
            <div onClick={retry} style={{ margin: "10px 16px 0", padding: "10px 14px", borderRadius: 12, background: "rgba(239,106,85,0.15)",
              border: `1px solid ${BAD}`, ...T.body, color: SOLID, cursor: "pointer" }}>
              Your last change didn't save. Tap to try again.
            </div>
          )}
          {tab === "village" && <VillageScreen data={data} sim={sim} dk={today} today={today} status={status}
            onOpen={setOpen} onSettings={() => setSettings(true)}/>}
          {tab === "today" && <TodayScreen data={data} today={today} dk={shownDay} setDk={setDk}
            onTap={tap} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}/>}
          {tab === "train" && <TrainScreen data={data} today={today} update={update} toast={toast}/>}
          {tab === "stats" && <StatsScreen data={data} today={today}/>}
          {tab === "calendar" && <CalendarScreen data={data} today={today} onPickDay={(d) => { setDk(d); setTab("today"); }}/>}
        </div>
      </div>

      <nav style={{ flexShrink: 0, display: "flex", background: BG, borderTop: `1px solid ${HAIR}`,
        paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
        {TABS.map(t => {
          const on = tab === t.id;
          return (
            <button key={t.id} onClick={() => { setTab(t.id); if (t.id === "today") setDk(null); }}
              style={{ flex: 1, background: "transparent", border: "none", padding: "11px 0 9px", cursor: "pointer",
                color: on ? SOLID : FAINT, fontFamily: FONT, position: "relative" }}>
              {on && <div style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 22, height: 2, borderRadius: 1, background: ACCENT }}/>}
              <div style={{ display: "flex", justifyContent: "center" }}><Icon name={t.icon} size={22} stroke={on ? 2.1 : 1.7}/></div>
              <div style={{ fontFamily: MONO, fontSize: 9, fontWeight: 700, letterSpacing: 1.1, textTransform: "uppercase", marginTop: 5 }}>{t.label}</div>
            </button>
          );
        })}
      </nav>

      {open && <BuildingSheet data={data} sim={sim} id={open} dk={today} onClose={() => setOpen(null)}
        onTap={(id) => tap(id, today)} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}/>}
      {edit !== undefined && <HabitEditor data={data} id={edit.id} home={edit.home}
        onSave={saveHabit} onDelete={deleteHabit} onClose={() => setEdit(undefined)}/>}
      {settings && <SettingsSheet data={data} today={today} update={update} onClose={() => setSettings(false)}/>}
      {toastMsg && (
        <div style={{ position: "fixed", left: 16, right: 16, bottom: "calc(env(safe-area-inset-bottom, 0px) + 76px)", zIndex: 90,
          display: "flex", justifyContent: "center", pointerEvents: "none" }}>
          <div style={{ background: SOLID, color: BG, borderRadius: 14, padding: "12px 16px", fontFamily: FONT, fontSize: 14, fontWeight: 750,
            boxShadow: "0 8px 30px rgba(0,0,0,0.4)" }}>{toastMsg}</div>
        </div>
      )}
    </div>
  );
}
function Center({ children }) {
  return (
    <div style={{ position: "fixed", inset: 0, background: BG, display: "flex", alignItems: "center", justifyContent: "center", padding: 30 }}>
      <div style={{ maxWidth: 380, textAlign: "center" }}>{children}</div>
    </div>
  );
}
