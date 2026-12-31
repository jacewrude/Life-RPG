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
    blurb:"Holds no habits itself. Every habit you do, in every building, helps it grow." },
  { id:"ramen",   name:"Ramen Shop", need:"fed",     art:["ramen"],           color:"#e2622a",
    blurb:"Habits about food: eating well, cooking, drinking water." },
  { id:"inn",     name:"Inn",        need:"rested",  art:["inn"],             color:"#d9a066",
    blurb:"Habits about rest: sleep, winding down, no screens in bed." },
  { id:"clinic",  name:"Clinic",     need:"healthy", art:["clinic"],          color:"#6cc49a",
    blurb:"Habits about health: vitamins, stretching, doctor stuff. It also helps sick villagers get better a little faster." },
  { id:"dojo",    name:"Dojo",       need:"fit",     art:["dojo"],            color:"#d95a4a",
    blurb:"Habits about exercise: lifting, running, anything physical." },
  { id:"library", name:"Library",    need:"learning",art:["library","academy"],color:"#8fa8e0",
    blurb:"Habits about learning: reading, studying, practising a skill." },
  { id:"bath",    name:"Bathhouse",  need:"fun",     art:["bathhouse"],       color:"#5ec2c9",
    blurb:"Habits that bring peace: hobbies, friends, fun, meditation, anything that recharges you." },
];
const BUILDING_IDS = BUILDINGS.map(b => b.id);
const buildingById = (id) => BUILDINGS.find(b => b.id === id) || BUILDINGS[0];

// Each need drains at its own speed: food goes fastest, health slowest
// (health mostly falls when people are hungry or tired).
const NEEDS = [
  // full = what 100 means, empty = what 0 means. color matches its building.
  { id:"fed",      name:"Hunger",    home:"ramen",   decay: 10, color:"#e2622a", full:"full belly",    empty:"starving" },
  { id:"rested",   name:"Sleep",     home:"inn",     decay: 10, color:"#d9a066", full:"well rested",   empty:"exhausted" },
  { id:"healthy",  name:"Health",    home:"clinic",  decay: 10, color:"#6cc49a", full:"in great shape",empty:"very unwell" },
  { id:"fit",      name:"Exercise",  home:"dojo",    decay: 10, color:"#d95a4a", full:"strong",        empty:"out of shape" },
  { id:"learning", name:"Education", home:"library", decay: 10, color:"#8fa8e0", full:"sharp",         empty:"bored stiff" },
  { id:"fun",      name:"Peace",     home:"bath",    decay: 10, color:"#5ec2c9", full:"calm, happy and whole", empty:"stressed and empty",
    about:"Their all-round wellbeing: fun, joy, calm, and time with the people they love." },
];

// ── THE NUMBERS ────────────────────────────────────────────────────────────
// Every tunable number lives here, in one place.
const EFFORT_NAMES = ["", "Easy", "Light", "Solid", "Hard", "Brutal"];
const xpFor = (effort) => 2 * Math.max(1, Math.min(5, Math.round(Number(effort)) || 3));

// Levels run 0 to 5. Level 0 is a run-down building: what you get when its
// XP falls to almost nothing. The index in each list IS the level.
const MAX_LV   = 5;
const BUILD_XP = [0, 20, 60, 200, 500, 1000];      // XP needed to reach each level
const HALL_XP  = [0, 50, 150, 500, 1200, 2500];    // Town Hall counts ALL your XP
// How the nightly maths works, in one line:
//   every bar changes by  GAIN[level] x (share of the building's XP you did) − DECAY
// Do half a building's habits (by XP) at level 0 and its bar holds steady.
// Do them all and it climbs. Do none and it drops 10. Higher levels give
// more, so a built-up village forgives the odd slip.
const DECAY    = 10;                              // every bar drops this much a night
const GAIN     = [20, 22, 24, 26, 28, 30];        // what a building adds when ALL its habits are done
const SICK_DRAIN = 5;                             // a sick villager loses this much more, on every bar
const HOMES    = [3, 4, 6, 8, 11, 15];            // homes, by Town Hall level
const LEVEL_NAMES = ["Run-down", "Humble", "Growing", "Busy", "Thriving", "Legendary"];
const MISS_COST = 1;         // a missed habit takes back exactly what doing it pays
const KEEPER_BONUS = 10;     // a shopkeeper's happiness when their shop is fully open (or minus, when closed)

const START_POP    = 3;
const START_NEED   = 70;

// Getting sick depends on how happy a villager is overall: the lower their
// happiness, the higher the nightly chance. Getting better depends on the
// same happiness (so every habit helps), with a small extra from the Clinic.
// Sick villagers lose SICK_DRAIN on every bar, which is less than what a
// fully-done building adds (+10 or more), so doing all your habits always
// wins: their bars still climb while they're sick.
const SICK_ODDS = [[15, 0.50], [30, 0.32], [45, 0.18], [60, 0.08]];   // [happiness under, chance]
function sickChance(happy) {
  for (const [under, p] of SICK_ODDS) if (happy < under) return p;
  return 0;
}
// Getting better: a base chance, plus how happy they are, plus how much of
// ALL your habits you did that day (by XP), plus a small Clinic bonus.
// A full day of habits alone is worth +40%, so a good day really heals.
const HEAL_BASE = 0.10, HEAL_HAPPY = 0.30, HEAL_DAY = 0.40, HEAL_CLINIC = 0.15;
function recoverChance(happy, healthy, clinicBuilt, dayShare = 0) {
  const clinic = clinicBuilt ? HEAL_CLINIC * (healthy / 100) : 0;
  return Math.min(0.9, HEAL_BASE + HEAL_HAPPY * (happy / 100) + HEAL_DAY * (dayShare || 0) + clinic);
}
// How much of all your habits (by XP) you did on a day, across every building.
function wholeDay(shops) {
  let due = 0, done = 0;
  for (const k in shops) { due += shops[k].due || 0; done += shops[k].done || 0; }
  return due ? done / due : null;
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
  let lv = 0;
  for (let i = 0; i < table.length; i++) if (xp >= table[i]) lv = i;
  return lv;
}
function band(xp, table) {
  const lv = levelFrom(xp, table);
  const from = table[lv], to = lv < MAX_LV ? table[lv + 1] : null;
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
  if (isDayKey(t.activeFrom)) return t.activeFrom;      // "start counting from" reset
  if (isDayKey(t.startDate)) return t.startDate;
  if (typeof t.createdAt === "string" && isDayKey(t.createdAt.slice(0, 10))) return t.createdAt.slice(0, 10);
  const ks = Object.keys(t.completions || {}).filter(isDayKey).sort();
  return ks[0] || null;
}
// Days a habit spent on the side quest board: they never count, either way.
const isAway = (t, dk) => Array.isArray(t.away) && t.away.some(a => dk >= a.from && (!a.to || dk < a.to));
// a habit that's on the board now, seen as it was before it went
const onBoard = (t) => !!t.archived && Array.isArray(t.away) && t.away.some(a => !a.to);
const asItWas = (t) => onBoard(t) ? { ...t, archived: false } : t;
function isDueOn(t, dk) {
  if (!t || t.archived || isWeekly(t) || isAway(t, dk)) return false;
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

// If a save ever arrives without its founding day (an old copy of the app
// on another device can drop it), work it out the same way every time
// instead of restarting the village today.
const VILLAGE_LAUNCH = "2026-12-03";
function foundingGuess(tasks, today) {
  let first = null;
  for (const t of tasks) { const b = bornOn(t); if (b && (!first || b < first)) first = b; }
  if (!first) return today;
  const f = first < VILLAGE_LAUNCH ? VILLAGE_LAUNCH : first;
  return f > today ? today : f;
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
    founded: isDayKey(town0.founded) ? town0.founded : foundingGuess(tasks, today),
    pauses: Array.isArray(town0.pauses)
      ? town0.pauses.filter(p => p && isDayKey(p.from) && isDayKey(p.to)) : [],
    sessions: Array.isArray(town0.sessions) ? town0.sessions.filter(s => s && isDayKey(s.dk)) : [],
  };
  const settings = (d.settings && typeof d.settings === "object") ? d.settings : {};
  // To-do pages and the board, in the same shape the old app kept them, so
  // anything made there shows up here.
  const k0 = (d.kanban && typeof d.kanban === "object") ? d.kanban : {};
  const kanban = { ...k0 };
  BOARD_COLS.forEach(c => { if (!Array.isArray(kanban[c.id])) kanban[c.id] = []; });
  const lists = (Array.isArray(d.lists) ? d.lists : []).filter(l => l && typeof l === "object")
    .map(l => ({ ...l, items: Array.isArray(l.items) ? l.items.map(it => ({ ...it, children: Array.isArray(it.children) ? it.children : [] })) : [] }));
  return {
    ...d,
    // The server refuses any save without these two, so they always exist.
    categories: Array.isArray(d.categories) && d.categories.length ? d.categories
      : [{ id:"life", name:"Life", value:0, maxValue:36, color:"#f5a524" }],
    tasks,
    town,
    settings,
    kanban,
    lists,
  };
}
const dayStartOf = (data) => {
  const v = Number(data && data.settings && data.settings.dayStart);
  return Number.isFinite(v) && v >= 0 && v <= 6 ? v : DEFAULT_DAY_START;
};

// ── THE BOARD ──────────────────────────────────────────────────────────────
const BOARD_COLS = [
  { id: "todo",  name: "To do" },
  { id: "doing", name: "Assigned" },
  { id: "today", name: "Do today" },
  { id: "done",  name: "Done" },
];
const LIST_COLORS = ["#f2a93b", "#6cc49a", "#8fa8e0", "#e2622a", "#c9a2f2", "#5ec2c9", "#d95a4a"];

// ── THE SHOP ───────────────────────────────────────────────────────────────
// Every XP you earn (from the day the village began) is also a coin. Coins
// buy things to put on the map. Selling something gives all its coins back,
// so moving a bench costs nothing.
const SHOP_ITEMS = [
  { id: "flowers-1",      name: "Azaleas",        price: 10,  kind: "Plants" },
  { id: "flowers-2",      name: "Daisies",        price: 10,  kind: "Plants" },
  { id: "flowers-3",      name: "Yellow flowers", price: 10,  kind: "Plants" },
  { id: "flowers-4",      name: "Irises",         price: 10,  kind: "Plants" },
  { id: "bush",           name: "Bush",           price: 12,  kind: "Plants" },
  { id: "tree-1",         name: "Pine",           price: 30,  kind: "Plants" },
  { id: "tree-2",         name: "Cherry blossom", price: 40,  kind: "Plants" },
  { id: "tree-3",         name: "Cherry blossom", price: 40,  kind: "Plants", retired: true },      // was the red maple
  { id: "tree-4",         name: "Leafy tree",     price: 30,  kind: "Plants" },
  { id: "tree-5",         name: "Bamboo",         price: 35,  kind: "Plants" },
  { id: "stone-path",     name: "Stepping stones",price: 5,   kind: "Village" },
  { id: "fence",          name: "Fence",          price: 8,   kind: "Village" },
  { id: "signpost",       name: "Signpost",       price: 20,  kind: "Village" },
  { id: "flower-planter", name: "Flower planter", price: 25,  kind: "Village" },
  { id: "bench",          name: "Bench",          price: 30,  kind: "Village" },
  { id: "lantern",        name: "Stone lantern",  price: 35,  kind: "Village" },
  { id: "street-lamp",    name: "Street lamp",    price: 45,  kind: "Village" },
  { id: "rock",           name: "Mossy rocks",    price: 15,  kind: "Village" },
  { id: "well",           name: "Well",           price: 90,  kind: "Village" },
  { id: "pond",           name: "Koi pond",       price: 150, kind: "Village" },
];
const shopItem = (id) => SHOP_ITEMS.find(x => x.id === id);
const decorOf = (data) => Array.isArray(data.town.decor) ? data.town.decor : [];
function coinsOf(data, led) {
  const spent = decorOf(data).filter(d => !d.free).reduce((s, d) => s + ((shopItem(d.kind) || {}).price || 0), 0);
  return Math.max(0, led.earned - spent);
}

// ── STARTING OVER ──────────────────────────────────────────────────────────
// Restart: the village begins again today (level 0 everywhere, new
// villagers, no coins), but every habit and its history stays.
function restartVillage(data, today) {
  return { ...data,
    town: { ...data.town, founded: today, xpFrom: today, keepers: {}, decor: decorOf(data).filter(d => d.free) },
    settings: { ...data.settings, lastReport: today } };
}
// Clear history: every habit stays, but its logs are wiped and it counts
// from today. Since the village is built from that history, it restarts too.
function clearHabitHistory(data, today) {
  const r = restartVillage(data, today);
  return { ...r, tasks: r.tasks.map(t => ({ ...t, completions: {}, activeFrom: today })) };
}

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
  const tasks = data.tasks.filter(t => BUILDING_IDS.includes(t.home)).map(asItWas);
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
      const born0 = bornOn(t);
      if (born0 && dk < born0) continue;       // before it was active: nothing counts
      if (isAway(t, dk)) continue;             // on the side quest board
      if (data.town.xpFrom && dk < data.town.xpFrom) continue;   // before a village restart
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
          if ((!born || weekStart(dk) >= weekStart(born)) && ![0, 1, 2, 3, 4, 5, 6].some(i => isAway(t, addDays(weekStart(dk), i)))) {
            const short = Math.max(0, weeklyTarget(t) - weekReps(t, dk));
            delta -= Math.ceil(short * pay * MISS_COST);
          }
        }
      } else if (isDueOn(t, dk)) {
        if (isDoneOn(t, dk)) delta += pay;
        else if (past && !paused) delta -= Math.ceil(pay * MISS_COST);
      } else if (!t.vice && getReps(t, dk) >= targetOf(t)) {
        delta += pay;          // done on a day off still counts
      }
      if (!t.vice && trained.has(t.id + "|" + dk)) delta += pay;
      if (delta > 0 && dk >= data.town.founded) earned += delta;   // coins: XP earned since the village began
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

// ── THE OLD MAP ────────────────────────────────────────────────────────────
// The first map, made from the AI pictures in public/. Kept only so the two can
// be compared; nothing else uses it. To take it out: delete from here to END OF
// THE OLD MAP, and the "old" switches in VillageScreen and VillagePreview.
const OldVillageCanvas = (() => {
function artCandidates(id, lv) {
    const b = buildingById(id);
    const out = [];
    for (const name of b.art) {
      out.push(`/${name}-${lv}.png`);
      for (let l = lv - 1; l >= 0; l--) out.push(`/${name}-${l}.png`);
      if (lv === 0) out.push(`/${name}-1.png`);
    }
    return out;
  }
  const RUIN_FILTER = "grayscale(0.55) sepia(0.35) brightness(0.72) contrast(0.95)";
  const isBorrowedRuin = (src, lv) => lv === 0 && !/-0\.png$/.test(src);
  const artMissing = new Set();
  const GRID = 42;                    // tiles along each side
  const TW2 = 32, TH2 = 16;           // half a tile, in pixels
  const PLOT = 5;                     // every building sits on 5 x 5 tiles, room to grow
  const MAP_PLOTS = {
    hall:    { c: 10, r: 10 },
    inn:     { c: 20, r: 6  },
    dojo:    { c: 6,  r: 20 },
    library: { c: 30, r: 12 },
    ramen:   { c: 12, r: 30 },
    bath:    { c: 33, r: 24 },
    clinic:  { c: 24, r: 33 },
  };
  const HUB = { c: 21, r: 21 };
  const GATE = { c: 21 };                // where the road leaves through the front wall        // the village square every path meets at
  const doorOf = (p) => ({ c: p.c + 2, r: p.r + PLOT + 1 });
  
  const EXT = 3;
  const WORLD_H = 1900;                 // the field plus a thin band of trees
  const ORIGIN_X = (GRID + 2 * EXT) * TW2, ORIGIN_Y = WORLD_H / 2 - GRID * TH2;
  const wx = (c, r) => ORIGIN_X + (c - r) * TW2;
  const wy = (c, r) => ORIGIN_Y + (c + r) * TH2;
  const WORLD_W = (GRID + 2 * EXT) * TW2 * 2;
  const VIEW_BOX = { x0: wx(0, GRID) - 110, x1: wx(GRID, 0) + 110, y0: wy(0, 0) - 120, y1: wy(GRID, GRID) + 110 };
  const FOREST_FILL = "#5b9440";
  
  function rnd(a, b, salt) { return roll(`${a},${b},${salt}`); }
  
  function footprintSet() {
    const s = new Set();
    for (const p of Object.values(MAP_PLOTS))
      for (let c = p.c; c < p.c + PLOT; c++) for (let r = p.r; r < p.r + PLOT; r++) s.add(c + "," + r);
    return s;
  }
  function hiddenSet() {
    const s = new Set();
    for (const p of Object.values(MAP_PLOTS)) {
      const bx = wx(p.c + PLOT / 2, p.r + PLOT / 2), by = wy(p.c + PLOT, p.r + PLOT);
      for (let c = p.c - 10; c < p.c + PLOT; c++) for (let r = p.r - 10; r < p.r + PLOT; r++) {
        const X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
        if (Math.abs(X - bx) < 175 && Y < by - 6 && Y > by - 300) s.add(c + "," + r);
      }
    }
    return s;
  }
  function walkPath(a, b, blocked, hidden) {
    const key = (c, r) => c + "," + r;
    const dist = new Map([[key(a.c, a.r), 0]]), prev = new Map();
    const open = [{ ...a, d: 0 }];
    while (open.length) {
      open.sort((x, y) => x.d - y.d);
      const t = open.shift();
      if (t.c === b.c && t.r === b.r) break;
      for (const [dc, dr] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const n = { c: t.c + dc, r: t.r + dr };
        if (n.c < 2 || n.r < 2 || n.c >= GRID - 2 || n.r >= GRID - 2) continue;
        const k = key(n.c, n.r);
        if (blocked.has(k)) continue;
        const nd = t.d + 1 + (hidden.has(k) ? 40 : 0);
        if (dist.has(k) && dist.get(k) <= nd) continue;
        dist.set(k, nd); prev.set(k, t); open.push({ ...n, d: nd });
      }
    }
    const out = [];
    for (let t = b; t; t = prev.get(key(t.c, t.r))) { out.unshift({ c: t.c, r: t.r }); if (t.c === a.c && t.r === a.r) break; }
    return out[0] && out[0].c === a.c && out[0].r === a.r ? out : [a, b];
  }
  
  const TREE_MIX = (x) => x < 0.72 ? "tree-4" : x < 0.82 ? "tree-2" : "bush";
  const MAP_LAYOUT = (() => {
    const blocked = footprintSet(), hidden = hiddenSet();
    const routes = {};
    const pathSet = new Set();
    for (let c = HUB.c - 1; c <= HUB.c + 1; c++) for (let r = HUB.r - 1; r <= HUB.r + 1; r++) pathSet.add(c + "," + r);
    for (let r = HUB.r; r < GRID + EXT + 2; r++) { pathSet.add(GATE.c + "," + r); pathSet.add((GATE.c + 1) + "," + r); }
    for (const [id, p] of Object.entries(MAP_PLOTS)) {
      routes[id] = walkPath(doorOf(p), HUB, blocked, hidden);
      routes[id].forEach(t => pathSet.add(t.c + "," + t.r));
    }
    const props = [];     // everything in the field is a decoration you can remove (see starterDecor)
    return { routes, pathSet, props, blocked, hidden };
  })();
  
  function starterDecor() {
    const taken = new Set([...MAP_LAYOUT.blocked, ...MAP_LAYOUT.pathSet]);
    const out = [];
    let n = 0;
    const ok = (c, r) => c >= 1 && r >= 1 && c < GRID - 1 && r < GRID - 1 && !taken.has(c + "," + r);
    const put = (kind, c, r) => { if (!ok(c, r)) return false; taken.add(c + "," + r); out.push({ id: "s" + (n++), kind, c, r, free: true }); return true; };
    const roomy = (c, r, d) => { for (let i = -d; i <= d; i++) for (let j = -d; j <= d; j++) if (!ok(c + i, r + j)) return false; return true; };
    put("lantern", HUB.c - 2, HUB.r - 2); put("lantern", HUB.c + 2, HUB.r - 2);
    put("lantern", HUB.c - 2, HUB.r + 2); put("lantern", HUB.c + 2, HUB.r + 2);
    put("bench", HUB.c + 2, HUB.r); put("bench", HUB.c, HUB.r + 2);
    for (const route of Object.values(MAP_LAYOUT.routes)) {
      for (let i = 3; i < route.length - 2; i += 6) {
        const a = route[i], b = route[i + 1] || a;
        const along = b.c !== a.c;          // walking along c: lamp goes beside it in r
        const side = (i / 6) % 2 ? 1 : -1;
        put("street-lamp", a.c + (along ? 0 : side), a.r + (along ? side : 0));
      }
    }
    const pondSpots = [[HUB.c + 7, HUB.r - 2], [HUB.c + 6, HUB.r + 6], [HUB.c - 7, HUB.r - 2], [HUB.c - 6, HUB.r - 6]];
    for (const [c, r] of pondSpots) {
      if (roomy(c, r, 2)) {
        put("pond", c, r);
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) taken.add((c + i) + "," + (r + j));
        [[1, 1], [-1, 1], [1, -1]].forEach(([i, j]) => taken.add((c + i) + "," + (r + j)));
        taken.add((c + 1) + "," + r); taken.add(c + "," + (r + 1)); taken.add((c - 1) + "," + r); taken.add(c + "," + (r - 1));
        out.push({ id: "s" + (n++), kind: "rock", c: c + 3, r: r + 1, free: true });
        out.push({ id: "s" + (n++), kind: "rock", c: c - 1, r: r + 3, free: true });
        out.push({ id: "s" + (n++), kind: "flowers-4", c: c - 3, r: r + 1, free: true });
        break;
      }
    }
    for (const p of Object.values(MAP_PLOTS)) {
      put("bush", p.c - 1, p.r + 1);
      put("bush", p.c + PLOT, p.r + 1);
      put("flowers-" + (1 + ((p.c + p.r) % 4)), p.c + PLOT, p.r + 3);
    }
    for (let k = 0; k < 60 && out.filter(o => o.kind.startsWith("tree")).length < 12; k++) {
      const c = 2 + Math.floor(rnd(k, 0, "gc") * (GRID - 4)), r = 2 + Math.floor(rnd(k, 1, "gr") * (GRID - 4));
      if (Math.abs(c - HUB.c) + Math.abs(r - HUB.r) < 8) continue;
      if (c < 3 || r < 3 || c > GRID - 4 || r > GRID - 4) continue;   // keep clear of the wall
      if (!roomy(c, r, 1)) continue;
      const size = 1 + Math.floor(rnd(k, 2, "gs") * 2);
      const spots = [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0]].slice(0, size);
      spots.forEach(([i, j], q) => put(rnd(k, q, "pink") < 0.15 ? "tree-2" : "tree-4", c + i, r + j));
      if (rnd(k, 3, "rk") < 0.35) put("rock", c - 1, r + 1);
    }
    return out;
  }
  
  function drawWallArt(x) {
    const w1 = IMG.get("/wall-1.png"), w2 = IMG.get("/wall-2.png"), wc = IMG.get("/wall-corner.png"), gt = IMG.get("/gate.png");
    if (!(w1 && w1.ok && w2 && w2.ok)) return false;
    const tl = (c, r) => ({ x: wx(c, r) - 32, y: wy(c, r) - 22 });
    const pieces = [];
    const add = (img, c, r, dx, dy) => { const p = tl(c, r); pieces.push({ img, x: p.x + dx, y: p.y + dy }); };
    for (let i = 0; i < GRID; i++) {
      add(w2.img, i, 0, 16, -32);                      // back right edge
      add(w1.img, 0, i, -16, -32);                     // back left edge
    }
    pieces.sort((a, b) => a.y - b.y).forEach(p => x.drawImage(p.img, Math.round(p.x), Math.round(p.y)));
    const front = [];
    for (let i = 0; i < GRID; i++) {
      front.push({ img: w1.img, ...(() => { const p = tl(GRID - 1, i); return { x: p.x + 16, y: p.y - 16 }; })() });   // front right edge
      if (i === GATE.c || i === GATE.c + 1) continue;                                                                   // the gate goes here
      front.push({ img: w2.img, ...(() => { const p = tl(i, GRID - 1); return { x: p.x - 16, y: p.y - 16 }; })() });   // front left edge
    }
    if (gt && gt.ok) { const p = tl(GATE.c, GRID - 1); front.push({ img: gt.img, x: p.x - 96, y: p.y - 130, gate: true }); }
    front.sort((a, b) => a.y - b.y).forEach(p => x.drawImage(p.img, Math.round(p.x), Math.round(p.y)));
    if (wc && wc.ok) for (const [c, r] of [[0, 0], [GRID, 0], [0, GRID], [GRID, GRID]])
      x.drawImage(wc.img, Math.round(wx(c, r) - 16), Math.round(wy(c, r) - 58));
    return true;
  }
  function drawWall(x) {
    if (drawWallArt(x)) return;
    const H = 22, CAP = 6;
    const seg = (c0, r0, c1, r1) => {
      const X0 = wx(c0, r0), Y0 = wy(c0, r0), X1 = wx(c1, r1), Y1 = wy(c1, r1);
      x.fillStyle = "#7d796f";
      x.beginPath(); x.moveTo(X0, Y0); x.lineTo(X1, Y1); x.lineTo(X1, Y1 - 7); x.lineTo(X0, Y0 - 7); x.closePath(); x.fill();
      x.fillStyle = "#e9e2d2";
      x.beginPath(); x.moveTo(X0, Y0 - 7); x.lineTo(X1, Y1 - 7); x.lineTo(X1, Y1 - H); x.lineTo(X0, Y0 - H); x.closePath(); x.fill();
      x.fillStyle = "#3a3e46";
      x.beginPath(); x.moveTo(X0 - 2, Y0 - H + 1); x.lineTo(X1 + 2, Y1 - H + 1); x.lineTo(X1 + 2, Y1 - H - CAP); x.lineTo(X0 - 2, Y0 - H - CAP); x.closePath(); x.fill();
      x.fillStyle = "#555a63";
      x.fillRect(Math.min(X0, X1), Math.min(Y0, Y1) - H - CAP, 0, 0);
      x.strokeStyle = "rgba(0,0,0,0.25)"; x.lineWidth = 1;
      x.beginPath(); x.moveTo(X0, Y0 - 7); x.lineTo(X1, Y1 - 7); x.stroke();
    };
    const post = (c, r) => {
      const X = wx(c, r), Y = wy(c, r);
      x.fillStyle = "#5b4632"; x.fillRect(X - 3, Y - H - 4, 6, H + 4);
      x.fillStyle = "#2e3138"; x.fillRect(X - 5, Y - H - CAP - 4, 10, 5);
    };
    for (let i = 0; i < GRID; i++) seg(i, 0, i + 1, 0);              // top-right edge
    for (let i = 0; i < GRID; i++) seg(0, i, 0, i + 1);              // top-left edge
    for (let i = 0; i <= GRID; i += 3) { post(i, 0); post(0, i); }
    for (let i = 0; i < GRID; i++) seg(GRID, i, GRID, i + 1);        // bottom-right edge
    for (let i = 0; i < GRID; i++) {                                 // bottom-left edge, with the gate
      if (i >= GATE.c - 1 && i <= GATE.c + 2) continue;
      seg(i, GRID, i + 1, GRID);
    }
    for (let i = 0; i <= GRID; i += 3) { post(GRID, i); if (i < GATE.c - 1 || i > GATE.c + 3) post(i, GRID); }
    const g0 = { X: wx(GATE.c - 1, GRID), Y: wy(GATE.c - 1, GRID) }, g1 = { X: wx(GATE.c + 3, GRID), Y: wy(GATE.c + 3, GRID) };
    x.fillStyle = "#b8452f";
    x.fillRect(g0.X - 4, g0.Y - 58, 8, 58); x.fillRect(g1.X - 4, g1.Y - 58, 8, 58);
    x.strokeStyle = "#b8452f"; x.lineWidth = 7; x.beginPath(); x.moveTo(g0.X - 10, g0.Y - 50); x.lineTo(g1.X + 10, g1.Y - 50); x.stroke();
    x.strokeStyle = "#2e3138"; x.lineWidth = 6; x.beginPath(); x.moveTo(g0.X - 16, g0.Y - 60); x.lineTo(g1.X + 16, g1.Y - 60); x.stroke();
  }
  
  const FLOWER_COLORS = ["#f7c6d9", "#ffffff", "#ffd75e", "#c9a2f2", "#ff8f8f", "#9fd3ff"];
  function drawFlowers(x, X, Y, c, r) {
    const n = 2 + Math.floor(rnd(c, r, "fn") * 4);
    const col = FLOWER_COLORS[Math.floor(rnd(c, r, "fc") * FLOWER_COLORS.length)];
    for (let i = 0; i < n; i++) {
      const fx = Math.round(X + (rnd(c, r, "fx" + i) - 0.5) * 34), fy = Math.round(Y + 16 + (rnd(c, r, "fy" + i) - 0.5) * 16);
      x.fillStyle = "#3f7a2c"; x.fillRect(fx, fy + 2, 1, 2);
      x.fillStyle = col; x.fillRect(fx - 1, fy, 3, 2); x.fillRect(fx, fy - 1, 1, 4);
      x.fillStyle = "#ffe9a0"; x.fillRect(fx, fy, 1, 1);
    }
  }
  function drawTuft(x, X, Y, c, r) {
    const fx = Math.round(X + (rnd(c, r, "tx") - 0.5) * 30), fy = Math.round(Y + 16 + (rnd(c, r, "ty") - 0.5) * 12);
    x.fillStyle = "rgba(40,90,30,0.55)";
    x.fillRect(fx, fy - 3, 1, 4); x.fillRect(fx + 2, fy - 4, 1, 5); x.fillRect(fx + 4, fy - 2, 1, 3);
  }
  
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
          const m0 = Math.round(l + (r - l) * 0.42), m1 = Math.round(l + (r - l) * 0.62);
          let by = -1, bxx = (l + r) / 2;
          for (let xx = m0; xx <= m1; xx++) for (let y = cv.height - 1; y > by; y--) {
            if (d[(y * cv.width + xx) * 4 + 3] > 20) { if (y > by) { by = y; bxx = xx; } break; }
          }
          e.base = by > 0 ? { x: (l + r) / 2 + (bxx - (l + r) / 2) * 0.5, y: by } : null;
        } catch { e.box = { l: 0, r: e.img.width, t: 0, b: e.img.height }; }
        e.waits.forEach(f => f()); e.waits = [];
      };
      e.img.onerror = () => { e.bad = true; e.waits.forEach(f => f()); e.waits = []; };
      e.img.src = src;
    }
    if (onLoad && !e.ok && !e.bad) e.waits.push(onLoad);
    return e;
  }
  function buildingImg(id, lv, onLoad) {
    for (const src of artCandidates(id, lv)) {
      const e = getImg(src, onLoad);
      if (e.ok) return e;
      if (!e.bad) return null;          // still loading: wait for it
    }
    return null;
  }
  
  function ruinCopy(e) {
    if (e.ruin) return e.ruin;
    try {
      const cv = document.createElement("canvas");
      cv.width = e.img.width; cv.height = e.img.height;
      const x = cv.getContext("2d"); x.drawImage(e.img, 0, 0);
      const im = x.getImageData(0, 0, cv.width, cv.height), d = im.data;
      for (let i = 0; i < d.length; i += 4) {
        const g = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
        d[i] = (d[i] * 0.45 + (g * 1.07) * 0.55) * 0.74;
        d[i + 1] = (d[i + 1] * 0.45 + (g * 0.98) * 0.55) * 0.72;
        d[i + 2] = (d[i + 2] * 0.45 + (g * 0.85) * 0.55) * 0.68;
      }
      x.putImageData(im, 0, 0);
      e.ruin = cv;
    } catch { e.ruin = e.img; }
    return e.ruin;
  }
  
  const DIRS = { "1,0": "south-east", "-1,0": "north-west", "0,1": "south-west", "0,-1": "north-east" };
  
  function makeWalker(v, i, built) {
    return { id: v.id, look: (v.serial % 4) + 1, v, seed: i, route: null, t: 0, wait: 1 + i * 1.3, at: null };
  }
  function pickTarget(w, built, k) {
    const v = w.v;
    const opts = BUILDINGS.filter(b => b.id === "hall" || built.has(b.id));
    if (!opts.length) return "hall";
    const needs = NEEDS.filter(n => built.has(n.home)).sort((a, b) => v.needs[a.id] - v.needs[b.id]);
    if (needs.length && roll(w.id + k + "n") < 0.5) return needs[0].home;
    return opts[Math.floor(roll(w.id + k + "o") * opts.length)].id;
  }
  function planRoute(from, to) {
    const a = MAP_LAYOUT.routes[from] || [doorOf(MAP_PLOTS.hall)];
    const b = MAP_LAYOUT.routes[to] || [doorOf(MAP_PLOTS.hall)];
    return [...a, ...[...b].reverse().slice(1)];
  }
  
  function tileAt(X, Y) {
    const u = (X - ORIGIN_X) / TW2, v = (Y - ORIGIN_Y) / TH2;
    return { c: Math.floor((u + v) / 2), r: Math.floor((v - u) / 2) };
  }
  function canPlace(data, c, r) {
    if (c < 1 || r < 1 || c >= GRID - 1 || r >= GRID - 1) return false;
    if (MAP_LAYOUT.blocked.has(c + "," + r)) return false;
    if (decorOf(data).some(d => d.c === c && d.r === r)) return false;
    if (MAP_LAYOUT.props.some(p => p.c === c && p.r === r)) return false;
    return true;
  }
  
  function OldCanvas({ data, sim, dk, onOpen, height, mode, onPlace, onPickDecor }) {
    const ref = useRef(null);
    const view = useRef({ x: 0, y: 0, z: 0.6, ready: false });
    const live = useRef({ sim, data, dk, mode });
    live.current = { sim, data, dk, mode };
    const hover = useRef(null);
    const walkers = useRef([]);
    const groundCache = useRef(null);
    const [, bump] = useState(0);
    const hits = useRef([]);
  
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
      ["wall-1", "wall-2", "wall-corner", "gate", "grass-1", "grass-3", "path", "tree-1", "tree-2", "tree-3", "tree-4", "tree-5", "rock", "bush", "lantern",
        "flowers-1", "flowers-2", "flowers-3", "flowers-4", "grass-tuft"].forEach(n => getImg(`/${n}.png`, redraw));
      SHOP_ITEMS.forEach(it => getImg(`/${it.id}.png`, redraw));
      for (let i = 1; i <= 4; i++) for (const d of Object.values(DIRS)) getImg(`/villager-${i}-walk-${d}.png`);
  
      const fit = () => {
        const r = cv.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
        if (!view.current.ready) {
          const zMin = Math.max(r.width / (VIEW_BOX.x1 - VIEW_BOX.x0), r.height / (VIEW_BOX.y1 - VIEW_BOX.y0));
          const z = Math.max(zMin * 1.08, Math.min(1.1, r.width / (GRID * TW2 * 2 * 0.4)));
          view.current = { z, x: r.width / 2 - wx(HUB.c - 2, HUB.r - 2) * z, y: r.height / 2 - wy(HUB.c - 2, HUB.r - 2) * z, ready: true };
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
        const t1 = IMG.get("/grass-1.png"), t3 = IMG.get("/grass-3.png"), tp = IMG.get("/path.png");
        const span = GRID + 2 * EXT + 40;
        for (let s = -2 * span; s < 2 * span; s++) {
          for (let c = -span; c < span; c++) {
            const r = s - c; if (r < -span || r >= span) continue;
            const X = wx(c, r), Y = wy(c, r);
            if (X < -70 || X > WORLD_W + 70 || Y < -40 || Y > WORLD_H + 10) continue;
            const isPath = MAP_LAYOUT.pathSet.has(c + "," + r);
            const outside = c < 0 || r < 0 || c >= GRID || r >= GRID;
            const plain = t3 && t3.ok && rnd(c, r, "g") < 0.82;
            const t2 = IMG.get("/grass-2.png");
            void outside; void t2;
            const e = isPath ? tp : plain ? t3 : t1;
            if (e && e.ok) x.drawImage(e.img, X - 32, Y - 22);
            else {
              x.fillStyle = isPath ? "#c9a777" : ((c + r) % 2 ? "#5d8f3e" : "#57873a");
              x.beginPath(); x.moveTo(X, Y); x.lineTo(X + TW2, Y + TH2); x.lineTo(X, Y + TH2 * 2); x.lineTo(X - TW2, Y + TH2); x.closePath(); x.fill();
            }
          }
        }
        const fl = [1, 2, 3, 4].map(i => IMG.get(`/flowers-${i}.png`)), tuft = IMG.get("/grass-tuft.png");
        for (let c = -EXT - 6; c < GRID + EXT + 6; c++) for (let r = -EXT - 6; r < GRID + EXT + 6; r++) {
          const k = c + "," + r;
          if (MAP_LAYOUT.pathSet.has(k) || MAP_LAYOUT.blocked.has(k)) continue;
          const X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
          if (X < 0 || X > WORLD_W || Y < 0 || Y > WORLD_H) continue;
          const q = rnd(c, r, "fl");
          const out = c < 0 || r < 0 || c >= GRID || r >= GRID;
          const yellow = IMG.get("/flowers-3.png");
          const e = out ? (q < 0.38 ? yellow : q < 0.46 ? tuft : null) : (q < 0.035 ? tuft : null);
          if (e && e.ok && e.box) { const bx = (e.box.l + e.box.r) / 2; x.drawImage(e.img, X - bx * 0.8, Y + 6 - e.box.b * 0.8, e.img.width * 0.8, e.img.height * 0.8); }
        }
        x.save();
        x.beginPath();
        x.rect(0, 0, WORLD_W, WORLD_H);
        x.moveTo(wx(0, 0), wy(0, 0)); x.lineTo(wx(0, GRID), wy(0, GRID)); x.lineTo(wx(GRID, GRID), wy(GRID, GRID)); x.lineTo(wx(GRID, 0), wy(GRID, 0)); x.closePath();
        x.fillStyle = "rgba(20,40,14,0.0)"; x.fill("evenodd");
        x.restore();
        const imgOf = (k) => IMG.get(`/${k}.png`);
        const inField = (c, r) => c >= 0 && r >= 0 && c < GRID && r < GRID;
        const drawTrees = (drawingFront) => {
        const R = GRID + 2 * EXT + 30;
          for (let s = -2 * R; s < 2 * R; s++) {
            for (let c = -R; c < R; c++) {
              const r = s - c; if (r < -R || r >= R) continue;
              if (inField(c, r)) continue;
              const X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
              if (X < -60 || X > WORLD_W + 60 || Y < -20 || Y > WORLD_H + 140) continue;
              const dist = Math.max(-c, -r, c - GRID + 1, r - GRID + 1, 0);
              const density = dist <= 2 ? 0.01 : 0.025;
              const front = c >= GRID || r >= GRID;
              if (front !== drawingFront) continue;
              if (rnd(c, r, "forest") > density) continue;
              const pick = rnd(c, r, "kind");
              const kind = TREE_MIX(rnd(c, r, "mix"));
              const e = imgOf(kind);
              if (!e || !e.ok || !e.box) continue;
              const isTree = kind.startsWith("tree");
              const sc = (isTree ? 1.15 : 0.85) * (0.85 + rnd(c, r, "sz") * 0.3);
              const bx = (e.box.l + e.box.r) / 2, by = e.box.b;
              x.drawImage(e.img, X - bx * sc + (rnd(c, r, "jx") - 0.5) * 14, Y + 4 - by * sc, e.img.width * sc, e.img.height * sc);
            }
          }
          };
        drawTrees(false);
        drawWall(x);
        drawTrees(true);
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
  
        const items = [];
        const labels = [];
        const newHits = [];
        for (const b of BUILDINGS) {
          const p = MAP_PLOTS[b.id];
          const lv = b.id === "hall" ? S.ledger.hallLv : S.ledger.levels[b.id];
          const empty = b.need && !S.built.has(b.id);
          const e = empty ? null : buildingImg(b.id, lv, () => {});
          const baseX = wx(p.c + PLOT / 2, p.r + PLOT / 2), baseY = wy(p.c + PLOT - 0.6, p.r + PLOT - 0.6);
          items.push({ depth: p.c + p.r + PLOT * 2 - 0.5, draw: () => {
            if (empty) {
              const q = (c, r) => [wx(c, r), wy(c, r)];
              const pts = [q(p.c + 0.6, p.r + 0.6), q(p.c + PLOT - 0.6, p.r + 0.6), q(p.c + PLOT - 0.6, p.r + PLOT - 0.6), q(p.c + 0.6, p.r + PLOT - 0.6)];
              ctx.fillStyle = "rgba(150,112,70,0.55)";
              ctx.beginPath(); pts.forEach(([X, Y], i) => i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y)); ctx.closePath(); ctx.fill();
              ctx.setLineDash([6, 5]); ctx.strokeStyle = "rgba(255,240,210,0.65)"; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
              const sx = baseX, sy = baseY - 40;
              ctx.fillStyle = "#5a3d22"; ctx.fillRect(sx - 2, sy, 4, 26);
              ctx.fillStyle = "#a8774a"; roundRect(ctx, sx - 18, sy - 14, 36, 20, 3); ctx.fill();
              ctx.fillStyle = "#5a3d22"; ctx.font = "900 16px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
              ctx.fillText("+", sx, sy - 3.5); ctx.textAlign = "left";
              newHits.push({ id: b.id, x0: pts[3][0], x1: pts[1][0], y0: pts[0][1] - 40, y1: pts[2][1], d: p.c + p.r });
            } else if (e && e.box) {
              const bx = e.base ? e.base.x : (e.box.l + e.box.r) / 2, by = e.base ? e.base.y : e.box.b;
              const dx = baseX - bx, dy = baseY - by;
              const ruin = lv === 0 && !/-0\.png$/.test(e.img.src);
              ctx.drawImage(ruin ? ruinCopy(e) : e.img, dx, dy);
              newHits.push({ id: b.id, x0: dx + e.box.l, x1: dx + e.box.r, y0: dy + e.box.t, y1: dy + e.box.b, d: p.c + p.r });
            } else {
              newHits.push({ id: b.id, x0: baseX - 64, x1: baseX + 64, y0: baseY - 100, y1: baseY, d: p.c + p.r });
            }
            labels.push(() => {
              const tn = tonightOf(D, b.id, DK, lv);
              const left = b.need && !empty ? leftToday(D, b.id, DK) : 0;
              const k = Math.max(1, Math.min(2.2, 0.8 / view.current.z));
              ctx.save(); ctx.translate(baseX, baseY + 6); ctx.scale(k, k);
              ctx.textBaseline = "middle";
              ctx.font = "600 13px Oswald, 'Arial Narrow', ui-sans-serif, sans-serif";
              const name = (empty ? `Build ${b.name}` : b.name).toUpperCase();
              const nw = ctx.measureText(name).width;
              ctx.font = "700 10px 'JetBrains Mono', ui-monospace, monospace";
              const lvTxt = empty ? "" : `LVL ${lv}`;
              const lw = lvTxt ? ctx.measureText(lvTxt).width + 12 : 0;
              const badge = left > 0 ? 18 : 0;
              const tw = 20 + nw + lw + badge + (badge ? 4 : 0);
              ctx.fillStyle = "rgba(15,14,12,0.82)";
              roundRect(ctx, -tw / 2, 0, tw, 22, 11); ctx.fill();
              ctx.fillStyle = tn ? STATE_COLOR[tn.state] : ACCENT;
              ctx.beginPath(); ctx.arc(-tw / 2 + 10, 11, 3.5, 0, 7); ctx.fill();
              ctx.fillStyle = "#f4efe6"; ctx.font = "600 13px Oswald, 'Arial Narrow', ui-sans-serif, sans-serif";
              ctx.fillText(name, -tw / 2 + 18, 11.5);
              if (lvTxt) {
                ctx.fillStyle = "rgba(244,239,230,0.55)"; ctx.font = "700 10px 'JetBrains Mono', ui-monospace, monospace";
                ctx.fillText(lvTxt, -tw / 2 + 18 + nw + 8, 11.5);
              }
              if (badge) {
                const cx = tw / 2 - 12;
                ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(cx, 11, 8, 0, 7); ctx.fill();
                ctx.fillStyle = "#1a1206"; ctx.font = "800 10px 'JetBrains Mono', ui-monospace, monospace"; ctx.textAlign = "center";
                ctx.fillText(String(left), cx, 11.5); ctx.textAlign = "left";
              }
              ctx.restore();
            });
          } });
        }
        const M = live.current.mode;
        for (const d of decorOf(D)) {
          const e = IMG.get(`/${d.kind}.png`);
          if (!e || !e.ok) continue;
          const X = wx(d.c + 0.5, d.r + 0.5), Y = wy(d.c + 0.5, d.r + 0.5);
          const flat = d.kind === "stone-path" || d.kind === "pond";
          const sc = d.kind === "pond" ? 2.3 : d.kind.startsWith("tree") ? 1.15 : d.kind.startsWith("flowers") ? 0.8 : 0.9;
          items.push({ depth: flat ? d.c + d.r - 0.4 : d.c + d.r + 1, draw: () => {
            const bx = e.box ? (e.box.l + e.box.r) / 2 : e.img.width / 2, by = e.box ? e.box.b : e.img.height;
            ctx.drawImage(e.img, X - bx * sc, Y + (d.kind === "pond" ? 40 : flat ? 12 : 6) - by * sc, e.img.width * sc, e.img.height * sc);
            if (M && M.kind === "edit") {
              ctx.strokeStyle = "rgba(242,169,59,0.9)"; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
              ctx.beginPath(); ctx.moveTo(wx(d.c, d.r), wy(d.c, d.r)); ctx.lineTo(wx(d.c + 1, d.r), wy(d.c + 1, d.r));
              ctx.lineTo(wx(d.c + 1, d.r + 1), wy(d.c + 1, d.r + 1)); ctx.lineTo(wx(d.c, d.r + 1), wy(d.c, d.r + 1)); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
            }
          } });
        }
        if (M && M.kind === "place" && hover.current) {
          const { c, r } = hover.current;
          const ok = canPlace(D, c, r);
          const e = IMG.get(`/${M.item}.png`);
          items.push({ depth: c + r + 1.2, draw: () => {
            ctx.fillStyle = ok ? "rgba(124,207,138,0.45)" : "rgba(239,106,85,0.45)";
            ctx.beginPath(); ctx.moveTo(wx(c, r), wy(c, r)); ctx.lineTo(wx(c + 1, r), wy(c + 1, r));
            ctx.lineTo(wx(c + 1, r + 1), wy(c + 1, r + 1)); ctx.lineTo(wx(c, r + 1), wy(c, r + 1)); ctx.closePath(); ctx.fill();
            if (e && e.ok && e.box) {
              const sc = M.item.startsWith("tree") ? 1.15 : 0.9, X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
              ctx.globalAlpha = 0.7;
              ctx.drawImage(e.img, X - ((e.box.l + e.box.r) / 2) * sc, Y + 6 - e.box.b * sc, e.img.width * sc, e.img.height * sc);
              ctx.globalAlpha = 1;
            }
          } });
        }
        for (const pr of MAP_LAYOUT.props) {
          const e = IMG.get(`/${pr.kind}.png`);
          if (!e || !e.ok) continue;
          const X = wx(pr.c + 0.5, pr.r + 0.5), Y = wy(pr.c + 0.5, pr.r + 0.5);
          const s = pr.kind.startsWith("tree") ? 1.15 : pr.kind.startsWith("flowers") || pr.kind === "grass-tuft" ? 0.8 : 0.85;
          const sway = pr.kind.startsWith("tree") ? Math.sin(now / 900 + pr.c * 1.7 + pr.r) * 0.6 : 0;
          items.push({ depth: pr.c + pr.r + 1, draw: () => {
            const bx = e.box ? (e.box.l + e.box.r) / 2 : e.img.width / 2, by = e.box ? e.box.b : e.img.height;
            ctx.drawImage(e.img, X - bx * s + sway, Y + 4 - by * s, e.img.width * s, e.img.height * s);
          } });
        }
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
        cv.__map = { view: view.current, hits: newHits, tile: (c, r) => ({ x: wx(c + 0.5, r + 0.5), y: wy(c + 0.5, r + 0.5) }), can: (c, r) => canPlace(live.current.data, c, r) };   // lets the tests find buildings
  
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
        const M = live.current.mode;
        if (M && M.kind === "place") {
          const t = tileAt(X, Y);
          if (hover.current && hover.current.c === t.c && hover.current.r === t.r && canPlace(live.current.data, t.c, t.r)) { onPlace(t.c, t.r); hover.current = null; }
          else hover.current = t;
          return;
        }
        if (M && M.kind === "edit") {
          const t = tileAt(X, Y);
          const d = decorOf(live.current.data).find(x => x.c === t.c && x.r === t.r)
            || decorOf(live.current.data).find(x => Math.abs(x.c - t.c) <= 1 && Math.abs(x.r - t.r) <= 1 && x.c + x.r >= t.c + t.r);
          if (d) onPickDecor(d);
          return;
        }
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
  // its own starting trees and lamps, so your real decorations are never touched
  let starter = null;
  return function OldVillage({ data, ...rest }) {
    const d = useMemo(() => ({ ...data, town: { ...data.town, decor: starter || (starter = starterDecor()) } }), [data]);
    return <OldCanvas data={d} {...rest} mode={null}/>;
  };
})();
// END OF THE OLD MAP

let OLD_LOOK = false;                // which map you're looking at; back to the new one when the app restarts

// ── PREVIEW ────────────────────────────────────────────────────────────────
// A pretend village at any level, to look round. Nothing here is ever saved.
function VillagePreview({ data, sim, today, onSky, onClose }) {
  const [lv, setLv] = useState(5);
  const [old, setOld] = useState(OLD_LOOK);
  const demo = useMemo(() => ({ ...sim, built: new Set(BUILDING_IDS), villagers: Array.from({ length: Math.max(8, HOMES[lv]) }).reduce((all, _, i) => [...all, newVillager(i, today, all)], []),
    ledger: { ...sim.ledger, hallLv: lv, levels: Object.fromEntries(BUILDING_IDS.map(id => [id, lv])) } }), [sim, lv, today]);
  const Map = old ? OldVillageCanvas : VillageCanvas;
  const seg = (on) => ({ flex: 1, height: 40, borderRadius: 11, border: "none", cursor: "pointer", fontFamily: DISPLAY, fontSize: 15, fontWeight: 600, background: on ? ACCENT : "rgba(243,234,216,0.08)", color: on ? "#1a1206" : SOLID });
  const round = { width: 44, height: 44, borderRadius: 22, ...glass, color: ACCENT, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" };
  return (
    <div role="dialog" aria-label="Village preview" style={{ position: "fixed", inset: 0, zIndex: 60, background: BG }}>
      <Map data={data} sim={demo} dk={today} onOpen={() => {}} height="calc(100% - 146px - env(safe-area-inset-bottom, 0px))" preview/>
      <div style={{ position: "absolute", top: "calc(env(safe-area-inset-top, 0px) + 12px)", left: 12, right: 12, display: "flex", gap: 8, alignItems: "flex-start", pointerEvents: "none" }}>
        <div style={{ ...glass, borderRadius: 16, padding: "8px 12px 9px" }}>
          <div style={{ ...T.label, fontSize: 11.5 }}>Preview · not saved</div>
          <div style={{ ...T.h2, fontSize: 19, marginTop: 2 }}>Level {lv} · {LEVEL_NAMES[lv]}</div>
        </div>
        <div style={{ flex: 1 }}/>
        {!old && <button onClick={() => { haptic(8); onSky(); }} aria-label={skyOf(data) === "day" ? "Switch to night" : "Switch to day"} style={{ ...round, pointerEvents: "auto" }}><Icon name={skyOf(data) === "day" ? "moon" : "sun"} size={21}/></button>}
        <button onClick={onClose} aria-label="Close preview" style={{ ...round, color: SOLID, pointerEvents: "auto" }}><Icon name="close" size={21}/></button>
      </div>
      <div style={{ position: "absolute", left: 12, right: 12, bottom: "calc(env(safe-area-inset-bottom, 0px) + 14px)", ...glass, borderRadius: 18, padding: 10 }}>
        <div style={{ display: "flex", gap: 6 }}>
          {[0, 1, 2, 3, 4, 5].map(n => <button key={n} onClick={() => { haptic(8); setLv(n); }} aria-label={`Level ${n}`} aria-pressed={lv === n} style={seg(lv === n)}>{n}</button>)}
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <button onClick={() => { haptic(8); setOld(true); }} aria-pressed={old} style={{ ...seg(old), height: 36, fontSize: 13 }}>Old look</button>
          <button onClick={() => { haptic(8); setOld(false); }} aria-pressed={!old} style={{ ...seg(!old), height: 36, fontSize: 13 }}>New look</button>
        </div>
        <div style={{ ...T.label, textAlign: "center", fontSize: 11, marginTop: 8 }}>{old ? "Drag · pinch" : "Tap a building to zoom in · drag · pinch"}</div>
      </div>
    </div>
  );
}

// ── TONIGHT ────────────────────────────────────────────────────────────────
// How open each building is on a day: the share of its habits due that day
// that you did. null means none were due: a rest day for that building, and
// its need is left alone that night.
// How much of a building's work you did on a day, weighted by XP: a 10 XP
// habit done and a 6 + 8 XP pair missed is 10 of 24, not 1 of 3.
function dayWork(data, buildingId, dk) {
  let due = 0, done = 0, n = 0, nd = 0;
  for (const t0 of data.tasks) {
    const t = asItWas(t0);
    if (t.home !== buildingId || t.archived || isAway(t, dk)) continue;
    const pay = xpFor(t.effort);
    if (isWeekly(t)) {
      if (getReps(t, dk) > 0) { due += pay; done += pay; n++; nd++; }
      continue;
    }
    if (!isDueOn(t, dk)) continue;
    due += pay; n++;
    if (isDoneOn(t, dk)) { done += pay; nd++; }
  }
  return { due, done, n, nd, share: due === 0 ? null : done / due };
}
function openness(data, buildingId, dk) { return dayWork(data, buildingId, dk).share; }
// What a building does to its bar tonight, for a given level and share.
const barChange = (lv, share) => share == null ? 0 : Math.round(GAIN[lv] * share) - DECAY;
// A building counts toward the village only once it has a habit in it.
function builtSet(data) {
  const s = new Set();
  for (const t of data.tasks) if ((!t.archived || onBoard(t)) && BUILDING_IDS.includes(t.home)) s.add(t.home);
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

// Each villager has a favourite need: it counts double in their happiness,
// so the Library matters more to Mei than to anyone else.
const TRAITS = {
  fed:      ["foodie", "loves a good meal"],
  rested:   ["sleepyhead", "lives for a good night's sleep"],
  healthy:  ["health nut", "takes care of themselves"],
  fit:      ["athlete", "always moving"],
  learning: ["bookworm", "always reading something"],
  fun:      ["free spirit", "needs calm and joy"],
};
const FRIEND_BONUS = 4, BIRTHDAY_BONUS = 10;
function favOf(serial) { return NEEDS[(serial * 5 + 2) % NEEDS.length].id; }
function birthdayOf(serial) {                    // month-day, the same every year
  const d = new Date(2001, 0, 1 + Math.floor(roll("bday" + serial) * 365));
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function happinessParts(v, built) {
  const needs = NEEDS.filter(n => built.has(n.home));
  let sum = 0, w = 0;
  for (const n of needs) { const k = n.id === v.fav ? 2 : 1; sum += v.needs[n.id] * k; w += k; }
  const base = w ? sum / w : 60;
  return { base, pride: v.pride || 0, friends: v.friendBonus || 0, birthday: v.bdayBonus || 0 };
}
function happinessOf(v, built) {
  const p = happinessParts(v, built);
  return Math.round(clamp(p.base + p.pride + p.friends + p.birthday));
}
function villageHappiness(vs, built) {
  if (!vs.length) return 0;
  return Math.round(vs.reduce((s, v) => s + happinessOf(v, built), 0) / vs.length);
}
function newVillager(serial, dk, others = []) {
  const needs = {}; NEEDS.forEach(n => needs[n.id] = START_NEED);
  return { id: "v" + serial, name: NAMES[serial % NAMES.length] + (serial >= NAMES.length ? " " + (Math.floor(serial / NAMES.length) + 1) : ""),
    serial, look: pickLook(serial, others.map(v => v.look)), needs, sick: false, since: dk, pride: 0, log: [],
    fav: favOf(serial), trait: TRAITS[favOf(serial)][0], about: TRAITS[favOf(serial)][1], birthday: birthdayOf(serial),
    friends: [], friendBonus: 0, bdayBonus: 0 };
}

function simulate(data, today, led) {
  const L = led || ledger(data, today);
  const built = builtSet(data);
  const founded = data.town.founded;
  let serial = 0;
  let vs = [];
  for (let i = 0; i < START_POP; i++) vs.push(newVillager(serial++, founded, vs));
  const events = [];
  const nights = [];             // one entry per night: what happened, building by building
  let moveClock = 0;
  const gone = [];               // who moved out, and their goodbye note, newest last
  const pairNights = {};         // "v1|v3" -> nights in a row both were happy
  let prevLevels = null, prevHall = null;
  const keepers = (data.town.keepers && typeof data.town.keepers === "object") ? data.town.keepers : {};
  const keeperOf = (bid) => { const k = keepers[bid]; return k ? k.id : null; };
  const keepSince = (bid) => { const k = keepers[bid]; return k ? k.from : null; };
  const nightOf = (dk) => {
    const lv = (L.byDay[dk] || L.byDay[today]);
    if (isPausedOn(data, dk)) { nights.push({ dk, happy: villageHappiness(vs, built), pop: vs.length, paused: true, shops: {} }); return; }
    // buildings that went up or down a level today
    if (prevLevels) {
      for (const b of BUILDINGS) {
        const now = b.id === "hall" ? lv.hallLv : lv.levels[b.id], was = b.id === "hall" ? prevHall : prevLevels[b.id];
        if (now > was && (b.id === "hall" || built.has(b.id))) events.push({ dk, kind: "levelup", building: b.id, level: now });
        if (now < was && (b.id === "hall" || built.has(b.id))) events.push({ dk, kind: "leveldown", building: b.id, level: now });
      }
    }
    prevLevels = { ...lv.levels }; prevHall = lv.hallLv;
    const shops = {};
    const got = {};                 // villager id -> list of what they got tonight
    const note = (v, txt) => { (got[v.id] = got[v.id] || []).push(txt); };

    // 1. each building changes its bar for every villager, by how much of
    //    its work you did (nothing due that day: no change at all)
    const open = {};
    for (const b of BUILDINGS) {
      if (!b.need || !built.has(b.id)) continue;
      const w = dayWork(data, b.id, dk);
      const blv = lv.levels[b.id];
      open[b.id] = w.share;
      shops[b.id] = { open: w.share, level: blv, gain: w.share == null ? 0 : Math.round(GAIN[blv] * w.share),
        net: barChange(blv, w.share), done: w.done, due: w.due, n: w.n, nd: w.nd };
    }
    vs = vs.map(v => {
      const needs = { ...v.needs };
      for (const n of NEEDS) {
        const sh = shops[n.home];
        if (!sh) continue;
        if (sh.open != null) {
          needs[n.id] = clamp(needs[n.id] + sh.net);
          note(v, `${n.name} ${sh.net >= 0 ? "+" : "−"}${Math.abs(sh.net)} (${buildingById(n.home).name}: ${sh.nd} of ${sh.n} habits)`);
        }
        if (v.sick) needs[n.id] = clamp(needs[n.id] - SICK_DRAIN);
      }
      if (v.sick) note(v, `Sick: every bar −${SICK_DRAIN} more`);
      return { ...v, needs };
    });

    // 2. sickness: the unhappier someone is, the likelier they fall ill;
    //    the healthier they are, the faster they get better
    vs = vs.map(v => {
      if (v.sick) {
        const p = recoverChance(happinessOf(v, built), v.needs.healthy, built.has("clinic"), wholeDay(shops));
        if (roll(dk + v.id + "heal") < p) {
          events.push({ dk, kind: "healed", name: v.name });
          note(v, "Got better");
          return { ...v, sick: false };
        }
        return v;
      }
      const h = happinessOf(v, built);
      const p = built.size ? sickChance(h) : 0;
      if (p > 0 && roll(dk + v.id + "sick") < p) {
        events.push({ dk, kind: "sick", name: v.name });
        note(v, `Fell sick (${Math.round(p * 100)}% chance at happiness ${h})`);
        return { ...v, sick: true };
      }
      return v;
    });

    // shopkeepers: proud when their shop was fully open, glum when it was shut
    vs = vs.map(v => {
      const shop = Object.keys(keepers).find(bid => keeperOf(bid) === v.id && (!keepSince(bid) || dk >= keepSince(bid)));
      if (!shop || !shops[shop] || shops[shop].open == null) return { ...v, pride: 0 };
      const o = shops[shop].open;
      const pride = o >= 1 ? KEEPER_BONUS : o <= 0 ? -KEEPER_BONUS : 0;
      if (pride) note(v, pride > 0 ? `Proud: their ${buildingById(shop).name} was open` : `Upset: their ${buildingById(shop).name} was closed`);
      return { ...v, pride };
    });
    // birthdays: a happy day
    const md = dk.slice(5);
    vs = vs.map(v => {
      if (v.birthday === md) { events.push({ dk, kind: "birthday", name: v.name }); note(v, `Birthday! +${BIRTHDAY_BONUS} happiness`); return { ...v, bdayBonus: BIRTHDAY_BONUS }; }
      return v.bdayBonus ? { ...v, bdayBonus: 0 } : v;
    });
    // friendships: two villagers who are both happy for 3 nights running
    // become friends, and cheer each other up while they're both doing well
    const hp = Object.fromEntries(vs.map(v => [v.id, happinessOf(v, built)]));
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
      const a = vs[i], b = vs[j], key = a.id + "|" + b.id;
      if ((a.friends || []).includes(b.id)) continue;
      if (hp[a.id] >= 70 && hp[b.id] >= 70 && roll(dk + key + "f") < 0.5) pairNights[key] = (pairNights[key] || 0) + 1;
      else if (hp[a.id] < 70 || hp[b.id] < 70) pairNights[key] = 0;
      const counts = (x) => (x.friends || []).length < 2;
      if (pairNights[key] >= 3 && counts(a) && counts(b)) {
        vs = vs.map(v => v.id === a.id ? { ...v, friends: [...(v.friends || []), b.id] } : v.id === b.id ? { ...v, friends: [...(v.friends || []), a.id] } : v);
        events.push({ dk, kind: "friends", name: a.name, other: b.name });
        note(a, `Became friends with ${b.name}`); note(b, `Became friends with ${a.name}`);
      }
    }
    vs = vs.map(v => {
      const fr = (v.friends || []).map(id => vs.find(x => x.id === id)).filter(Boolean);
      const bonus = fr.filter(f => hp[f.id] >= 50).length * FRIEND_BONUS;
      return { ...v, friendBonus: bonus };
    });

    // a short diary per villager: the last two weeks
    vs = vs.map(v => {
      const items = got[v.id] || [];
      const entry = { dk, items, sick: v.sick };
      return { ...v, log: [...(v.log || []).slice(-13), entry] };
    });

    // 4. moving in and out
    const happy = villageHappiness(vs, built);
    const homes = HOMES[lv.hallLv];
    const leave = (v, why) => {
      vs = vs.filter(x => x !== v).map(x => ({ ...x, friends: (x.friends || []).filter(id => id !== v.id) }));
      const letter = goodbyeNote(v, built, why);
      gone.push({ ...v, leftOn: dk, why, letter, friends: [] });
      events.push({ dk, kind: "left", name: v.name, why, letter });
    };
    if (vs.length > homes) {
      leave([...vs].sort((a, c) => happinessOf(a, built) - happinessOf(c, built))[0], "not enough homes");
      moveClock = 0;
    } else {
      const rule = moveRule(happy);
      if (rule.dir === 0) moveClock = 0;
      else {
        moveClock = (moveClock * rule.dir > 0) ? moveClock + rule.dir : rule.dir;
        if (Math.abs(moveClock) >= rule.every) {
          moveClock = 0;
          if (rule.dir > 0 && vs.length < homes) {
            // someone who left comes home first, if they've been gone a few days
            const back = [...gone].reverse().find(g => daysBetween(g.leftOn, dk) >= 3);
            if (back) {
              gone.splice(gone.indexOf(back), 1);
              const needs = {}; NEEDS.forEach(n => needs[n.id] = START_NEED);
              vs.push({ ...back, look: vs.some(v => v.look === back.look) ? pickLook(back.serial, vs.map(v => v.look)) : back.look, needs, sick: false, pride: 0, friendBonus: 0, bdayBonus: 0, since: dk, letter: undefined, leftOn: undefined });
              events.push({ dk, kind: "returned", name: back.name });
            } else {
              const v = newVillager(serial++, dk, vs);
              vs.push(v);
              events.push({ dk, kind: "arrived", name: v.name });
            }
          } else if (rule.dir < 0 && vs.length > 1) {
            leave([...vs].sort((a, c) => happinessOf(a, built) - happinessOf(c, built))[0], "unhappy");
          }
        }
      }
    }
    nights.push({ dk, happy: villageHappiness(vs, built), pop: vs.length, shops,
      needAvg: Object.fromEntries(NEEDS.map(n => [n.id, vs.length ? Math.round(vs.reduce((a, v) => a + v.needs[n.id], 0) / vs.length) : 0])) });
  };
  for (let dk = founded; dk < today; dk = addDays(dk, 1)) nightOf(dk);

  const homes = HOMES[L.hallLv];
  return {
    villagers: vs.map(v => ({ ...v, happy: happinessOf(v, built) })),
    happy: villageHappiness(vs, built),
    homes, pop: vs.length, built, events, nights, gone,
    sick: vs.filter(v => v.sick).length,
    needAvg: Object.fromEntries(NEEDS.map(n => [n.id,
      vs.length ? Math.round(vs.reduce((s, v) => s + v.needs[n.id], 0) / vs.length) : 0])),
    ledger: L,
  };
}

// What a villager writes when they leave: about whatever hurt most.
function goodbyeNote(v, built, why) {
  if (why === "not enough homes") return `There's no room for me anymore, so I'm off to find a home elsewhere. If the Town Hall grows, I'd love to come back. – ${v.name}`;
  const low = NEEDS.filter(n => built.has(n.home)).sort((a, b) => v.needs[a.id] - v.needs[b.id])[0];
  const lines = {
    fed: "I've been hungry for too long. The Ramen Shop is closed more than it's open.",
    rested: "I can't remember the last good night's sleep I had here.",
    healthy: "I keep getting sick and nobody's there to help.",
    fit: "The Dojo's been shut for ages. I need to move my body.",
    learning: "I'm bored stiff. The Library never opens anymore.",
    fun: "There's no peace here anymore. I need somewhere calmer.",
  };
  return `${low ? lines[low.id] : "I'm just not happy here."} I'm leaving for now. If things get better, I'll come back. – ${v.name}`;
}

// One line a villager says about last night, for the morning report.
function villagerQuote(sim, night) {
  if (!night || !sim.villagers.length) return null;
  const evs = sim.events.filter(e => e.dk === night.dk);
  const pickV = (k) => sim.villagers[Math.floor(roll(night.dk + k) * sim.villagers.length)];
  const bd = evs.find(e => e.kind === "birthday");
  if (bd) return { name: bd.name, text: "It's my birthday! Best day all year." };
  const ret = evs.find(e => e.kind === "returned");
  if (ret) return { name: ret.name, text: "It's good to be home. Things really are better now." };
  const fr = evs.find(e => e.kind === "friends");
  if (fr) return { name: fr.name, text: `${fr.other} and I have been spending a lot of time together lately.` };
  const sick = sim.villagers.find(v => v.sick);
  if (sick) return { name: sick.name, text: "I don't feel so good. A good day in the village would help." };
  const shut = Object.entries(night.shops || {}).filter(([, x]) => x.open != null && x.open <= 0);
  if (shut.length) {
    const [bid] = shut[Math.floor(roll(night.dk + "shut") * shut.length)];
    const fan = sim.villagers.find(v => NEEDS.find(n => n.id === v.fav).home === bid) || pickV("q");
    const b = buildingById(bid);
    return { name: fan.name, text: `The ${b.name} was closed again last night...` };
  }
  const lvl = evs.find(e => e.kind === "levelup");
  if (lvl) return { name: pickV("l").name, text: `Have you seen the ${buildingById(lvl.building).name}? It looks amazing now!` };
  const all = Object.values(night.shops || {}).filter(x => x.open != null);
  if (all.length && all.every(x => x.open >= 1)) return { name: pickV("g").name, text: "What a day. Everything was open and everyone was looked after." };
  return { name: pickV("m").name, text: "Not bad, not great. Could use a bit more help around here." };
}

// The week in numbers: for the Monday morning report.
function weekSummary(data, sim, today) {
  const end = addDays(today, -1), start = addDays(today, -7);
  let due = 0, done = 0;
  const per = {};
  for (const t of data.tasks) {
    if (t.archived || t.vice) continue;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (!isDueOn(t, d)) continue;
      due++; const ok = isDoneOn(t, d); if (ok) done++;
      per[t.id] = per[t.id] || { t, due: 0, done: 0 }; per[t.id].due++; if (ok) per[t.id].done++;
    }
  }
  const best = Object.values(per).filter(x => x.due >= 2).sort((a, b) => b.done / b.due - a.done / a.due || b.done - a.done)[0];
  const L = sim.ledger, a = L.byDay[start], z = L.byDay[end];
  let grew = null;
  if (a && z) for (const b of BUILDINGS) {
    if (!b.need) continue;
    const g = z.xp[b.id] - a.xp[b.id];
    if (!grew || g > grew.g) grew = { b, g };
  }
  const mins = (data.town.sessions || []).filter(s => s.dk >= start && s.dk <= end).reduce((x, s) => x + s.sec, 0) / 60;
  return { pct: due ? Math.round(done / due * 100) : null, done, due, best, grew: grew && grew.g > 0 ? grew : null, mins };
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
// The colours come from the map, and change with it: indigo dusk at night, deep
// garden green by day. The backgrounds are set on the page by paintTheme, so
// one switch recolours every screen.
const THEMES = {
  night: { bg: "#171c31", up: "#212843", up2: "#2d3555", hair: "rgba(198,206,240,0.14)", glass: "rgba(20,25,46,0.7)" },
  day:   { bg: "#25311f", up: "#313f2a", up2: "#415138", hair: "rgba(236,234,200,0.15)", glass: "rgba(33,44,28,0.72)" },
};
const paintTheme = (sky) => { try { const t = THEMES[sky] || THEMES.night, r = document.documentElement.style; for (const k in t) r.setProperty("--v-" + k, t[k]); r.background = t.bg; if (document.body) document.body.style.background = t.bg; let m = document.querySelector("meta[name=theme-color]"); if (m) m.setAttribute("content", t.bg); } catch {} };
const BG     = "var(--v-bg, #171c31)";
const BG_UP  = "var(--v-up, #212843)";
const BG_UP2 = "var(--v-up2, #2d3555)";
const HAIR   = "var(--v-hair, rgba(198,206,240,0.14))";
const SOLID  = "#f3ead8";
const DIM    = "rgba(243,234,216,0.7)";
const FAINT  = "rgba(243,234,216,0.46)";
const ACCENT = "#eeb45f";          // lantern light
const PAPER  = "#ead7ae";          // a paper screen with a lamp behind it
const GOOD   = "#9bcf8f";          // new leaves
const BAD    = "#e8785f";          // red lacquer
const FONT    = "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
const DISPLAY = "'Shippori Mincho', 'Hiragino Mincho ProN', Georgia, serif";
const MONO    = "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
// Load the lettering once. If it fails, the fallbacks above still work.
if (typeof document !== "undefined" && !document.getElementById("v-fonts")) {
  const l = document.createElement("link");
  l.id = "v-fonts"; l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600;700&display=swap";
  document.head.appendChild(l);
}

const T = {
  h1:   { fontFamily: DISPLAY, fontSize: 30, fontWeight: 600, color: SOLID, lineHeight: 1.05 },
  h2:   { fontFamily: DISPLAY, fontSize: 19, fontWeight: 600, color: SOLID, lineHeight: 1.15 },
  body: { fontFamily: FONT, fontSize: 14, fontWeight: 500, color: DIM, lineHeight: 1.5 },
  small:{ fontFamily: FONT, fontSize: 12, fontWeight: 600, color: FAINT },
  label:{ fontFamily: MONO, fontSize: 12, fontWeight: 500, color: "rgba(243,234,216,0.6)" },
  big:  (size = 44, color = SOLID) => ({ fontFamily: DISPLAY, fontSize: size, fontWeight: 600, color, lineHeight: 1, fontVariantNumeric: "tabular-nums" }),
};
const BTN = {
  solid: { background: ACCENT, color: "#1a1206", border: "none", borderRadius: 14,
    padding: "14px 18px", fontFamily: FONT, fontSize: 15, fontWeight: 600, cursor: "pointer" },
  ghost: { background: BG_UP, color: SOLID, border: `1px solid ${HAIR}`, borderRadius: 14,
    padding: "13px 16px", fontFamily: FONT, fontSize: 14, fontWeight: 600, cursor: "pointer" },
  outline: { background: "transparent", color: SOLID, border: `1.5px solid ${SOLID}`, borderRadius: 999,
    padding: "16px 20px", fontFamily: MONO, fontSize: 14.5, fontWeight: 500, cursor: "pointer" },
  quiet: { background: "transparent", color: DIM, border: `1px solid ${HAIR}`, borderRadius: 999,
    padding: "14px 20px", fontFamily: MONO, fontSize: 13.5, fontWeight: 500, cursor: "pointer" },
  chip: (on, color = ACCENT) => ({ background: on ? color : BG_UP, color: on ? "#1a1206" : DIM,
    border: `1px solid ${on ? color : HAIR}`, borderRadius: 999, padding: "8px 13px",
    fontFamily: FONT, fontSize: 13, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" }),
};
const CARD = { background: BG_UP, borderRadius: 18, border: `1px solid ${HAIR}`, padding: 16 };

// ── A BAR ──────────────────────────────────────────────────────────────────
function Bar({ pct, color = ACCENT, h = 6 }) {
  return (
    <div style={{ height: h, borderRadius: h, background: "rgba(243,234,216,0.08)", overflow: "hidden" }}>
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
      background: "rgba(8,11,22,0.66)", display: "flex", alignItems: "flex-end",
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
    door: <><path d="M6 21V4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21M3.5 21h17" {...p}/><circle cx="14.5" cy="12.5" r="1" fill={color} stroke="none"/></>,
    calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" {...p}/><path d="M3.5 10h17M8 3v4M16 3v4" {...p}/></>,
    settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" {...p}/><circle cx="15" cy="7" r="2.2" {...p}/><circle cx="9" cy="17" r="2.2" {...p}/></>,
    close: <><path d="M6 6l12 12M18 6 6 18" {...p}/></>,
    lock: <><rect x="5" y="11" width="14" height="9.5" rx="2" {...p}/><path d="M8 11V8a4 4 0 0 1 8 0v3" {...p}/></>,
    pause: <><path d="M9 5v14M15 5v14" {...p}/></>,
    back: <><path d="M15 5 8 12l7 7" {...p}/></>,
    next: <><path d="m9 5 7 7-7 7" {...p}/></>,
    plus: <><path d="M12 5v14M5 12h14" {...p}/></>,
    sun: <><circle cx="12" cy="12" r="4.2" {...p}/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" {...p}/></>,
    moon: <><path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2z" {...p}/></>,
    eye: <><path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" {...p}/><circle cx="12" cy="12" r="2.8" {...p}/></>,
    swap: <><path d="M4 8.5h14M14.5 5 18 8.5 14.5 12M20 15.5H6M9.5 12 6 15.5 9.5 19" {...p}/></>,
    news: <><path d="M5 4h11a2 2 0 0 1 2 2v13a1 1 0 0 0 1 1H6a2 2 0 0 1-2-2V5a1 1 0 0 1 1-1z" {...p}/><path d="M18 9h2v9a2 2 0 0 1-2 2M8 8h6M8 12h6M8 16h4" {...p}/></>,
    bulb: <><path d="M9 18h6M10 21h4" {...p}/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z" {...p}/></>,
    tasks: <><path d="M9 6h11M9 12h11M9 18h11" {...p}/><path d="m3.5 6 1.2 1.2L7 5M3.5 12l1.2 1.2L7 11" {...p}/><circle cx="5" cy="18" r="1.3" {...p}/></>,
    grip: <><circle cx="9" cy="7" r="1" fill={color}/><circle cx="15" cy="7" r="1" fill={color}/><circle cx="9" cy="12" r="1" fill={color}/><circle cx="15" cy="12" r="1" fill={color}/><circle cx="9" cy="17" r="1" fill={color}/><circle cx="15" cy="17" r="1" fill={color}/></>,
    play: <><path d="M8 5.5v13l10.5-6.5z" {...p}/></>,
    bag: <><path d="M5 8h14l-1.2 12H6.2z" {...p}/><path d="M9 8V6.5a3 3 0 0 1 6 0V8" {...p}/></>,
    trash: <><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" {...p}/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ display: "block", flexShrink: 0 }}>{paths[name]}</svg>;
}

// A villager's face, in a round frame.
function VillagerFace({ v, size = 36 }) {
  const look = lookOf(v), [pic, setPic] = useState(() => FACES.get(look + "|64false") || null);
  useEffect(() => { let on = true; const have = FACES.get(look + "|64false"); if (have) { setPic(have); return; } askFace(() => { if (on) setPic(facePic(look, 64, false)); }); return () => { on = false; }; }, [look]);
  return (
    <div style={{ width: size, height: size, borderRadius: size / 2, background: "linear-gradient(#4a5a72, #6f7d6a)", overflow: "hidden",
      flexShrink: 0, filter: v.sick ? "saturate(0.35) brightness(0.85)" : "none" }}>
      {pic && <img src={pic} alt="" width={size} height={size} style={{ display: "block" }}/>}
    </div>
  );
}

// ── THE ART ────────────────────────────────────────────────────────────────
// Every building, tree and lamp is drawn here in code, in one style, so they
// match each other and the ground. No picture files needed. A building is
// drawn on tiles with its door in the middle of its front, facing down-left;
// "flip" turns it to face down-right. Either way the steps land exactly on
// the path (see MAP_PLOTS for who faces which street).
const mixHex = (a, b, k) => {
  const p = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), A = p(a), B = p(b);
  return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, "0")).join("");
};
const darker = (c, k) => mixHex(c, "#1d1626", k), lighter = (c, k) => mixHex(c, "#fff6df", k);

function isoPen(x, flip) {
  const slide = { a: 0, b: 0 };                            // moves what's drawn on its lot
  const P = (a, b, z = 0) => [(a + slide.a - b - slide.b) * 32, (a + slide.a + b + slide.b) * 16 - z];
  // light comes from the left, so turned buildings swap their light and dark sides
  const lit = (side, c) => (side === "y") !== !!flip ? c : darker(c, 0.24);
  const poly = (pts, col, line = true) => {
    x.beginPath(); pts.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.closePath();
    x.fillStyle = col; x.fill();
    if (line) { x.strokeStyle = darker(typeof line === "string" ? line : col[0] === "#" ? col : "#443322", 0.22); x.lineWidth = 0.8; x.stroke(); }
  };
  const line = (pts, col, w) => { x.beginPath(); pts.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.strokeStyle = col; x.lineWidth = w; x.lineCap = "round"; x.lineJoin = "round"; x.stroke(); };
  // a flat rectangle on a wall. side "y" = front (runs along x), "x" = side wall (runs along y)
  const on = (side, at, a, b, z0, z1) => side === "y" ? [P(a, at, z0), P(b, at, z0), P(b, at, z1), P(a, at, z1)] : [P(at, a, z0), P(at, b, z0), P(at, b, z1), P(at, a, z1)];
  const pane = (side, at, a, b, z0, z1, col, ln = true) => poly(on(side, at, a, b, z0, z1), lit(side, col), ln);
  const box = (x0, y0, x1, y1, z0, z1, col, top) => {
    pane("y", y1, x0, x1, z0, z1, col); pane("x", x1, y0, y1, z0, z1, col);
    poly([P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], top || lighter(col, 0.18));
  };
  // draw something flat (a sign) on a wall, in plain pixels from its centre
  const sign = (side, a, b, z, fn) => {
    const [X, Y] = P(a, b, z); x.save(); x.translate(X, Y); x.transform(1, side === "y" ? 0.5 : -0.5, 0, 1, 0, 0); if (flip) x.scale(-1, 1); fn(x); x.restore();
  };
  // A curved tiled roof: from the eave rectangle up to the inner one. An inner
  // rectangle squeezed to a line makes a ridge; a big one makes a skirt.
  const roof = (E, I, z, h, col, o = {}) => {
    const lift = o.lift ?? 7;
    const pt = (face, s, t) => {
      const r = E.map((v, i) => v + (I[i] - v) * t);
      const zz = z + h * (0.5 * t + 0.5 * t * t) + lift * Math.pow(Math.abs(2 * s - 1), 4) * (1 - t) * (1 - t);
      if (face === "y") return P(r[0] + (r[2] - r[0]) * s, r[3], zz);
      if (face === "x") return P(r[2], r[1] + (r[3] - r[1]) * s, zz);
      if (face === "-y") return P(r[0] + (r[2] - r[0]) * s, r[1], zz);
      return P(r[0], r[1] + (r[3] - r[1]) * s, zz);
    };
    const N = 14, run = (f) => Array.from({ length: N + 1 }, (_, i) => f(i / N));
    const face = (f, c) => poly([...run(s => pt(f, s, 0)), ...run(t => pt(f, 1, t)), ...run(s => pt(f, 1 - s, 1)), ...run(t => pt(f, 0, 1 - t))], c);
    face("-y", darker(col, 0.12)); face("-x", col);
    for (const f of ["y", "x"]) {
      if (f === o.gable) {          // the end of a pitched roof: a plastered triangle with boards along the edge
        const L0 = run(t => pt(f, 0, t)), R0 = run(t => pt(f, 1, t)), edge = [...L0, ...[...R0].reverse()];
        poly(edge, lit(f, o.wall || "#f0e4cc"));
        const a = pt(f, 0, 0), b = pt(f, 1, 0), m = pt(f, 0.5, 1), base = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        line([base, m], lit(f, o.trim), 3); const q = (u, k) => [u[0] + (m[0] - u[0]) * k, u[1] + (m[1] - u[1]) * k];
        line([q(a, 0.42), q(b, 0.42)], lit(f, o.trim), 2.4); line([a, b], lit(f, o.trim), 4);
        line(edge, darker(col, 0.35), 7); line(edge.map(([X, Y]) => [X, Y - 1.5]), lit(f, lighter(col, 0.1)), 4);
        continue;
      }
      const e = run(s => pt(f, s, 0)), c = lit(f, col);
      poly([...e, ...e.map(([X, Y]) => [X, Y + 5]).reverse()], lit(f, darker(o.trim || col, 0.3)));
      face(f, c);
      const len = f === "y" ? E[2] - E[0] : E[3] - E[1], n = Math.max(4, Math.round(len * 4.2));
      for (let i = 1; i < n; i++) line(run(t => pt(f, i / n, t)), darker(c, 0.2), 1);
      line(run(s => pt(f, s, 0.02)), lighter(c, 0.22), 1.6);
    }
    const cap = lighter(col, 0.14);
    for (const [f, s] of [["y", 0], ["y", 1], ["x", 0]]) { if (o.gable) break; const l = run(t => pt(f, s, t)); line(l, darker(col, 0.4), 5); line(l.map(([X, Y]) => [X, Y - 1]), cap, 3); }
    const top = [[I[0], I[1]], [I[2], I[1]], [I[2], I[3]], [I[0], I[3]]].map(([a, b]) => P(a, b, z + h));
    if (Math.abs(I[2] - I[0]) < 0.1 || Math.abs(I[3] - I[1]) < 0.1) {
      const a = P(I[0], I[1], z + h), b = P(I[2], I[3], z + h);
      line([a, b], darker(col, 0.4), 8); line([[a[0], a[1] - 2], [b[0], b[1] - 2]], cap, 5);
      for (const q of [a, b]) { x.beginPath(); x.arc(q[0], q[1] - 4, 4, 0, 7); x.fillStyle = o.gold ? "#e8bb4a" : darker(col, 0.25); x.fill(); if (o.gold > 1) line([[q[0], q[1] - 6], [q[0] + (q === a ? -5 : 5), q[1] - 15]], "#e8bb4a", 3.5); }
    } else poly(top, darker(col, 0.3));
    return pt;
  };
  const lantern = (a, b, z, col, r = 5) => {
    const [X, Y] = P(a, b, z);
    if (x.lights) x.lights.push([X * (flip ? -1 : 1), Y, r, col]);
    line([[X, Y - r - 5], [X, Y - r]], "#33261c", 1.2);
    x.beginPath(); x.ellipse(X, Y, r, r * 1.25, 0, 0, 7); x.fillStyle = col; x.fill(); x.strokeStyle = darker(col, 0.3); x.lineWidth = 0.8; x.stroke();
    x.beginPath(); x.ellipse(X - r * 0.25, Y, r * 0.4, r * 0.85, 0, 0, 7); x.fillStyle = "rgba(255,236,180,0.55)"; x.fill();
    x.fillStyle = "#33261c"; x.fillRect(X - r * 0.6, Y - r * 1.4, r * 1.2, 1.8); x.fillRect(X - r * 0.6, Y + r * 1.1, r * 1.2, 1.8);
  };
  return { x, P, lit, poly, line, pane, box, sign, roof, lantern, on, slide };
}

// ── THE BUILDINGS ──────────────────────────────────────────────────────────
// Each place has its own shape and its own yard. The levels tell one story:
// 0 the old building, boarded up with holes in its roof · 1 the same building,
// repaired · 2 it opens for business · 3 it adds what it's known for · 4 a
// second part and a full yard · 5 the showpiece.
const LOOKS = {
  hall:    { roof: "#465469", wall: "#f7f0e0", trim: "#54392a", cloth: "#d9a838" },
  ramen:   { roof: "#b9503a", wall: "#efdcba", trim: "#5d3524", cloth: "#cf3b2c" },
  inn:     { roof: "#8a5f3f", wall: "#f0dfc0", trim: "#553828", cloth: "#dd8a38" },
  clinic:  { roof: "#578c6c", wall: "#fbf8ee", trim: "#6b5640", cloth: "#4a9c74" },
  dojo:    { roof: "#4a4042", wall: "#f1e4ca", trim: "#a83e2e", cloth: "#b53a2c" },
  library: { roof: "#5269a3", wall: "#f4ecdb", trim: "#463d47", cloth: "#6482c9" },
  garden:  { roof: "#5d6672", wall: "#efe6d2", trim: "#5a3a28", cloth: "#7c8a94" },
  bath:    { roof: "#448b94", wall: "#e9dabd", trim: "#60442f", cloth: "#3f9fae" },
};
// The badge over each door, drawn white on the building's colour.
function crest(x, id, r, col = "#fffaf0") {
  const k = r / 10; x.save(); x.scale(k, k); x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 1.8; x.lineCap = "round"; x.lineJoin = "round"; x.beginPath();
  if (id === "ramen") { x.moveTo(-6, 0); x.lineTo(6, 0); x.arc(0, 0, 6, 0, Math.PI); x.fill(); x.beginPath(); x.moveTo(-1, -2); x.lineTo(4, -7); x.moveTo(2, -2); x.lineTo(6, -6); x.stroke(); }
  else if (id === "inn") { x.moveTo(-6.4, -7.4); x.quadraticCurveTo(-3.4, -5.6, 0, -5.6); x.quadraticCurveTo(3.4, -5.6, 6.4, -7.4); x.bezierCurveTo(7.6, -2, 7.4, 6.8, 0, 6.8); x.bezierCurveTo(-7.4, 6.8, -7.6, -2, -6.4, -7.4); x.moveTo(-0.7, -1.2); x.arc(-3, -1.2, 2.3, 0, 7); x.moveTo(5.3, -1.2); x.arc(3, -1.2, 2.3, 0, 7); x.moveTo(-1.1, 1.6); x.lineTo(1.1, 1.6); x.lineTo(0, 4); x.closePath(); x.fill("evenodd"); for (const u of [-3, 3]) { x.beginPath(); x.arc(u, -1.2, 1.1, 0, 7); x.fill(); } }
  else if (id === "clinic") { x.fillRect(-2, -6, 4, 12); x.fillRect(-6, -2, 12, 4); }
  else if (id === "dojo") { x.moveTo(-5.5, 5); x.lineTo(5.5, -6); x.moveTo(5.5, 5); x.lineTo(-5.5, -6); x.moveTo(-5.6, 1.6); x.lineTo(-1.8, 5.2); x.moveTo(5.6, 1.6); x.lineTo(1.8, 5.2); x.stroke(); }
  else if (id === "library") { x.lineWidth = 0.9; x.arc(0, 0.2, 5, 1.5708 - 2.3, 1.5708 + 2.3); x.stroke(); for (const s of [-1, 1]) for (let i = 0; i < 4; i++) for (const d of [-1, 1]) { const a = 1.5708 + s * (0.42 + i * 0.6); x.save(); x.translate(Math.cos(a) * 5, 0.2 + Math.sin(a) * 5); x.rotate(a + s * 1.5708 - s * d * 0.72); x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(1.7, -1.5, 3.7, 0); x.quadraticCurveTo(1.7, 1.5, 0, 0); x.fill(); x.restore(); } }
  else if (id === "bath") { const leaf = (a, h, w) => { x.save(); x.translate(0, 5); x.rotate(a); x.beginPath(); x.moveTo(0, 0); x.bezierCurveTo(-w, -h * 0.35, -w * 0.8, -h * 0.8, 0, -h); x.bezierCurveTo(w * 0.8, -h * 0.8, w, -h * 0.35, 0, 0); x.fill(); x.restore(); }; for (const a of [-1.22, -0.62, 0, 0.62, 1.22]) leaf(a, a ? 10 - Math.abs(a) * 1.6 : 12, 2.7) }
  else { x.arc(0, 0, 6.4, 0, 7); x.stroke(); x.beginPath(); x.moveTo(0, -4); x.lineTo(0, 0); x.lineTo(3, 1.8); x.stroke(); }
  x.restore();
}

const FRONT = 0.95;                 // where the front walls stand, in tiles from the lot's middle
const PLINTH = { garden: 0, hall: 22, ramen: 8, inn: 11, clinic: 11, dojo: 13, library: 12, bath: 10 };
// The ground a building covers: half its width, its depth, a nudge sideways, and how far back its front stands.
// It's the same at every level, so nothing in the yard ever has to shift. Levels only add.
const FOOT = { hall: [2.1, 2.65, 0, 0], ramen: [1.7, 2.4, 0, 0], inn: [1.75, 1.95, 0, 0], clinic: [1.4, 2.4, -0.2, 0], dojo: [1.85, 1.95, 0, 0.35], library: [1.42, 2.84, 0, 0], bath: [1.38, 2.1, -0.25, 0.1] };
const SLIDE = { dojo: -0.9 };        // the dojo stands off to one side, to leave room for its armoury yard
const plinthOf = (id) => PLINTH[id];

// How far a flight of steps reaches, for a floor that high (in tiles).
const stairRun = (h) => Math.ceil(h / 5.5) * 0.19;
function drawBuilding(x, id, lv, flip) {
  x.save(); if (flip) x.scale(-1, 1);
  const pen = isoPen(x, flip), { P, lit, poly, line, pane, box, sign, roof, lantern, on, slide } = pen; slide.a = SLIDE[id] || 0;
  // Drawn a second time with the see-through parts in two marker colours (front
  // wall, side wall), to learn exactly which pixels are glass or open doorway.
  const glass = (side, at, a, b, z0, z1, col) => poly(on(side, at, a, b, z0, z1), x.marking ? (side === "y" ? "#ff00ff" : "#00ffff") : lit(side, col), false);
  const L = LOOKS[id], F = FRONT, base = plinthOf(id, lv), old = lv === 0;
  // each thing keeps its own run of chance, so its leaves and stones look the same at every level
  let seed = 0, seedOf = id; const rr = () => rnd(seedOf, seed++, "bd");
  const fix = (name, fn) => { const k = seedOf, n = seed; seedOf = id + name; seed = 0; fn(); seedOf = k; seed = n; };
  const from = (level, name, fn) => { if (lv >= level) fix(name, fn); };
  const sx = flip ? -1 : 1;
  const anim = (o) => { if (x.anims) x.anims.push({ ...o, x: o.x * sx }); };
  const oval = (X, Y, a, b, c) => { x.beginPath(); x.ellipse(X, Y, a, b, 0, 0, 7); x.fillStyle = c; x.fill(); };
  const flat = (x0, y0, x1, y1, z, col, ln) => poly([P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)], col, ln);
  const clip = (pts, fn) => { x.save(); x.beginPath(); pts.forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); x.closePath(); x.clip(); fn(); x.restore(); };
  // one of the map's own trees or plants, standing in the yard
  const put = (kind, a, b, s = 1, z = 0) => { const [X, Y] = P(a, b, z); x.save(); x.translate(X, Y); x.scale(sx * s, s); const keep = x.lights; x.lights = null; drawThing(x, kind); x.lights = keep; x.restore(); if (kind === "lantern" && keep_) keep_.push([X * sx, Y - 28 * s, 3 * s, "#f2c25a", "still"]); };
  const keep_ = x.lights;
  // loose foliage: many small dabs, the way the trees are drawn
  const leaves = (X, Y, w, h, cols, n) => { for (let i = 0; i < n; i++) { const a = rr() * 6.283, d = Math.sqrt(rr()), up = Math.sin(a) * d; x.beginPath(); x.ellipse(X + Math.cos(a) * d * w, Y + up * h, 1.3 + rr() * 1.3, 1 + rr() * 0.8, rr() * 3, 0, 7); x.fillStyle = cols[up > 0.35 ? 0 : up < -0.25 ? 2 : 1]; x.fill(); } };
  const GREEN = ["#476b38", "#66904b", "#8fb465"];
  const pot = (a, b, s = 1, bloom, z = 0) => {
    const [X, Y] = P(a, b, z), r = 7 * s;
    oval(X + 2, Y + 1, r * 1.1, r * 0.5, "rgba(30,36,22,0.28)");
    const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, "#c27a52"); g.addColorStop(0.45, "#a8603e"); g.addColorStop(1, "#6f3d28");
    x.fillStyle = g; x.beginPath(); x.moveTo(X - r * 0.85, Y - r * 1.25); x.quadraticCurveTo(X - r * 0.9, Y - r * 0.3, X - r * 0.5, Y); x.quadraticCurveTo(X, Y + r * 0.25, X + r * 0.5, Y); x.quadraticCurveTo(X + r * 0.9, Y - r * 0.3, X + r * 0.85, Y - r * 1.25); x.fill();
    oval(X, Y - r * 1.25, r * 0.98, r * 0.42, "#c98660"); oval(X, Y - r * 1.25, r * 0.76, r * 0.3, "#3d2c20");
    line([[X, Y - r * 1.2], [X - 1, Y - r * 2.3]], "#5c4636", 1.8 * s);
    leaves(X, Y - r * 2.5, r * 1.25, r * 1.2, GREEN, 60);
    if (bloom) for (let i = 0; i < 11; i++) { const q = rr() * 6.28, d = Math.sqrt(rr()); oval(X + Math.cos(q) * d * r * 1.1, Y - r * 2.6 + Math.sin(q) * d * r, 1.7 * s, 1.5 * s, i % 3 ? bloom : lighter(bloom, 0.5)); }
  };
  const planter = (x0, y0, x1, y1, cols) => {             // a raised bed with rows growing in it
    box(x0, y0, x1, y1, 0, 6, "#8a6444", "#4a3626"); flat(x0 + 0.06, y0 + 0.06, x1 - 0.06, y1 - 0.06, 6, "#4a3626", false);
    const n = Math.round((x1 - x0) / 0.2), m = Math.round((y1 - y0) / 0.17);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const [X, Y] = P(x0 + 0.13 + i * 0.2, y0 + 0.12 + j * 0.17, 7); leaves(X, Y - 3, 3.4, 3.6, GREEN, 7); if (cols && (i + j) % 2) oval(X, Y - 6, 1.7, 1.5, cols[(i * 2 + j) % cols.length]); }
  };
  const grass = (a, b, n = 6, h = 11) => { const [X, Y] = P(a, b); for (let i = 0; i < n; i++) { const d = (i / (n - 1) - 0.5) * n * 1.7, q = h * (0.6 + rr() * 0.6); x.beginPath(); x.moveTo(X + d, Y); x.quadraticCurveTo(X + d * 1.1, Y - q * 0.6, X + d * 1.5 + (rr() - 0.5) * 5, Y - q); x.strokeStyle = GREEN[i % 3]; x.lineWidth = 1.5; x.lineCap = "round"; x.stroke(); } };
  const stoneAt = (X, Y, w, h, c) => { x.beginPath(); x.moveTo(X - w, Y); x.quadraticCurveTo(X - w * 0.95, Y - h * 0.9, X - w * 0.2, Y - h); x.quadraticCurveTo(X + w * 0.9, Y - h * 0.95, X + w, Y); x.quadraticCurveTo(X, Y + h * 0.35, X - w, Y); x.fillStyle = c; x.fill(); x.beginPath(); x.moveTo(X - w * 0.8, Y - h * 0.45); x.quadraticCurveTo(X - w * 0.5, Y - h * 0.95, X + w * 0.3, Y - h * 0.86); x.quadraticCurveTo(X - w * 0.1, Y - h * 0.6, X - w * 0.8, Y - h * 0.45); x.fillStyle = lighter(c, 0.3); x.fill(); };
  const fence = (a0, b0, a1, b1, h = 20, col = "#9c8a52") => { const n = Math.max(3, Math.round(Math.hypot(a1 - a0, b1 - b0) * 7)); for (let i = 0; i <= n; i++) { const t = i / n, a = a0 + (a1 - a0) * t, b = b0 + (b1 - b0) * t, q = h + (i % 2) * 1.6; line([P(a, b), P(a, b, q)], i % 3 ? col : darker(col, 0.18), 3); } for (const z of [h * 0.35, h * 0.8]) line([P(a0, b0, z), P(a1, b1, z)], darker(col, 0.42), 1.8); };
  const flag = (a, b, h, w, len, col) => { const [X, Y] = P(a, b); line([[X, Y], [X, Y - h]], "#4b3526", 2.6); line([[X - 1, Y - h + 2], [X + w + 1, Y - h + 2]], "#4b3526", 1.8); oval(X, Y - h - 1, 2.2, 2.2, lv >= 5 ? "#e8bb4a" : "#4b3526"); anim({ type: "flag", x: X, y: Y - h + 3, w: w * sx, h: len, col, id }); };
  const steam = (a, b, z, s = 1) => { const [X, Y] = P(a, b, z); anim({ type: "steam", x: X, y: Y, s }); };
  const smoke = (a, b, z, s = 1) => { const [X, Y] = P(a, b, z); anim({ type: "smoke", x: X, y: Y, s }); };
  const barrel = (a, b, s = 1) => { const [X, Y] = P(a, b); const w = 7 * s, h = 15 * s, g = x.createLinearGradient(X - w, 0, X + w, 0); g.addColorStop(0, "#b07d4e"); g.addColorStop(1, "#6b452c"); x.fillStyle = g; x.beginPath(); x.moveTo(X - w * 0.85, Y - h); x.quadraticCurveTo(X - w * 1.15, Y - h / 2, X - w * 0.85, Y); x.quadraticCurveTo(X, Y + w * 0.6, X + w * 0.85, Y); x.quadraticCurveTo(X + w * 1.15, Y - h / 2, X + w * 0.85, Y - h); x.fill(); for (const t of [0.25, 0.75]) { x.beginPath(); x.ellipse(X, Y - h * t, w, w * 0.45, 0, 0, Math.PI); x.strokeStyle = "#4a4038"; x.lineWidth = 1.6; x.stroke(); } oval(X, Y - h, w * 0.86, w * 0.42, "#c79566"); };
  const crate = (a, b, s = 0.26, h = 12, col = "#a5784a") => { box(a - s, b - s, a + s, b + s, 0, h, col); line([P(a - s, b + s, h * 0.5), P(a + s, b + s, h * 0.5), P(a + s, b - s, h * 0.5)], darker(col, 0.35), 1); };

  // ── age and damage ──
  const mould = (pts, n, where = "low") => clip(pts, () => { if (x.marking) x.globalAlpha = 0;      // dirt on the glass doesn't hide anyone
    const X = pts.map(q => q[0]), Y = pts.map(q => q[1]), x0 = Math.min(...X), x1 = Math.max(...X), y0 = Math.min(...Y), y1 = Math.max(...Y), H = y1 - y0;
    for (let k = 0; k < n; k++) {
      const cx = x0 + rr() * (x1 - x0), cy = where === "low" ? y1 - rr() * rr() * H * 0.75 : y0 + rr() * H, R = 5 + rr() * 9;
      for (let i = 0; i < 46; i++) { const a = rr() * 6.283, d = rr() * R; x.beginPath(); x.ellipse(cx + Math.cos(a) * d * 1.15, cy + Math.sin(a) * d * 0.8, 0.6 + rr() * 1.7, 0.5 + rr() * 1.2, 0, 0, 7); x.fillStyle = ["rgba(58,72,40,0.5)", "rgba(84,98,52,0.45)", "rgba(38,44,30,0.45)", "rgba(112,122,70,0.4)"][i % 4]; x.fill(); }
    }
    // damp running down from the top
    for (let k = 0; k < n * 2; k++) { const a = x0 + rr() * (x1 - x0), q = H * (0.3 + rr() * 0.5), g = x.createLinearGradient(0, y0, 0, y0 + q); g.addColorStop(0, "rgba(52,46,34,0.38)"); g.addColorStop(1, "rgba(52,46,34,0)"); x.fillStyle = g; x.fillRect(a, y0, 1.5 + rr() * 4, q); }
  });
  const crack = (p, len, dir = 1) => { let [X, Y] = p; const pts = [[X, Y]]; for (let i = 0; i < 6; i++) { X += dir * (rr() * 1.5 - 0.3) * len / 9; Y += (0.5 + rr()) * len / 7; pts.push([X, Y]); } line(pts, "#3f352b", 1.3); const m = pts[2]; line([m, [m[0] - dir * len * 0.16, m[1] + len * 0.17], [m[0] - dir * len * 0.2, m[1] + len * 0.32]], "#3f352b", 1); line([pts[4], [pts[4][0] + dir * len * 0.17, pts[4][1] + len * 0.1]], "#3f352b", 0.9); };
  const hole = (pt, f, s, t, rs, rt) => {                  // through the roof: dark inside, rafters showing
    const pts = []; for (let i = 0; i < 13; i++) { const a = i / 13 * 6.283, d = 0.72 + rr() * 0.5; pts.push(pt(f, s + Math.cos(a) * rs * d, Math.max(0.02, Math.min(0.97, t + Math.sin(a) * rt * d)))); }
    poly(pts, "#1c1613", "#15100d");
    clip(pts, () => { for (let i = -3; i <= 3; i++) line([pt(f, s + i * rs * 0.36, Math.max(0, t - rt * 1.4)), pt(f, s + i * rs * 0.36, Math.min(1, t + rt * 1.4))], "#7d6143", 2.6); for (const k of [-0.5, 0.35]) line([pt(f, s - rs * 1.4, t + k * rt), pt(f, s + rs * 1.4, t + k * rt)], "#5d472f", 1.8); });
  };
  const roofMoss = (pt, f, s, t, n, R = 9) => { const [X, Y] = pt(f, s, t); leaves(X, Y, R * 1.5, R * 0.75, ["#4d6332", "#657d3f", "#85994f"], n); };
  // a sawn board nailed flat across a window: square ends, a lit top edge, grain and nails
  const plank = (side, at, a, b, za, zb, h = 5.2) => {
    const pt = (q, z) => side === "y" ? P(q, at + 0.035, z) : P(at + 0.035, q, z), c = lit(side, ["#8c7254", "#7f674b", "#967b5b"][Math.floor(rr() * 3)]), at_ = (t, u) => pt(a + (b - a) * t, za + (zb - za) * t + h * u);
    poly([at_(0, -0.22), at_(1, -0.22), at_(1, 0.1), at_(0, 0.1)], "rgba(30,20,14,0.4)", false);
    poly([at_(0, 0), at_(1, 0), at_(1, 1), at_(0, 1)], c, "#3a2c20"); line([at_(0.02, 0.92), at_(0.98, 0.92)], lighter(c, 0.24), 0.9);
    for (const u of [0.34, 0.64]) line([at_(0.05, u), at_(0.5, u + 0.07), at_(0.95, u - 0.02)], darker(c, 0.2), 0.5);
    for (const t of [0.07, 0.93]) for (const u of [0.28, 0.72]) { const [X, Y] = at_(t, u); oval(X, Y, 0.62, 0.62, "#2f2a26"); }
  };

  // ── one block of building ──
  // {x0,x1,y0,y1} on the ground, floors stacked up. Returns its roof and height.
  // where builders would work on this roof: a patch of it, a stage at its eave, a ladder
  const mark = (pt, E, z, face, high) => {
    const s0 = id === "bath" ? 0.09 : id === "inn" ? 0.66 : 0.62, s1 = s0 + 0.29, m = ([X, Y]) => [X * sx, Y], y = face === "y", N = 8, M = 5, out = y ? E[3] + 0.1 : E[2] + 0.1, q = (s) => y ? E[0] + (E[2] - E[0]) * s : E[1] + (E[3] - E[1]) * (1 - s), p = (s, d, h) => m(y ? P(q(s), out + d, h) : P(out + d, q(s), h)), mid = (s0 + s1) / 2;
    x.work = { grid: Array.from({ length: N + 1 }, (_, i) => Array.from({ length: M + 1 }, (_, j) => m(pt(face, y ? s0 + (s1 - s0) * i / N : 1 - s0 - (s1 - s0) * i / N, 0.03 + (high - 0.06) * j / M)))),
      poles: [s0, s1].map(s => [p(s, 0.2, 0), p(s, 0.2, z + 15)]), deck: [p(s0, 0.02, z - 3), p(s1, 0.02, z - 3)], ladder: [p(s1 - 0.03, 0.75, 0), p(s1 - 0.07, 0.12, z + 6)], pile: p(mid - 0.1, 0.95, 0), run: [y ? sx : sx, y ? 1 : -1] };
  };
  const block = (o) => {
    const wall = o.wall || L.wall, trim = o.trim || L.trim, col = o.roof || L.roof, bz = o.base ?? base, n = o.floors || 1;
    let { x0, x1, y0, y1 } = o, z = (o.z || 0) + bz, R = null, zTop = z; const stone = old ? "#87857a" : o.stone || "#a9a496";
    if (bz) {
      const px = o.join ? x0 : x0 - 0.2; box(px, y0 - 0.12, x1 + 0.2, y1 + 0.24, o.z || 0, z, stone, lighter(stone, 0.26));
      for (let q = 5; q < bz; q += 5) { line([P(px, y1 + 0.24, q), P(x1 + 0.2, y1 + 0.24, q), P(x1 + 0.2, y0 - 0.12, q)], "rgba(60,56,46,0.32)", 0.9); }
      const rows = Math.ceil(bz / 5); for (let q = 0; q < rows; q++) for (let a = px + (q % 2) * 0.2 + 0.2; a < x1 + 0.1; a += 0.42) line([P(a, y1 + 0.24, q * 5), P(a, y1 + 0.24, Math.min(bz, q * 5 + 5))], "rgba(60,56,46,0.25)", 0.8);
    }
    if (o.door) x.room = { a: P(x0 + 0.28, y1 - 0.14, z), b: P(x1 - 0.1, y1 - 0.14, z), b2: P(x1 - 0.14, y1 - 0.1, z), c: P(x1 - 0.14, y0 + 0.28, z), door: (0 - x0 - 0.28) / (x1 - x0 - 0.38), side: true, sx };
    if (o.door) {
      const st = Math.ceil(bz / 5.5), sw = o.sw || 0.46, run = 0.19, ya = y1 + 0.24 + (o.stoop || 0), yb = ya + st * run, cheek = (a) => {
        const a0 = a - 0.065, a1 = a + 0.065, top = bz + 3, c = darker(stone, 0.05);
        pane("y", yb + 0.05, a0, a1, 0, 5, c); poly([P(a1, ya, 0), P(a1, yb + 0.05, 0), P(a1, yb + 0.05, 5), P(a1, ya + 0.1, top), P(a1, ya, top)], lit("x", c)); poly([P(a0, yb + 0.05, 5), P(a1, yb + 0.05, 5), P(a1, ya + 0.1, top), P(a0, ya + 0.1, top)], lighter(stone, 0.4)); poly([P(a0, ya, top), P(a1, ya, top), P(a1, ya + 0.1, top), P(a0, ya + 0.1, top)], lighter(stone, 0.46));
      };
      cheek(-sw - 0.065);
      for (let i = 0; i < st; i++) { const z0 = bz * i / (st + 0.4), z2 = bz * (i + 1) / (st + 0.4), b = yb - i * run; pane("y", b, -sw, sw, z0, z2, darker(stone, 0.1)); poly([P(-sw, ya, z2), P(sw, ya, z2), P(sw, b, z2), P(-sw, b, z2)], lighter(stone, 0.46)); }
      cheek(sw + 0.065);
    }
    for (let k = 0; k < n; k++) {
      const h = k ? (o.upper || 30) : (o.tall || 42), z1 = z + h, last = k === n - 1, len = y1 - y0, wd = x1 - x0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const wl = o.boards ? "#94704e" : wall;
      pane("y", y1, x0, x1, z, z1, wl); pane("x", x1, y0, y1, z, z1, wl);
      if (o.boards) for (let q = z + 6; q < z1; q += 6) line([P(x0, y1, q), P(x1, y1, q), P(x1, y0, q)], "rgba(50,32,22,0.35)", 0.9);
      else if (!k && !o.plain) { pane("y", y1, x0, x1, z, z + 9, mixHex(trim, wall, 0.18)); pane("x", x1, y0, y1, z, z + 9, mixHex(trim, wall, 0.18)); }
      const win = (side, at, c, ww, a, b, kind) => {
        const p0 = c - ww / 2, p1 = c + ww / 2, pt = (q, zz) => side === "y" ? P(q, at, zz) : P(at, q, zz);
        if (kind === "books" && lv >= 2 && !(side === "y" && !k && o.door)) {
          const g = 0.09, q0 = c - ww * 0.62, q1 = c + ww * 0.62, lo = k ? a - 3 : a - 4, hi = k ? b + 4.5 : b + 3; pane(side, at, q0 - 0.06, q1 + 0.06, lo - 2, hi + 2, trim); pane(side, at, q0, q1, lo, hi, "#4a3022", false); pane(side, at, q0, q1, hi - 3.2, hi, "#ffe9b0", false);
          const H = (hi - lo) / 2; for (const i of [0, 1]) { const z0 = lo + i * H; shelf(side, at, q0 + 0.01, q1 - 0.01, z0 + 1, z0 + H - 1.6, 1.25); pane(side, at, q0, q1, z0 - 0.4, z0 + 1, "#a5744a", false); } line([pt(q0, hi), pt(q0, lo), pt(q1, lo), pt(q1, hi), pt(q0, hi)], lighter(trim, 0.12), 1.2); return;
        }
        pane(side, at, p0 - 0.05, p1 + 0.05, a - 2, b + 2, trim); (o.door && !k ? glass : pane)(side, at, p0, p1, a, b, "#ffe9b0", false);
        line([pt(c, a), pt(c, b)], trim, 1.1); if (k) line([pt(p0, (a + b) / 2), pt(p1, (a + b) / 2)], trim, 1.2); if (k && ww > 0.55) for (const q of [0.25, 0.75]) line([pt(p0 + ww * q, a), pt(p0 + ww * q, b)], trim, 0.9);
      };
      const kind = o.win;
      if (!k && o.open) {
        // the whole front stands open: you see right inside
        const a0 = x0 + 0.14, a1 = x1 - 0.14, t = z1 - 8; glass("y", y1, a0, a1, z, t, "#ffe3a4");
        if (o.open === "shop") { pane("y", y1, a0, a1, z, z + 14, "#b07a48", false); for (let a = a0 + 0.2; a < a1; a += 0.2) line([P(a, y1, z), P(a, y1, z + 14)], "rgba(80,44,22,0.4)", 0.8); line([P(a0, y1, z + 14), P(a1, y1, z + 14)], "#7d4a2f", 1.6); for (let a = a0 + 0.06; a < a1 - 0.05; a += 0.12) if (a < a0 + 0.5 || a > a1 - 0.5) { pane("y", y1, a, a + 0.07, z + 14, z + 18 + rr() * 5, ["#7d3b2a", "#4d6b52", "#a3763c", "#33505e"][Math.floor(rr() * 4)], false); } }
        else { for (let a = a0 + 0.3; a < a1; a += 0.42) line([P(a, y1, z), P(a, y1, t)], "#c08a4c", 1); pane("y", y1, a0, a1, z, z + 5, "#a87646", false); }
      } else if (!k && o.door) {
        const dw = o.dw || 0.44, dz = z + 30;
        pane("y", y1, -dw - 0.08, dw + 0.08, z, dz + 3, trim); glass("y", y1, -dw, dw, z, dz, "#54381f");
        for (const q of [-1, 1]) { const a = Math.min(q * dw, q * dw * 0.6), b = Math.max(q * dw, q * dw * 0.6); pane("y", y1, a, b, z, dz, "#fbe7b4", false); for (const h of [0.3, 0.62]) line([P(a, y1, z + 30 * h), P(b, y1, z + 30 * h)], trim, 0.7); line([P(q * dw * 0.6, y1, z), P(q * dw * 0.6, y1, dz)], trim, 1.8); }
        for (const s of [-1, 1]) { const e = s < 0 ? x0 : x1, side = (s * dw + e) / 2 + s * 0.03, ww = Math.min(0.8, Math.abs(e - s * dw) - 0.24); if (ww > 0.2) win("y", y1, side, ww, z + 10, z + 31, kind); }
      } else { const m = Math.max(1, Math.round(wd / 0.95)); for (let i = 0; i < m; i++) win("y", y1, x0 + wd * (i + 0.5) / m, wd / m * 0.62, z + (k ? 8 : 10), z + (k ? 23 : 31), kind); }
      { const m = Math.max(1, Math.round(len / 1.05)); for (let i = 0; i < m; i++) win("x", x1, y0 + len * (i + 0.5) / m, len / m * (k ? 0.58 : 0.68), z + (k ? 8 : 10), z + (k ? 23 : 31), kind); }
      for (const q of [x0 + 0.05, x1 - 0.05]) pane("y", y1, q - 0.05, q + 0.05, z, z1, trim, false);
      for (const q of [y0 + 0.05, y1 - 0.05]) pane("x", x1, q - 0.05, q + 0.05, z, z1, trim, false);
      pane("y", y1, x0, x1, z1 - 4, z1, trim, false); pane("x", x1, y0, y1, z1 - 4, z1, trim, false);
      poly(on("y", y1, x0, x1, z1 - 9, z1), "rgba(40,24,20,0.22)", false); poly(on("x", x1, y0, y1, z1 - 9, z1), "rgba(40,24,20,0.22)", false);
      if (o.after) o.after(k, z, z1, { x0, x1, y0, y1 });
      if (k && o.balcony) {
        poly([P(x0 - 0.2, y1 + 0.2, z), P(x1 + 0.2, y1 + 0.2, z), P(x1 + 0.2, y1, z), P(x0, y1, z)], "#7d5a3c"); poly([P(x1 + 0.2, y0, z), P(x1 + 0.2, y1 + 0.2, z), P(x1, y1, z), P(x1, y0, z)], "#6d4c32");
        for (const q of [4, 9]) line([P(x0 - 0.2, y1 + 0.2, z + q), P(x1 + 0.2, y1 + 0.2, z + q), P(x1 + 0.2, y0, z + q)], trim, q > 5 ? 2.4 : 1.2);
        for (let a = x0 - 0.2; a <= x1 + 0.2; a += 0.22) line([P(a, y1 + 0.2, z), P(a, y1 + 0.2, z + 9)], trim, 1.1); for (let b = y0; b <= y1 + 0.2; b += 0.22) line([P(x1 + 0.2, b, z), P(x1 + 0.2, b, z + 9)], trim, 1.1);
        if (o.rail) o.rail(k, z, z1, { x0, x1, y0, y1 });
      }
      const v = o.over ?? 0.3, E = [o.join ? x0 : x0 - v, y0 - v, x1 + v, y1 + v], opt = { trim, wall, gold: 0 };
      if (last) {
        const g = o.gable, I = g === "x" ? [E[0], cy, E[2], cy] : g === "y" ? [cx, E[1], cx, E[3]] : wd > len ? [cx - (wd - len) / 2 - 0.25, cy, cx + (wd - len) / 2 + 0.25, cy] : [cx, cy - (len - wd) / 2 - 0.2, cx, cy + (len - wd) / 2 + 0.2];
        if (o.roofless) { zTop = z1; break; }
        R = roof(E, I, z1 - 2, o.pitch || 38, col, { ...opt, gable: g, lift: g ? 0 : 7, gold: o.gold || 0 }); if (o.door && !k) mark(R, E, z1 - 2, g === "y" ? "x" : "y", 0.62); zTop = z1 - 2 + (o.pitch || 38);
      } else {
        const s = o.shrink ?? 0.84, nw = wd * s / 2, nl = len * s / 2; const sk = roof(E, [cx - nw, cy - nl, cx + nw, cy + nl], z1 - 2, 12, col, opt); if (o.door && !k) mark(sk, E, z1 - 2, "y", 1);
        x0 = cx - nw; x1 = cx + nw; y0 = cy - nl; y1 = cy + nl; z = z1 + 8;
      }
    }
    return { R, top: zTop, x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  };
  const badge = (z, y = F + 0.42, a = 0) => sign("y", a, y, z, (c) => {
    const r = 10.5; c.beginPath(); c.arc(0, 0, r + 2, 0, 7); c.fillStyle = old ? "#6b5c45" : lv >= 5 ? "#e8bb4a" : darker(L.trim, 0.1); c.fill();
    c.beginPath(); c.arc(0, 0, r, 0, 7); c.fillStyle = old ? mixHex(L.cloth, "#7d7460", 0.55) : L.cloth; c.fill(); crest(c, id, r);
  });
  // bedding folded over a railing
  // The great signs, drawn by the same hand as the giant ramen bowl: one plain
  // chunky object, a few details. r = half its width. They stand in line with the
  // front wall: across is along the wall, and "back" goes in toward it.
  const side = (X, r, a, b, c) => { const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, a); g.addColorStop(0.5, b); g.addColorStop(1, c); return g; };
  const trace = (p) => { x.beginPath(); p.forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); x.closePath(); };
  const shape = (fill, fn) => { x.beginPath(); fn(); x.closePath(); x.fillStyle = fill; x.fill(); };
  // corners taken off, so nothing looks cut from paper
  const soft = (p, k) => p.flatMap((q, i) => { const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length], to = (o) => { const l = Math.hypot(o[0] - q[0], o[1] - q[1]), f = Math.min(k, l * 0.45) / l; return [q[0] + (o[0] - q[0]) * f, q[1] + (o[1] - q[1]) * f]; }, A = to(a), B = to(b); return [0, 0.25, 0.5, 0.75, 1].map(t => [0, 1].map(d => A[d] * (1 - t) ** 2 + q[d] * 2 * t * (1 - t) + B[d] * t * t)); });
  // an outline with real thickness: every edge you could see gets its own face, tops lighter than sides
  const solid = (p, deep, front, top, dark, from = 0) => {
    const at = (q, d) => [q[0] + d * sx, q[1] - d], area = p.reduce((s, q, i) => { const n = p[(i + 1) % p.length]; return s + q[0] * n[1] - n[0] * q[1]; }, 0), w = area > 0 ? 1 : -1, faces = [];
    p.forEach((a, i) => { const b = p[(i + 1) % p.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l * w, ny = -(b[0] - a[0]) / l * w; if (nx * sx - ny > 0.001) faces.push({ a, b, k: (a[0] + b[0]) / 2 * sx - (a[1] + b[1]) / 2, up: Math.max(0, Math.min(1, 0.5 - ny * 0.75 - nx * sx * 0.45)) }); });
    faces.sort((a, b) => a.k - b.k).forEach(({ a, b, up }) => { trace([at(a, from), at(b, from), at(b, from + deep), at(a, from + deep)]); x.fillStyle = x.strokeStyle = mixHex(dark, top, up); x.lineWidth = 0.5; x.fill(); x.stroke(); });
    trace(p.map(q => at(q, from))); x.fillStyle = front; x.fill();
  };
  const STAGE = { clinic: 0.56, dojo: 0.74, library: 0.8, inn: 0.72, bath: 0.86 };
  const grand = (b, z) => {
    const r = 25, k = r / 25, hw = STAGE[id] * k; box(-hw, b - 0.4, hw, b + 0.24, z - 5, z, darker(L.trim, 0.05), lighter(L.trim, 0.14));
    const [X, Y] = P(0, b + 0.1, z), upright = id === "bath" || id === "inn"; x.save(); x.translate(X, Y); x.scale(sx, 1); if (!upright) x.transform(1, 0.5 * sx, 0, 1, 0, 0); x.lineCap = "round"; x.lineJoin = "round"; const lights = SIGN[id](r); x.restore();
    if (keep_) for (const [u, v, q, c] of lights || [[0, -r * 0.85, r, id === "clinic" ? "150,240,190" : "255,196,116"]]) keep_.push([X * sx + u, Y + v, q, c, "sign"]);
  };
  const SIGN = {
    library(r) {                                           // a gold laurel wreath, tied with a red ribbon
      const cy = -1.04, q = 0.98, dot = (u, v) => [u * r, v * r], leaf = (c, p) => { const m = (i) => [(p[i % 4][0] + p[(i + 1) % 4][0]) / 2, (p[i % 4][1] + p[(i + 1) % 4][1]) / 2], n = Math.min(...p.map(e => e[1])) * r, g = x.createLinearGradient(-0.1 * r, n, 0.1 * r, 0.04 * r); g.addColorStop(0, lighter(c, 0.22)); g.addColorStop(0.45, c); g.addColorStop(1, darker(c, 0.3)); x.beginPath(); x.moveTo(...dot(...m(3))); for (let i = 0; i < 4; i++) x.quadraticCurveTo(...dot(...p[i]), ...dot(...m(i))); x.closePath(); x.fillStyle = g; x.fill(); };
      x.translate(0, -0.02 * r);
      for (const s of [-1, 1]) {
        line(Array.from({ length: 21 }, (_, i) => { const a = 1.5708 + s * (i / 20) * 2.6; return dot(Math.cos(a) * q, cy + Math.sin(a) * q); }), "#7d6a2c", r * 0.06);
        for (let i = 1; i < 11; i++) { const a = 1.5708 + s * (i / 10.6) * 2.6; for (const d of [-1, 1]) { x.save(); x.translate(Math.cos(a) * q * r, (cy + Math.sin(a) * q) * r); x.rotate(a + s * 1.5708 + 1.5708 + d * 0.6); leaf(d > 0 ? "#d9b04c" : "#a8842c", [[0, 0.04], [-0.1, -0.12], [0, -0.34], [0.1, -0.12]]); x.restore(); } }
      }
      for (const d of [-1, 1]) { trace([dot(0, cy + 0.94), dot(d * 0.34, cy + 1.02), dot(d * 0.24, cy + 0.88)]); x.fillStyle = "#b53a2c"; x.fill(); } oval(0, (cy + 0.95) * r, r * 0.09, r * 0.08, "#c9432f"); oval(-r * 0.03, (cy + 0.93) * r, r * 0.035, r * 0.03, "#ee8468");
      return Array.from({ length: 9 }, (_, i) => { const a = -0.6 + i * 0.54, u = Math.cos(a) * q * r; return [u, (cy + Math.sin(a) * q) * r + 0.5 * sx * u, 0.15 * r, "255,206,110"]; });
    },
    bath(r) {                                              // a pink lotus, open on its leaf
      x.translate(5 * sx, -2.6); oval(0, 0, r * 0.62, r * 0.29, "#3f7d56"); oval(0, -r * 0.05, r * 0.59, r * 0.27, "#5b9c69"); x.scale(0.9, 0.9);
      const petal = (a, h, w, c, y) => { x.save(); x.translate(0, y * r); x.rotate(a); const g = x.createLinearGradient(0, 0, 0, -h * r); g.addColorStop(0, lighter(c, 0.45)); g.addColorStop(0.5, c); g.addColorStop(1, darker(c, 0.14)); shape(g, () => { x.moveTo(0, 0); x.bezierCurveTo(-w * r, -h * 0.35 * r, -w * 0.8 * r, -h * 0.8 * r, 0, -h * r); x.bezierCurveTo(w * 0.8 * r, -h * 0.8 * r, w * r, -h * 0.35 * r, 0, 0); }); x.strokeStyle = darker(c, 0.2); x.lineWidth = 0.7; x.stroke(); x.restore(); };
      for (const a of [-1.3, 1.3, -1.0, 1.0]) petal(a, 1.05, 0.34, "#d987a2", -0.18); for (const a of [-0.55, 0.55, 0]) petal(a, 1.5, 0.36, "#e39ab2", -0.2); for (const a of [-0.85, 0.85]) petal(a, 1.18, 0.36, "#e9abc0", -0.14); for (const a of [-0.36, 0.36]) petal(a, 1.2, 0.34, "#efb9cb", -0.12); petal(0, 1.02, 0.34, "#f6cbd9", -0.08); for (const a of [-1.15, 1.15]) petal(a, 0.8, 0.28, "#f3c2d1", -0.04);
      return [[5, -2.6 - r * 0.62, r * 0.6, "255,176,190"]];
    },
    inn(r, high) {                                               // an owl on the ledge: asleep by day, wide awake at night
      const C = "#a87850", D = "#7d5338", F = "#f5ead2", O = "#e0a23c", night = SKY === "night", E = [[-0.08, 0.27], [0.44, 0.24]], ev = -1.34, eh = 0.28, by = -0.13;
      const bz = (c, p) => shape(c, () => { x.moveTo(p[0] * r, p[1] * r); for (let i = 2; i < p.length; i += 6) x.bezierCurveTo(...p.slice(i, i + 6).map(v => v * r)); }), el = (c, u, v, a, e) => oval(u * r, v * r, a * r, e * r, c), curve = (c, w, a, m, e) => { x.beginPath(); x.moveTo(a[0] * r, a[1] * r); x.quadraticCurveTo(m[0] * r, m[1] * r, e[0] * r, e[1] * r); x.strokeStyle = c; x.lineWidth = w * r; x.stroke(); };
      const fur = (h) => { const g = x.createLinearGradient(-0.6 * r, -h * r, 0.6 * r, 0); g.addColorStop(0, lighter(C, 0.16)); g.addColorStop(0.5, C); g.addColorStop(1, darker(C, 0.18)); return g; };
      x.translate(3 * sx, by * r); if (!high) { x.save(); x.transform(1, 0.5 * sx, 0, 1, 0, 0); oval(0, r * 0.06, r * 0.62, r * 0.17, "rgba(24,14,12,0.34)"); x.restore(); }
      bz(D, [-0.3, -0.5, -0.6, -0.1, -0.62, 0.1, -0.5, 0.18, -0.3, 0.16, -0.1, -0.1, 0, -0.4, -0.1, -0.5, -0.2, -0.5, -0.3, -0.5]);
      for (const u of [-0.06, 0.26]) for (const d of [-0.09, 0, 0.09]) line([[(u + d * 0.5) * r, -0.06 * r], [(u + d) * r, (0.1 + (u + d - 0.1) * 0.35 * sx + (d ? 0 : 0.03)) * r]], O, r * 0.1);
      bz(fur(1.3), [0.1, -1.1, 0.5, -1.0, 0.64, -0.7, 0.6, -0.42, 0.56, -0.1, 0.34, 0.06, 0.06, 0.04, -0.34, 0.02, -0.7, -0.16, -0.7, -0.56, -0.7, -0.86, -0.4, -1.1, 0.1, -1.1]); el(F, 0.2, -0.46, 0.36, 0.44);
      [-0.52, -0.36, -0.2].forEach((v, j) => { const n = j % 2 ? 2 : 3; for (let i = 0; i < n; i++) { const u = 0.2 + (i - (n - 1) / 2) * 0.2; curve("#c39a6c", 0.05, [u - 0.06, v - 0.03], [u, v + 0.05], [u + 0.06, v - 0.03]); } });
      bz(D, [-0.56, -0.94, -0.2, -0.86, -0.12, -0.5, -0.36, -0.08, -0.5, 0.12, -0.66, 0.1, -0.68, -0.08, -0.8, -0.4, -0.78, -0.78, -0.56, -0.94]);
      oval(0.06 * r, -1.32 * r, 0.66 * r, 0.56 * r, fur(1.9)); bz(F, [0.2, -1.6, 0.36, -1.8, 0.68, -1.7, 0.68, -1.34, 0.68, -1.06, 0.42, -0.92, 0.2, -0.84, -0.06, -0.92, -0.38, -1.04, -0.38, -1.34, -0.38, -1.7, 0.04, -1.8, 0.2, -1.6]);
      for (const [u, q] of E) { if (night) { el("#5c3a20", u + 0.02, ev, q * 0.8, eh * 0.8); el("#ffe2a0", u + 0.02, ev, q * 0.69, eh * 0.69); el("#1c1418", u + 0.04, ev, q * 0.36, eh * 0.38); el("#ffffff", u - 0.02, ev - 0.05, 0.035, 0.035); } else curve("#4a3024", 0.07, [u - q * 0.52, ev], [u + 0.02, ev + eh * 0.56], [u + q * 0.58, ev]); }
      const k = 0.19, m = ev; bz(O, [k - 0.09, m + 0.06, k - 0.06, m, k + 0.06, m, k + 0.1, m + 0.06, k + 0.08, m + 0.18, k + 0.05, m + 0.26, k + 0.02, m + 0.3, k - 0.03, m + 0.24, k - 0.08, m + 0.16, k - 0.09, m + 0.06]);
      return E.map(([u]) => [3 * sx + u * r, (by + ev) * r, 0.26 * r, "255,206,110"]);
    },
    clinic(r) {                                            // a thick green cross
      const cy = -r * 0.92, cross = (w, l) => [[-w, -l], [w, -l], [w, -w], [l, -w], [l, w], [w, w], [w, l], [-w, l], [-w, w], [-l, w], [-l, -w], [-w, -w]].map(([u, v]) => [u * r, cy + v * r]);
      solid(soft(cross(0.37, 0.92), r * 0.1), r * 0.52, "#f3ead6", "#63b48d", "#2a6148"); trace(soft(cross(0.27, 0.82), r * 0.07)); x.fillStyle = side(0, r * 0.85, "#72c79b", "#4fa97c", "#36805c"); x.fill();
      line([[-r * 0.17, cy - r * 0.7], [-r * 0.17, cy - r * 0.3]], "rgba(226,255,238,0.5)", r * 0.06); line([[-r * 0.7, cy - r * 0.17], [-r * 0.36, cy - r * 0.17]], "rgba(226,255,238,0.5)", r * 0.06);
    },
    dojo(r) {                                              // two crossed swords, one just behind the other
      r *= 1.12; for (const [s, o] of [[1, 0.24], [-1, 0]]) {
        const T = 0.6, c = Math.cos(s * T), n = Math.sin(s * T), tr = (p, d = 0) => p.map(([u, v]) => [(u * c - v * n) * r + d * r * sx, (-0.93 + u * n + v * c) * r - d * r]), bar = (w, a, b) => tr([[-w, a], [w, a], [w, b], [-w, b]]), w = 0.125, z = o + 0.05;
        solid(soft(bar(0.12, 0.42, 1.08), r * 0.05), r * 0.16, "#b04634", "#cf5a47", "#64201a", (o + 0.03) * r); for (let i = 0; i < 4; i++) { const v = 0.6 + i * 0.13; line(tr([[-0.1, v], [0, v - 0.06], [0.1, v]], o + 0.03), "#f0dcb4", r * 0.045); }
        solid(soft(bar(0.145, 1.02, 1.12), r * 0.04), r * 0.2, "#e6b64e", "#f2cd76", "#8f6425", (o + 0.01) * r);
        solid(tr([[-w, 0.4], [-w, -1.12], [-w * 0.4, -1.32], [w, -1.5], [w, 0.4]]), r * 0.12, "#eceeec", "#f7f8f5", "#5b626e", z * r);
        trace(tr([[w * 0.15, 0.4], [w * 0.15, -1.4], [w, -1.5], [w, 0.4]], z)); x.fillStyle = "#b4bbc2"; x.fill();
        const ring = Array.from({ length: 18 }, (_, i) => [Math.cos(i / 18 * 6.283) * 0.27, 0.4 + Math.sin(i / 18 * 6.283) * 0.065]); solid(tr(ring), r * 0.2, "#e6b64e", "#f2cd76", "#8f6425", (o + 0.01) * r);
      }
    },

  };
  // ── THINGS THAT STAND ROUND THE HALL, THE INN AND THE LIBRARY ──
  const shadeAt = (a, b, w, h = w * 0.5, k = 0.18) => { const [X, Y] = P(a, b); oval(X, Y, w, h, `rgba(38,44,26,${k})`); };
  const paved = (x0, y0, x1, y1, n = 0.6, c = "#c3bcad") => { flat(x0, y0, x1, y1, 0, c); let i = 0; for (let b = y0; b < y1 - 0.02; b += n) { i++; for (let a = x0 - (i % 2) * n * 0.5; a < x1 - 0.02; a += n) { const p = Math.max(x0, a) + 0.025, q = Math.min(x1, a + n) - 0.025; if (q - p > 0.05) flat(p, b + 0.025, q, Math.min(y1, b + n) - 0.025, 0, ["#cbc4b5", "#bdb6a7", "#c6bfb0", "#d0c9bb"][Math.floor(rr() * 4)], false); } } line([P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1), P(x0, y0)], "#968f81", 1.6); };
  // a round stone fountain, two basins high when the town is rich
  const fountain = (a, b, k, two) => {
    const [X, Y] = P(a, b), ring = (r, y0, y1, c) => { x.beginPath(); x.ellipse(X, y0, r, r * 0.5, 0, 0, Math.PI); x.ellipse(X, y1, r, r * 0.5, 0, Math.PI, 0, true); x.closePath(); const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, lighter(c, 0.25)); g.addColorStop(0.5, c); g.addColorStop(1, darker(c, 0.32)); x.fillStyle = g; x.fill(); }, water = (r, y) => { oval(X, y, r, r * 0.5, "#2f7a88"); oval(X, y, r * 0.86, r * 0.42, "#4b9cab"); oval(X - r * 0.15, y - r * 0.05, r * 0.55, r * 0.24, "#76bcc4"); };
    const R = 46 * k; oval(X + 4, Y + 5, R * 1.12, R * 0.56, "rgba(38,40,30,0.28)"); ring(R, Y, Y - 5, "#a59f91"); oval(X, Y - 5, R, R * 0.5, "#cfc8b9"); ring(R * 0.92, Y - 4, Y - 15, "#b7b0a1"); oval(X, Y - 15, R * 0.95, R * 0.475, "#ded7c8"); water(R * 0.8, Y - 13);
    const jet = (x0, y0, dx, up, down, w = 2) => { for (const s of [-1, 1]) { x.beginPath(); x.moveTo(x0 + s * 1, y0); x.quadraticCurveTo(x0 + s * dx * 0.7, y0 - up, x0 + s * dx, y0 + down); x.strokeStyle = "rgba(196,232,238,0.9)"; x.lineWidth = w; x.lineCap = "round"; x.stroke(); } };
    ring(6 * k, Y - 12, Y - 40 * k, "#b7b0a1"); const y1 = Y - 40 * k, r1 = R * 0.46; ring(r1 * 0.5, y1 + 5, y1 + 1, "#a59f91"); ring(r1, y1 + 1, y1 - 5, "#c0b9aa"); oval(X, y1 - 5, r1, r1 * 0.5, "#ded7c8"); oval(X, y1 - 4.4, r1 * 0.84, r1 * 0.4, "#5aa7b4");
    for (const d of [0.92, 0.5]) { jet(X, y1 - 3, r1 * d + 5, 1, 27 * k - (1 - d) * -8, 1.7); }
    if (two) { ring(4 * k, y1 - 5, y1 - 24 * k, "#b7b0a1"); const y2 = y1 - 24 * k, r2 = r1 * 0.5; ring(r2, y2, y2 - 4, "#c0b9aa"); oval(X, y2 - 4, r2, r2 * 0.5, "#76bcc4"); jet(X, y2 - 4, r2 + 3, 1, 21 * k, 1.5); jet(X, y2 - 4, 6, 24, 1, 1.6); } else jet(X, y1 - 5, 8, 26, 1, 1.8);
    for (let i = 0; i < 9; i++) { const t = rr() * 6.283, d = R * (0.45 + rr() * 0.25); oval(X + Math.cos(t) * d, Y - 13 + Math.sin(t) * d * 0.48, 2.2, 1.1, "rgba(232,248,250,0.7)"); }
    anim({ type: "pool", x: X, y: Y - 13, rx: R * 0.7, ry: R * 0.34 });
  };
  // the village notice board: long, roofed, covered in papers
  const newsBoard = (a, b, w) => {
    shadeAt(a, b, w * 34, 9); for (const q of [-w, w]) box(a + q - 0.06, b - 0.06, a + q + 0.06, b + 0.06, 0, 44, "#6d4a30"); pane("y", b + 0.02, a - w + 0.04, a + w - 0.04, 13, 41, "#7b5638"); pane("y", b + 0.03, a - w + 0.1, a + w - 0.1, 15.5, 38.5, "#5f7a5c", false);
    const n = Math.round(w * 4.2); for (let i = 0; i < n; i++) { const u = a - w + 0.17 + i * (2 * w - 0.3) / n, ww = (2 * w - 0.3) / n * 0.78, z0 = 17.5 + rr() * 3.5, h = 13 + rr() * 4; pane("y", b + 0.035, u, u + ww, z0, z0 + h, ["#f7efdb", "#ecdfc0", "#f4e6c8", "#e7ecec"][i % 4]); for (let k = 0; k < 3; k++) line([P(u + 0.04, b + 0.036, z0 + h - 4 - k * 3), P(u + ww - 0.05, b + 0.036, z0 + h - 4 - k * 3)], "rgba(70,58,50,0.65)", 0.9); const [X, Y] = P(u + ww / 2, b + 0.036, z0 + h - 1.4); oval(X, Y, 1.2, 1.2, "#c2402f"); }
    roof([a - w - 0.2, b - 0.26, a + w + 0.2, b + 0.3], [a - w - 0.1, b, a + w + 0.1, b], 42, 13, L.roof, { trim: L.trim, gable: "x", wall: "#7b5638", lift: 0 });
  };
  const seat = (a0, b0, a1, b1, c = "#8f6442") => { const [u, v] = [(a0 + a1) / 2, (b0 + b1) / 2]; shadeAt(u, v, 20, 8, 0.2); const long = a1 - a0 > b1 - b0; for (const s of [0.12, 0.8]) long ? box(a0 + (a1 - a0) * s, b0 + 0.04, a0 + (a1 - a0) * s + 0.09, b1 - 0.04, 0, 6, "#a09a8c") : box(a0 + 0.04, b0 + (b1 - b0) * s, a1 - 0.04, b0 + (b1 - b0) * s + 0.09, 0, 6, "#a09a8c"); box(a0, b0, a1, b1, 6, 8.5, c, lighter(c, 0.24)); };
  const stoneLamp = (a, b) => { const [X, Y] = P(a, b); shadeAt(a, b, 9, 4); const S = "#a8a396"; box(a - 0.13, b - 0.13, a + 0.13, b + 0.13, 0, 3.5, S); cyl(X, Y - 3, 2.6, 13, S); box(a - 0.13, b - 0.13, a + 0.13, b + 0.13, 16, 18, S); box(a - 0.1, b - 0.1, a + 0.1, b + 0.1, 18, 26, "#8d887b"); pane("y", b + 0.102, a - 0.06, a + 0.06, 19.5, 24.5, "#ffe9b0", false); pane("x", a + 0.102, b - 0.06, b + 0.06, 19.5, 24.5, "#ffe9b0", false); roof([a - 0.23, b - 0.23, a + 0.23, b + 0.23], [a, b, a, b], 26, 8, "#b0aba0", { trim: "#8d897e", lift: 1 }); if (keep_) keep_.push([X * sx, Y - 22, 2.6, "#f2c25a", "still"]); };
  // lettering cut into a board, always the right way round
  const words = (a, b, z, text, px, col = "#f6e3b0") => sign("y", a, b, z, (c) => { c.font = `900 ${px}px ${DISPLAY}`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = "rgba(20,12,10,0.5)"; c.fillText(text, 0.8, 1.5); c.fillStyle = col; c.fillText(text, 0, 0.7); });
  // ── for the inn ──
  const trunk = (a0, b0, a1, b1, z0, h, c) => { box(a0, b0, a1, b1, z0, z0 + h, c, lighter(c, 0.2)); for (const t of [0.22, 0.74]) { const u = a0 + (a1 - a0) * t; pane("y", b1 + 0.004, u, u + 0.045, z0, z0 + h, "#3f2a1e", false); poly([P(u, b0, z0 + h + 0.1), P(u + 0.045, b0, z0 + h + 0.1), P(u + 0.045, b1, z0 + h + 0.1), P(u, b1, z0 + h + 0.1)], "#4b3324", false); } line([P(a0, b1 + 0.004, z0 + h * 0.68), P(a1, b1 + 0.004, z0 + h * 0.68), P(a1 + 0.004, b0, z0 + h * 0.68)], darker(c, 0.4), 1); const [X, Y] = P((a0 + a1) / 2, b1 + 0.01, z0 + h * 0.62); oval(X, Y, 1.7, 1.9, "#e2b85c"); };
  // a traveller's wagon with a canvas top, just arrived
  const wagon = (a, b) => {
    const l = 0.82, d = 0.4, W1 = "#8a5a38"; shadeAt(a, b, 50, 20, 0.3);
    const wheel = (u, v, r = 13) => { const [X, Y] = P(u, v, r); x.save(); x.translate(X, Y); x.transform(1, 0.5, 0, 1, 0, 0); x.beginPath(); x.arc(1.6, -0.8, r, 0, 7); x.fillStyle = "#33221a"; x.fill(); x.beginPath(); x.arc(0, 0, r - 1.2, 0, 7); x.fillStyle = "rgba(52,36,26,0.55)"; x.fill(); x.strokeStyle = "#a87448"; x.lineWidth = 2.6; x.stroke(); for (let i = 0; i < 8; i++) { const t = i * 0.785 + 0.2; x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(t) * (r - 2), Math.sin(t) * (r - 2)); x.strokeStyle = "#b9845a"; x.lineWidth = 1.7; x.stroke(); } x.beginPath(); x.arc(0, 0, 2.8, 0, 7); x.fillStyle = "#e2b85c"; x.fill(); x.restore(); };
    wheel(a - 0.5, b - d - 0.06); wheel(a + 0.5, b - d - 0.06); box(a - l, b - d, a + l, b + d, 13, 25, W1, "#5c3d28"); for (const q of [17, 21]) line([P(a - l, b + d + 0.002, q), P(a + l, b + d + 0.002, q), P(a + l, b - d, q)], "rgba(50,30,20,0.4)", 0.9);
    const N = 12, hoop = (u, i) => { const t = Math.PI * i / N; return P(u, b + Math.cos(t) * (d + 0.05), 25 + Math.pow(Math.sin(t), 0.72) * 31); }; const shadeOf = (i) => mixHex("#fbf3e0", "#b8a98c", Math.min(1, Math.abs(i - 3.4) / 8));
    poly([...Array.from({ length: N + 1 }, (_, i) => hoop(a - l, i))], "#8d7c62"); for (let i = N - 1; i >= 0; i--) poly([hoop(a - l - 0.06, i), hoop(a + l + 0.06, i), hoop(a + l + 0.06, i + 1), hoop(a - l - 0.06, i + 1)], shadeOf(i), false);
    for (const u of [-0.5, 0, 0.5]) line(Array.from({ length: N + 1 }, (_, i) => hoop(a + u, i)), "rgba(120,100,74,0.45)", 1.4);
    { const e = Array.from({ length: N + 1 }, (_, i) => hoop(a + l + 0.06, i)), [cx, cy] = P(a + l + 0.06, b, 38), q = e.map(([p, v]) => [cx + (p - cx) * 0.74, cy + (v - cy) * 0.76 + 1]); poly(e, lit("x", "#efe3c8")); poly(q, "#4a3426", false); line(e, "#cdbd9c", 2); }
    trunk(a + 0.38, b - 0.2, a + l - 0.02, b + 0.22, 25, 9, "#9a5a34"); wheel(a - 0.5, b + d + 0.06); wheel(a + 0.5, b + d + 0.06); for (const v of [-0.2, 0.2]) line([P(a + l, b + v, 16), P(a + l + 0.62, b + v, 3)], "#7a4f32", 3); line([P(a + l + 0.6, b - 0.26, 3.4), P(a + l + 0.6, b + 0.26, 3.4)], "#7a4f32", 3);
  };
  // a campfire ringed with stones, and logs to sit on
  const campfire = (a, b) => {
    const [X, Y] = P(a, b); oval(X, Y, 66, 33, "rgba(150,130,96,0.6)"); oval(X, Y, 58, 28, "#a69570");
    const log = (a0, b0, a1, b1, r = 6) => { const p = P(a0, b0, r), q = P(a1, b1, r); x.beginPath(); x.ellipse((p[0] + q[0]) / 2 + 2, (p[1] + q[1]) / 2 + r * 0.9, Math.abs(p[0] - q[0]) / 2 + r, r * 1.3, Math.atan2(q[1] - p[1], q[0] - p[0]), 0, 7); x.fillStyle = "rgba(40,34,20,0.3)"; x.fill(); line([p, q], "#4e3323", r * 2); line([[p[0], p[1] - 1.6], [q[0], q[1] - 1.6]], "#7c5538", r * 1.45); line([[p[0], p[1] - 3.4], [q[0], q[1] - 3.4]], "#a0724c", r * 0.5); const f = p[1] > q[1] ? p : q; oval(f[0], f[1], r * 0.95, r, "#c99d6a"); oval(f[0], f[1], r * 0.55, r * 0.6, "#b58553"); oval(f[0], f[1], r * 0.2, r * 0.25, "#8f6238"); };
    log(a - 1.0, b - 0.5, a - 1.0, b + 0.5); log(a - 0.5, b - 1.02, a + 0.5, b - 1.02);
    const ringS = []; for (let i = 0; i < 12; i++) { const t = i / 12 * 6.283; ringS.push([X + Math.cos(t) * 21, Y + Math.sin(t) * 10.5, i]); } ringS.sort((p, q) => p[1] - q[1]); ringS.filter(q => q[1] < Y).forEach(([u, v, i]) => boulder(x, u, v + 1, 5, 6, ["#8d897e", "#7c7a73", "#9c978a"][i % 3]));
    oval(X, Y, 15, 7.5, "#3a2c26"); for (const [u, v, s, t] of [[-10, 3, 10, -4], [10, 4, -9, -3], [-2, 6, 3, -8]]) { line([[X + u, Y + v], [X + s, Y + t]], "#4a2f20", 4.4); line([[X + u, Y + v - 1], [X + s, Y + t - 1]], "#7d5236", 2); }
    const fl = (u, h, w, c) => shape(c, () => { x.moveTo(X + u, Y - h); x.bezierCurveTo(X + u + w * 0.2, Y - h * 0.62, X + u + w * 1.25, Y - h * 0.4, X + u + w * 0.7, Y + 1); x.quadraticCurveTo(X + u, Y + 5, X + u - w * 0.7, Y + 1); x.bezierCurveTo(X + u - w * 1.25, Y - h * 0.4, X + u - w * 0.3, Y - h * 0.6, X + u, Y - h); });
    fl(-5, 19, 7, "#d9542a"); fl(6, 21, 7, "#d9542a"); fl(0, 32, 10, "#ee7a2e"); fl(0.5, 22, 6.5, "#ffb545"); fl(0, 12, 4, "#fff0b0"); if (keep_) { keep_.push([X * sx, Y - 11, 9, "255,150,60", "sign"]); keep_.push([X * sx, Y - 8, 11, "#f2c25a", "still"]); }
    ringS.filter(q => q[1] >= Y).forEach(([u, v, i]) => boulder(x, u, v + 1, 5.4, 6.4, ["#8d897e", "#7c7a73", "#9c978a"][i % 3])); anim({ type: "smoke", x: X, y: Y - 30, s: 0.55 });
    log(a - 0.45, b + 1.05, a + 0.5, b + 1.05); log(a + 1.05, b - 0.45, a + 1.05, b + 0.5);
  };
  // the inn's sign on its own post, with the owl on top
  const innPost = (a, b, owl) => {
    const h = 74; shadeAt(a, b, 14, 6); box(a - 0.17, b - 0.17, a + 0.17, b + 0.17, 0, 5, "#a09a8c"); box(a - 0.075, b - 0.075, a + 0.075, b + 0.075, 5, h, "#6b4730"); box(a - 0.16, b - 0.12, a + 0.16, b + 0.12, h, h + 3.5, "#7a5238");
    const u = 1.12; box(a + 0.05, b - 0.045, a + u, b + 0.045, h - 11, h - 6.5, "#6b4730"); line([P(a + 0.08, b + 0.05, h - 27), P(a + 0.42, b + 0.05, h - 11)], "#5a3a26", 3);
    for (const q of [0.3, 0.98]) line([P(a + q, b + 0.02, h - 11), P(a + q, b + 0.02, h - 16)], "#3a2a22", 1.8);
    box(a + 0.22, b - 0.05, a + 1.06, b + 0.05, h - 40, h - 16, "#ffe9b0", "#6b4730"); { const f = (u, z) => P(a + u, b + 0.052, z); for (const u of [0.22, 0.5, 0.78, 1.06]) line([f(u, h - 40), f(u, h - 16)], "#5a3a26", u === 0.22 || u === 1.06 ? 2.6 : 1.1); for (const z of [h - 40, h - 32, h - 24, h - 16]) line([f(0.22, z), f(1.06, z)], "#5a3a26", z === h - 40 || z === h - 16 ? 2.6 : 1.1); } if (keep_) { const [X, Y] = P(a + 0.64, b, h - 28); keep_.push([X * sx, Y, 9, "255,196,110", "sign"]); }
    if (owl) perch(...P(a, b, h + 3.5), 16);
  };
  const perch = (X, Y, r) => { x.save(); x.translate(X, Y); x.scale(sx, 1); x.lineCap = "round"; x.lineJoin = "round"; const li = SIGN.inn(r, true); x.restore(); if (keep_) for (const [u, v, q, c] of li) keep_.push([X * sx + u, Y + v, q, c, "sign"]); };
  // ── for the library ──
  const INKS = ["#8f3a30", "#2f4a78", "#3c6650", "#c08a3c", "#6a4630", "#e3d3ae", "#5b3a5e", "#a8562f"];
  // a shelf you can really read as books: thick spines, different heights, gold bands, one or two leaning or lying flat
  const shelf = (side, at, p0, p1, z0, z1, k = 1) => {
    const pt = (q, z) => side === "y" ? P(q, at, z) : P(at, q, z), H = z1 - z0; let q = p0 + 0.015, last = -1, n = 0;
    while (q < p1 - 0.05 * k) {
      const w = Math.min(p1 - q - 0.01, (0.075 + rr() * 0.05) * k), h = H * (0.66 + rr() * 0.3); let c; do { c = Math.floor(rr() * 8); } while (c === last); last = c; n++;
      const o = rr(); if (o < 0.12 && n > 1 && q + 0.26 * k < p1) { for (let i = 0; i < 3; i++) { const cc = INKS[(c + i * 3) % 8]; pane(side, at, q + 0.01 * i, q + 0.23 * k - 0.015 * i, z0 + i * H * 0.17, z0 + (i + 0.88) * H * 0.17, cc, false); } q += 0.25 * k; continue; }
      if (o > 0.88 && q + w + 0.06 * k < p1) { const s = 0.06 * k; poly([pt(q + s, z0), pt(q + s + w, z0), pt(q + w, z0 + h * 0.95), pt(q, z0 + h * 0.95)].map((p) => p), lit(side, INKS[c]), false); q += w + s + 0.012; continue; }
      pane(side, at, q, q + w, z0, z0 + h, INKS[c], false); const g = c === 5 ? "#9a6b3a" : "#e6c070"; for (const u of [0.16, 0.76]) pane(side, at, q, q + w, z0 + h * u, z0 + h * u + Math.max(0.8, H * 0.07), g, false); line([pt(q + 0.006, z0 + 0.5), pt(q + 0.006, z0 + h - 0.4)], lighter(INKS[c], 0.3), 0.7); q += w + 0.007;
    }
  };
  // giant books piled up like a pillar
  const bookPile = (a, b, list, s = 1) => {
    shadeAt(a, b, 30 * s, 14 * s, 0.2); let z = 0; list.forEach(([c, w, d, h, o = 0, f]) => {
      const x0 = a - w * s / 2 + o, x1 = x0 + w * s, y0 = b - d * s / 2 + o * 0.6, y1 = y0 + d * s, z1 = z + h * s, t = 1.7 * s;
      box(x0, y0, x1, y1, z, z1, c, lighter(c, 0.14)); if (f) { pane("x", x1 + 0.002, y0 + 0.03, y1 - 0.04, z + t, z1 - t, "#efe3c6", false); for (let i = 1; i < 4; i++) line([P(x1 + 0.004, y0 + 0.04, z + t + (h * s - 2 * t) * i / 4), P(x1 + 0.004, y1 - 0.05, z + t + (h * s - 2 * t) * i / 4)], "rgba(130,108,76,0.5)", 0.7); for (const u of [0.14, 0.78]) pane("y", y1 + 0.003, x0 + (x1 - x0) * u, x0 + (x1 - x0) * (u + 0.07), z, z1, "#e6c070", false); pane("y", y1 + 0.003, x0 + (x1 - x0) * 0.34, x0 + (x1 - x0) * 0.66, z + h * s * 0.3, z + h * s * 0.7, "#e6c070", false); }
      else { pane("y", y1 + 0.002, x0 + 0.04, x1 - 0.03, z + t, z1 - t, "#efe3c6", false); pane("x", x1 + 0.002, y0 + 0.03, y1 - 0.03, z + t, z1 - t, "#efe3c6", false); for (let i = 1; i < 4; i++) line([P(x0 + 0.05, y1 + 0.004, z + t + (h * s - 2 * t) * i / 4), P(x1 - 0.03, y1 + 0.004, z + t + (h * s - 2 * t) * i / 4), P(x1 + 0.004, y0 + 0.04, z + t + (h * s - 2 * t) * i / 4)], "rgba(130,108,76,0.5)", 0.7); }
      z = z1; }); return z;
  };
  // a tall outdoor bookcase under its own little roof
  const bookcase = (a0, a1, b) => {
    shadeAt((a0 + a1) / 2, b + 0.1, (a1 - a0) * 28, 14); const W1 = "#8a5a38", h = 50; box(a0, b - 0.32, a1, b, 0, h, W1, "#a06f48"); pane("y", b + 0.004, a0 + 0.07, a1 - 0.07, 5, h - 3, "#2f1f18", false);
    const n = 3, H = (h - 8) / n; for (let i = 0; i < n; i++) { const z = 5 + i * H; for (const [p, q] of [[a0 + 0.08, (a0 + a1) / 2 - 0.03], [(a0 + a1) / 2 + 0.03, a1 - 0.08]]) shelf("y", b + 0.01, p, q, z + 1.4, z + H - 1.6, 1.12); box(a0 + 0.05, b, a1 - 0.05, b + 0.06, z - 0.6, z + 1.2, W1, "#b98259"); }
    for (const u of [a0, (a0 + a1) / 2 - 0.035, a1 - 0.07]) box(u, b, u + 0.07, b + 0.06, 0, h, W1, "#a06f48"); roof([a0 - 0.22, b - 0.56, a1 + 0.22, b + 0.42], [a0 - 0.12, b - 0.14, a1 + 0.12, b - 0.14], h, 16, L.roof, { trim: L.trim, gable: "x", wall: W1, lift: 0 });
  };
  // a low table with a great open book on it, and stools
  const readingTable = (a, b) => {
    shadeAt(a, b, 44, 20, 0.2); const st = (u, v) => { const [X, Y] = P(a + u, b + v); oval(X, Y, 8, 4, "rgba(38,40,26,0.3)"); cyl(X, Y, 6, 9, "#7a5238"); oval(X, Y - 9, 7.6, 3.9, "#33507e"); oval(X, Y - 10.4, 7.2, 3.6, "#4c6ea6"); }; st(-0.1, -0.68); st(-0.82, 0.05);
    for (const [u, v] of [[-0.5, 0.3], [0.44, 0.3], [0.44, -0.36]]) box(a + u, b + v, a + u + 0.08, b + v + 0.08, 0, 12, "#6b4730"); box(a - 0.56, b - 0.42, a + 0.58, b + 0.44, 12, 15, "#8f6442", "#b78658");
    const t = (u, v, z) => P(a + u, b + v, 15 + z); poly([t(-0.4, -0.3, 0.6), t(0.4, -0.3, 0.6), t(0.4, 0.3, 0.6), t(-0.4, 0.3, 0.6)], "#8f3a30"); for (const s of [-1, 1]) { poly([t(0, -0.27, 1.2), t(s * 0.14, -0.27, 5), t(s * 0.37, -0.27, 2.6), t(s * 0.37, 0.27, 2.6), t(s * 0.14, 0.27, 5), t(0, 0.27, 1.2)], s < 0 ? "#fbf4e2" : "#efe4c9"); poly([t(0, 0.27, 1.2), t(s * 0.14, 0.27, 5), t(s * 0.37, 0.27, 2.6), t(s * 0.37, 0.27, 0.8)], "#d6c6a0", false); for (let i = 0; i < 5; i++) line([t(s * 0.1, -0.2 + i * 0.09, 4.4), t(s * 0.33, -0.2 + i * 0.09, 3)], "rgba(96,80,66,0.6)", 0.9); }
    st(0.78, 0.0); st(0.05, 0.78);
  };
  const crestDisc = (a, b, z, r) => sign("y", a, b, z, (c) => { c.fillStyle = "#e2b85c"; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill(); c.fillStyle = "#26344c"; c.beginPath(); c.arc(0, 0, r * 0.82, 0, 7); c.fill(); c.fillStyle = "#e2b85c"; for (let i = 0; i < 5; i++) { const t = i * 1.2566 - 1.5708; c.beginPath(); c.arc(Math.cos(t) * r * 0.42, Math.sin(t) * r * 0.42, r * 0.28, 0, 7); c.fill(); } c.fillStyle = "#26344c"; c.beginPath(); c.arc(0, 0, r * 0.16, 0, 7); c.fill(); });
  // the village's old pine: a ring of stone round its roots
  const oldPine = (a, b, s) => {
    const [X, Y] = P(a, b), R = 34 * s, wall = (r, y0, y1, c) => { x.beginPath(); x.ellipse(X, y0, r, r * 0.5, 0, 0, Math.PI); x.ellipse(X, y1, r, r * 0.5, 0, Math.PI, 0, true); x.closePath(); const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, lighter(c, 0.25)); g.addColorStop(0.5, c); g.addColorStop(1, darker(c, 0.32)); x.fillStyle = g; x.fill(); };
    oval(X + 3, Y + 4, R * 1.15, R * 0.58, "rgba(38,40,30,0.24)"); wall(R, Y, Y - 9, "#a59f91"); for (let i = 1; i < 9; i++) { const t = i / 9 * Math.PI, u = Math.cos(t) * R, v = Math.sin(t) * R * 0.5; line([[X + u, Y + v], [X + u, Y + v - 9]], "rgba(70,64,54,0.4)", 0.9); } oval(X, Y - 9, R, R * 0.5, "#c9c2b3"); oval(X, Y - 9, R * 0.84, R * 0.42, "#6f8f4e"); leaves(X, Y - 9, R * 0.78, R * 0.36, ["#5d7f41", "#7da055", "#98b96c"], 90);
    const T = (pts, w) => { for (const [c, k, o] of [["#4a3222", 1, 0], ["#6f4d35", 0.66, -1.2], ["#8f6749", 0.24, -2.4]]) { x.beginPath(); x.moveTo(X + pts[0][0] * s + o, Y - 9 + pts[0][1] * s); x.bezierCurveTo(...pts.slice(1).flatMap(([u, v]) => [X + u * s + o, Y - 9 + v * s])); x.strokeStyle = c; x.lineWidth = w * k * s; x.lineCap = "round"; x.stroke(); } };
    const pad = (u, v, w, h) => { const cx = X + u * s, cy = Y - 9 + v * s; w *= s; h *= s; x.beginPath(); x.ellipse(cx, cy + h * 0.25, w, h * 0.9, 0, 0, 7); x.fillStyle = "#2f5038"; x.fill(); for (let i = 0; i < 5; i++) oval(cx + (i - 2) * w * 0.36, cy - h * 0.12 - (i % 2) * h * 0.2, w * 0.38, h * 0.72, ["#3c6344", "#456f4b"][i % 2]); leaves(cx, cy - h * 0.1, w * 1.02, h * 1.0, ["#2f5038", "#4b7a50", "#74a267"], Math.round(w * 6)); };
    T([[-6, 2], [-10, -4], [-14, 0], [-16, 3]], 6); T([[6, 2], [10, -3], [14, 1], [17, 4]], 6); T([[0, 2], [-9, -26], [15, -42], [4, -78]], 13);
    pad(-34, -46, 23, 9); T([[0, -34], [-12, -40], [-22, -40], [-34, -44]], 5.4); pad(34, -58, 22, 9); T([[7, -46], [16, -50], [24, -52], [33, -56]], 5); pad(-30, -48, 24, 10); pad(30, -61, 23, 10); pad(-20, -74, 21, 9.5); pad(20, -86, 20, 9); pad(-2, -99, 21, 10.5); pad(4, -70, 15, 7);
  };
  // a low standing paper lamp by the path
  const andon = (a, b) => { shadeAt(a, b, 8, 4); const w = 0.12; for (const [u, v] of [[-1, 1], [1, 1], [1, -1]]) box(a + u * w - 0.02, b + v * w - 0.02, a + u * w + 0.02, b + v * w + 0.02, 0, 4, "#4b3222"); box(a - w, b - w, a + w, b + w, 3, 18, "#ffe9b0", "#6b4730"); for (const [u, v] of [[-w, w], [w, w], [w, -w]]) line([P(a + u, b + v, 2), P(a + u, b + v, 19)], "#4b3222", 1.7); for (const q of [3.4, 10.6, 18]) line([P(a - w, b + w, q), P(a + w, b + w, q), P(a + w, b - w, q)], "#4b3222", q === 10.6 ? 0.9 : 1.6); box(a - w - 0.03, b - w - 0.03, a + w + 0.03, b + w + 0.03, 18.4, 20, "#5a3c28"); if (keep_) { const [X, Y] = P(a, b, 11); keep_.push([X * sx, Y, 2.6, "#f2c25a", "still"]); } };
  // the inn's garden: a koi pond, and a red bridge arched across it
  const koiPond = (a, b, k, bridge) => {
    const [X, Y] = P(a, b), RX = 56 * k, RY = 27 * k, edge = (q, dy = 0) => { x.beginPath(); for (let i = 0; i <= 40; i++) { const t = i / 40 * 6.283, w = 1 + 0.07 * Math.sin(t * 3 + 1) + 0.05 * Math.sin(t * 5); x.lineTo(X + Math.cos(t) * RX * q * w, Y + dy + Math.sin(t) * RY * q * w); } x.closePath(); };
    edge(1.16, 2); x.fillStyle = "rgba(92,104,62,0.6)"; x.fill(); edge(1.05, 1); x.fillStyle = "#5d5442"; x.fill(); edge(1); { const g = x.createRadialGradient(X, Y, 4, X, Y, RX); g.addColorStop(0, "#23606c"); g.addColorStop(0.6, "#378089"); g.addColorStop(1, "#6fb0ac"); x.fillStyle = g; x.fill(); }
    for (const [u, v, t, c, d] of [[-0.5, 0.2, 0.5, "#e8743a", "#fbeee0"], [-0.2, 0.55, -0.3, "#f6efe4", "#e0562e"], [0.42, 0.38, 2.7, "#e8743a", "#f8d9b0"], [0.55, -0.3, 0.9, "#f6efe4", "#e8743a"], [-0.55, -0.32, -0.6, "#f0a63c", "#fbeee0"]]) { x.save(); x.translate(X + u * RX, Y + v * RY); x.scale(1, 0.62); x.rotate(t); oval(0.8, 2.2, 6, 2.4, "rgba(12,40,48,0.4)"); x.beginPath(); x.moveTo(-4, 0); x.lineTo(-9, -3); x.lineTo(-7.6, 0); x.lineTo(-9, 3); x.closePath(); x.fillStyle = c; x.fill(); oval(0, 0, 6, 2.5, c); oval(1.4, -0.3, 2.3, 1.7, d); x.restore(); }
    for (const [u, v, q] of [[0.72, 0.12, 6], [0.6, 0.34, 4.4], [-0.78, 0.02, 5.4]]) { oval(X + u * RX, Y + v * RY + 1, q, q * 0.5, "#35603c"); oval(X + u * RX, Y + v * RY, q, q * 0.48, "#6fa053"); }
    const ring = []; for (let i = 0; i < 22; i++) { const t = i / 22 * 6.283 + rr() * 0.14, w = (4.2 + rr() * 4.6) * (0.6 + k * 0.4); ring.push([X + Math.cos(t) * RX * 1.08, Y + Math.sin(t) * RY * 1.1 + 2, w, i]); } ring.sort((p, q) => p[1] - q[1]);
    const rocks = (f) => ring.filter(q => f(q[1])).forEach(([u, v, w, i]) => { boulder(x, u, v, w, w * 0.8, ["#8d897e", "#7c7b74", "#9c978a"][i % 3]); if (i % 5 === 2) blades(x, u + w, v + 1, 7, 15, ["#4f7a3f", "#6b9648", "#87ad5a"], "kp" + i, 2); });
    rocks(v => v < Y + 3);
    if (bridge) {
      const w = 0.27, l = 1.42 * k, N = 14, hz = (t) => 4 + Math.sin(t * Math.PI) * 17 * k, pt = (t, v, z = 0) => P(a - l + 2 * l * t, b + v, hz(t) + z), run = (v, z) => Array.from({ length: N + 1 }, (_, i) => pt(i / N, v, z)), RED = "#c2432f";
      oval(X, Y + 3, RX * 0.7, 6, "rgba(12,36,42,0.35)"); poly([...run(w, 0), ...run(w, -5).reverse()], darker(RED, 0.3), false); for (let i = 0; i < N; i++) poly([pt(i / N, -w), pt((i + 1) / N, -w), pt((i + 1) / N, w), pt(i / N, w)], i % 2 ? "#a9744c" : "#b98459", false);
      const rail = (v, c) => { for (let i = 0; i <= 6; i++) { const t = i / 6, e = i === 0 || i === 6; line([pt(t, v, 0), pt(t, v, e ? 15 : 12)], darker(c, 0.1), e ? 3 : 1.8); if (e) { const [p, q] = pt(t, v, 16.4); oval(p, q, 2.4, 2.6, "#2f2a30"); } } line(run(v, 12), c, 2.8); line(run(v, 6.4), c, 1.6); line(run(v, 13), lighter(c, 0.25), 0.9); };
      rail(-w, darker(RED, 0.12)); rail(w, RED);
    }
    rocks(v => v >= Y + 3); anim({ type: "pool", x: X, y: Y, rx: RX * 0.7, ry: RY * 0.7 });
  };
  // a parked rickshaw, waiting for the next guest
  const rickshaw = (a, b) => {
    shadeAt(a + 0.25, b, 46, 17, 0.24); const wheel = (u, v, r = 15) => { const [X, Y] = P(u, v, r); x.save(); x.translate(X, Y); x.transform(1, 0.5, 0, 1, 0, 0); x.beginPath(); x.arc(0, 0, r, 0, 7); x.strokeStyle = "#241c20"; x.lineWidth = 2.8; x.stroke(); x.beginPath(); x.arc(0, 0, r - 2, 0, 7); x.strokeStyle = "#a83a2c"; x.lineWidth = 1.4; x.stroke(); for (let i = 0; i < 12; i++) { const t = i * 0.5236; x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(t) * (r - 2), Math.sin(t) * (r - 2)); x.strokeStyle = "#b9543c"; x.lineWidth = 1; x.stroke(); } x.beginPath(); x.arc(0, 0, 2.5, 0, 7); x.fillStyle = "#e2b85c"; x.fill(); x.restore(); };
    const d = 0.29, INK = "#2b2630", RED = "#9c3427"; wheel(a, b - d - 0.08); line([P(a + 0.2, b - d, 14), P(a + 1.5, b - d, 4)], "#3a2820", 3);
    box(a - 0.36, b - d, a + 0.36, b + d, 14, 18, INK); box(a + 0.3, b - d, a + 0.56, b + d, 9, 11.5, INK, "#5a4a44"); box(a - 0.36, b - d, a + 0.16, b + d, 18, 24, RED, "#c4543f"); box(a - 0.42, b - d, a - 0.3, b + d, 16, 40, INK, "#4a424c"); poly([P(a - 0.298, b - d + 0.05, 24), P(a - 0.298, b + d - 0.05, 24), P(a - 0.298, b + d - 0.05, 38), P(a - 0.298, b - d + 0.05, 38)], darker(RED, 0.12), false);
    const N = 10, hood = (i, v) => { const t = Math.PI * (1.02 - 0.74 * i / N); return P(a - 0.02 + Math.cos(t) * 0.44, b + v, 34 + Math.sin(t) * 19); }; for (let i = 0; i < N; i++) poly([hood(i, -d - 0.05), hood(i + 1, -d - 0.05), hood(i + 1, d + 0.05), hood(i, d + 0.05)], mixHex("#3b3440", "#5d5562", Math.sin(i / N * 3)), false); poly([...Array.from({ length: N + 1 }, (_, i) => hood(i, d + 0.05)), P(a - 0.3, b + d + 0.05, 33)], "#2f2934"); for (const i of [3, 6]) line([hood(i, -d - 0.05), hood(i, d + 0.05), P(a - 0.3, b + d + 0.05, 33)], "#17131a", 0.9); line([hood(N, -d - 0.05), hood(N, d + 0.05)], "#e2b85c", 1.6);
    line([P(a - 0.36, b + d + 0.003, 18), P(a + 0.36, b + d + 0.003, 18)], "#e2b85c", 1.1); wheel(a, b + d + 0.08); line([P(a + 0.2, b + d, 14), P(a + 1.5, b + d, 4)], "#4a3226", 3); line([P(a + 1.46, b - d, 4.4), P(a + 1.46, b + d, 4.4)], "#4a3226", 3);
  };
  // ── the library's quiet garden: raked gravel, three stones, bamboo ──
  const zen = (a0, b0, a1, b1) => {
    box(a0 - 0.1, b0 - 0.1, a1 + 0.1, b1 + 0.1, 0, 4, "#6f6a60", "#8f897c"); const z = 4.2, t = (u, v) => P(u, v, z); poly([t(a0, b0), t(a1, b0), t(a1, b1), t(a0, b1)], "#cdc7ba", "#8f897c"); const edge = [t(a0, b0), t(a1, b0), t(a1, b1), t(a0, b1)], w = a1 - a0, h = b1 - b0, S = [[a0 + w * 0.27, b0 + h * 0.4, 13, 17], [a0 + w * 0.7, b0 + h * 0.62, 10, 10], [a0 + w * 0.8, b0 + h * 0.24, 7.5, 7]];
    clip(edge, () => { for (let v = b0 + 0.07; v < b1; v += 0.1) { line([t(a0, v), t(a1, v)], "rgba(140,132,116,0.75)", 1); line([t(a0, v + 0.03), t(a1, v + 0.03)], "rgba(244,240,230,0.7)", 0.8); } for (const [u, v, r] of S) { const [X, Y] = t(u, v); oval(X, Y, r * 2.35, r * 1.18, "#cdc7ba"); for (let i = 5; i > 0; i--) { x.beginPath(); x.ellipse(X, Y, r * (1.05 + i * 0.26), r * (0.52 + i * 0.13), 0, 0, 7); x.strokeStyle = i % 2 ? "rgba(140,132,116,0.8)" : "rgba(246,242,232,0.8)"; x.lineWidth = 1; x.stroke(); } } });
    for (const [u, v, r, hh] of [...S].sort((p, q) => p[0] + p[1] - q[0] - q[1])) { const [X, Y] = t(u, v); leaves(X, Y + 1, r * 1.2, r * 0.42, ["#4f7038", "#6f9450", "#8fb067"], 40); boulder(x, X, Y, r, hh, "#827f78"); if (r > 9) { boulder(x, X + r * 0.9, Y + 2, r * 0.5, hh * 0.42, "#918d84"); } }
  };
  const bamboo = (a0, b0, a1, b1, n, H = 74) => {
    const L1 = []; for (let i = 0; i < n; i++) L1.push([a0 + rr() * (a1 - a0), b0 + rr() * (b1 - b0), H * (0.72 + rr() * 0.32), rr()]); L1.sort((p, q) => p[0] + p[1] - q[0] - q[1]);
    { const [X, Y] = P((a0 + a1) / 2, (b0 + b1) / 2); oval(X, Y, (a1 - a0 + b1 - b0) * 15, (a1 - a0 + b1 - b0) * 7.5, "rgba(38,46,26,0.22)"); }
    for (const [u, v, h, q] of L1) { const [X, Y] = P(u, v), lean = (q - 0.5) * 12, at = (t) => [X + lean * t * t, Y - h * t], c = ["#6f9a45", "#82ab52", "#5f8a3f"][Math.floor(q * 3)]; line([at(0), at(0.35), at(0.7), at(1)], darker(c, 0.35), 3.4); line([at(0), at(0.35), at(0.7), at(1)].map(([p, w]) => [p - 0.5, w]), c, 2.2); for (let k = 1; k < 7; k++) { const [p, w] = at(k / 7); line([[p - 1.7, w], [p + 1.5, w]], "#d2dd9a", 0.9); } for (let k = 0; k < 9; k++) { const t = 0.42 + k * 0.068, [p, w] = at(t), s = k % 2 ? 1 : -1; for (const d of [0.1, 0.62, 1.05]) { x.save(); x.translate(p, w); x.rotate(s > 0 ? d : Math.PI - d); x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(6, -2.6, 12.5, 0.6); x.quadraticCurveTo(6, 1.8, 0, 0); x.fillStyle = ["#4f7f3c", "#6fa04a", "#93bb62"][(k + Math.floor(d * 3)) % 3]; x.fill(); x.restore(); } } }
  };
  // ── small furniture for the inn's deck and the library's yard ──
  const cushion = (a, b, z, s = 0.3, c = "#2f4675") => { const r = s; for (let i = 0; i <= 6; i++) { const t = i / 6, g = 0.05 * (1 - Math.sin((0.16 + t * 0.7) * 3.14)) + 0.0; trace(soft([[a - r + g, b - r + g], [a + r - g, b - r + g], [a + r - g, b + r - g], [a - r + g, b + r - g]], 0.1).map(([u, v]) => P(u, v, z + t * 5))); x.fillStyle = mixHex(darker(c, 0.4), lighter(c, 0.12), t); x.fill(); } const q = (u, v) => P(a + u * r, b + v * r, z + 5); for (const [u, v] of [[-0.45, -0.45], [0.45, 0.45], [-0.45, 0.45], [0.45, -0.45]]) { const [X, Y] = q(u, v); for (let k = 0; k < 2; k++) { x.beginPath(); x.ellipse(X, Y + 1, 3 - k * 1.4, 1.6 - k * 0.7, 0, Math.PI, 0); x.strokeStyle = "rgba(214,222,236,0.7)"; x.lineWidth = 0.7; x.stroke(); } } const [X, Y] = q(0, 0); oval(X, Y, 0.9, 0.6, "#d9c48a"); };
  const lowTable = (a, b, z, w, d, h = 8, c = "#7a4a2c") => { for (const [u, v] of [[-1, 1], [1, 1], [1, -1]]) box(a + u * (w - 0.05) - 0.05, b + v * (d - 0.05) - 0.05, a + u * (w - 0.05) + 0.05, b + v * (d - 0.05) + 0.05, z, z + h - 2, darker(c, 0.2)); box(a - w, b - d, a + w, b + d, z + h - 2.4, z + h, c, "#a06a42"); line([P(a - w + 0.05, b - d * 0.3, z + h + 0.1), P(a + w - 0.05, b - d * 0.3, z + h + 0.1)], "rgba(70,38,20,0.3)", 0.8); line([P(a - w + 0.05, b + d * 0.4, z + h + 0.1), P(a + w - 0.05, b + d * 0.4, z + h + 0.1)], "rgba(70,38,20,0.3)", 0.8); };
  const tableLamp = (a, b, z, s = 1) => { const w = 0.1 * s; box(a - w, b - w, a + w, b + w, z + 1, z + 12 * s, "#ffe9b0", "#6b4730"); for (const [u, v] of [[-w, w], [w, w], [w, -w]]) line([P(a + u, b + v, z), P(a + u, b + v, z + 12.6 * s)], "#4b3222", 1.4); for (const q of [1, 6.5 * s, 12 * s]) line([P(a - w, b + w, z + q), P(a + w, b + w, z + q), P(a + w, b - w, z + q)], "#4b3222", 0.9); if (keep_) { const [X, Y] = P(a, b, z + 6); keep_.push([X * sx, Y, 1.9, "#f2c25a", "still"]); } };
  const teapot = (a, b, z) => { const [X, Y] = P(a, b, z), c = "#6f7a70", g = x.createRadialGradient(X - 2, Y - 5.4, 0.5, X, Y - 3.4, 6); g.addColorStop(0, lighter(c, 0.4)); g.addColorStop(0.6, c); g.addColorStop(1, darker(c, 0.45)); line([[X + 3.4, Y - 3.4], [X + 7.4, Y - 6.2]], darker(c, 0.2), 1.9); x.beginPath(); x.ellipse(X, Y - 3.4, 4.8, 3.9, 0, 0, 7); x.fillStyle = g; x.fill(); x.beginPath(); x.arc(X, Y - 6.4, 4, Math.PI * 1.05, Math.PI * 1.95); x.strokeStyle = "#4b3222"; x.lineWidth = 1.1; x.stroke(); oval(X, Y - 6.7, 2.4, 1.1, lighter(c, 0.2)); oval(X, Y - 7.7, 0.9, 0.9, "#3a3632"); };
  // the inn's side deck: a rail, a low table with tea and a lamp, somewhere to sit
  const deck = (x0, y0, x1, y1, h) => {
    poly([P(x0, y0 + 0.2), P(x1 + 0.3, y0 + 0.2), P(x1 + 0.3, y1 + 0.3), P(x0, y1 + 0.3)], "rgba(38,44,26,0.24)", false);
    const W1 = "#8a5836", R = "#6b4128"; pane("y", y1 - 0.05, x0, x1 - 0.05, 0, h - 3, "#2e2019", false); pane("x", x1 - 0.05, y0, y1 - 0.05, 0, h - 3, "#2e2019", false); for (let i = 0; i <= 4; i++) { const v = y0 + (y1 - y0 - 0.1) * i / 4; box(x1 - 0.1, v, x1, v + 0.1, 0, h - 3, R); } for (let i = 0; i < 3; i++) { const u = x0 + (x1 - x0 - 0.1) * i / 3; box(u, y1 - 0.1, u + 0.1, y1, 0, h - 3, R); }
    box(x0, y0, x1, y1, h - 3.4, h, W1, "#a9724a"); for (let v = y0 + 0.16; v < y1; v += 0.16) line([P(x0, v, h + 0.1), P(x1, v, h + 0.1)], "rgba(80,44,24,0.34)", 0.9);
    const rail = (pts, posts) => { for (const [u, v] of posts) box(u - 0.045, v - 0.045, u + 0.045, v + 0.045, h, h + 9, R, "#8a5836"); for (const q of [4, 8]) line(pts.map(([u, v]) => P(u, v, h + q)), q > 6 ? "#7d4f30" : R, q > 6 ? 2.6 : 1.5); line(pts.map(([u, v]) => P(u, v, h + 8.8)), "#a06a42", 0.8); };
    const mx = x0 + 0.72, tb = y0 + 1.36; rail([[x0 + 0.05, y0 + 0.05], [x1 - 0.05, y0 + 0.05]], [[x0 + 0.05, y0 + 0.05]]);
    cushion(mx, y0 + 0.5, h, 0.26); lowTable(mx, tb, h, 0.38, 0.32, 6); tableLamp(mx + 0.17, tb - 0.13, h + 6, 0.86); teapot(mx - 0.13, tb + 0.13, h + 6); cushion(mx, y0 + 2.22, h, 0.26);
    rail([[x1 - 0.05, y0 + 0.05], [x1 - 0.05, y1 - 0.05], [x0 + 0.62, y1 - 0.05]], [[x1 - 0.05, y0 + 0.05], [x1 - 0.05, (y0 + y1) / 2], [x1 - 0.05, y1 - 0.05], [x0 + 0.62, y1 - 0.05]]);
  };

  // split curtains over the door, with waves along the hem
  const noren = (a0, a1, b, z0, z1, n = 4) => {
    const w = (a1 - a0) / n, C = "#2f4675"; for (let i = 0; i < n; i++) { const p = a0 + i * w + 0.012, q = p + w - 0.024, dz = (i % 2) * 1; poly([P(p, b, z1), P(q, b, z1), P(q + 0.01, b + 0.03, z0 + dz), P(p - 0.005, b + 0.03, z0 + dz)], lit("y", i % 2 ? darker(C, 0.08) : C), true); clip([P(p, b, z1), P(q, b, z1), P(q + 0.01, b + 0.03, z0 + dz), P(p - 0.005, b + 0.03, z0 + dz)], () => { for (const [u, k] of [[0.5, 1], [0, 0], [1, 0]]) { const [X, Y] = P(p + (q - p) * u, b + 0.02, z0 + dz + k * 3.4); for (const r of [4.8, 2.6]) { x.beginPath(); x.ellipse(X, Y, r, r * 0.95, 0, Math.PI, 0); x.strokeStyle = "rgba(226,232,242,0.85)"; x.lineWidth = 0.8; x.stroke(); } } line([P(p + (q - p) * 0.7, b, z1), P(p + (q - p) * 0.66, b + 0.02, z0 + 8)], "rgba(16,22,44,0.3)", 1.4); }); }
    line([P(a0 - 0.1, b, z1 + 0.6), P(a1 + 0.1, b, z1 + 0.6)], "#4b3222", 2.8); for (let i = 0; i <= n * 2; i++) { const u = a0 + (a1 - a0) * i / (n * 2); line([P(u, b + 0.01, z1 + 1.8), P(u, b + 0.01, z1 - 1)], "#40598c", 1.5); }
    sign("y", (a0 + a1) / 2, b + 0.03, (z0 + z1) / 2 + 2.2, (c) => { const r = 6.4; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fillStyle = "#2a3f6b"; c.fill(); c.strokeStyle = "#e6e2d4"; c.lineWidth = 1; c.stroke(); crest(c, "inn", 4.9, "#f0ead8"); });
  };
  const sandals = (a, b, z = 0) => { for (const d of [0, 0.29]) { const u = a + d, v = b - d * 0.1, t = (p, q, k = 3.2) => P(u + p, v + q, z + k); shadeAt(u, v + 0.03, 6, 3, 0.2); for (const q of [-0.1, 0.09]) box(u - 0.08, v + q, u + 0.08, v + q + 0.05, z, z + 2, "#4b2f20"); box(u - 0.095, v - 0.19, u + 0.095, v + 0.19, z + 1.8, z + 3.2, "#8a5836", "#c08a58"); line([t(-0.08, 0.05), t(0, -0.08, 4.6)], "#2f4675", 1.5); line([t(0.08, 0.05), t(0, -0.08, 4.6)], "#2f4675", 1.5); } };
  // rolled towels on a little roofed stand
  const towelStand = (a, b) => { const w = 0.44, d = 0.24, h = 31, W1 = "#7a4a2e"; shadeAt(a, b, 26, 11); box(a - w, b - d, a + w, b - d + 0.05, 2, h, W1); box(a - w, b - d, a - w + 0.06, b + d, 0, h, W1); pane("y", b - d + 0.06, a - w + 0.06, a + w - 0.06, 3, h, "#3a241a", false); const roll = (u, z, c) => { const [X, Y] = P(u, b + d - 0.02, z + 3.6); line([P(u, b - d + 0.1, z + 3.6), [X, Y]], darker(c, 0.16), 7.4); x.save(); x.translate(X, Y); x.transform(1, 0.5, 0, 1, 0, 0); oval(0, 0, 3.8, 3.8, c); x.beginPath(); for (let i = 0; i <= 26; i++) { const t = i / 26 * 12, r = 3.1 * i / 26; x.lineTo(Math.cos(t) * r, Math.sin(t) * r); } x.strokeStyle = "rgba(120,100,76,0.75)"; x.lineWidth = 0.8; x.stroke(); x.restore(); }; for (const [z, n] of [[3, 3], [16, 3]]) { box(a - w + 0.05, b - d + 0.05, a + w - 0.05, b + d, z - 1.6, z, W1, "#96603e"); for (let i = 0; i < n; i++) roll(a - 0.25 + i * 0.25, z, ["#e9e2d4", "#d6dde4", "#e9e2d4"][i]); if (z > 9) for (let i = 0; i < 2; i++) roll(a - 0.125 + i * 0.25, z + 6.4, ["#d6dde4", "#e9e2d4"][i]); } box(a + w - 0.06, b - d, a + w, b + d, 0, h, W1); box(a - w, b + d - 0.05, a - w + 0.06, b + d, 0, h, W1); roof([a - w - 0.14, b - d - 0.14, a + w + 0.14, b + d + 0.16], [a - w - 0.06, b, a + w + 0.06, b], h, 9, "#544a4c", { trim: "#4b3222", gable: "x", wall: W1, lift: 0 }); };
  // a glazed blue jar of blossom branches
  const blossomJar = (a, b) => { const [X, Y] = P(a, b); shadeAt(a, b, 11, 5); for (const [u, v] of [[-9, -37], [-4, -43], [4, -41], [9, -34], [1, -34]]) { x.beginPath(); x.moveTo(X + u * 0.06, Y - 14); x.quadraticCurveTo(X + u * 0.35, Y - 26, X + u, Y + v); x.strokeStyle = "#5c3f30"; x.lineWidth = 1.3; x.stroke(); for (let i = 0; i < 8; i++) { const t = 0.42 + i * 0.083, p = X + (u * 0.06) * (1 - t) ** 2 + u * 0.7 * t * (1 - t) + u * t * t, q = Y - 14 * (1 - t) ** 2 - 52 * t * (1 - t) + v * t * t; oval(p + (rr() - 0.5) * 4, q + (rr() - 0.5) * 3, 2, 1.8, ["#e88aa8", "#f3b3c6", "#f8d3de"][i % 3]); } } const c = "#3f5878", g = x.createLinearGradient(X - 8, 0, X + 8, 0); g.addColorStop(0, lighter(c, 0.35)); g.addColorStop(0.45, c); g.addColorStop(1, darker(c, 0.4)); x.fillStyle = g; x.beginPath(); x.moveTo(X - 4.6, Y - 16); x.bezierCurveTo(X - 10, Y - 13, X - 9, Y - 3, X - 4.6, Y); x.quadraticCurveTo(X, Y + 2.4, X + 4.6, Y); x.bezierCurveTo(X + 9, Y - 3, X + 10, Y - 13, X + 4.6, Y - 16); x.fill(); oval(X, Y - 16, 5, 2, lighter(c, 0.2)); oval(X, Y - 16, 3.6, 1.3, "#22283a"); };
  const bushy = (a, b, s, bloom) => { const [X, Y] = P(a, b); oval(X + 1, Y + 1, 14 * s, 6 * s, "rgba(38,46,26,0.26)"); oval(X, Y - 7 * s, 12 * s, 8.4 * s, "#3f6236"); leaves(X, Y - 8 * s, 12.4 * s, 9 * s, GREEN, Math.round(110 * s)); if (bloom) for (let i = 0; i < 16; i++) { const t = rr() * 6.283, d = Math.sqrt(rr()); oval(X + Math.cos(t) * d * 10.6 * s, Y - 9 * s + Math.sin(t) * d * 7 * s, 2, 1.7, ["#e88aa8", "#f3b3c6"][i % 2]); } };
  // ── the library's yard ──
  const mat = (x0, y0, x1, y1) => { box(x0, y0, x1, y1, 0, 1.6, "#7d6a45", "#a8905f"); for (let v = y0 + 0.09; v < y1; v += 0.09) line([P(x0 + 0.06, v, 1.7), P(x1 - 0.06, v, 1.7)], "rgba(110,90,52,0.35)", 0.8); const m = (x0 + x1) / 2; for (const [p, q] of [[x0, x0 + 0.07], [m - 0.03, m + 0.03], [x1 - 0.07, x1]]) flat(p, y0, q, y1, 1.8, "#33466c", false); };
  const flatBooks = (a, b, z, list, w = 0.2, d = 0.15) => { list.forEach((c, i) => { const o = ((i * 7) % 3 - 1) * 0.02; box(a - w + o, b - d + o, a + w + o, b + d + o, z, z + 3.6, c, lighter(c, 0.14)); pane("y", b + d + o + 0.002, a - w + o + 0.02, a + w + o - 0.02, z + 0.8, z + 2.8, i % 2 ? "#ece2ca" : c, false); pane("x", a + w + o + 0.002, b - d + o + 0.02, b + d + o - 0.02, z + 0.8, z + 2.8, "#ece2ca", false); z += 3.6; }); };
  const openPages = (a, b, z, k = 1) => { const t = (u, v, q) => P(a + u * k, b + v * k, z + q), H = [[0, 1.3], [0.05, 2.3], [0.14, 2.7], [0.25, 2.4], [0.35, 1.9]]; poly([t(-0.39, -0.27, 0.5), t(0.39, -0.27, 0.5), t(0.39, 0.27, 0.5), t(-0.39, 0.27, 0.5)], "#8f3a30"); for (const s of [-1, 1]) { poly([...H.map(([u, q]) => t(s * u, 0.24, q)), t(s * 0.35, 0.24, 0.6), t(0, 0.24, 0.6)], "#cdbf9f", false); if (s > 0) poly([t(0.35, -0.24, 1.9), t(0.35, 0.24, 1.9), t(0.35, 0.24, 0.6), t(0.35, -0.24, 0.6)], "#bfb08f", false); poly([...H.map(([u, q]) => t(s * u, -0.24, q)), ...[...H].reverse().map(([u, q]) => t(s * u, 0.24, q))], s < 0 ? "#f7f1e2" : "#f0e8d6", false); for (let i = 0; i < 5; i++) line([[0.08, 2.5], [0.16, 2.7], [i === 4 ? 0.2 : 0.3, i === 4 ? 2.55 : 2.15]].map(([u, q]) => t(s * u, -0.17 + i * 0.085, q)), "rgba(84,70,60,0.62)", 0.75); } line([t(0, -0.24, 1.3), t(0, 0.24, 1.3)], "rgba(110,92,70,0.8)", 0.9); };
  const scrollCrate = (a, b) => {
    shadeAt(a, b, 16, 7); const s = 0.21, h = 13, W1 = "#8a5836"; box(a - s, b - s, a + s, b + s, 0, 1, "#4b2f20"); pane("y", b - s, a - s, a + s, 0, h, "#5a3825", false); pane("x", a - s, b - s, b + s, 0, h, "#4e3020", false); line([P(a - s, b + s, h), P(a - s, b - s, h), P(a + s, b - s, h)], "#a9724a", 1.6);
    for (const [u, v, t, q] of [[-0.1, -0.09, 31, -5], [0.09, -0.08, 35, 4], [0.08, 0.09, 27, 6], [-0.08, 0.08, 25, -3]]) { const [X, Y] = P(a + u, b + v, 3), e = [X + q, Y - t]; line([[X, Y], e], "#a3957a", 6.4); line([[X - 0.7, Y], [e[0] - 0.7, e[1]]], "#e4dac6", 4.4); oval(e[0], e[1], 3.2, 1.9, "#f3ecdc"); oval(e[0], e[1], 1.7, 1, "#cdbfa2"); oval(e[0], e[1], 0.8, 0.5, "#7a5a3a"); }
    pane("y", b + s, a - s, a + s, 0, h, W1); pane("x", a + s, b - s, b + s, 0, h, W1); line([P(a - s, b + s, h * 0.5), P(a + s, b + s, h * 0.5), P(a + s, b - s, h * 0.5)], "rgba(50,30,18,0.5)", 1); line([P(a - s, b + s, h), P(a + s, b + s, h), P(a + s, b - s, h)], "#b07c52", 2);
  };
  // open shelves you can browse, under a striped awning
  const bookShelves = (a, b0, b1) => {
    const W1 = "#8a5836", h = 47, d = 0.42, m = (b0 + b1) / 2; shadeAt(a - 0.1, m, (b1 - b0) * 24, 15); box(a - d, b0, a - d + 0.06, b1, 0, h, W1); box(a - d, b1 - 0.07, a, b1, 0, h, W1, "#a9724a"); pane("y", b1 + 0.004, a - d + 0.07, a - 0.07, 21, 38, "#5a3825", false); pane("y", b1 + 0.006, a - d + 0.1, a - 0.1, 22.4, 36.6, "#37527f", false);
    pane("x", a - 0.05, b0 + 0.06, b1 - 0.06, 3, h - 2, "#2c1c15", false); const rows = 2, H = (h - 6) / rows; for (let i = 0; i < rows; i++) { const z = 4 + i * H; shelf("x", a - 0.02, b0 + 0.1, m - 0.04, z + 1.6, z + H - 3, 1.5); shelf("x", a - 0.02, m + 0.04, b1 - 0.1, z + 1.6, z + H - 3, 1.5); box(a - 0.05, b0 + 0.04, a + 0.03, b1 - 0.04, z - 1.2, z + 1.6, W1, "#b98259"); }
    for (const v of [b0, m - 0.04, b1 - 0.08]) box(a - 0.05, v, a + 0.03, v + 0.08, 0, h, W1, "#a9724a");
    const n = 7, z1 = h + 12, z2 = h + 1, x0 = a - d - 0.06, x1 = a + 0.36, p0 = b0 - 0.1, w = (b1 - b0 + 0.2) / n; poly([P(x0, b1 + 0.1, z1), P(x1, b1 + 0.1, z2), P(x0, b1 + 0.1, z2)], "#2e4778");
    for (let i = 0; i < n; i++) { const p = p0 + i * w, q = p + w, c = i % 2 ? "#dfe2e6" : "#3f5fa0"; poly([P(x0, p, z1), P(x0, q, z1), P(x1, q, z2), P(x1, p, z2)], c, false); const s = P(x1, q, z2), f = P(x1, p, z2), e = [(s[0] + f[0]) / 2, (s[1] + f[1]) / 2 + 7]; x.beginPath(); x.moveTo(...s); x.lineTo(...f); x.lineTo(f[0], f[1] + 3); x.quadraticCurveTo(e[0], e[1] + 1, s[0], s[1] + 3); x.closePath(); x.fillStyle = darker(c, 0.18); x.fill(); } line([P(x0, p0, z1), P(x0, b1 + 0.1, z1)], "#4b3222", 2);
  };

  const readingNook = (a, b) => { mat(a - 1.6, b - 0.8, a + 1.6, b + 1.44); cushion(a - 1.25, b, 1.8, 0.25); lowTable(a, b, 1.8, 0.62, 0.44, 8); const z = 9.8; tableLamp(a - 0.45, b - 0.26, z, 0.82); flatBooks(a + 0.4, b - 0.2, z, ["#8f3a30", "#2f4a78", "#c08a3c"], 0.15, 0.13); openPages(a - 0.02, b + 0.15, z, 0.84); cushion(a + 1.25, b, 1.8, 0.25); cushion(a, b + 1.07, 1.8, 0.25); };
  // a game of shogi, waiting for its players
  const shogi = (a, b) => { mat(a - 0.75, b - 1.28, a + 0.75, b + 1.28); cushion(a, b - 0.93, 1.8, 0.25); lowTable(a, b, 1.8, 0.34, 0.34, 6, "#7a4a2c"); const z = 7.9, t = (u, v, q = 0) => P(a + u, b + v, z + q), s = 0.26; box(a - s, b - s, a + s, b + s, 7.8, 10, "#93703f", "#ac8850"); for (let i = 0; i <= 9; i++) { const q = -s + 0.02 + i * (2 * s - 0.04) / 9; line([t(q, -s + 0.02, 2.2), t(q, s - 0.02, 2.2)], "rgba(60,36,18,0.65)", 0.5); line([t(-s + 0.02, q, 2.2), t(s - 0.02, q, 2.2)], "rgba(60,36,18,0.65)", 0.5); } for (const [i, j] of [[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [1, 2], [3, 2], [5, 3], [7, 2], [0, 6], [2, 5], [4, 6], [6, 6], [8, 6], [1, 8], [3, 8], [5, 8], [7, 8]]) { const c = (2 * s - 0.04) / 9, [X, Y] = t(-s + 0.02 + (i + 0.5) * c, -s + 0.02 + (j + 0.5) * c, 2.4); poly([[X - 1.2, Y + 0.7], [X + 1.2, Y + 0.7], [X + 0.9, Y - 1.5], [X, Y - 2.2], [X - 0.9, Y - 1.5]], "#f0e6cf", false); line([[X - 1.2, Y + 0.8], [X + 1.2, Y + 0.8]], "#6b4a28", 0.6); } cushion(a, b + 0.93, 1.8, 0.25); };
  // the calligraphy desk: a scroll hung to dry, ink, brushes and fresh paper
  const penned = (at, pts, w) => { for (const [p, q, k = 1] of pts) { const [a1, b1] = at(...p), [a2, b2] = at(...q); line([[a1, b1], [a2, b2]], "#26201f", w * k); } };
  const calligraphy = (a, b) => {
    const w = 0.74, W1 = "#6b4128", y = b - 0.42, h = 54; shadeAt(a, b, 44, 20, 0.2); for (const q of [-w, w]) box(a + q - 0.055, y - 0.055, a + q + 0.055, y + 0.055, 0, h, W1); for (const q of [h - 5, h - 9]) line([P(a - w, y + 0.03, q), P(a + w, y + 0.03, q)], "#7d4f30", q === h - 5 ? 3 : 1.4);
    const hang = (p, q, z0, z1, ink) => { const f = (u, v) => P(p + (q - p) * u, y + 0.06, z0 + (z1 - z0) * v); poly([f(0, 0), f(1, 0), f(1, 1), f(0, 1)], lit("y", "#7f8fae"), true); poly([f(0.1, 0.12), f(0.9, 0.12), f(0.9, 0.9), f(0.1, 0.9)], lit("y", "#f4ecda"), false); line([f(-0.06, 0), f(1.06, 0)], "#4b2f20", 2.6); line([f(-0.02, 1), f(1.02, 1)], "#4b2f20", 1.8); ink(f); };
    hang(a - 0.62, a - 0.24, 24, 45, (f) => penned(f, [[[0.5, 0.82], [0.5, 0.6]], [[0.28, 0.56], [0.74, 0.6]], [[0.52, 0.54], [0.36, 0.34]], [[0.5, 0.48], [0.7, 0.32]]], 1.5));
    hang(a - 0.1, a + 0.62, 17, 45, (f) => penned(f, [[[0.2, 0.66], [0.82, 0.69], 1], [[0.5, 0.84], [0.5, 0.22], 1.15], [[0.48, 0.64], [0.2, 0.36], 1], [[0.52, 0.64], [0.84, 0.36], 1.1], [[0.36, 0.36], [0.66, 0.38], 0.9]], 2.5));
    roof([a - w - 0.24, y - 0.3, a + w + 0.24, y + 0.34], [a - w - 0.14, y, a + w + 0.14, y], h - 1, 14, L.roof, { trim: L.trim, gable: "x", wall: W1, lift: 0 });
    const z = 15; for (const [u, v] of [[-0.6, 0.62], [0.6, 0.62], [0.6, 0.06]]) box(a + u - 0.06, b + v - 0.06, a + u + 0.06, b + v + 0.06, 0, z - 3, W1); box(a - 0.72, b - 0.02, a + 0.72, b + 0.72, z - 3, z, "#8a5836", "#a9724a");
    const t = (u, v, q = 0.2) => P(a + u, b + 0.35 + v, z + q); poly([t(-0.22, -0.2), t(0.34, -0.2), t(0.34, 0.24), t(-0.22, 0.24)], "#f4ecda"); { const [X, Y] = t(0.06, 0.02); x.beginPath(); x.ellipse(X, Y, 6.4, 3.4, 0, 0.5, 5.9); x.strokeStyle = "#26201f"; x.lineWidth = 1.7; x.lineCap = "round"; x.stroke(); }
    box(a - 0.58, b + 0.18, a - 0.32, b + 0.42, z, z + 2.4, "#2c2a30", "#4a4852"); { const [X, Y] = P(a - 0.45, b + 0.3, z + 2.5); oval(X, Y, 3.4, 1.8, "#141318"); } { const [X, Y] = P(a - 0.5, b + 0.56, z); for (const [u, v, c] of [[-3, -15, "#26201f"], [0.6, -17, "#e9dfca"], [3.6, -14, "#26201f"]]) { line([[X, Y - 5], [X + u, Y + v]], "#a9724a", 1.4); line([[X + u, Y + v], [X + u * 1.25, Y + v - 4]], c, 2.2); } cyl(X, Y, 3.4, 7, "#4f6f8a"); } { const [p, q] = [t(0.44, 0.16, 1), t(0.62, -0.18, 1)]; line([p, q], "#3a2820", 1.6); }
  };
  // a knee-high bamboo fence
  const lowFence = (a0, b0, a1, b1, h = 13) => { const n = Math.max(2, Math.round(Math.hypot(a1 - a0, b1 - b0) / 0.55)), at = (t, z) => P(a0 + (a1 - a0) * t, b0 + (b1 - b0) * t, z); line([at(0, 0.5), at(1, 0.5)], "rgba(38,46,26,0.28)", 4); for (let i = 0; i <= n; i++) { const e = i === 0 || i === n, t = i / n; line([at(t, 0), at(t, h + (e ? 3 : 0))], e ? "#5a3a26" : "#8a7a3e", e ? 3.6 : 2.4); if (!e) line([at(t, 1), at(t, h)], "#b3a45c", 1.1); } for (const z of [h * 0.42, h * 0.9]) { line([at(0, z), at(1, z)], "#7d6f38", 2.6); line([at(0, z + 0.7), at(1, z + 0.7)], "#b9aa62", 1.2); } for (let i = 1; i < n; i++) for (const z of [h * 0.42, h * 0.9]) { const [X, Y] = at(i / n, z); line([[X - 1.2, Y - 1.4], [X + 1.2, Y + 1.4]], "#3a2c22", 0.9); } };
  // ── stone, carved in the round: a pair of guardian lions ──
  const guardian = (a, b) => {
    shadeAt(a, b, 24, 11, 0.24); const S = "#a9a496"; box(a - 0.33, b - 0.33, a + 0.33, b + 0.33, 0, 4, "#99948a"); box(a - 0.27, b - 0.27, a + 0.27, b + 0.27, 4, 15, S); pane("y", b + 0.272, a - 0.2, a + 0.2, 6.5, 12.5, darker(S, 0.12)); pane("x", a + 0.272, b - 0.2, b + 0.2, 6.5, 12.5, darker(S, 0.12)); box(a - 0.31, b - 0.31, a + 0.31, b + 0.31, 15, 18, "#b7b2a5");
    const Z = sculptor(), { mat, tube, ball } = Z, grain = (r, g, b2) => mat((u, v) => { const n = Math.sin(u * 7.1 + v * 23) * Math.sin(u * 3.3 - v * 17) * 7; return [r + n, g + n, b2 + n]; }), st = grain(172, 167, 153), hair = grain(150, 146, 134), deep = grain(84, 80, 72);
    ball([-3.6, 0, 5.2], [5.4, 4.5, 5], st); for (const k of [-1, 1]) { ball([-2.4, k * 3.7, 3.9], [4.5, 2, 4], st); ball([1.2, k * 4.1, 1.1], [2.8, 1.4, 1.1], st); }
    tube([[-3.5, 0, 6], [-0.8, 0, 9.5], [1.4, 0, 14]], [4.6, 4.5, 3.9], st, { seg: 16 }); ball([2.5, 0, 11.4], [2.9, 3.5, 4.3], st);
    for (const k of [-1, 1]) { tube([[2.7, k * 2.5, 11.5], [3.9, k * 2.75, 6.5], [3.9, k * 2.75, 1.4]], [1.95, 1.55, 1.4], st, { seg: 10 }); ball([4.9, k * 2.75, 1.1], [2.2, 1.65, 1.15], st); }
    ball([2.9, 0, 19], [4.1, 4.2, 4.4], st); for (let j = 0; j < 5; j++) for (let i = 0; i < 11; i++) { const t = 0.86 + i / 10 * 4.56 + (j % 2) * 0.2, e = -0.95 + j * 0.48, c = Math.cos(e); if (j === 4 && i % 2) continue; ball([2.1 + Math.cos(t) * 4.2 * c, Math.sin(t) * 4.7 * c, 18.6 + Math.sin(e) * 5.2], 1.55, hair, { rows: 5, seg: 8 }); }
    for (let i = -2; i <= 2; i++) ball([4.7 - Math.abs(i) * 0.5, i * 1.45, 13.6 - (2 - Math.abs(i)) * 0.9], 1.4, hair, { rows: 5, seg: 8 });
    ball([6.5, 0, 18.5], [2.6, 2.7, 1.75], st); ball([6.1, 0, 15.6], [2.3, 2.1, 0.95], st); ball([6.2, 0, 16.75], [2.2, 2.0, 0.75], deep); ball([8.6, 0, 19.3], [0.9, 1.35, 0.8], st); for (const k of [-1, 1]) { ball([6.1, k * 1.95, 20.9], [1.5, 1.35, 0.85], hair); ball([6.2, k * 1.8, 19.9], [0.95, 0.95, 0.75], deep); ball([6.75, k * 1.8, 19.85], [0.6, 0.65, 0.55], st); ball([7.4, k * 1.3, 18.1], [1.5, 1.4, 1.2], st); tube([[2.6, k * 3.4, 21.6], [2.2, k * 4.5, 23.4], [1.8, k * 4.7, 24.6]], [1.5, 1.1, 0.3], st, { seg: 8 }); }
    tube([[-7.6, 0, 3.5], [-9, 0, 8], [-7.8, 0, 13], [-8.6, 0, 17]], [1.5, 2.3, 1.9, 0.3], hair, { seg: 10 }); for (const k of [-1, 1]) tube([[-8, k * 0.8, 5], [-9, k * 2.6, 8.6], [-8.6, k * 2.2, 12.5]], [1.1, 1.4, 0.3], hair, { seg: 8 });
    const [X, Y] = P(a, b, 18), k = 1.12, w = 40, h = 44; shotTo(x, Z.shoot(3 * Math.PI / 4, w, h, w / 2, 34, 6, { mid: 11, span: 34, sm: 150, bias: 0.6 }), X - w / 2 * k, Y - 34 * k, w * k, h * k);
  };
  const flameAt = (X, Y, k = 1) => { const fl = (u, h, w, c) => shape(c, () => { u *= k; h *= k; w *= k; x.moveTo(X + u, Y - h); x.bezierCurveTo(X + u + w * 0.2, Y - h * 0.62, X + u + w * 1.25, Y - h * 0.4, X + u + w * 0.7, Y + 1); x.quadraticCurveTo(X + u, Y + 4 * k, X + u - w * 0.7, Y + 1); x.bezierCurveTo(X + u - w * 1.25, Y - h * 0.4, X + u - w * 0.3, Y - h * 0.6, X + u, Y - h); }); fl(-3, 11, 4, "#d9542a"); fl(3.4, 12, 4, "#d9542a"); fl(0, 18, 6, "#ee7a2e"); fl(0.3, 12, 3.8, "#ffb545"); fl(0, 7, 2.2, "#fff0b0"); if (keep_) { keep_.push([X * sx, Y - 6 * k, 6 * k, "255,150,60", "sign"]); keep_.push([X * sx, Y - 4 * k, 6 * k, "#f2c25a", "still"]); } };
  // ── the bathhouse's great cedar tub ──
  const cedarTub = (a, b, r) => {
    const [X, Y] = P(a, b), h = r * 0.72, g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, "#a5744a"); g.addColorStop(0.35, "#8a5c3a"); g.addColorStop(1, "#4b2f20"); oval(X + 4, Y + 3, r * 1.14, r * 0.58, "rgba(38,44,26,0.26)");
    x.beginPath(); x.ellipse(X, Y, r * 0.94, r * 0.47, 0, 0, Math.PI); x.lineTo(X - r, Y - h); x.ellipse(X, Y - h, r, r * 0.5, 0, Math.PI, 0, true); x.closePath(); x.fillStyle = g; x.fill();
    const n = 15; for (let i = 1; i < n; i++) { const t = Math.PI * i / n, u = Math.cos(t), v = Math.sin(t); line([[X + u * r, Y - h + v * r * 0.5], [X + u * r * 0.94, Y + v * r * 0.47]], "rgba(46,28,18,0.5)", 1); }
    for (const q of [0.24, 0.74]) { const w = r * (0.945 + 0.055 * q) + 0.5; x.beginPath(); x.ellipse(X, Y - h * q, w, w * 0.5, 0, 0.02, Math.PI - 0.02); x.strokeStyle = "#5b564e"; x.lineWidth = 3; x.stroke(); x.beginPath(); x.ellipse(X, Y - h * q - 0.8, w, w * 0.5, 0, 0.5, Math.PI - 0.5); x.strokeStyle = "rgba(196,190,176,0.65)"; x.lineWidth = 1; x.stroke(); }
    oval(X, Y - h, r, r * 0.5, "#b98a5c"); oval(X, Y - h, r * 0.89, r * 0.435, "#4a3222"); const w = x.createRadialGradient(X, Y - h + 3, 1, X, Y - h, r * 0.88); w.addColorStop(0, "#2f818c"); w.addColorStop(0.7, "#56a5a8"); w.addColorStop(1, "#8cc7be"); oval(X, Y - h + 1.6, r * 0.86, r * 0.4, w); oval(X - r * 0.28, Y - h - r * 0.06, r * 0.3, r * 0.09, "rgba(220,244,240,0.35)");
    box(a + 0.62, b + 0.42, a + 1.02, b + 0.82, 0, 6, "#8a5836", "#b27c50"); for (const d of [-0.5, 0.1, 0.55]) anim({ type: "steam", x: X + d * r * 0.7, y: Y - h - 3, s: 1.15 });
  };
  // ── beside the ramen shop: a tea cart, the morning's vegetables, a chalkboard ──
  const teaCart = (a, b) => {
    const w = 0.3, l = 0.66, W1 = "#8a5836", R = "#a8402f"; shadeAt(a + 0.05, b, 38, 18, 0.24); for (const v of [b - l + 0.02, b + l - 0.1]) box(a - w, v, a - w + 0.07, v + 0.07, 0, 44, "#6b4128");
    const wheel = (u, v, r) => { const [X, Y] = P(u, v, r); x.save(); x.translate(X, Y); x.transform(1, -0.5, 0, 1, 0, 0); x.beginPath(); x.arc(-1.4, -0.8, r, 0, 7); x.fillStyle = "#2c1d16"; x.fill(); x.beginPath(); x.arc(0, 0, r - 1, 0, 7); x.fillStyle = "#5a3a26"; x.fill(); x.strokeStyle = "#8f6442"; x.lineWidth = 2.2; x.stroke(); for (let i = 0; i < 8; i++) { x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(i * 0.785) * (r - 2), Math.sin(i * 0.785) * (r - 2)); x.strokeStyle = "#a9724a"; x.lineWidth = 1.4; x.stroke(); } x.beginPath(); x.arc(0, 0, 2, 0, 7); x.fillStyle = "#c9a05c"; x.fill(); x.restore(); };
    box(a - w, b - l, a + w, b + l, 7, 19, W1); for (let i = 1; i < 6; i++) { const v = b - l + 2 * l * i / 6; line([P(a + w + 0.002, v, 7.5), P(a + w + 0.002, v, 18.5)], "rgba(50,30,18,0.45)", 0.9); } box(a - w - 0.06, b - l - 0.06, a + w + 0.06, b + l + 0.06, 19, 21.5, "#9a6640", "#c08a5a"); for (const v of [b + l - 0.12]) box(a + w - 0.09, v, a + w, v + 0.09, 0, 7, "#6b4128");
    { const [X, Y] = P(a - 0.04, b - 0.3, 21.5), g = x.createRadialGradient(X - 2, Y - 7, 0.5, X, Y - 5, 8); g.addColorStop(0, "#9aa39a"); g.addColorStop(0.6, "#5f6a64"); g.addColorStop(1, "#2f3633"); line([[X - 5, Y - 5], [X - 10, Y - 9]], "#4a544f", 2.4); x.beginPath(); x.ellipse(X, Y - 5, 6.6, 5.2, 0, 0, 7); x.fillStyle = g; x.fill(); oval(X, Y - 9.6, 3, 1.3, "#7c8780"); oval(X, Y - 11, 1.1, 1.1, "#2f3633"); x.beginPath(); x.arc(X, Y - 9.4, 5, Math.PI * 1.06, Math.PI * 1.94); x.strokeStyle = "#4b3222"; x.lineWidth = 1.4; x.stroke(); anim({ type: "steam", x: X - 8, y: Y - 11, s: 0.6 }); }
    for (const [u, v] of [[0.1, 0.08], [-0.1, 0.2], [0.12, 0.34]]) { const [X, Y] = P(a + u, b + v, 21.5); oval(X, Y - 0.4, 3, 1.6, "#6f8f86"); x.fillStyle = "#86a69c"; x.fillRect(X - 3, Y - 4, 6, 3.4); oval(X, Y - 4, 3, 1.5, "#a9c4ba"); oval(X, Y - 3.8, 2.2, 1, "#7f8f4a"); }
    wheel(a + w + 0.09, b - 0.22, 10); for (const v of [b - l + 0.02, b + l - 0.1]) box(a + w - 0.07, v, a + w, v + 0.07, 21, 44, "#6b4128");
    const E = [a - w - 0.2, b - l - 0.16, a + w + 0.2, b + l + 0.16]; roof(E, [a, E[1], a, E[3]], 43, 13, R, { trim: "#6b4128", wall: "#d9b98a", gable: "y", lift: 0 }); { const n = 8, v0 = E[1], d = (E[3] - E[1]) / n; for (let i = 0; i < n; i++) { const p = P(E[2] + 0.01, v0 + i * d, 42), q = P(E[2] + 0.01, v0 + (i + 1) * d, 42), c = i % 2 ? "#e6d9c4" : R; x.beginPath(); x.moveTo(...p); x.lineTo(...q); x.lineTo(q[0], q[1] + 5); x.quadraticCurveTo((p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + 10, p[0], p[1] + 5); x.closePath(); x.fillStyle = lit("x", c); x.fill(); } } lantern(a + w + 0.12, b + l + 0.1, 27, "#dc4532", 4.4);
  };
  const vegCrate = (a, b, z, s, h, kind) => { const W1 = "#96643e"; box(a - s, b - s, a + s, b + s, z, z + h, W1, "#4a2f20"); for (const q of [0.36, 0.7]) line([P(a - s, b + s, z + h * q), P(a + s, b + s, z + h * q), P(a + s, b - s, z + h * q)], "rgba(50,30,18,0.5)", 1); const L1 = []; for (let i = 0; i < 9; i++) L1.push([a + ((i % 3) - 1) * s * 0.58, b + (Math.floor(i / 3) - 1) * s * 0.58]); L1.sort((p, q) => p[0] + p[1] - q[0] - q[1]).forEach(([u, v], i) => { const [X, Y] = P(u, v, z + h); if (kind === "green") { leaves(X, Y - 3, 5, 4.4, ["#3f6a34", "#5f8f45", "#8fb765"], 16); if (i % 3 === 1) { oval(X, Y - 1, 3, 2.4, "#ebe4d2"); } } else { const c = kind === "orange" ? "#d9782f" : "#a3a83f", g = x.createRadialGradient(X - 1.2, Y - 3.6, 0.3, X, Y - 2, 4); g.addColorStop(0, lighter(c, 0.4)); g.addColorStop(0.6, c); g.addColorStop(1, darker(c, 0.3)); x.beginPath(); x.arc(X, Y - 2.2, 3.5, 0, 7); x.fillStyle = g; x.fill(); } }); line([P(a - s, b + s, z + h), P(a + s, b + s, z + h), P(a + s, b - s, z + h)], "#b27c50", 1.6); };
  const vegetables = (a, b) => { shadeAt(a + 0.15, b + 0.1, 34, 15, 0.22); vegCrate(a, b - 0.28, 0, 0.24, 10, "none"); vegCrate(a, b - 0.28, 10, 0.24, 10, "green"); vegCrate(a + 0.52, b - 0.1, 0, 0.22, 10, "lime"); vegCrate(a + 0.12, b + 0.34, 0, 0.22, 9, "orange"); };
  const chalkboard = (a, b) => { const w = 0.3, h = 27, f = (u, v, z) => P(a + u, b + v, z), W1 = "#a06a40"; shadeAt(a, b, 18, 8); for (const q of [-w, w]) line([f(q, -0.2, 0), f(q, 0, h)], "#6b4128", 3); const p = (u, t, d = 0) => f(u, 0.2 - 0.2 * t + d, h * t); poly([p(-w, 0.14), p(w, 0.14), p(w, 0.98), p(-w, 0.98)], "#2b2f2e"); for (const q of [-w, w]) line([p(q, 0), p(q, 1.02)], W1, 3.2); for (const t of [0.14, 1]) line([p(-w, t), p(w, t)], W1, 3); const c = "rgba(240,234,220,0.85)", bowl_ = []; for (let i = 0; i <= 10; i++) { const t = Math.PI * i / 10; bowl_.push(p(Math.cos(t) * 0.15, 0.68 - Math.sin(t) * 0.16)); } line([...bowl_, bowl_[0]], c, 1.2); for (const u of [-0.07, 0.02, 0.1]) line([p(u, 0.74), p(u + 0.02, 0.8), p(u, 0.86)], c, 0.9); for (const t of [0.4, 0.3]) line([p(-0.17, t), p(t > 0.35 ? 0.17 : 0.08, t)], c, 1); };
  // ── the clinic's medicine table ──
  const medicineTable = (a, b) => {
    shadeAt(a + 0.05, b, 38, 16, 0.2); const w = 0.66, d = 0.32, z = 14, W1 = "#8a5836"; pot(a - 1.02, b - 0.1, 1.1); for (const [u, v] of [[-1, -1], [-1, 1], [1, 1], [1, -1]]) box(a + u * (w - 0.07) - 0.06, b + v * (d - 0.07) - 0.06, a + u * (w - 0.07) + 0.06, b + v * (d - 0.07) + 0.06, 0, z - 2, "#6b4128");
    box(a + 0.08, b - 0.16, a + 0.5, b + 0.18, 0, 8, "#7a4a2e", "#5a3825"); box(a - w, b - d, a + w, b + d, z - 2.6, z, W1, "#b27c50"); line([P(a - w + 0.05, b - 0.08, z + 0.1), P(a + w - 0.05, b - 0.08, z + 0.1)], "rgba(80,44,24,0.35)", 0.9);
    { const f = (u, v, q) => P(a + u, b + v, z + q); poly([f(-0.04, -0.12, 0.3), f(0.3, -0.12, 0.3), f(0.3, d, 0.3), f(-0.04, d, 0.3)], "#e2e2de", false); poly([f(-0.04, d + 0.005, 0.3), f(0.3, d + 0.005, 0.3), f(0.3, d + 0.02, -7.5), f(-0.04, d + 0.02, -7.5)], "#cfd2d2", false); line([f(-0.03, d + 0.03, -5.6), f(0.29, d + 0.03, -5.6)], "#5f9a7c", 1.3); }
    { const [X, Y] = P(a - 0.3, b, z), c = "#a3a097", g = x.createLinearGradient(X - 8, 0, X + 8, 0); g.addColorStop(0, lighter(c, 0.4)); g.addColorStop(0.5, c); g.addColorStop(1, darker(c, 0.38)); oval(X, Y, 5, 2.4, darker(c, 0.3)); x.beginPath(); x.moveTo(X - 8, Y - 10); x.bezierCurveTo(X - 8, Y - 3, X - 5, Y, X, Y); x.bezierCurveTo(X + 5, Y, X + 8, Y - 3, X + 8, Y - 10); x.closePath(); x.fillStyle = g; x.fill(); oval(X, Y - 10, 8, 3.8, lighter(c, 0.3)); oval(X, Y - 10, 6.4, 2.9, "#5a5a50"); oval(X, Y - 9.4, 4.8, 1.9, "#6f8a4a"); line([[X + 0.5, Y - 10], [X + 6.5, Y - 21]], "#6b4128", 3.8); line([[X, Y - 10.4], [X + 6, Y - 21.4]], "#a9724a", 2); oval(X + 6.6, Y - 21.4, 2.5, 2.3, "#a9724a"); }
    { const [X, Y] = P(a + 0.45, b - 0.06, z), g = x.createLinearGradient(X - 5, 0, X + 5, 0); g.addColorStop(0, "#f2efe8"); g.addColorStop(0.6, "#dcd9d2"); g.addColorStop(1, "#9c9a96"); x.beginPath(); x.moveTo(X - 4.8, Y - 1); x.lineTo(X - 4.8, Y - 9); x.quadraticCurveTo(X - 4.4, Y - 11.6, X - 2.8, Y - 12); x.lineTo(X + 2.8, Y - 12); x.quadraticCurveTo(X + 4.4, Y - 11.6, X + 4.8, Y - 9); x.lineTo(X + 4.8, Y - 1); x.quadraticCurveTo(X, Y + 2.4, X - 4.8, Y - 1); x.fillStyle = g; x.fill(); x.fillStyle = "#4a9c74"; x.fillRect(X - 0.9, Y - 8, 1.8, 5.4); x.fillRect(X - 2.7, Y - 6.2, 5.4, 1.8); x.fillStyle = "#a9724a"; x.fillRect(X - 3, Y - 14.6, 6, 3); oval(X, Y - 14.6, 3, 1.3, "#c99a6a"); }
    { const [X, Y] = P(a + 0.98, b + 0.12), c = "#b3b2ac", g = x.createLinearGradient(X - 9, 0, X + 9, 0); g.addColorStop(0, lighter(c, 0.35)); g.addColorStop(0.5, c); g.addColorStop(1, darker(c, 0.38)); shadeAt(a + 0.98, b + 0.12, 12, 5); x.beginPath(); x.moveTo(X - 5, Y - 15); x.bezierCurveTo(X - 11, Y - 12, X - 10, Y - 2, X - 5, Y); x.quadraticCurveTo(X, Y + 2.6, X + 5, Y); x.bezierCurveTo(X + 10, Y - 2, X + 11, Y - 12, X + 5, Y - 15); x.closePath(); x.fillStyle = g; x.fill(); for (const [u, v, t] of [[-3, -8, 0.6], [1, -6, -0.5], [2.6, -9.4, 0.9]]) { x.save(); x.translate(X + u, Y + v); x.rotate(t); x.beginPath(); x.ellipse(0, 0, 2.6, 1.1, 0, 0, 7); x.fillStyle = "#5f8f6e"; x.fill(); x.restore(); } oval(X, Y - 15.4, 5.6, 2.4, lighter(c, 0.25)); oval(X, Y - 15.4, 4, 1.6, "#4a4640"); }
  };
  // ── the dojo's armoury, in the corner behind the hall ──
  const stoneWall = (x0, y0, x1, y1, h) => { const S = "#8f8d86", along = x1 - x0 > y1 - y0; box(x0, y0, x1, y1, 0, h, S, "#aeaba2"); const at = (t, z) => along ? P(x0 + (x1 - x0) * t, y1 + 0.004, z) : P(x1 + 0.004, y0 + (y1 - y0) * t, z), len = along ? x1 - x0 : y1 - y0, rows = Math.round(h / 6), n = Math.round(len / 0.5); for (let j = 0; j < rows; j++) { if (j) line([at(0, h * j / rows), at(1, h * j / rows)], "rgba(50,48,44,0.42)", 1); for (let i = 0; i < n; i++) { const t = (i + (j % 2) * 0.5) / n; if (t > 0) line([at(t, h * j / rows), at(t, h * (j + 1) / rows)], "rgba(50,48,44,0.38)", 1); } } };
  const brazier = (a, b) => { const [X, Y] = P(a, b); shadeAt(a, b, 12, 5.4, 0.3); for (const u of [-6, 0, 6]) line([[X + u * 0.6, Y - 9], [X + u, Y + (u ? 0 : 2.4)]], "#2f3034", 2.2); const g = x.createLinearGradient(X - 9, 0, X + 9, 0); g.addColorStop(0, "#7c7d82"); g.addColorStop(0.5, "#505156"); g.addColorStop(1, "#292a2e"); x.beginPath(); x.moveTo(X - 9, Y - 16); x.bezierCurveTo(X - 8, Y - 8, X + 8, Y - 8, X + 9, Y - 16); x.closePath(); x.fillStyle = g; x.fill(); oval(X, Y - 16, 9, 3.8, "#6a6b70"); oval(X, Y - 16, 7.4, 2.9, "#3a2420"); flameAt(X, Y - 15.6, 1); };
  const hay = (a, b, z) => { const c = "#b3934f"; box(a - 0.3, b - 0.22, a + 0.3, b + 0.22, z, z + 13, c, "#c4a662"); for (let i = 0; i < 26; i++) { const f = rr() < 0.6, u = rr(), q = z + 1 + rr() * 11, p = f ? P(a - 0.3 + 0.6 * u, b + 0.222, q) : P(a + 0.302, b - 0.22 + 0.44 * u, q); line([p, [p[0] + (f ? 4 : -4) * 0.9, p[1] + 1.4]], ["rgba(110,82,34,0.6)", "rgba(222,196,124,0.6)"][i % 2], 0.9); } for (const t of [-0.14, 0.14]) { line([P(a + t, b - 0.22, z + 13.2), P(a + t, b + 0.224, z + 13.2), P(a + t, b + 0.224, z)], "#6b4a2a", 1.5); } };
  const armoury = (full) => {
    const was = slide.a; slide.a = 0;
    { const c = P(3.75, -2.7); for (let i = 0; i < 170; i++) { const t = rr() * 6.283, d = Math.sqrt(rr()), [X, Y] = P(3.75 + Math.cos(t) * d * 1.02, -2.75 + Math.sin(t) * d * 1.72); oval(X, Y, 9, 4.4, ["rgba(146,120,86,0.5)", "rgba(134,108,76,0.45)", "rgba(156,130,94,0.45)"][i % 3]); } for (let i = 0; i < 26; i++) { const t = i / 26 * 6.283, [X, Y] = P(3.75 + Math.cos(t) * 1.08, -2.75 + Math.sin(t) * 1.8); blades(x, X, Y + 2, 5, 6, ["#6c8a47", "#86a65a"], "ar" + i); } }
    stoneWall(2.38, -4.85, 2.6, -0.85, 17); stoneWall(2.38, -4.85, 4.85, -4.63, 17); box(2.3, -4.93, 2.68, -4.55, 0, 23, "#8f8d86", "#aeaba2"); box(2.25, -4.98, 2.73, -4.5, 23, 27, "#9c9a92", "#bab7ae"); if (full) brazier(3.08, -4.1);
    if (full) {                                            // the rack: spears, two swords and a shield
    const W1 = "#8a5836", b0 = -3.6, b1 = -1.75, at = (v, z, d = 0) => P(2.84 + 0.2 * (1 - z / 40) + d, v, z); { const [X, Y] = P(3.0, (b0 + b1) / 2); x.save(); x.translate(X, Y); x.transform(1, -0.5, 0, 1, 0, 0); oval(0, 2, 32, 5, "rgba(30,26,18,0.3)"); x.restore(); }
    for (const v of [b0, b1]) line([P(2.74, v, 0), at(v, 38)], "#5a3825", 3.4); for (const z of [9, 31]) { line([at(b0, z, -0.03), at(b1, z, -0.03)], "#5a3825", 5); line([at(b0, z + 0.8, -0.03), at(b1, z + 0.8, -0.03)], "#a06a40", 2.6); }
    [-3.36, -3.08, -2.8].forEach((v, i) => { const p = at(v, 6, 0.05), q = at(v, 50 - i * 2, 0.05); line([p, q], "#4b2f20", 3); line([[p[0] - 0.5, p[1]], [q[0] - 0.5, q[1]]], "#a9724a", 1.5); line([[q[0], q[1] + 1], [q[0], q[1] + 4]], "#a8402f", 3.4); shape("#c3c9cd", () => { x.moveTo(q[0], q[1] - 12); x.quadraticCurveTo(q[0] + 4, q[1] - 5, q[0], q[1] + 1); x.quadraticCurveTo(q[0] - 4, q[1] - 5, q[0], q[1] - 12); }); shape("#eef1f1", () => { x.moveTo(q[0], q[1] - 12); x.quadraticCurveTo(q[0] - 4, q[1] - 5, q[0], q[1] + 1); }); });
    [-2.42, -1.98].forEach((v, i) => { const p = at(v, 5, 0.07), q = at(v, 29, 0.07), e = at(v, 41, 0.07); x.beginPath(); x.moveTo(...p); x.quadraticCurveTo(p[0] - 2.4, (p[1] + q[1]) / 2, ...q); x.strokeStyle = "#5d646e"; x.lineWidth = 4.2; x.lineCap = "round"; x.stroke(); x.strokeStyle = "#dfe4e6"; x.lineWidth = 2.2; x.stroke(); line([q, e], ["#7d2a20", "#2b3350"][i], 4.4); for (let k = 1; k < 4; k++) { const t = k / 4, X = q[0] + (e[0] - q[0]) * t, Y = q[1] + (e[1] - q[1]) * t; line([[X - 1.6, Y + 1], [X + 1.6, Y - 1]], "#e6d2a0", 0.9); } oval(q[0], q[1], 4.4, 2, "#c99a3e"); oval(e[0], e[1], 2.2, 1.6, "#c99a3e"); });
    { const [X, Y] = at(-2.2, 14, 0.14); x.save(); x.translate(X, Y); x.transform(1, -0.5, 0, 1, 0, 0); for (const [r, c] of [[10.4, "#6a6b70"], [9.6, "#a9aaac"], [8, "#7a4a2e"]]) { x.beginPath(); x.arc(0, 0, r, 0, 7); x.fillStyle = c; x.fill(); } for (const u of [-4, 0, 4]) { x.beginPath(); x.moveTo(u, -Math.sqrt(64 - u * u)); x.lineTo(u, Math.sqrt(64 - u * u)); x.strokeStyle = "rgba(40,24,16,0.5)"; x.lineWidth = 1; x.stroke(); } x.beginPath(); x.arc(0, 0, 2.6, 0, 7); x.fillStyle = "#c3c4c6"; x.fill(); x.restore(); }
    for (const v of [b0, b1]) { line([P(3.12, v, 0), at(v, 39)], "#5a3825", 4.6); line([P(3.12, v, 0.8), at(v, 39.8)], "#a06a40", 2.4); }
    fix("hay", () => { hay(2.98, -1.2, 0); hay(2.94, -1.22, 13); }); }
    fix("dummy2", () => dummy(3.8, -3.05, 1.05)); if (full) { box(4.12, -4.28, 4.56, -3.88, 0, 13, "#8a5836", "#a9724a"); for (const [u, v] of [[4.12, -3.88], [4.56, -3.88], [4.56, -4.28]]) { const p = P(u, v, 0), q = P(u, v, 13); line([p, q], "#5b5c62", 2.6); } line([P(4.12, -3.88, 13), P(4.56, -3.88, 13), P(4.56, -4.28, 13)], "#6b6c72", 2); }
    seat(4.3, -2.95, 4.58, -2.1); if (full) brazier(4.05, -1.35); lowFence(4.85, -4.6, 4.85, -3.4, 11); lowFence(3.0, -0.62, 4.5, -0.62, 11); slide.a = was;
  };
  // ── THE POND GARDEN ── a gate up from the clinic's street, two raked gardens, and a deck down over the water.
  // It grows with the town hall. It's drawn in four pieces, so people can walk through the gate.
  const cairn = (a, b, z, k, n) => { let [X, Y] = P(a, b, z); oval(X + 2, Y + 1, 9 * k, 4 * k, "rgba(60,54,42,0.3)"); for (let i = 0; i < n; i++) { const w = (8.4 - i * 1.5) * k * (i === n - 1 ? 0.8 : 1), h = (4.4 - i * 0.45) * k, c = ["#8d897e", "#9c988c", "#827f76"][i % 3], o = ((i * 5) % 3 - 1) * 0.7 * k, g = x.createRadialGradient(X + o - w * 0.4, Y - h * 1.4, 0.5, X + o, Y - h * 0.7, w * 1.1); g.addColorStop(0, lighter(c, 0.42)); g.addColorStop(0.55, c); g.addColorStop(1, darker(c, 0.4)); x.beginPath(); x.ellipse(X + o, Y - h * 0.8, w, h, 0, 0, 7); x.fillStyle = g; x.fill(); Y -= h * 1.42; } };
  // ── what stands on the far side of the pond, once the town hall is finished ──
  const mossy = (pts, key) => fix(key, () => { for (const [a, b, w] of pts) for (let i = 0; i < 90 * w; i++) { const t = rr() * 6.283, d = Math.sqrt(rr()) * w, [X, Y] = P(a + Math.cos(t) * d, b + Math.sin(t) * d); oval(X, Y, 6 + rr() * 5, 3 + rr() * 2, ["rgba(86,122,58,0.22)", "rgba(110,146,70,0.2)", "rgba(72,104,50,0.2)"][i % 3]); } });
  const rocks = (list) => list.forEach(([a, b, w, h, c = "#8d897e"]) => boulder(x, ...P(a, b), w, h, c));
  // a little paper light standing on the ground, like the ones out on the water
  const paperLight = (a, b, k = 1) => { const [X, Y] = P(a, b); oval(X + 1.5, Y + 0.6, 6.4 * k, 2.8 * k, "rgba(40,34,20,0.3)"); oval(X, Y - 0.4, 4.9 * k, 2.2 * k, "#5e3f2a"); shape("#ffe9b0", () => { x.moveTo(X - 4.4 * k, Y - 10.4 * k); x.quadraticCurveTo(X, Y - 8.6 * k, X + 4.4 * k, Y - 10.4 * k); x.lineTo(X + 3.7 * k, Y - 1); x.quadraticCurveTo(X, Y + 1, X - 3.7 * k, Y - 1); }); oval(X, Y - 10.4 * k, 4.4 * k, 1.7 * k, "#fff0c4"); line([[X - 1.4 * k, Y - 9 * k], [X - 1.2 * k, Y - 0.4]], "rgba(150,110,60,0.35)", 0.7); line([[X + 1.6 * k, Y - 9 * k], [X + 1.4 * k, Y - 0.4]], "rgba(150,110,60,0.35)", 0.7); if (keep_) keep_.push([X * sx, Y - 6, 15 * k, "255,196,116", "sign"]); };
  const wisteria = (a0, a1, b, front) => {                // in two halves, so someone can sit inside
    const d = 0.62, H = 58, n = 5, C = ["#7f6cb8", "#9a86d0", "#b9a8e4"], bay = (a1 - a0) / (n - 1), W1 = "#6b4a33";
    if (!front) { poly([P(a0 - 0.3, b - d - 0.2), P(a1 + 0.3, b - d - 0.2), P(a1 + 0.5, b + d + 0.35), P(a0 - 0.1, b + d + 0.35)], "rgba(38,44,26,0.2)", false);
    for (let i = 0; i < 7; i++) for (let j = 0; j < 2; j++) { const u = a0 + (a1 - a0) * (i + 0.5) / 7, [X, Y] = P(u, b - 0.2 + j * 0.42); oval(X, Y + 1, 11, 5.4, "rgba(60,54,42,0.35)"); oval(X, Y, 10.4, 5, ["#a9a294", "#b5ae9e", "#9d9688"][(i + j) % 3]); }
    }
    const posts = (v) => { for (let i = 0; i < n; i++) { const u = a0 + bay * i; box(u - 0.06, b + v - 0.06, u + 0.06, b + v + 0.06, 0, H, W1); } line([P(a0 - 0.3, b + v, H), P(a1 + 0.3, b + v, H)], darker(W1, 0.25), 5); };
    const tassels = (v, m, L, key) => fix(key + a0, () => { for (let i = 0; i < m; i++) { const u = a0 - 0.22 + (a1 - a0 + 0.44) * (i + 0.3 + rr() * 0.4) / m, [X, Y] = P(u, b + v, H - 2), l = L * (0.65 + rr() * 0.5); for (let k = 0; k < 34; k++) { const t = rr(), w = 4.6 * (1 - t * 0.82); oval(X + (rr() - 0.5) * 2 * w, Y + t * l, 1.5, 1.4, C[t < 0.3 ? (k % 2 ? 1 : 2) : t > 0.72 ? 0 : k % 3]); } } });
    if (!front) { posts(-d); tassels(-d + 0.05, 12, 15, "ta"); for (const t of [0.5, 2, 3.5]) paperLight(a0 + bay * t, b - 0.36, 0.95); seat(a0 + bay * 1.15, b - 0.12, a0 + bay * 1.85, b + 0.16, "#8f6442"); seat(a0 + bay * 2.15, b - 0.12, a0 + bay * 2.85, b + 0.16, "#8f6442"); tassels(0, 10, 15, "tb"); return; }
    for (const t of [0.42, 2, 3.58]) paperLight(a0 + bay * t, b + 0.3); posts(d);
    for (let i = 0; i <= 14; i++) { const u = a0 - 0.2 + (a1 - a0 + 0.4) * i / 14; line([P(u, b - d - 0.22, H + 3), P(u, b + d + 0.22, H + 3)], darker(W1, 0.1), 2.6); }
    fix("vine" + a0, () => { for (let i = 0; i < 36; i++) { const u = a0 - 0.25 + (a1 - a0 + 0.5) * rr(), v = (rr() - 0.5) * 2 * (d + 0.16), [X, Y] = P(u, b + v, H + 6); leaves(X, Y, 12, 6.4, ["#4f7a3f", "#6b9648", "#8fb465"], 26); if (i % 3 === 0) for (let k = 0; k < 9; k++) oval(X + (rr() - 0.5) * 20, Y + (rr() - 0.5) * 8, 1.6, 1.4, C[k % 3]); } });
    tassels(d + 0.18, 17, 22, "tc");
    fix("tend" + a0, () => { for (let i = 0; i < 9; i++) { const v = -d + 2 * d * (i + 0.5) / 9, [X, Y] = P(a1 + 0.3, b + v, H - 1), l = 14 + rr() * 8; for (let k = 0; k < 28; k++) { const t = rr(), w = 4 * (1 - t * 0.8); oval(X + (rr() - 0.5) * 2 * w, Y + t * l, 1.4, 1.3, darker(C[k % 3], 0.12)); } } });
  };
  const pagoda = (a, b) => {
    const w = 0.92; shadow(a - w, b - w, a + w, b + w);
    const k = block({ x0: a - w, x1: a + w, y0: b - w, y1: b + w, base: 9, floors: 3, tall: 30, upper: 23, pitch: 22, over: 0.4, shrink: 0.8, wall: "#e9dcc2", trim: "#8a3a2c", roof: "#4d6468", stone: "#aca698", gold: 0 });
    for (let i = 2; i >= 0; i--) box(a - 0.34, b + w + 0.24, a + 0.34, b + w + 0.24 + 0.16 * (i + 1), 0, 9 - (i + 1) * 2.6, "#a39c8b", "#c6bfae");
    { const f = b + w + 0.004; pane("y", f, a - 0.27, a + 0.27, 9, 33, "#6b2c22"); pane("y", f + 0.002, a - 0.22, a + 0.22, 9, 31, "#8f3d2e"); line([P(a, f + 0.006, 9), P(a, f + 0.006, 31)], "#4f1f18", 1.3); }
    const [X, Y] = P(k.cx, k.cy, k.top); line([[X, Y - 2], [X, Y - 32]], "#a5792f", 2.6); for (let i = 0; i < 5; i++) { oval(X, Y - 9 - i * 3.8, 5 - i * 0.6, 1.6, "#c99a3e"); oval(X, Y - 9.7 - i * 3.8, 4.6 - i * 0.6, 1.2, "#e2b85c"); } oval(X, Y - 32, 2, 2.6, "#e2b85c");
  };
  const bigMaple = (a, b) => {
    const [X, Y] = P(a, b), at = (u, v) => [X + u, Y + v], bark = "#5c4032"; oval(X + 6, Y + 3, 62, 24, "rgba(50,44,24,0.28)");
    for (const [p, w] of [[[[-9, 3], [-3, -10], [-4, -30]], 9], [[[8, 4], [3, -8], [0, -24]], 9], [[[0, 3], [-1, -16], [-6, -36], [-24, -62]], 13], [[[-1, -24], [16, -42], [34, -60]], 9], [[[-6, -36], [2, -58], [4, -82]], 8], [[[-14, -48], [-36, -56], [-52, -66]], 6]]) { line(p.map(q => at(...q)), darker(bark, 0.25), w); line(p.map(([u, v]) => at(u - w * 0.18, v)), bark, w * 0.55); }
    const C = ["#8a3325", "#b2492f", "#d67a45"], L = [[-56, -66, 25, 16], [50, -64, 27, 17], [-28, -76, 28, 18], [22, -80, 28, 18], [-2, -70, 26, 16], [-44, -90, 24, 16], [42, -92, 24, 16], [-12, -98, 28, 18], [18, -104, 24, 16], [-24, -112, 20, 13], [2, -118, 20, 12]];
    fix("big", () => { for (const [u, v, w, h] of L) oval(X + u, Y + v + 5, w * 1.04, h * 0.98, C[0]); for (const [u, v, w, h] of L) { oval(X + u - 1, Y + v - 1, w * 0.94, h * 0.84, C[1]); for (let i = 0; i < 120; i++) { const t = rr() * 6.283, d = Math.sqrt(rr()) * 1.06, up = Math.sin(t) * d; oval(X + u + Math.cos(t) * d * w, Y + v + up * h, 1.6 + rr() * 1.2, 1.3, up > 0.4 ? C[0] : up < -0.15 ? C[2] : C[1 + i % 2]); } } });
  };
  const mapleHill = () => {
    fix("hill", () => { const [X, Y] = P(-1.6, 7.1); oval(X + 4, Y + 10, 118, 50, "rgba(38,44,26,0.2)"); const g = x.createLinearGradient(X, Y - 44, X, Y + 46); g.addColorStop(0, "#94b468"); g.addColorStop(0.55, "#7c9c56"); g.addColorStop(1, "#5f7f45"); x.beginPath(); x.moveTo(X - 112, Y + 8); x.bezierCurveTo(X - 92, Y - 26, X - 50, Y - 40, X, Y - 40); x.bezierCurveTo(X + 52, Y - 40, X + 92, Y - 24, X + 110, Y + 8); x.bezierCurveTo(X + 88, Y + 44, X + 34, Y + 54, X, Y + 54); x.bezierCurveTo(X - 40, Y + 54, X - 92, Y + 42, X - 112, Y + 8); x.closePath(); x.fillStyle = g; x.fill();
      for (let i = 0; i < 420; i++) { const t = rr() * 6.283, d = Math.sqrt(rr()); oval(X + Math.cos(t) * d * 102, Y + 6 + Math.sin(t) * d * 42, 2 + rr() * 3, 1.2 + rr(), ["rgba(66,96,44,0.35)", "rgba(168,194,110,0.35)", "rgba(110,142,66,0.4)"][i % 3]); }
      for (let i = 0; i < 6; i++) { const u = X + 74 - i * 10, v = Y + 34 - i * 9; oval(u, v + 2, 13, 6, "rgba(40,44,28,0.4)"); oval(u, v, 12.4, 5.4, ["#a9a294", "#b5ae9e", "#9d9688"][i % 3]); }
      for (const [u, v, w, h] of [[-86, 20, 13, 14], [-68, 31, 9, 8], [92, 14, 11, 11], [30, 50, 10, 9], [-20, 53, 13, 12], [-34, 50, 8, 7]]) boulder(x, X + u, Y + v, w, h, "#8d897e");
      for (const [u, v] of [[-52, -8], [48, -12], [-94, 6], [64, 30]]) leaves(X + u, Y + v, 13, 7, ["#3f6236", "#5f8a48", "#86a95c"], 60);
      for (let i = 0; i < 60; i++) oval(X - 10 + (rr() + rr() - 1) * 84, Y - 6 + (rr() + rr() - 1) * 30, 1.9, 1.1, ["#c4583a", "#d9824c", "#a8402f"][i % 3]); });
  };
  // k: which piece. The ground is laid first, then what stands on it. The trees are the map's own, so they sway.
  // ── the bathhouse's quiet corner ──
  const gravel = (X, Y, rx, ry, c = ["#c9c2b0", "#b3ab98", "#a29a87", "#d8d2c2"]) => { oval(X, Y, rx, ry, "#b1a994"); for (let i = 0; i < rx * ry * 0.22; i++) { const t = rr() * 6.283, d = Math.sqrt(rr()); oval(X + Math.cos(t) * d * (rx - 1), Y + Math.sin(t) * d * (ry - 0.8), 1.5 + rr(), 1 + rr() * 0.5, c[i % 4]); } };
  const corner = () => {
    const W1 = "#8a5836", [X, Y] = P(0, 0);
      gravel(X, Y + 3, 58, 27); const q = 1.05, H = 58; shadeAt(0, 0.1, 44, 17, 0.2); for (const s of [-1, 1]) { line([P(s * q, -0.55, 0), P(s * q, 0, H)], "#5a3a26", 4.6); } line([P(-q - 0.16, 0, H + 1), P(q + 0.16, 0, H + 1)], "#4b2f20", 6.4); line([P(-q - 0.16, 0, H + 2.4), P(q + 0.16, 0, H + 2.4)], W1, 3); for (const u of [-0.68, 0.68]) for (const v of [-0.22, 0.2]) line([P(u, 0, H), P(u, v, 14)], "#a8946a", 1.6);
      box(-0.76, -0.26, 0.76, 0.24, 11, 14, W1, "#b27c50"); pane("y", -0.24, -0.76, 0.76, 14, 28, "#8a5836"); for (let i = 1; i < 9; i++) line([P(-0.76 + i * 0.17, -0.235, 14), P(-0.76 + i * 0.17, -0.235, 28)], "#5a3a26", 1.1); cushion(-0.46, 0, 14, 0.2, "#3f7f86"); cushion(0, 0, 14, 0.2, "#d99aae"); cushion(0.46, 0, 14, 0.2, "#3f7f86"); for (const s of [-1, 1]) line([P(s * q, 0.55, 0), P(s * q, 0, H)], "#7a4c30", 4.6); fix("v", () => { for (let i = 0; i < 26; i++) { const [U, V] = P(-q - 0.1 + rr() * 2 * q + 0.1, 0, H + 4); leaves(U, V, 8, 4.4, GREEN, 14); if (i % 2) for (let j = 0; j < 5; j++) oval(U + (rr() - 0.5) * 14, V + (rr() - 0.5) * 7, 1.8, 1.6, ["#f6efe2", "#f3b3c6"][j % 2]); } }); bushy(-1.55, 0.4, 0.8, true); bushy(1.5, 0.75, 0.75); paperLight(-0.75, 1.05); paperLight(0.95, 1.1);
  };
  const farSide = (k, k2) => {
    slide.a = 1.25; slide.b = -5;                           // nearer the middle of the picture; the map puts it back
    const tree = (kind, a, b, s) => { const [X, Y] = P(a, b); if (k2 === 1 && x.trees) x.trees.push([X * sx, Y, s, kind, a + b]); }, ground = k2 === 1, things = !ground;
    if (k === 1) {                                          // a grove of the best trees in the village
      if (ground) mossy([[-3.9, 2.2, 1.0], [-3.9, 4.2, 1.1], [-3.3, 6.2, 1.4], [-1.4, 7.3, 1.5], [0.7, 7.9, 1.4], [2.7, 8.2, 1.3], [-0.6, 8.9, 1.2]], "moss");
      if (things) { rocks([[-3.3, 3.2, 10, 10], [-3.1, 3.6, 6, 5], [-2.5, 5.7, 12, 11], [-2.1, 6.0, 7, 6]]); fix("u1", () => bushy(-3.4, 4.9, 0.8)); stoneLamp(-0.2, 6.6); fix("u2", () => bushy(0.5, 6.8, 0.8)); rocks([[1.5, 7.0, 10, 9], [1.9, 7.1, 6, 5]]); fix("u3", () => bushy(3.2, 7.3, 0.8)); }
      for (const t of [["tree-1", -4.4, 1.6, 1.3], ["maple", -4.4, 3.7, 1.4], ["tree-4", -4.4, 5.6, 1.45], ["tree-2", -3.0, 6.9, 1.4], ["maple-gold", -4.4, 7.7, 1.45], ["maple", -1.1, 7.5, 1.45], ["tree-1", -2.4, 8.9, 1.4], ["tree-4", 0.8, 8.0, 1.4], ["tree-4", -0.3, 9.6, 1.45], ["tree-2", 2.6, 8.4, 1.35], ["maple-gold", 1.7, 9.9, 1.4], ["tree-1", 4.2, 8.7, 1.35]]) tree(...t);
    }
    if (k === 2) {                                          // two wisteria walks end to end, with paper lights set along the path
      if (ground) { mossy([[-4.4, 7.0, 0.9], [-2.6, 7.4, 1.2], [0, 7.3, 1.0], [2.6, 7.4, 1.2], [4.6, 7.2, 0.8]], "moss"); fix("step", () => [[-0.42, 6.85], [0.02, 6.7], [0.42, 6.95], [-0.5, 7.25], [0.3, 7.38]].forEach(([a, b], i) => { const [X, Y] = P(a, b); oval(X, Y + 1, 9.4, 4.8, "rgba(60,54,42,0.35)"); oval(X, Y, 8.8, 4.4, ["#a9a294", "#b5ae9e", "#9d9688"][i % 3]); })); }
      else { wisteria(-4.8, -0.86, 7.0, k2 === 3); if (k2 === 3) andon(-0.12, 7.5); wisteria(0.86, 4.8, 7.0, k2 === 3); }
      for (const t of [["tree-1", -4.4, 2.2, 1.3], ["tree-4", -4.5, 4.4, 1.4], ["tree-4", -1.6, 10.6, 1.4], ["tree-2", 1.3, 10.9, 1.3]]) tree(...t);
    }
    if (k === 3) { if (ground) mossy([[-2.9, 6.6, 1.7], [-4.0, 3.2, 1.0], [1.2, 7.8, 1.3]], "moss"); else { pagoda(-2.8, 6.5); rocks([[-1.0, 6.6, 11, 10], [-0.7, 7.0, 7, 6], [2.0, 7.2, 9, 8]]); fix("u1", () => bushy(-0.6, 7.6, 0.9)); stoneLamp(-3.6, 8.5); stoneLamp(-2.0, 8.5); } for (const t of [["tree-1", -4.4, 1.8, 1.35], ["maple", -4.5, 3.9, 1.4], ["maple", 1.5, 8.0, 1.35], ["tree-1", 3.3, 8.3, 1.35], ["tree-4", 0.2, 10.4, 1.35]]) tree(...t); }
    if (k === 4) { if (ground) mapleHill(); else { bigMaple(-2.0, 6.6); stoneLamp(-0.1, 6.9); } for (const t of [["tree-1", -4.4, 2.4, 1.35], ["tree-4", 4.6, 8.4, 1.3], ["tree-1", 3.0, 8.6, 1.3]]) tree(...t); }
  };
  const gardenPart = (n, g) => {
    if (n > 4) return farSide(2, n - 4);
    const T = 9, S = "#a9a291", TR = "#5a3a28", TILE = "#5d6672", up = (a, b) => [a - T / 32, b - T / 32];
    if (n === 1) {
      const wide = g >= 3, A = wide ? 4.6 : 1.14, b0 = -4.4, b1 = -1.3;      // a causeway first, then the whole bank
      // steps up from the street, behind the bank
      for (let i = 2; i >= 0; i--) box(-0.78, b0 - 0.19 * (i + 1), 0.78, b0 - 0.19 * i, 0, T - 2.4 - i * 2.6, "#a39c8b", "#c6bfae");
      poly([P(-A, b1), P(A, b1), P(A + 0.25, b1 + 0.2), P(-A + 0.2, b1 + 0.2)], "rgba(38,44,26,0.2)", false);
      box(-A, b0, A, b1, 0, T, S, "#8fad66"); line([P(-A, b1 + 0.002, 4.6), P(A, b1 + 0.002, 4.6), P(A + 0.002, b0, 4.6)], "rgba(60,56,46,0.3)", 0.9);
      for (let i = 0; i < 22; i++) if (Math.abs(-4.4 + i * 0.42) < A) line([P(-4.4 + i * 0.42, b1 + 0.002, i % 2 ? 0 : 4.6), P(-4.4 + i * 0.42, b1 + 0.002, i % 2 ? 4.6 : T)], "rgba(60,56,46,0.28)", 0.8); for (let i = 0; i < 7; i++) line([P(A + 0.002, b0 + 0.2 + i * 0.42, i % 2 ? 0 : 4.6), P(A + 0.002, b0 + 0.2 + i * 0.42, i % 2 ? 4.6 : T)], "rgba(60,56,46,0.28)", 0.8);
      // turf on top, with a coping of stone round it
      fix("turf", () => { for (let i = 0; i < (wide ? 420 : 110); i++) { const [X, Y] = P(-A + 0.2 + rr() * (2 * A - 0.4), b0 + 0.18 + rr() * (b1 - b0 - 0.36), T); oval(X, Y, 1.6 + rr() * 2, 0.9 + rr() * 0.5, ["rgba(122,156,80,0.5)", "rgba(166,194,112,0.45)", "rgba(138,170,92,0.5)"][i % 3]); } });
      for (const q of [[-A, b1 - 0.12, A, b1], [A - 0.12, b0, A, b1], [-A, b0, -A + 0.12, b1], [-A, b0, -0.78, b0 + 0.12], [0.78, b0, A, b0 + 0.12]]) flat(...q, T + 0.1, "#b9b2a2", "#8f897a");
      // the way in
      fix("flags", () => { for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { const u = -0.75 + j * 0.5, v = b0 + 0.05 + i * 0.505; flat(u + 0.02, v, u + 0.47, v + 0.465, T + 0.2, ["#a59c88", "#b0a793", "#9c9380", "#aaa18d"][Math.floor(rr() * 4)], "#7d7564"); } });
      // the raked gardens
      for (const s of [1, -1]) { if (g < 4) continue;
        const a0 = s < 0 ? -4.3 : 1.2, a1 = s < 0 ? -1.2 : 4.3, c0 = -3.5, c1 = -1.68; box(a0 - 0.12, c0 - 0.12, a1 + 0.12, c1 + 0.12, T, T + 2.6, "#8f897a", "#c0b9a8"); const z = T + 2.8, t = (u, v) => P(u, v, z), q = [t(a0, c0), t(a1, c0), t(a1, c1), t(a0, c1)], m = (a0 + a1) / 2; poly(q, "#c9c2b2", "#8f897c");
        const stones = [[m + 0.55 * s, c0 + 0.85, 1.15, 5], [m - 0.75 * s, c0 + 0.6, 0.85, 4], [m - 0.5 * s, c0 + 1.3, 0.7, 3]];
        clip(q, () => { for (let u = a0 + 0.06; u < a1; u += 0.11) { const w = Array.from({ length: 15 }, (_, i) => t(u + Math.sin(i * 0.9 + s) * 0.05, c0 + (c1 - c0) * i / 14)); line(w, "rgba(138,130,112,0.75)", 1); line(w.map(([X, Y]) => [X, Y + 1]), "rgba(244,240,230,0.6)", 0.8); } for (const [u, v, k] of stones) { const [X, Y] = t(u, v); oval(X, Y, 23 * k, 11.5 * k, "#c9c2b2"); for (let i = 5; i > 0; i--) { x.beginPath(); x.ellipse(X, Y, (7 + i * 3.1) * k, (3.5 + i * 1.55) * k, 0, 0, 7); x.strokeStyle = i % 2 ? "rgba(138,130,112,0.8)" : "rgba(246,242,232,0.8)"; x.lineWidth = 1; x.stroke(); } } });
        stones.sort((p, w) => p[0] + p[1] - w[0] - w[1]).forEach(([u, v, k, h]) => cairn(u, v, z, k, h));
      }
      // flowers planted along the foot of the bank
      if (g >= 3) for (const s of [-1, 1]) fix("bed" + s, () => { const p0 = s < 0 ? -A : 1.0, p1 = s < 0 ? -1.0 : A; box(p0, b1, p1, b1 + 0.4, 0, 4, S, "#5a4630"); box(p0, b1 + 0.32, p1, b1 + 0.42, 0, 5, "#b3ab98", "#cbc4b3"); for (let i = 0; i < 7; i++) { const v = p0 + 0.3 + i * (p1 - p0 - 0.6) / 6, [X, Y] = P(v, b1 + 0.18, 4), k = 0.46 + rr() * 0.12; x.save(); x.translate(X, Y); oval(0, -5 * k, 12 * k, 8 * k, "#3f6236"); leaves(0, -7 * k, 12.6 * k, 9 * k, GREEN, 70); if (i % 3 === 1) for (let j = 0; j < 12; j++) { const t = rr() * 6.283, e = Math.sqrt(rr()); oval(Math.cos(t) * e * 10 * k, -8 * k + Math.sin(t) * e * 7 * k, 1.9, 1.6, ["#e88aa8", "#f3b3c6"][j % 2]); } x.restore(); } });
      // the deck over the water
      { const x0 = -0.72, x1 = 0.72, y0 = b1 - 0.02, y1 = 0.3, W1 = "#8a5836"; pane("x", x1 - 0.05, y0, y1, 0, T - 3, "#2e2019", false); for (const v of [-0.7, -0.2, 0.2]) box(x1 - 0.1, v, x1, v + 0.09, 0, T - 2, "#6b4128"); box(x0, y0, x1, y1, T - 3, T, W1, "#a9724a"); for (let v = y0 + 0.14; v < y1; v += 0.14) line([P(x0, v, T + 0.1), P(x1, v, T + 0.1)], "rgba(80,44,24,0.34)", 0.9); for (const u of [x0 + 0.04, x1 - 0.04]) { for (const v of [y0 + 0.05, (y0 + y1) / 2, y1 - 0.05]) box(u - 0.04, v - 0.04, u + 0.04, v + 0.04, T, T + 11, "#a8402f", "#c4543f"); for (const q of [5, 10]) line([P(u, y0 + 0.05, T + q), P(u, y1 - 0.05, T + q)], q > 6 ? "#c2432f" : "#96362b", q > 6 ? 2.6 : 1.6); } }
      return;
    }
    const w = -4.15;
    if (n === 3) {
      for (const s of [-1, 1]) { const v = s * 1.0; box(v - 0.16, w - 0.16, v + 0.16, w + 0.16, T, T + 4, "#99948a"); box(v - 0.1, w - 0.1, v + 0.1, w + 0.1, T + 4, T + 54, "#6b4128"); line([P(v - 0.09, w + 0.102, T + 5), P(v - 0.09, w + 0.102, T + 53)], "rgba(196,140,96,0.5)", 1); } for (const [z, h] of [[44, 3], [51, 4.6]]) box(-1.26, w - 0.06, 1.26, w + 0.06, T + z, T + z + h, "#6b4128", "#8a5836"); pane("y", w + 0.062, -0.24, 0.24, T + 45.4, T + 52.6, "#3a2a22", false); pane("y", w + 0.064, -0.2, 0.2, T + 46.4, T + 51.6, "#a08a56", false);
      roof([-1.55, w - 0.47, 1.55, w + 0.47], [-1.55, w, 1.55, w], T + 55, 13, TILE, { trim: TR, wall: "#e6dcc6", gable: "x", lift: 0 }); if (g >= 3) for (const s of [-1, 1]) andon(...up(s * 1.02, w + 0.38)); return;
    }
    const s = n === 2 ? -1 : 1, b0 = s < 0 ? -4.55 : 1.16, b1 = s < 0 ? -1.16 : 4.55, m = 5, d = (b1 - b0) / m; box(b0, w - 0.05, b1, w + 0.05, T, T + 3, "#7a5238"); for (let i = 0; i < m; i++) { const p = b0 + i * d, q = p + d; pane("y", w + 0.04, p, q, T + 3, T + 14, "#e4dccb", false); line([P(p, w + 0.042, T + 8.5), P(q, w + 0.042, T + 8.5)], "#7a5238", 1); for (const t of [0.33, 0.67]) line([P(p + d * t, w + 0.042, T + 3), P(p + d * t, w + 0.042, T + 14)], "#7a5238", 0.9); } for (let i = 0; i <= m; i++) { const p = b0 + i * d; box(p - 0.05, w - 0.06, p + 0.05, w + 0.07, T, T + 14.6, "#5a3a28"); }
    roof([b0 - 0.1, w - 0.19, b1 + 0.1, w + 0.19], [b0 - 0.1, w, b1 + 0.1, w], T + 14.5, 4, TILE, { trim: TR, wall: "#e6dcc6", gable: "x", lift: 0 });
  };
  const restPavilion = (a, b) => {
    const w = 0.98, d = 0.8, W1 = "#8a5836", H = 62; shadeAt(a + 0.1, b + 0.1, 62, 30, 0.24); box(a - w - 0.12, b - d - 0.12, a + w + 0.12, b + d + 0.12, 0, 3, "#a8a396"); box(a - w, b - d, a + w, b + d, 3, 7, "#8a5f3f", "#b98d62");
    for (let v = b - d + 0.16; v < b + d; v += 0.16) line([P(a - w + 0.03, v, 7.1), P(a + w - 0.03, v, 7.1)], "rgba(80,44,24,0.35)", 0.8);
    box(a - 0.4, b + d + 0.12, a + 0.4, b + d + 0.38, 0, 3.4, "#a8a396");
    const post = (u, v) => box(a + u * (w - 0.06) - 0.05, b + v * (d - 0.06) - 0.05, a + u * (w - 0.06) + 0.05, b + v * (d - 0.06) + 0.05, 7, H, W1);
    post(-1, -1);
    // lattice backs behind the benches
    for (const z of [18, 27]) { line([P(a - w + 0.06, b - d + 0.06, z), P(a + w - 0.06, b - d + 0.06, z)], "#6b4128", 2.4); line([P(a - w + 0.06, b - d + 0.06, z), P(a - w + 0.06, b + d - 0.06, z)], "#6b4128", 2.4); }
    for (let i = 1; i < 11; i++) { const t = i / 11; line([P(a - w + 0.06 + t * (2 * w - 0.12), b - d + 0.06, 8), P(a - w + 0.06 + t * (2 * w - 0.12), b - d + 0.06, 27)], "#8a5836", 1.3); if (i < 9) line([P(a - w + 0.06, b - d + 0.06 + i / 9 * (2 * d - 0.12), 8), P(a - w + 0.06, b - d + 0.06 + i / 9 * (2 * d - 0.12), 27)], "#8a5836", 1.3); }
    box(a - w + 0.14, b - d + 0.14, a + w - 0.14, b - d + 0.52, 7, 14, "#6f452c", "#a9724a"); box(a - w + 0.14, b - d + 0.52, a - w + 0.52, b + d - 0.2, 7, 14, "#6f452c", "#a9724a");
    for (const u of [-0.22, 0.24, 0.66]) cushion(a + u, b - d + 0.33, 14, 0.17, "#4a8f70"); for (const v of [0.02, 0.4]) cushion(a - w + 0.33, b + v, 14, 0.17, "#4a8f70");
    lowTable(a + 0.22, b + 0.2, 7, 0.28, 0.22, 7); teapot(a + 0.16, b + 0.18, 15); { const [X, Y] = P(a + 0.38, b + 0.26, 15); x.fillStyle = "#86a69c"; x.fillRect(X - 2.2, Y - 3, 4.4, 2.6); oval(X, Y - 0.6, 2.2, 1.1, "#6f8f86"); oval(X, Y - 3, 2.2, 1.1, "#a9c4ba"); }
    post(1, -1); post(-1, 1); post(1, 1); for (const [p, q] of [[[-1, 1], [1, 1]], [[1, -1], [1, 1]]]) line([P(a + p[0] * (w - 0.02), b + p[1] * (d - 0.02), H - 6), P(a + q[0] * (w - 0.02), b + q[1] * (d - 0.02), H - 6)], "#6b4128", 3);
    const E = [a - w - 0.24, b - d - 0.24, a + w + 0.24, b + d + 0.24], k = w - d; const [X, Y] = P(a, b, H + 27); roof(E, [a - k * 0.5 - 0.03, b - 0.06, a + k * 0.5 + 0.03, b + 0.06], H, 27, L.roof, { trim: "#6b4128", lift: 6 }); oval(X, Y - 0.5, 6, 3.2, "#3f6650"); oval(X, Y - 3, 4.4, 2.6, "#7fae92"); oval(X, Y - 7, 3.2, 3.6, "#5f9474"); oval(X - 1, Y - 8, 1.1, 1.4, "#a9cdb6");
  };
  // a cherry tree of the yard's own: the map draws it, so it sways and keeps its colour at night
  const yardTree = (a, b, k) => { const [X, Y] = P(a, b); if (x.trees) x.trees.push([X * sx, Y, k]); };
  const lampCol = id === "ramen" ? "#dc4532" : "#f2c25a";
  const shadow = (x0, y0, x1, y1) => { for (const [d, c] of [[0.62, 0.09], [0.46, 0.1], [0.32, 0.13]]) { x.beginPath(); [P(x0 - 0.2, y0), P(x1 + 0.2, y0 - 0.12), P(x1 + 0.2 + d * 0.7, y0 - 0.12 + d * 0.45), P(x1 + 0.2 + d * 0.7, y1 + 0.24 + d * 0.55), P(x0 - 0.2 + d * 0.3, y1 + 0.24 + d * 0.55), P(x0 - 0.2, y1 + 0.24)].forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); x.closePath(); x.fillStyle = `rgba(38,48,24,${c})`; x.fill(); } };

  if (id === "garden") { gardenPart(lv % 10, Math.floor(lv / 10)); x.restore(); return; }

  // ── the walk from the street to the steps ──
  { flat(-0.52, F + 0.2, 0.52, 2.2, 0, old ? "#8f8c84" : "#a5a198"); for (let i = 0; i < 5; i++) for (const k of [0, 1]) flat(k ? 0.02 : -0.48, F + 0.24 + i * 0.4, k ? 0.48 : -0.02, F + 0.6 + i * 0.4, 0, old ? ((i + k) % 2 ? "#9c9990" : "#a7a49a") : (i + k) % 2 ? "#b9b4a8" : "#c6c1b4", false); }

  // the clinic's green cross, in its gable until it earns the big one
  const crossSign = (k) => { const q = 11, [X, Y] = P(k.cx + 0.0, k.y1 + 0.3, k.top - 31); x.save(); x.translate(X, Y); x.transform(1, 0.5, 0, 1, 0, 0); x.beginPath(); x.arc(0, 0, q + 2.4, 0, 7); x.fillStyle = "#355a46"; x.fill(); x.beginPath(); x.arc(0, 0, q, 0, 7); x.fillStyle = "#4a9c74"; x.fill(); crest(x, id, q); x.restore(); };
  // what every place has in its yard from the day it's put right, and keeps
  const firstThings = () => {
    if (id === "hall") seat(1.9, 3.9, 3.0, 4.2);
    if (id === "ramen") chalkboard(1.02, 3.55);
    if (id === "inn") seat(0.8, 1.5, 1.7, 1.8);
    if (id === "clinic" && lv >= 2) { fix("bed1", () => planter(-2.2, 1.45, -0.8, 1.95, ["#b39ae0", "#f0e6f6"])); fix("bed2", () => planter(-2.3, 2.1, -0.95, 2.5, ["#f0b545", "#ffffff"])); }
    if (id === "dojo") fix("post1", () => trainingPost(-1.5, 2.15));
    if (id === "library") fix("cart", () => bookCart(1.25, 1.65));
  };
  if (lv < 2) {
    // ── LEVELS 0 AND 1: THE SAME BUILDING ── first derelict, then put right
    const [W, D, off, set] = FOOT[id], F1 = F - set, x0 = off - W, x1 = off + W, B = F1 - D;
    const g = { ramen: "x", bath: "x", clinic: "y", library: "y" }[id], fy = g === "y" ? "x" : "y", age = (c, k0, k1, to) => mixHex(c, to, old ? k0 : k1); let o;
    shadow(x0, B, x1, F1);
    fix("walls", () => { o = block({ x0, x1, y0: B, y1: F1, door: true, plain: id === "clinic", stone: id === "hall" ? "#b3aea1" : undefined, wall: age(L.wall, 0.5, 0.06, "#8d846c"), trim: age(L.trim, 0.45, 0, "#5e5445"), roof: age(L.roof, 0.36, 0.1, "#6f675a"), gable: g, pitch: { hall: 34, ramen: 30, inn: 34, clinic: 44, dojo: 50, library: 46, bath: 36 }[id], over: { hall: 0.32, ramen: 0.36, inn: 0.32, clinic: 0.26, dojo: 0.44, library: 0.24, bath: 0.32 }[id], tall: { hall: 42, ramen: 44, inn: 40, clinic: 44, dojo: 43, library: 46, bath: 42 }[id], after: old ? (k, z, z1) => {
      // stains, and boards nailed squarely across each window
      mould(on("y", F1, x0, x1, z, z1), 3); mould(on("x", x1, B, F1, z, z1), 3);
      for (const s of [-1, 1]) { const e = s < 0 ? x0 : x1, c = (s * 0.44 + e) / 2 + s * 0.03, h = Math.min(0.8, Math.abs(e) - 0.44 - 0.24) / 2 + 0.075; plank("y", F1, c - h, c + h, z + 13, z + 13); plank("y", F1, c - h, c + h, s < 0 ? z + 25 : z + 22, s < 0 ? z + 22 : z + 25); }
      const m = Math.max(1, Math.round(D / 1.05)); for (let i = 0; i < m; i++) { const c = B + D * (i + 0.5) / m, h = D / m * 0.34 + 0.075; plank("x", x1, c - h, c + h, i % 2 ? z + 14 : z + 12, i % 2 ? z + 12 : z + 14); plank("x", x1, c - h, c + h, z + 23, z + 23); }
    } : null }); });
    if (old) { hole(o.R, fy, 0.34, 0.42, 0.13, 0.26); hole(o.R, fy, 0.76, 0.6, 0.08, 0.17); if (!g) hole(o.R, "x", 0.55, 0.4, 0.12, 0.2); }
    if (id === "clinic") crossSign(o); else badge(base + { hall: 41, ramen: 50, inn: 42, clinic: 38, dojo: 45, library: 45, bath: 38 }[id], F1 + (id === "dojo" ? 0.6 : 0.42));
    if (id === "hall") fix("news", () => newsBoard(3.2, 2.0, 0.85));
    if (!old) firstThings();
    x.restore(); return;
  }

  // ── what each trade keeps in its yard ──
  // a round post or trunk, lit from the left
  function cyl(X, Y, r, h, c) { const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, lighter(c, 0.16)); g.addColorStop(0.35, c); g.addColorStop(1, darker(c, 0.5)); x.fillStyle = g; x.beginPath(); x.moveTo(X - r, Y - h); x.lineTo(X - r, Y); x.ellipse(X, Y, r, r * 0.48, 0, Math.PI, 0, true); x.lineTo(X + r, Y - h); x.fill(); oval(X, Y - h, r, r * 0.48, lighter(c, 0.26)); }
  // a wooden training dummy: a turned trunk with pegs for arms and a bent leg
  function dummy(a, b, s = 1) {
    const [X, Y] = P(a, b), c = "#9a6a42", peg = (x0, y0, x1, y1, w) => { line([[X + x0 * s, Y + y0 * s], [X + x1 * s, Y + y1 * s]], darker(c, 0.42), w * s + 1.4); line([[X + x0 * s, Y + y0 * s], [X + x1 * s, Y + y1 * s]], c, w * s); line([[X + x0 * s, Y + (y0 - w * 0.24) * s], [X + x1 * s, Y + (y1 - w * 0.24) * s]], lighter(c, 0.26), w * 0.28 * s); oval(X + x1 * s, Y + y1 * s, w * 0.42 * s, w * 0.42 * s, lighter(c, 0.36)); };
    oval(X + 5, Y + 1, 15 * s, 5.5 * s, "rgba(40,34,20,0.32)");
    { const w = 0.24 * s; box(a - w, b - w, a + w, b + w, 0, 5 * s, "#8f8b80", "#b3ada0"); }
    peg(5, -30, 15, -33, 3.6); cyl(X, Y - 5 * s, 6.2 * s, 41 * s, c);
    for (let i = 0; i < 6; i++) { const q = (rr() - 0.5) * 10 * s; line([[X + q, Y - (6 + rr() * 8) * s], [X + q + (rr() - 0.5), Y - (24 + rr() * 17) * s]], "rgba(66,38,20,0.35)", 0.7); }
    for (const h of [12, 39]) { x.beginPath(); x.ellipse(X, Y - h * s, 6.5 * s, 3.1 * s, 0, 0, Math.PI); x.strokeStyle = "#4a3526"; x.lineWidth = 2.2 * s; x.stroke(); }
    oval(X, Y - 46 * s, 3.4 * s, 1.6 * s, "#a97e54"); peg(-3, -32, -17, -27, 3.8); peg(1, -30, 7, -21, 3.8); peg(-1, -22, -12, -15, 3.6);
  }
  // a striking post: a plank set in the ground, padded with coiled rope
  function trainingPost(a, b, s = 1) {
    const [X, Y] = P(a, b); oval(X + 4, Y + 1, 10 * s, 4 * s, "rgba(40,34,20,0.32)"); cyl(X, Y, 4.6 * s, 38 * s, "#8a5f3d");
    for (let i = 0; i < 8; i++) { const y = Y - (17 + i * 2.3) * s, g = x.createLinearGradient(X - 7, 0, X + 7, 0); g.addColorStop(0, "#c4b698"); g.addColorStop(0.5, "#a39272"); g.addColorStop(1, "#6e5b39"); x.beginPath(); x.ellipse(X, y, 6.2 * s, 2.9 * s, 0, 0, Math.PI); x.strokeStyle = g; x.lineWidth = 2.5 * s; x.stroke(); } for (let i = 0; i < 7; i++) { x.beginPath(); x.ellipse(X, Y - (18.2 + i * 2.3) * s, 6.2 * s, 2.9 * s, 0, 0.2, 2.9); x.strokeStyle = "rgba(70,50,26,0.5)"; x.lineWidth = 0.6; x.stroke(); }
    boulder(x, X - 6 * s, Y + 3, 4 * s, 4 * s, "#8f8b80"); boulder(x, X + 6 * s, Y + 2, 4.4 * s, 4.4 * s, "#85827a");
  }
  // a raised wooden floor with a mat, corner posts and rope: the sparring ring
  function ring(x0, y0, x1, y1) {
    box(x0, y0, x1, y1, 0, 9, "#7d5638", "#a87c52"); for (let a = x0 + 0.14; a < x1; a += 0.14) line([P(a, y1, 0), P(a, y1, 9)], "rgba(46,28,18,0.4)", 0.8); for (let b = y0 + 0.14; b < y1; b += 0.14) line([P(x1, b, 0), P(x1, b, 9)], "rgba(46,28,18,0.4)", 0.8);
    flat(x0 + 0.13, y0 + 0.13, x1 - 0.13, y1 - 0.13, 9.6, "#8d8566"); flat(x0 + 0.13, y0 + 0.13, x1 - 0.13, y1 - 0.13, 9.8, "#a19877", "#5d6b45"); const mx = (x0 + x1) / 2, my = (y0 + y1) / 2; line([P(mx, y0 + 0.13, 10), P(mx, y1 - 0.13, 10)], "#6d7850", 1.4); line([P(x0 + 0.13, my, 10), P(x1 - 0.13, my, 10)], "#6d7850", 1.4); { const [X, Y] = P(mx, my, 10); x.beginPath(); x.ellipse(X, Y, 15, 7.5, 0, 0, 7); x.strokeStyle = "#a83e2e"; x.lineWidth = 1.8; x.stroke(); }
    const c = [[x0 + 0.06, y0 + 0.06], [x1 - 0.06, y0 + 0.06], [x0 + 0.06, y1 - 0.06], [x1 - 0.06, y1 - 0.06]], sag = (p, q, z) => { const u = P(...p, z), v = P(...q, z); x.beginPath(); x.moveTo(...u); x.quadraticCurveTo((u[0] + v[0]) / 2, (u[1] + v[1]) / 2 + 4, ...v); x.strokeStyle = "#cdbf9c"; x.lineWidth = 1.5; x.stroke(); };
    sag(c[0], c[1], 23); sag(c[0], c[2], 23); for (const q of c) { const [X, Y] = P(...q, 9); cyl(X, Y, 2.3, 18, "#a83e2e"); } sag(c[2], c[3], 23); sag(c[1], c[3], 23);
  }
  function noticeBoard(a, b) { const p = P(a - 0.4, b), q = P(a + 0.4, b); for (const u of [p, q]) cyl(u[0], u[1], 1.9, 33, "#6d4a30"); poly([[p[0], p[1] - 11], [q[0], q[1] - 11], [q[0], q[1] - 29], [p[0], p[1] - 29]], "#8f6844"); for (const [t, h, w, k, c] of [[0.08, 13, 0.24, 12, "#f0e8d2"], [0.38, 16, 0.2, 9, "#e6d9b8"], [0.64, 12.5, 0.27, 13, "#f4eedd"]]) { const f = (u, z) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u - z]; poly([f(t, h), f(t + w, h), f(t + w, h + k), f(t, h + k)], c, "#6d5a44"); for (let i = 0; i < 3; i++) line([f(t + 0.04, h + k - 3 - i * 2.8), f(t + w - 0.05, h + k - 3 - i * 2.8)], "rgba(60,50,44,0.6)", 0.8); }
    poly([P(a - 0.55, b + 0.16, 31), P(a + 0.55, b + 0.16, 31), P(a + 0.5, b, 38), P(a - 0.5, b, 38)], L.roof); line([P(a - 0.52, b, 38), P(a + 0.52, b, 38)], darker(L.roof, 0.3), 3); }
  // books, spines out, along a shelf on a front-facing board
  function books(a0, a1, b, z, h) { let a = a0; while (a < a1 - 0.03) { const w = 0.045 + rr() * 0.035, k = h * (0.68 + rr() * 0.3); if (rr() > 0.08) { pane("y", b, a, Math.min(a1, a + w), z, z + k, ["#a8483a", "#4d7565", "#b98a43", "#ded0ae", "#4f679f", "#77507a", "#6b4632"][Math.floor(rr() * 7)], false); } a += w + 0.008; } }
  function bookCart(a, b) { const w = 0.5; for (const k of [-1, 1]) { const [X, Y] = P(a + k * 0.34, b + 0.16, 5); oval(X, Y, 4.6, 5.4, "#3c2a20"); oval(X, Y, 2.2, 2.6, "#8a6444"); } box(a - w, b - 0.14, a + w, b + 0.14, 7, 10, "#7d5638"); pane("y", b, a - w, a + w, 10, 26, "#4e3626"); books(a - w + 0.05, a + w - 0.05, b + 0.12, 10, 9); line([P(a - w, b + 0.14, 19), P(a + w, b + 0.14, 19)], "#8a6040", 2); books(a - w + 0.05, a + w - 0.05, b + 0.12, 20, 8); for (const k of [-1, 1]) line([P(a + k * w, b + 0.14, 8), P(a + k * w, b + 0.14, 29)], "#7d5638", 2.6); line([P(a - w, b + 0.14, 29), P(a + w, b + 0.14, 29)], "#8a6040", 2.6); }
  // an open-air bookstall under an awning
  function bookStall(a0, a1, b) { box(a0, b - 0.3, a1, b, 0, 40, "#5d4230"); for (const z of [3, 15, 27]) { pane("y", b + 0.01, a0 + 0.05, a1 - 0.05, z, z + 10.5, "#33241b", false); books(a0 + 0.07, a1 - 0.07, b + 0.02, z, 10); } box(a0 + 0.05, b + 0.14, a1 - 0.05, b + 0.46, 0, 11, "#7d5638", "#a07650"); for (let i = 0; i < 5; i++) { const a = a0 + 0.15 + i * (a1 - a0 - 0.3) / 5; box(a, b + 0.2, a + 0.13, b + 0.38, 11, 13 + (i * 7) % 4, ["#a8483a", "#4f679f", "#b98a43", "#4d7565", "#77507a"][i]); } const n = 8; for (let i = 0; i < n; i++) { const u = a0 - 0.08 + (a1 - a0 + 0.16) * i / n, v = a0 - 0.08 + (a1 - a0 + 0.16) * (i + 1) / n; poly([P(u, b - 0.05, 47), P(v, b - 0.05, 47), P(v, b + 0.52, 37), P(u, b + 0.52, 37)], i % 2 ? "#ece2cc" : L.cloth, false); poly([P(u, b + 0.52, 37), P(v, b + 0.52, 37), P(v, b + 0.52, 33), P(u, b + 0.52, 33)], i % 2 ? "#d8cdb4" : darker(L.cloth, 0.2), false); } for (const a of [a0, a1]) line([P(a, b + 0.48, 0), P(a, b + 0.48, 35)], "#5d4230", 2); }
  // a low deck laid for tea: table, cushions, pot and cups
  function teaDeck(x0, y0, x1, y1, umb) { box(x0, y0, x1, y1, 0, 6, "#7d5638", "#aa7f55"); for (let b = y0 + 0.13; b < y1; b += 0.13) line([P(x0, b, 6), P(x1, b, 6)], "rgba(60,38,24,0.32)", 0.8); const mx = (x0 + x1) / 2, my = (y0 + y1) / 2; for (const [a, b, c] of [[-0.36, -0.02, "#a8483a"], [0.02, -0.34, "#4f679f"], [0.36, 0.04, "#a8483a"], [-0.02, 0.36, "#4f679f"]]) { const [X, Y] = P(mx + a, my + b, 6); oval(X, Y + 1.4, 8, 4, darker(c, 0.35)); oval(X, Y, 8, 3.9, c); oval(X - 1.5, Y - 0.8, 4.4, 1.8, lighter(c, 0.2)); } box(mx - 0.2, my - 0.2, mx + 0.2, my + 0.2, 10, 12.5, "#5d3c28", "#8f6442"); const [X, Y] = P(mx, my, 13); oval(X - 4, Y - 2, 3.4, 3, "#54665c"); line([[X - 1.4, Y - 3], [X + 1.4, Y - 5]], "#54665c", 1.5); for (const q of [3.4, 7]) { x.fillStyle = "#e9e0cc"; x.fillRect(X + q - 1.4, Y - 2.6 + q * 0.1, 2.8, 2.6); }
    if (umb) { const [U, V] = P(x0 + 0.16, y0 + 0.16, 6); cyl(U, V, 1.5, 47, "#5c3d29"); const n = 14; for (let i = 0; i < n; i++) { const t0 = i / n * 6.283, t1 = (i + 1) / n * 6.283; if (Math.sin((t0 + t1) / 2) < -0.78) continue; x.beginPath(); x.moveTo(U, V - 54); x.lineTo(U + Math.cos(t0) * 27, V - 41 + Math.sin(t0) * 11); x.lineTo(U + Math.cos(t1) * 27, V - 41 + Math.sin(t1) * 11); x.closePath(); x.fillStyle = mixHex("#c9bfa8", "#8d8270", (Math.cos(t0 - 0.6) + 1) / 2 * 0.1 + (Math.cos(t0) > 0 ? 0.28 : 0)); x.fill(); x.strokeStyle = "rgba(80,56,36,0.45)"; x.lineWidth = 0.7; x.stroke(); } x.beginPath(); x.ellipse(U, V - 41, 27, 11, 0, 0, Math.PI); x.strokeStyle = "#a8483a"; x.lineWidth = 2; x.stroke(); } }
  // clipped hedge in a stone trough
  function hedge(x0, y0, x1, y1) { box(x0, y0, x1, y1, 0, 5, "#a9a496"); const n = Math.max(1, Math.round((x1 - x0) / 0.22)); for (let i = 0; i < n; i++) { const [X, Y] = P(x0 + (i + 0.5) * (x1 - x0) / n, (y0 + y1) / 2, 6); oval(X, Y - 5, 9, 7, "#476b38"); leaves(X, Y - 6, 9, 7.5, GREEN, 60); } }
  function tub(a, b, r) { const [X, Y] = P(a, b); x.fillStyle = "#7a5537"; x.beginPath(); x.ellipse(X, Y, r, r * 0.5, 0, 0, Math.PI); x.lineTo(X - r, Y - 11); x.ellipse(X, Y - 11, r, r * 0.5, 0, Math.PI, 0, true); x.fill(); for (let i = -4; i < 5; i++) line([[X + i * r / 4.6, Y - 10 + r * 0.5 * Math.sqrt(1 - (i / 4.8) ** 2)], [X + i * r / 4.6, Y + r * 0.5 * Math.sqrt(1 - (i / 4.8) ** 2)]], "rgba(50,30,18,0.5)", 1); oval(X, Y - 11, r, r * 0.5, "#a87c50"); oval(X, Y - 11, r * 0.86, r * 0.41, "#4a3222"); { const g = x.createRadialGradient(X, Y - 8, 1, X, Y - 10, r * 0.85); g.addColorStop(0, "#378a94"); g.addColorStop(0.7, "#5fadae"); g.addColorStop(1, "#8cc7be"); oval(X, Y - 9.6, r * 0.8, r * 0.35, g); } anim({ type: "steam", x: X, y: Y - 14, s: 0.9 }); }
  function spring(a, b, rx, ry) {                        // a hot spring, made the same way as the village pond
    const [X, Y] = P(a, b), key = id + rx, N = 11, at = Array.from({ length: N }, (_, i) => { const t = i / N * 6.283, d = 0.9 + rnd(key, i, "sp") * 0.18; return [Math.cos(t) * rx * d, Math.sin(t) * ry * d]; });
    const shore = (k, dy = 0) => { const m = (i) => { const u = at[i % N], v = at[(i + 1) % N]; return [X + (u[0] + v[0]) / 2 * k, Y + dy + (u[1] + v[1]) / 2 * k]; }; x.beginPath(); x.moveTo(...m(N - 1)); for (let i = 0; i < N; i++) x.quadraticCurveTo(X + at[i][0] * k, Y + dy + at[i][1] * k, ...m(i)); x.closePath(); };
    shore(1.3, 4); x.fillStyle = "rgba(74,82,50,0.45)"; x.fill(); shore(1.17, 2); x.fillStyle = "#7d725a"; x.fill(); shore(1.07, 1); x.fillStyle = "#5b523f"; x.fill();
    x.save(); shore(1); x.clip(); x.save(); x.translate(X, Y); x.scale(1, ry / rx); const g = x.createRadialGradient(0, rx * 0.14, rx * 0.08, 0, 0, rx * 1.08); g.addColorStop(0, "#2b7b86"); g.addColorStop(0.5, "#3f959b"); g.addColorStop(0.8, "#6cb6b3"); g.addColorStop(1, "#a8d3c4"); x.fillStyle = g; x.fillRect(-rx * 1.2, -rx * 1.2, rx * 2.4, rx * 2.4); x.restore();
    for (let i = 0; i < rx * 1.3; i++) { const t = rr() * 6.283, d = 0.82 + rr() * 0.16; oval(X + Math.cos(t) * rx * d, Y + Math.sin(t) * ry * d, 1 + rr() * 1.7, 0.8 + rr() * 0.8, i % 2 ? "rgba(214,222,198,0.4)" : "rgba(66,82,70,0.32)"); }
    shore(1.05, -2.5); x.strokeStyle = "rgba(18,46,50,0.38)"; x.lineWidth = 6; x.stroke(); x.restore();
    const n = Math.round(rx / 2.9), st = Array.from({ length: n }, (_, i) => { const t = i / n * 6.283 + rr() * 0.2, w = 4 + rr() * 5; return [X + Math.cos(t) * rx * 1.09, Y + Math.sin(t) * ry * 1.13 + 2.5, w, w * (0.75 + rr() * 0.35), ["#8d897e", "#7c7b74", "#9c978a"][i % 3], rr()]; });
    st.sort((p, q) => p[1] - q[1]).forEach(q => { if (q[5] > 0.86) blades(x, q[0], q[1], 6, 13, ["#4f7a3f", "#6b9648", "#87ad5a"], "s" + q[0], 2); else boulder(x, q[0], q[1], q[2], q[3], q[4]); });
    anim({ type: "pool", x: X, y: Y, rx: rx * 0.7, ry: ry * 0.6 }); for (const d of [-0.45, 0.1, 0.5]) anim({ type: "steam", x: X + d * rx, y: Y - 3, s: 1.1 + rx / 60 });
  }

  function table(a, b, col, umb) {
    const [X, Y] = P(a, b); oval(X + 2, Y + 2, 17, 8, "rgba(30,30,20,0.25)"); for (const [p, q] of [[-15, 1], [14, 5], [2, 9]]) { x.fillStyle = "#4a3023"; x.fillRect(X + p - 3.5, Y + q - 8, 2, 8); x.fillRect(X + p + 2, Y + q - 8, 2, 8); oval(X + p, Y + q - 8, 6, 3.2, darker(col, 0.25)); oval(X + p, Y + q - 9.5, 6, 3.2, col); }
    line([[X, Y], [X, Y - 12]], "#4a3023", 3); oval(X, Y - 11, 13, 6.5, "#6d4a30"); oval(X, Y - 13, 13, 6.5, "#a5784f"); oval(X - 4, Y - 14, 3, 1.7, "#f4ead2"); oval(X + 4, Y - 13, 3, 1.7, "#f4ead2");
    if (umb) { line([[X, Y - 12], [X, Y - 50]], "#5c3d29", 2.4); const n = 10; for (let i = 0; i < n; i++) { const t0 = i / n * 6.283, t1 = (i + 1) / n * 6.283; if (Math.sin((t0 + t1) / 2) < -0.75) continue; x.beginPath(); x.moveTo(X, Y - 56); x.lineTo(X + Math.cos(t0) * 27, Y - 40 + Math.sin(t0) * 11); x.lineTo(X + Math.cos(t1) * 27, Y - 40 + Math.sin(t1) * 11); x.closePath(); x.fillStyle = i % 2 ? col : lighter(col, 0.16); x.fill(); } x.beginPath(); x.ellipse(X, Y - 40, 27, 11, 0, 0, Math.PI); x.strokeStyle = darker(col, 0.3); x.lineWidth = 1.4; x.stroke(); oval(X, Y - 57, 2, 2, "#e8bb4a"); }
  }
  function bowl(X, Y, r) {                               // the giant ramen bowl
    x.fillStyle = "#e9dfca"; x.beginPath(); x.ellipse(X, Y, r * 0.42, r * 0.18, 0, 0, 7); x.fill();
    const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, "#4a5470"); g.addColorStop(0.5, "#333b54"); g.addColorStop(1, "#1f2438"); x.fillStyle = g; x.beginPath(); x.moveTo(X - r, Y - r * 0.72); x.bezierCurveTo(X - r * 0.92, Y - r * 0.1, X - r * 0.45, Y + r * 0.06, X, Y + r * 0.08); x.bezierCurveTo(X + r * 0.45, Y + r * 0.06, X + r * 0.92, Y - r * 0.1, X + r, Y - r * 0.72); x.fill();
    x.save(); x.beginPath(); x.moveTo(X - r, Y - r * 0.72); x.bezierCurveTo(X - r * 0.92, Y - r * 0.1, X - r * 0.45, Y + r * 0.06, X, Y + r * 0.08); x.bezierCurveTo(X + r * 0.45, Y + r * 0.06, X + r * 0.92, Y - r * 0.1, X + r, Y - r * 0.72); x.clip(); x.strokeStyle = "#f6ead2"; x.lineWidth = r * 0.07; for (let i = -5; i < 6; i++) { const a = X + i * r * 0.2, b = Y - r * 0.3 + Math.sqrt(Math.max(0, 1 - (i / 5.4) ** 2)) * r * 0.16; x.strokeRect(a - r * 0.055, b - r * 0.055, r * 0.11, r * 0.11); } x.restore();
    oval(X, Y - r * 0.72, r * 1.03, r * 0.42, "#f6ead2"); oval(X, Y - r * 0.71, r * 0.92, r * 0.36, "#a5562a"); oval(X, Y - r * 0.69, r * 0.88, r * 0.33, "#d08a3c");
    x.strokeStyle = "#f3d999"; x.lineWidth = r * 0.06; for (let i = 0; i < 7; i++) { x.beginPath(); x.ellipse(X - r * 0.1, Y - r * 0.68, r * (0.2 + i * 0.075), r * (0.08 + i * 0.028), 0.1, i * 0.7, i * 0.7 + 3.6); x.stroke(); }
    for (const [a, b] of [[-0.42, -0.74], [-0.1, -0.88]]) { oval(X + a * r, Y + b * r, r * 0.17, r * 0.11, "#fffaf0"); oval(X + a * r, Y + b * r, r * 0.085, r * 0.055, "#eb9a35"); }
    x.fillStyle = "#26382e"; for (const d of [0, 0.17]) { x.beginPath(); x.moveTo(X + r * (0.38 + d), Y - r * 0.66); x.lineTo(X + r * (0.44 + d), Y - r * 1.2); x.lineTo(X + r * (0.68 + d), Y - r * 1.1); x.lineTo(X + r * (0.62 + d), Y - r * 0.6); x.fill(); }
    oval(X + r * 0.12, Y - r * 0.55, r * 0.15, r * 0.09, "#fffaf0"); x.strokeStyle = "#e58a9c"; x.lineWidth = r * 0.035; x.beginPath(); x.ellipse(X + r * 0.12, Y - r * 0.55, r * 0.07, r * 0.045, 0, 0, 5); x.stroke(); for (let i = 0; i < 8; i++) oval(X - r * 0.3 + i * r * 0.09, Y - r * (0.5 + (i % 3) * 0.06), r * 0.035, r * 0.025, "#7fae4c");
    line([[X + r * 0.2, Y - r * 0.8], [X + r * 1.25, Y - r * 1.55]], "#4b2c1e", r * 0.075); line([[X + r * 0.3, Y - r * 0.72], [X + r * 1.35, Y - r * 1.38]], "#6d4430", r * 0.075); anim({ type: "steam", x: X - r * 0.25, y: Y - r * 0.9, s: r / 20 }); anim({ type: "steam", x: X + r * 0.2, y: Y - r * 0.95, s: r / 22 });
  }
  function glasshouse(x0, y0, x1, y1, h) {
    flat(x0, y0, x1, y1, 0, "#6a5138"); const n = 4; for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const [X, Y] = P(x0 + (x1 - x0) * (i + 0.5) / n, y0 + (y1 - y0) * (j + 0.5) / 3, 8); leaves(X, Y - 3, 9, 9, GREEN, 26); if ((i + j) % 2) for (let k = 0; k < 4; k++) oval(X + (rr() - 0.5) * 13, Y - 4 - rr() * 8, 2, 1.8, ["#e77f9d", "#f0b545", "#b39ae0"][(i + k) % 3]); }
    const G = "rgba(214,238,222,0.42)", bar = (p, w = 1.6) => line(p, "#eef4ea", w), cx = (x0 + x1) / 2, top = h + 17;
    poly(on("y", y1, x0, x1, 0, h), G, false); poly(on("x", x1, y0, y1, 0, h), "rgba(176,212,200,0.45)", false); poly([P(x0, y1, h), P(cx, y1, top), P(x1, y1, h)], G, false); poly([P(x1, y0, h), P(x1, y1, h), P(cx, y1, top), P(cx, y0, top)], "rgba(196,226,214,0.5)", false); poly([P(x0, y0, h), P(x0, y1, h), P(cx, y1, top), P(cx, y0, top)], "rgba(236,248,238,0.4)", false);
    for (let i = 0; i <= 4; i++) { const a = x0 + (x1 - x0) * i / 4; bar([P(a, y1, 0), P(a, y1, h + 17 * (1 - Math.abs(i - 2) / 2))]); } for (let i = 0; i <= 4; i++) { const b = y0 + (y1 - y0) * i / 4; bar([P(x1, b, 0), P(x1, b, h), P(cx, b, top)]); }
    for (const q of [0, h * 0.5, h]) bar([P(x0, y1, q), P(x1, y1, q), P(x1, y0, q)], q ? 1.3 : 2.6); bar([P(cx, y0, top), P(cx, y1, top)], 2.4); bar([P(x0, y1, h), P(cx, y1, top)], 2);
    if (x.lights) x.lights.push([P(cx, (y0 + y1) / 2, h * 0.7)[0] * sx, P(cx, (y0 + y1) / 2, h * 0.7)[1], 7, "#f2c25a", "still"]);
  }
  function dome(a, b, z, r) {                            // the observatory: a true half ball with an open slot, and a brass telescope looking out
    const [X, Y0] = P(a, b, z), Y = Y0 - 10, night = SKY === "night", V = (p) => [X + p[0] * r, Y + (p[1] * 0.5 - p[2] * 0.866) * r];
    const add = (p, q, k) => p.map((v, i) => v + q[i] * k), H = [-0.707, 0.707, 0], S = [0.707, 0.707, 0], ray = (e) => [H[0] * Math.cos(e), H[1] * Math.cos(e), Math.sin(e)], path = (p) => { x.beginPath(); p.forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); };
    const across = (c) => { const g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, lighter(c, 0.22)); g.addColorStop(0.45, c); g.addColorStop(1, darker(c, 0.38)); return g; };
    const ring = (R, y0, y1, c) => { x.beginPath(); x.ellipse(X, y0, R, R * 0.5, 0, 0, Math.PI); x.ellipse(X, y1, R, R * 0.5, 0, Math.PI, 0, true); x.closePath(); x.fillStyle = across(c); x.fill(); };
    oval(X, Y0 + 2, r * 1.16, r * 0.57, "rgba(40,28,24,0.28)"); ring(r * 1.06, Y0, Y + 1, "#d8cdb8"); oval(X, Y + 1, r * 1.06, r * 0.53, "#ece2ce"); ring(r * 1.03, Y + 1, Y - 2, "#c9973f");
    const g = x.createRadialGradient(X - r * 0.42, Y - r * 0.56, 2, X - r * 0.1, Y - r * 0.2, r * 1.2); g.addColorStop(0, lighter(L.roof, 0.42)); g.addColorStop(0.42, lighter(L.roof, 0.08)); g.addColorStop(1, darker(L.roof, 0.45));
    x.beginPath(); x.ellipse(X, Y - 2, r, r * 0.5, 0, 0, Math.PI); x.arc(X, Y - 2, r, Math.PI, 0); x.closePath(); x.fillStyle = g; x.fill();
    x.save(); x.translate(0, -2); x.lineCap = "round"; x.lineJoin = "round";
    for (const t of [10, 45, 82, 188]) { const c = Math.cos(t / 57.3), s = Math.sin(t / 57.3), p = []; for (let e = 0; e <= 90; e += 9) p.push(V([c * Math.cos(e / 57.3), s * Math.cos(e / 57.3), Math.sin(e / 57.3)])); path(p); x.strokeStyle = "rgba(24,28,52,0.34)"; x.lineWidth = 1.2; x.stroke(); }
    const strip = (w0, w1, e0, e1) => { const p = [], at = (w, e) => V(add(ray(e).map(v => v * Math.sqrt(1 - w * w)), S, w)); for (let i = 0; i <= 14; i++) p.push(at(w0, e0 + (e1 - e0) * i / 14)); for (let i = 14; i >= 0; i--) p.push(at(w1, e0 + (e1 - e0) * i / 14)); return p; };
    path(strip(-0.44, 0.44, 0.1, 1.72)); x.closePath(); x.fillStyle = "rgba(24,28,52,0.22)"; x.fill();
    path(strip(-0.4, -0.24, 0.12, 1.7)); x.closePath(); x.fillStyle = lighter(L.roof, 0.3); x.fill(); path(strip(0.24, 0.4, 0.12, 1.7)); x.closePath(); x.fillStyle = lighter(L.roof, 0.12); x.fill();
    const slot = strip(-0.24, 0.24, 0.12, 1.7); path(slot); x.closePath(); x.fillStyle = night ? "#fbe7b4" : "#2c2a40"; x.fill(); x.strokeStyle = "#dcae52"; x.lineWidth = 1.5; x.stroke();
    // the telescope, ring by ring from the eyepiece to the glass
    const el_ = 0.74, D = ray(el_), N = [-H[0] * Math.sin(el_), -H[1] * Math.sin(el_), Math.cos(el_)], o = V([0, 0, 0]), d2 = V(D), ln = Math.hypot(d2[0] - o[0], d2[1] - o[1]), nx = -(d2[1] - o[1]) / ln, ny = (d2[0] - o[0]) / ln;
    const disc = (t, q, c, up = 0, flat) => { const m = add(D.map(v => v * t), N, up), C = V(m), p = []; for (let i = 0; i < 28; i++) { const f = i / 28 * 6.283; p.push(V(add(add(m, S, Math.cos(f) * q), N, Math.sin(f) * q))); } path(p); x.closePath(); if (flat) x.fillStyle = c; else { const k = q * r, h = x.createLinearGradient(C[0] + nx * k, C[1] + ny * k, C[0] - nx * k, C[1] - ny * k), s = ny > 0 ? 1 : 0; h.addColorStop(s, lighter(c, 0.42)); h.addColorStop(0.55, c); h.addColorStop(1 - s, darker(c, 0.42)); x.fillStyle = h; } x.fill(); };
    const run = (t0, t1, q0, q1, c, up) => { const n = Math.ceil((t1 - t0) * r * 2.5); for (let i = 0; i <= n; i++) disc(t0 + (t1 - t0) * i / n, q0 + (q1 - q0) * i / n, c, up); };
    x.save(); path(slot); x.closePath(); x.clip(); run(0.55, 1.0, 0.15, 0.16, "#5b4a3e"); x.restore();
    run(0.92, 1.24, 0.16, 0.165, "#5b4a3e"); run(1.24, 1.3, 0.195, 0.195, "#dcae52"); run(1.3, 1.62, 0.175, 0.185, "#c9973f"); run(1.62, 1.68, 0.215, 0.215, "#e6bd62"); run(1.68, 1.86, 0.2, 0.225, "#5b4a3e"); run(1.86, 1.91, 0.24, 0.24, "#e6bd62");
    disc(1.912, 0.19, "#22304e", 0, true); disc(1.914, 0.155, night ? "#cfe4f2" : "#7fa6c8", 0, true); { const [u, v] = V(add(add(D.map(q => q * 1.916), S, -0.05), N, 0.06)); oval(u, v, 1.5, 1.2, "#f4fbff"); }
    run(1.06, 1.5, 0.05, 0.05, "#dcae52", 0.27); disc(1.505, 0.032, "#22304e", 0.27, true);
    x.restore();
  }
  function drum(a, b, r) { const [X, Y] = P(a, b); line([[X - r, Y + 2], [X - r * 0.4, Y - r * 1.1]], "#4a3022", 4); line([[X + r, Y + 2], [X + r * 0.4, Y - r * 1.1]], "#4a3022", 4); x.save(); x.translate(X, Y - r * 1.35); x.fillStyle = "#7d2a20"; x.beginPath(); x.ellipse(r * 0.5, -r * 0.2, r, r * 1.05, 0, 0, 7); x.fill(); x.fillRect(0, -r, r * 0.5, r * 1.8); oval(0, 0, r * 0.98, r * 1.05, "#a83e2e"); oval(0, 0, r * 0.86, r * 0.93, "#efe3cc"); x.strokeStyle = "#4b3a30"; x.lineWidth = r * 0.12; x.beginPath(); x.arc(0, 0, r * 0.34, 0, 5.2); x.stroke(); for (let i = 0; i < 14; i++) { const t = i / 14 * 6.283; oval(Math.cos(t) * r * 0.92, Math.sin(t) * r * 0.99, 1.1, 1.1, "#e8bb4a"); } x.restore(); }
  function rack(a, b) { const p = P(a, b - 0.42), q = P(a, b + 0.42); for (const u of [p, q]) line([u, [u[0], u[1] - 26]], "#5e4230", 3.6); for (const h of [9, 21]) line([[p[0], p[1] - h], [q[0], q[1] - h]], "#6f4e36", 2.6); for (let i = 0; i < 5; i++) { const t = (i + 0.5) / 5, X = p[0] + (q[0] - p[0]) * t, Y = p[1] + (q[1] - p[1]) * t; line([[X, Y - 2], [X + 3, Y - 33]], i % 2 ? "#b98a57" : "#8f6a42", 2); if (i % 2) line([[X + 2.8, Y - 30], [X + 4, Y - 39]], "#cfd3d8", 2.4); } }
  const sand = (x0, y0, x1, y1) => { flat(x0, y0, x1, y1, 0, "#c9bda4"); for (let b = y0 + 0.1; b < y1; b += 0.11) line([P(x0 + 0.05, b), P(x1 - 0.05, b)], "rgba(140,124,96,0.4)", 0.8); };

  // ── LEVELS 2 TO 5, PLACE BY PLACE ──
  // Levels only ever add. Each thing is named with the level it arrives at, and never moves after.
  const [W, DEEP, off, set] = FOOT[id], F1 = F - set, B = F1 - DEEP; shadow(off - W, B, off + W, F1);
  if (id === "hall") {
    // the town hall: a broad hall with a clock tower standing up through its roof.
    // The clock tells the real time.
    const two = lv >= 4;
    const k = block({ x0: -W, x1: W, y0: B, y1: F, door: true, floors: two ? 2 : 1, tall: 42, upper: 28, pitch: 34, over: 0.32, shrink: 0.94, gold: lv >= 5 ? 1 : 0, sw: lv >= 3 ? 0.92 : 0.5, stoop: lv >= 3 ? 0.62 : 0, stone: "#b3aea1" });
    if (lv >= 3) {
      const h = 70, t = 0.74, cy = k.cy, y0 = cy - t, y1 = cy + t, top = k.top, V = k.y1 + 0.32, u = (V - y1) / (V - cy), rise = 34, foot = top - rise + rise * (0.5 * u + 0.5 * u * u), z2 = top + h, w = lighter(L.wall, 0.1), tr = L.trim;
      poly([P(-t, y1, foot), P(t, y1, foot), P(t, y1, z2), P(-t, y1, z2)], lit("y", w)); poly([P(t, y1, foot), P(t, cy, top - 2), P(t, y0, top - 2), P(t, y0, z2), P(t, y1, z2)], lit("x", w));
      for (const q of [-t + 0.06, t - 0.06]) poly(on("y", y1, q - 0.06, q + 0.06, foot, z2), lit("y", tr), false); for (const q of [y0 + 0.06, y1 - 0.06]) poly(on("x", t, q - 0.06, q + 0.06, q > cy ? foot + 1 : top - 2, z2), lit("x", tr), false);
      for (const q of [z2 - 5, z2 - h * 0.98 + 2]) { pane("y", y1, -t, t, q, q + 4.5, tr, false); pane("x", t, y0, y1, q, q + 4.5, tr, false); }
      line([P(-t, y1, foot), P(t, y1, foot)], darker(L.roof, 0.35), 3);
      // a clock on both sides you can see, thick as a drum
      const R = t * 32 * 0.8, cz = z2 - 6 - R * 1.06, dial = (sd) => {
        const [X, Y] = sd === "y" ? P(0, y1, cz) : P(t, cy, cz), m = sd === "y" ? 1 : -1; x.save(); x.translate(X, Y); x.transform(1, 0.5 * m, 0, 1, 0, 0);
        const disc = (q, d, c) => { x.beginPath(); x.arc(-m * d, d, q, 0, 7); x.fillStyle = c; x.fill(); };
        disc(R * 1.02, 0, "rgba(40,28,24,0.4)"); for (let d = 0; d <= R * 0.26; d += 0.5) disc(R, d, lit(sd, "#8a6224")); const d = R * 0.26; disc(R, d, lit(sd, "#e0b04a")); disc(R * 0.86, d, lit(sd, "#a87a2c")); disc(R * 0.82, d, sd === "y" ? "#fbf3e2" : "#e9dfcc");
        x.translate(-m * d, d); for (let i = 0; i < 12; i++) { x.save(); x.rotate(i * Math.PI / 6); x.fillStyle = "#4b3a30"; const big_ = i % 3 === 0; x.fillRect(-R * (big_ ? 0.045 : 0.025), -R * 0.76, R * (big_ ? 0.09 : 0.05), R * (big_ ? 0.18 : 0.1)); x.restore(); } x.restore();
        const px = X - m * d, py = Y - m * m * 0.5 * d + d; anim({ type: "clock", x: px, y: py, r: R * 0.8, m: m * sx }); if (keep_) keep_.push([px * sx, py, R * 0.92, "255,206,130", "sign"]);
      };
      dial("x"); dial("y");
      const e = t + 0.24, cap = 46; roof([-e, cy - e, e, cy + e], [0, cy, 0, cy], z2 - 1, cap, L.roof, { trim: tr, lift: 6 });
      const [X, Y] = P(0, cy, z2 + cap); line([[X, Y - 4], [X, Y - 21]], "#c99a3e", 2.6); oval(X, Y - 5, 4.4, 4.2, "#e8bb4a"); oval(X, Y - 22, 2.6, 2.6, "#e8bb4a");
    }
    if (lv < 3) badge(base + 41);
    if (lv < 3) fix("news", () => newsBoard(3.2, 2.0, 0.85));
    else {
      // a pillared porch over the steps, with the name cut into its beam
      const w = 1.12, y0 = F + 0.24, y1 = F + 0.86, S = "#b3aea1", z = base + 37, post = (a, y) => { const [X, Y] = P(a, y, base); box(a - 0.11, y - 0.11, a + 0.11, y + 0.11, base, base + 4, "#a09a8c"); cyl(X, Y - 3, 3.7, 34, "#48689c"); box(a - 0.1, y - 0.1, a + 0.1, y + 0.1, z - 3, z, "#e2b85c"); };
      box(-w - 0.12, y0, w + 0.12, y1, 0, base, S, lighter(S, 0.3)); { const st = Math.ceil(base / 5.5), run = 0.19, yb = y1 + st * run; for (let i = 0; i < st; i++) { const z0 = base * i / (st + 0.4), z2 = base * (i + 1) / (st + 0.4), b = yb - i * run; pane("y", b, -0.92, 0.92, z0, z2, darker(S, 0.1)); poly([P(-0.92, y1, z2), P(0.92, y1, z2), P(0.92, b, z2), P(-0.92, b, z2)], lighter(S, 0.46)); pane("x", 0.92, y1, b, z0, z2, S); } }
      for (const a of [-w, -w * 0.4, w * 0.4, w]) post(a, y1 - 0.14);
      box(-w - 0.14, y0, w + 0.14, y1 - 0.02, z, z + 19, L.trim, "#7a5238"); pane("y", y1 - 0.018, -w, w, z + 1.8, z + 14, "#2c3a50", false); line([P(-w, y1 - 0.016, z + 1.8), P(w, y1 - 0.016, z + 1.8), P(w, y1 - 0.016, z + 14), P(-w, y1 - 0.016, z + 14), P(-w, y1 - 0.016, z + 1.8)], "#e2b85c", 1.1); for (const a of [-0.62, 0.62]) line([P(a - 0.26, y1 - 0.012, z + 7.7), P(a + 0.26, y1 - 0.012, z + 7.7)], "#e2b85c", 1.2); crestDisc(0, y1 + 0.02, z + 8, 8.4);
      roof([-w - 0.34, F - 0.02, w + 0.34, y1 + 0.1], [0, F - 0.02, 0, y1 + 0.1], z + 19, 24, L.roof, { trim: L.trim, wall: L.wall, gable: "y", lift: 0, gold: lv >= 5 ? 1 : 0 });
      // the square: guardian lions by the steps, the news board, stone lamps, and the village's old pine
      guardian(-1.45, 2.4); guardian(1.45, 2.4); fix("news", () => newsBoard(3.2, 2.0, 0.85));
      from(5, "pine", () => oldPine(-3.1, 2.7, 0.96));
      if (lv >= 4) for (const [a, b] of [[4.2, -0.4], [4.2, 1.4]]) stoneLamp(a, b);
    }
    for (const a of [-1.1, 1.1]) stoneLamp(a, 4.2);          // a pair of lanterns by the path, from level 2
    firstThings();
  } else if (id === "ramen") {
    // an open-front noodle bar, with a bowl on the roof that keeps getting bigger
    if (lv >= 4) { flat(-2.35, 1.95, -0.7, 2.95, 0, "#8a6444"); for (let b = 2.1; b < 2.95; b += 0.14) line([P(-2.35, b), P(-0.7, b)], "rgba(50,30,20,0.35)", 0.9); }
    const k = block({ x0: -W, x1: W, y0: B, y1: F, open: "shop", door: true, floors: lv >= 4 ? 2 : 1, balcony: lv >= 4, tall: 44, upper: 30, gable: "x", pitch: 30, over: 0.36, shrink: 0.9, gold: lv >= 5 ? 1 : 0 });
    // the counter and stools
    box(-W + 0.05, F + 0.12, -0.5, F + 0.34, base, base + 15, "#7d4a2f", "#c08a58"); box(0.5, F + 0.12, W - 0.05, F + 0.34, base, base + 15, "#7d4a2f", "#c08a58");
    const n = 3; for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const [X, Y] = P(s * (0.68 + i * 0.36), F + 0.62); line([[X, Y], [X, Y - 12]], "#8f9296", 2.2); oval(X, Y, 4.5, 2.2, "#5d5f63"); oval(X, Y - 11, 6, 3.2, "#8d2c21"); oval(X, Y - 13, 6, 3.2, "#cf4a38"); }

    for (let i = 0; i < 6; i++) lantern(-W + (i + 0.5) * 2 * W / 6, F + 0.33, base + 28, "#dc4532", 5);
    if (lv >= 3) { const z = base + 50, yb = F + 0.12, hw = 0.48; box(-hw, yb - 0.3, hw, yb + 0.16, z - 5, z, "#5d3524", "#7a4a30"); const [bx, by] = P(0, yb - 0.02, z + 1); bowl(bx, by, 30); } else { badge(base + 50); }
    if (lv >= 3) { table(1.55, 2.5, "#c9432f", true); } if (lv >= 4) table(-1.5, 2.5, "#c9432f", true);
    firstThings(); if (lv >= 5) teaCart(3.05, -0.75);
    if (lv >= 5) { const [X, Y] = P(W + 0.42, F + 0.3), h = 104; line([[X, Y], [X, Y - h]], "#3a2a26", 3.4); x.fillStyle = "#3a2420"; x.fillRect(X + 1, Y - h, 19, 62); x.fillStyle = "#ffe9b0"; x.fillRect(X + 3, Y - h + 2, 15, 58); x.save(); x.translate(X + 10.5, Y - h + 11); x.scale(sx, 1); x.beginPath(); x.arc(0, 0, 7, 0, 7); x.fillStyle = "#b53325"; x.fill(); crest(x, id, 6.4); x.restore(); for (let i = 0; i < 3; i++) { const q = Y - h + 25 + i * 12; line([[X + 6, q], [X + 15, q]], "#8d2c21", 2); line([[X + 10.5, q - 3], [X + 10.5, q + 6]], "#8d2c21", 2); line([[X + 7, q + 5], [X + 14, q + 5]], "#8d2c21", 1.6); } }
    from(4, "greens", () => vegetables(2.75, 1.15));

  } else if (id === "inn") {
    // a long guest house with balconies, and an owl keeping watch over the door
    if (lv >= 4) block({ x0: -W + 0.1, x1: -W + 1.2, y0: B - 1.45, y1: B - 0.45, floors: lv - 1, tall: 40, upper: 28, pitch: 28, over: 0.28, shrink: 0.97, balcony: true });
    const k = block({ x0: -W, x1: W, y0: B, y1: F, door: true, floors: lv >= 4 ? 3 : 2, balcony: true, tall: 40, upper: 29, pitch: 34, over: 0.32, shrink: 0.97, gold: lv >= 5 ? 1 : 0 });
    firstThings();
    if (lv < 3) { badge(base + 42); andon(1.0, 2.5); andon(-1.0, 2.7); }
    else {
      const X1 = W + 0.2, y0 = -1.5, y1 = 1.45;
      if (lv >= 4) { fence(X1 + 0.1, y0 - 0.35, X1 + 2.5, y0 - 0.35, 27); fix("bamboo", () => bamboo(X1 + 1.95, y0 - 0.05, X1 + 2.45, y0 + 0.95, 12, 62)); fix("bush1", () => bushy(X1 + 1.95, y0 + 1.45, 0.8)); }
      deck(X1, y0, X1 + 1.5, y1, base); noren(-0.64, 0.64, F + 0.16, base + 11.5, base + 33); sandals(-0.42, 2.45, 0.6);
      if (lv >= 4) { boulder(x, ...P(X1 + 1.85, y1 + 0.05), 8, 9, "#8d897e"); boulder(x, ...P(X1 + 1.98, y1 - 0.45), 6, 6, "#7c7b74"); fix("bush2", () => bushy(X1 + 1.15, y1 + 0.5, 0.85)); }
      fix("jar", () => blossomJar(-0.98, 1.5)); if (lv >= 5) towelStand(-2.4, 1.6); andon(1.0, 2.5); andon(-1.0, 2.7); innPost(-4.1, 2.15, true);
    }
  } else if (id === "clinic") {
    // a white apothecary with herb beds and a glasshouse
    const k = block({ x0: -W + off, x1: W + off, y0: B, y1: F, door: true, floors: lv >= 4 ? 2 : 1, tall: 44, upper: 30, gable: "y", pitch: 44, over: 0.26, shrink: 0.88, gold: lv >= 5 ? 1 : 0, plain: true });
 
    if (lv >= 3) grand(F + 0.26, base + 48); else crossSign(k);
    firstThings();
    from(4, "glass", () => glasshouse(W + 0.12, -1.55, 2.55, 0.9, 38));
    from(2, "pots", () => { pot(1.0, 1.6, 1, "#e77f9d"); pot(1.55, 1.5, 0.95); });
    from(3, "table", () => medicineTable(3.65, 3.8));
    from(5, "pavilion", () => restPavilion(-3.45, 3.6));
  } else if (id === "dojo") {
    // a wide, low hall thrown open to a sand training yard
    sand(-3.6, 0.95, 2.45, 2.4); flat(-0.5, F, 0.5, 2.4, 0, "#b9b4a8"); 
    const k = block({ x0: -W, x1: W, y0: B, y1: F1, open: "hall", door: true, floors: lv >= 5 ? 2 : 1, tall: 43, upper: 28, pitch: lv >= 5 ? 44 : 50, over: 0.44, shrink: 0.7, gold: lv >= 5 ? 2 : lv >= 4 ? 1 : 0, sw: 0.6 });
    for (let a = -W + 0.06; a <= W; a += (2 * W - 0.12) / 4) { const [X, Y] = P(a, F1 + 0.28, base), g = x.createLinearGradient(X - 4, 0, X + 4, 0); g.addColorStop(0, "#d0553f"); g.addColorStop(1, "#7d2a20"); x.fillStyle = g; x.fillRect(X - 3.6, Y - 38, 7.2, 39); x.fillStyle = "#3a2b28"; x.fillRect(X - 4.4, Y - 3, 8.8, 4); }
    if (lv < 3) badge(base + 45, F1 + 0.6); else grand(F1 + 0.5, base + 52);
    from(2, "dummy", () => dummy(-1.05, 1.5)); firstThings();
    from(3, "ring", () => { ring(0.85, 1.28, 2.2, 2.42); rack(-2.95, 1.75); });
    from(4, "arms", () => armoury(lv >= 5)); if (lv >= 5) drum(2.45, 0.35, 12);

    if (lv >= 4) { const a = P(-0.72, 2.38), b = P(0.72, 2.38); for (const u of [a, b]) { x.fillStyle = "#c2432f"; x.fillRect(u[0] - 4, u[1] - 62, 8, 62); x.fillStyle = "#3a2b28"; x.fillRect(u[0] - 5, u[1] - 6, 10, 7); } const m = (e, h, w, c) => line([[a[0] - e * 1, a[1] - h - e * 0.5], [b[0] + e, b[1] - h + e * 0.5]], c, w); m(3, 46, 5, "#b23b29"); m(12, 62, 7, "#c94a35"); m(15, 67, 5, "#3b3338"); }
  } else if (id === "library") {
    // a tall book tower that ends in an observatory
    const fl = lv >= 4 ? 3 : 2;
    const k = block({ x0: -W, x1: W, y0: B, y1: F, door: true, floors: fl, tall: 46, upper: 34, gable: "y", pitch: 46, over: 0.24, shrink: 0.88, win: "books", gold: lv >= 5 ? 2 : 0 });
    if (lv >= 5) block({ x0: W, x1: W + 1.0, y0: B + 0.45, y1: F - 0.5, join: true, floors: 1, tall: 34, gable: "x", pitch: 22, over: 0.2, win: "books" });
 if (lv < 3) badge(base + 45); else grand(F + 0.24, base + 50);
    // a quiet garden to read in
    firstThings();
    from(3, "ink", () => calligraphy(3.95, 1.25));
    from(4, "nook", () => { yardTree(-3.9, -0.4, 1.35); bookShelves(-4.33, 2.1, 3.75); readingNook(-2.55, 2.75); scrollCrate(-4.55, 4.12); lowFence(-4.1, 4.68, -1.8, 4.68, 9); });
    from(5, "shogi", () => { shogi(2.15, 3.1); lowFence(1.45, 4.88, 3.05, 4.88, 9); lowFence(3.2, 3.3, 3.2, 4.72, 9); });
  } else if (id === "bath") {
    // a bathhouse behind its hot springs, with a tall brick chimney
    if (lv >= 3) fence(W + 0.2, B - 0.05, 2.55, B - 0.05, 26); if (lv >= 4) fence(-2.75, 1.0, -2.75, 2.6, 22);

    const k = block({ x0: -W + off, x1: W + off, y0: B, y1: F1, door: true, floors: lv >= 4 ? 2 : 1, tall: 42, upper: 29, gable: "x", pitch: 36, over: 0.32, shrink: 0.86, gold: lv >= 5 ? 1 : 0 });

    // a small tiled porch on two posts, the badge hung in its gable

    { const z = base + 33, y = F1 + 0.66, w = 0.76; for (const q of [-1, 1]) { const u = P(q * (w - 0.08), y, 0); box(q * (w - 0.08) - 0.09, y - 0.09, q * (w - 0.08) + 0.09, y + 0.09, 0, 4, "#a9a496"); x.fillStyle = L.trim; x.fillRect(u[0] - 2.4, u[1] - z, 4.8, z - 3); x.fillStyle = "rgba(255,240,214,0.18)"; x.fillRect(u[0] - 2.4, u[1] - z, 1.4, z - 3); }
      pane("y", y + 0.05, -w, w, z - 5, z, L.trim); roof([-w - 0.16, F1 - 0.02, w + 0.16, y + 0.2], [0, F1 - 0.02, 0, y + 0.2], z - 1, 24, L.roof, { trim: L.trim, wall: L.wall, gable: "y", lift: 0, gold: lv >= 5 ? 1 : 0 });
      if (lv < 3) sign("y", 0, y + 0.22, z + 8, (c) => { const r = 8.4; c.beginPath(); c.arc(0, 0, r + 1.8, 0, 7); c.fillStyle = lv >= 5 ? "#e8bb4a" : darker(L.trim, 0.1); c.fill(); c.beginPath(); c.arc(0, 0, r, 0, 7); c.fillStyle = L.cloth; c.fill(); crest(c, id, r); }); }
    if (lv >= 3) grand(F1 + 0.5, base + 60);
    firstThings();
    // the waterfall rock stands behind the pool, so the water laps over its foot
    const fall = lv >= 5 ? P(2.0, -0.32) : null;
    if (fall) fix("rocks", () => {
      const [X, Y] = fall;
      for (const q of [[X + 17, Y - 8, 15, 38, "#75736c"], [X - 15, Y - 6, 12, 30, "#7f7c73"], [X + 1, Y - 9, 16, 50, "#86827a"], [X + 28, Y + 1, 10, 18, "#85827a"]]) boulder(x, ...q);
      leaves(X - 17, Y - 33, 8, 5, GREEN, 36); leaves(X + 18, Y - 45, 8, 5, GREEN, 36);
      // the cleft it wells up in, the wet rock under it, and the ledge it drops from
      const g = x.createLinearGradient(0, Y - 50, 0, Y - 20); g.addColorStop(0, "rgba(44,52,52,0.6)"); g.addColorStop(0.4, "rgba(52,62,60,0.34)"); g.addColorStop(1, "rgba(52,62,60,0.2)");
      x.beginPath(); x.moveTo(X - 4.5, Y - 47); x.quadraticCurveTo(X, Y - 53, X + 5, Y - 47); x.quadraticCurveTo(X + 6, Y - 34, X + 8, Y - 21); x.lineTo(X - 8, Y - 21); x.quadraticCurveTo(X - 5, Y - 34, X - 4.5, Y - 47); x.fillStyle = g; x.fill(); oval(X, Y - 46.5, 3.6, 2, "#1f2526");
      boulder(x, X - 3.5, Y - 47, 7, 7.5, "#8d897e"); boulder(x, X + 5, Y - 46.5, 6, 6.5, "#7c7972"); leaves(X - 8, Y - 51, 5.5, 3.2, GREEN, 26); leaves(X + 8, Y - 49, 5, 3, GREEN, 22);
      boulder(x, X, Y - 1, 13.5, 22, "#7a776f"); oval(X, Y - 21.5, 9.6, 3, "#55534c"); oval(X, Y - 21.8, 8.4, 2.4, "#3f7f86");
      x.beginPath(); x.moveTo(X - 7, Y - 21); x.lineTo(X + 7, Y - 21); x.lineTo(X + 8, Y + 1); x.quadraticCurveTo(X, Y + 4, X - 8, Y + 1); x.closePath(); x.fillStyle = "rgba(40,48,48,0.5)"; x.fill();
      boulder(x, X - 15, Y + 1, 7.5, 12, "#8d897e"); boulder(x, X + 15.5, Y + 1, 8, 13, "#7c7972");
    });
    if (lv === 2 || lv === 3) cedarTub(-1.75, 1.85, lv === 2 ? 16 : 23); from(3, "spring", () => spring(1.9, 0.6, 42, 23)); if (fall) anim({ type: "falls", x: fall[0], y: fall[1] }); if (lv >= 4) cedarTub(-1.75, 1.85, 31); from(5, "corner7", () => { slide.a = 3.75; slide.b = 4.05; corner(); slide.a = slide.b = 0; });
  }
  x.restore();
}

// The parts of a building that move: steam, smoke, cloth, water. t in seconds.
function drawAnims(x, list, t, X0 = 0, Y0 = 0) {
  const night = SKY === "night";
  list.forEach((o, n) => {
    const X = X0 + o.x, Y = Y0 + o.y;
    if (o.type === "steam" || o.type === "smoke") {
      const up = o.type === "smoke", N = up ? 6 : 4, H = (up ? 62 : 30) * o.s, col = up ? (night ? "170,170,190" : "214,208,204") : (night ? "206,214,230" : "255,255,255");
      for (let i = 0; i < N; i++) { const p = (t * (up ? 0.16 : 0.26) + i / N + n * 0.37) % 1, r = (up ? 3.5 + p * 11 : 2.4 + p * 7) * o.s; const X1 = X + Math.sin(t * 0.9 + i * 2 + n) * 4 * p * o.s + (up ? p * 16 : 0), Y1 = Y - p * H; x.globalAlpha = Math.sin(p * Math.PI) * (up ? 0.34 : 0.42); x.drawImage(glowPic("puff" + col, 32, g => { const q = g.createRadialGradient(0, 0, 0, 0, 0, 16); q.addColorStop(0, `rgba(${col},0.95)`); q.addColorStop(1, `rgba(${col},0)`); g.fillStyle = q; g.fillRect(-16, -16, 32, 32); }), X1 - r, Y1 - r, r * 2, r * 2); } x.globalAlpha = 1;
    } else if (o.type === "flag" || o.type === "cloth") {
      const c = night ? mixHex(o.col, "#2a2a4a", 0.26) : o.col, N = 12, sl = o.slope || 0, amp = o.type === "flag" ? 0.3 : 0.2, ph = (i) => t * 2.1 - i * 0.62 + n, off = (i, u) => Math.sin(ph(i) - u * 0.5) * amp * i, pt = (i, u) => [X + o.w * u + off(i, u), Y + o.h * i / N + o.w * u * sl + Math.sin(ph(i)) * 0.25 * i * 0.2 + (i === N ? Math.sin(u * 5 + n) * 0.6 : 0)];
      const g = x.createLinearGradient(0, Y, 0, Y + o.h); for (let k = 0; k <= 16; k++) { const i = k / 16 * N, sh = Math.cos(ph(i) - 0.7) * Math.min(1, i / 3 + 0.25) * 0.2; g.addColorStop(k / 16, sh > 0 ? lighter(c, sh * 0.8) : darker(c, -sh * 1.5)); }
      x.beginPath(); for (let i = 0; i <= N; i++) i ? x.lineTo(...pt(i, 0)) : x.moveTo(...pt(0, 0)); x.lineTo(...pt(N, 0.5)); for (let i = N; i >= 0; i--) x.lineTo(...pt(i, 1)); x.closePath(); x.fillStyle = g; x.fill();
      x.strokeStyle = "rgba(24,14,18,0.4)"; x.lineWidth = 0.8; x.beginPath(); for (let i = 0; i <= N; i++) i ? x.lineTo(...pt(i, 0)) : x.moveTo(...pt(0, 0)); x.lineTo(...pt(N, 0.5)); for (let i = N; i >= 0; i--) x.lineTo(...pt(i, 1)); x.stroke();
      if (o.type === "flag") { for (const u of [0.12, 0.88]) { x.beginPath(); for (let i = 0; i <= N; i++) i ? x.lineTo(...pt(i, u)) : x.moveTo(...pt(0, u)); x.strokeStyle = "rgba(255,244,220,0.35)"; x.lineWidth = 0.8; x.stroke(); } const q = pt(4.6, 0.5); x.save(); x.translate(...q); if (night) x.globalAlpha = 0.8; crest(x, o.id, Math.min(6, Math.abs(o.w) * 0.36)); x.restore(); }
      else { x.fillStyle = "#6b4a33"; for (const u of [0.12, 0.88]) { const q = pt(0, u); x.fillRect(q[0] - 0.8, q[1] - 1.8, 1.6, 3.6); } }
    } else if (o.type === "clock") {
      const d = new Date(), mn = d.getMinutes() + d.getSeconds() / 60, hr = d.getHours() % 12 + mn / 60, c = night ? "#3b2f38" : "#33282a"; x.save(); x.translate(X, Y); x.transform(1, 0.5 * o.m, 0, 1, 0, 0); x.lineCap = "round";
      for (const [a, len, w] of [[hr / 12, 0.52, 0.13], [mn / 60, 0.8, 0.085]]) { x.save(); x.rotate(a * Math.PI * 2); x.beginPath(); x.moveTo(0, o.r * 0.12); x.lineTo(0, -o.r * len); x.strokeStyle = c; x.lineWidth = o.r * w; x.stroke(); x.restore(); }
      x.beginPath(); x.arc(0, 0, o.r * 0.11, 0, 7); x.fillStyle = "#c08a34"; x.fill(); x.restore();
    } else if (o.type === "pool") {
      const u = t / 7 + n * 0.41, k = Math.floor(u), p = (u - k) * 2.2; if (p < 1) { const a = rnd(n, k, "pl") * 6.28; for (const d of [0, 0.25]) if (p > d) { x.beginPath(); x.ellipse(X + Math.cos(a) * o.rx * 0.4, Y + Math.sin(a) * o.ry * 0.35, (p - d) * 13, (p - d) * 5.6, 0, 0, 7); x.strokeStyle = `rgba(226,246,248,${0.42 * (1 - p)})`; x.lineWidth = 1; x.stroke(); } }
    } else if (o.type === "falls") {
      // two drops: down the face of the rock to the ledge, then over its edge into the pool
      const w = night ? "150,194,214" : "214,234,234", deep = night ? "74,124,146" : "104,164,170";
      for (const [y0, y1, a0, a1, n0, soft] of [[Y - 47, Y - 22, 2.2, 4.6, 7, 1], [Y - 21, Y + 7, 6, 7.6, 11, 0]]) {
        const H = y1 - y0, hw = (q) => a0 + (a1 - a0) * q, wob = (q, d) => Math.sin(q * 6 + d * 2 + t * 1.6) * 0.45, shape = () => { x.beginPath(); for (let i = 0; i <= 8; i++) { const q = i / 8; x.lineTo(X - hw(q) + wob(q, -1), y0 + H * q + (soft ? 0 : (1 - q) * Math.abs(-1) * 0.8)); } x.quadraticCurveTo(X, y1 + 1.6, X + hw(1) + wob(1, 1), y1); for (let i = 7; i >= 0; i--) { const q = i / 8; x.lineTo(X + hw(q) + wob(q, 1), y0 + H * q); } x.quadraticCurveTo(X, y0 - (soft ? 1.6 : -1.4), X - hw(0), y0); x.closePath(); };
        x.save(); shape(); x.clip();
        const g = x.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(${deep},${soft ? 0.25 : 0.9})`); g.addColorStop(0.22, `rgba(${deep},0.85)`); g.addColorStop(1, `rgba(${w},0.72)`); x.fillStyle = g; x.fillRect(X - 12, y0 - 3, 24, H + 6);
        // strands of lighter water sliding down, thicker in the middle
        for (let i = 0; i < n0; i++) { const d = (i + 0.5) / n0 * 2 - 1, p = (t * (0.55 + rnd(i, 1, "wf") * 0.35) + rnd(i, 2, "wf")) % 1.35 - 0.2, L = 0.3 + rnd(i, 3, "wf") * 0.25, at = (q) => [X + d * hw(q) * 0.92 + wob(q, d) * 0.6, y0 + H * q]; x.beginPath(); x.moveTo(...at(p)); x.quadraticCurveTo(...at(p + L * 0.5), ...at(p + L)); x.strokeStyle = `rgba(${w},${0.62 * (1 - Math.abs(d) * 0.4)})`; x.lineWidth = 1.1; x.lineCap = "round"; x.stroke(); }
        x.restore();
      }
      // where it lands: a little froth on the ledge, more in the pool, and rings going out
      for (const [y, n0, sp] of [[Y - 21.4, 4, 4.5], [Y + 7, 8, 8]]) for (let i = 0; i < n0; i++) { const p = (t * 0.6 + rnd(i, y > Y ? 4 : 5, "wf")) % 1; x.beginPath(); x.ellipse(X + (i / (n0 - 1) - 0.5) * 2 * sp, y + p * 1.6, 1 + p * 1.8, 0.6 + p * 0.8, 0, 0, 7); x.fillStyle = `rgba(${w},${0.6 * Math.sin(p * 3.14)})`; x.fill(); }
      for (let i = 0; i < 3; i++) { const p = (t * 0.32 + i / 3) % 1; x.beginPath(); x.ellipse(X - p * 3, Y + 9 + p * 5, 6 + p * 13, 2 + p * 5, 0, 0.15, 3); x.strokeStyle = `rgba(${w},${0.4 * (1 - p) * Math.min(1, p * 6)})`; x.lineWidth = 0.9; x.stroke(); }
    }
  });
}

// ── TREES, LAMPS AND EVERYTHING IN THE SHOP ────────────────────────────────
// Each is drawn standing on (0, 0).
function drawThing(x, kind) {
  const ball = (X, Y, r, c) => { x.beginPath(); x.arc(X, Y, r, 0, 7); x.fillStyle = c; x.fill(); };
  const oval = (X, Y, a, b, c) => { x.beginPath(); x.ellipse(X, Y, a, b, 0, 0, 7); x.fillStyle = c; x.fill(); };
  const ln = (pts, c, w) => { x.beginPath(); pts.forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); x.strokeStyle = c; x.lineWidth = w; x.lineCap = "round"; x.lineJoin = "round"; x.stroke(); };
  const shape = (pts, c) => { x.beginPath(); pts.forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); x.closePath(); x.fillStyle = c; x.fill(); };
  const block = (X, Y, a, h, c) => { shape([[X - a, Y - a / 2], [X, Y], [X, Y - h], [X - a, Y - a / 2 - h]], c); shape([[X, Y], [X + a, Y - a / 2], [X + a, Y - a / 2 - h], [X, Y - h]], darker(c, 0.24)); shape([[X - a, Y - a / 2 - h], [X, Y - h], [X + a, Y - a / 2 - h], [X, Y - a - h]], lighter(c, 0.2)); };
  // a soft round crown: broad clumps, then lots of small dabs of leaf or petal
  const leafy = (dark, main, light, blossom) => {
    const bark = blossom ? "#5c4338" : "#6b4a33", wide = blossom ? 1.16 : 1;
    ln([[0, 0], [-2, -12], [2, -26]], bark, 6.5); ln([[0, -14], [-13 * wide, -30]], bark, 3.6); ln([[1, -13], [14 * wide, -29]], bark, 3.6);
    const clumps = [[-18, -34, 12], [18, -33, 12], [-2, -36, 13], [-12, -47, 13], [12, -46, 13], [0, -55, 12]].map(([a, b, r]) => [a * wide, b, r]);
    for (const [a, b, r] of clumps) oval(a, b + 2.5, r * 1.12, r * 0.92, dark);
    for (const [a, b, r] of clumps) oval(a - 1, b - 1, r * 1.0, r * 0.8, main);
    clumps.forEach(([a, b, r], q) => { for (let k = 0; k < 26; k++) {
      const t = rnd(q, k, kind + "a") * 6.283, d = Math.sqrt(rnd(q, k, kind + "d")) * r * 1.08, up = Math.sin(t) * d;
      oval(a + Math.cos(t) * d, b + up * 0.86, 1.5 + rnd(q, k, "s") * 1.1, 1.2, up > r * 0.35 ? dark : up < -r * 0.1 ? light : k % 2 ? light : main);
    } });
    if (blossom) for (const [a, b] of [[-16, -3], [9, 1], [17, -5], [-7, 3]]) oval(a, b, 1.8, 1.1, light);
  };
  // loose clumps of needles or leaves, in the same hand as the round trees
  const clump = (a, b, w, h, cols, n, q) => { oval(a, b + h * 0.24, w, h * 0.82, cols[0]); oval(a - 1, b - 1, w * 0.86, h * 0.68, cols[1]); for (let k = 0; k < n; k++) { const t = rnd(q, k, kind + "a") * 6.283, d = Math.sqrt(rnd(q, k, kind + "d")) * 1.1, up = Math.sin(t) * d; oval(a + Math.cos(t) * d * w, b + up * h, 1.4 + rnd(q, k, "s") * 1.1, 1.1, up > 0.35 ? cols[0] : up < -0.15 ? cols[2] : cols[1 + k % 2]); } };
  const GRASS = ["#4f7a3f", "#6b9648", "#87ad5a"];
  // a low mound of leaves, dark underneath and light on top
  const mound = (L, cols, n) => { for (const [a, b, w, h] of L) oval(a, b + h * 0.3, w, h * 0.85, cols[0]); L.forEach(([a, b, w, h], q) => { oval(a - 0.6, b - 0.6, w * 0.84, h * 0.72, cols[1]); dabs(x, a, b, w * 1.04, h * 1.04, cols, n, kind + q); }); };
  // one open flower seen from a little above
  const bloom = (X, Y, r, n, c, eye, turn = 0) => { for (let i = 0; i < n; i++) { const t = turn + i / n * 6.283; x.save(); x.translate(X + Math.cos(t) * r * 0.62, Y + Math.sin(t) * r * 0.46); x.rotate(Math.atan2(Math.sin(t) * 0.74, Math.cos(t))); x.beginPath(); x.ellipse(0, 0, r * 0.56, r * (n > 6 ? 0.2 : 0.34), 0, 0, 7); x.fillStyle = Math.sin(t) > 0.3 ? lighter(c, 0.12) : Math.sin(t) < -0.4 ? darker(c, 0.1) : c; x.fill(); x.restore(); } oval(X, Y, r * 0.24, r * 0.2, eye); };
  // stems rising out of a tuft of grass; returns where each flower sits, back to front
  const stems = (n, h, spread) => { const L = Array.from({ length: n }, (_, i) => { const t = rnd(i, 1, kind) * 6.283, d = Math.sqrt(rnd(i, 2, kind)); return [Math.cos(t) * d * spread, Math.sin(t) * d * spread * 0.42 - 2, h * (0.75 + rnd(i, 3, kind) * 0.5), i]; }).sort((p, q) => p[1] - q[1]);
    oval(0, -0.5, spread * 1.12, spread * 0.45, "rgba(52,74,36,0.4)"); for (const [a, b, q, i] of L) { blades(x, a, b + 1, 4, q * 0.75, GRASS, kind + i, a * 0.12); ln([[a, b], [a * 1.05, b - q * 0.6], [a * 1.14, b - q]], "#5b8346", 1); } return L.map(([a, b, q, i]) => [a * 1.14, b - q, i]); };
  const wood = "#7a5236";
  switch (kind) {
    case "tree-1": { const G = ["#3b5f41", "#527f50", "#79a262"], bark = "#5e4230";
      ln([[0, 0], [-3, -10], [2, -22], [-2, -36], [1, -48]], bark, 6); ln([[-1, -16], [-13, -25]], bark, 3.2); ln([[1, -24], [14, -33]], bark, 3.2); ln([[-1, -36], [-11, -43]], bark, 2.6);
      [[-15, -27, 13, 8], [15, -35, 14, 8.5], [-1, -34, 11, 7], [-11, -46, 13, 8], [9, -50, 12, 8], [-1, -59, 12, 8.5]].forEach(([a, b, w, h], q) => clump(a, b, w, h, G, 46, q)); break; }
    case "tree-3":                         // (the old red maple: any already planted are cherries now)
    case "tree-2": leafy("#c98ba2", "#e6b0c1", "#f8dbe3", true); break;
    case "maple": leafy("#8a3527", "#b34a32", "#d47a48"); break;
    case "maple-gold": leafy("#a3722c", "#c5923c", "#dfb65c"); break;
    case "tree-4": leafy("#567f43", "#719d53", "#93ba69"); break;
    case "tree-5": {                       // a stand of bamboo: jointed canes under a cloud of narrow leaves
      const canes = [[-12, 56, -6], [-6, 68, -3], [0, 74, 1], [6, 66, 4], [12, 54, 8]], top = ([a, h, t], k) => [a + t * k * k, -h * k];
      const leaf = (X, Y, r, c) => { x.beginPath(); x.ellipse(X, Y, 4.4, 1.25, r, 0, 7); x.fillStyle = c; x.fill(); };
      const spray = (n, col, w, q) => { for (let i = 0; i < n; i++) { const [X, Y] = top(canes[i % 5], 0.42 + rnd(i, q, "bk") * 0.6), s = rnd(i, q, "bs") < 0.5 ? -1 : 1, d = rnd(i, q, "bd") * w; leaf(X + s * d, Y + d * 0.32, s * (0.35 + rnd(i, q, "br") * 0.6), col[i % col.length]); } };
      spray(90, ["#476b38", "#527a3f"], 13, 1);
      for (const c of canes) { ln([0, 0.25, 0.5, 0.75, 1].map(k => top(c, k)), "#6f8a3e", 3); ln([0, 0.25, 0.5, 0.75, 1].map(k => { const [X, Y] = top(c, k); return [X - 0.6, Y]; }), "#a3b962", 1.5); for (let i = 1; i < 6; i++) { const [X, Y] = top(c, i / 6); ln([[X - 1.7, Y], [X + 1.7, Y]], "#57702f", 0.9); } }
      spray(130, ["#66904b", "#7ca556", "#8fb465", "#5b8544"], 12, 2); break; }
    case "bush": mound([[-9, -6, 9, 7], [9, -6, 9.5, 7], [0, -5, 10, 7], [-5, -11, 9, 7], [6, -12, 8.5, 6.5], [0, -15, 8, 5.5]], ["#4c7339", "#6a9550", "#93ba69"], 34); blades(x, -14, 1, 3, 6, GRASS, "bu1", -1); blades(x, 13, 1, 3, 6, GRASS, "bu2", 1); break;
    case "flowers-1": mound([[-8, -5, 8.5, 6], [8, -5, 9, 6], [0, -5, 9, 6], [-4, -10, 8, 6], [5, -10.5, 8, 5.5]], ["#456b38", "#5b8346", "#7aa659"], 26);
      Array.from({ length: 17 }, (_, i) => { const t = rnd(i, 1, "az") * 6.283, d = Math.sqrt(rnd(i, 2, "az")); return [Math.cos(t) * d * 14, -8.5 + Math.sin(t) * d * 6.8, i]; }).sort((p, q) => p[1] - q[1]).forEach(([a, b, i]) => bloom(a, b, 3.1, 5, ["#d9688c", "#e583a2", "#cf5a80"][i % 3], "#f6c3d2", i)); break;
    case "flowers-2": stems(12, 11, 13).forEach(([a, b, i]) => bloom(a, b, 3.5, 9, "#f1ece0", "#d9a63c", i)); break;
    case "flowers-3": stems(13, 11, 13).forEach(([a, b, i]) => { bloom(a, b, 3.3, 6, "#d9a836", "#8f5f24", i); bloom(a, b - 0.5, 1.9, 5, "#e6bf55", "#a8702c", i + 0.5); }); break;
    case "flowers-4": blades(x, -6, 0, 6, 17, GRASS, "ir1", -2); blades(x, 6, 0, 6, 17, GRASS, "ir2", 2);
      stems(8, 16, 12).forEach(([a, b, i]) => { const c = ["#7a66bd", "#8c78cf", "#6b58ab"][i % 3], pet = (r, X, Y, w, h, q) => { x.save(); x.translate(a + X, b + Y); x.rotate(r); x.beginPath(); x.ellipse(0, 0, w, h, 0, 0, 7); x.fillStyle = q; x.fill(); x.restore(); };
        pet(-0.25, -1, -2.2, 1.2, 2.7, lighter(c, 0.2)); pet(0.25, 1, -2.2, 1.2, 2.7, lighter(c, 0.12)); pet(0.6, -2.4, 0.9, 1.3, 2.6, c); pet(-0.6, 2.4, 0.9, 1.3, 2.6, darker(c, 0.1)); pet(0, 0, 1.4, 1.4, 2.4, c); oval(0 + a, b + 0.7, 0.55, 1.1, "#d9b04a"); }); break;
    case "rock": boulder(x, 3, -5, 11, 14, "#8b887d"); boulder(x, -10, -1, 9.5, 10, "#97938a"); boulder(x, 13, 0, 7.5, 7.5, "#7f7c73"); boulder(x, 2, 3, 6, 5, "#9b978c");
      dabs(x, 1, -17, 6, 2, ["#5c7a40", "#7b9a50", "#97b465"], 26, "ms1"); dabs(x, -12, -10, 4.5, 1.6, ["#5c7a40", "#7b9a50", "#97b465"], 18, "ms2"); blades(x, -18, 1, 4, 8, GRASS, "rk1", -1.5); blades(x, 8, 4, 4, 7, GRASS, "rk2", 1); break;
    case "lantern": block(0, 4, 12, 5, "#a9a496"); block(0, -2, 5, 16, "#b4afa1"); block(0, -17, 10, 4, "#a9a496"); block(0, -21, 7, 11, "#b9b4a6"); shape([[-5, -25], [-1.5, -23], [-1.5, -31], [-5, -33]], "#ffdc86"); shape([[1.5, -23], [5, -25], [5, -33], [1.5, -31]], "#f0c263"); shape([[-15, -35], [0, -27], [15, -35], [0, -48]], "#8d897d"); shape([[-15, -35], [0, -27], [0, -48]], "#a5a194"); ball(0, -49, 3, "#b9b4a6"); break;
    case "street-lamp": block(0, 2, 6, 5, "#8d897d"); ln([[0, -4], [0, -36]], "#4c3728", 4); block(0, -34, 7, 14, "#5b4230"); shape([[-5.5, -37.5], [-1.5, -35.5], [-1.5, -45], [-5.5, -47]], "#ffe08e"); shape([[1.5, -35.5], [5.5, -37.5], [5.5, -47], [1.5, -45]], "#f3c566"); shape([[-11, -50], [0, -44], [11, -50], [0, -60]], "#3f3236"); shape([[-11, -50], [0, -44], [0, -60]], "#574549"); break;
    case "bench": { const q = isoPen(x, false), { P } = q, w = 0.55, d = 0.19, tr = "#4e3628", red = "#ab4133";
      q.poly([P(-w, d), P(w, d), P(w + 0.16, d - 0.1), P(w + 0.16, -d - 0.02), P(w, -d)], "rgba(38,40,24,0.28)", false);
      for (const [a, b] of [[-0.42, -0.12], [0.42, -0.12], [-0.42, 0.12], [0.42, 0.12]]) q.box(a - 0.035, b - 0.035, a + 0.035, b + 0.035, 0, 9, tr);
      q.pane("y", 0.12, -0.42, 0.42, 3, 5, darker(tr, 0.1), false);
      q.box(-w, -d, w, d, 9, 11.4, "#7d5a40", "#94694a");
      // a red felt laid over it, hanging a little at the front
      const a = 0.42; q.poly([P(-a, -d, 11.8), P(a, -d, 11.8), P(a, d + 0.01, 11.8), P(-a, d + 0.01, 11.8)], lighter(red, 0.1), false);
      for (let i = 0; i < 9; i++) { const u0 = -a + i / 9 * a * 2, u1 = -a + (i + 1) / 9 * a * 2, sh = Math.cos(i * 1.8); q.poly([P(u0, d + 0.015, 11.8), P(u1, d + 0.015, 11.8), P(u1, d + 0.025, 6.6 + Math.sin(i * 1.8 + 1.8) * 0.4), P(u0, d + 0.025, 6.6 + Math.sin(i * 1.8) * 0.4)], sh > 0 ? lighter(red, sh * 0.06) : darker(red, -sh * 0.16), false); }
      q.line([P(-a + 0.02, d + 0.03, 7.7), P(a - 0.02, d + 0.03, 7.7)], "rgba(222,184,120,0.75)", 0.8); for (const u of [-a + 0.05, a - 0.05]) q.line([P(u, -d, 11.9), P(u, d, 11.9)], "rgba(222,184,120,0.55)", 0.7); break; }
    case "fence": { const q = isoPen(x, false), { P } = q, tr = "#6b4c37", bar = "#8c6849";
      q.poly([P(-0.62, 0.03), P(0.62, 0.03), P(0.74, -0.16), P(-0.5, -0.16)], "rgba(38,40,24,0.2)", false);
      const rail = (z) => { q.box(-0.66, -0.022, 0.66, 0.022, z, z + 2.6, bar); };
      for (let i = 0; i < 10; i++) { const u = -0.56 + i * 0.1244, h = 17.5 + rnd(i, 1, "fc") * 1.2; q.box(u - 0.026, -0.05, u + 0.026, -0.024, 1, h, ["#8f6d4e", "#85644a", "#977555"][i % 3]); }
      rail(4.5); rail(12.5);
      for (const u of [-0.6, 0, 0.6]) { q.box(u - 0.05, -0.05, u + 0.05, 0.05, 0, 20, tr); q.box(u - 0.075, -0.075, u + 0.075, 0.075, 20, 22, darker(tr, 0.15)); for (const z of [5.6, 13.6]) { const [X, Y] = P(u, 0.052, z); oval(X, Y, 0.8, 0.8, "#3a332c"); } blades(x, ...P(u, 0.1), 4, 5.5, GRASS, "fg" + u, 0.6); } break; }
    case "signpost": { const q = isoPen(x, false), { P } = q, tr = "#5c4030";
      q.poly([P(-0.05, 0.06), P(0.06, 0.06), P(0.36, -0.16), P(0.26, -0.24)], "rgba(38,40,24,0.22)", false);
      q.box(-0.055, -0.055, 0.055, 0.055, 0, 47, tr);
      // two planks, cut to a point the way they send you
      const plank = (z, dir, c, L) => { const y = 0.075, h = 9, p = 0.12, a0 = dir > 0 ? -0.36 : -L, a1 = dir > 0 ? L : 0.36, F = (a, t, o = 0) => P(a, y - o, z + t), out = dir > 0 ? [F(a0, 0), F(a1 - p, 0), F(a1, h / 2), F(a1 - p, h), F(a0, h)] : [F(a0 + p, 0), F(a1, 0), F(a1, h), F(a0 + p, h), F(a0, h / 2)];
        q.poly(dir > 0 ? [F(a0, h), F(a1 - p, h), F(a1 - p, h, 0.06), F(a0, h, 0.06)] : [F(a0 + p, h), F(a1, h), F(a1, h, 0.06), F(a0 + p, h, 0.06)], lighter(c, 0.25)); if (dir > 0) q.poly([F(a1, h / 2), F(a1 - p, h), F(a1 - p, h, 0.06), F(a1, h / 2, 0.06)], lighter(c, 0.1)); else q.poly([F(a1, 0), F(a1, h), F(a1, h, 0.06), F(a1, 0, 0.06)], darker(c, 0.3));
        q.poly(out, c); for (const t of [2.6, 6.4]) q.line([F(a0 + p, t), F(a1 - p, t + 0.2)], darker(c, 0.14), 0.5);
        // brushed lettering
        const m = (a0 + a1) / 2 - 0.16; for (let i = 0; i < 3; i++) { const u = m + i * 0.15; q.line([F(u, 6.6), F(u + 0.09, 6.6)], "#33241b", 1); q.line([F(u + 0.045, 7.2), F(u + 0.045, 2)], "#33241b", 1); q.line(i % 2 ? [F(u + 0.045, 4.4), F(u, 2.3)] : [F(u, 4.2), F(u + 0.09, 4.2)], "#33241b", 0.9); if (i !== 1) q.line([F(u + 0.045, 4.4), F(u + 0.09, 2.3)], "#33241b", 0.9); }
        for (const t of [2.4, 6.6]) { const [X, Y] = F(0, t); oval(X, Y, 0.7, 0.7, "#3a332c"); } };
      plank(17, -1, "#8f6d4e", 0.62); plank(30, 1, "#9a7756", 0.62);
      x.save(); x.scale(0.4, 0.4); q.roof([-0.56, -0.44, 0.56, 0.44], [-0.56, 0, 0.56, 0], 113, 17, "#56606c", { trim: tr, wall: "#7b5a42", gable: "x", lift: 0 }); x.restore();
      boulder(x, -4.5, 1, 4.5, 4, "#8f8b80"); boulder(x, 4.5, 1.5, 4.2, 3.6, "#827e74"); boulder(x, 0.5, 3.5, 4, 3, "#9b978c"); blades(x, -9, 2, 4, 7, GRASS, "sg1", -1); blades(x, 9, 2.5, 4, 6, GRASS, "sg2", 1); break; }
    case "flower-planter": { const q = isoPen(x, false), { P } = q, w = 0.44, d = 0.24, c = "#80593f";
      q.poly([P(-w, d), P(w, d), P(w + 0.2, d - 0.12), P(w + 0.2, -d), P(w, -d)], "rgba(38,40,24,0.28)", false);
      q.box(-w, -d, w, d, 1, 12, c, "#4a3728"); for (const z of [4.6, 8.3]) { q.line([P(-w, d, z), P(w, d, z), P(w, -d, z)], darker(c, 0.3), 0.8); }
      for (const [a, b] of [[-w, d], [w, d], [w, -d]]) q.box(a - 0.04, b - 0.04, a + 0.04, b + 0.04, 0, 13.4, darker(c, 0.18));
      const rim = "#94694a"; q.pane("y", d + 0.02, -w - 0.02, w + 0.02, 11, 13, rim); q.pane("x", w + 0.02, -d - 0.02, d + 0.02, 11, 13, rim);
      mound([-0.3, 0, 0.3].flatMap(a => [[...P(a, -0.08, 15), 8, 5.5], [...P(a, 0.1, 14.5), 7.5, 5]]), ["#456b38", "#5f8a49", "#86ad5c"], 22);
      Array.from({ length: 15 }, (_, i) => { const p = P(-0.4 + rnd(i, 1, "pl") * 0.8, -0.18 + rnd(i, 2, "pl") * 0.34, 16.5 + rnd(i, 3, "pl") * 4); return [...p, i]; }).sort((p, q) => p[1] - q[1]).forEach(([a, b, i]) => bloom(a, b, 2.8, 5, ["#d9688c", "#f1ece0", "#8c78cf", "#e583a2"][i % 4], "#d9a63c", i)); break; }
    case "stone-path": [[-14, -4, 9.5, 5], [3, -9, 9, 4.6], [-1, 4, 10, 5.2], [16, 0, 8.5, 4.6]].forEach(([a, b, w, h], q) => {
        // flat, worn stones set into the grass: a rough outline, a lit top, a dark edge
        const edge = (k, dy) => { x.beginPath(); const n = 8, at = (i) => { const t = (i % n) / n * 6.283 + q, d = 0.88 + rnd(q, i % n, "sp") * 0.2; return [a + Math.cos(t) * w * d * k, b + dy + Math.sin(t) * h * d * k]; }, m = (i) => { const u = at(i), v = at(i + 1); return [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2]; }; x.moveTo(...m(n - 1)); for (let i = 0; i < n; i++) x.quadraticCurveTo(...at(i), ...m(i)); x.closePath(); }, c = ["#a19c8f", "#948f83", "#aba698", "#9a9589"][q];
        edge(1.14, 1.6); x.fillStyle = "rgba(58,72,36,0.45)"; x.fill(); edge(1, 2); x.fillStyle = darker(c, 0.34); x.fill(); edge(1, 0); x.fillStyle = c; x.fill(); x.save(); x.clip(); edge(0.86, -0.7); x.fillStyle = lighter(c, 0.16); x.fill(); dabs(x, a, b, w, h, [darker(c, 0.14), lighter(c, 0.04), lighter(c, 0.3)], 24, "st" + q); dabs(x, a - w * 0.7, b + h * 0.5, 3.5, 1.6, ["#6f8a4a", "#7f9a55", "#8fa962"], 9, "sm" + q); x.restore(); blades(x, a + w * (q % 2 ? 0.95 : -0.95), b + h * 0.6, 4, 5, GRASS, "sb" + q, 0); }); break;
    case "well": {
      // built like the mill: laid stone, timber posts, a tiled roof, and a bucket on a rope
      x.save(); x.scale(0.6, 0.6);
      const q = isoPen(x, false), { P } = q, w = 0.6, k = 0.68, h = 0.42, st = "#918c80", tr = "#5c4030", wall = 22, top = 27;
      for (let i = 0; i < 12; i++) { const t = i / 12 * 6.283 + 0.2, [X, Y] = P(Math.cos(t) * 1.02, Math.sin(t) * 1.02); oval(X, Y + 1.6, 12, 6, "#6f6c5f"); oval(X, Y, 12, 6, ["#a19c8f", "#948f83", "#aca799"][i % 3]); }
      q.poly([P(-w, w), P(w, w), P(w + 0.42, w - 0.06), P(w + 0.42, -w + 0.3), P(w, -w)], "rgba(38,40,24,0.3)", false);
      q.pane("y", w, -w, w, 0, wall, st); q.pane("x", w, -w, w, 0, wall, st);
      for (let r = 0; r < 4; r++) for (let i = -1; i < 5; i++) { const g = 1.2 / 4, a = Math.max(-w, -w + (i + (r % 2) * 0.5) * g + 0.012), b = Math.min(w, -w + (i + 1 + (r % 2) * 0.5) * g - 0.012); if (b - a < 0.05) continue; const z = r * 5.5 + 0.4, c = ["#a19c8f", "#858177", "#959086", "#aaa598"][(i * 3 + r * 5 + 8) % 4]; q.pane("y", w, a, b, z, z + 4.8, c, false); q.pane("x", w, a, b, z, z + 4.8, c, false); }
      for (let i = 0; i < 26; i++) { const f = i % 2, a = -w + rnd(i, 1, "wl") * 1.2, z = rnd(i, 2, "wl") ** 2 * 13, [X, Y] = f ? P(a, w, z) : P(w, a, z); oval(X, Y, 2.2, 1.3, ["rgba(94,120,62,0.7)", "rgba(120,146,78,0.6)"][i % 4 > 1 ? 1 : 0]); }
      // the rim, and down inside it to the water
      q.box(-k, -k, k, k, wall, top, "#a5a094", "#bdb8ab"); for (const u of [-0.24, 0.24]) { q.line([P(u, k, wall), P(u, k, top), P(u, h, top)], "rgba(70,66,56,0.5)", 1); q.line([P(k, u, wall), P(k, u, top), P(h, u, top)], "rgba(70,66,56,0.5)", 1); q.line([P(u, -k, top), P(u, -h, top)], "rgba(70,66,56,0.4)", 1); q.line([P(-k, u, top), P(-h, u, top)], "rgba(70,66,56,0.4)", 1); }
      const hole = [P(-h, -h, top), P(h, -h, top), P(h, h, top), P(-h, h, top)];
      x.save(); x.beginPath(); hole.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); x.clip();
      q.pane("y", -h, -h, h, 0, top, "#6b675d", false); q.pane("x", -h, -h, h, 0, top, "#57544c", false); for (const z of [20, 14]) q.line([P(-h, h, z), P(-h, -h, z), P(h, -h, z)], "rgba(30,28,24,0.45)", 1);
      q.poly([P(-h, -h, 15), P(h, -h, 15), P(h, h, 15), P(-h, h, 15)], "#2c5f68", false); { const [X, Y] = P(-0.02, 0.0, 15); oval(X - 5, Y + 2, 8, 2.2, "rgba(150,196,198,0.45)"); oval(X + 6, Y + 5, 5, 1.3, "rgba(150,196,198,0.3)"); } x.restore();
      q.line([...hole, hole[0]], "#5f5b50", 1.2);
      // posts, the roller with its crank, the rope and bucket
      const post = (a) => { q.box(a - 0.06, -0.06, a + 0.06, 0.06, top, 70, tr); q.box(a - 0.1, -0.1, a + 0.1, 0.1, top, top + 4, "#4a3326"); };
      post(-0.55);
      const A = P(-0.5, 0, 52), B = P(0.5, 0, 52); q.line([A, B], "#4a3326", 7); q.line([[A[0], A[1] - 1.2], [B[0], B[1] - 1.2]], "#94694a", 3.4);
      for (let i = 0; i < 5; i++) { const [X, Y] = P(-0.08 + i * 0.04, 0, 52); q.line([[X, Y - 3.6], [X + 0.6, Y + 3.6]], "#cdb98c", 1.5); }
      const R = P(0, 0, 50); q.line([R, [R[0], R[1] + 13]], "#cdb98c", 1.6);
      { const X = R[0], Y = R[1] + 27, g = x.createLinearGradient(X - 7, 0, X + 7, 0); g.addColorStop(0, "#b3835a"); g.addColorStop(0.5, "#94694a"); g.addColorStop(1, "#5f412e"); x.beginPath(); x.ellipse(X, Y - 11, 6.4, 7, 0, Math.PI, 0); x.strokeStyle = "#4a4038"; x.lineWidth = 1.3; x.stroke(); x.beginPath(); x.moveTo(X - 7, Y - 11); x.lineTo(X - 5.4, Y); x.quadraticCurveTo(X, Y + 3, X + 5.4, Y); x.lineTo(X + 7, Y - 11); x.closePath(); x.fillStyle = g; x.fill(); for (const u of [-8, -2.6]) { x.beginPath(); x.ellipse(X, Y + u, 6.4 + u * -0.06, 2.4, 0, 0, Math.PI); x.strokeStyle = "#4a4038"; x.lineWidth = 1.3; x.stroke(); } oval(X, Y - 11, 7, 2.8, "#6b4a35"); oval(X, Y - 10.6, 5.4, 2, "#3b737b"); }
      post(0.55);
      { const c = P(0.68, 0, 52); q.line([B, c, [c[0], c[1] + 9], [c[0] + 5, c[1] + 11.5]], "#3d3733", 2.4); }
      // roof
      q.line([P(-0.62, 0, 68), P(0.62, 0, 68)], tr, 5);
      const E = [-0.92, -0.72, 0.92, 0.72]; q.roof(E, [E[0], 0, E[2], 0], 64, 25, "#56606c", { trim: tr, wall: "#7b5a42", gable: "x", lift: 0 });
      // a few tufts where the grass meets the stone
      for (const [a, b] of [[-0.75, 1.08], [0.35, 1.16], [1.18, 0.25], [1.05, -0.65]]) blades(x, ...P(a, b), 5, 11, ["#5d8640", "#7ba352", "#94b867"], "wt" + a, 1);
      x.restore(); break; }
    case "pond": {                         // a small koi pond, made the same way as the big one
      const N = 11, at = Array.from({ length: N }, (_, i) => { const t = i / N * 6.283, d = 0.92 + rnd(i, 1, "kp") * 0.14; return [Math.cos(t) * 33 * d, Math.sin(t) * 15.5 * d]; }), m = (i, k) => [(at[i % N][0] + at[(i + 1) % N][0]) / 2 * k, (at[i % N][1] + at[(i + 1) % N][1]) / 2 * k], shore = (k, dy = 0) => { x.beginPath(); x.moveTo(m(N - 1, k)[0], m(N - 1, k)[1] + dy); for (let i = 0; i < N; i++) x.quadraticCurveTo(at[i][0] * k, at[i][1] * k + dy, m(i, k)[0], m(i, k)[1] + dy); x.closePath(); };
      shore(1.24, 2); x.fillStyle = "rgba(74,96,50,0.45)"; x.fill(); shore(1.13, 1.5); x.fillStyle = "#7d725a"; x.fill(); shore(1.05, 0.8); x.fillStyle = "#5b523f"; x.fill();
      x.save(); shore(1); x.clip(); x.save(); x.scale(1, 0.46); const g = x.createRadialGradient(0, 4, 3, 0, 0, 35); g.addColorStop(0, "#1f5866"); g.addColorStop(0.55, "#33797f"); g.addColorStop(0.85, "#579f9d"); g.addColorStop(1, "#8abdae"); x.fillStyle = g; x.fillRect(-42, -42, 84, 84); x.restore();
      for (let i = 0; i < 30; i++) { const t = rnd(i, 2, "kp") * 6.283, d = 0.84 + rnd(i, 3, "kp") * 0.14; oval(Math.cos(t) * 33 * d, Math.sin(t) * 15.5 * d, 1.1 + rnd(i, 4, "kp"), 0.7, i % 2 ? "rgba(206,214,190,0.35)" : "rgba(60,74,64,0.32)"); }
      shore(1.04, -2); x.strokeStyle = "rgba(14,38,44,0.4)"; x.lineWidth = 4; x.stroke();
      // koi, just under the surface: a tapering body, fins, a fanned tail, patches of colour
      for (const [a, b, r, c, p] of [[-9, 1, 0.35, "#e4ddcf", "#c9643a"], [7, 5, 2.75, "#c96f3c", "#e8dccb"], [4, -5, -0.3, "#dcd6c8", "#3c4348"]]) { x.save(); x.translate(a, b); x.scale(1, 0.62); x.rotate(r); x.globalAlpha = 0.3; x.beginPath(); x.ellipse(1, 4, 7, 2.2, 0, 0, 7); x.fillStyle = "#0f2f36"; x.fill(); x.globalAlpha = 0.92;
        x.fillStyle = lighter(c, 0.1); x.beginPath(); x.moveTo(-5.5, 0); x.quadraticCurveTo(-9, -0.6, -11, -3.4); x.quadraticCurveTo(-9.6, 0, -10.6, 3.2); x.quadraticCurveTo(-8.6, 0.8, -5.5, 0); x.fill(); for (const k of [-1, 1]) { x.beginPath(); x.moveTo(2.6, k * 1.6); x.quadraticCurveTo(1.6, k * 4.6, -0.8, k * 4.4); x.quadraticCurveTo(0, k * 2.4, 0.6, k * 1.6); x.fill(); }
        x.beginPath(); x.moveTo(7.6, 0); x.bezierCurveTo(6.4, -3, 0, -3.1, -7, -0.5); x.lineTo(-7, 0.5); x.bezierCurveTo(0, 3.1, 6.4, 3, 7.6, 0); x.closePath(); x.fillStyle = c; x.fill(); x.save(); x.clip(); x.fillStyle = p; for (const [u, v, w] of [[4.2, -0.5, 1.9], [-0.4, 0.7, 2.1], [-4.6, -0.3, 1.3]]) { x.beginPath(); x.ellipse(u, v, w, w * 0.8, 0, 0, 7); x.fill(); } x.restore(); x.restore(); }
      for (const [a, b, r] of [[17, -4, 5], [21.5, 1, 3.6], [-19, 6, 4.4]]) { oval(a, b + 0.9, r, r * 0.5, "rgba(16,44,46,0.35)"); x.beginPath(); x.moveTo(a, b); x.ellipse(a, b, r, r * 0.5, 0, 0.5, 6.1); x.closePath(); x.fillStyle = "#5d8f4c"; x.fill(); for (let i = 0; i < 5; i++) { const t = 1 + i; ln([[a, b], [a + Math.cos(t) * r * 0.8, b + Math.sin(t) * r * 0.4]], "rgba(150,186,110,0.55)", 0.5); } }
      bloom(17, -5.6, 3.3, 8, "#e9b3c6", "#e8c65c", 0.2); bloom(17, -6.6, 2, 6, "#f5d6e0", "#e8c65c", 0.5); x.restore();
      Array.from({ length: 20 }, (_, i) => { const t = i / 20 * 6.283 + rnd(i, 5, "kp") * 0.16, w = 3.6 + rnd(i, 6, "kp") * 2.8; return [Math.cos(t) * 35.5, Math.sin(t) * 17 + 1.8, w, i]; }).sort((p, q) => p[1] - q[1]).forEach(([a, b, w, i]) => { if (i % 9 === 4) blades(x, a, b + 1, 6, 13, GRASS, "kr" + i, a > 0 ? 1.5 : -1.5); else boulder(x, a, b, w, w * (0.7 + rnd(i, 7, "kp") * 0.3), ["#8d897e", "#7c7b74", "#9c978a"][i % 3]); }); break; }
    case "mill": {
      // a proper water mill: stone below, timber frame above, tiled roof
      const q = isoPen(x, false), y = 0.62, w = 0.78, st = "#918c80", wl = "#e2d4b8", tr = "#54392a";
      q.poly([q.P(-w - 0.1, y + 0.15), q.P(w + 0.45, y + 0.15), q.P(w + 0.45, -w + 0.1), q.P(w, -w)], "rgba(38,40,24,0.28)", false);
      q.pane("y", y, -w, w, 0, 17, st); q.pane("x", w, -w, y, 0, 17, st);
      for (let r = 0; r < 4; r++) for (let i = 0; i < 9; i++) { const u = -w + 0.02 + (i + (r % 2) * 0.5) * 0.18, z = r * 4.3 + 0.4, c = ["#a19c8f", "#858177", "#959086", "#aaa598"][(i * 3 + r * 5) % 4]; if (u + 0.16 < w) q.pane("y", y, u, u + 0.16, z, z + 3.7, c, false); if (u + 0.16 < y) q.pane("x", w, u, u + 0.16, z, z + 3.7, c, false); }
      q.pane("y", y, -w, w, 17, 39, wl); q.pane("x", w, -w, y, 17, 39, wl);
      for (const h of [[17, 20], [36, 39]]) { q.pane("y", y, -w, w, h[0], h[1], tr, false); q.pane("x", w, -w, y, h[0], h[1], tr, false); }
      for (const u of [-w, -0.03, w - 0.07]) q.pane("y", y, u, u + 0.07, 17, 39, tr, false); for (const u of [-w, -0.1, y - 0.07]) q.pane("x", w, u, u + 0.07, 17, 39, tr, false);
      q.line([q.P(-w, y, 20), q.P(-0.03, y, 36)], tr, 2); q.pane("y", y, 0.22, 0.58, 23, 34, tr); q.pane("y", y, 0.26, 0.54, 24.5, 32.5, "#ffe9b0", false); q.line([q.P(0.4, y, 24.5), q.P(0.4, y, 32.5)], tr, 1.1);
      q.pane("x", w, 0.08, 0.5, 0, 24, tr); q.pane("x", w, 0.12, 0.46, 0, 22, "#6f4c33", false); for (const u of [0.2, 0.29, 0.38]) q.line([q.P(w, u, 0), q.P(w, u, 22)], "rgba(30,18,12,0.5)", 0.8); q.pane("x", w, -0.58, -0.26, 23, 34, tr); q.pane("x", w, -0.54, -0.3, 24.5, 32.5, "#ffe9b0", false); q.line([q.P(w, -0.42, 24.5), q.P(w, -0.42, 32.5)], tr, 1.1);
      const e = 0.24, c = (y - w) / 2; q.roof([-w - e, -w - e, w + e, y + e], [-w - e, c, w + e, c], 37, 27, "#6d6259", { trim: tr, wall: wl, gable: "x", lift: 0 });
      // sacks of grain by the door
      for (const [a, b, r] of [[1.0, -0.12, 5.6], [1.06, 0.16, 5.2], [1.0, 0.0, 5]]) { const [X, Y] = q.P(a, b, r === 5 ? 7 : 0), g = x.createLinearGradient(X - r, 0, X + r, 0); g.addColorStop(0, "#ab9d7c"); g.addColorStop(1, "#75674a"); x.fillStyle = g; x.beginPath(); x.moveTo(X - r, Y); x.quadraticCurveTo(X - r * 1.1, Y - r * 1.5, X - r * 0.3, Y - r * 1.7); x.lineTo(X + r * 0.3, Y - r * 1.7); x.quadraticCurveTo(X + r * 1.1, Y - r * 1.5, X + r, Y); x.quadraticCurveTo(X, Y + r * 0.4, X - r, Y); x.fill(); ln([[X - r * 0.35, Y - r * 1.65], [X + r * 0.35, Y - r * 1.65]], "#6d5432", 1.6); } break; }
    case "ditch": ditchStones(x, 1, (u, v) => [(u - v) * TW2, (u + v) * TH2]); break;
    case "gate": break;
    default: ball(0, -8, 8, "#719d53");
  }
}

// ── SOLID THINGS ───────────────────────────────────────────────────────────
// A very small 3D sculptor. Shapes are built from rings and boxes, lit from the
// left like the houses, given a real cast shadow, and turned into a picture
// once. Used for the villagers and for the great signs on the roofs.
//   model space: x = forward, y = to its left, z = up
const SUN3 = (() => { const v = [-0.5, 0.46, 0.73], l = Math.hypot(...v); return v.map(q => q / l); })();
const hex3 = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const v3 = { add: (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, lerp: (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k] };
function sculptor() {
  const V = [], T = [], M = [];            // vertices (x y z nx ny nz u v), triangles (a b c material), materials
  // a material is a colour, or a painter: (u, v) => [r, g, b] or null for "nothing here"
  const mat = (c, o = {}) => { M.push({ rgb: typeof c === "string" ? hex3(c) : typeof c === "function" ? null : c, paint: typeof c === "function" ? c : null, gloss: 0, glow: 0, ...o }); return M.length - 1; };
  const grid = (pts, uv, m, wrap) => {     // rows of points -> a smooth skin
    const R = pts.length, C = pts[0].length, base = V.length / 8;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const L = pts[r][wrap ? (c - 1 + C - 1) % (C - 1) : Math.max(0, c - 1)], Q = pts[r][wrap ? (c + 1) % (C - 1) : Math.min(C - 1, c + 1)], U = pts[Math.min(R - 1, r + 1)][c], D = pts[Math.max(0, r - 1)][c];
      let n = v3.cross(v3.sub(Q, L), v3.sub(U, D)); if (Math.hypot(...n) < 1e-6) n = [0, 0, r > R / 2 ? 1 : -1]; n = v3.unit(n);
      const p = pts[r][c], t = uv(r, c); V.push(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1]);
    }
    for (let r = 0; r < R - 1; r++) for (let c = 0; c < C - 1; c++) { const a = base + r * C + c, b = a + 1, d = a + C, e = d + 1; T.push(a, b, e, m, a, e, d, m); }
  };
  // rings stacked up: each is { c: centre, a: half-width vector, b: half-depth vector, v }
  const loft = (rings, m, o = {}) => {
    const n = o.seg || 20, wob = o.wob, rows = rings.map((q, i) => Array.from({ length: n + 1 }, (_, k) => { const t = (k % n) / n * 6.28318, s = wob ? wob(t, q.v ?? i, i) : 1, ca = Math.cos(t) * s, sa = Math.sin(t) * s; return [q.c[0] + q.a[0] * ca + q.b[0] * sa, q.c[1] + q.a[1] * ca + q.b[1] * sa, q.c[2] + q.a[2] * ca + q.b[2] * sa]; }));
    grid(rows, (r, c) => [c / n * 6.28318, rings[r].v ?? r], m, true);
    if (o.cap !== false) for (const [i, s] of [[0, -1], [rings.length - 1, 1]]) { const q = rings[i], base = V.length / 8, N = v3.mul(v3.unit(v3.cross(q.a, q.b)), s); V.push(...q.c, ...N, 0, q.v ?? i); for (let k = 0; k <= n; k++) V.push(...rows[i][k], ...N, k / n * 6.28318, q.v ?? i); for (let k = 0; k < n; k++) s > 0 ? T.push(base, base + 1 + k, base + 2 + k, o.capMat ?? m) : T.push(base, base + 2 + k, base + 1 + k, o.capMat ?? m); }
  };
  // a limb: a round tube along a path, flat[] squeezes it
  const tube = (path, rad, m, o = {}) => {
    const rings = path.map((p, i) => { const d = v3.unit(v3.sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)])), ref = o.ref || (Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]), a = v3.unit(v3.cross(ref, d)), b = v3.cross(d, a), r = Array.isArray(rad) ? rad[i] : rad; return { c: p, a: v3.mul(a, r * (o.wide || 1)), b: v3.mul(b, r), v: i / (path.length - 1) }; });
    loft(rings, m, { seg: o.seg || 12, cap: o.cap, wob: o.wob });
  };
  const ball = (c, r, m, o = {}) => { const R = Array.isArray(r) ? r : [r, r, r], n = o.rows || 9, f = v3.unit(o.f || [1, 0, 0]), l = v3.unit(v3.cross(o.up || [0, 0, 1], f)), u = v3.cross(f, l), rows = []; for (let i = 0; i <= n; i++) { const p = (i / n - 0.5) * 3.14159 * 0.998, h = Math.cos(p); rows.push({ c: v3.add(c, u, Math.sin(p) * R[2]), a: v3.mul(f, R[0] * h), b: v3.mul(l, R[1] * h), v: i / n }); } loft(rows, m, { seg: o.seg || 14, cap: false, wob: o.wob }); };
  // a box from its centre and three half-edges
  const box = (c, a, b, u, m) => { for (const [p, q, r] of [[a, b, u], [v3.mul(a, -1), v3.mul(b, -1), u], [b, u, a], [v3.mul(b, -1), v3.mul(u, -1), a], [u, a, b], [v3.mul(u, -1), v3.mul(a, -1), b]]) for (const s of [1]) { const N = v3.unit(p), base = V.length / 8, o = v3.add(c, p); for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) V.push(...v3.add(v3.add(o, q, i), r, j), ...N, i, j); T.push(base, base + 1, base + 2, m, base, base + 2, base + 3, m); } };
  const plank = (p, q, w, h, m) => { const d = v3.sub(q, p), a = v3.mul(d, 0.5), n = v3.unit(d), s = v3.unit(v3.cross(Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], n)), u = v3.cross(n, s); box(v3.add(p, a), a, v3.mul(s, w), v3.mul(u, h), m); };
  // take the picture. yaw = which way it faces; (ox, oy) = where the model's foot sits, in units
  const shoot = (yaw, wide, tall, ox, oy, scale, o = {}) => {
    const W = Math.round(wide * scale), H = Math.round(tall * scale), n = V.length / 8, cs = Math.cos(yaw), sn = Math.sin(yaw), P = new Float32Array(n * 9), L = SUN3;
    const flat = o.flat;                    // a straight-on portrait instead of the map's slanted view
    const ky = flat ? 0.08 : 0.5, kz = flat ? 0.997 : 0.866, S1 = v3.unit(v3.cross([0, 0, 1], L)), S2 = v3.cross(L, S1), SM = o.sm || 110, SK = SM / (o.span || 46), sh = new Float32Array(SM * SM).fill(-1e9);
    for (let i = 0; i < n; i++) {
      const j = i * 8, k = i * 9, x = V[j], y = V[j + 1], z = V[j + 2], gx = x * cs + y * sn, gy = x * sn - y * cs, a = V[j + 3], b = V[j + 4];
      P[k] = (ox + gx) * scale; P[k + 1] = (oy + gy * ky - z * kz) * scale; P[k + 2] = gy * kz + z * ky; P[k + 3] = a * cs + b * sn; P[k + 4] = a * sn - b * cs; P[k + 5] = V[j + 5];
      P[k + 6] = (gx * S1[0] + gy * S1[1] + z * S1[2]) * SK + SM / 2; P[k + 7] = (gx * S2[0] + gy * S2[1] + (z - (o.mid || 15)) * S2[2]) * SK + SM / 2; P[k + 8] = gx * L[0] + gy * L[1] + z * L[2];
    }
    const nt = T.length / 4;
    const cover = (X0, Y0, X1, Y1, X2, Y2, w, h, fn) => { const area = (X1 - X0) * (Y2 - Y0) - (X2 - X0) * (Y1 - Y0); if (Math.abs(area) < 1e-6) return; const ia = 1 / area, x0 = Math.max(0, Math.floor(Math.min(X0, X1, X2))), x1 = Math.min(w - 1, Math.ceil(Math.max(X0, X1, X2))), y0 = Math.max(0, Math.floor(Math.min(Y0, Y1, Y2))), y1 = Math.min(h - 1, Math.ceil(Math.max(Y0, Y1, Y2))); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const px = x + 0.5, py = y + 0.5, b1 = ((px - X0) * (Y2 - Y0) - (X2 - X0) * (py - Y0)) * ia, b2 = ((X1 - X0) * (py - Y0) - (px - X0) * (Y1 - Y0)) * ia, b0 = 1 - b1 - b2; if (b0 >= 0 && b1 >= 0 && b2 >= 0) fn(y * w + x, b0, b1, b2); } };
    for (let t = 0; t < nt; t++) { const m = M[T[t * 4 + 3]]; if (m.ghost || m.glow) continue; const a = T[t * 4] * 9, b = T[t * 4 + 1] * 9, c = T[t * 4 + 2] * 9; cover(P[a + 6], P[a + 7], P[b + 6], P[b + 7], P[c + 6], P[c + 7], SM, SM, (i, u, v, w) => { const d = P[a + 8] * u + P[b + 8] * v + P[c + 8] * w; if (d > sh[i]) sh[i] = d; }); }
    const zb = new Float32Array(W * H).fill(-1e9), im = new Uint8ClampedArray(W * H * 4);
    for (let t = 0; t < nt; t++) {
      const ia = T[t * 4], ib = T[t * 4 + 1], ic = T[t * 4 + 2], a = ia * 9, b = ib * 9, c = ic * 9, m = M[T[t * 4 + 3]];
      cover(P[a], P[a + 1], P[b], P[b + 1], P[c], P[c + 1], W, H, (i, u, v, w) => {
        const d = P[a + 2] * u + P[b + 2] * v + P[c + 2] * w; if (d <= zb[i]) return; if (o.above != null && V[ia * 8 + 2] * u + V[ib * 8 + 2] * v + V[ic * 8 + 2] * w < o.above) return;
        let col = m.rgb; if (m.paint) { col = m.paint(V[ia * 8 + 6] * u + V[ib * 8 + 6] * v + V[ic * 8 + 6] * w, V[ia * 8 + 7] * u + V[ib * 8 + 7] * v + V[ic * 8 + 7] * w); if (!col) return; }
        zb[i] = d; const j = i * 4; im[j + 3] = 255;
        if (m.glow) { im[j] = col[0]; im[j + 1] = col[1]; im[j + 2] = col[2]; return; }
        let nx = P[a + 3] * u + P[b + 3] * v + P[c + 3] * w, ny = P[a + 4] * u + P[b + 4] * v + P[c + 4] * w, nz = P[a + 5] * u + P[b + 5] * v + P[c + 5] * w; const l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1); nx *= l; ny *= l; nz *= l;
        if (ny * kz + nz * ky < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const nl = nx * L[0] + ny * L[1] + nz * L[2]; let lit = 1;
        if (nl > 0) { const X = P[a + 6] * u + P[b + 6] * v + P[c + 6] * w, Y = P[a + 7] * u + P[b + 7] * v + P[c + 7] * w, D = P[a + 8] * u + P[b + 8] * v + P[c + 8] * w; let hit = 0; const fx = X - 0.5, fy = Y - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0; for (let q = 0; q < 4; q++) { const xx = x0 + (q & 1), yy = y0 + (q >> 1); if (xx >= 0 && yy >= 0 && xx < SM && yy < SM) { const e = (sh[yy * SM + xx] - D - (o.bias || 0.75)) * 2.2; if (e > 0) hit += Math.min(1, e) * (q & 1 ? ax : 1 - ax) * (q >> 1 ? ay : 1 - ay); } } lit = 1 - hit * 0.8; }
        const sun = Math.max(0, (nl + 0.18) / 1.18) * lit, sky = 0.5 + 0.5 * nz, r = 0.5 + 0.12 * sky + 0.62 * sun, g = 0.5 + 0.13 * sky + 0.58 * sun, bl = 0.54 + 0.15 * sky + 0.5 * sun;
        let s = 0; if (m.gloss) { const hx = L[0], hy = L[1] + kz, hz = L[2] + ky, hl = 1 / Math.hypot(hx, hy, hz), q = Math.max(0, (nx * hx + ny * hy + nz * hz) * hl); s = Math.pow(q, m.sharp || 24) * m.gloss * 255 * lit; }
        im[j] = col[0] * r + s; im[j + 1] = col[1] * g + s * 0.95; im[j + 2] = col[2] * bl + s * 0.85;
      });
    }
    return { im, W, H };
  };
  return { mat, grid, loft, tube, ball, box, plank, shoot, size: () => T.length / 4 };
}
// Shoot at double size, then shrink, so the edges are smooth.
let shotCv = null;
function shotTo(x, shot, X, Y, w, h) {
  if (!shotCv) shotCv = document.createElement("canvas"); if (shotCv.width !== shot.W || shotCv.height !== shot.H) { shotCv.width = shot.W; shotCv.height = shot.H; }
  shotCv.getContext("2d").putImageData(new ImageData(shot.im, shot.W, shot.H), 0, 0); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; x.drawImage(shotCv, X, Y, w, h);
}

// Drawn once at a good size and kept, so the map only has to copy pictures.
const ART = new Map();
const ART_SCALE = 2.5;
const ART_BOX = { b: [640, 545, 320, 345], m: [160, 130, 80, 95], r: [190, 120, 80, 40], t: [96, 110, 48, 84] };      // width, height, and where (0, 0) is
// ── EVENING LIGHT ──────────────────────────────────────────────────────────
// The town has two skies, night and day; the sun/moon button on the map swaps
// them. Every picture is tinted once for the sky it's under. At night anything
// the colour of lamplight (windows, doors, lamps) stays lit and gets a soft
// glow. k: 0 = as drawn, 1 = the full effect.
let SKY = "night";                                    // set by the app from your settings
const setSky = (v) => { if (v === SKY) return; SKY = v; ART.clear(); PEOPLE.clear(); PEOPLE_PX = 0; };
const skyOf = (data) => data && data.settings && data.settings.sky === "day" ? "day" : "night";
const TINTS = {
  night: { all: [0.70, 0.70, 0.82], blossom: [0.93, 0.85, 0.91], people: [0.80, 0.77, 0.86], fade: 0.2 },
  day:   { all: [0.95, 0.92, 0.88], blossom: [1.0, 0.97, 0.97], people: [0.97, 0.95, 0.92], fade: 0.2 },
};
// Which pixels of a building are glass or open doorway, once everything in front
// of them has been drawn. Two masks: the front wall's and the side wall's.
function glassMask(big, kind, draw) {
  const [bw, bh, ox, oy] = ART_BOX[kind], S = ART_SCALE, w = Math.round(bw * S), h = Math.round(bh * S), t = document.createElement("canvas"); t.width = w; t.height = h;
  const g = t.getContext("2d", { willReadFrequently: true }); g.scale(S, S); g.translate(ox, oy); g.lights = null; g.anims = null; g.marking = true; draw(g);
  const d = g.getImageData(0, 0, w, h).data, isGlass = (i) => d[i + 3] > 250 && d[i + 2] > 170 && ((d[i] < 60 && d[i + 1] > 170) || (d[i] > 170 && d[i + 1] < 60));      // side wall or front wall
  const out = [0].map(() => {
    let x0 = w, x1 = -1, y0 = h, y1 = -1;
    for (let Y = 0; Y < h; Y++) for (let X = 0; X < w; X++) if (isGlass((Y * w + X) * 4)) { if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y; }
    if (x1 < 0) return null;
    const m = document.createElement("canvas"), mw = x1 - x0 + 1, mh = y1 - y0 + 1; m.width = mw; m.height = mh;
    const c = m.getContext("2d"), im = c.createImageData(mw, mh);
    for (let Y = 0; Y < mh; Y++) for (let X = 0; X < mw; X++) if (isGlass(((Y + y0) * w + X + x0) * 4)) im.data[(Y * mw + X) * 4 + 3] = 255;
    c.putImageData(im, 0, 0); return { cv: m, x: x0 / S - ox, y: y0 / S - oy, w: mw / S, h: mh / S };
  });
  t.width = t.height = 0; return out;
}
function toDusk(cv, k, tint, lights, strict) {
  const x = cv.getContext("2d"), im = x.getImageData(0, 0, cv.width, cv.height), d = im.data;
  const glow = x.createImageData(cv.width, cv.height), q = glow.data, T = tint.map(v => 1 + (v - 1) * k);
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2], warm = (r - b) / (r || 1), pale = g / (r || 1);
    if (lights && r > 175 && warm > 0.25 && warm < (strict ? 0.45 : 0.66) && pale > (strict ? 0.86 : 0.785) && pale < 0.95) {
      const v = r / 255; d[i] = 255 * v; d[i + 1] = (118 + g * 0.2) * v; d[i + 2] = (34 + b * 0.18) * v;
      q[i] = d[i]; q[i + 1] = d[i + 1] * 0.62; q[i + 2] = d[i + 2] * 0.45; q[i + 3] = d[i + 3];
    } else {
      const m = r * 0.3 + g * 0.59 + b * 0.11, s = TINTS[SKY].fade * k;
      d[i] = (r + (m - r) * s) * T[0]; d[i + 1] = (g + (m - g) * s) * T[1]; d[i + 2] = (b + (m - b) * s) * T[2];
    }
  }
  x.putImageData(im, 0, 0);
  if (!lights) return;
  // the glow: the lit parts, shrunk right down and stretched back so they blur
  const full = document.createElement("canvas"); full.width = cv.width; full.height = cv.height; full.getContext("2d").putImageData(glow, 0, 0);
  const tiny = document.createElement("canvas"); tiny.width = Math.ceil(cv.width / 22); tiny.height = Math.ceil(cv.height / 22);
  const t = tiny.getContext("2d"); t.imageSmoothingQuality = "high"; t.drawImage(full, 0, 0, tiny.width, tiny.height);
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = "lighter"; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; x.globalAlpha = 0.55; x.drawImage(tiny, 0, 0, cv.width, cv.height); x.restore();
  for (const [X, Y, r, col, still] of lights) still === "sign" ? signGlow(x, X, Y, r, col) : still ? stillGlow(x, X, Y, r) : lampGlow(x, X, Y, r, col);
}
// a glow with no lantern drawn (for lamps that already have a body)
function stillGlow(x, X, Y, r) { x.save(); x.globalCompositeOperation = "lighter"; const g = x.createRadialGradient(X, Y, 0, X, Y, r * 5); g.addColorStop(0, "rgba(255,186,100,0.5)"); g.addColorStop(0.4, "rgba(255,170,84,0.16)"); g.addColorStop(1, "rgba(255,160,70,0)"); x.fillStyle = g; x.beginPath(); x.arc(X, Y, r * 5, 0, 7); x.fill(); x.restore(); }
// the signs over the doors: lit softly, no brighter than the ramen shop's lanterns
function signGlow(x, X, Y, r, col) { x.save(); x.globalCompositeOperation = "lighter"; const R = r * 2.1, g = x.createRadialGradient(X, Y, 0, X, Y, R); g.addColorStop(0, `rgba(${col},0.3)`); g.addColorStop(0.45, `rgba(${col},0.2)`); g.addColorStop(0.7, `rgba(${col},0.07)`); g.addColorStop(1, `rgba(${col},0)`); x.fillStyle = g; x.beginPath(); x.arc(X, Y, R, 0, 7); x.fill(); x.restore(); }
function lampGlow(x, X, Y, r, col = "#dc4532") {
  const red = parseInt(col.slice(3, 5), 16) < 120, halo = red ? "255,84,48" : "255,176,84";
  x.save(); x.globalCompositeOperation = "lighter";
  const g = x.createRadialGradient(X, Y, 0, X, Y, r * 5); g.addColorStop(0, `rgba(${halo},0.5)`); g.addColorStop(0.35, `rgba(${halo},0.17)`); g.addColorStop(1, `rgba(${halo},0)`);
  x.fillStyle = g; x.beginPath(); x.arc(X, Y, r * 5, 0, 7); x.fill(); x.restore();
  const f = x.createRadialGradient(X, Y + r * 0.2, 0, X, Y, r * 1.25); f.addColorStop(0, red ? "#ffd9a0" : "#fff3cc"); f.addColorStop(0.55, red ? "#ff7a4d" : "#ffcb76"); f.addColorStop(1, red ? "#cf3a2b" : "#e39a45");
  x.fillStyle = f; x.beginPath(); x.ellipse(X, Y, r, r * 1.25, 0, 0, 7); x.fill();
  x.fillStyle = "#1d1718"; x.fillRect(X - r * 0.55, Y - r * 1.42, r * 1.1, 1.8); x.fillRect(X - r * 0.55, Y + r * 1.12, r * 1.1, 1.8);
}
const LIT_THINGS = new Set(["street-lamp", "lantern", "mill"]);
function paintArt(kind, draw, k = 1, name = "") {
  const [w, h, ox, oy] = ART_BOX[kind], cv = document.createElement("canvas");
  cv.width = w * ART_SCALE; cv.height = h * ART_SCALE;
  const x = cv.getContext("2d"); x.scale(ART_SCALE, ART_SCALE); x.translate(ox, oy);
  const lit = SKY === "night" && (kind === "b" || LIT_THINGS.has(name)); x.lights = lit ? [] : null; x.anims = []; x.trees = []; x.room = null; x.work = null; x.marking = false; draw(x);
  const glass = x.room ? glassMask(cv, kind, draw) : null;
  const tint = TINTS[SKY][name === "tree-2" || name === "tree-3" ? "blossom" : "all"], S = ART_SCALE; let pic = cv, x0 = 0, y0 = 0;
  if (kind === "b") {                    // find roughly where the drawing is, and keep only that part: quicker to light, and less memory
    const K = 10, sm = document.createElement("canvas"); sm.width = Math.ceil(cv.width / K); sm.height = Math.ceil(cv.height / K); const g = sm.getContext("2d"); g.imageSmoothingQuality = "medium"; g.drawImage(cv, 0, 0, sm.width, sm.height);
    const q = g.getImageData(0, 0, sm.width, sm.height).data; let l = sm.width, r = -1, t = sm.height, b = -1; for (let Y = 0; Y < sm.height; Y++) for (let X = 0; X < sm.width; X++) if (q[(Y * sm.width + X) * 4 + 3] > 8) { if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y; }
    if (r >= l) {
      const m = 28 * S; x0 = Math.max(0, Math.floor(l * K - m)); y0 = Math.max(0, Math.floor(t * K - m)); pic = document.createElement("canvas"); pic.width = Math.min(cv.width, Math.ceil((r + 1) * K + m)) - x0; pic.height = Math.min(cv.height, Math.ceil((b + 1) * K + m)) - y0;
      const c = pic.getContext("2d"); c.drawImage(cv, -x0, -y0); c.scale(S, S); c.translate(ox - x0 / S, oy - y0 / S); cv.width = cv.height = 0;
    }
  }
  toDusk(pic, k, tint, lit ? x.lights : null, kind === "b");
  // measure what was actually drawn, for taps
  const W = pic.width, H = pic.height, d = pic.getContext("2d").getImageData(0, 0, W, H).data; let l = W, r = 0, t = H, b = 0;
  for (let Y = 0; Y < H; Y += 2) for (let X = 0; X < W; X += 2) if (d[(Y * W + X) * 4 + 3] > 90) { if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y; }
  if (pic !== cv) { const u = ox - x0 / S, v = oy - y0 / S; return { cv: pic, w: W / S, h: H / S, ox: u, oy: v, glass, room: x.room, work: x.work, trees: x.trees, anims: x.anims, box: { l: l / S - u, r: r / S - u, t: t / S - v, b: b / S - v } }; }
  return { cv, w, h, ox, oy, glass, room: x.room, work: x.work, trees: x.trees, anims: x.anims, box: { l: l / ART_SCALE - ox, r: r / ART_SCALE - ox, t: t / ART_SCALE - oy, b: b / ART_SCALE - oy } };
}
function keepArt(key, kind, draw, name) { let e = ART.get(key); if (!e) { e = paintArt(kind, draw, 1, name); if (kind === "b") { const old = [...ART.keys()].filter(k => k.startsWith("b:")); if (old.length > 20) ART.delete(old[0]); } ART.set(key, e); } return e; }
const buildingPic = (id, lv, flip) => keepArt(`b:${id}:${lv}:${flip ? 1 : 0}`, "b", x => drawBuilding(x, id, lv, flip));
const thingPic = (kind) => keepArt("t:" + kind, kind === "mill" ? "m" : kind === "ditch" ? "r" : "t", x => drawThing(x, kind), kind);
// The same drawings as ordinary pictures, trimmed, for everywhere else in the app.
const ART_URL = new Map();
function artUrl(key, kind, draw, name) {
  if (typeof document === "undefined") return "";
  key = SKY + key;
  if (!ART_URL.has(key)) {
    const e = paintArt(kind, draw, 0.5, name); { const q = e.cv.getContext("2d"); drawAnims(q, e.anims, 1.3); }
    const s = ART_SCALE, B = e.box, cv = document.createElement("canvas");
    cv.width = Math.ceil((B.r - B.l + 6) * s); cv.height = Math.ceil((B.b - B.t + 6) * s);
    cv.getContext("2d").drawImage(e.cv, -(B.l + e.ox - 3) * s, -(B.t + e.oy - 3) * s);
    ART_URL.set(key, cv.toDataURL("image/png"));
  }
  return ART_URL.get(key);
}
function BuildingArt({ id, lv, size = 120, dim }) {
  return <img src={artUrl(`b:${id}:${lv}`, "b", x => drawBuilding(x, id, lv, false))} alt={buildingById(id).name} width={size} height={size} draggable={false}
    style={{ width: size, height: size, objectFit: "contain", objectPosition: "50% 100%", opacity: dim ? 0.45 : 1, display: "block", userSelect: "none" }}/>;
}
function ThingArt({ kind }) {
  return <img src={artUrl("t:" + kind, "t", x => drawThing(x, kind), kind)} alt="" draggable={false} style={{ maxWidth: 64, maxHeight: 68 }}/>;
}
function shadeHex(hex, pct) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + (pct / 100) * (pct > 0 ? 255 - c : c))));
  return "#" + [f(n >> 16), f((n >> 8) & 255), f(n & 255)].map(x => x.toString(16).padStart(2, "0")).join("");
}

// ── A ROUND TAP BUTTON FOR ONE HABIT ───────────────────────────────────────
// White and ticked when done; a ring that fills as you go for multi-tap ones.
function Tick({ t, dk, onTap, size = 46, still }) {
  const reps = getReps(t, dk);
  const target = t.vice ? 1 : isWeekly(t) ? weeklyTarget(t) : targetOf(t);
  const done = isWeekly(t) ? weekReps(t, dk) >= target : isDoneOn(t, dk);
  const shown = isWeekly(t) ? weekReps(t, dk) : reps;
  const slipped = t.vice && reps > 0;
  const frac = t.vice ? 0 : Math.min(1, shown / target);
  const r = size / 2 - 2, c = 2 * Math.PI * r, h = size / 2;
  return (
    <button onClick={onTap} aria-label={still ? undefined : `Log ${t.name}`} tabIndex={still ? -1 : 0} style={{ width: size, height: size, flexShrink: 0,
      background: "transparent", border: "none", padding: 0, cursor: "pointer", pointerEvents: still ? "none" : "auto", display: "block" }}>
      <svg width={size} height={size} style={{ display: "block" }}>
        <circle cx={h} cy={h} r={r} fill={slipped ? BAD : done ? PAPER : "rgba(243,234,216,0.07)"}
          stroke={done || slipped ? "none" : "rgba(243,234,216,0.16)"} strokeWidth="1.5"/>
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
function HabitRow({ t, dk, onTap, onEdit, showHome, last }) {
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
      borderBottom: last ? "none" : `1px solid ${HAIR}`, opacity: due ? 1 : 0.5 }}>
      <div onClick={onEdit} style={{ flex: 1, minWidth: 0, cursor: "pointer" }}>
        <div style={{ fontFamily: DISPLAY, fontSize: 21, fontWeight: 600,
          color: done ? FAINT : SOLID, textDecorationLine: done ? "line-through" : "none", textDecorationThickness: 1.5,
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1.15 }}>{t.name}</div>
        <div style={{ ...T.label, fontSize: 11.5, marginTop: 5 }}>{bits.join(" · ")}</div>
      </div>
      <HoldTick t={t} dk={dk} onDone={onTap}/>
    </div>
  );
}

// ── HAPTICS ────────────────────────────────────────────────────────────────
// Android buzzes with vibrate(). iPhone web apps can't call vibrate, but
// iOS gives a small tick when a hidden "switch" checkbox flips, so we flip
// one. If neither works nothing happens, which is fine.
function haptic(ms = 12) {
  try { if (navigator.vibrate) { navigator.vibrate(ms); return; } } catch {}
  try {
    let lab = document.getElementById("v-haptic");
    if (!lab) {
      lab = document.createElement("label");
      lab.id = "v-haptic";
      lab.style.cssText = "position:fixed;left:-100px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
      const inp = document.createElement("input");
      inp.type = "checkbox"; inp.setAttribute("switch", "");
      lab.appendChild(inp);
      document.body.appendChild(lab);
    }
    lab.click();
  } catch {}
}

// ── HOLD TO LOG ────────────────────────────────────────────────────────────
// Press and hold the circle: a ring fills, then it buzzes, flashes and
// logs. Letting go early does nothing, so a stray touch while scrolling
// never ticks anything off.
const HOLD_MS = 420;
function HoldTick({ t, dk, onDone, size = 48, face }) {
  const [p, setP] = useState(0);         // 0..1 while holding
  const [flash, setFlash] = useState(0);
  const raf = useRef(0), start = useRef(0), fired = useRef(false);
  const stop = () => { cancelAnimationFrame(raf.current); raf.current = 0; setP(0); };
  const down = (e) => {
    e.preventDefault();
    fired.current = false;
    start.current = performance.now();
    const step = (now) => {
      const f = Math.min(1, (now - start.current) / HOLD_MS);
      setP(f);
      if (f >= 1) {
        fired.current = true; raf.current = 0; setP(0);
        haptic(18); setFlash(Date.now()); onDone();
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(() => { if (!flash) return; const x = setTimeout(() => setFlash(0), 450); return () => clearTimeout(x); }, [flash]);
  const h = size / 2, r = h + 1, c = 2 * Math.PI * r;
  return (
    <div style={{ position: "relative", width: size, height: size, flexShrink: 0, touchAction: "none",
      WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none" }}
      onPointerDown={down} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={e => e.preventDefault()}
      role="button" aria-label={`Log ${t.name}`}>
      <div style={{ transform: `scale(${1 - p * 0.08})`, transition: p ? "none" : "transform .15s" }}>
        {face || <Tick t={t} dk={dk} onTap={() => {}} size={size} still/>}
      </div>
      <svg width={size + 8} height={size + 8} style={{ position: "absolute", left: -4, top: -4, pointerEvents: "none" }}>
        {p > 0 && <circle cx={h + 4} cy={h + 4} r={r} fill="none" stroke={ACCENT} strokeWidth="3"
          strokeDasharray={`${c * p} ${c}`} transform={`rotate(-90 ${h + 4} ${h + 4})`} strokeLinecap="round"/>}
      </svg>
      {flash > 0 && <div key={flash} style={{ position: "absolute", inset: -10, borderRadius: "50%", pointerEvents: "none",
        border: `2px solid ${ACCENT}`, animation: "vflash .45s ease-out forwards" }}/>}
    </div>
  );
}
if (typeof document !== "undefined" && !document.getElementById("v-anim")) {
  const st = document.createElement("style");
  st.id = "v-anim";
  st.textContent = "@keyframes vflash{0%{opacity:1;transform:scale(.8)}100%{opacity:0;transform:scale(1.5)}}"
    + "@keyframes vpop{0%{opacity:0;transform:translateY(8px)}100%{opacity:1;transform:none}}";
  document.head.appendChild(st);
}

// ── ARE YOU SURE? ──────────────────────────────────────────────────────────
function Confirm({ title, body, yes = "Delete", onYes, onNo, danger = true }) {
  return (
    <div onClick={onNo} style={{ position: "fixed", inset: 0, zIndex: 95, background: "rgba(5,5,4,0.7)",
      display: "flex", alignItems: "center", justifyContent: "center", padding: 28 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 340, background: BG_UP, borderRadius: 22,
        border: `1px solid ${HAIR}`, padding: "22px 20px 18px", textAlign: "center", animation: "vpop .18s ease-out" }}>
        <div style={T.h2}>{title}</div>
        {body && <div style={{ ...T.body, marginTop: 10 }}>{body}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
          <button onClick={onNo} style={{ ...BTN.quiet, flex: 1 }}>Cancel</button>
          <button onClick={onYes} style={{ ...BTN.quiet, flex: 1, background: danger ? BAD : SOLID, borderColor: danger ? BAD : SOLID, color: danger ? "#fff" : BG }}>{yes}</button>
        </div>
      </div>
    </div>
  );
}

// ── A NUMBER TILE (the look of the happiness box, reused) ───────────────────
function NumTile({ label, value, color = SOLID, bar, sub, onClick, labelColor }) {
  return (
    <div onClick={onClick} style={{ background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 16, padding: "11px 12px 12px",
      cursor: onClick ? "pointer" : "default", minWidth: 0 }}>
      <div style={{ ...T.label, fontSize: 11, color: labelColor || FAINT }}>{label}</div>
      <div style={{ ...T.big(26, color), marginTop: 5 }}>{value}</div>
      {bar != null && <div style={{ marginTop: 7 }}><Bar pct={bar} color={color} h={4}/></div>}
      {sub && <div style={{ ...T.label, fontSize: 10.5, marginTop: 6 }}>{sub}</div>}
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
const GRID = 72;                    // tiles along each side (decorations snap to these)
const TW2 = 32, TH2 = 16;           // half a tile, in pixels
// The town is a grid of streets with one building on each lot. c, r is the
// middle of the lot. Buildings face down-left onto the street below them, or
// down-right if "flip" is set, so the front steps always meet the street.
const MAP_PLOTS = {
  bath:    { c: 22, r: 22 },
  inn:     { c: 22, r: 36, flip: true }, library: { c: 36, r: 22 },
  hall:    { c: 36, r: 36 },
  dojo:    { c: 36, r: 50, flip: true }, ramen:   { c: 50, r: 36 },
  clinic:  { c: 50, r: 50 },
};
const LOT = 7;                      // from the middle of a lot to the middle of its street
const STREETS = [29, 43, 57];       // streets run along these lines, both ways
const STREET_W = 0.86;              // half a street's width, in tiles
const WORLD_W = 2160, WORLD_H = 2460;
const MID = { x: 1080, y: 1250 };     // the middle of the town, on the picture
const ORIGIN_X = MID.x, ORIGIN_Y = MID.y - GRID * TH2;
const wx = (c, r) => ORIGIN_X + (c - r) * TW2;
const wy = (c, r) => ORIGIN_Y + (c + r) * TH2;
const VIEW_BOX = { x0: MID.x - 930, x1: MID.x + 930, y0: MID.y - 1150, y1: MID.y + 1050 };
const LAND = { night: "#4a6250", day: "#7f9764" };      // the grass past the edge of the picture
// Lampposts: one to each stretch of street, the same distance apart all over town. The street corners have their
// strings of lanterns. They're part of the town, not decorations.
const GATE_AT = { c: 15.5, r: 29 };     // the red gate, where the road comes in
const LAMPS = [];
{ const at = Object.fromEntries(Object.entries(MAP_PLOTS).map(([id, p]) => [p.c + "," + p.r, id])), B = [8, 22, 36, 50, 64], NEAR = { hall: -3, library: 1.05, clinic: 1.6, dojo: 1.2 }, SIDE = { hall: -3, dojo: 1.8 };
  const add = (c, r, lc, lr) => { const X = wx(c, r) - MID.x, Y = wy(c, r) - MID.y; if (Math.abs(X) < 940 && Y > -760 && Y < 1050) LAMPS.push({ c, r, lc, lr }); };
  for (const q of STREETS) for (const m of B) {
    const A = at[m + "," + (q - LOT)], C = at[(q - LOT) + "," + m], d = (id, flip) => !id ? 0 : !!MAP_PLOTS[id].flip === flip ? NEAR[id] ?? -1.4 : SIDE[id] ?? 0;      // clear of the front walk
    const u = m + d(A, false), v = m + d(C, true); add(u, q - 0.98, u, q - 0.1); add(q - 0.98, v, q - 0.1, v);
  }
}

// Small, repeatable randomness, so the map is the same every time you open it.
function rnd(a, b, salt) { return roll(`${a},${b},${salt}`); }

const POND = { c: 50, r: 64.75 };
const GARDEN = { c: 50, r: 63 };      // the middle of the pond garden's lot    // the pond garden, bottom left
const FIELD = { c: 62.4, r: 49.4 };   // the rice fields, bottom right
const onStreet = (c, r, pad = 0) => STREETS.some(q => Math.abs(c - q) < STREET_W + pad || Math.abs(r - q) < STREET_W + pad);

// The pond's shoreline, around its middle.
const SHORE = [[-116, 4], [-104, -24], [-66, -40], [-22, -38], [14, -47], [58, -40], [92, -24], [112, -2], [96, 22], [62, 30], [34, 44], [-10, 46], [-46, 36], [-88, 30]];
function pondPath(x, k = 1, dy = 0) {
  const X = wx(POND.c, POND.r), Y = wy(POND.c, POND.r) + dy, n = SHORE.length, m = (i) => { const a = SHORE[i % n], b = SHORE[(i + 1) % n]; return [X + (a[0] + b[0]) / 2 * k, Y + (a[1] + b[1]) / 2 * k]; };
  x.beginPath(); x.moveTo(...m(n - 1)); for (let i = 0; i < n; i++) x.quadraticCurveTo(X + SHORE[i][0] * k, Y + SHORE[i][1] * k, ...m(i)); x.closePath();
}
const inPond = (X, Y) => { const a = (X - wx(POND.c, POND.r)) / 128, b = (Y - wy(POND.c, POND.r)) / 58; return a * a + b * b < 1; };
// The four rice paddies: where each starts, and what's growing.
const PADDIES = [[-2.75, -2.75, "yard"], [0.1, -2.75, "young"], [-2.75, 0.1, "gold"], [0.1, 0.1, "green"]];
const PADDY = 2.6;
const MILL = { c: FIELD.c - 2.05, r: FIELD.r - 2.05 };
const RACE = [0.84, 1.24];           // the water channel in front of it, from its middle
const DITCH = [-0.74, 2.2];          // where the channel starts and where it reaches the paddy

// The room each building's yard takes at its biggest: along its front, then out toward the street.
const COUNT_AT = { ramen: [56, 74], inn: [-44, 78], clinic: [50, 78], dojo:[-46,72], library: [44, 92], bath: [42, 74] };      // right and up from the middle of its lot
const TAG_Y = { bath: 88, hall: 126, inn: 84, library: 142, ramen: 96, dojo: 92, clinic: 52 };      // these have deep yards, so their name tags sit on the grass below
const YARDS = {
  hall: [[-2.4, -2, 2.4, 3], [-4.4, 1.4, -1.8, 4], [1.6, 1.4, 4.4, 3], [1.8, 3.8, 3.1, 4.4], [3.9, -0.7, 4.5, 1.7], [-1.4, 3.9, 1.4, 4.5]],
  inn: [[1.9, -2.6, 4.5, 2.2], [-4.2, 1.1, 1.4, 3]], library: [[-4.9, -1.5, -0.9, 4.6], [1.2, 0.8, 5, 4.8], [-2, -2, 2.7, 2]],
  clinic: [[-5, 2, -2, 5], [-2.4, 1.3, -0.7, 2.6], [0.9, -1.6, 2.5, 2], [2.3, 3.3, 4.9, 4.3]], bath: [[-4.3, 1.7, -2.6, 3.4], [1.8, 2.3, 5.6, 5.8], [0.6, -1, 3.2, 2.3], [-2.9, 0.9, -0.4, 2.9]], ramen: [[-2.4, 1, 2.6, 3], [2.4, -1.7, 3.8, 1.8], [0.6, 3.2, 1.4, 3.9]], dojo: [[-4.7, 0.6, 2.2, 3], [-3.6, -2, 2.2, 3], [2, -5, 5, -0.5]],
};
const MAP_LAYOUT = (() => {
  // tiles under each building and its steps
  const blocked = new Set();
  for (const [id, p] of Object.entries(MAP_PLOTS)) {
    const tiles = [];
    for (let a = -2; a < 2; a++) for (let b = -2; b < 2; b++) tiles.push([a, b]);
    for (let a = -2; a < 2; a++) tiles.push([a, 2], [2, a]);          // the yard
    for (let b = 2; b < LOT; b++) tiles.push([-1, b], [0, b]);        // the front walk
    // and everything a building adds to its yard as it grows, so nothing you place is ever built over
    for (const [a0, b0, a1, b1] of YARDS[id] || []) for (let a = Math.floor(a0); a < a1; a++) for (let b = Math.floor(b0); b < b1; b++) tiles.push([a, b]);
    for (const [a, b] of tiles) blocked.add(p.flip ? (p.c + b) + "," + (p.r + a) : (p.c + a) + "," + (p.r + b));
  }
  // the trees outside the lots: evenly spread, mostly green, with a pink one here and there
  const woods = [], pinks = [], lots = Object.values(MAP_PLOTS), cross = STREETS.flatMap(a => STREETS.map(b => [wx(a, b), wy(a, b)]));
  for (let j = 0, Y0 = MID.y - 1190; Y0 < MID.y + 1190; Y0 += 74, j++) for (let i = 0, X0 = MID.x - 1060 + (j % 2) * 56; X0 < MID.x + 1060; X0 += 112, i++) {
    const X = X0 + (rnd(i, j, "jx") - 0.5) * 66, Y = Y0 + (rnd(i, j, "jy") - 0.5) * 44, u = (X - ORIGIN_X) / TW2, v = (Y - ORIGIN_Y) / TH2, c = (u + v) / 2, r = (v - u) / 2;
    if (onStreet(c, r, 0.75) || lots.some(p => Math.abs(c - p.c) < LOT && Math.abs(r - p.r) < LOT)) continue;
    if (LAMPS.some(l => Math.abs(wx(l.c, l.r) - X) < 44 && wy(l.c, l.r) - Y < 14 && wy(l.c, l.r) - Y > -84)) continue;
    if (cross.some(q => Math.abs(q[0] - X) < 125 && Y - q[1] > -10 && Y - q[1] < 112)) continue;
    if ([0, 34, 70].some(up => { const m = (Y - up - ORIGIN_Y) / TH2; return Math.abs((u + m) / 2 - GARDEN.c) < 5.2 && Math.abs((m - u) / 2 - GARDEN.r) < 5.2; })) continue;
    { const m = (Y - ORIGIN_Y) / TH2, a = (u + m) / 2 - GARDEN.c, b = (m - u) / 2 - GARDEN.r; if (a > -7 && a < 4.6 && b > -1 && b < 12) continue; }
    if (Math.abs(X - wx(FIELD.c, FIELD.r)) < 235 && Math.abs(Y - wy(FIELD.c, FIELD.r)) < 170) continue;
    if (Math.abs(X - wx(GATE_AT.c, GATE_AT.r)) < 80 && Math.abs(Y - 20 - wy(GATE_AT.c, GATE_AT.r)) < 90) continue;
    const back = Y < MID.y - 700; if (rnd(i, j, "wood") > (back ? 0.42 : 0.5)) continue;      // open country, with trees dotted about
    const k = rnd(i, j, "kind"), pink = k > 0.45 && !pinks.some(q => Math.hypot(q[0] - X, (q[1] - Y) * 1.3) < 235); if (pink) pinks.push([X, Y]);
    woods.push({ kind: pink ? "tree-2" : k < 0.2 ? "tree-1" : k > 0.93 ? "bush" : "tree-4", c: Math.floor(c), r: Math.floor(r), x: X, y: Y, sc: 1.05 + rnd(i, j, "sz") * 0.3 });
  }
  for (let c = -1; c < 1; c++) blocked.add((GARDEN.c + c) + "," + (GARDEN.r - 1));
  for (let c = -6; c < 6; c++) for (let r = 6; r < 9; r++) blocked.add((GARDEN.c + c) + "," + (GARDEN.r + r));      // and the wisteria walks
  for (let c = -5; c < 5; c++) for (let r = -5; r < -1; r++) blocked.add((GARDEN.c + c) + "," + (GARDEN.r + r));      // the pond garden
  return { blocked, woods };
})();

// ── STARTER DECORATIONS ────────────────────────────────────────────────────
// Placed by hand on the lots: a tree at the side of each building, flowers by
// the front corner, lamps where the streets meet. Every piece can be removed.
const STARTER_SPOTS = [
  // round the edges of each lot, clear of everything a building adds as it grows
  ["tree-4", 17, 21], ["tree-2", 24, 17], ["bush", 18, 26], ["tree-4", 21, 17],
  ["tree-4", 18, 40],
  ["tree-4", 39, 17], ["tree-4", 36, 17], ["bush", 40, 18],
  ["tree-2", 37, 45],
  ["tree-4", 45, 37], ["tree-2", 53, 31], ["tree-4", 50, 31],
  ["tree-4", 45, 51], ["tree-2", 49, 45], ["tree-1", 52, 46],
  ["bench", 53, 65], ["signpost", 27, 59], 
];
// When a building's yard grows, only what's in the way moves: your things to the nearest open spot, ours away.
function clearDecor(items) {
  items = items.map(d => d.free && d.kind === "bench" && d.c === 48 && d.r === 58 ? { ...d, c: 53, r: 65 } : d);
  const keep = items.filter(d => onLand(d.c, d.r)), used = new Set(keep.map(d => d.c + "," + d.r));
  for (const d of items) {
    if (d.free || onLand(d.c, d.r)) continue; let best = null;
    for (let c = 15; c < 63; c++) for (let r = 15; r < 63; r++) { if (used.has(c + "," + r) || !onLand(c, r)) continue; const far = Math.hypot(c - d.c, r - d.r); if (!best || far < best.far) best = { c, r, far }; }
    const q = best || d; used.add(q.c + "," + q.r); keep.push({ ...d, c: q.c, r: q.r });
  }
  return keep;
}
function starterDecor() {
  const seen = new Set();
  return STARTER_SPOTS.map(([kind, c, r], i) => ({ id: "s" + i, kind, c, r, free: true }))
    .filter(d => { const k = d.c + "," + d.r; if (seen.has(k) || !onLand(d.c, d.r)) return false; seen.add(k); return true; });
}
// When the layout changes, anything you bought that would now be on a street
// or under a building moves to the nearest open spot you can see.
function settleDecor(items) {
  const used = new Set(), out = [];
  const covered = (c, r) => Object.values(MAP_PLOTS).some(p => {
    const dx = wx(c + 0.5, r + 0.5) - wx(p.c, p.r), dy = wy(c + 0.5, r + 0.5) - wy(p.c, p.r);
    return Math.abs(dx) < 118 && dy > -190 && dy < 100;
  });
  for (const d of items) {
    let best = null;
    for (let c = 15; c < 63; c++) for (let r = 15; r < 63; r++) {
      if (Math.abs(c - r) > 18 || used.has(c + "," + r) || !onLand(c, r) || covered(c, r)) continue;
      const far = Math.hypot(c - d.c, r - d.r);
      if (!best || far < best.far) best = { c, r, far };
    }
    const spot = best || d;
    used.add(spot.c + "," + spot.r); out.push({ ...d, c: spot.c, r: spot.r });
  }
  return [...out, ...starterDecor().filter(d => !used.has(d.c + "," + d.r))];
}
const STARTER_VERSION = 13;
// The village grew from 42 tiles across to 60, so what you'd placed spreads out with it.
const spreadDecor = (items) => items.map(d => ({ ...d, c: Math.round((d.c - 20.5) * 1.5 + 29.5), r: Math.round((d.r - 20.5) * 1.5 + 29.5) }));

// Then the lots moved further apart: everything you've placed goes along with its own lot.
const moveOut = (items) => { const go = (v) => v + 6 + 2 * Math.round((v + 0.5 - 30) / 12); return items.filter(d => !(d.free && d.kind === "well")).map(d => ({ ...d, c: go(d.c), r: go(d.r) })); };

// ── THE GROUND ─────────────────────────────────────────────────────────────
// Grass, lots, streets, the pond garden and the rice fields. Drawn once and kept.
const GROUND_SCALE = 1.7;
function drawGroundArt(x) {
  const oval = (X, Y, rx, ry, col) => { x.beginPath(); x.ellipse(X, Y, rx, ry, 0, 0, 7); x.fillStyle = col; x.fill(); };
  const quad = (c0, r0, c1, r1, col, dy = 0) => { x.beginPath(); x.moveTo(wx(c0, r0), wy(c0, r0) + dy); x.lineTo(wx(c1, r0), wy(c1, r0) + dy); x.lineTo(wx(c1, r1), wy(c1, r1) + dy); x.lineTo(wx(c0, r1), wy(c0, r1) + dy); x.closePath(); x.fillStyle = col; x.fill(); };
  const edge = (col, w) => { x.strokeStyle = col; x.lineWidth = w; x.lineJoin = "round"; x.stroke(); };
  const ln = (a, b, col, w) => { x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.strokeStyle = col; x.lineWidth = w; x.lineCap = "round"; x.stroke(); };
  const at = (c, r) => [wx(c, r), wy(c, r)];
  x.fillStyle = "#86a56b"; x.fillRect(0, 0, WORLD_W, WORLD_H);
  // the ground gets a little darker under the woods at the top
  const g = x.createLinearGradient(0, MID.y - 800, 0, MID.y - 440); g.addColorStop(0, "rgba(84,120,62,0.75)"); g.addColorStop(1, "rgba(84,120,62,0)");
  x.fillStyle = g; x.fillRect(0, 0, WORLD_W, MID.y - 440);
  // small tufts of grass
  x.lineCap = "round"; x.strokeStyle = "rgba(92,124,62,0.5)"; x.lineWidth = 1.6;
  for (let a = 0; a < 58; a++) for (let b = 0; b < 76; b++) {
    if (rnd(a, b, "tf") > 0.34) continue;
    const X = a * 38 + rnd(a, b, "tx") * 26, Y = b * 33 + rnd(a, b, "ty") * 22;
    x.beginPath(); x.moveTo(X - 4, Y - 4); x.lineTo(X - 1, Y); x.moveTo(X, Y - 6); x.lineTo(X, Y); x.moveTo(X + 4, Y - 4); x.lineTo(X + 1, Y); x.stroke();
  }
  // each lot: a trimmed lawn with a low stone edge
  for (const p of Object.values(MAP_PLOTS)) {
    const w = LOT - 1.08; quad(p.c - w, p.r - w, p.c + w, p.r + w, "#7a9a56", 3); quad(p.c - w, p.r - w, p.c + w, p.r + w, "#8fae74"); edge("#a8a79c", 2.4);
    if (p === MAP_PLOTS.hall) { const n = 0.8, m = Math.round(2 * w / n), k0 = 2 * w / m; quad(p.c - w, p.r - w, p.c + w, p.r + w, SKY === "day" ? "#a89f8d" : "#8f8d92"); for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) { const ring = Math.min(i, j, m - 1 - i, m - 1 - j) === 0, t = rnd(i, j, "sq"); quad(p.c - w + i * k0 + 0.03, p.r - w + j * k0 + 0.03, p.c - w + (i + 1) * k0 - 0.03, p.r - w + (j + 1) * k0 - 0.03, SKY === "day" ? (ring ? "#b3a48c" : ["#cbc3b3", "#c4bbaa", "#d1c9ba", "#c8bfae"][Math.floor(t * 4)]) : (ring ? "#8f8a88" : ["#a4a2a4", "#9d9b9e", "#aaa8aa", "#a19fa2"][Math.floor(t * 4)])); } }
  }
  // streets: kerb, then packed earth, then a line of worn flagstones
  const A = -20, Z = 92;
  const stone = SKY === "day" ? { kerb: "#c9c0ae", road: "#b3a996", flag: "#c4baa6", line: "rgba(128,118,100,0.5)", square: "#c8bfae" } : { kerb: "#a3a2a0", road: "#7c7c86", flag: "#8f8e96", line: "rgba(92,92,106,0.6)", square: "#94929a" };
  const all = (w, col, dy) => STREETS.forEach(q => { quad(q - w, A, q + w, Z, col, dy); quad(A, q - w, Z, q + w, col, dy); });
  all(STREET_W + 0.05, "#5c7550", 4); all(STREET_W + 0.05, stone.kerb); all(STREET_W - 0.06, stone.road);
  for (const q of STREETS) for (let i = A; i < Z; i++) for (const way of [0, 1]) {
    const t = i + 0.5, cross = STREETS.some(k => Math.abs(k - t) < 1.1); if (cross) continue;
    for (const k of [0, 1]) { const u = t - 0.25 + k * 0.5, off = (rnd(i, q, "f" + way + k) - 0.5) * 0.24, a = 0.2, b = 0.27;
      way ? quad(u - a, q + off - b, u + a, q + off + b, stone.flag) : quad(q + off - b, u - a, q + off + b, u + a, stone.flag); edge(stone.line, 1); }
  }
  // where two streets cross: a paved square
  for (const a of STREETS) for (const b of STREETS) {
    quad(a - 0.8, b - 0.8, a + 0.8, b + 0.8, stone.square); edge("rgba(92,90,104,0.7)", 1.4);
    for (const k of [-0.4, 0, 0.4]) { ln(at(a + k, b - 0.8), at(a + k, b + 0.8), "rgba(92,90,104,0.5)", 1); ln(at(a - 0.8, b + k), at(a + 0.8, b + k), "rgba(92,90,104,0.5)", 1); }
  }
  // the front walk: slabs from the bottom step out to the street
  for (const [id, p] of Object.entries(MAP_PLOTS)) {
    const o = SLIDE[id] || 0, y0 = 2.0, y1 = LOT - STREET_W + 0.1, w = 0.66, q = (a0, b0, a1, b1, col, dy) => p.flip ? quad(p.c + b0, p.r + a0 + o, p.c + b1, p.r + a1 + o, col, dy) : quad(p.c + a0 + o, p.r + b0, p.c + a1 + o, p.r + b1, col, dy);
    q(-w, y0, w, y1, "#aaa7a4"); edge("#827f82", 1.6);
    const n = 6; for (let i = 0; i < n; i++) for (const k of [0, 1]) { const b0 = y0 + (y1 - y0) * i / n, b1 = y0 + (y1 - y0) * (i + 1) / n; q(k ? 0.03 : -w + 0.05, b0 + 0.03, k ? w - 0.05 : -0.03, b1 - 0.03, (i + k) % 2 ? "#9d9a9a" : "#b5b2ae"); }
  }
  drawPondBed(x); drawField(x);
}
function boulder(x, X, Y, w, h, c) {
  x.beginPath(); x.ellipse(X + w * 0.12, Y + h * 0.16, w * 1.12, h * 0.42, 0, 0, 7); x.fillStyle = "rgba(34,40,26,0.3)"; x.fill();
  const g = x.createLinearGradient(X - w, Y - h, X + w, Y); g.addColorStop(0, lighter(c, 0.34)); g.addColorStop(0.5, c); g.addColorStop(1, darker(c, 0.42)); x.fillStyle = g;
  x.beginPath(); x.moveTo(X - w, Y); x.bezierCurveTo(X - w * 1.05, Y - h * 0.8, X - w * 0.5, Y - h * 1.05, X - w * 0.05, Y - h); x.bezierCurveTo(X + w * 0.6, Y - h * 1.0, X + w * 1.02, Y - h * 0.6, X + w, Y); x.quadraticCurveTo(X, Y + h * 0.36, X - w, Y); x.fill();
  for (let i = 0; i < 16; i++) { const a = rnd(X, i, "ba") * 6.28, d = rnd(Y, i, "bd") * 0.72; x.beginPath(); x.ellipse(X + Math.cos(a) * d * w, Y - h * 0.42 + Math.sin(a) * d * h * 0.5, 0.7 + rnd(i, X, "br"), 0.6, 0, 0, 7); x.fillStyle = i % 3 ? "rgba(40,38,34,0.25)" : "rgba(104,124,66,0.55)"; x.fill(); }
}
function dabs(x, X, Y, w, h, cols, n, key) { for (let i = 0; i < n; i++) { const a = rnd(key, i, "da") * 6.283, d = Math.sqrt(rnd(key, i, "dd")), up = Math.sin(a) * d; x.beginPath(); x.ellipse(X + Math.cos(a) * d * w, Y + up * h, 1.3 + rnd(key, i, "ds") * 1.4, 1 + rnd(key, i, "dt") * 0.8, rnd(key, i, "dr") * 3, 0, 7); x.fillStyle = cols[up > 0.35 ? 0 : up < -0.25 ? 2 : 1]; x.fill(); } }
function blades(x, X, Y, n, h, cols, key, lean = 0) { for (let i = 0; i < n; i++) { const d = (i / Math.max(1, n - 1) - 0.5) * n * 1.5, q = h * (0.65 + rnd(key, i, "bh") * 0.5); x.beginPath(); x.moveTo(X + d, Y); x.quadraticCurveTo(X + d + lean * 0.4, Y - q * 0.6, X + d * 1.5 + lean + (rnd(key, i, "bl") - 0.5) * 4, Y - q); x.strokeStyle = cols[i % cols.length]; x.lineWidth = 1.5; x.lineCap = "round"; x.stroke(); } }
// The pond: a soft bank, deep water in the middle, boulders and reeds round it.
function drawPondBed(x) {
  const X = wx(POND.c, POND.r), Y = wy(POND.c, POND.r);
  pondPath(x, 1.2, 4); x.fillStyle = "#7c9a5a"; x.fill(); pondPath(x, 1.11, 3); x.fillStyle = "#8b7d5c"; x.fill(); pondPath(x, 1.05, 1); x.fillStyle = "#675d45"; x.fill();
  x.save(); pondPath(x); x.clip();
  x.save(); x.translate(X, Y); x.scale(1, 0.42); const g = x.createRadialGradient(0, 14, 10, 0, 0, 122); g.addColorStop(0, "#1f5866"); g.addColorStop(0.5, "#2f7680"); g.addColorStop(0.82, "#4f999b"); g.addColorStop(1, "#86bcae"); x.fillStyle = g; x.fillRect(-130, -140, 260, 280); x.restore();
  // pebbles showing in the shallows, and the bank's shadow on the water
  for (let i = 0; i < 90; i++) { const a = i / 90 * 6.283, k = 0.86 + rnd(i, 1, "pb") * 0.12; x.beginPath(); x.ellipse(X + Math.cos(a) * 112 * k, Y + Math.sin(a) * 44 * k, 1.6 + rnd(i, 2, "pb") * 2.2, 1.1 + rnd(i, 3, "pb"), 0, 0, 7); x.fillStyle = i % 2 ? "rgba(196,206,184,0.35)" : "rgba(60,74,64,0.3)"; x.fill(); }
  pondPath(x, 1.03, -3); x.strokeStyle = "rgba(14,38,44,0.4)"; x.lineWidth = 9; x.stroke();
  x.restore();
  // round the edge, back to front: boulders, moss, reeds, irises
  const ring = []; for (let i = 0; i < 40; i++) { const a = i / 40 * 6.283 + rnd(i, 7, "ra") * 0.1, w = 5 + rnd(i, 8, "rw") * 8; ring.push([X + Math.cos(a) * 118, Y + Math.sin(a) * 48 + 3, i, w]); }
  ring.sort((a, b) => a[1] - b[1]).forEach(([a, b, i, w]) => {
    const kind = rnd(i, 9, "rk");
    if (kind < 0.58) boulder(x, a, b, w, w * (0.7 + rnd(i, 5, "rh") * 0.35), ["#8d897e", "#7c7b74", "#9c978a"][i % 3]);
    else if (kind < 0.8) { blades(x, a, b, 9, 23, ["#4f7a3f", "#6b9648", "#87ad5a"], "rd" + i, 3); if (i % 2) for (const d of [-4, 3]) { x.strokeStyle = "#6f5232"; x.lineWidth = 1; x.beginPath(); x.moveTo(a + d, b); x.lineTo(a + d * 1.5, b - 27); x.stroke(); x.strokeStyle = "#6b4527"; x.lineWidth = 3; x.beginPath(); x.moveTo(a + d * 1.4, b - 22); x.lineTo(a + d * 1.5, b - 28); x.stroke(); } }
    else { blades(x, a, b, 7, 15, ["#4f7a3f", "#6b9648"], "ir" + i); for (const [p, q] of [[-4, -15], [3, -18], [7, -13]]) for (const [u, v, c] of [[-2, 1, "#7a68c4"], [2, 1, "#7a68c4"], [0, -2, "#a392e2"], [0, 0.6, "#f0d56a"]]) { x.beginPath(); x.ellipse(a + p + u, b + q + v, 1.9, 1.6, 0, 0, 7); x.fillStyle = c; x.fill(); } }
  });
}
// The rice fields: raised grassy banks, and four paddies at different stages.
function drawField(x) {
  const at = (c, r, z = 0) => [wx(c, r), wy(c, r) - z];
  const quad = (c0, r0, c1, r1, col, z = 0) => { x.beginPath(); x.moveTo(...at(c0, r0, z)); x.lineTo(...at(c1, r0, z)); x.lineTo(...at(c1, r1, z)); x.lineTo(...at(c0, r1, z)); x.closePath(); x.fillStyle = col; x.fill(); };
  const C = FIELD.c, R = FIELD.r, H = 3.02;
  // the whole field stands on a low earth bank
  x.beginPath(); x.moveTo(...at(C - H, R + H)); x.lineTo(...at(C + H, R + H)); x.lineTo(...at(C + H, R - H)); x.lineTo(...at(C + H, R - H, 6)); x.lineTo(...at(C + H, R + H, 6)); x.lineTo(...at(C - H, R + H, 6)); x.closePath(); x.fillStyle = "#6f5a3c"; x.fill();
  quad(C - H, R - H, C + H, R + H, "#8a7650", 6);
  // grass along the banks
  for (let i = 0; i < 420; i++) { const side = i % 6, t = (rnd(i, 1, "gb") - 0.5) * 2 * H, o = (rnd(i, 2, "gb") - 0.5) * 0.24, c = side < 3 ? C + [-2.89, 0, 2.89][side] + o : C + t, r = side < 3 ? R + t : R + [-2.89, 0, 2.89][side - 3] + o, [X, Y] = at(c, r, 6); x.beginPath(); x.ellipse(X, Y, 2.4, 1.4, 0, 0, 7); x.fillStyle = ["#7d9b52", "#6c8a47", "#94ae63"][i % 3]; x.fill(); }
  for (const [a, b, kind] of PADDIES) {
    if (kind === "yard") continue;
    const c = C + a, r = R + b, n = PADDY;
    // cut into the bank: the inside walls, then the water
    quad(c, r, c + n, r + n, "#5a4830", 6); quad(c + 0.07, r + 0.07, c + n, r + n, kind === "gold" ? "#8f7a48" : "#3f7c80", 3);
    x.save(); x.beginPath(); [[c, r], [c + n, r], [c + n, r + n], [c, r + n]].forEach(([u, v], i) => i ? x.lineTo(...at(u, v, 4)) : x.moveTo(...at(u, v, 4))); x.closePath();
    if (kind !== "gold") { x.clip(); const [p, q] = at(c + n / 2, r + n / 2), g = x.createLinearGradient(p, q - 44, p, q + 44); g.addColorStop(0, "rgba(206,232,226,0.65)"); g.addColorStop(0.55, "rgba(120,176,176,0.25)"); g.addColorStop(1, "rgba(30,74,82,0.35)"); x.fillStyle = g; x.fillRect(p - 90, q - 50, 180, 100); }
    x.restore();
    // the plants, row by row from the back
    const step = kind === "young" ? 0.26 : 0.125, tuft = [];
    for (let i = step / 2 + 0.05; i < n - 0.05; i += step) for (let j = 0.1; j < n - 0.05; j += kind === "young" ? 0.2 : 0.14) {
      const u = c + i + (rnd(i, j, "ru" + a) - 0.5) * 0.04, v = r + j + (rnd(i, j, "rv" + b) - 0.5) * 0.05;
      if (Math.hypot((u - MILL.c - DITCH[1]) * 0.62, v - MILL.r - 1.04) < 0.42) continue;      // where the ditch comes in
      if (kind === "gold" && i > n * 0.62) continue;                       // this strip has been cut
      tuft.push([...at(u, v, 3), u + v, i, j]);
    }
    tuft.sort((p, q) => p[2] - q[2]).forEach(([X, Y, , i, j]) => {
      if (kind === "young") { x.beginPath(); x.ellipse(X, Y + 1.5, 3, 1.2, 0, 0, 7); x.fillStyle = "rgba(24,58,60,0.35)"; x.fill(); blades(x, X, Y, 3, 8, ["#7fb04c", "#a4cb66", "#8dbd55"], i + "y" + j); }
      else if (kind === "gold") { blades(x, X, Y, 4, 14, ["#a9873c", "#c9a34e", "#bb9444", "#8d7434"], i + "g" + j, 2); for (const d of [-1, 2.5]) { x.beginPath(); x.ellipse(X + d + 2, Y - 13 - (j * 7) % 2, 1.1, 2.3, 0.5, 0, 7); x.fillStyle = "#d8b45c"; x.fill(); } }
      else blades(x, X, Y, 4, 13, ["#4d8038", "#6ca048", "#8cbd5c", "#5b9040"], i + "p" + j, 1.5);
    });
    if (kind === "gold") {                                                 // stubble, and sheaves tied up to dry
      for (let i = n * 0.66; i < n - 0.05; i += 0.13) for (let j = 0.1; j < n; j += 0.16) { const [X, Y] = at(c + i, r + j, 3); x.strokeStyle = "#b99a58"; x.lineWidth = 1.2; x.beginPath(); x.moveTo(X, Y); x.lineTo(X + 0.6, Y - 3); x.stroke(); }
      for (const j of [0.4, 1.1, 1.8, 2.4]) { const [X, Y] = at(c + n * 0.82, r + j, 3); x.beginPath(); x.ellipse(X + 2, Y + 1, 8, 3.5, 0, 0, 7); x.fillStyle = "rgba(50,38,18,0.35)"; x.fill(); for (let k = -6; k <= 6; k++) { x.beginPath(); x.moveTo(X + k * 1.15, Y + 1 - Math.abs(k) * 0.15); x.quadraticCurveTo(X + k * 0.2, Y - 10, X + k * 0.95, Y - 20 + Math.abs(k) * 0.6); x.strokeStyle = ["#c39c4a", "#d8b660", "#a78340"][(k + 6) % 3]; x.lineWidth = 1.7; x.stroke(); } x.strokeStyle = "#7d5a2c"; x.lineWidth = 2; x.beginPath(); x.moveTo(X - 3, Y - 10); x.lineTo(X + 3, Y - 9.6); x.stroke(); }
    }
  }
  // the mill's yard: a grassy bank, worn bare round the building
  { const m = MILL, c0 = C - H + 0.03, r0 = R - H + 0.03, c1 = C - 0.03, r1 = R - 0.03;
    quad(c0, r0, c1, r1, "#86a058", 6);
    for (let i = 0; i < 520; i++) { const [X, Y] = at(c0 + 0.06 + rnd(i, 1, "yd") * (c1 - c0 - 0.12), r0 + 0.06 + rnd(i, 2, "yd") * (r1 - r0 - 0.12), 6); x.beginPath(); x.ellipse(X, Y, 1.5 + rnd(i, 3, "yd") * 1.8, 0.9, 0, 0, 7); x.fillStyle = ["rgba(108,138,70,0.6)", "rgba(150,176,98,0.55)", "rgba(124,152,80,0.6)"][i % 3]; x.fill(); }
    for (let i = 0; i < 260; i++) { const t = rnd(i, 1, "wr") * 6.283, d = Math.sqrt(rnd(i, 2, "wr")), [X, Y] = at(m.c + 0.12 + Math.cos(t) * d * 1.28, m.r - 0.06 + Math.sin(t) * d * 0.98, 6); x.beginPath(); x.ellipse(X, Y, 5, 2.6, 0, 0, 7); x.fillStyle = i % 3 ? "rgba(158,140,102,0.3)" : "rgba(134,118,84,0.3)"; x.fill(); }
    // the ditch, cut into the bank and running into the next paddy
    const a = m.c + DITCH[0], b = m.c + DITCH[1], v0 = m.r + RACE[0], v1 = m.r + RACE[1], bed = (o, z) => { x.beginPath(); for (let i = 0; i <= 20; i++) { const u = a + (b - a) * i / 20; i ? x.lineTo(...at(u, v0 - o + Math.sin(i * 1.3) * 0.02, z)) : x.moveTo(...at(u, v0 - o, z)); } for (let i = 20; i >= 0; i--) x.lineTo(...at(a + (b - a) * i / 20, v1 + o + Math.sin(i * 1.7) * 0.02, z)); x.closePath(); };
    bed(0.09, 6); x.fillStyle = "#6d6146"; x.fill(); bed(0, 5.5); x.fillStyle = "#3b4a42"; x.fill();
    x.save(); bed(0, 4.4); x.clip(); { const p = at(a, v0, 4), q = at(b, v1, 4), g = x.createLinearGradient(p[0], p[1], q[0], q[1]); g.addColorStop(0, "#2d5f66"); g.addColorStop(0.5, "#3f7f84"); g.addColorStop(1, "#5a9a98"); x.fillStyle = g; x.fillRect(p[0] - 40, p[1] - 30, 200, 120); }
    for (let i = 0; i < 70; i++) { const [X, Y] = at(a + rnd(i, 1, "pb") * (b - a), v0 + rnd(i, 2, "pb") * (v1 - v0), 3.6); x.beginPath(); x.ellipse(X, Y, 1.2 + rnd(i, 3, "pb") * 1.3, 0.8, 0, 0, 7); x.fillStyle = i % 2 ? "rgba(190,206,186,0.22)" : "rgba(30,50,48,0.25)"; x.fill(); } x.restore();
    ditchStones(x, 0, (u, v) => at(m.c + u, m.r + v, 6));
    for (let i = 0; i < 16; i++) { const e = i % 4, t = rnd(i, 1, "yt"), u = e === 0 ? c0 + 0.12 : e === 1 ? c1 - 0.1 : c0 + 0.2 + t * 2.4, v = e < 2 ? r0 + 0.15 + t * (e ? 1.3 : 1.3) : e === 2 ? r0 + 0.12 : r1 - 0.12; blades(x, ...at(u, v, 6), 5, 8, ["#5d8640", "#7ba352", "#94b867"], "yt" + i, 1.2); } }
}
// The light on the ground. By day, a mellow haze. By night: dim and cool it, then put the light back in —
// warm pools at the doors, lanterns mirrored in the wet stone.
function duskOnGround(x) {
  const at = (c, r) => [wx(c, r), wy(c, r)];
  // fallen petals, thickest where the cherry trees are
  const trees = [...MAP_LAYOUT.woods.filter(t => t.kind === "tree-2").map(t => [t.x, t.y]), ...STARTER_SPOTS.filter(t => t[0] === "tree-2").map(t => at(t[1] + 0.5, t[2] + 0.5))];
  trees.forEach(([X, Y], i) => { for (let k = 0; k < 34; k++) { const a = rnd(i, k, "pa") * 7, d = Math.sqrt(rnd(i, k, "pd")) * 58; x.fillStyle = k % 3 ? "rgba(255,196,216,0.85)" : "rgba(255,226,236,0.9)"; x.beginPath(); x.ellipse(X + Math.cos(a) * d, Y + Math.sin(a) * d * 0.5, 2.1, 1.3, a, 0, 7); x.fill(); } });
  x.save();
  x.globalCompositeOperation = "multiply"; x.fillStyle = SKY === "day" ? "rgb(242,234,218)" : "rgb(140,152,184)"; x.fillRect(0, 0, WORLD_W, WORLD_H);
  if (SKY === "day") {
    // patches of warm sun on the lawns
    x.globalCompositeOperation = "soft-light";
    for (const p of Object.values(MAP_PLOTS)) { const X = wx(p.c, p.r) - 60, Y = wy(p.c, p.r) + 20; x.save(); x.translate(X, Y); x.scale(1, 0.5); const g = x.createRadialGradient(0, 0, 0, 0, 0, 170); g.addColorStop(0, "rgba(255,240,196,0.55)"); g.addColorStop(1, "rgba(255,240,196,0)"); x.fillStyle = g; x.beginPath(); x.arc(0, 0, 170, 0, 7); x.fill(); x.restore(); }
    x.restore(); return;
  }
  x.globalCompositeOperation = "lighter";
  const pool = (X, Y, rx, ry, rgb, a) => { x.save(); x.translate(X, Y); x.scale(1, ry / rx); const g = x.createRadialGradient(0, 0, 0, 0, 0, rx); g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(0.5, `rgba(${rgb},${a * 0.35})`); g.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = g; x.beginPath(); x.arc(0, 0, rx, 0, 7); x.fill(); x.restore(); };
  for (const p of Object.values(MAP_PLOTS)) {
    const [X, Y] = p.flip ? at(p.c + 3.1, p.r) : at(p.c, p.r + 3.1);
    pool(X, Y, 120, 58, "255,150,70", 0.2); pool(wx(p.c, p.r), wy(p.c, p.r) + 10, 170, 84, "255,150,80", 0.12);
    pool(X, Y + 26, 15, 46, "255,170,90", 0.18);
  }
  for (const a of STREETS) for (const b of STREETS) { const [X, Y] = at(a, b); pool(X, Y, 118, 56, "255,86,52", 0.26); for (let i = -2; i <= 2; i++) pool(X + i * 32, Y + 8 + rnd(a, i, "rf") * 8, 6, 30, i % 2 ? "255,96,58" : "255,150,90", 0.4); }
  // lampposts: a wide pool on the road, bright in the middle, and its shine in the stone
  for (const l of LAMPS) { const [X, Y] = at(l.lc, l.lr); pool(X, Y, 132, 66, "255,158,78", 0.42); pool(X, Y, 62, 31, "255,186,112", 0.2); pool(X, Y + 14, 9, 40, "255,190,120", 0.2); }
  x.restore();
}
// Little pictures of light, made once, so the map can place them cheaply.
const GLOWS = new Map();
function glowPic(key, size, draw) {
  if (!GLOWS.has(key)) { const cv = document.createElement("canvas"); cv.width = cv.height = size * 2.5; const x = cv.getContext("2d"); x.scale(2.5, 2.5); x.translate(size / 2, size / 2); draw(x); GLOWS.set(key, cv); }
  return GLOWS.get(key);
}
function lightAt(x, X, Y, rx, ry, a) {              // a soft warm pool, added to what's there
  const pic = glowPic("pool", 64, g => { const q = g.createRadialGradient(0, 0, 0, 0, 0, 32); q.addColorStop(0, "rgba(255,190,110,0.8)"); q.addColorStop(0.4, "rgba(255,168,88,0.3)"); q.addColorStop(1, "rgba(255,150,70,0)"); g.fillStyle = q; g.fillRect(-32, -32, 64, 64); });
  x.globalAlpha = a; x.drawImage(pic, X - rx, Y - ry, rx * 2, ry * 2); x.globalAlpha = 1;
}
function hungLamp(x, X, Y) {
  const pic = glowPic("red" + SKY, 60, g => {
    if (SKY === "night") return lampGlow(g, 0, 0, 5.6, "#dc4532");
    g.fillStyle = "#c4493b"; g.beginPath(); g.ellipse(0, 0, 5.6, 7, 0, 0, 7); g.fill(); g.fillStyle = "rgba(255,226,200,0.35)"; g.beginPath(); g.ellipse(-1.6, 0, 2, 5.4, 0, 0, 7); g.fill(); g.fillStyle = "#3a2c2a"; g.fillRect(-3, -8, 6, 1.8); g.fillRect(-3, 6.3, 6, 1.8);
  });
  x.drawImage(pic, X - 30, Y - 30, 60, 60);
}
// A string of paper lanterns across a street corner, on two poles. Each one
// hangs from its own point on the line and swings from there.
function drawGarland(x, c, r, now) {
  const X = wx(c, r), Y = wy(c, r), w = 88, top = 36, t = now / 1000, blow = Math.sin(t * 0.55 + c + r) * 1.2;
  x.fillStyle = SKY === "day" ? "#4a3a34" : "#231c22"; for (const s of [-1, 1]) { x.fillRect(X + s * w - 1.7, Y - top - 6, 3.4, top + 6); x.beginPath(); x.arc(X + s * w, Y - top - 6, 2.6, 0, 7); x.fill(); }
  const dip = 15 + Math.sin(t * 0.8 + c) * 1.1, on = (u) => [X + w * u + blow * (1 - u * u), Y - top + dip * (1 - u * u)];
  x.strokeStyle = SKY === "day" ? "#3d302c" : "#15111a"; x.lineWidth = 1.5; x.beginPath(); for (let i = 0; i <= 24; i++) { const q = on(i / 12 - 1); i ? x.lineTo(...q) : x.moveTo(...q); } x.stroke();
  for (let i = -2; i <= 2; i++) {
    const [a, b] = on(i * 0.36), swing = Math.sin(t * 1.5 + i * 1.1 + c * 2 + r) * 0.13 + blow * 0.03;
    x.save(); x.translate(a, b); x.rotate(swing); x.beginPath(); x.moveTo(0, 0); x.lineTo(0, 5); x.stroke(); hungLamp(x, 0, 12); x.restore();
  }
}
// ── LIFE ON THE MAP ────────────────────────────────────────────────────────
// Everything below moves. t is the time in seconds.
const dusked = new Map();
const skyHex = (h) => { if (SKY === "day") return h; if (!dusked.has(h)) { const T = TINTS.night.all; dusked.set(h, "#" + [1, 3, 5].map((i, k) => Math.round(parseInt(h.slice(i, i + 2), 16) * T[k]).toString(16).padStart(2, "0")).join("")); } return dusked.get(h); };
const PADS = [[-78, 2, 12], [-60, 12, 8], [-68, -12, 7], [-18, 24, 11], [2, 31, 7], [60, 8, 12], [77, -2, 8], [50, -14, 7], [-26, -18, 9], [14, -25, 7]];
function drawPond(x, t) {
  const X = wx(POND.c, POND.r), Y = wy(POND.c, POND.r), night = SKY === "night";
  x.save(); pondPath(x, 0.99); x.clip();
  // now and then, one small ring spreads across the water
  for (let i = 0; i < 2; i++) { const u = t / 9 + i * 0.5, k = Math.floor(u), p = (u - k) * 2.4; if (p > 1) continue; const a = X + (rnd(i, k, "ri") - 0.5) * 150, b = Y + (rnd(k, i, "rj") - 0.5) * 46; for (const d of [0, 0.22]) { const q = p - d; if (q <= 0) continue; x.beginPath(); x.ellipse(a, b, q * 24, q * 10, 0, 0, 7); x.strokeStyle = night ? `rgba(206,226,244,${0.42 * (1 - p)})` : `rgba(255,255,255,${0.5 * (1 - p)})`; x.lineWidth = 1.1; x.stroke(); } }
  // lily pads, rocking gently
  PADS.forEach(([a, b, r], i) => {
    const px = X + a + Math.sin(t * 0.5 + i * 2.1) * 1.6, py = Y + b + Math.sin(t * 0.8 + i) * 0.7, rot = i * 1.3;
    x.beginPath(); x.ellipse(px + 1.4, py + 2.2, r, r * 0.5, 0, 0, 7); x.fillStyle = "rgba(8,34,42,0.4)"; x.fill();
    const pad = (k, dy) => { x.beginPath(); for (let j = 0; j <= 22; j++) { const q = rot + 0.22 + j / 22 * (6.283 - 0.44); x.lineTo(px + Math.cos(q) * r * k, py + dy + Math.sin(q) * r * 0.5 * k); } x.lineTo(px, py + dy); x.closePath(); };
    pad(1, 0); x.fillStyle = skyHex("#3f6f3c"); x.fill(); const g = x.createLinearGradient(px - r, py - r * 0.5, px + r, py + r * 0.5); g.addColorStop(0, skyHex("#8bbb62")); g.addColorStop(1, skyHex("#4f8646")); pad(0.93, -0.7); x.fillStyle = g; x.fill();
    x.strokeStyle = night ? "rgba(150,190,120,0.35)" : "rgba(200,226,150,0.5)"; x.lineWidth = 0.7; for (let j = 0; j < 7; j++) { const q = rot + 0.55 + j * 0.86; x.beginPath(); x.moveTo(px, py - 0.7); x.lineTo(px + Math.cos(q) * r * 0.82, py - 0.7 + Math.sin(q) * r * 0.41); x.stroke(); }
    if (i % 3 === 0) {                             // a lotus, petal by petal
      const lx = px + 1, ly = py - 3; for (const [ring, n, c, up] of [[6.2, 8, "#e79ab8", 0], [4.4, 7, "#f3bfd2", 2], [2.6, 5, "#fde4ec", 3.6]]) for (let j = 0; j < n; j++) { const q = j / n * 6.283 + ring; x.save(); x.translate(lx + Math.cos(q) * ring * 0.62, ly - up + Math.sin(q) * ring * 0.3); x.rotate(Math.atan2(Math.sin(q) * 0.5 - 0.5, Math.cos(q)) + Math.PI / 2); x.beginPath(); x.ellipse(0, 0, ring * 0.3, ring * 0.56, 0, 0, 7); x.fillStyle = skyHex(c); x.fill(); x.restore(); } x.beginPath(); x.ellipse(lx, ly - 4, 1.5, 1.1, 0, 0, 7); x.fillStyle = "#f3cf62"; x.fill();
    }
  });
  x.restore();
  // paper lights set adrift, at night
  if (night) for (const [a, b, i] of [[-40, 0, 0], [30, 24, 2], [90, 6, 4]]) {
    const px = X + a + Math.sin(t * 0.23 + i * 2) * 7, py = Y + b + Math.sin(t * 0.9 + i) * 0.9, f = 0.9 + Math.sin(t * 7 + i * 3) * 0.06;
    x.globalCompositeOperation = "lighter"; lightAt(x, px, py - 1, 36, 19, 0.62 * f); lightAt(x, px, py + 11, 5, 15, 0.7); x.globalCompositeOperation = "source-over";
    x.beginPath(); x.moveTo(px - 4.4, py - 10); x.lineTo(px + 4.4, py - 10); x.lineTo(px + 3.6, py); x.lineTo(px - 3.6, py); x.closePath(); const g = x.createLinearGradient(0, py - 10, 0, py); g.addColorStop(0, "#ffc878"); g.addColorStop(0.6, "#fff0c0"); g.addColorStop(1, "#ffbe66"); x.fillStyle = g; x.fill(); x.fillStyle = "#5e3f2a"; x.fillRect(px - 5, py - 0.6, 10, 1.8);
  }
}
// The mill wheel, and wind crossing the rice.
// Rounded river stones bedded along the ditch: 0 = the far bank, 1 = the near one.
function ditchStones(x, near, at) {
  const L = [], put = (u, v, w, h, i) => L.push([...at(u, v), w, h, ["#8d897e", "#7d7a71", "#9b968a", "#86837a"][i % 4], i]);
  for (let u = DITCH[0] + 0.04, i = 0; u < DITCH[1] - 0.04; i++) { const w = 3.2 + rnd(i, near, "dw") * 2.6; put(u, (near ? RACE[1] + 0.1 : RACE[0] - 0.09) + (rnd(i, near, "dv") - 0.5) * 0.05, w, w * (0.72 + rnd(i, near, "dh") * 0.3), i); u += w / 32 * 1.45; }
  // the spring it rises from: a heap of mossy rocks, so the water has somewhere to come from
  if (near) { put(DITCH[0] - 0.02, RACE[1] - 0.02, 6.5, 8, 1); put(DITCH[0] - 0.1, RACE[1] - 0.16, 7, 10, 2); } else { put(DITCH[0] - 0.08, RACE[0] + 0.02, 7.5, 11, 0); put(DITCH[0] - 0.13, RACE[0] + 0.16, 7, 12, 3); }
  // a bigger one each side of the mouth
  put(DITCH[1] - 0.02, near ? RACE[1] + 0.13 : RACE[0] - 0.12, 7, 7.5, near ? 2 : 1);
  L.sort((p, q) => p[1] - q[1]).forEach(([X, Y, w, h, c, i]) => { x.beginPath(); x.ellipse(X + 1, Y + 0.8, w * 1.12, w * 0.5, 0, 0, 7); x.fillStyle = "rgba(48,52,28,0.3)"; x.fill(); boulder(x, X, Y, w, h, c); if (i % 3 === 1) blades(x, X + w * 0.8, Y + 1.4, 4, 6, ["#5d8640", "#7ba352", "#94b867"], "ds" + near + i, 1); });
}
function drawWheel(x, t) {
  const R = 17, n = 12, mid = (RACE[0] + RACE[1]) / 2, half = 0.13, c0 = MILL.c - 0.04, Z = 6 + R - 4.6, on = (a, r, d) => { const k = MILL.r + mid - half + d * half * 2; return [wx(c0, k) + Math.cos(a) * r, wy(c0, k) + Math.cos(a) * r * 0.5 + Math.sin(a) * r - Z]; }, c = (h) => skyHex(h), night = SKY === "night", foam = night ? "186,214,230" : "236,247,248";
  const path = (pts) => { x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); }, rim = (d, r, w, col) => { path(Array.from({ length: 41 }, (_, i) => on(i / 40 * 6.283, r, d))); x.strokeStyle = c(col); x.lineWidth = w; x.stroke(); };
  const race = (u, v, z = 4.4) => [wx(MILL.c + u, MILL.r + RACE[0] + 0.1 + v * (RACE[1] - RACE[0] - 0.14)), wy(MILL.c + u, MILL.r + RACE[0] + 0.1 + v * (RACE[1] - RACE[0] - 0.14)) - z];
  // the current, running past
  // soft glints sliding along with it, fading in and out inside the ditch
  const glint = (u, v, w, a) => { const [X, Y] = race(u, v); x.save(); x.translate(X, Y); x.rotate(0.464); x.beginPath(); x.ellipse(0, 0, w, 0.75, 0, 0, 7); x.fillStyle = `rgba(${foam},${a})`; x.fill(); x.restore(); };
  for (let i = 0; i < 13; i++) { const p = (t * (0.13 + rnd(i, 3, "cu") * 0.05) + rnd(i, 1, "cu")) % 1; glint(DITCH[0] + 0.12 + p * (DITCH[1] - DITCH[0] - 0.2), 0.16 + rnd(i, 2, "cu") * 0.68 + Math.sin(t * 1.3 + i) * 0.05, 2.2 + rnd(i, 4, "cu") * 3.4, 0.34 * Math.sin(p * 3.14)); }
  // axle out of the wall, back rim and spokes, paddles, then the front rim
  const wall = [wx(c0, MILL.r + 0.69), wy(c0, MILL.r + 0.69) - Z]; path([wall, on(0, 0, 0)]); x.strokeStyle = c("#3f2a1d"); x.lineWidth = 6; x.lineCap = "butt"; x.stroke();
  const spin = -t * 0.45; rim(0, R, 3, "#4a3224"); rim(0, R * 0.7, 1.6, "#4a3224"); for (let i = 0; i < 6; i++) { const a = spin + i * 1.0472; path([on(a, 0, 0), on(a, R, 0)]); x.strokeStyle = c("#4a3224"); x.lineWidth = 2; x.stroke(); }
  Array.from({ length: n }, (_, i) => spin + i / n * 6.283).sort((a, b) => Math.sin(a) - Math.sin(b)).forEach(a => { path([on(a, R * 0.74, 0), on(a, R * 1.12, 0), on(a, R * 1.12, 1), on(a, R * 0.74, 1)]); x.closePath(); x.fillStyle = c(Math.sin(a) < 0 ? "#a57a50" : "#6d4a30"); x.fill(); x.strokeStyle = c("#3f2a1d"); x.lineWidth = 0.7; x.stroke(); });
  path([on(0, 0, 0), on(0, 0, 1.3)]); x.strokeStyle = c("#4a3224"); x.lineWidth = 5; x.stroke();
  for (let i = 0; i < 6; i++) { const a = spin + i * 1.0472; path([on(a, 0, 1), on(a, R, 1)]); x.strokeStyle = c("#5d3f2b"); x.lineWidth = 3; x.stroke(); x.strokeStyle = c("#98704a"); x.lineWidth = 1.4; x.stroke(); }
  rim(1, R, 3.8, "#54392a"); rim(1, R, 1.9, "#9a7049"); rim(1, R * 0.7, 2, "#7a5539"); x.beginPath(); x.arc(...on(0, 0, 1.2), 3, 0, 7); x.fillStyle = c("#8d8f92"); x.fill();
  // the water closes over the bottom of the wheel, with a little froth where paddles meet it
  x.save(); path([race(-0.68, -0.1), race(0.72, -0.1), race(0.72, 1.1), race(-0.68, 1.1)]); x.closePath(); x.clip(); x.fillStyle = night ? "rgba(46,98,118,0.62)" : "rgba(75,146,154,0.62)"; x.fillRect(race(-1, 1)[0] - 20, race(-1, 0)[1] - 20, 140, 100); x.restore();
  for (let i = 0; i < 9; i++) { const p = (t * 0.6 + i / 9) % 1, q = race(-0.05 + p * 0.7, 0.2 + (i % 3) * 0.3); x.beginPath(); x.ellipse(q[0], q[1], 1.2 + p * 2.4, 0.7 + p * 1.1, 0.3, 0, 7); x.fillStyle = `rgba(${foam},${0.5 * (1 - p)})`; x.fill(); }
  { const e = thingPic("ditch"); x.drawImage(e.cv, wx(MILL.c, MILL.r) - e.ox, wy(MILL.c, MILL.r) - 6 - e.oy, e.w, e.h); }
  // where it slips over the lip into the paddy: a pale tongue of water, then rings widening out
  { const m = (u, v, z) => [wx(MILL.c + DITCH[1] + u, MILL.r + 1.04 + v), wy(MILL.c + DITCH[1] + u, MILL.r + 1.04 + v) - z], g0 = m(-0.12, 0, 4.4), g1 = m(0.34, 0, 3), g = x.createLinearGradient(...g0, ...g1); g.addColorStop(0, `rgba(${foam},0)`); g.addColorStop(0.35, `rgba(${foam},0.42)`); g.addColorStop(1, `rgba(${foam},0)`);
    const w = 0.02 * Math.sin(t * 1.7); x.beginPath(); x.moveTo(...m(-0.12, -0.14, 4.4)); x.quadraticCurveTo(...m(0.12, -0.17 + w, 3.6), ...m(0.36, -0.26, 3)); x.quadraticCurveTo(...m(0.46, 0, 3), ...m(0.36, 0.26, 3)); x.quadraticCurveTo(...m(0.12, 0.17 + w, 3.6), ...m(-0.12, 0.14, 4.4)); x.closePath(); x.fillStyle = g; x.fill();
    for (let i = 0; i < 3; i++) { const p = (t * 0.28 + i / 3) % 1, q = m(0.16 + p * 0.16, 0, 3); x.beginPath(); x.ellipse(q[0], q[1], 3 + p * 11, 1.5 + p * 5, 0, -0.9, 2.5); x.strokeStyle = `rgba(${foam},${0.42 * (1 - p) * Math.min(1, p * 5)})`; x.lineWidth = 0.9; x.stroke(); }
    for (let i = 0; i < 7; i++) { const p = (t * 0.5 + rnd(i, 1, "fm")) % 1, q = m(0.04 + p * 0.22, (rnd(i, 2, "fm") - 0.5) * 0.26 * (1 + p), 3.4); x.beginPath(); x.ellipse(q[0], q[1], 0.8 + p * 1.3, 0.5 + p * 0.7, 0, 0, 7); x.fillStyle = `rgba(${foam},${0.5 * Math.sin(p * 3.14)})`; x.fill(); } }
  // drips off the rising paddles
  for (let i = 0; i < 6; i++) { const p = (t * 0.9 + i / 6) % 1, q = on(0.5 - i * 0.14, R * 1.05, (i % 3) / 2); x.beginPath(); x.ellipse(q[0], q[1] + p * p * 14, 0.8, 1.5, 0, 0, 7); x.fillStyle = `rgba(${foam},${0.7 * (1 - p)})`; x.fill(); }
}
function drawWind(x, t) {
  const pic = glowPic("wind", 64, g => { const q = g.createRadialGradient(0, 0, 0, 0, 0, 32); q.addColorStop(0, "rgba(255,255,220,0.9)"); q.addColorStop(1, "rgba(255,255,220,0)"); g.fillStyle = q; g.fillRect(-32, -32, 64, 64); });
  PADDIES.forEach(([a, b, kind], i) => { if (kind === "young" || kind === "yard") return; const c = FIELD.c + a, r = FIELD.r + b, n = PADDY; x.save(); x.beginPath(); [[c, r], [c + n, r], [c + n, r + n], [c, r + n]].forEach(([u, v], j) => j ? x.lineTo(wx(u, v), wy(u, v) - 9) : x.moveTo(wx(u, v), wy(u, v) - 9)); x.closePath(); x.clip(); x.globalAlpha = SKY === "day" ? 0.3 : 0.17; for (const d of [0, 0.5]) { const p = ((t * 0.12 + d + i * 0.2) % 1) * 1.5 - 0.25, X = wx(c + n * p, r + n * 0.5), Y = wy(c + n * p, r + n * 0.5) - 9; x.save(); x.translate(X, Y); x.rotate(-0.46); x.drawImage(pic, -62, -11, 124, 22); x.restore(); } x.restore(); });
}
// Whoever is inside a building, walking about. It's the same villager you saw
// go in: drawn whole, then kept only where that wall has glass or an open door.
let paneCv = null;
const INDOOR_PACE = 21;                              // how fast they stroll about inside
function drawInside(x, e, X, Y, people, t) {
  const mask = e.glass && e.glass[0]; if (!mask || !e.room) return;
  const { a, b, b2, c, door, sx } = e.room, L1 = Math.hypot(b[0] - a[0], b[1] - a[1]), L2 = Math.hypot(c[0] - b2[0], c[1] - b2[1]), len = L1 + L2, turn = L1 / len, Q = 3.5, S = 44, H = 48;
  if (!paneCv) { paneCv = document.createElement("canvas"); paneCv.width = S * Q; paneCv.height = H * Q; }
  const g = paneCv.getContext("2d"), spot = (u) => { const f = u <= turn, [p, q, k] = f ? [a, b, u / turn] : [b2, c, (u - turn) / (1 - turn)]; return [(p[0] + (q[0] - p[0]) * k) * sx, p[1] + (q[1] - p[1]) * k, f ? 0 : 1]; };
  people.forEach(w => {
    if (!w.plan) {
      // a visit: in at the door, over to a few spots with a pause at each, and back
      // to the door. Always at the same easy pace, however far apart they are.
      // (when the map first opens they're already inside, and soon set off)
      const start = w.at == null, n = start ? -1 : 2 + Math.floor(roll(w.id + t) * 3), legs = []; let u = door * turn, at = t;
      if (start) { const from = 0.05 + 0.9 * roll(w.id + "s"), go = Math.abs(u - from) * len / INDOOR_PACE; at = t + Math.max(0, w.wait); legs.push({ u: from, to: from, at: t, go: 0 }, { u: from, to: u, at, go }); at += go; }
      for (let i = 0; i <= n; i++) { let to = door * turn; if (i < n) { to = 0.04 + 0.92 * roll(w.id + t + i); if (Math.abs(to - u) < 0.28) to = u < 0.5 ? u + 0.3 + 0.2 * roll(w.id + i) : u - 0.3 - 0.2 * roll(w.id + i); to = Math.max(0.03, Math.min(0.97, to)); } const go = Math.abs(to - u) * len / INDOOR_PACE; legs.push({ u, to, at, go }); at += go + (i < n ? 0.9 + roll(w.id + i + "p") * 1.4 : 0); u = to; }
      w.plan = legs; w.wait = at - t;
    }
    let leg = w.plan[0]; for (const q of w.plan) if (q.at <= t) leg = q;
    const f = leg.go ? Math.min(1, (t - leg.at) / leg.go) : 1, u = leg.u + (leg.to - leg.u) * f, [px, py, wall] = spot(u), moving = f < 1, n = spot(Math.max(0, Math.min(1, u + Math.sign(leg.to - leg.u) * 0.02)));
    const way = moving ? facing(n[0] - px, n[1] - py) : (wall === 0) === (sx > 0) ? "south-west" : "south-east";
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, S * Q, H * Q); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.setTransform(Q, 0, 0, Q, 0, 0); drawVillager(g, w.look, way, moving ? (f * leg.go * INDOOR_PACE / (strideOf(w.look) * 0.92)) % 1 : null, S / 2, H - 4, 0.86);
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-atop"; g.fillStyle = SKY === "night" ? "rgba(255,176,84,0.22)" : "rgba(150,112,66,0.2)"; g.fillRect(0, 0, S * Q, H * Q);       // the light in the room
    // kept only where there's glass or the open door in front of them
    g.globalCompositeOperation = "destination-in"; g.setTransform(Q, 0, 0, Q, (S / 2 - px) * Q, (H - 4 - py) * Q); g.drawImage(mask.cv, mask.x, mask.y, mask.w, mask.h);
    x.drawImage(paneCv, X + px - S / 2, Y + py - H + 4, S, H);
  });
}
// Fireflies at night. By day: butterflies, a passing flock, cloud shadows.
function drawWild(x, t) {
  if (SKY === "night") {
    const pic = glowPic("fly", 24, g => { const q = g.createRadialGradient(0, 0, 0, 0, 0, 12); q.addColorStop(0, "rgba(250,255,190,1)"); q.addColorStop(0.18, "rgba(226,250,130,0.75)"); q.addColorStop(1, "rgba(190,230,90,0)"); g.fillStyle = q; g.fillRect(-12, -12, 24, 24); });
    x.globalCompositeOperation = "lighter";
    // one to each patch of a 4 x 6 grid, so they're spread over the whole village
    for (let i = 0; i < 24; i++) { const X = MID.x - 410 + ((i % 4) + 0.15 + rnd(i, 1, "ff") * 0.7) * 205 + Math.sin(t * 0.31 + i * 1.9) * 24 + Math.sin(t * 0.83 + i) * 7, Y = MID.y - 470 + (Math.floor(i / 4) + 0.15 + rnd(i, 2, "ff") * 0.7) * 188 + Math.cos(t * 0.27 + i * 2.3) * 16, a = Math.max(0, Math.sin(t * (0.6 + rnd(i, 3, "ff") * 0.5) + i * 2.7)); if (a < 0.05) continue; x.globalAlpha = a; x.drawImage(pic, X - 6, Y - 6, 12, 12); }
    x.globalAlpha = 1; x.globalCompositeOperation = "source-over"; return;
  }
  // six butterflies, each keeping to its own part of the village
  [[-230, -260], [210, -150], [-60, 20], [-260, 210], [250, 260], [20, 420]].forEach(([hx, hy], i) => { const X = MID.x + hx + Math.sin(t * 0.21 + i * 2) * 62 + Math.sin(t * 1.3 + i) * 9, Y = MID.y + hy + Math.cos(t * 0.27 + i) * 44 + Math.sin(t * 2.3 + i) * 4, f = 0.25 + Math.abs(Math.sin(t * 9 + i)) * 0.75, c = ["#ffffff", "#f6cf5c", "#8fb4ec", "#f2a2c0"][i % 4]; x.fillStyle = c; for (const s of [-1, 1]) { x.beginPath(); x.ellipse(X + s * 2.8 * f, Y - 1.4, 2.8 * f, 3.1, s * 0.5, 0, 7); x.fill(); x.beginPath(); x.ellipse(X + s * 2 * f, Y + 1.8, 2 * f, 2, 0, 0, 7); x.fill(); } x.fillStyle = "#3b2f2a"; x.fillRect(X - 0.5, Y - 3, 1, 6); });
  // every minute or so, a single bird crosses, each time on a different line
  const turn = Math.floor(t / 55), at = (t % 55) - 6 - rnd(turn, 1, "bd") * 26, p = at / 17;
  if (p > 0 && p < 1) {
    const dir = rnd(turn, 2, "bd") < 0.5 ? 1 : -1, y0 = MID.y - 420 + rnd(turn, 3, "bd") * 760, rise = (rnd(turn, 4, "bd") - 0.5) * 380, X = MID.x + dir * (-560 + 1120 * p), Y = y0 + rise * p + Math.sin(t * 0.8) * 10, glide = Math.sin(t * 0.9) > 0.1, f = glide ? 1.6 : Math.sin(t * 9) * 5;
    x.beginPath(); x.ellipse(X - 30, Y + 104, 7, 2.6, 0, 0, 7); x.fillStyle = "rgba(30,40,20,0.14)"; x.fill();
    x.fillStyle = "#fbf7ee"; for (const s of [-1, 1]) { x.beginPath(); x.moveTo(X, Y - 1.6); x.quadraticCurveTo(X + s * 5, Y - 4 - f * 0.4, X + s * 11, Y - f); x.quadraticCurveTo(X + s * 5, Y - 0.6 - f * 0.2, X, Y + 1.8); x.fill(); } x.beginPath(); x.ellipse(X, Y, 1.9, 3.4, dir * 1.2, 0, 7); x.fill();
  }
}
function drawClouds(x, t) {
  const day = SKY === "day", pic = glowPic("cloud" + SKY, 128, g => { const q = g.createRadialGradient(0, 0, 0, 0, 0, 64); const c = day ? "38,56,34" : "150,170,206"; q.addColorStop(0, `rgba(${c},1)`); q.addColorStop(0.55, `rgba(${c},0.55)`); q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(-64, -64, 128, 128); });
  for (let i = 0; i < 4; i++) { const X = MID.x - 900 + (rnd(i, 1, "cl") * 1800 + t * (9 + i * 2)) % 1800, Y = MID.y - 640 + i * 380 + Math.sin(t * 0.07 + i) * 24; x.globalAlpha = day ? 0.17 : 0.075; x.drawImage(pic, X - 230, Y - 74, 460, 148); x.drawImage(pic, X - 90, Y - 104, 300, 120); } x.globalAlpha = 1;
}
// The red gate over the street into town.
function drawGate(x) {
  const a = [wx(GATE_AT.c, GATE_AT.r - 1.05), wy(GATE_AT.c, GATE_AT.r - 1.05)], b = [wx(GATE_AT.c, GATE_AT.r + 1.05), wy(GATE_AT.c, GATE_AT.r + 1.05)];
  const bar = (h, over, w, col) => { const dx = b[0] - a[0], dy = b[1] - a[1]; x.beginPath(); x.moveTo(a[0] - dx * over, a[1] - dy * over - h); x.lineTo(b[0] + dx * over, b[1] + dy * over - h); x.strokeStyle = col; x.lineWidth = w; x.lineCap = "butt"; x.stroke(); };
  for (const [X, Y] of [a, b]) { x.fillStyle = (SKY === "day" ? "#96907f" : "#454854"); x.beginPath(); x.ellipse(X, Y, 9, 5, 0, 0, 7); x.fill(); x.fillStyle = (SKY === "day" ? "#bb4635" : "#8f2f2c"); x.fillRect(X - 4.5, Y - 84, 9, 84); x.fillStyle = (SKY === "day" ? "#96362b" : "#6d2428"); x.fillRect(X + 1, Y - 84, 3.5, 84); x.fillStyle = "#3b2f33"; x.fillRect(X - 5.5, Y - 9, 11, 9); }
  bar(62, 0.1, 7, (SKY === "day" ? "#aa3d30" : "#832b2b")); bar(84, 0.24, 9, (SKY === "day" ? "#c24c39" : "#9a3430")); bar(91, 0.3, 7, (SKY === "day" ? "#4a4044" : "#211d28"));
}

// ── PICTURES ───────────────────────────────────────────────────────────────
// Each picture is measured when it loads, so a building can be stood with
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
        // lowest solid pixel in the middle fifth: the front corner of a base
        const m0 = Math.round(l + (r - l) * 0.42), m1 = Math.round(l + (r - l) * 0.62);
        let by = -1, bxx = (l + r) / 2;
        for (let xx = m0; xx <= m1; xx++) for (let y = cv.height - 1; y > by; y--) {
          if (d[(y * cv.width + xx) * 4 + 3] > 20) { if (y > by) { by = y; bxx = xx; } break; }
        }
        e.base = by > 0 ? { x: (l + r) / 2 + (bxx - (l + r) / 2) * 0.5, y: by } : null;
      } catch { e.box = { l: 0, r: e.img.width, t: 0, b: e.img.height }; }
      e.waits.forEach(f => f()); e.waits = [];
    };
    e.img.onerror = () => { e.bad = true; e.waits.forEach(f => f()); e.waits = []; };
    e.img.src = src;
  }
  if (onLoad && !e.ok && !e.bad) e.waits.push(onLoad);
  return e;
}
const DIRS = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
const facing = (dx, dy) => DIRS[(Math.round(Math.atan2(dy * 2, dx) / (Math.PI / 4)) + 8) % 8];

// ── THE VILLAGERS ──────────────────────────────────────────────────────────
// Sixteen townsfolk, modelled in 3D with everyday proportions: a skeleton that
// can walk, sit, kneel, reach and swing, dressed in cloth that hangs from it.
// Each pose is shot once from the angle it's needed and kept as a picture.
//   wear: kimono (long robe) · hakama (wide pleated trousers) · work (jacket and trousers)
const LOOKS_OF = [
  { who: "m", tall: 1.0,  wear: "work",   robe: "#40566f", under: "#d9d0bc", sash: "#8d7a58", legs: "#3f4350", skin: "#d3a37c", hair: "short", hue: "#231d1b", band: "#ddd5c4", apron: "#d8cfbb" },                 // cook
  { who: "f", tall: 0.94, wear: "kimono", robe: "#a25568", under: "#e6dacb", sash: "#c39a50", dots: "#d59aa6", skin: "#e0b591", hair: "bun",   hue: "#221a19", pin: "#c39a50" },
  { who: "m", tall: 1.03, wear: "hakama", robe: "#cfc8b8", under: "#e8e2d4", sash: "#2b3040", legs: "#323a50", skin: "#c99770", hair: "tied",  hue: "#1f1a1a", rest: "sword" },                                       // dojo student
  { who: "f", tall: 0.93, wear: "kimono", robe: "#557c68", under: "#ddd5c2", sash: "#a85d40", stripes: "#66907a", skin: "#b98258", hair: "bob",   hue: "#241c19", carry: "basket" },
  { who: "f", tall: 0.95, wear: "hakama", robe: "#c08f46", under: "#e8dcc4", sash: "#642f38", legs: "#642f38", skin: "#dfb390", hair: "long",  hue: "#2b1f1a", carry: "book" },                                       // student
  { who: "m", tall: 1.04, wear: "work",   robe: "#6b4234", under: "#cfc2a8", sash: "#a08c62", legs: "#4c463d", skin: "#a87148", hair: "short", hue: "#191615", coat: "#2f4557", band: "#c2b48f" },                      // carpenter
  { who: "f", tall: 0.94, wear: "kimono", robe: "#bfc3b4", under: "#e6e0d2", sash: "#47825f", skin: "#d6a682", hair: "bun",   hue: "#40291f", apron: "#ddd6c6", scarf: "#ddd6c6" },                                     // clinic helper
  { who: "m", tall: 1.0,  wear: "kimono", robe: "#414a64", under: "#cdc4b1", sash: "#8f6c44", stripes: "#4d5774", skin: "#d0a07a", hair: "short", hue: "#30221c", coat: "#54444f" },
  { who: "f", tall: 0.95, wear: "kimono", robe: "#75639a", under: "#e2d8dc", sash: "#c9b27c", dots: "#a898c4", skin: "#e4ba98", hair: "bun",   hue: "#1f181b", pin: "#c2606f", carry: "parasol" },
  { who: "m", tall: 0.96, wear: "kimono", robe: "#5f6457", under: "#d3cab6", sash: "#44413a", skin: "#cf9f7a", hair: "bald",  hue: "#c4bfb4", beard: true, coat: "#474e42", carry: "cane", old: true },                 // grandfather
  { who: "f", tall: 0.88, wear: "kimono", robe: "#6a525a", under: "#dacfbd", sash: "#96794f", skin: "#d0a380", hair: "bun",   hue: "#bdb7af", coat: "#8b7260", carry: "cane", old: true },                               // grandmother
  { who: "m", tall: 0.72, wear: "work",   robe: "#b35d3c", under: "#dfd0b6", sash: "#40566f", legs: "#4d5a68", skin: "#dbab85", hair: "short", hue: "#241b18", child: true },
  { who: "f", tall: 0.69, wear: "kimono", robe: "#c58e3d", under: "#ece0c8", sash: "#94434c", dots: "#e2c484", skin: "#c48e64", hair: "bob",   hue: "#291e19", child: true },
  { who: "m", tall: 1.01, wear: "work",   robe: "#566b45", under: "#cfc6ac", sash: "#745a3b", legs: "#5a5243", skin: "#96623e", hair: "tied",  hue: "#181413", band: "#b8a57c", carry: "basket" },                        // gardener
  { who: "f", tall: 0.97, wear: "work",   robe: "#8f3f36", under: "#dccfb8", sash: "#2b3040", legs: "#363c52", skin: "#c99470", hair: "tied",  hue: "#33211b", band: "#dccfb8" },                                          // drummer
  { who: "m", tall: 1.02, wear: "hakama", robe: "#48707a", under: "#d6cfbd", sash: "#a08f68", legs: "#51473c", skin: "#d5a681", hair: "short", hue: "#57504b", coat: "#31495a" },                                          // innkeeper
];
// Everyone gets a different one: their own if it's free, otherwise the next
// that suits their name. Oldest residents choose first, so nobody changes.
const NAME_WHO = "mfmffmfmfm" + "fmfmfmfmfmfm" + "fmfmfmfm";          // matches NAMES, one letter each
function pickLook(serial, taken) {
  const n = LOOKS_OF.length, want = NAME_WHO[serial % NAME_WHO.length], ring = Array.from({ length: n }, (_, i) => (serial * 5 + i) % n);
  const free = ring.filter(i => !taken.includes(i));
  return free.find(i => LOOKS_OF[i].who === want) ?? free[0] ?? ring[0];
}
const lookOf = (v) => v.look ?? pickLook(v.serial || 0, []);

// ── POSES ── p runs 0..1 round the loop. Angles in radians: legs [thigh forward,
// knee bend], arms [forward, out to the side, elbow bend, turn in].
const POSES = {
  stand: (p, L) => ({ legs: [[0.03, 0.05], [-0.04, 0.05]], arms: [[0.05, 0.1, 0.25, 0.1], [0, 0.1, 0.22, 0.1]], breathe: Math.sin(p * 6.283) * 0.12 }),
  walk: (p, L) => { const t = p * 6.283, A = L.wear === "work" ? 0.4 : L.wear === "hakama" ? 0.34 : 0.28, K = L.wear === "work" ? 0.8 : 0.5, leg = (q) => [A * Math.sin(q) + 0.05, 0.08 + K * Math.pow(Math.max(0, Math.cos(q)), 1.3)], arm = (q) => [-A * 0.85 * Math.sin(q), 0.09, 0.3 + 0.16 * Math.max(0, -Math.sin(q)), 0.08]; return { legs: [leg(t), leg(t + 3.1416)], arms: [arm(t), arm(t + 3.1416)], lean: L.old ? 0.2 : 0.045, twist: 0.09 * Math.sin(t) }; },
  talk: (p) => { const t = p * 6.283, g = Math.max(0, Math.sin(t)); return { legs: [[0.06, 0.06], [-0.08, 0.08]], arms: [[0.35 + g * 0.55, 0.2 + g * 0.12, 1.05 + 0.3 * Math.sin(t * 2), 0.3], [0.22, 0.12, 1.15, 0.75]], nod: 0.09 * Math.sin(t * 2), turn: 0.12 * Math.sin(t), lean: 0.03 }; },
  listen: (p) => { const t = p * 6.283; return { legs: [[0.02, 0.05], [0.04, 0.06]], arms: [[0.42, 0.06, 1.25, 0.85], [0.42, 0.06, 1.25, 0.85]], nod: 0.13 * Math.max(0, Math.sin(t * 2)), lean: 0.02 }; },
  soak: (p) => ({ soak: true, legs: [[1.3, 1.2], [1.3, 1.2]], arms: [[0.25, 0.22, 0.7, 0.3], [0.2, 0.22, 0.75, 0.3]], nod: 0.06 * Math.sin(p * 6.283), breathe: Math.sin(p * 6.283) * 0.3 }),
  sit: (p, L) => { const t = p * 6.283, g = Math.pow(Math.max(0, Math.sin(t)), 2); return { sit: 8.4, legs: [[1.5, 1.5], [1.46, 1.42]], arms: [[0.45 + g * 0.55, 0.12, 1.35 + g * 0.75, 0.35], [0.5, 0.08, 1.0, 0.5]], nod: 0.05 - g * 0.12, hold: "cup" }; },
  read: (p) => { const g = Math.pow(Math.max(0, Math.sin(p * 6.283)), 6); return { sit: 8.4, legs: [[1.5, 1.5], [1.46, 1.42]], arms: [[0.75, 0.06, 1.05 + g * 0.2, 0.42], [0.75, 0.06, 1.05, 0.42]], nod: 0.3 + 0.03 * Math.sin(p * 6.283), hold: "open" }; },
  // sitting back on their heels, on a floor pillow
  tea: (p) => { const t = p * 6.283, g = Math.pow(Math.max(0, Math.sin(t)), 2); return { kneel: true, seiza: true, legs: [[1.42, 2.78], [1.42, 2.78]], arms: [[0.45 + g * 0.55, 0.12, 1.35 + g * 0.75, 0.35], [0.45, 0.08, 0.95, 0.5]], nod: 0.05 - g * 0.12, lean: 0.03, hold: "cup" }; },
  study: (p) => { const g = Math.pow(Math.max(0, Math.sin(p * 6.283)), 6); return { kneel: true, seiza: true, legs: [[1.42, 2.78], [1.42, 2.78]], arms: [[0.75, 0.06, 1.05 + g * 0.2, 0.42], [0.75, 0.06, 1.05, 0.42]], nod: 0.3 + 0.03 * Math.sin(p * 6.283), lean: 0.05, hold: "open" }; },
  play: (p) => { const t = p * 6.283, g = Math.pow(Math.max(0, Math.sin(t)), 4); return { kneel: true, seiza: true, legs: [[1.42, 2.78], [1.42, 2.78]], arms: [[0.4 + g * 0.75, 0.06, 0.95 - g * 0.65, 0.35], [0.4, 0.08, 0.95, 0.5]], nod: 0.28 - g * 0.06, lean: 0.07 + g * 0.09 }; },
  browse: (p) => { const t = p * 6.283; return { legs: [[0.06, 0.06], [-0.05, 0.06]], arms: [[0.75 + 0.12 * Math.sin(t), 0.1, 0.75, 0.25], [0.35, 0.1, 1.1, 0.6]], nod: 0.24 + 0.05 * Math.sin(t), turn: 0.22 * Math.sin(t), lean: 0.08 }; },
  water: (p) => { const t = p * 6.283; return { legs: [[0.25, 0.3], [-0.18, 0.22]], lean: 0.3, arms: [[0.95 + 0.1 * Math.sin(t), 0.1, 0.35, 0.15], [0.7, 0.05, 0.75, 0.5]], nod: 0.3, turn: 0.14 * Math.sin(t), hold: "can" }; },
  kneel: (p) => { const t = p * 6.283; return { kneel: true, legs: [[1.45, 2.2], [0.35, 1.95]], lean: 0.52, arms: [[1.05 + 0.2 * Math.sin(t), 0.12, 0.35 + 0.22 * Math.sin(t), 0.2], [0.95 - 0.15 * Math.sin(t), 0.1, 0.45, 0.25]], nod: 0.32 }; },
  hoe: (p) => { const s = p < 0.45 ? p / 0.45 : 1 - (p - 0.45) / 0.55, e = s * s * (3 - 2 * s); return { legs: [[0.32, 0.34], [-0.25, 0.3]], lean: 0.46 - e * 0.38, arms: [[0.95 + e * 1.35, 0.06, 0.4 + e * 0.35, 0.22], [0.75 + e * 1.3, 0.06, 0.55 + e * 0.4, 0.3]], nod: 0.25 - e * 0.2, hold: "hoe" }; },
  hammer: (p) => { const s = p < 0.55 ? p / 0.55 : Math.max(0, 1 - (p - 0.55) / 0.16), e = s * s * (3 - 2 * s); return { kneel: true, legs: [[1.35, 2.15], [0.3, 1.9]], lean: 0.44 - e * 0.1, arms: [[0.85, 0.12, 0.5, 0.3], [0.7 + e * 1.35, 0.12, 0.45 + e * 1.0, 0.1]], nod: 0.34, hold: "hammer" }; },
  swing: (p) => { const s = p < 0.5 ? p / 0.5 : Math.max(0, 1 - (p - 0.5) / 0.2), e = s * s * (3 - 2 * s); return { legs: [[0.36, 0.3], [-0.3, 0.16]], lean: 0.1 - e * 0.1, arms: [[1.05 + e * 1.55, 0.02, 0.35 + e * 0.75, 0.3], [0.95 + e * 1.6, 0.02, 0.5 + e * 0.75, 0.36]], hold: "sword" }; },
  sweep: (p) => { const s = Math.sin(p * 6.283); return { legs: [[0.16, 0.14], [-0.12, 0.14]], lean: 0.2, twist: 0.3 * s, arms: [[0.75, 0.05, 0.75, 0.35], [0.45, 0.1, 0.7, 0.4]], nod: 0.22, hold: "broom" }; },
};
const FACING = { "east": 0, "south-east": 1, "south": 2, "south-west": 3, "west": 4, "north-west": 5, "north": 6, "north-east": 7 };
function modelPerson(L, name, p, o = {}) {
  const Z = sculptor(), Q = (POSES[name] || POSES.stand)(p, L), { mat, loft, tube, ball, box, plank } = Z, S = L.tall, kid = !!L.child, f = L.who === "f", add = v3.add, C = (h) => hex3(h), rot = (a) => [Math.sin(a), 0, -Math.cos(a)];
  const skinC = C(L.skin), skin = mat(skinC, { gloss: 0.05, sharp: 10 }), robeC = C(L.robe), underC = C(L.under), sashC = C(L.sash), dark = (c, k) => mix3(c, [22, 18, 20], k);
  const HIP = 16.8 * S, TH = 7.9 * S, SHN = 7.4 * S, wS = (f ? 3.1 : 3.65) * S * (kid ? 0.98 : 1), wH = (f ? 2.95 : 2.8) * S, hd = kid ? 1.06 : 1 * (0.55 + 0.45 * S) / (0.55 + 0.45) ;
  const bare = Q.soak, long = L.wear === "kimono" && !bare, folded = Q.sit || Q.kneel || Q.soak, lean = Q.lean ?? (L.old ? 0.16 : 0), br = (Q.breathe || 0) * 0.25;
  // where the legs end up, and so how high the hips are
  const leg = (q, k) => { const h = [0, k * 1.55 * S, 0], kn = add(h, rot(q[0]), TH), an = add(kn, rot(q[0] - q[1]), SHN); return { h, kn, an }; };
  let G = [leg(Q.legs[0], 1), leg(Q.legs[1], -1)], low = Math.min(G[0].an[2], G[1].an[2]) - 1.5 * S;
  if (Q.kneel) low = Math.min(low, Math.min(G[0].kn[2], G[1].kn[2]) - 1.7 * S);
  const lift = Q.sit ? Q.sit + 1.9 * S : Q.soak ? 3 : -low, up = (q) => [q[0], q[1], q[2] + lift]; G = G.map(g => ({ h: up(g.h), kn: up(g.kn), an: up(g.an) }));
  const hip = [0, 0, lift], tw = Q.twist || 0, cl = Math.cos(lean), sl = Math.sin(lean), body = (x, y, z) => { const c = Math.cos(tw * Math.min(1, z / 8)), s = Math.sin(tw * Math.min(1, z / 8)), X = x * c - y * s, Y = x * s + y * c; return [X * cl + z * sl, Y, lift + z * cl - X * sl]; };      // a point on the leaning trunk
  // ── legs and feet
  const shoe = mat(dark(C("#5a4130"), 0.1)), tabi = mat("#cfc6b4"), legM = L.legs && !bare ? mat((u, v) => { const c = C(L.legs); return v > 0.93 ? dark(c, 0.3) : c; }) : skin;
  G.forEach((g, i) => {
    const toe = Q.seiza ? [-0.75, 0, -0.35] : Q.kneel && g.an[2] > 3 ? [-0.4, 0, -0.8] : Q.kneel && i === 1 ? [-0.7, 0, -0.5] : [1, 0, 0], ft = add(g.an, toe, 1.1 * S);
    if (!Q.soak) { ball([ft[0], ft[1], ft[2] - 0.62 * S], [2.15 * S, 0.98 * S, 0.8 * S], tabi, { rows: 6, f: toe }); box([ft[0] + 0.05, ft[1], ft[2] - 1.32 * S], [toe[0] * 2.35 * S, 0, toe[2] * 2.35 * S], [0, 1.02 * S, 0], [-toe[2] * 0.2, 0, 0.22 * S], shoe); }
    if (Q.soak) return;
    const m = long && folded ? null : L.wear === "work" ? 1 : 0;
    if (L.wear === "work") tube([v3.lerp(g.h, g.kn, 0), v3.lerp(g.h, g.kn, 0.5), g.kn, v3.lerp(g.kn, g.an, 0.45), v3.lerp(g.kn, g.an, 0.92)], [2.0, 1.85, 1.6, 1.45, 1.02].map(q => q * S), legM, { seg: 12, wob: (t, v) => 1 + 0.05 * Math.sin(t * 3 + v * 9) });
    else tube([g.kn, v3.lerp(g.kn, g.an, 0.5), g.an], [1.15, 1.05, 0.7].map(q => q * S), skin, { seg: 9 });
  });
  // ── the cloth from the waist down
  const cloth = (u, v) => { const y = Math.sin(u), front = Math.cos(u) > 0; let c = robeC; if (L.stripes && Math.abs(((u * 7.6) % 1 + 1) % 1 - 0.5) < 0.16) c = C(L.stripes); if (L.dots) { const a = u * 3.4, b = v * 0.42, ia = Math.floor(a), ib = Math.floor(b), h = rnd(ia, ib, "dt"); if (v < 17 && h > 0.35) { const dx = a - ia - 0.3 - h * 0.35, dy = b - ib - 0.5; if (dx * dx + dy * dy * 0.8 < 0.035) c = C(L.dots); } } if (front && Math.abs(y + 0.36) < 0.035 && v < 18) c = dark(c, 0.42); return v < 2.9 ? dark(c, 0.2) : c; };
  const ring = (c, w, d, v) => ({ c, a: [d, 0, 0], b: [0, w, 0], v });
  if (bare) { ball([hip[0], 0, hip[2]], [2.4 * S, wH, 2 * S], mat("#ded6c6")); }
  else if (L.wear !== "work" && !folded) {
    const hak = L.wear === "hakama", col = hak ? C(L.legs) : null, a = G[0].an, b = G[1].an, lo = Math.min(a[2], b[2]), rows = [], n = 9, spread = Math.abs(a[0] - b[0]);
    for (let i = 0; i <= n; i++) { const t = i / n, z = lo + (hak ? 0.9 : 0.5) * S + (lift + 1.5 * S - lo) * t, e = 1 - t, mid = (a[0] + b[0]) / 2 * e * 0.92; rows.push({ c: [mid, 0, z], a: [(hak ? 2.15 + 2.1 * e : 2.05 + 0.75 * Math.sin(t * 3.1) * 0.6) * S + spread * 0.46 * e, 0, 0], b: [0, (hak ? wH * 0.98 + 2.5 * e * S : wH * (0.98 + 0.1 * Math.sin(t * 3)) - 0.12 * e * S), 0], v: 2 + t * 17 }); }
    loft(rows, hak ? mat((u, v) => { const k = Math.cos(u * 13); return mix3(dark(col, 0.24), mix3(col, [255, 250, 240], 0.05), 0.5 + 0.5 * k); }) : mat(cloth), { seg: hak ? 40 : 28, wob: hak ? (t, v) => 1 + 0.045 * Math.cos(t * 13) * (1 - v / 22) : (t, v) => 1 + (0.028 * Math.sin(t * 5 + 1 + p * 6.283) + 0.02 * Math.sin(t * 9)) * (1 - v / 21), cap: false });
  } else if (L.wear !== "work") {
    const c = L.wear === "hakama" ? C(L.legs) : robeC, m = mat(L.wear === "hakama" ? (u, v) => mix3(dark(c, 0.2), c, 0.5 + 0.5 * Math.cos(u * 8)) : (u, v) => cloth(u, 6 + v * 8)); G.forEach(g => { tube([g.h, v3.lerp(g.h, g.kn, 0.5), g.kn], [2.5 * S, 2.45 * S, 2.1 * S], m, { seg: 14 }); tube([g.kn, v3.lerp(g.kn, g.an, 0.5), v3.lerp(g.kn, g.an, 0.94)], [2.1 * S, 2.05 * S, 2.0 * S], m, { seg: 14 }); }); ball(hip, [2.6 * S, wH * 1.04, 2.2 * S], m);
  } else ball(add(hip, [0, 0, 0.3 * S]), [2.4 * S, wH, 2.3 * S], legM);
  // ── the trunk: jacket or robe, crossed left over right, with a sash
  const H = 9.4 * S, coatC = L.coat ? C(L.coat) : null, open = coatC && !bare;
  const torso = (u, v) => {
    const y = Math.sin(u), front = Math.cos(u) > 0.05, e = (v - 5.4) * 0.125;
    if (bare) return v < 6.6 ? [222, 214, 198] : skinC;
    if (front && v > 3.6) { const a = Math.abs(y); if (a < e - 0.13) return v > 7.3 ? skinC : underC; if (a < e + 0.02) return y < 0 && v < 5.4 ? robeC : underC; if (a < e + 0.09) return dark(robeC, 0.3); }
    if (v < 3.4 && v > (f && L.wear === "kimono" ? 0.1 : 1.5)) return front && Math.abs(v - (f ? 1.8 : 2.4)) < 0.16 ? mix3(sashC, [250, 240, 220], 0.35) : sashC;
    if (L.stripes && Math.abs(((u * 7.6) % 1 + 1) % 1 - 0.5) < 0.16) return C(L.stripes);
    return robeC;
  };
  const trunk = (g, m, z0 = 0, o2 = {}) => { const R = [[-3.4, wH * 1.06, 2.5], [-1.2, wH * 1.03, 2.35], [0.4, wH * 0.98, 2.15], [2.2, wH * 0.93, 2.0], [4, wS * 0.9, 2.15], [6, wS * 0.97, 2.3], [7.4, wS * 0.98, 2.15], [8.4, wS * 0.9, 1.85], [9.05, wS * 0.68, 1.55], [9.6, wS * 0.4, 1.25]].filter(q => q[0] >= z0); loft(R.map(([z, w, d]) => { const q = body(z > 7 ? -0.15 * S : 0, 0, z * S), a = body((z > 7 ? -0.15 : 0) * S + 1, 0, z * S), b = body(z > 7 ? -0.15 * S : 0, 1, z * S), D = (d * S + g + (z > 3 && z < 8 ? br : 0)); return { c: q, a: v3.mul(v3.sub(a, q), D), b: v3.mul(v3.sub(b, q), w + g), v: z }; }), m, { seg: 26, cap: false, ...o2 }); };
  trunk(0, mat(torso), L.wear === "work" ? -3.4 : -0.6, L.wear === "work" ? { wob: (t, v) => v < 0 ? 1 + 0.03 * Math.sin(t * 5) : 1 } : {});
  if (open) trunk(0.42 * S, mat((u, v) => { const y = Math.sin(u), front = Math.cos(u) > 0; if (front && Math.abs(y) < 0.36 + Math.max(0, v - 6) * 0.02) return null; if (front && Math.abs(y) < 0.52) return dark(coatC, 0.35); return coatC; }), -3.4);
  if (open && L.wear !== "work" && !folded) { const q = hip, c2 = mat((u, v) => Math.cos(u) > 0 && Math.abs(Math.sin(u)) < 0.4 ? null : v < 9.4 ? dark(coatC, 0.25) : coatC); loft([[8.6, 1.12], [11, 1.1], [14, 1.08], [lift / S + 0.5, 1.07]].map(([z, k]) => ({ c: [q[0], 0, z * S], a: [2.75 * k * S, 0, 0], b: [0, (wH + 0.7 * S) * k, 0], v: z })), c2, { seg: 26, cap: false, wob: (t) => 1 + 0.02 * Math.sin(t * 6) }); }
  if (L.apron && !bare) { const m = mat(L.apron); const A = []; for (let i = 0; i <= 5; i++) { const z = 1.4 - i * (long && !folded ? 2.1 : 1.35), row = []; for (let k = 0; k <= 8; k++) { const y = (k / 8 - 0.5) * 2, w = wH * (0.92 + i * 0.03), b = folded && z < -1 ? [2.6 * S + (-1 - z) * 1.2 * S, y * w, lift + 1.4 * S] : [(2.3 + (1 - y * y) * 0.45 + (i > 2 ? Math.max(0, Math.abs(G[0].an[0] - G[1].an[0]) * 0.13 * (i - 2) * 0.3) : 0)) * S - Math.abs(y) * 0.5 * S + (z > 0 ? z * sl : 0), y * w, lift + z * S]; row.push(b); } A.push(row); } Z.grid(A, () => [0, 0], m); }
  if (f && L.wear === "kimono" && !bare && !L.coat) { const m = mat(mix3(sashC, [255, 245, 225], 0.06)), c = body(-2.75 * S, 0, 2.2 * S); box(c, [0.75 * S, 0, 0.1], [0, 1.75 * S, 0], [0, 0, 1.45 * S], m); box(add(c, [-0.5 * S, 0, -0.1]), [0.55 * S, 0, 0], [0, 0.6 * S, 0], [0, 0, 1.6 * S], mat(dark(sashC, 0.18))); }
  // ── arms: sleeves hang from them
  const sleeveC = open ? coatC : robeC, sleeve = mat((u, v) => v > 0.95 ? (open ? dark(sleeveC, 0.2) : underC) : L.stripes && !open && Math.abs(((v * 9) % 1) - 0.5) < 0.14 ? C(L.stripes) : sleeveC), hands = [];
  Q.arms.forEach((q, i) => {
    const k = i ? -1 : 1, sh = body(-0.1 * S, k * (wS - 0.75 * S), 8.3 * S), a = q[0] + lean * 0.35, ou = q[1], U = v3.unit([Math.sin(a) * Math.cos(ou), k * Math.sin(ou), -Math.cos(a) * Math.cos(ou)]), el = add(sh, U, 5.5 * S), b = a + q[2], F = v3.unit([Math.sin(b), k * Math.sin(ou) * 0.5 - k * q[3], -Math.cos(b)]), wr = add(el, F, 5.0 * S), hn = add(wr, F, 0.95 * S);
    hands.push({ p: hn, d: F, el });
    if (bare) { tube([sh, v3.lerp(sh, el, 0.5), el, wr], [1.25, 1.15, 0.95, 0.68].map(r => r * S), skin, { seg: 10 }); ball(sh, 1.45 * S, skin, { rows: 6, seg: 10 }); }
    else {
      const W = L.wear === "work" ? 0 : 1, path = [add(sh, U, -0.6 * S), v3.lerp(sh, el, 0.45), el, v3.lerp(el, wr, 0.5), v3.lerp(el, wr, 0.88)], r = W ? [1.75, 1.75, 1.75, 1.75, 1.7] : [1.65, 1.5, 1.35, 1.25, 1.2];
      // long sleeves droop: the underside of each ring is pulled down
      const rings = path.map((c, j) => { const d = v3.unit(v3.sub(path[Math.min(4, j + 1)], path[Math.max(0, j - 1)])), a1 = v3.unit(v3.cross(Math.abs(d[2]) > 0.92 ? [1, 0, 0] : [0, 0, 1], d)), b1 = v3.cross(d, a1), drop = W ? [0, 0.3, 1, 1.75, 2.0][j] * (f ? 1.15 : 0.8) * S : 0, side = Math.abs(d[2]); return { c: add(c, side > 0.8 ? [-1, 0, 0] : [0, 0, -1], drop * 0.5), a: v3.mul(a1, r[j] * (side > 0.8 ? 0.72 : 0.62) * S), b: v3.mul(b1, r[j] * 0.85 * S + drop * 0.5), v: j / 4 }; });
      loft(rings, sleeve, { seg: 14, wob: (t, v) => 1 + 0.03 * Math.sin(t * 4 + v * 5) });
      ball(add(sh, [0, -k * 0.25 * S, -0.2 * S]), [1.42 * S, 1.3 * S, 1.35 * S], mat(sleeveC), { rows: 7, seg: 12 });
      tube([v3.lerp(el, wr, 0.8), wr], [0.78 * S, 0.66 * S], skin, { seg: 8 });
    }
    ball(hn, [1.25 * S, 0.62 * S, 0.85 * S], skin, { f: F, rows: 6, seg: 9 });
    tube([add(hn, F, -0.3 * S), add(add(hn, F, 0.35 * S), [0.35 * S, -k * 0.45 * S, 0.1])], [0.34 * S, 0.26 * S], skin, { seg: 6 });
  });
  // ── neck and head
  const nk = body(-0.1 * S, 0, 9.2 * S), hb = 2.36 * hd, hc = add(nk, [Math.sin(lean * 0.6 + (Q.nod || 0) * 0.4) * 3.1 * hd + 0.42, 0, 3.55 * hd]);
  tube([add(nk, [0, 0, -0.6]), add(nk, [0.15, 0, 1]), v3.lerp(nk, hc, 0.75)], [1.35 * hd, 1.12 * hd, 1.15 * hd], skin, { seg: 12, cap: false });
  const nod = (Q.nod || 0) + lean * 0.25, turn = Q.turn || 0, hx = v3.unit([Math.cos(nod) * Math.cos(turn), Math.sin(turn), -Math.sin(nod)]), hy = v3.unit(v3.cross([0, 0, 1], hx)), hz = v3.cross(hx, hy), at = (x, y, z) => add(add(add(hc, hx, x), hy, y), hz, z);
  const hue = C(L.hue), G2 = (a, s) => Math.exp(-a * a / (2 * s * s)), wrap = (t) => { let q = t; if (q > 3.14159) q -= 6.28318; return q; };
  // the hairline: how far down the hair comes at each angle round the head
  const line = (t) => { const a = Math.abs(t), fringe = L.hair === "bob" || kid ? 0.62 : 1.12, w = a < 0.95 ? fringe + 0.06 * Math.sin(t * 23) * (L.hair === "bob" || kid ? 1 : 0.4) - 0.1 * (a / 0.95) * (a / 0.95) : a < 1.3 ? fringe - 0.1 - (a - 0.95) / 0.35 * (fringe + 0.25) : a < 1.75 ? -0.35 + (a - 1.3) * 0.2 : -0.3 - (a - 1.75) * 1.35; return w; };
  const hairAt = (t, z) => L.hair === "bald" ? (Math.abs(t) > 1.35 && z < 0.75 && z > -0.35 - (Math.abs(t) - 1.35) * 0.9) : z > line(t);
  const face = (u, z) => {
    const t = wrap(u), a = Math.abs(t), y = Math.sin(t) * 1.9;
    if (hairAt(t, z)) { const s = 0.5 + 0.5 * Math.sin(t * 46 + Math.sin(z * 5) * 2); return mix3(hue, mix3(hue, [150, 130, 120], 0.35), s * 0.4 + (z > 1.3 ? 0.12 : 0)); }
    let c = skinC; const ey = Math.abs(y), dx = (ey - 0.78) / 0.46, dz = (z - 0.1) / 0.2, lz = z + 1.17 - y * y * 0.32;
    if (a < 1.2) {
      const lid = dz - 0.55 + dx * dx * 0.95; c = mix3(c, dark(skinC, 0.55), 0.2 * G2(dx, 0.95) * G2((z - 0.2) / 0.34, 1));                                   // the socket
      if (Math.abs(dx) < 1 && lid < 0.45 && dz > -0.85 + dx * dx * 0.7) { c = lid > 0 ? [38, 28, 26] : Math.abs(ey - 0.76) < 0.21 ? [46, 32, 26] : [214, 202, 190]; }
      const bz = 0.74 + 0.09 * (1 - Math.abs(dx * 0.75)) ; if (Math.abs(dx - 0.05) < 1.18 && Math.abs(z - bz) < (f ? 0.045 : 0.075)) c = mix3(c, L.old ? [150, 144, 136] : hue, 0.6);
      if (Math.abs(y) < 0.62 && Math.abs(lz) < 0.14 * (1 - (y / 0.62) ** 2) + 0.01) c = Math.abs(lz) < 0.026 ? [112, 58, 50] : mix3(skinC, [168, 76, 68], f ? 0.55 : 0.32);
      if (Math.abs(ey - 0.24) < 0.1 && Math.abs(z + 0.66) < 0.06) c = dark(skinC, 0.45);                                                                    // nostrils
      c = mix3(c, [206, 112, 92], 0.13 * G2(ey - 1.05, 0.36) * G2(z + 0.45, 0.3));
      if (L.old) for (const q of [-0.28, 0.98, 1.12]) if (Math.abs(z - q - (q < 0 ? -ey * 0.5 : 0)) < 0.025 && (q > 0 ? ey < 0.8 : ey > 0.5 && ey < 0.85)) c = dark(c, 0.16);
      if (!f && !kid && !L.old && z < -0.95) c = mix3(c, hue, 0.07);
    }
    return c;
  };
  const rows = [], n = 26; for (let i = 0; i <= n; i++) { const q = (i / n - 0.5) * 3.14159 * 0.995, z = Math.sin(q) * 2.42 + (q < 0 ? -0.12 * Math.sin(-q * 2) : 0), h = Math.cos(q); rows.push(Array.from({ length: 37 }, (_, k) => {
    const u = (k % 36) / 36 * 6.28318, t = wrap(u), a = Math.abs(t), jaw = z < -0.35 ? 1 - (kid ? 0.16 : f ? 0.24 : 0.17) * Math.min(1, (-0.35 - z) / 1.6) * (a < 2 ? 1 : 0.4) : 1;
    let r = Math.pow(h, 0.82), X = Math.cos(u) * 2.08 * r * jaw, Y = Math.sin(u) * 1.78 * r * jaw; if (X > 0) X *= 0.98; else X *= 1.08;
    if (z < -0.7 && a > 1.7) { X *= 1 - 0.3 * Math.min(1, (-0.7 - z) / 1.2); }
    if (a < 1.3) { const y = Math.sin(t) * 1.9; X += 0.42 * G2(y, 0.2) * G2(z + 0.42, 0.3) + 0.16 * G2(y, 0.16) * G2(z, 0.4) + 0.13 * G2(y, 0.42) * G2(z + 1.95, 0.3) + 0.12 * G2(y, 0.36) * G2(z + 1.17, 0.16) - 0.17 * (G2(y - 0.78, 0.34) + G2(y + 0.78, 0.34)) * G2(z - 0.1, 0.24) + 0.09 * G2(z - 0.62, 0.2) * G2(y, 1); }
    const hr = hairAt(t, z) ? (L.hair === "bald" ? 0.1 : 0.2 + 0.2 * Math.min(1, Math.max(0, z - line(t)) * 1.6) + 0.035 * Math.sin(t * 17 + z * 4)) : 0, l = Math.hypot(X, Y) || 1; X += X / l * hr; Y += Y / l * hr;
    return at(X * hd, Y * hd, (z + (z > 0 ? hr * 0.75 : 0)) * hd);
  })); }
  Z.grid(rows, (r, c) => { const q = (r / n - 0.5) * 3.14159 * 0.995; return [c / 36 * 6.28318, Math.sin(q) * 2.42 + (q < 0 ? -0.12 * Math.sin(-q * 2) : 0)]; }, mat((u, z) => face(((u % 6.28318) + 6.28318) % 6.28318, z), { gloss: 0.04, sharp: 14 }), true);
  if (L.hair !== "bald") ball(at(-0.1 * hd, 0, 2.32 * hd), [1.1 * hd, 1.0 * hd, 0.42 * hd], mat(hue), { rows: 6, seg: 14 });
  for (const k of [-1, 1]) if (L.hair !== "bob") ball(at(-0.1 * hd, k * 1.86 * hd, -0.08 * hd), [0.38 * hd, 0.2 * hd, 0.58 * hd], skin, { rows: 6, seg: 8, f: hx });
  const hairM = mat((u, v) => mix3(hue, mix3(hue, [150, 130, 120], 0.4), 0.3 * (0.5 + 0.5 * Math.sin(u * 9))), { gloss: 0.1, sharp: 18 });
  if (L.hair === "bun") { ball(at(-1.75 * hd, 0, 1.75 * hd), [1.2 * hd, 1.3 * hd, 1.1 * hd], hairM); ball(at(-1.3 * hd, 0, -0.5 * hd), [1.25 * hd, 1.5 * hd, 1.4 * hd], hairM); if (L.pin) { const m = mat(L.pin, { gloss: 0.3 }); tube([at(-1.9 * hd, -1.9 * hd, 1.5 * hd), at(-1.7 * hd, 1.9 * hd, 2.1 * hd)], 0.11, m, { seg: 6 }); ball(at(-1.7 * hd, 1.95 * hd, 2.12 * hd), 0.28, m, { rows: 5, seg: 8 }); } }
  if (L.hair === "tied") { ball(at(-2.0 * hd, 0, 1.15 * hd), 0.62 * hd, mat(dark(sashC, 0.1)), { rows: 5, seg: 8 }); const s = Math.sin(p * 6.283) * 0.3; tube([at(-1.9 * hd, 0, 1.2 * hd), at(-2.9 * hd, 0, 0.6 * hd), at(-2.95 * hd, s * 0.5, -1.2 * hd), at(-2.5 * hd, s, -3.0 * hd)], [0.6 * hd, 0.72 * hd, 0.62 * hd, 0.12], hairM, { seg: 9 }); }
  if (L.hair === "long") { const s = Math.sin(p * 6.283) * 0.25; loft([[1.2, 1.7, 0.85], [-0.6, 1.95, 1.0], [-2.6, 1.9, 0.85], [-5, 1.7, 0.7], [-7.4, 1.35, 0.5], [-8.6, 0.9, 0.3]].map(([z, w, d], i) => { const c = z > -2.7 ? at(-1.35 * hd, 0, z * hd) : add(body(-2.7 * S, s * (i - 2) * 0.4, 9.3 * S + (z + 3.2) * S), [0, 0, 0]); return { c, a: v3.mul(hx, -d * hd), b: v3.mul(hy, -w * hd), v: i }; }), hairM, { seg: 14 }); const m = mat(L.sash); box(at(-2.3 * hd, 0, 0.75 * hd), v3.mul(hx, 0.3), v3.mul(hy, 1.25 * hd), v3.mul(hz, 0.42 * hd), m); }
  if (L.hair === "bob") loft([[0.9, 1.0], [0, 1.1], [-1.1, 1.13], [-2.1, 1.05], [-2.5, 0.95]].map(([z, k], i) => ({ c: at(-0.22 * hd, 0, z * hd), a: v3.mul(hx, 2.12 * k * hd), b: v3.mul(hy, 1.98 * k * hd), v: z })), mat((u, z) => { const t = Math.abs(wrap(((u % 6.28318) + 6.28318) % 6.28318)); return t < 1.02 + 0.05 * Math.sin(z * 9) ? null : mix3(hue, mix3(hue, [150, 130, 120], 0.35), 0.4 * (0.5 + 0.5 * Math.sin(u * 40))); }, { gloss: 0.08, sharp: 16 }), { seg: 36, cap: false });
  if (L.beard && !bare) loft([[-0.95, 1.15, 0.55], [-1.7, 1.05, 0.62], [-2.7, 0.8, 0.55], [-3.7, 0.45, 0.35], [-4.3, 0.12, 0.1]].map(([z, w, d], i) => ({ c: at((1.45 - i * 0.05) * hd, 0, z * hd), a: v3.mul(hx, d * hd), b: v3.mul(hy, w * hd), v: i })), mat((u, v) => mix3([205, 200, 190], [164, 158, 148], 0.5 + 0.5 * Math.sin(u * 14))), { seg: 16 });
  if (L.band && !bare) { const m = mat(L.band); loft([[0.92, 1], [1.12, 1.035], [1.42, 1.0]].map(([z, k]) => ({ c: at(-0.12 * hd, 0, z * hd), a: v3.mul(hx, 2.34 * k * hd), b: v3.mul(hy, 2.06 * k * hd), v: z })), m, { seg: 24, cap: false }); for (const k of [-1, 1]) box(at(-2.6 * hd, k * 0.45, 0.7 * hd), v3.mul(hx, 0.1), v3.mul(hy, 0.3), v3.mul(hz, 0.75), m); }
  if (L.scarf && !bare) loft([[0.55, 1.0, 0], [1.1, 1.04, 0], [1.7, 0.94, 0], [2.4, 0.72, 0], [2.95, 0.34, 0], [3.08, 0.02, 0]].map(([z, k], i) => ({ c: at((-0.15 - i * 0.03) * hd, 0, z * hd), a: v3.mul(hx, 2.72 * k * hd), b: v3.mul(hy, 2.42 * k * hd), v: z })), mat(L.scarf), { seg: 22, cap: false });
  if (bare) { const m = mat("#e0d9ca"); ball(at(-0.1, 0, 2.75 * hd), [1.5 * hd, 1.25 * hd, 0.5], m); }       // a folded towel on the head, as you do
  // ── what's in their hands
  const [A, B] = hands, wood = mat("#7a5438"), hold = Q.hold || (name === "stand" || name === "walk" ? L.carry : null), grip = v3.lerp(A.p, B.p, 0.5);
  if (hold === "cup") ball(add(A.p, [0.5, -0.2, 0.7]), [0.75, 0.75, 0.85], mat("#7f9a90", { gloss: 0.2 }), { rows: 6, seg: 10 });
  if (hold === "can") { const c = add(A.p, [0.5, -0.4, -2.4]), m = mat("#9a7349"); loft([[-1.7, 1.35], [-0.5, 1.6], [1.2, 1.6]].map(([z, r]) => ({ c: add(c, [0, 0, z]), a: [r, 0, 0], b: [0, r, 0], v: z })), mat((u, v) => Math.abs(v - 0.6) < 0.14 || Math.abs(v + 1) < 0.14 ? [70, 58, 48] : mix3([154, 115, 73], [120, 84, 52], 0.5 + 0.5 * Math.sin(u * 12))), { seg: 16, capMat: mat("#3f6f78", { gloss: 0.2 }) }); tube([add(c, [0, -1.4, 1]), add(c, [0, 0, 2.6]), add(c, [0, 1.4, 1])], 0.18, wood, { seg: 6 }); tube([add(c, [1.3, 0, 0]), add(c, [4.2, 0, 1.4])], [0.34, 0.26], m, { seg: 7 }); }
  if (hold === "hoe") { const d = v3.unit(v3.sub(A.p, B.p)), a = add(B.p, d, -2.5), e = add(A.p, v3.unit([d[0] + 0.5, 0, d[2] - 0.1]), 9); tube([a, e], 0.27, wood, { seg: 7 }); const n = v3.unit(v3.sub(e, a)); box(add(e, v3.cross(n, [0, 1, 0]), 0.9), v3.mul(v3.cross(n, [0, 1, 0]), 1.3), [0, 1.0, 0], v3.mul(n, 0.16), mat("#7d8187", { gloss: 0.25 })); }
  if (hold === "hammer") { const n = v3.unit(add(v3.mul(B.d, 0.35), v3.cross([0, 1, 0], B.d), -1)), e = add(B.p, n, 3.2); tube([add(B.p, n, -1), e], 0.24, wood, { seg: 7 }); box(e, v3.mul(v3.unit(v3.cross([0, 1, 0], n)), 1.15), [0, 0.55, 0], v3.mul(n, 0.55), mat("#8a6646")); ball(add(A.p, A.d, 0.7), [0.2, 0.2, 0.9], mat("#9a9da2"), { rows: 4, seg: 6 }); }
  if (hold === "sword") { const d = v3.unit(v3.lerp(A.d, B.d, 0.5)), n = v3.unit([d[0] * 0.75 - d[2] * 0.8, 0, d[2] * 0.75 + d[0] * 0.8]); tube([add(B.p, n, -1.4), add(A.p, n, 5), add(A.p, n, 12)], [0.32, 0.29, 0.17], mat("#b08a5a", { gloss: 0.1 }), { seg: 7 }); }
  if (hold === "broom") { const a = add(A.p, [0, 0, 5]), e = [A.p[0] + 5.5, A.p[1] - 1.5 + Math.sin(tw) * 5, 3.4]; tube([a, A.p, e], 0.22, wood, { seg: 6 }); const d = v3.unit(v3.sub(e, A.p)); loft([0, 0.4, 1].map(t => ({ c: add(e, d, t * 3.6), a: v3.mul(v3.unit(v3.cross(d, [0, 1, 0])), 0.4 + t * 0.45), b: [0, 0.5 + t * 1.5, 0], v: t })), mat((u, v) => mix3([168, 134, 78], [116, 86, 48], 0.5 + 0.5 * Math.sin(u * 22))), { seg: 18 }); }
  if (hold === "cane") tube([add(A.p, [0.5, 0, 1.4]), add(A.p, [0.7, 0, -4]), [A.p[0] + 1.1, A.p[1] + 0.2, 0.2]], 0.3, wood, { seg: 7 });
  if (hold === "book") box(add(A.p, [0.6, -0.9 * S, 0.2]), [0.28, 0, 0.05], [0, 1.15, 0.1], [0, -0.1, 1.5], mat("#4a5c8c"));
  if (hold === "open") for (const k of [-1, 1]) box(add(grip, [1.1, k * 0.95, 0.7]), [0.95, 0, 0.75], [0, 0.95, 0], [-0.12, 0, 0.15], mat(k < 0 ? "#e6dcc0" : "#d9cdaf"));
  if (hold === "parasol") { const b = add(A.p, [0.3, 0, 0]), t = [hc[0] + 0.2, A.p[1] * 0.75, hc[2] + 6.2]; tube([add(b, [0, 0, -2]), b, t], 0.2, wood, { seg: 6 }); const R = 9.2, m = mat((u, v) => { const k = (u / 6.28318 * 18) % 1; return k < 0.07 ? [110, 48, 54] : v > 0.52 && v < 0.62 ? [222, 204, 176] : v > 0.96 ? [128, 54, 62] : [170, 80, 92]; }); loft([[1, -2.7], [0.97, -2.5], [0.62, -1.2], [0.3, -0.3], [0.03, 0.2]].map(([r, z]) => ({ c: add(t, [0, 0, z]), a: [R * r, 0, 0], b: [0, R * r, 0], v: r })), m, { seg: 36, cap: false }); }
  if (L.carry === "basket" && !bare && (name === "walk" || name === "stand")) { const c = body(-4.3 * S, 0, 4.6 * S), wv = mat((u, v) => { const k = (Math.floor(u * 7) + Math.floor(v * 2.6)) % 2; return k ? [148, 110, 66] : [116, 82, 46]; }); loft([[-4, 1.7, 1.5], [-2, 2.2, 1.9], [1, 2.6, 2.2], [3.2, 2.85, 2.45]].map(([z, w, d]) => ({ c: add(c, [-(z + 4) * 0.08, 0, z * S]), a: [d * S, 0, 0], b: [0, w * S, 0], v: z })), wv, { seg: 22, capMat: mat("#4b3a24") }); [["#5f8048", -0.8, 1.1], ["#6f9050", 0.7, 0.2], ["#b9773a", -0.1, -1.2], ["#7f9a58", -0.9, -0.6], ["#a8503c", 0.9, -1.0]].forEach(([q, x, y]) => ball(add(c, [x * S - 0.6, y * S, 3.6 * S]), [1.05 * S, 1.05 * S, 0.85 * S], mat(q), { rows: 6, seg: 9 })); }
  return Z;
}
v3.dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// ── THEIR PICTURES ─────────────────────────────────────────────────────────
// Each pose is a strip of small pictures, one per moment, made the first time
// it's wanted. Only a few are made per frame, so the map never stutters.
//   [moments, seconds for one loop, needs a bigger picture?]
const LOOPS = { walk: [8, 1], stand: [1, 1], talk: [14, 3.4], listen: [10, 3.2], soak: [8, 4.5], sit: [14, 4.6], read: [8, 6], tea: [14, 4.6], study: [8, 6], play: [12, 4.2], browse: [10, 4.4], water: [10, 3, 1], kneel: [12, 2.6], hoe: [12, 2.1, 1], hammer: [10, 0.95, 1], swing: [12, 1.7, 1], sweep: [12, 2, 1] };
const PEOPLE = new Map(), PSCALE = 3; let PEOPLE_AT = 0, PEOPLE_MS = 0, PEOPLE_PX = 0;
const wearerOf = (look) => LOOKS_OF[look % LOOKS_OF.length];
function personPic(look, pose, dir, i) {
  const L = wearerOf(look), key = look + pose + dir + SKY, [n, , big] = LOOPS[pose]; let e = PEOPLE.get(key);
  if (!e) {
    const wide = big || (L.carry === "parasol" && (pose === "walk" || pose === "stand")), w = wide ? 58 : 34, h = wide ? 64 : 48, foot = wide ? 54 : 42;
    const cv = document.createElement("canvas"); cv.width = w * PSCALE * n; cv.height = h * PSCALE; e = { cv, n, w, h, foot, has: [] }; PEOPLE.set(key, e); PEOPLE_PX += cv.width * cv.height;
    while (PEOPLE_PX > 13e6 && PEOPLE.size > 30) { const [k, o] = PEOPLE.entries().next().value; PEOPLE.delete(k); PEOPLE_PX -= o.cv.width * o.cv.height; o.cv.width = o.cv.height = 0; }      // forget the ones not seen for longest
  } else { PEOPLE.delete(key); PEOPLE.set(key, e); }
  if (!e.has[i]) {
    const t0 = performance.now(); if (t0 - PEOPLE_AT > 28) { PEOPLE_AT = t0; PEOPLE_MS = 0; }
    if (PEOPLE_MS < 9) {
      const T = TINTS[SKY].people, f = TINTS[SKY].fade, shot = modelPerson(L, pose, i / n).shoot(FACING[dir] * Math.PI / 4, e.w, e.h, e.w / 2, e.foot, PSCALE * 2, pose === "soak" ? { above: 8 } : {}), d = shot.im;
      for (let k = 0; k < d.length; k += 4) if (d[k + 3]) { const m = d[k] * 0.3 + d[k + 1] * 0.59 + d[k + 2] * 0.11; for (let q = 0; q < 3; q++) d[k + q] = (d[k + q] + (m - d[k + q]) * f) * T[q]; }
      shotTo(e.cv.getContext("2d"), shot, i * e.w * PSCALE, 0, e.w * PSCALE, e.h * PSCALE); e.has[i] = true; PEOPLE_MS += performance.now() - t0;
    }
  }
  return e;
}
// How far one full stride (left and right) carries them on the map.
const strideOf = (look) => { const L = wearerOf(look); return { work: 18, hakama: 15.5, kimono: 13 }[L.wear] * L.tall; };
function drawPose(x, look, pose, dir, p, X, Y, s = 1) {
  const n = LOOPS[pose][0], i = Math.floor((((p % 1) + 1) % 1) * n) % n, e = personPic(look, pose, dir, i); let k = i;
  if (!e.has[k]) { k = -1; for (let d = 1; d < n; d++) { if (e.has[(i - d + n) % n]) { k = (i - d + n) % n; break; } if (e.has[(i + d) % n]) { k = (i + d) % n; break; } } if (k < 0) return false; }
  x.drawImage(e.cv, k * e.w * PSCALE, 0, e.w * PSCALE, e.h * PSCALE, X - e.w / 2 * s, Y - e.foot * s, e.w * s, e.h * s); return true;
}
const drawVillager = (x, look, dir, step, X, Y, s = 1) => drawPose(x, look, step == null ? "stand" : "walk", dir, step || 0, X, Y, s);
// A portrait for lists and pages: straight on, head and shoulders.
const FACES = new Map();
function facePic(look, size, whole) {
  const key = look + "|" + size + whole; if (FACES.has(key)) return FACES.get(key);
  if (typeof document === "undefined") return "";
  const L = wearerOf(look), px = Math.round(size * 3), cv = document.createElement("canvas"); cv.width = cv.height = px; const x = cv.getContext("2d");
  const m = modelPerson(whole ? L : { ...L, carry: null }, "stand", 0), H = 26.1 * L.tall + (L.child ? 6.9 : 6.7), wide = whole ? 40 : 10.4, k = px * 1.7 / wide;
  shotTo(x, whole ? m.shoot(Math.PI / 2 - 0.45, wide, wide, wide / 2, 36.5, k, { sm: 170 }) : m.shoot(Math.PI / 2 - 0.36, wide, wide, 5.35, H + 0.9, k, { flat: true, mid: H - 5, span: 24, sm: 200, bias: 0.9 }), 0, 0, px, px);
  const u = cv.toDataURL(); FACES.set(key, u); return u;
}
// Portraits are made one at a time, so a page full of them opens straight away.
const FACE_LINE = []; let faceBusy = false;
function askFace(job) { FACE_LINE.push(job); if (faceBusy) return; faceBusy = true; const go = () => { const j = FACE_LINE.shift(); if (!j) { faceBusy = false; return; } j(); setTimeout(go, 0); }; setTimeout(go, 0); }

// ── THINGS TO DO ───────────────────────────────────────────────────────────
// Places round the village where someone can stop and do something. Each one is
// used by one person at a time. at: where they stand, in tiles. node: the street
// tile they leave the road at. via: the way in from there.
const ANYONE = () => true, GROWN = (L) => !L.child, ABLE = (L) => !L.child && !L.old;
const SPOTS = { key: "", list: [] };
function spotsIn(S, D) {
  const lvOf = (id) => id === "hall" ? S.ledger.hallLv : (S.ledger.levels[id] ?? 0), key = BUILDINGS.map(b => (b.id === "hall" || S.built.has(b.id) ? lvOf(b.id) : "-")).join() + decorOf(D).map(d => d.kind + d.c + "," + d.r).join();
  if (SPOTS.key === key) return SPOTS.list;
  const out = [], look = (dc, dr) => facing((dc - dr) * 32, (dc + dr) * 16);
  // round the buildings: a runs along the front, b comes out toward the street
  const yard = (id, a, b, pose, da, db, o = {}) => { const p = MAP_PLOTS[id], o_ = SLIDE[id] || 0, at = (u, v) => p.flip ? [p.c + v, p.r + u + o_] : [p.c + u + o_, p.r + v], col = o.col ?? a; out.push({ key: `${id}${lvOf(id)}:${a},${b}`, home: id, at: at(a, b), via: [at(col, LOT - 0.4), ...(o.by || []).map(q => at(...q))], node: at(Math.round(col), LOT), back: p.c + p.r + 1.6, pose, dir: p.flip ? look(db, da) : look(da, db), who: ANYONE, secs: 14, side: p.flip ? -1 : 1, ...o }); };
  for (const b of BUILDINGS) {
    const id = b.id, lv = lvOf(id); if (id !== "hall" && !S.built.has(id)) continue;
    if (id === "hall") { yard(id, 1.55, 3.4, "sweep", -1, 0.2, { who: GROWN }); yard(id, 3.2, 2.66, "browse", 0, -1, { col: 3.4, secs: 10 }); if (lv >= 1) for (const a of [2.15, 2.75]) yard(id, a, 4.14, "sit", 0, 1, { secs: 18 }); }
    if (id === "ramen") { if (lv >= 2) for (const a of lv >= 3 ? [-1.04, -0.68] : [-1.04, -0.68, 0.68, 1.04]) yard(id, a, 1.57, "sit", 0, -1, { up: 5, secs: 18 }); else yard(id, -0.95, 2.4, "sweep", 1, 0, { who: GROWN, col: -0.7 }); }
    if (id === "inn") { if (lv >= 3) { const a = 2.67, up = plinthOf(id) + 4; for (const [b, d] of [[-1.0, 1], [0.72, -1]]) yard(id, a, b, "tea", 0, d, { col: a, by: [[a - 0.4, 1.9]], up, secs: 22 }); yard(id, -1.7, 2.9, "sweep", 1, 0, { who: GROWN }); } else yard(id, 0.9, 2.4, "sweep", -1, 0, { who: GROWN }); }
    if (id === "clinic") { if (lv >= 2) { yard(id, -1.15, 1.27, "water", -0.35, 1, { col: -0.7, by: [[-0.68, 1.27]], who: GROWN }); yard(id, -1.8, 1.27, "kneel", 0, 1, { col: -0.7, by: [[-0.68, 1.27]] }); } else yard(id, 0.9, 2.3, "sweep", -1, 0, { who: GROWN }); }
    if (id === "dojo") { if (lv >= 3) { yard(id, 1.12, 1.85, "swing", 1, 0, { who: ABLE, up: 8 }); yard(id, 1.95, 1.85, "swing", -1, 0, { who: ABLE, up: 8 }); } else yard(id, -0.72, 2.3, "swing", -1, 0, { who: ABLE }); if (lv >= 4) { const o = { who: ABLE, by: [[5.3, 0.4], [5.0, -2.3]], col: 5.3 }; yard(id, 4.95, -2.3, "swing", -1, -0.4, o); } }
    if (id === "library") {
      const up = 6, col = -1.35, w = [col, 4.05];
      if (lv >= 1 && lv < 5) yard(id, 1.25, 2.25, "browse", 0, -1, { secs: 10 }); if (lv >= 3) yard(id, 3.8, 2.45, "browse", 0, -1, { col: 3.9, secs: 14 });
      if (lv >= 4) { yard(id, -3.8, 2.75, "study", 1, 0, { col, by: [w, [-3.3, 3.95]], up, secs: 24 }); yard(id, -2.55, 3.82, "study", 0, -1, { col, by: [w], up, secs: 24 }); yard(id, -1.3, 2.75, "tea", -1, 0, { col, by: [[-1.05, 3.9]], up, secs: 20 }); yard(id, -3.78, 3.5, "browse", -1, 0, { col, by: [w, [-3.2, 3.98]], secs: 11 }); }
      if (lv >= 5) for (const [b, d] of [[2.17, 1], [4.03, -1]]) yard(id, 2.15, b, "play", 0, d, { col: 1.1, by: [[1.1, b]], up, secs: 26 });
    }
    if (id === "bath") {
      const soak = (a, b, col, eb, seats) => seats.forEach(([dx, dy], i) => yard(id, col, eb + i * 0.02, "soak", 0, 1, { pool: [a, b, dx, dy], who: ABLE, secs: 26, dir: ["south-west", "south", "south-east"][i % 3] }));
      if (lv >= 3) soak(1.9, 0.6, 1.95, 2.0, [[-19, 3], [17, 4], [-2, -2]]); if (lv >= 4) soak(-1.75, 1.85, -1.75, 2.85, [[-10, -21], [11, -19]]);
      if (lv >= 2) yard(id, -3.45, 3.35, "water", 0, -1, { who: GROWN, secs: 14 }); if (lv < 3) yard(id, 0.95, 2.35, "sweep", -1, 0, { who: GROWN });
    }
  }
  // plants near a street: yours, and the trees at the edge of the woods
  const has = new Set(decorOf(D).map(d => d.c + "," + d.r)), plant = (d, mine) => {
    const c = d.c + 0.5, r = d.r + 0.5, bench = d.kind === "bench", tree = d.kind.startsWith("tree");
    if (!bench && !tree && !/flower|bush|well/.test(d.kind)) return;
    const left = rnd(d.c, d.r, "sd") < 0.5, [dc, dr] = bench ? [0, 0.05] : tree ? (left ? [-0.5, 0.72] : [0.72, -0.5]) : rnd(d.c, d.r, "sd") < 0.5 ? [-0.78, 0] : [0, -0.78], at = [c + dc, r + dr], ways = [];
    for (const q of STREETS) for (const w of [0, 1]) { const from = w ? d.r : d.c, n = Math.abs(from + 0.5 - q); if (n > LOT + 0.6) continue; const step = Math.sign(q - from - 0.5); let ok = true; for (let k = from + step; Math.abs(k + 0.5 - q) > STREET_W + 0.3; k += step) { const u = w ? [d.c, k] : [k, d.r]; if (!onLand(...u) || has.has(u.join())) { ok = false; break; } } if (ok) ways.push([n, w ? [Math.round(at[0]), q] : [q, Math.round(at[1])], w ? [at[0], q + step * -0.5] : [q + step * -0.5, at[1]]]); }
    ways.sort((a, b) => a[0] - b[0]); const w = ways[0]; if (!w || w[1].some(v => v < 15 || v > 61)) return;
    const k = rnd(d.c, d.r, "ps"), pose = bench ? "sit" : d.kind === "well" ? "water" : /tree-[23]/.test(d.kind) && k < 0.6 ? "sweep" : k < 0.55 ? "water" : "kneel";
    out.push({ key: `p${d.c},${d.r}`, home: null, mine, at, via: [w[2]], node: w[1], back: bench ? c + r + 0.9 : tree ? c + r + 1.1 : 0, pose, dir: bench ? "south-west" : tree ? (left ? "east" : "west") : look(-dc, -dr), who: pose === "kneel" || bench ? ANYONE : GROWN, secs: 15 });
  };
  decorOf(D).forEach(d => plant(d, true)); MAP_LAYOUT.woods.forEach(d => plant(d, false));
  // the pond garden: someone raking the gravel, someone looking out over the water
  { const G = [GARDEN.c, GARDEN.r], up = 9, gl = lvOf("hall"), in_ = [[G[0], G[1] - 5.2], [G[0], G[1] - 3.9, up]], add = (k, a, b, pose, dir, o) => out.push({ key: "g" + k, home: null, mine: true, at: [G[0] + a, G[1] + b], via: in_, node: [50, 57], back: 0, pose, dir, who: ANYONE, up, secs: 18, ...o });
    if (gl >= 4) add("rake", 0.98, -2.5, "sweep", look(1, 0), { who: GROWN }); if (gl >= 1) add("view", 0, -0.35, "listen", look(0, 1), { secs: 22 }); if (gl >= 1) add("tidy", -0.5, -2.7, "sweep", look(-1, 0), { who: GROWN }); }
  // the wisteria walks: a bench in each, reached from the gap between them
  if (lvOf("hall") >= 5) for (const [a, dir] of [[2.55, 1], [-2.1, -1]]) { const at = (u, v) => [GARDEN.c + u, GARDEN.r + v]; out.push({ key: "w" + a, home: null, mine: true, at: at(a, 7.08), via: [at(5.0, 1.2), at(5.5, 8.6), at(0, 8.5), at(0, 7.45), at(dir * 0.8, 7.3)], node: [57, 62], back: 0, pose: "sit", dir: look(0, 1), who: ANYONE, up: 0, secs: 24 }); }
  // the fields
  for (const r of [FIELD.r + 0.7, FIELD.r + 1.9]) out.push({ key: "f" + r, home: null, at: [FIELD.c - 2.98, r], via: [[57.6, r]], node: [57, Math.round(r)], back: 0, pose: "hoe", dir: "south-east", who: ABLE, secs: 20 });
  // somewhere to stop and talk: two places facing each other at the side of the road
  for (const [c, r, along] of [[23, 29, 0], [37, 29, 0], [29, 23, 1], [43, 51, 1], [47, 57, 0], [57, 38, 1], [53, 57, 0]]) {
    const seat = (k, o) => ({ key: `${k < 0 ? "t" : "u"}${c},${r}`, chat: [c, r], who: ANYONE, secs: 18, home: null, back: 0, node: [c, r], via: [], at: along ? [c + 0.3, r + 0.42 * k] : [c + 0.42 * k, r + 0.3], ...o });
    out.push({ ...seat(-1, { pose: "talk", dir: along ? "south-west" : "south-east" }), pair: seat(1, { pose: "listen", dir: along ? "east" : "west" }) });
  }
  SPOTS.key = key; SPOTS.list = out; return out;
}
// Something free that suits them, leaning toward what their own trade would do.
function pickSpot(w, all, walkers, k) {
  const L = LOOKS_OF[w.look], used = new Set(walkers.flatMap(q => q.spot ? [q.spot.key] : [])), free = all.filter(q => !used.has(q.key) && !(q.pair && used.has(q.pair.key)) && q.who(L)); if (!free.length) return null;
  const like = L.rest === "sword" ? "swing" : L.carry === "basket" ? "kneel" : L.carry === "book" ? "study" : null, kinds = [...new Set(free.map(q => q.pose))];
  // choose what to do first, then where, so one kind of place never crowds out the rest
  const pose = like && kinds.includes(like) && roll(w.id + k + "l") < 0.3 ? like : kinds[Math.floor(roll(w.id + k + "p") * kinds.length)], some = free.filter(q => q.pose === pose), own = some.filter(q => q.mine || q.home);
  return (own.length && roll(w.id + k + "m") < 0.7 ? own : some)[Math.floor(roll(w.id + k + "w") * (own.length && roll(w.id + k + "m") < 0.7 ? own : some).length)];
}
// Someone busy at their spot.
function drawBusy(x, w, T) {
  const q = w.spot, child = LOOKS_OF[w.look].child, since = T - w.since, [, loop] = LOOPS[q.pose]; let pose = q.pose, X = wx(...q.at), Y = wy(...q.at) - (q.up || 0), s = 0.94;
  if (q.pool) {
    // into the water: they step in at the edge, and the steam closes round them
    const p = MAP_PLOTS[q.home], [a, b, dx, dy] = q.pool, PX = wx(p.c, p.r) + ((a - b) * 32 + dx) * q.side, PY = wy(p.c, p.r) + (a + b) * 16 + dy, f = Math.max(0, Math.min(1, Math.min(since, w.until - T) / 1.1));
    if (f < 1) { x.globalAlpha = 1 - f; drawPose(x, w.look, "stand", q.dir, 0, X, Y, s); }
    x.globalAlpha = f; const sway = Math.sin(T * 1.1 + w.seed) * 0.4; drawPose(x, w.look, "soak", q.dir, T / loop + w.seed * 0.3, PX, PY + 8 * 0.866 * s + sway, s);
    const g = SKY === "night" ? "190,226,234" : "232,250,250"; for (let i = 0; i < 2; i++) { const u = (T * 0.22 + i / 2 + w.seed * 0.17) % 1; x.beginPath(); x.ellipse(PX, PY + 0.6, 5 + u * 7, 2.1 + u * 3, 0, 0, 7); x.strokeStyle = `rgba(${g},${0.5 * (1 - u) * f})`; x.lineWidth = 0.9; x.stroke(); }
    x.globalAlpha = 1; return [f > 0.5 ? PX : X, f > 0.5 ? PY + 6 : Y];
  }
  if (q.chat) { const other = w.mate, here = other && other.spot && other.since != null; if (!here) pose = "stand"; else pose = (Math.floor((T + q.chat[0]) / 5.1) % 2 === 0) === (q.pose === "talk") ? "talk" : "listen"; }
  if (!["sit", "read", "tea", "study", "play"].includes(pose)) { x.fillStyle = SKY === "day" ? "rgba(46,54,34,0.28)" : "rgba(8,12,22,0.36)"; x.beginPath(); x.ellipse(X + 1, Y + 0.6, child ? 5.5 : 7.5, child ? 2.4 : 3.2, 0, 0, 7); x.fill(); }
  // a little life round what they're doing: drops, dust, petals
  const p = T / loop + w.seed * 0.37, hx = { "south-east": 1, "south-west": -1, "west": -1, "east": 1, "north-east": 1, "north-west": -1 }[q.dir] || 0;
  drawPose(x, w.look, pose, q.dir, p, X, Y, s);
  if (pose === "water") { x.fillStyle = SKY === "night" ? "rgba(150,196,220,0.8)" : "rgba(150,204,220,0.9)"; for (let i = 0; i < 7; i++) { const u = (T * 1.7 + i / 7) % 1; x.beginPath(); x.arc(X + hx * (13.5 + u * 4 + (i % 3 - 1) * 1.2), Y - 7 + u * u * 13, 0.75, 0, 7); x.fill(); } }
  if (pose === "hoe") { const u = (p % 1 + 1) % 1; if (u > 0.96 || u < 0.22) { const v = u < 0.5 ? u + 0.04 : u - 0.96; x.fillStyle = `rgba(110,84,56,${0.8 - v * 3})`; for (let i = 0; i < 5; i++) { x.beginPath(); x.arc(X + hx * 15 + (i - 2) * v * 14, Y + 6 - v * 26 + v * v * 90, 0.9, 0, 7); x.fill(); } } }
  if (pose === "sweep") { const u = (T * 0.8) % 1; x.fillStyle = SKY === "night" ? "rgba(226,170,194,0.8)" : "rgba(238,164,188,0.9)"; for (let i = 0; i < 4; i++) { const v = (u + i / 4) % 1; x.beginPath(); x.ellipse(X + hx * (11 + v * 9) + (i % 2) * 3, Y + 4 + i * 1.3 - Math.sin(v * 3.14) * 3, 1.3, 0.8, v * 6, 0, 7); x.fill(); } }
  return [X, Y];
}
// ── BUILDING WORK ──────────────────────────────────────────────────────────
// Do a habit and the builders turn up at its building for the rest of the day:
// a bamboo stage at the eave, new cedar shingles spreading over the roof as it
// nears its next level, a ladder, and timber waiting below.

// ── VILLAGERS WALKING ──────────────────────────────────────────────────────
// Each one goes from a building to the square to another building, steps
// inside for a bit, then comes out and goes somewhere else. They head for
// whatever they need most, so a hungry village crowds the Ramen Shop.
function makeWalker(v, i, built) {
  return { id: v.id, look: lookOf(v), v, seed: i, route: null, t: 0, wait: 1 + i * 1.3, at: null, spot: null, fresh: true };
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
// The walk between two buildings: down the front walk, along the streets by
// the shortest way, and up the other front walk.
const ROUTES = new Map();
function planRoute(from, to, lvA = 2, lvB = 2) {
  const key = [from.key || from, to.key || to, lvA, lvB].join(">"); if (ROUTES.has(key)) return ROUTES.get(key);
  const A = MAP_PLOTS[from] || MAP_PLOTS.hall, B = MAP_PLOTS[to] || MAP_PLOTS.hall;
  const front = (p, d, o = 0) => p.flip ? [p.c + d, p.r + o] : [p.c + o, p.r + d];
  const s = from.node || front(A, LOT), e = to.node || front(B, LOT), k = (q) => q[0] + "," + q[1];
  const prev = new Map([[k(s), null]]), open = [s];
  while (open.length && !prev.has(k(e))) {
    const q = open.shift();
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = [q[0] + a, q[1] + b];
      if (n[0] < 15 || n[1] < 15 || n[0] > 62 || n[1] > 62 || prev.has(k(n)) || !(STREETS.includes(n[0]) || STREETS.includes(n[1]))) continue;
      prev.set(k(n), q); open.push(n);
    }
  }
  const mid = []; for (let q = e; q; q = prev.get(k(q))) mid.unshift(q);
  // [x, y, how far back it sorts]: in front of the building while on its steps
  const spot = (p, d, z) => { const [c, r] = front(p, d, p === MAP_PLOTS.dojo ? SLIDE.dojo : 0); return [wx(c, r), wy(c, r) - z, Math.max(c + r, p.c + p.r + 1.6)]; };
  const door = (p, id, lv) => { const h = plinthOf(id, lv), f = FRONT - FOOT[id][3]; const q = id === "hall" && lv >= 3 ? 0.62 : 0, run = stairRun(h) + q; return [spot(p, f + 0.07, h), spot(p, f + 0.26 + q, h), spot(p, f + 0.24 + run, 2), spot(p, f + 0.4 + run, 0)]; };
  const inTo = (q) => [...q.via, [...q.at, q.pool ? 0 : q.up || 0]].map(([c, r, h = 0]) => [wx(c, r), wy(c, r) - h, Math.max(c + r, q.back)]);
  const stops = [...(from.node ? inTo(from).reverse() : door(A, from, lvA)), ...mid.map(([c, r]) => [wx(c, r), wy(c, r), c + r]), ...(to.node ? inTo(to) : door(B, to, lvB).reverse())], out = [];
  for (let i = 0; i < stops.length - 1; i++) { const [a, b] = [stops[i], stops[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)); for (let j = 0; j < n; j++) out.push([0, 1, 2].map(q => a[q] + (b[q] - a[q]) * j / n)); }
  out.push(stops[stops.length - 1]);
  if (ROUTES.size > 300) ROUTES.clear();
  ROUTES.set(key, out); return out;
}

// Which tile a point on the map is over.
function tileAt(X, Y) {
  const u = (X - ORIGIN_X) / TW2, v = (Y - ORIGIN_Y) / TH2;
  return { c: Math.floor((u + v) / 2), r: Math.floor((v - u) / 2) };
}
// Open ground: not on a street, under a building, in the pond or in the fields.
function onLand(c, r) {
  if (c < 0 || r < 0 || c >= GRID || r >= GRID || MAP_LAYOUT.blocked.has(c + "," + r)) return false;
  if (onStreet(c + 0.5, r + 0.5, 0.05)) return false;
  if (inPond(wx(c + 0.5, r + 0.5), wy(c + 0.5, r + 0.5))) return false;
  if (Math.abs(c + 0.5 - FIELD.c) < 3 && Math.abs(r + 0.5 - FIELD.r) < 3) return false;
  return !MAP_LAYOUT.woods.some(w => w.c === c && w.r === r);
}
// Can a decoration go on this tile?
function canPlace(data, c, r) {
  if (!onLand(c, r)) return false;
  if (decorOf(data).some(d => d.c === c && d.r === r)) return false;
  return true;
}

const GROUND = { sky: null, cv: null };      // the painted ground, kept while you move between screens
function VillageCanvas({ data, sim, dk, onOpen, onVillager, height, mode, onPlace, onPickDecor, preview }) {
  const ref = useRef(null);
  const view = useRef({ x: 0, y: 0, z: 0.6, ready: false });
  const live = useRef({ sim, data, dk, mode, preview });
  live.current = { sim, data, dk, mode, preview };
  const hover = useRef(null);
  const walkers = useRef([]);
  const groundCache = useRef(null);
  const [, bump] = useState(0);
  const sky = skyOf(data);
  useEffect(() => { groundCache.current = null; }, [sky]);      // a new sky: draw the ground again
  const hits = useRef([]);

  // keep the walker list in step with who lives in the village
  useEffect(() => {
    const healthy = sim.villagers.filter(v => !v.sick).slice(0, 18);
    const old = new Map(walkers.current.map(w => [w.id, w]));
    walkers.current = healthy.map((v, i) => { const w = old.get(v.id) || makeWalker(v, i, sim.built); w.v = v; w.look = lookOf(v); return w; });
  }, [sim]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext("2d");
    let raf = 0, last = performance.now(), alive = true;

    const fit = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      if (!view.current.ready) {
        // open on the whole town, between the panels at the top and bottom
        const z = Math.max(r.width / 1860, r.height / 2200, Math.min(r.width / 1140, r.height / 1600));
        view.current = { z, x: r.width / 2 - MID.x * z, y: r.height / 2 - (MID.y - 62) * z, base: z, ready: true };
      }
      clampView();
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (ro) ro.observe(cv);

    const drawGround = () => {
      if (GROUND.cv && GROUND.sky === SKY) { groundCache.current = GROUND.cv; return; }
      const g = document.createElement("canvas");
      g.width = WORLD_W * GROUND_SCALE; g.height = WORLD_H * GROUND_SCALE;
      const x = g.getContext("2d");
      x.scale(GROUND_SCALE, GROUND_SCALE);
      drawGroundArt(x);
      duskOnGround(x);
      groundCache.current = g; GROUND.cv = g; GROUND.sky = SKY;
    };

    const frame = (now) => {
      if (!alive) return;
      // 30 drawings a second is plenty for gentle movement and saves battery; full speed while you drag
      if (now - last < 30 && !(pts.current && pts.current.size) && groundCache.current) { raf = requestAnimationFrame(frame); return; }
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const { sim: S, data: D, dk: DK } = live.current;
      if (!groundCache.current) drawGround();
      const W = cv.width, H = cv.height, dpr = W / cv.getBoundingClientRect().width || 1;
      const v = view.current;
      if (v.to) { const q = Math.min(1, dt * 7); for (const f of ["x", "y", "z"]) v[f] += (v.to[f] - v[f]) * q; if (Math.abs(v.to.z - v.z) < 0.004 && Math.abs(v.to.x - v.x) < 0.6 && Math.abs(v.to.y - v.y) < 0.6) v.to = null; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = LAND[SKY]; ctx.fillRect(0, 0, W, H);
      ctx.setTransform(v.z * dpr, 0, 0, v.z * dpr, v.x * dpr, v.y * dpr);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "medium";
      ctx.drawImage(groundCache.current, 0, 0, WORLD_W, WORLD_H);
      const T = now / 1000;
      const seen = { x0: -v.x / v.z - 70, x1: (W / dpr - v.x) / v.z + 70, y0: -v.y / v.z - 40, y1: (H / dpr - v.y) / v.z + 110 };
      const inView = (X, Y) => X > seen.x0 && X < seen.x1 && Y > seen.y0 && Y < seen.y1;
      drawPond(ctx, T); drawWind(ctx, T);
      // a picture that stands on (X, Y); trees and flowers lean a little in the breeze
      const stand = (e, X, Y, sc, sway) => { if (!sway) { ctx.drawImage(e.cv, X - e.ox * sc, Y - e.oy * sc, e.w * sc, e.h * sc); return; } ctx.save(); ctx.translate(X, Y); ctx.transform(1, 0, (Math.sin(T * 0.9 + X * 0.021 + Y * 0.013) + Math.sin(T * 2.1 + X * 0.05) * 0.35) * sway, 1, 0, 0); ctx.drawImage(e.cv, -e.ox * sc, -e.oy * sc, e.w * sc, e.h * sc); ctx.restore(); };
      const swayOf = (kind) => kind.startsWith("tree") ? 0.02 : kind.startsWith("flowers") ? 0.05 : kind === "bush" ? 0.015 : 0;
      
      const shade = (X, Y, w) => { ctx.fillStyle = SKY === "day" ? "rgba(46,54,34,0.24)" : "rgba(8,12,22,0.34)"; ctx.beginPath(); ctx.ellipse(X, Y, w, w * 0.45, 0, 0, 7); ctx.fill(); };
      const glows = [];

      // everything that stands up, sorted back to front
      const items = [];
      const labels = [];
      const newHits = [];
      for (const b of BUILDINGS) {
        const p = MAP_PLOTS[b.id];
        const lv = b.id === "hall" ? S.ledger.hallLv : S.ledger.levels[b.id];
        const empty = b.need && !S.built.has(b.id);
        const baseX = wx(p.c, p.r), baseY = wy(p.c + 2, p.r + 2);
        items.push({ depth: p.c + p.r + 1.5, draw: () => {
          if (empty) {
            // an empty plot, waiting to be built
            const q = (c, r) => [wx(c, r), wy(c, r)];
            const pts = [q(p.c - 2, p.r - 2), q(p.c + 2, p.r - 2), q(p.c + 2, p.r + 2), q(p.c - 2, p.r + 2)];
            ctx.fillStyle = "rgba(70,58,58,0.6)";
            ctx.beginPath(); pts.forEach(([X, Y], i) => i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y)); ctx.closePath(); ctx.fill();
            ctx.setLineDash([6, 5]); ctx.strokeStyle = "rgba(255,220,170,0.45)"; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]);
            // a little wooden sign
            const sx = baseX, sy = baseY - 40;
            ctx.fillStyle = "#5a3d22"; ctx.fillRect(sx - 2, sy, 4, 26);
            ctx.fillStyle = "#a8774a"; roundRect(ctx, sx - 18, sy - 14, 36, 20, 3); ctx.fill();
            ctx.fillStyle = "#5a3d22"; ctx.font = "900 16px ui-sans-serif, system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillText("+", sx, sy - 3.5); ctx.textAlign = "left";
            newHits.push({ id: b.id, x0: pts[3][0], x1: pts[1][0], y0: pts[0][1] - 40, y1: pts[2][1], d: p.c + p.r });
          } else {
            const e = buildingPic(b.id, lv, p.flip), X = baseX, Y = wy(p.c, p.r);
            for (const [u, w, k] of e.trees || []) { shade(X + u, Y + w, 20 * k); stand(thingPic("tree-2"), X + u, Y + w, k, 0.02); }
            ctx.drawImage(e.cv, X - e.ox, Y - e.oy, e.w, e.h);
            drawInside(ctx, e, X, Y, walkers.current.filter(w => !w.route && !w.spot && (w.at || "hall") === b.id), T);
            drawAnims(ctx, e.anims, T, X, Y);
            newHits.push({ id: b.id, x0: X + e.box.l, x1: X + e.box.r, y0: Y + e.box.t, y1: Y + e.box.b, d: p.c + p.r });
          }
          // name tag: drawn last, so trees and roofs never hide it
          labels.push(() => {
            // Zoomed out, the map comes first: only a tiny "2 to do" at the foot of the
            // building. Its name and level fade in as you zoom in on it.
            const show = !live.current.preview, tn = show ? tonightOf(D, b.id, DK, lv) : null;
            const left = show && b.need && !empty ? leftToday(D, b.id, DK) : 0, done = !left && tn && tn.state === "open";
            const zs = view.current.z / (view.current.base || 0.55), near = Math.max(0, Math.min(1, (zs - 1.3) / 0.35));
            const k = Math.max(0.66, Math.min(0.9, 0.66 + (zs - 1) * 0.1)) / view.current.z;
            const NAVY = "rgba(24,28,50,", INK = "rgba(240,234,220,0.92)", SOFT = "rgba(240,234,220,0.58)", DUE = "#e9bd78", OK = "#9ccfa0";
            const F1 = `600 11.5px ${DISPLAY}`, F2 = `500 9px ${FONT}`;
            const under = empty ? baseY + 4 : wy(p.c, p.r) + ((lv >= 3 && (b.id === "bath" && lv >= 5 ? 172 : TAG_Y[b.id])) || Math.min(58, Math.max(44, buildingPic(b.id, lv, p.flip).box.b - 8)));
            const tick = (X, Y) => { ctx.strokeStyle = OK; ctx.lineWidth = 1.6; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X + 2.2, Y + 2.4); ctx.lineTo(X + 6.4, Y - 2.8); ctx.stroke(); };
            ctx.save(); ctx.textBaseline = "middle";
            if (left) {                            // on the corner of the roof
              const e = buildingPic(b.id, lv, p.flip), kb = Math.max(0.8, Math.min(1, 0.8 + (zs - 1) * 0.12)) / view.current.z, [u, v] = COUNT_AT[b.id], cx = baseX + u, cy = wy(p.c, p.r) - v - (lv >= 4 ? 30 : 0);
              redCount(ctx, cx, cy, kb, left); newHits.push({ id: b.id, x0: cx - 15 * kb, x1: cx + 15 * kb, y0: cy - 15 * kb, y1: cy + 15 * kb, d: 999 });
            }
            if (near > 0) {
              ctx.globalAlpha = near;
              ctx.font = F1; const name = empty ? `Build ${b.name}` : b.name, nw = ctx.measureText(name).width;
              ctx.font = F2; const lvTxt = empty ? "" : `Lv ${lv}`, lw = lvTxt ? ctx.measureText(lvTxt).width + 5 : 0, ck = done ? 11 : 0;
              const tw = nw + lw + ck + 14, th = 16;
              // nudge a tag that would be cut off by the edge of the screen
              const vw = view.current, half = (tw / 2 + 4) * k, x0 = -vw.x / vw.z + half, x1 = (W / dpr - vw.x) / vw.z - half;
              const tagX = Math.max(baseX - 60, Math.min(baseX + 60, Math.max(x0, Math.min(x1, baseX)))), l0 = -(nw + lw + ck) / 2;
              newHits.push({ id: b.id, x0: tagX - half, x1: tagX + half, y0: under, y1: under + (th + 5) * k, d: 999 });
              ctx.translate(tagX, under); ctx.scale(k, k);
              ctx.fillStyle = NAVY + "0.74)"; roundRect(ctx, -tw / 2, 0, tw, th, 5); ctx.fill();
              ctx.font = F1; ctx.fillStyle = INK; ctx.fillText(name, l0, 8.1);
              ctx.font = F2; if (lvTxt) { ctx.fillStyle = SOFT; ctx.fillText(lvTxt, l0 + nw + 5, 8.3); }
              if (done) tick(l0 + nw + lw + 5, 8);
            }
            ctx.restore();
          });
        } });
      }
      if (S.built.has("bath") && (S.ledger.levels.bath ?? 0) >= 2) { const p = MAP_PLOTS.bath, e = thingPic("well"), X = wx(p.c - 3.5, p.r + 2.4), Y = wy(p.c - 3.5, p.r + 2.4); items.push({ depth: p.c + p.r + 0.4, draw: () => stand(e, X, Y, 1, 0) }); }      // the bathhouse well
      // the board by the Town Hall: a tap opens it, and a red count says how many are up for today
      if (!live.current.preview) {
        const p = MAP_PLOTS.hall, X = wx(p.c + 3.2, p.r + 2), Y = wy(p.c + 3.2, p.r + 2), n = questsLeft(D, DK), zs = view.current.z / (view.current.base || 0.55), near = Math.max(0, Math.min(1, (zs - 1.75) / 0.35)), k = Math.max(0.8, Math.min(1, 0.8 + (zs - 1) * 0.12)) / view.current.z;
        newHits.push({ id: "board", x0: X - 40, x1: X + 40, y0: Y - 72, y1: Y + 18, d: 998 });
        labels.push(() => {
          ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "center";
          if (near > 0) { ctx.save(); ctx.globalAlpha = near; ctx.translate(X + 4, Y + 22); ctx.scale(k * 0.9, k * 0.9); ctx.font = `600 11.5px ${DISPLAY}`; const w = ctx.measureText("Side quests").width + 12; ctx.fillStyle = "rgba(24,28,50,0.74)"; roundRect(ctx, -w / 2, 0, w, 15, 5); ctx.fill(); ctx.fillStyle = "rgba(240,234,220,0.92)"; ctx.fillText("Side quests", 0, 8.1); ctx.restore(); }
          if (n) redCount(ctx, X + 31, Y - 50, k, n, (T % 2.6) / 2.6);
          ctx.restore();
        });
      }
      // your decorations
      for (const d of decorOf(D)) if (d.kind === "street-lamp" || d.kind === "lantern") glows.push([wx(d.c + 0.5, d.r + 0.5), wy(d.c + 0.5, d.r + 0.5) - 38, 62]);
      const M = live.current.mode;
      for (const d of decorOf(D)) {
        const X = wx(d.c + 0.5, d.r + 0.5), Y = wy(d.c + 0.5, d.r + 0.5);
        if (!inView(X, Y)) continue;
        const e = thingPic(d.kind);
        const flat = d.kind === "stone-path" || d.kind === "pond", sc = d.kind.startsWith("tree") ? 1.2 : 1;
        items.push({ depth: flat ? d.c + d.r - 0.4 : d.c + d.r + 1, draw: () => {
          if (!flat && !["bench", "fence", "flower-planter", "signpost", "rock", "well"].includes(d.kind)) shade(X, Y, d.kind.startsWith("tree") ? 22 : d.kind === "street-lamp" ? 8 : 15);
          stand(e, X, Y, sc, swayOf(d.kind));
          if (M && M.kind === "edit") {
            ctx.strokeStyle = "rgba(238,180,95,0.9)"; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(wx(d.c, d.r), wy(d.c, d.r)); ctx.lineTo(wx(d.c + 1, d.r), wy(d.c + 1, d.r));
            ctx.lineTo(wx(d.c + 1, d.r + 1), wy(d.c + 1, d.r + 1)); ctx.lineTo(wx(d.c, d.r + 1), wy(d.c, d.r + 1)); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
          }
        } });
      }
      // placing something: show where it would go
      if (M && M.kind === "place" && hover.current) {
        const { c, r } = hover.current;
        const ok = canPlace(D, c, r);
        const e = thingPic(M.item);
        items.push({ depth: c + r + 1.2, draw: () => {
          ctx.fillStyle = ok ? "rgba(124,207,138,0.45)" : "rgba(232,120,95,0.45)";
          ctx.beginPath(); ctx.moveTo(wx(c, r), wy(c, r)); ctx.lineTo(wx(c + 1, r), wy(c + 1, r));
          ctx.lineTo(wx(c + 1, r + 1), wy(c + 1, r + 1)); ctx.lineTo(wx(c, r + 1), wy(c, r + 1)); ctx.closePath(); ctx.fill();
          const sc = M.item.startsWith("tree") ? 1.2 : 1, X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
          ctx.globalAlpha = 0.7; ctx.drawImage(e.cv, X - e.ox * sc, Y - e.oy * sc, e.w * sc, e.h * sc); ctx.globalAlpha = 1;
        } });
      }
      for (const t of MAP_LAYOUT.woods) {
        if (!inView(t.x, t.y)) continue;
        const e = thingPic(t.kind);
        items.push({ depth: (t.y - ORIGIN_Y) / TH2, draw: () => { shade(t.x, t.y, 20 * t.sc); stand(e, t.x, t.y, t.sc, swayOf(t.kind)); } });
      }
      items.push({ depth: GATE_AT.c + GATE_AT.r + 0.5, draw: () => drawGate(ctx) });
      // the pond garden: its ground first, then the wall either side of the gate, so people can walk through
      const gl = S.ledger.hallLv || 0; for (const [n, d] of [[1, GARDEN.c + GARDEN.r - 12], [2, GARDEN.c + GARDEN.r - 5.2], [3, GARDEN.c + GARDEN.r - 4.1], [4, GARDEN.c + GARDEN.r + 0.5]]) if (gl >= [0, 1, 3, 2, 3][n]) items.push({ depth: d, draw: () => { const e = buildingPic("garden", gl * 10 + n, false), X = wx(GARDEN.c, GARDEN.r), Y = wy(GARDEN.c, GARDEN.r); ctx.drawImage(e.cv, X - e.ox, Y - e.oy, e.w, e.h); } });
      if (gl >= 5) {                               // and what stands on the far side of the water
        const X = wx(GARDEN.c, GARDEN.r) - 200, Y = wy(GARDEN.c, GARDEN.r) + 60, mid = GARDEN.c + GARDEN.r;      // (it's drawn off to one side of its picture)
        if (SKY === "night") items.push({ depth: mid - 12.5, draw: () => { ctx.globalCompositeOperation = "lighter"; for (const a of [-3.7, -1.75, 0, 1.75, 3.7]) lightAt(ctx, wx(GARDEN.c + a, 0) - wx(GARDEN.r + 7.3, 0) + wx(0, 0), wy(GARDEN.c + a, GARDEN.r + 7.3), a ? 74 : 60, a ? 36 : 30, 0.55); ctx.globalCompositeOperation = "source-over"; } });
        for (const [n, d] of [[55, mid - 13], [56, mid + 4.6], [57, mid + 9.6]]) items.push({ depth: d, draw: () => { const e = buildingPic("garden", n, false); ctx.drawImage(e.cv, X - e.ox, Y - e.oy, e.w, e.h); } });
        for (const [u, w, k, kind, d] of buildingPic("garden", 55, false).trees || []) items.push({ depth: mid + d, draw: () => { shade(X + u, Y + w, 20 * k); stand(thingPic(kind), X + u, Y + w, k, 0.02); } });
      }
      { const e = thingPic("mill"), X = wx(MILL.c, MILL.r), Y = wy(MILL.c, MILL.r) - 6; items.push({ depth: MILL.c + MILL.r + 0.4, draw: () => { ctx.drawImage(e.cv, X - e.ox * 1.12, Y - e.oy * 1.12, e.w * 1.12, e.h * 1.12); drawWheel(ctx, T);  } }); }
      // the lampposts, each with a faint cone of light down to the road
      const post = thingPic("street-lamp"), night = SKY === "night";
      for (const l of LAMPS) {
        const X = wx(l.c, l.r), Y = wy(l.c, l.r), LX = wx(l.lc, l.lr), LY = wy(l.lc, l.lr);
        items.push({ depth: l.c + l.r, draw: () => {
          ctx.drawImage(post.cv, X - post.ox * 1.1, Y - post.oy * 1.1, post.w * 1.1, post.h * 1.1);
          if (!night) return;
          const g = ctx.createLinearGradient(X, Y - 46, LX, LY); g.addColorStop(0, "rgba(255,206,130,0.30)"); g.addColorStop(1, "rgba(255,190,110,0)");
          ctx.globalCompositeOperation = "lighter"; ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(X - 4, Y - 46); ctx.lineTo(X + 4, Y - 46); ctx.lineTo(LX + 44, LY + 4); ctx.lineTo(LX - 44, LY + 4); ctx.closePath(); ctx.fill(); ctx.globalCompositeOperation = "source-over";
        } });
        if (night) glows.push([X, Y - 46, 46]);
      }
      // lamps you placed light the ground round them too
      if (night) { ctx.globalCompositeOperation = "lighter"; for (const d of decorOf(D)) if (d.kind === "street-lamp" || d.kind === "lantern") lightAt(ctx, wx(d.c + 0.5, d.r + 0.5), wy(d.c + 0.5, d.r + 0.5) + 6, 92, 46, 0.62); ctx.globalCompositeOperation = "source-over"; }
      for (const a of STREETS) for (const c of STREETS) items.push({ depth: a + c, draw: () => drawGarland(ctx, a, c, now) });
      // villagers
      const spots = spotsIn(S, D);
      for (const w of walkers.current) {
        w.X = null;                                // indoors: can't be tapped
        const lvOf = (q) => q === "hall" ? S.ledger.hallLv : (S.ledger.levels[q] ?? 0), k = Math.floor(now / 1000);
        if (w.fresh) {                             // the map has just opened: some are already out and busy
          w.fresh = false; const q = w.seed % 5 < 3 ? pickSpot(w, spots.filter(q => !q.chat), walkers.current, w.seed) : null;
          if (q) { w.spot = q; w.since = T - 3; w.until = T + 6 + roll(w.id + "u") * 16; }
        }
        if (w.spot && !w.route) {                  // busy with something
          const q = w.spot, gone = q.home && !q.key.startsWith(q.home + lvOf(q.home) + ":"), met = w.mate && w.mate.mate === w && w.mate.spot;
          if (q.chat && met && w.mate.since != null && !w.talking) { w.talking = true; w.until = T + q.secs; }
          if (T < w.until && !gone && !(q.chat && !met)) { const D0 = Math.max(q.at[0] + q.at[1], q.back) + 0.02; w.X = wx(...q.at); w.Y = wy(...q.at); if (q.pool) { const p = MAP_PLOTS[q.home]; w.X = wx(p.c, p.r) + ((q.pool[0] - q.pool[1]) * 32 + q.pool[2]) * q.side; w.Y = wy(p.c, p.r) + (q.pool[0] + q.pool[1]) * 16 + q.pool[3] + 6; } items.push({ depth: D0, draw: () => drawBusy(ctx, w, T) }); continue; }
          const next = roll(w.id + k + "on") < 0.45 ? pickSpot(w, spots.filter(o => !o.chat && Math.hypot(o.at[0] - q.at[0], o.at[1] - q.at[1]) < 15), walkers.current, k) : null, to = next || pickTarget(w, S.built, k); w.route = planRoute(q, to, 0, next ? 0 : lvOf(to)); w.to = to; w.t = 0; w.spot = next; w.mate = null; w.talking = false; w.since = null;
        }
        if (!w.route) {
          w.wait -= dt;
          if (w.wait > 0) continue;
          const from = w.at || "hall";
          let to = null;
          if (roll(w.id + k + "do") < 0.82) {
            to = pickSpot(w, spots, walkers.current, k);
            // stopping to talk takes two: whoever is nearest to coming out goes too
            if (to && to.chat) { const m = walkers.current.filter(q => q !== w && !q.route && !q.spot && !q.fresh).sort((a, b) => a.wait - b.wait)[0]; if (!m) to = null; else { const f2 = m.at || "hall"; m.route = planRoute(f2, to.pair, lvOf(f2), 0); m.to = to.pair; m.spot = to.pair; m.t = 0; m.plan = null; m.mate = w; w.mate = m; m.since = w.since = null; } }
          }
          if (to) w.spot = to;
          else { to = pickTarget(w, S.built, k); if (to === from) to = from === "hall" ? (pickTarget(w, S.built, k + 1)) : "hall"; }
          w.route = planRoute(from, to, lvOf(from), to.key ? 0 : lvOf(to)); w.to = to; w.t = 0;
        }
        w.t += dt * 5.6;                            // steps are about 5 pixels apart
        const i = Math.floor(w.t);
        if (i >= w.route.length - 1) { w.route = null; if (w.to.key) { w.since = T; w.until = T + (w.to.chat ? 45 : w.to.secs * (1.3 + roll(w.id + k) * 0.7)); w.plan = null; } else { w.at = w.to; w.wait = 12; w.plan = null; w.spot = null; } continue; }
        const a = w.route[i], b = w.route[i + 1], f = w.t - i;
        const ahead = w.route[Math.min(w.route.length - 1, i + 4)];
        const way = facing(ahead[0] - a[0], ahead[1] - a[1]), child = LOOKS_OF[w.look].child;
        const ends = Math.min(w.t, w.route.length - 1 - w.t);          // steps from a door
        const lane = (((w.seed * 5) % 13) - 6) * Math.min(1, Math.max(0, ends - 9) / 10);       // so they don't walk in single file, but do use the door
        const X = a[0] + (b[0] - a[0]) * f + lane, Y = a[1] + (b[1] - a[1]) * f + lane * 0.4;
        w.X = X; w.Y = Y;
        items.push({ depth: a[2] + (b[2] - a[2]) * f + lane * 0.03, draw: () => {
          ctx.fillStyle = SKY === "day" ? "rgba(46,54,34,0.28)" : "rgba(8,12,22,0.36)";
          ctx.beginPath(); ctx.ellipse(X + 1, Y + 0.6, child ? 5.5 : 7.5, child ? 2.4 : 3.2, 0, 0, 7); ctx.fill();
          drawVillager(ctx, w.look, way, (w.t * 5 / strideOf(w.look)) % 1, X, Y, 0.94);      // feet keep pace with the ground
          ctx.globalAlpha = 1;
        } });
      }
      items.sort((a, b) => a.depth - b.depth);
      items.forEach(it => it.draw());
      hits.current = newHits;
      cv.__map = { walkers: walkers.current, spots, inside: walkers.current.reduce((m, w) => { if (!w.route && !w.spot) m[w.at || "hall"] = (m[w.at || "hall"] || 0) + 1; return m; }, {}), view: view.current, hits: newHits, people: walkers.current.filter(w => w.X != null).map(w => ({ id: w.id, name: w.v.name, x: w.X, y: w.Y })), sky: SKY, tile: (c, r) => ({ x: wx(c + 0.5, r + 0.5), y: wy(c + 0.5, r + 0.5) }), can: (c, r) => canPlace(live.current.data, c, r) };   // lets the tests find buildings

      // lamplight, on top of everything that isn't in front of it
      ctx.globalCompositeOperation = "lighter";
      if (SKY === "night") for (const [X, Y, R] of glows) {
        if (!inView(X, Y)) continue;
        if (newHits.some(h => X > h.x0 + 12 && X < h.x1 - 12 && Y > h.y0 + 14 && Y < h.y1 - 60)) continue;   // that lamp is behind a roof
        lightAt(ctx, X, Y, R, R, 0.5 + Math.sin(T * 5 + X) * 0.03);
      }
      ctx.globalCompositeOperation = "source-over";
      drawClouds(ctx, T); drawWild(ctx, T);
      // petals drifting down, slowly
      for (let i = 0; i < 46; i++) {
        const t = now / 1000, sp = 11 + rnd(i, 1, "pt") * 13, X = MID.x - 780 + (rnd(i, 2, "pt") * 1640 + t * sp * 0.55) % 1640 + Math.sin(t * 0.7 + i) * 16;
        const Y = MID.y - 1000 + (rnd(i, 3, "pt") * 1950 + t * sp) % 1950, turn = t * (0.5 + rnd(i, 4, "pt")) + i;
        ctx.save(); ctx.translate(X, Y); ctx.rotate(turn); ctx.scale(1, 0.45 + 0.4 * Math.abs(Math.sin(turn * 1.3)));
        ctx.fillStyle = i % 3 ? (SKY === "day" ? "rgba(240,160,186,0.9)" : "rgba(244,178,202,0.8)") : "rgba(255,222,232,0.9)"; ctx.beginPath(); ctx.ellipse(0, 0, 3.4, 2.3, 0, 0, 7); ctx.fill(); ctx.restore();
      }
      // the edges fall away, so your eye stays on the town
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const vg = ctx.createRadialGradient(W / 2, H * 0.52, Math.min(W, H) * 0.42, W / 2, H * 0.52, Math.hypot(W, H) * 0.58);
      const edgeCol = SKY === "day" ? "74,62,44" : "9,11,24"; vg.addColorStop(0, `rgba(${edgeCol},0)`); vg.addColorStop(1, `rgba(${edgeCol},${SKY === "day" ? 0.24 : 0.3})`); ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
      ctx.setTransform(v.z * dpr, 0, 0, v.z * dpr, v.x * dpr, v.y * dpr);
      labels.forEach(f => f());      // after the dark, so names stay readable at night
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
    // stay over the island; if it all fits one way, keep it centred that way
    const hold = (pos, size, a, b) => size >= (b - a) * v.z ? size / 2 - ((a + b) / 2) * v.z : Math.max(size - b * v.z, Math.min(-a * v.z, pos));
    v.x = hold(v.x, r.width, VIEW_BOX.x0, VIEW_BOX.x1);
    v.y = hold(v.y, r.height, VIEW_BOX.y0, VIEW_BOX.y1);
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
    view.current.to = null;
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
      const M = live.current.mode;
      if (M && M.kind === "place") {
        // tap once to show where it'll go, tap the same spot again to drop it
        const t = tileAt(X, Y);
        if (hover.current && hover.current.c === t.c && hover.current.r === t.r && canPlace(live.current.data, t.c, t.r)) { onPlace(t.c, t.r); hover.current = null; }
        else hover.current = t;
        return;
      }
      if (M && M.kind === "edit") {
        const t = tileAt(X, Y);
        const d = decorOf(live.current.data).find(x => x.c === t.c && x.r === t.r)
          || decorOf(live.current.data).find(x => Math.abs(x.c - t.c) <= 1 && Math.abs(x.r - t.r) <= 1 && x.c + x.r >= t.c + t.r);
        if (d) onPickDecor(d);
        return;
      }
      // someone walking past, if the tap was on or right next to them
      const onBuilding = hits.current.some(h => X >= h.x0 && X <= h.x1 && Y >= h.y0 && Y <= h.y1), reach = onBuilding ? Math.max(11, 8 / v.z) : Math.max(18, 19 / v.z);      // someone in front of a building has to be tapped more exactly, so the building stays easy to open
      const near = walkers.current.filter(w => w.X != null).map(w => ({ w, d: Math.hypot(w.X - X, (w.Y - 15 - Y) * 0.85) })).filter(q => q.d < reach).sort((a, b) => a.d - b.d)[0];
      const board = hits.current.some(h => h.id === "board" && X >= h.x0 && X <= h.x1 && Y >= h.y0 && Y <= h.y1);
      if (near && onVillager && !(board && near.d > 7)) { haptic(8); onVillager(near.w.id); return; }
      const hit = hits.current.filter(h => X >= h.x0 && X <= h.x1 && Y >= h.y0 && Y <= h.y1).sort((a, b) => b.d - a.d)[0];
      if (preview) {                    // in the preview a tap flies in for a closer look, and out again
        const r = ref.current.getBoundingClientRect(), p2 = hit && MAP_PLOTS[hit.id], near = hit && v.at === hit.id && v.z > 1.4;
        if (!hit && v.z < 1.4) return;
        const z = !hit || near ? Math.max(r.width / 1860, r.height / 2200, Math.min(r.width / 1140, r.height / 1600)) : 1.9, X0 = !hit || near ? MID.x : wx(p2.c, p2.r), Y0 = !hit || near ? MID.y - 62 : wy(p2.c, p2.r) - 40;
        v.at = !hit || near ? null : hit.id; v.to = { z, x: r.width / 2 - X0 * z, y: r.height / 2 - Y0 * z }; return;
      }
      if (hit) onOpen(hit.id);
    }
  };
  const onWheel = (e) => { const p = local(e); zoomAt(p.x, p.y, e.deltaY < 0 ? 1.1 : 0.9); };

  return (
    <canvas ref={ref} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onWheel={onWheel} aria-label="Village map"
      style={{ width: "100%", height, display: "block", touchAction: "none", cursor: "grab", background: LAND[SKY] }}/>
  );
}
// the red count: how many are left to do here
function redCount(ctx, X, Y, k, n, pulse) {
  ctx.save(); ctx.translate(X, Y); ctx.scale(k, k); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  if (pulse != null) { ctx.beginPath(); ctx.arc(0, 0, 8.6 + pulse * 9, 0, 7); ctx.fillStyle = `rgba(206,62,44,${0.34 * (1 - pulse)})`; ctx.fill(); }
  ctx.beginPath(); ctx.arc(0, 0, 8.8, 0, 7); ctx.fillStyle = "#c93d2b"; ctx.fill(); ctx.strokeStyle = "#f6e8cd"; ctx.lineWidth = 1.7; ctx.stroke();
  ctx.fillStyle = "#fff3dc"; ctx.font = `700 11px ${FONT}`; ctx.fillText(n > 9 ? "9+" : n, 0, 0.6); ctx.restore();
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE BOARD: side quests pinned up outside the Town Hall
// ═══════════════════════════════════════════════════════════════════════════
// Habits that repeat but never touch the village. They're kept in their own
// list in the save, apart from your real habits, so nothing that works out
// XP, happiness, sickness, stats or streaks ever sees them. Skipping is free.
const questsOf = (data) => (Array.isArray(data.quests) ? data.quests : []).filter(q => q && q.id && !q.archived);
const questDone = (q, dk) => getReps(q, dk) >= (isWeekly(q) ? 1 : targetOf(q));
const questDue = (q, dk) => !isWeekly(q) && isDueOn(q, dk);
const questFull = (q, dk) => isWeekly(q) && weekReps(q, dk) >= weeklyTarget(q);
const questsLeft = (data, dk) => questsOf(data).filter(q => questDue(q, dk) && !questDone(q, dk)).length;
const questTotal = (q) => Object.keys(q.completions || {}).filter(k => isDayKey(k) && questDone(q, k)).length;
const setQuests = (update, fn) => update(d => ({ ...d, quests: fn(Array.isArray(d.quests) ? d.quests : []) }));
const markQuest = (update, id, dk, next) => setQuests(update, qs => qs.map(q => { if (q.id !== id) return q; const c = { ...(q.completions || {}) }, n = next(q); if (n > 0) c[dk] = n; else delete c[dk]; return { ...q, completions: c }; }));
// one tap counts one time; after the last one, the next tap clears it
const tapQuest = (update, id, dk) => markQuest(update, id, dk, q => questDone(q, dk) ? 0 : getReps(q, dk) + 1);
// on the calendar a day is simply done or not
const flipQuest = (update, id, dk) => markQuest(update, id, dk, q => questDone(q, dk) ? 0 : isWeekly(q) ? 1 : targetOf(q));
// ── moving things between a house and the board ──
// The habit itself stays in the save, set aside, with the days it was away
// written down. So its house keeps every bit of XP it earned, and the days
// spent on the board never count for it or against it.
function habitToBoard(d, id) {
  const t = d.tasks.find(x => x.id === id), today = todayKey(dayStartOf(d)); if (!t) return d;
  const from = getReps(t, today) > 0 ? addDays(today, 1) : today;      // already did some today? Today still counts for the house.
  return { ...d, tasks: d.tasks.map(x => x.id === id ? { ...x, archived: true, away: [...(x.away || []), { from }] } : x),
    quests: [...(Array.isArray(d.quests) ? d.quests : []), { id: uid("q"), habit: id, name: t.name, freq: isWeekly(t) ? "weekly" : "daily", weeklyTarget: weeklyTarget(t), days: Array.isArray(t.days) && t.days.length ? t.days : [0, 1, 2, 3, 4, 5, 6], targetReps: targetOf(t), completions: { ...(t.completions || {}) }, startDate: bornOn(t) || today, createdAt: new Date().toISOString() }] };
}
function questToHouse(d, id, home, effort) {
  const q = (d.quests || []).find(x => x.id === id), today = todayKey(dayStartOf(d)); if (!q) return d;
  const old = q.habit && d.tasks.find(t => t.id === q.habit && onBoard(t)), quests = d.quests.filter(x => x.id !== id);
  const plan = { name: q.name, home, effort, freq: isWeekly(q) ? "weekly" : "daily", weeklyTarget: weeklyTarget(q), days: Array.isArray(q.days) && q.days.length ? q.days : [0, 1, 2, 3, 4, 5, 6], targetReps: targetOf(q), completions: { ...(q.completions || {}) } };
  // Same house, same plan: pick up where it left off. If the plan changed it
  // starts fresh, so the old days are never re-scored by the new rules.
  const was = old && { ...plan, effort: old.effort, freq: isWeekly(old) ? "weekly" : "daily", weeklyTarget: weeklyTarget(old), days: Array.isArray(old.days) && old.days.length ? old.days : plan.days, targetReps: targetOf(old) };
  const same = old && old.home === home && JSON.stringify(was) === JSON.stringify(plan);
  if (same) return { ...d, quests, tasks: d.tasks.map(t => t.id !== old.id ? t : { ...t, ...plan, archived: false, away: t.away.map(a => a.to ? a : { ...a, to: today }).filter(a => a.to > a.from) }) };
  // a new house, or one that was never a habit: it starts counting today
  return { ...d, quests, tasks: [...d.tasks, { ...plan, vice: false, id: "h" + Date.now().toString(36), createdAt: new Date().toISOString(), startDate: today, order: d.tasks.length }] };
}
function ToHouse({ q, data, update, onDone, onClose }) {
  const old = q.habit && data.tasks.find(t => t.id === q.habit), [home, setHome] = useState(old && BUILDING_IDS.includes(old.home) && old.home !== "hall" ? old.home : null), [effort, setEffort] = useState(old ? old.effort : 3);
  return (
    <Sheet title="Move to a house" onClose={onClose}>
      <div style={{ ...T.body, marginBottom: 6 }}>It becomes a regular habit, starting today. Days on the board won't count for or against it.</div>
      <Row label="Which house"><BuildingPicker value={home} onChange={setHome}/></Row>
      <Row label={`Effort · ${xpFor(effort)} XP`}><EffortCircles value={effort} onChange={setEffort}/></Row>
      <button disabled={!home} onClick={() => { update(d => questToHouse(d, q.id, home, effort)); onDone(); }} style={{ ...BTN.solid, width: "100%", marginTop: 20, opacity: home ? 1 : 0.4 }}>Move it</button>
    </Sheet>
  );
}
function questWhen(q, dk) {
  if (isWeekly(q)) return `${weekReps(q, dk)} of ${weeklyTarget(q)} this week`;
  if (isDueOn(q, dk)) return "Today";
  for (let i = 1; i < 8; i++) if (isDueOn(q, addDays(dk, i))) return i === 1 ? "Tomorrow" : DOW[dayOfWeek(addDays(dk, i))];
  return "";
}
const questOften = (q) => { const many = targetOf(q) > 1 ? `, ${targetOf(q)} times` : ""; if (isWeekly(q)) { const n = weeklyTarget(q); return n === 1 ? "Once a week" : `${n} times a week`; } const d = Array.isArray(q.days) && q.days.length ? q.days : [0, 1, 2, 3, 4, 5, 6]; return (d.length === 7 ? "Every day" : [...d].sort().map(i => DOW[i].slice(0, 3)).join(", ")) + many; };
const INKED = "#33251b", INK_SOFT = "rgba(51,37,27,0.62)", LACQUER = "#b23a2a";
// the red seal you press onto a note when it's done
function Seal({ size = 40, on, dark, n = 0, of = 1 }) {
  return on ? (
    <svg width={size} height={size} viewBox="0 0 40 40" style={{ display: "block", transform: "rotate(-11deg)" }}>
      <circle cx="20" cy="20" r="18" fill={LACQUER}/><circle cx="20" cy="20" r="14.6" fill="none" stroke="#f3e6cc" strokeWidth="1.4"/>
      <path d="M13 20.6l5 5 9.4-10.6" fill="none" stroke="#f3e6cc" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 40 40" style={{ display: "block" }}>
      <circle cx="20" cy="20" r="17" fill={dark ? "rgba(243,234,216,0.05)" : "rgba(255,250,236,0.35)"} stroke={dark ? "rgba(243,234,216,0.42)" : "rgba(90,60,38,0.45)"} strokeWidth="1.5"/>
      {of > 1 && n > 0 && <circle cx="20" cy="20" r="17" fill="none" stroke={LACQUER} strokeWidth="2.6" strokeLinecap="round" strokeDasharray={`${106.8 * n / of} 106.8`} transform="rotate(-90 20 20)"/>}
      {of > 1 && <text x="20" y="24" textAnchor="middle" fontFamily={FONT} fontSize="11.5" fontWeight="600" fill={dark ? SOLID : INKED}>{n}/{of}</text>}
    </svg>
  );
}
// this week, Monday to Sunday: a filled dot for every day it was done
function WeekDots({ q, dk, dark }) {
  const from = weekStart(dk), dim = dark ? "rgba(243,234,216,0.5)" : INK_SOFT, ring = dark ? "rgba(243,234,216,0.4)" : "rgba(90,60,38,0.42)";
  return (
    <div style={{ display: "flex", gap: 7 }} aria-hidden="true">
      {["M", "T", "W", "T", "F", "S", "S"].map((l, i) => { const d = addDays(from, i), on = questDone(q, d), now = d === dk, set = questDue(q, d) && d >= dk; return (
        <div key={i} style={{ width: 14, textAlign: "center" }}>
          <div style={{ fontFamily: FONT, fontSize: 10, fontWeight: now ? 700 : 500, color: now ? (dark ? SOLID : INKED) : dim, marginBottom: 4 }}>{l}</div>
          <div style={{ width: 9, height: 9, margin: "0 auto", borderRadius: 5, boxSizing: "border-box", background: on ? LACQUER : "transparent", border: on ? "none" : set ? `1.4px solid ${ring}` : "none", display: "flex", alignItems: "center", justifyContent: "center" }}>{!on && !set && <span style={{ width: 3, height: 3, borderRadius: 2, background: ring }}/>}</div>
        </div>); })}
    </div>
  );
}
function QuestRow({ q, dk, onOpen, onStamp, dark, dots = true }) {
  const done = questDone(q, dk), full = questFull(q, dk), today = questDue(q, dk), soft = dark ? "rgba(243,234,216,0.62)" : INK_SOFT;
  return (
    <div onClick={onOpen} style={{ display: "flex", alignItems: "center", gap: 12, cursor: "pointer", color: dark ? SOLID : INKED }}>
      <div style={{ flex: 1, minWidth: 0, opacity: done || full ? 0.6 : 1 }}>
        <div style={{ fontFamily: DISPLAY, fontSize: 19, fontWeight: 600, lineHeight: 1.25, overflowWrap: "anywhere" }}>{q.name}</div>
        <div style={{ fontFamily: FONT, fontSize: 13, fontWeight: 500, color: today && !done ? (dark ? "#f0a08e" : LACQUER) : soft, marginTop: 3 }}>{done ? "Done today" : questWhen(q, dk)}</div>
        {dots && <div style={{ marginTop: 11 }}><WeekDots q={q} dk={dk} dark={dark}/></div>}
      </div>
      <div onClick={e => e.stopPropagation()}><HoldTick t={q} dk={dk} onDone={onStamp} size={46} face={<Seal size={46} on={done} dark={dark} n={getReps(q, dk)} of={isWeekly(q) ? 1 : targetOf(q)}/>}/></div>
    </div>
  );
}
// Changing how many times a day never wipes a seal already earned.
function keepSeals(q, f, today) {
  const need = isWeekly(f) ? 1 : targetOf(f), c = { ...(q.completions || {}) };
  for (const k in c) if (k !== today && Number(c[k]) > 0) { if (questDone(q, k)) c[k] = Math.max(Number(c[k]), need); else if (Number(c[k]) >= need) delete c[k]; }
  return c;
}
function QuestEditor({ q, onSave, onDelete, onClose }) {
  const [f, setF] = useState(() => q ? { ...q } : { name: "", freq: "daily", days: [0, 1, 2, 3, 4, 5, 6], weeklyTarget: 2, targetReps: 1 });
  const [sure, setSure] = useState(false), weekly = f.freq === "weekly", set = (k, v) => setF(x => ({ ...x, [k]: v })), ok = f.name.trim() && (weekly || (f.days || []).length);
  return (
    <Sheet title={q ? "Edit side quest" : "New side quest"} onClose={onClose}>
      <Row label="Name"><input value={f.name} onChange={e => set("name", e.target.value)} placeholder="Water the plants" autoFocus={!q} style={{ width: "100%", boxSizing: "border-box", background: "transparent", border: "none", outline: "none", color: SOLID, fontFamily: DISPLAY, fontSize: 26, fontWeight: 600, padding: 0, caretColor: ACCENT }}/></Row>
      <Row label="How often">
        <div style={{ display: "flex", background: "rgba(243,234,216,0.07)", borderRadius: 999, padding: 3, marginBottom: 16 }}>
          {[["daily", "Set days"], ["weekly", "X a week"]].map(([k, l]) => <button key={k} onClick={() => set("freq", k)} style={{ flex: 1, border: "none", borderRadius: 999, padding: "10px 0", cursor: "pointer", fontFamily: MONO, fontSize: 12.5, fontWeight: 500, background: f.freq === k ? PAPER : "transparent", color: f.freq === k ? BG : DIM }}>{l}</button>)}
        </div>
        {weekly ? <Stepper label="Times a week" value={f.weeklyTarget || 2} min={1} max={7} onChange={v => set("weeklyTarget", v)}/> : <DayCircles days={f.days || []} onChange={v => set("days", v)}/>}
        {!weekly && <Stepper label="Times that day" value={f.targetReps || 1} min={1} max={20} onChange={v => set("targetReps", v)}/>}
      </Row>
      <button disabled={!ok} onClick={() => ok && onSave({ ...f, name: f.name.trim() })} style={{ ...BTN.solid, width: "100%", marginTop: 20, opacity: ok ? 1 : 0.4 }}>{q ? "Save" : "Add it"}</button>
      {q && <button onClick={() => setSure(true)} style={{ ...BTN.quiet, width: "100%", marginTop: 10, color: BAD }}>Remove it</button>}
      {sure && <Confirm title="Remove this?" yes="Remove" body={`"${q.name}" and its calendar will be gone for good.`} onYes={() => onDelete(q.id)} onNo={() => setSure(false)}/>}
    </Sheet>
  );
}
// one note, taken off the board to look at: its calendar, with a seal on every day it was done
function QuestPage({ q, today, onFlip, onTap, onMove, onEdit, onClose }) {
  const [month, setMonth] = useState(today.slice(0, 7)), [y, m] = month.split("-").map(Number), lead = (dayOfWeek(`${month}-01`) + 6) % 7, count = new Date(y, m, 0).getDate();
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`); };
  const cells = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${pad2(i + 1)}`)], done = questDone(q, today), inMonth = cells.filter(d => d && questDone(q, d)).length;
  const Num = ({ n, l }) => <div style={{ flex: 1, textAlign: "center" }}><div style={{ fontFamily: DISPLAY, fontSize: 28, fontWeight: 600, lineHeight: 1 }}>{n}</div><div style={{ fontFamily: MONO, fontSize: 10.5, fontWeight: 500, color: INK_SOFT, marginTop: 5 }}>{l}</div></div>;
  const nav = { width: 44, height: 40, background: "none", border: "none", color: INKED, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 73, background: "rgba(12,9,8,0.66)", display: "flex", alignItems: "center", justifyContent: "center", padding: "calc(env(safe-area-inset-top, 0px) + 16px) 20px calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
      <div onClick={e => e.stopPropagation()} style={{ position: "relative", width: "100%", maxWidth: 380, maxHeight: "100%", overflowY: "auto", background: "linear-gradient(170deg,#f5ecd8,#e9dcbf)", color: INKED, borderRadius: 4, padding: "26px 20px 20px", boxSizing: "border-box", boxShadow: "0 18px 40px rgba(0,0,0,0.5)", animation: "vpop .2s ease-out" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontFamily: DISPLAY, fontSize: 28, fontWeight: 600, lineHeight: 1.05, overflowWrap: "anywhere" }}>{q.name}</div>
            <div style={{ fontFamily: MONO, fontSize: 12, fontWeight: 500, color: INK_SOFT, marginTop: 8 }}>{questOften(q)}</div></div>
          <button onClick={onClose} aria-label="Close note" style={{ ...nav, margin: "-10px -12px 0 0" }}><Icon name="close" size={22}/></button>
        </div>
        <div style={{ display: "flex", margin: "20px 0 12px", padding: "14px 0", borderTop: "1px solid rgba(90,60,38,0.22)", borderBottom: "1px solid rgba(90,60,38,0.22)" }}><Num n={[0, 1, 2, 3, 4, 5, 6].filter(i => questDone(q, addDays(weekStart(today), i))).length} l="This week"/><Num n={inMonth} l={MONTHS[m - 1].slice(0, 3)}/><Num n={questTotal(q)} l="All time"/></div>
        <div style={{ display: "flex", alignItems: "center" }}><button onClick={() => shift(-1)} aria-label="Previous month" style={nav}><Icon name="back" size={18}/></button><div style={{ flex: 1, textAlign: "center", fontFamily: DISPLAY, fontSize: 17, fontWeight: 600 }}>{MONTHS[m - 1]} {y}</div><button onClick={() => shift(1)} aria-label="Next month" style={nav}><Icon name="next" size={18}/></button></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3, marginTop: 4 }}>
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <div key={"h" + i} style={{ textAlign: "center", fontFamily: MONO, fontSize: 11.5, fontWeight: 500, color: INK_SOFT, paddingBottom: 3 }}>{d}</div>)}
          {cells.map((d, i) => { if (!d) return <div key={i}/>; const on = questDone(q, d), later = d > today, due = questDue(q, d); return (
            <button key={d} disabled={later} onClick={() => { haptic(10); onFlip(d); }} aria-label={`${prettyDay(d)}${on ? ", done" : ""}`} style={{ position: "relative", aspectRatio: "1 / 1", padding: 0, border: d === today ? `2px solid ${LACQUER}` : "none", borderRadius: "50%", background: "none", cursor: later ? "default" : "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: later ? "rgba(51,37,27,0.38)" : INKED, fontFamily: MONO, fontSize: 14, fontWeight: 500 }}>
              {on ? <div style={{ position: "absolute", inset: 2 }}><Seal size="100%" on/></div> : <>{Number(d.slice(8))}{due && d >= today && <span style={{ position: "absolute", bottom: 4, width: 4, height: 4, borderRadius: 2, background: LACQUER }}/>}</>}
            </button>); })}
        </div>
        <div style={{ textAlign: "center", fontFamily: FONT, fontSize: 12, fontWeight: 600, color: INK_SOFT, marginTop: 10 }}>Tap a day to add or remove its seal.</div>
        <div style={{ display: "flex", gap: 10, marginTop: 16 }}><button onClick={onEdit} style={{ ...BTN.quiet, flex: 1, color: INKED, border: "1.5px solid rgba(90,60,38,0.45)", padding: "14px 0" }}>Edit</button><button onClick={() => { haptic(18); onTap(); }} style={{ ...BTN.solid, flex: 2, background: done ? "rgba(90,60,38,0.18)" : LACQUER, color: done ? INKED : "#f8ecd4" }}>{done ? "Undo today" : !isWeekly(q) && targetOf(q) > 1 ? `Count one (${getReps(q, today)} of ${targetOf(q)})` : "Done today"}</button></div>
        <button onClick={onMove} style={{ width: "100%", marginTop: 6, padding: "13px 0 4px", background: "none", border: "none", color: INK_SOFT, fontFamily: FONT, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>Move to a house</button>
      </div>
    </div>
  );
}
// the wooden rod a scroll hangs from, and rolls up on
const Rod = () => (
  <svg viewBox="0 0 360 20" width="100%" style={{ display: "block", position: "relative", zIndex: 2, filter: "drop-shadow(0 4px 4px rgba(6,8,18,0.4))" }} aria-hidden="true">
    <rect x="8" y="4" width="344" height="12" rx="6" fill="#3a251b"/><rect x="8" y="5.4" width="344" height="3" rx="1.5" fill="#6b4833"/>{[0, 346].map(x => <rect key={x} x={x} y="1" width="14" height="18" rx="4" fill="#d8a848"/>)}{[0, 346].map(x => <rect key={x} x={x} y="3" width="14" height="4" rx="2" fill="#f0cf82"/>)}
  </svg>
);
function BoardSheet({ data, today, update, onClose, look = "scroll" }) {
  const [open, setOpen] = useState(null), [edit, setEdit] = useState(undefined), [move, setMove] = useState(null), all = questsOf(data), q = open && all.find(x => x.id === open);
  const due = all.filter(x => questDue(x, today)), week = all.filter(isWeekly), rest = all.filter(x => !isWeekly(x) && !questDue(x, today)), left = questsLeft(data, today);
  const save = (f) => { setQuests(update, qs => f.id ? qs.map(x => x.id === f.id ? { ...x, ...f, completions: keepSeals(x, f, today) } : x) : [...qs, { ...f, id: uid("q"), completions: {}, startDate: today, createdAt: new Date().toISOString() }]); setEdit(undefined); };
  const groups = [["Today", due], ["Any day this week", week], ["Coming up", rest]].filter(g => g[1].length);
  const row = (x, p) => <QuestRow key={x.id} q={x} dk={today} onOpen={() => setOpen(x.id)} onStamp={() => tapQuest(update, x.id, today)} {...p}/>;
  const none = "Add things you'd like to do now and then. Skipping one never costs you anything.", line = "1px solid rgba(90,60,38,0.16)";
  const add = (st) => <button onClick={() => setEdit(null)} style={{ width: "100%", padding: "15px 0", borderRadius: 12, fontFamily: FONT, fontSize: 15, fontWeight: 600, cursor: "pointer", ...st }}>Add a quest</button>;
  const paper = { background: "linear-gradient(180deg,#f6eedc,#efe4cc)" };
  const body = look === "scroll" ? (
    <div style={{ position: "relative", margin: "18px 6px 0" }}>
      <svg viewBox="0 0 360 40" width="100%" style={{ display: "block", marginBottom: -4 }} aria-hidden="true"><path d="M120 36 L180 6 L240 36" fill="none" stroke={LACQUER} strokeWidth="2.4"/><circle cx="180" cy="6" r="4.4" fill="#d8a848"/></svg>
      <Rod/>
      <div style={{ margin: "-3px 13px", padding: "20px 13px", background: "repeating-linear-gradient(45deg, rgba(216,168,72,0.16) 0 1.5px, transparent 1.5px 11px), repeating-linear-gradient(-45deg, rgba(216,168,72,0.16) 0 1.5px, transparent 1.5px 11px), #2f4668", boxShadow: "0 18px 34px rgba(6,8,18,0.45)" }}>
        <div style={{ ...paper, padding: "22px 17px 20px", boxShadow: "0 0 0 2px #c9a04c" }}>
          {groups.map(([t, l], k) => <div key={t} style={{ marginBottom: 22 }}><div style={{ fontFamily: DISPLAY, fontSize: 14.5, fontWeight: 600, color: LACQUER, paddingBottom: 9, borderBottom: line }}>{t}</div>{l.map(x => <div key={x.id} style={{ padding: "15px 0", borderBottom: line }}>{row(x, { dots: k < 2 })}</div>)}</div>)}
          {!all.length && <div style={{ ...T.body, color: INK_SOFT, textAlign: "center", padding: "36px 8px 40px" }}>{none}</div>}
          {add({ background: "transparent", border: "1.4px solid rgba(90,60,38,0.35)", color: INKED })}
        </div>
      </div>
      <Rod/>
    </div>
  ) : look === "cards" ? (
    <div style={{ padding: "10px 6px 0" }}>
      {groups.map(([t, l], k) => <div key={t} style={{ marginBottom: 24 }}><div style={{ fontFamily: DISPLAY, fontSize: 15.5, fontWeight: 600, color: "rgba(243,234,216,0.8)", margin: "0 4px 10px" }}>{t}</div>
        <div style={{ display: "grid", gap: 10 }}>{l.map(x => <div key={x.id} style={{ ...paper, borderRadius: 16, padding: "15px 14px 15px 17px", boxShadow: "0 5px 14px rgba(6,8,18,0.28)", opacity: k === 2 ? 0.82 : 1 }}>{row(x, { dots: k < 2 })}</div>)}</div></div>)}
      {!all.length && <div style={{ ...T.body, textAlign: "center", padding: "60px 20px" }}>{none}</div>}
      {add({ background: "rgba(243,234,216,0.07)", border: "1px solid rgba(243,234,216,0.2)", color: SOLID })}
    </div>
  ) : (
    <div style={{ margin: "12px 4px 0", padding: 7, borderRadius: 5, background: "#2b1d18", boxShadow: "0 0 60px rgba(255,190,100,0.22), 0 16px 30px rgba(6,8,18,0.5)" }}>
      {groups.map(([t, l], k) => <div key={t}><div style={{ fontFamily: DISPLAY, fontSize: 14.5, fontWeight: 600, color: "#e9cf9c", padding: "11px 10px 10px" }}>{t}</div>
        <div style={{ display: "grid", gap: 5 }}>{l.map(x => <div key={x.id} style={{ padding: "16px 14px", background: "linear-gradient(rgba(67,42,28,0.16),rgba(67,42,28,0.16)) 33.3% 0/2px 100% no-repeat, linear-gradient(rgba(67,42,28,0.16),rgba(67,42,28,0.16)) 66.6% 0/2px 100% no-repeat, radial-gradient(120% 160% at 50% 50%, #fff0cd, #f0d9a6)", boxShadow: "inset 0 0 14px rgba(120,70,20,0.28)" }}>{row(x, { dots: k < 2 })}</div>)}</div></div>)}
      {!all.length && <div style={{ ...T.body, textAlign: "center", padding: "50px 20px" }}>{none}</div>}
      <div style={{ paddingTop: 9 }}>{add({ background: "transparent", border: "1px solid rgba(233,207,156,0.4)", color: "#e9cf9c", borderRadius: 4 })}</div>
    </div>
  );
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 70, background: `radial-gradient(90% 40% at 50% 22%, rgba(238,180,95,0.13), transparent 70%), ${BG}`, overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", paddingTop: "env(safe-area-inset-top, 0px)" }}>
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "8px 12px calc(env(safe-area-inset-bottom, 0px) + 30px)" }}>
        <div style={{ display: "flex", alignItems: "center", padding: "4px 0 4px 8px" }}>
          <div style={{ flex: 1 }}><div style={{ ...T.h1, fontSize: 28 }}>Side quests</div><div style={{ ...T.body, marginTop: 4 }}>{left ? `${left} for today` : all.length ? "Nothing left for today" : "Do them if you like"}</div></div>
          <button onClick={onClose} aria-label="Close" style={{ width: 48, height: 48, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="close" size={22}/></button>
        </div>
        {body}
      </div>
      {q && <QuestPage q={q} today={today} onFlip={(d) => flipQuest(update, q.id, d)} onTap={() => tapQuest(update, q.id, today)} onMove={() => setMove(q.id)} onEdit={() => setEdit(q)} onClose={() => setOpen(null)}/>}
      {q && move === q.id && <div style={{ position: "relative", zIndex: 74 }}><ToHouse q={q} data={data} update={update} onDone={() => { setMove(null); setOpen(null); }} onClose={() => setMove(null)}/></div>}
      {edit !== undefined && <div style={{ position: "relative", zIndex: 74 }}><QuestEditor q={edit} onSave={save} onDelete={(id) => { setQuests(update, qs => qs.filter(x => x.id !== id)); setEdit(undefined); setOpen(null); }} onClose={() => setEdit(undefined)}/></div>}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//  THE VILLAGE
// ═══════════════════════════════════════════════════════════════════════════
// What a building will do tonight, given what you've done today so far.
function tonightOf(data, id, dk, lv) {
  const b = buildingById(id);
  if (!b.need) return null;
  const built = data.tasks.some(t => (!t.archived || onBoard(t)) && t.home === id);
  if (!built) return { state: "empty", text: "Not built yet. Give it a habit to build it." };
  const o = openness(data, id, dk);
  if (o === null) return { state: "rest", text: `Day off: no habits due here today, so ${needName(b.need)} won't drop tonight.` };
  const net = barChange(lv, o);
  const pct = Math.round(o * 100);
  const nm = needName(b.need);
  const sign = (x) => x > 0 ? `+${x}` : x < 0 ? `−${-x}` : "±0";
  if (o <= 0) return { state: "closed", net, text: `Nothing done here yet today. Right now every villager's ${nm} goes ${sign(net)} tonight. Do all its habits and it's ${sign(barChange(lv, 1))}.` };
  return { state: o >= 1 ? "open" : net >= 0 ? "half" : "closed", net,
    text: o >= 1 ? `All done. Tonight every villager's ${nm} goes ${sign(net)}.`
      : `${pct}% done (by XP). Tonight every villager's ${nm} goes ${sign(net)}. Do all of it and it's ${sign(barChange(lv, 1))}.` };
}
const needName = (id) => (NEEDS.find(n => n.id === id) || { name: id }).name;
const STATE_COLOR = { open: GOOD, half: ACCENT, closed: BAD, rest: FAINT, empty: FAINT };
// How many of a building's habits are still to do today.
function leftToday(data, id, dk) {
  return data.tasks.filter(t => !t.archived && t.home === id && !t.vice && !isWeekly(t) && isDueOn(t, dk) && !isDoneOn(t, dk)).length;
}
const glass = { background: "var(--v-glass, rgba(20,25,46,0.7))", backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
  border: "1px solid rgba(243,234,216,0.12)" };

function VillageScreen({ data, sim, today, onTap, onEdit, onNew, onOpen, onSettings, onHelp, onReport, onVillager, onSick, status, update }) {
  const pause = activePause(data, today);
  const isNew = data.town.founded === today;
  const [needOpen, setNeedOpen] = useState(null);
  const [letter, setLetter] = useState(null);
  const [mode, setMode] = useState(null);         // placing or editing decorations
  const [shop, setShop] = useState(false);
  const [sell, setSell] = useState(null);
  const coins = coinsOf(data, sim.ledger);
  const place = (c, r) => {
    const item = mode && mode.item;
    if (!item) return;
    update(d => ({ ...d, town: { ...d.town, decor: [...decorOf(d), { id: uid("d"), kind: item, c, r }] } }));
    haptic(14); setMode(null);
  };
  const [info, setInfo] = useState(false);
  const [preview, setPreview] = useState(false);
  const [old, setOld] = useState(OLD_LOOK);
  const Map = old && !mode ? OldVillageCanvas : VillageCanvas, tall = "max(420px, calc(100dvh - 150px - env(safe-area-inset-top, 0px)))";
  const flipSky = () => update(d => ({ ...d, settings: { ...d.settings, sky: skyOf(d) === "day" ? "night" : "day" } }));
  return (
    <div style={{ padding: "0 16px 30px" }}>
      {/* THE MAP, edge to edge, with the numbers floating on it */}
      <div style={{ margin: "0 -16px", position: "relative" }}>
        {preview ? <div style={{ height: tall, background: LAND[SKY] }}/> : <Map data={data} sim={sim} dk={today} onOpen={onOpen} onVillager={onVillager} update={update}
          mode={mode} onPlace={place} onPickDecor={setSell} height={tall}/>}
        <div style={{ position: "absolute", top: 12, left: 12, right: 12, display: "flex", alignItems: "flex-start", gap: 8, pointerEvents: "none" }}>
          <div onClick={() => setInfo(true)} style={{ ...glass, borderRadius: 16, padding: "8px 12px 9px", pointerEvents: "auto", flexShrink: 0, cursor: "pointer" }}>
            <div style={{ ...T.label, fontSize: 11.5 }}>Your village ›</div>
            <div style={{ ...T.h2, fontSize: 19, marginTop: 2, color: needColor(sim.happy), whiteSpace: "nowrap" }}>{moodWord(sim.happy)}</div>
          </div>
          <div style={{ flex: 1 }}/>
          <div style={{ ...glass, borderRadius: 999, padding: "0 4px 0 12px", height: 44, display: "flex", alignItems: "center", gap: 2, pointerEvents: "auto", flexShrink: 0 }}>
            <SaveDot status={status} compact/>
            <button onClick={() => setShop(true)} aria-label="Shop" style={{ height: 40, marginLeft: 6, padding: "0 6px", background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>
              <Icon name="bag" size={20}/><span style={{ ...T.label, color: ACCENT, fontSize: 12 }}>{coins}</span>
            </button>
            <button onClick={onReport} aria-label="Last night's summary" style={{ width: 40, height: 40, marginLeft: 6, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="news" size={21}/>
            </button>
            <button onClick={onHelp} aria-label="How it works" style={{ width: 40, height: 40, background: "transparent", border: "none", color: ACCENT, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="bulb" size={21}/>
            </button>
            <button onClick={onSettings} aria-label="Settings" style={{ width: 40, height: 40, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name="settings" size={21}/>
            </button>
          </div>
        </div>
        {!mode && (
          <div style={{ position: "absolute", top: 64, right: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            {[!old && [skyOf(data) === "day" ? "moon" : "sun", skyOf(data) === "day" ? "Switch to night" : "Switch to day", flipSky],
              ["eye", "Preview every level", () => setPreview(true)],
              ["swap", old ? "Switch to the new map" : "Switch to the old map", () => { OLD_LOOK = !old; setOld(!old); }]].filter(Boolean).map(([icon, name, go]) => (
              <button key={icon} onClick={() => { haptic(8); go(); }} aria-label={name}
                style={{ width: 44, height: 44, borderRadius: 22, ...glass, color: ACCENT, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Icon name={icon} size={21}/>
              </button>
            ))}
          </div>
        )}
        {old && !mode && <div style={{ position: "absolute", top: 78, left: 12, ...glass, borderRadius: 999, padding: "6px 11px", ...T.label, fontSize: 11.5, color: ACCENT }}>Old map</div>}
        <div style={{ position: "absolute", left: 12, right: 12, bottom: 12, ...glass, borderRadius: 18, display: "flex" }}>
          <HudStat label="Happiness" value={sim.happy} color={needColor(sim.happy)} bar={sim.happy} onClick={() => setInfo(true)}/>
          <div style={{ width: 1, background: HAIR, margin: "10px 0" }}/>
          <HudStat label="Villagers" value={`${sim.pop}/${sim.homes}`} note={sim.homes >= 10 ? "" : sim.pop >= sim.homes ? "full" : "homes"} onClick={() => onOpen("hall")}/>
          <div style={{ width: 1, background: HAIR, margin: "10px 0" }}/>
          <HudStat label="Sick" value={sim.sick} color={sim.sick ? BAD : SOLID} note="tap" onClick={onSick}/>
        </div>
        {mode && (
          <div style={{ position: "absolute", left: 12, right: 12, top: 66, ...glass, borderRadius: 16, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ ...T.body, fontSize: 13, color: SOLID, flex: 1 }}>
              {mode.kind === "place" ? <>Tap the grass to preview your <b>{shopItem(mode.item).name.toLowerCase()}</b>, then tap the same spot again to place it.</> : <>Tap a decoration to remove it. You get its coins back.</>}
            </div>
            <button onClick={() => setMode(null)} style={{ ...BTN.quiet, padding: "9px 14px", color: SOLID }}>{mode.kind === "place" ? "Cancel" : "Done"}</button>
          </div>
        )}
        {pause && (
          <div style={{ position: "absolute", left: "50%", top: 70, transform: "translateX(-50%)", ...glass, borderRadius: 999,
            padding: "7px 14px", display: "flex", alignItems: "center", gap: 6, color: "#8fa8e0", ...T.label, whiteSpace: "nowrap" }}>
            <Icon name="pause" size={14}/> Paused to {prettyDay(pause.to)}
          </div>
        )}
      </div>
      <div style={{ ...T.label, textAlign: "center", margin: "12px 0 4px", fontSize: 11.5 }}>Tap a building or a villager · drag · pinch</div>
      <Tip id="village" data={data} update={update}/>

      {isNew && (
        <div style={{ ...CARD, marginTop: 14 }}>
          <div style={T.h2}>Day one</div>
          <div style={{ ...T.body, marginTop: 6 }}>
            Three villagers just moved in. Every night at {fmtHour(dayStartOf(data))} the village settles up: each building raises or lowers every villager's bar, based on how much of its habits you did that day. Tap the light bulb for how it all works.
          </div>
        </div>
      )}

      <div style={{ ...T.label, margin: "22px 0 10px" }}>How the village is doing</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
        {NEEDS.map(n => {
          const built = sim.built.has(n.home);
          const v = sim.needAvg[n.id];
          return <NumTile key={n.id} label={n.name} labelColor={n.color} value={built ? v : "-"} color={built ? needColor(v) : FAINT} bar={built ? v : 0}
            sub={!built ? "Not built" : leftToday(data, n.home, today) ? `${leftToday(data, n.home, today)} to do` : "Nothing left"} onClick={() => setNeedOpen(n.id)}/>;
        })}
      </div>
      <button onClick={() => setNeedOpen("all")} style={{ ...BTN.ghost, width: "100%", marginTop: 10 }}>See every habit by meter</button>
      {needOpen && <MeterSheet data={data} sim={sim} start={needOpen} today={today} onTap={onTap} onEdit={onEdit} onNew={onNew}
        onOpen={(id) => { setNeedOpen(null); onOpen(id); }} onClose={() => setNeedOpen(null)}/>}
      {shop && <ShopSheet coins={coins} data={data} onClose={() => setShop(false)}
        onBuy={(item) => { setShop(false); setMode({ kind: "place", item }); }} onEdit={() => { setShop(false); setMode({ kind: "edit" }); }}/>}
      {sell && <Confirm title={`Remove the ${(shopItem(sell.kind) || { name: "item" }).name.toLowerCase()}?`} danger={false} yes="Remove"
        body={sell.free ? "It came with the village, so there are no coins to give back." : `You get your ${(shopItem(sell.kind) || { price: 0 }).price} coins back, so you can put it somewhere else.`}
        onYes={() => { update(d => ({ ...d, town: { ...d.town, decor: decorOf(d).filter(x => x.id !== sell.id) } })); setSell(null); }}
        onNo={() => setSell(null)}/>}

      <div style={{ ...T.label, margin: "24px 0 8px" }}>Villagers · tap one</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {sim.villagers.map((v, i) => {
          const low = NEEDS.filter(n => sim.built.has(n.home)).sort((a, b) => v.needs[a.id] - v.needs[b.id])[0];
          const job = keeperJob(data, v.id);
          return (
            <div key={v.id} onClick={() => onVillager(v.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0",
              borderBottom: i === sim.villagers.length - 1 ? "none" : `1px solid ${HAIR}`, cursor: "pointer" }}>
              <VillagerFace v={v} size={40}/>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontFamily: DISPLAY, fontSize: 18, fontWeight: 600, color: SOLID }}>
                  {v.name}{v.sick && <span style={{ ...T.label, color: BAD, marginLeft: 8 }}>sick</span>}
                </div>
                <div style={{ ...T.label, fontSize: 11, marginTop: 3 }}>
                  {job ? `Runs the ${buildingById(job).name} · ` : ""}{low && v.needs[low.id] < 50 ? `Needs ${low.name.toLowerCase()}` : "Doing fine"}
                </div>
              </div>
              <div style={T.big(22, needColor(v.happy))}>{v.happy}</div>
            </div>
          );
        })}
      </div>

      {sim.gone.length > 0 && (
        <>
          <div style={{ ...T.label, margin: "24px 0 8px" }}>Moved away · tap to read their note</div>
          <div style={{ ...CARD, padding: "4px 14px" }}>
            {[...sim.gone].reverse().map((g, i, arr) => (
              <div key={g.id + g.leftOn} onClick={() => setLetter(g)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0",
                borderBottom: i === arr.length - 1 ? "none" : `1px solid ${HAIR}`, cursor: "pointer", opacity: 0.75 }}>
                <VillagerFace v={{ ...g, sick: true }} size={36}/>
                <div style={{ flex: 1, fontFamily: DISPLAY, fontSize: 17, fontWeight: 600 }}>{g.name}</div>
                <div style={T.label}>left {prettyDay(g.leftOn)}</div>
              </div>
            ))}
          </div>
          <div style={{ ...T.label, fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>Get happiness back to 80 and they'll come home before any newcomers.</div>
        </>
      )}
      {letter && <Confirm title={`A note from ${letter.name}`} danger={false} yes="Close" onYes={() => setLetter(null)} onNo={() => setLetter(null)}
        body={<div style={{ background: "#efe6d2", borderRadius: 12, padding: 14, fontFamily: "Georgia, serif", fontSize: 15, lineHeight: 1.55, color: "#3a2f22", textAlign: "left" }}>{letter.letter}</div>}/>}

      {preview && <VillagePreview data={data} sim={sim} today={today} onSky={flipSky} onClose={() => { setPreview(false); setOld(OLD_LOOK); }}/>}
      {info && <VillageInfo sim={sim} onClose={() => setInfo(false)} onVillager={(id) => { setInfo(false); onVillager(id); }}/>}
    </div>
  );
}
function HudStat({ label, value, color = SOLID, bar, note, onClick }) {
  return (
    <div onClick={onClick} style={{ flex: 1, padding: "10px 12px 11px", minWidth: 0, cursor: onClick ? "pointer" : "default" }}>
      <div style={{ ...T.label, fontSize: 11 }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
        <div style={T.big(26, color)}>{value}</div>
        {note && <div style={{ ...T.label, fontSize: 10.5 }}>{note}</div>}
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
function SaveDot({ status, compact }) {
  const map = { ok: [GOOD, "Saved"], saving: [ACCENT, "Saving"], synced: [GOOD, "Synced"], failed: [BAD, "Not saved"] };
  const [c, t] = map[status] || map.ok;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ width: 7, height: 7, borderRadius: 4, background: c }}/>
      {(!compact || status !== "ok") && <span style={{ ...T.small, color: status === "failed" ? BAD : FAINT }}>{t}</span>}
    </div>
  );
}
const fmtHour = (h) => h === 0 ? "midnight" : `${h}am`;
const keeperJob = (data, vid) => {
  const k = data.town.keepers || {};
  return Object.keys(k).find(b => k[b] && k[b].id === vid) || null;
};

// ── ONE BUILDING ───────────────────────────────────────────────────────────
function BuildingSheet({ data, sim, id, dk, onClose, onTap, onEdit, onNew }) {
  const b = buildingById(id);
  const isHall = id === "hall";
  const xp = isHall ? sim.ledger.total : sim.ledger.xp[id];
  const bd = band(xp, isHall ? HALL_XP : BUILD_XP);
  const [peek, setPeek] = useState(null);
  const tn = tonightOf(data, id, dk, bd.lv);
  const last = sim.nights.find(n => n.dk === addDays(dk, -1) && n.shops && n.shops[id]);
  const keeper = (data.town.keepers || {})[id];
  const kv = keeper && sim.villagers.find(v => v.id === keeper.id);
  const need = b.need ? NEEDS.find(n => n.id === b.need) : null;
  const shown = peek == null ? bd.lv : peek;
  const [more, setMore] = useState(isHall);
  return (
    <Sheet title={b.name} onClose={onClose} full>
      {!isHall && <>
        <div style={{ display: "flex", alignItems: "center", gap: 14, margin: "0 0 14px" }}>
          <BuildingArt id={id} lv={bd.lv} size={104}/>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ ...T.label, color: ACCENT }}>Level {bd.lv} · {LEVEL_NAMES[bd.lv]}</div>
            <div style={{ margin: "8px 0 6px" }}><Bar pct={bd.pct} color={b.color} h={7}/></div>
            <div style={{ ...T.label, fontSize: 11 }}>{bd.to == null ? "Fully built" : `${bd.need} XP to level ${bd.lv + 1}`}</div>
            {need && sim.built.has(id) && <div style={{ ...T.body, fontSize: 13, marginTop: 6 }}><NeedWord id={need.id}/> is at <b style={{ color: needColor(sim.needAvg[need.id]) }}>{sim.needAvg[need.id]}</b></div>}
          </div>
        </div>
        {tn && <div style={{ ...T.body, margin: "0 0 12px", color: STATE_COLOR[tn.state] }}>● {tn.text}</div>}
        <HabitsHere data={data} home={id} dk={dk} onTap={onTap} onEdit={onEdit} onNew={onNew}/>
        <button onClick={() => setMore(!more)} aria-expanded={more} style={{ ...BTN.quiet, width: "100%", margin: "22px 0 14px", color: SOLID }}>{more ? "Hide details" : `Levels, shopkeeper and how it works`}</button>
      </>}
      {more && <>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 4 }}>
        <div style={{ position: "relative" }}>
          <BuildingArt id={id} lv={shown} size={210}/>
          {shown > bd.lv && (
            <div style={{ position: "absolute", top: 8, right: 8, display: "flex", alignItems: "center", gap: 5, background: "rgba(15,14,12,0.8)",
              borderRadius: 999, padding: "6px 10px", color: ACCENT, ...T.label }}>
              <Icon name="lock" size={13}/> {(isHall ? HALL_XP : BUILD_XP)[shown]} XP
            </div>
          )}
        </div>
        <div style={{ ...T.label, marginTop: 4, color: shown > bd.lv ? FAINT : ACCENT }}>
          Level {shown} · {LEVEL_NAMES[shown]}{shown > bd.lv ? " · locked" : ""}
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
          {[0,1,2,3,4,5].map(l => (
            <button key={l} onClick={() => setPeek(l === bd.lv ? null : l)}
              style={{ width: 40, height: 40, borderRadius: 20, border: "none", cursor: "pointer", fontFamily: MONO, fontSize: 13.5, fontWeight: 500,
                background: shown === l ? PAPER : l === bd.lv ? "rgba(238,180,95,0.25)" : "rgba(243,234,216,0.07)",
                color: shown === l ? BG : l > bd.lv ? FAINT : SOLID, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {l > bd.lv ? <Icon name="lock" size={13}/> : l}
            </button>
          ))}
        </div>
      </div>

      {/* WHAT IT DOES, in words */}
      <div style={{ ...CARD, marginTop: 18 }}>
        <div style={T.label}>What it does</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 8 }}>
          {isHall
            ? <>The Town Hall decides how many villagers can live here. It doesn't hold habits of its own: it grows from the XP of <b>every</b> habit you do, in every building. More homes means more villagers, but every one of them needs looking after.</>
            : <>The {b.name} looks after every villager's <NeedWord id={need.id}/> bar (0 to 100 points). Each night it drops <b style={{ color: BAD }}>{DECAY} points</b>, and the {b.name} adds up to <b style={{ color: GOOD }}>{GAIN[bd.lv]} points</b> back, depending on how much of its habits you did. Do them all and the bar goes <b style={{ color: GOOD }}>+{GAIN[bd.lv] - DECAY}</b>. Do half and it holds about steady. Do none and it's <b style={{ color: BAD }}>−{DECAY}</b>.</>}
        </div>
        <div style={{ ...T.body, marginTop: 8 }}>{b.blurb}</div>
      </div>

      <div style={{ ...CARD, marginTop: 10 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <div style={T.h2}>Level {bd.lv}{bd.to == null ? " · max" : ""}</div>
          <div style={T.label}>{xp} XP</div>
        </div>
        <div style={{ margin: "10px 0 8px" }}><Bar pct={bd.pct} color={b.color} h={8}/></div>
        <div style={T.label}>{bd.to == null ? "Fully built." : `${bd.need} XP to level ${bd.lv + 1}`} · missed habits take XP back</div>
      </div>

      {/* EVERY LEVEL, side by side */}
      <div style={{ ...T.label, margin: "20px 0 8px" }}>Every level</div>
      <div style={{ ...CARD, padding: "6px 14px" }}>
        {[0,1,2,3,4,5].map(l => (
          <div key={l} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0",
            borderBottom: l === 5 ? "none" : `1px solid ${HAIR}`, opacity: l > bd.lv ? 0.55 : 1 }}>
            <div style={{ width: 28, height: 28, borderRadius: 14, background: l === bd.lv ? ACCENT : "rgba(243,234,216,0.08)",
              color: l === bd.lv ? BG : SOLID, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: MONO, fontSize: 13.5, fontWeight: 500 }}>{l}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 15, fontWeight: 600 }}>{LEVEL_NAMES[l]}</div>
              <div style={{ ...T.label, fontSize: 11, marginTop: 2 }}>{(isHall ? HALL_XP : BUILD_XP)[l]} XP</div>
            </div>
            <div style={{ textAlign: "right", ...T.body, fontSize: 13, color: SOLID }}>
              {isHall ? `${HOMES[l]} homes` : `all done: +${GAIN[l] - DECAY} a night`}
            </div>
          </div>
        ))}
      </div>

      {!isHall && last && last.shops[id] && (
        <>
          <div style={{ ...T.label, margin: "20px 0 8px" }}>Last night ({prettyDay(last.dk)})</div>
          <div style={CARD}>
            <div style={T.body}>{shopLine(last.shops[id], need.name)}</div>
          </div>
        </>
      )}

      {!isHall && (
        <>
          <div style={{ ...T.label, margin: "20px 0 8px" }}>Shopkeeper</div>
          <div style={{ ...CARD, display: "flex", alignItems: "center", gap: 12 }}>
            {kv ? <>
              <VillagerFace v={kv} size={40}/>
              <div style={{ flex: 1, ...T.body }}><b style={{ color: SOLID }}>{kv.name}</b> runs it. Finish its habits and {kv.name} gets <b style={{ color: GOOD }}>+{KEEPER_BONUS}</b> happiness the next day; skip them and it's <b style={{ color: BAD }}>−{KEEPER_BONUS}</b>.</div>
            </> : <div style={{ ...T.body, flex: 1 }}>Nobody runs it yet. Tap a villager on the Village page to give them the job.</div>}
          </div>
        </>
      )}

      </>}
    </Sheet>
  );
}

// ── ONE VILLAGER ───────────────────────────────────────────────────────────
function VillagerSheet({ data, sim, id, today, update, onClose }) {
  const v = sim.villagers.find(x => x.id === id);
  const [needOpen, setNeedOpen] = useState(null);
  if (!v) return null;
  const job = keeperJob(data, v.id);
  const setJob = (bid) => update(d => {
    const k = { ...(d.town.keepers || {}) };
    Object.keys(k).forEach(b => { if (k[b] && k[b].id === v.id) delete k[b]; });
    if (bid) k[bid] = { id: v.id, from: today };
    return { ...d, town: { ...d.town, keepers: k } };
  });
  const log = [...(v.log || [])].reverse();
  return (
    <Sheet title={v.name} onClose={onClose} full>
      <div style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 6 }}>
        <div style={{ width: 110, height: 128, borderRadius: 24, background: "linear-gradient(#46566f 0%, #66756a 62%, #7d8f5e 63%, #6b7d50 100%)", display: "flex",
          alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0, filter: v.sick ? "saturate(0.35) brightness(0.85)" : "none" }}>
          <img src={facePic(lookOf(v), 124, true)} alt="" width={124} height={124} style={{ display: "block", flexShrink: 0 }}/>
        </div>
        <div style={{ flex: 1 }}>
          <div style={T.label}>Happiness</div>
          <div style={T.big(48, needColor(v.happy))}>{v.happy}</div>
          <div style={{ ...T.label, marginTop: 6, color: v.sick ? BAD : FAINT }}>
            {v.sick ? "Sick" : moodWord(v.happy)} · here since {prettyDay(v.since)}
          </div>
        </div>
      </div>

      <div style={{ ...CARD, marginTop: 16 }}>
        <div style={{ fontFamily: DISPLAY, fontSize: 19, fontWeight: 600, color: ACCENT }}>The {v.trait}</div>
        <div style={{ ...T.body, marginTop: 4 }}>{v.name} {["fit", "learning"].includes(v.fav) ? "is " : ""}{v.about}. <NeedWord id={v.fav}/> counts <b style={{ color: SOLID }}>double</b> in their happiness.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 10, ...T.label, fontSize: 11.5 }}>
          <span>Birthday {monthDay(v.birthday)}</span>
          <span>Friends: {(v.friends || []).length ? v.friends.map(id => (sim.villagers.find(x => x.id === id) || {}).name).filter(Boolean).join(", ") : "none yet"}</span>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 12 }}>
        {NEEDS.map(n => {
          const built = sim.built.has(n.home);
          const val = Math.round(v.needs[n.id]);
          return <NumTile key={n.id} label={n.id === v.fav ? `${n.name} ★` : n.name} labelColor={n.color} value={built ? val : "-"} color={built ? needColor(val) : FAINT} bar={built ? val : 0} sub={built ? (n.id === v.fav ? "favourite · tap" : "tap") : "not built"} onClick={() => setNeedOpen(n.id)}/>;
        })}
      </div>
      {needOpen && <NeedInfo data={data} sim={sim} id={needOpen} who={v.name} value={Math.round(v.needs[needOpen])} onClose={() => setNeedOpen(null)}/>}
      <div style={{ ...T.label, fontSize: 11, marginTop: 10, lineHeight: 1.7 }}>
        Happiness = the average of the built bars (★ counts double){v.sick ? `. Sick: every bar loses ${SICK_DRAIN} extra a night` : ""}{v.pride ? `, ${v.pride > 0 ? "+" : "−"}${Math.abs(v.pride)} from their shop` : ""}{v.friendBonus ? `, +${v.friendBonus} from friends` : ""}{v.bdayBonus ? `, +${v.bdayBonus} birthday` : ""}.
      </div>

      <div style={{ ...T.label, margin: "22px 0 10px" }}>Job</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button onClick={() => setJob(null)} style={BTN.chip(!job, PAPER)}>None</button>
        {BUILDINGS.filter(b => b.need).map(b => {
          const taken = (data.town.keepers || {})[b.id];
          const other = taken && taken.id !== v.id ? sim.villagers.find(x => x.id === taken.id) : null;
          return <button key={b.id} onClick={() => setJob(b.id)} style={BTN.chip(job === b.id, b.color)}>{b.name}{other ? ` (${other.name})` : ""}</button>;
        })}
      </div>
      <div style={{ ...T.body, fontSize: 13, marginTop: 10 }}>Give {v.name} a building to run. Finish that building's habits and {v.name} is proud the next day (<b style={{ color: GOOD }}>+{KEEPER_BONUS}</b> happiness). Skip them and {v.name} is upset (<b style={{ color: BAD }}>−{KEEPER_BONUS}</b>). Each building has one keeper.</div>

      <div style={{ ...T.label, margin: "22px 0 8px" }}>Diary</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {log.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>Nothing yet. Check back after a night.</div>}
        {log.map((e, i) => (
          <div key={e.dk} style={{ padding: "10px 0", borderBottom: i === log.length - 1 ? "none" : `1px solid ${HAIR}` }}>
            <div style={{ ...T.label, color: SOLID }}>{prettyDay(e.dk)}</div>
            {e.items.length === 0 && <div style={{ ...T.body, fontSize: 13, marginTop: 4 }}>A quiet night. No bars changed.</div>}
            {e.items.map((x, j) => <div key={j} style={{ ...T.body, fontSize: 13, marginTop: 4 }}>{x}</div>)}
          </div>
        ))}
      </div>
    </Sheet>
  );
}

// A need's name in its own colour, so you always know which bar it is.
function NeedWord({ id }) {
  const n = NEEDS.find(x => x.id === id) || NEEDS[0];
  return <b style={{ color: n.color, fontWeight: 750 }}>{n.name}</b>;
}
function BWord({ id }) {
  const b = buildingById(id);
  return <b style={{ color: b.color, fontWeight: 750 }}>{b.name}</b>;
}
// Tap a need box: what it means and how to raise it.
function NeedInfo({ data, sim, id, value, who, onClose }) {
  const n = NEEDS.find(x => x.id === id);
  const b = buildingById(n.home);
  const lv = sim.ledger.levels[b.id];
  const built = sim.built.has(b.id);
  return (
    <Confirm title={`${n.name} · ${value}/100`} danger={false} yes="Got it" onYes={onClose} onNo={onClose}
      body={<div style={{ textAlign: "left" }}>
        <div style={{ ...T.body, color: SOLID }}>{who ? `${who}'s` : "Your villagers'"} <NeedWord id={id}/> bar. 100 means {n.full}, 0 means {n.empty}.</div>
        {n.about && <div style={{ ...T.body, marginTop: 8 }}>{n.about}</div>}
        <div style={{ ...T.body, marginTop: 10 }}>{built
          ? <>Each night your <BWord id={b.id}/> habits decide it, for every villager at once. At level {lv}: all done <b style={{ color: GOOD }}>+{GAIN[lv] - DECAY}</b>, half done about <b style={{ color: SOLID }}>0</b>, none done <b style={{ color: BAD }}>−{DECAY}</b>. Days with nothing due here: no change. Level the {b.name} up and every night counts for more.</>
          : <>You haven't built the <BWord id={b.id}/> yet, so this bar doesn't count. Add a habit to the {b.name} to start.</>}</div>
      </div>}/>
  );
}

// The habits in one building, ready to log: today's first, the rest below.
function HabitsHere({ data, home, dk, onTap, onEdit, onNew, slim }) {
  const all = data.tasks.filter(t => !t.archived && t.home === home);
  const now = all.filter(t => isWeekly(t) || isDueOn(t, dk)), later = all.filter(t => !now.includes(t));
  const count = now.filter(t => !t.vice && !isWeekly(t)), done = count.filter(t => isDoneOn(t, dk)).length;
  const rows = (list) => list.map((t, i) => <HabitRow key={t.id} t={t} dk={dk} last={i === list.length - 1} onTap={() => onTap(t.id)} onEdit={() => onEdit(t.id)}/>);
  return (
    <>
      <div style={{ ...CARD, padding: "12px 14px 4px" }}>
        <div style={{ display: "flex", alignItems: "baseline" }}>
          <div style={{ ...T.label, color: ACCENT, flex: 1 }}>Today</div>
          {count.length > 0 && <div style={{ ...T.label, color: done === count.length ? GOOD : DIM }}>{done === count.length ? "All done" : `${done} of ${count.length} done`}</div>}
        </div>
        {now.length ? rows(now) : <div style={{ ...T.body, padding: "10px 0 12px" }}>{all.length ? "Nothing to do here today." : "No habits here yet."}</div>}
      </div>
      {!slim && now.length > 0 && <div style={{ ...T.label, fontSize: 11, margin: "8px 4px 0" }}>Hold a circle to log it · tap a name to edit</div>}
      {later.length > 0 && <><div style={{ ...T.label, margin: "16px 0 6px" }}>Not today</div><div style={{ ...CARD, padding: "0 14px" }}>{rows(later)}</div></>}
      {(!slim || !all.length) && <button onClick={() => onNew(home)} style={{ ...BTN.ghost, width: "100%", marginTop: 12 }}>Add a habit here</button>}
    </>
  );
}

// One meter (or all six): what it is, where it stands, and the habits behind it.
function MeterSheet({ data, sim, start, today, onTap, onEdit, onNew, onOpen, onClose }) {
  const [pick, setPick] = useState(start);
  const n = NEEDS.find(x => x.id === pick);
  const head = (q) => {
    const built = sim.built.has(q.home), v = built ? sim.needAvg[q.id] : 0;
    return (
      <div style={{ margin: "0 0 10px" }}>
        <div style={{ display: "flex", alignItems: "baseline", marginBottom: 7 }}>
          <div style={{ ...T.h2, color: q.color, flex: 1 }}>{q.name}</div>
          <div style={T.big(24, built ? needColor(v) : FAINT)}>{built ? v : "–"}</div>
        </div>
        <Bar pct={v} color={needColor(v)} h={6}/>
      </div>
    );
  };
  const words = () => {
    const b = buildingById(n.home), lv = sim.ledger.levels[b.id], tn = sim.built.has(b.id) ? tonightOf(data, b.id, today, lv) : null;
    return (
      <>
        {tn && <div style={{ ...T.body, margin: "0 0 12px", color: STATE_COLOR[tn.state] }}>● {tn.text}</div>}
        <HabitsHere data={data} home={b.id} dk={today} onTap={onTap} onEdit={onEdit} onNew={onNew}/>
        <div style={{ ...T.label, margin: "22px 0 8px" }}>What this meter is</div>
        <div style={CARD}>
          <div style={{ ...T.body, color: SOLID }}>100 means {n.full}, 0 means {n.empty}.{n.about ? ` ${n.about}` : ""}</div>
          <div style={{ ...T.body, marginTop: 8 }}>{tn || sim.built.has(b.id)
            ? <>Your {b.name} habits move it every night, for every villager. At level {lv}: all done <b style={{ color: GOOD }}>+{GAIN[lv] - DECAY}</b>, half done about <b style={{ color: SOLID }}>0</b>, none done <b style={{ color: BAD }}>−{DECAY}</b>.</>
            : <>You haven't built the {b.name} yet, so this meter doesn't count. Add a habit above to build it.</>}</div>
        </div>
        <button onClick={() => onOpen(b.id)} style={{ ...BTN.ghost, width: "100%", marginTop: 12 }}>Open the {b.name}</button>
      </>
    );
  };
  return (
    <Sheet title="Meters" onClose={onClose} full>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 18 }}>
        {[{ id: "all", name: "All" }, ...NEEDS].map(q => <button key={q.id} onClick={() => setPick(q.id)} style={{ ...BTN.chip(pick === q.id), padding: "8px 12px" }}>{q.name}</button>)}
      </div>
      {!n && <div style={{ ...T.label, fontSize: 11, margin: "-6px 0 16px" }}>Hold a circle to log it · tap a name to edit</div>}
      {n ? <>{head(n)}{words()}</> : NEEDS.map(q => (
        <div key={q.id} style={{ marginBottom: 28 }}>{head(q)}<HabitsHere slim data={data} home={q.home} dk={today} onTap={onTap} onEdit={onEdit} onNew={onNew}/></div>
      ))}
    </Sheet>
  );
}

// A building's night, in one plain sentence.
function shopLine(x, needNm) {
  if (x.open == null) return `Day off. Nothing was due, so ${needNm} didn't change.`;
  const sign = x.net > 0 ? `+${x.net}` : x.net < 0 ? `−${-x.net}` : "±0";
  return `${x.nd} of ${x.n} habits done (${Math.round(x.open * 100)}% of the XP). Every villager's ${needNm} went ${sign}.`;
}

// ── WHO'S SICK ─────────────────────────────────────────────────────────────
const SICK_WORDS = ["1 in 2", "1 in 3", "about 1 in 5", "about 1 in 12"];
function SickOdds() {
  return (
    <div style={{ ...CARD, padding: "4px 14px", marginTop: 10 }}>
      {SICK_ODDS.map(([under, p], i) => (
        <div key={under} style={{ display: "flex", alignItems: "center", padding: "9px 0", borderBottom: i === SICK_ODDS.length - 1 ? "none" : `1px solid ${HAIR}`, ...T.body, fontSize: 13.5, color: SOLID }}>
          <div style={{ flex: 1 }}>Happiness under {under}</div>
          <b style={{ color: p >= 0.3 ? BAD : ACCENT }}>{Math.round(p * 100)}%</b>
          <span style={{ ...T.label, fontSize: 11, width: 86, textAlign: "right" }}>{SICK_WORDS[i]}</span>
        </div>
      ))}
    </div>
  );
}
function SickSheet({ data, sim, today, onClose, onVillager }) {
  const sick = sim.villagers.filter(v => v.sick);
  const shopsToday = {};
  for (const b of BUILDINGS) if (b.need && sim.built.has(b.id)) shopsToday[b.id] = dayWork(data, b.id, today);
  const share = wholeDay(shopsToday);
  const risk = sim.villagers.filter(v => !v.sick && sickChance(v.happy) > 0);
  return (
    <Sheet title="Sickness" onClose={onClose}>
      <div style={{ ...T.label, margin: "4px 0 8px" }}>Sick now</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {sick.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>Nobody. Everyone's well.</div>}
        {sick.map(v => (
          <div key={v.id} onClick={() => onVillager(v.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", cursor: "pointer" }}>
            <VillagerFace v={v} size={36}/>
            <div style={{ flex: 1 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 17, fontWeight: 600 }}>{v.name}</div>
              <div style={{ ...T.label, fontSize: 11 }}>{Math.round(recoverChance(v.happy, v.needs.healthy, sim.built.has("clinic"), share) * 100)}% chance to get better tonight, so far</div>
            </div>
            <div style={{ ...T.label, color: BAD }}>−{SICK_DRAIN} every bar</div>
          </div>
        ))}
      </div>
      <div style={{ ...T.label, margin: "20px 0 8px" }}>Could get sick tonight</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {risk.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>Nobody. Everyone's happiness is {SICK_ODDS[SICK_ODDS.length - 1][0]} or more.</div>}
        {risk.map(v => (
          <div key={v.id} onClick={() => onVillager(v.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", cursor: "pointer" }}>
            <VillagerFace v={v} size={36}/>
            <div style={{ flex: 1 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 17, fontWeight: 600 }}>{v.name}</div>
              <div style={{ ...T.label, fontSize: 11 }}>Happiness {v.happy}</div>
            </div>
            <div style={T.big(22, BAD)}>{Math.round(sickChance(v.happy) * 100)}%</div>
          </div>
        ))}
      </div>
      <div style={{ ...T.label, margin: "20px 0 8px" }}>How it works</div>
      <div style={CARD}>
        <div style={T.body}>Unhappy villagers get sick. Each night, the lower someone's happiness, the bigger the chance:</div>
      </div>
      <SickOdds/>
      <div style={{ ...CARD, marginTop: 10 }}>
        <div style={T.body}>While sick, <b style={{ color: BAD }}>every one of their bars drops {SICK_DRAIN} more</b> each night. That makes them unhappier, so it snowballs if you leave it.</div>
        <div style={{ ...T.body, marginTop: 8 }}>Getting better: <b style={{ color: SOLID }}>every habit you do today raises their chance tonight</b>, in any building. A full day of habits adds +40%. Being happier helps too (up to +30%), and a good <NeedWord id="healthy"/> bar from the <BWord id="clinic"/> adds a little extra (up to +15%).</div>
        <div style={{ ...T.body, marginTop: 8 }}>Do all your habits and a sick villager's bars still go up, just slower ({GAIN[0] - DECAY - SICK_DRAIN >= 0 ? "+" : ""}{GAIN[0] - DECAY - SICK_DRAIN} instead of +{GAIN[0] - DECAY} at level 0), and with a full day done most get better within a night or two.</div>
      </div>
    </Sheet>
  );
}

// ── THE VILLAGE AT A GLANCE ────────────────────────────────────────────────
const RANKS = [[80, "Thriving", "A new villager moves in every 3 days, if there's a free home."],
  [60, "Content", "Nobody comes or goes."],
  [40, "Getting by", "Nobody comes or goes, but you're close to the line."],
  [20, "Unhappy", "Someone moves away every 2 to 3 days."],
  [0, "Miserable", "Someone moves away every night."]];
function VillageInfo({ sim, onClose, onVillager }) {
  const cur = RANKS.findIndex(([min]) => sim.happy >= min);
  const bars = NEEDS.filter(n => sim.built.has(n.home));
  const risk = sim.villagers.filter(v => v.happy < 40).sort((a, b) => a.happy - b.happy);
  const nextUp = cur > 0 ? RANKS[cur - 1] : null;
  return (
    <Sheet title="Your village" onClose={onClose} full>
      <div style={{ ...CARD, textAlign: "center" }}>
        <div style={T.label}>Village happiness</div>
        <div style={{ ...T.big(52, needColor(sim.happy)), marginTop: 6 }}>{sim.happy}</div>
        <div style={{ ...T.h2, color: needColor(sim.happy), marginTop: 2 }}>{RANKS[cur][1]}</div>
        <div style={{ ...T.body, marginTop: 8 }}>{nextUp ? `${nextUp[0] - sim.happy} more to reach ${nextUp[1]}.` : "As good as it gets."}</div>
      </div>

      <div style={{ ...T.label, margin: "20px 0 8px" }}>Ranks</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {RANKS.map(([min, name, what], i) => (
          <div key={name} style={{ display: "flex", gap: 12, padding: "10px 0", borderBottom: i === RANKS.length - 1 ? "none" : `1px solid ${HAIR}`, opacity: i === cur ? 1 : 0.6 }}>
            <div style={{ width: 54, ...T.label, color: i === cur ? ACCENT : DIM, paddingTop: 3 }}>{i === 0 ? "80+" : `${min}–${RANKS[i - 1][0] - 1}`}</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 16, fontWeight: 600, color: i === cur ? SOLID : DIM }}>{name}{i === cur ? " · you are here" : ""}</div>
              <div style={{ ...T.body, fontSize: 13, marginTop: 2 }}>{what}</div>
            </div>
          </div>
        ))}
      </div>
      <div style={{ ...T.label, fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>Under 40, the unhappiest villager leaves. Your last villager always stays.</div>

      <div style={{ ...T.label, margin: "20px 0 8px" }}>Where the number comes from</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {bars.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>No buildings yet.</div>}
        {bars.map((n, i) => (
          <div key={n.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 0", borderBottom: `1px solid ${HAIR}` }}>
            <div style={{ width: 86 }}><NeedWord id={n.id}/></div>
            <div style={{ flex: 1 }}><Bar pct={sim.needAvg[n.id]} color={needColor(sim.needAvg[n.id])} h={6}/></div>
            <div style={{ width: 30, textAlign: "right", ...T.body, color: SOLID }}>{sim.needAvg[n.id]}</div>
          </div>
        ))}
        <div style={{ ...T.body, fontSize: 13, padding: "10px 0" }}>Each villager's happiness is the average of these bars (their favourite counts double), plus small bonuses for friends, birthdays and their shop. The village number is the average of everyone.</div>
      </div>

      <div style={{ ...T.label, margin: "20px 0 8px" }}>Could move away</div>
      <div style={{ ...CARD, padding: "4px 14px" }}>
        {risk.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>Nobody. Everyone is at 40 or more.</div>}
        {risk.map(v => (
          <div key={v.id} onClick={() => onVillager(v.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", cursor: "pointer" }}>
            <VillagerFace v={v} size={36}/>
            <div style={{ flex: 1, fontFamily: DISPLAY, fontSize: 17, fontWeight: 600 }}>{v.name}{v.sick && <span style={{ ...T.label, color: BAD, marginLeft: 8 }}>sick</span>}</div>
            <div style={T.big(22, BAD)}>{v.happy}</div>
          </div>
        ))}
      </div>
      {risk.length > 0 && <div style={{ ...T.label, fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>The village as a whole has to be under 40 for anyone to leave. When it is, the unhappiest one goes first.</div>}

      <div style={{ ...T.label, margin: "20px 0 0" }}>Chance of getting sick each night</div>
      <SickOdds/>
    </Sheet>
  );
}

// ── HOW IT ALL WORKS ───────────────────────────────────────────────────────
function HelpSheet({ data, onClose }) {
  const ds = fmtHour(dayStartOf(data));
  const H = ({ n, children }) => (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "30px 0 4px" }}>
      {n && <div style={{ ...T.label, color: ACCENT }}>{n}</div>}
      <div style={T.h2}>{children}</div>
    </div>
  );
  const P = ({ children }) => <div style={{ ...T.body, marginTop: 8, color: "rgba(243,234,216,0.78)" }}>{children}</div>;
  const Box = ({ children }) => <div style={{ ...CARD, padding: "4px 14px", marginTop: 12 }}>{children}</div>;
  const Line = ({ children, last }) => <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: last ? "none" : `1px solid ${HAIR}`, ...T.body, fontSize: 13.5, color: SOLID }}>{children}</div>;
  return (
    <Sheet title="How it works" onClose={onClose} full>
      <div style={{ ...CARD, borderColor: "rgba(238,180,95,0.4)" }}>
        <div style={{ ...T.label, color: ACCENT }}>The short version</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 10 }}>1. Every habit belongs to a building.</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 6 }}>2. Each night, every building raises or lowers one bar for every villager. Do more than half its habits and the bar goes up. Less than half and it goes down.</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 6 }}>3. Well looked-after villagers are happy, and happy villages grow.</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 6 }}>4. Skip habits and villagers get hungry, tired and sick, and some move away.</div>
      </div>

      <H n="01">Your villagers' 6 bars</H>
      <P>Every villager has 6 bars. Each bar is a score from <b style={{ color: SOLID }}>0 to 100 points</b>. 100 is perfect, 0 is as bad as it gets. Each bar is looked after by one building:</P>
      <Box>
        {NEEDS.map((n, i) => (
          <Line key={n.id} last={i === NEEDS.length - 1}>
            <div style={{ width: 82 }}><NeedWord id={n.id}/></div>
            <div style={{ flex: 1, color: DIM }}>from the <BWord id={n.home}/></div>

          </Line>
        ))}
      </Box>
      <P>Every bar works the same way: it loses <b style={{ color: SOLID }}>{DECAY} points</b> a night, and its building's habits put points back.</P>

      <H n="02">What happens every night</H>
      <P>At {ds} each night (you can change the time in Settings), each building settles up for the day that just ended. It works out how much of its habits you did, <b style={{ color: SOLID }}>weighted by XP</b> (a Brutal habit counts 5 times an Easy one), then changes its bar for <b style={{ color: SOLID }}>every villager</b>:</P>
      <Box>
        <Line><span style={{ width: 10, height: 10, borderRadius: 5, background: GOOD }}/><div style={{ flex: 1 }}><b>All done:</b> the bar goes up (+{GAIN[0] - DECAY} at level 0, up to +{GAIN[5] - DECAY} at level 5).</div></Line>
        <Line><span style={{ width: 10, height: 10, borderRadius: 5, background: ACCENT }}/><div style={{ flex: 1 }}><b>Half done:</b> it holds about steady.</div></Line>
        <Line><span style={{ width: 10, height: 10, borderRadius: 5, background: BAD }}/><div style={{ flex: 1 }}><b>Less than half:</b> it goes down. None done: −{DECAY}.</div></Line>
        <Line last><span style={{ width: 10, height: 10, borderRadius: 5, background: FAINT }}/><div style={{ flex: 1 }}><b>Nothing was due there</b> (like a rest day): no change at all.</div></Line>
      </Box>
      <P>Those coloured dots are the same ones you see next to each building on the map.</P>

      <H n="03">Happiness</H>
      <P>A villager's happiness (0 to 100) is the average of their bars. The village's happiness is the average of everyone. Tap "Your village" on the map to see the ranks and who's at risk.</P>
      <Box>
        <Line><b style={{ color: GOOD, width: 64 }}>80+</b><div>New villagers move in every few days, if there's a free home.</div></Line>
        <Line><b style={{ color: ACCENT, width: 64 }}>40–79</b><div>Nobody comes or goes.</div></Line>
        <Line last><b style={{ color: BAD, width: 64 }}>Under 40</b><div>The unhappiest villager moves away every few days (every night if it falls under 20). Nobody dies, and your last villager always stays.</div></Line>
      </Box>

      <H n="04">Building levels</H>
      <P>Every habit is worth <b style={{ color: SOLID }}>XP</b>, set by how hard it is: Easy 2, Light 4, Solid 6, Hard 8, Brutal 10. Do it and its building gets that XP. Miss it and the building loses the same amount. So a building only grows if you do more than you miss.</P>
      <P>A higher level (0 to 5) makes good days count for more:</P>
      <Box>
        <div style={{ display: "flex", gap: 8, padding: "10px 0 6px", ...T.label, fontSize: 10.5 }}>
          <div style={{ width: 110 }}>Level</div><div style={{ flex: 1 }}>XP needed</div><div style={{ width: 90, textAlign: "right" }}>All done</div>
        </div>
        {[0,1,2,3,4,5].map(l => (
          <div key={l} style={{ display: "flex", gap: 8, padding: "8px 0", borderTop: `1px solid ${HAIR}`, ...T.body, fontSize: 13, color: SOLID }}>
            <div style={{ width: 110 }}>{l} · {LEVEL_NAMES[l]}</div>
            <div style={{ flex: 1, color: DIM }}>{BUILD_XP[l]}</div>
            <div style={{ width: 90, textAlign: "right", color: GOOD }}>+{GAIN[l] - DECAY} a night</div>
          </div>
        ))}
      </Box>
      <div style={{ ...CARD, marginTop: 12, borderColor: "rgba(238,180,95,0.35)" }}>
        <div style={{ ...T.label, color: ACCENT }}>XP and points are different</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 8 }}><b>XP</b> is for the building. It decides the building's level.</div>
        <div style={{ ...T.body, color: SOLID, marginTop: 6 }}><b>Points</b> are for villagers. They fill each person's bars.</div>
        <div style={{ ...T.body, marginTop: 10 }}>Say your <BWord id="library"/> is level 0 and has two habits, a Hard one (8 XP) and an Easy one (2 XP):</div>
        <div style={{ ...T.body, marginTop: 6 }}>· Do both: everyone's <NeedWord id="learning"/> +{GAIN[0] - DECAY}. The Library gets +10 XP.</div>
        <div style={{ ...T.body, marginTop: 4 }}>· Do only the Hard one (80%): {barChange(0, 0.8) >= 0 ? "+" : "−"}{Math.abs(barChange(0, 0.8))}. +8 −2 = +6 XP.</div>
        <div style={{ ...T.body, marginTop: 4 }}>· Do only the Easy one (20%): −{-barChange(0, 0.2)}. +2 −8 = −6 XP.</div>
        <div style={{ ...T.body, marginTop: 4 }}>· Do neither: −{DECAY}, and −10 XP.</div>
      </div>
      <P>Level 0 is <b style={{ color: SOLID }}>run-down</b>: what a building becomes when you keep skipping its habits. It still works, just barely.</P>
      <P>The <BWord id="hall"/> is different. It counts the XP from every building and decides how many homes there are: {HOMES.map((h, i) => `level ${i}: ${h}`).join(", ")}.</P>

      <H n="05">Getting sick</H>
      <P>Unhappy villagers get sick. Each night, the lower someone's happiness, the bigger the chance:</P>
      <SickOdds/>
      <P>A sick villager loses <b style={{ color: BAD }}>{SICK_DRAIN} extra points on every bar</b> each night, so being sick makes them unhappier still. It's felt, but it can't trap them: a building with all its habits done still adds more than sickness takes away.</P>
      <P>Getting better: each night a sick villager has a chance to recover. Doing your habits, in any building, is the biggest part of it: a full day adds +40%. Being happier adds up to +30%, and a good <NeedWord id="healthy"/> bar from the <BWord id="clinic"/> adds up to +15%. A full day of habits usually heals them in a night or two.</P>

      <H n="06">Training: double XP</H>
      <P>On the Train tab, pick a habit and time yourself doing it (at least 1 minute). That habit then pays its XP <b style={{ color: SOLID }}>twice</b> today.</P>
      <Box>
        <Line><div style={{ flex: 1 }}>A Solid habit, just done</div><b>6 XP</b></Line>
        <Line last><div style={{ flex: 1 }}>The same habit, timed on Train</div><b style={{ color: ACCENT }}>12 XP</b></Line>
      </Box>
      <P>It doubles once per habit per day. Timing it also ticks the habit off for you. The timer keeps going if your phone locks or you close the app.</P>

      <H n="07">Shopkeepers</H>
      <P>Tap a villager and give them a job running one building. After a night you finished that building's habits, they're proud: <b style={{ color: GOOD }}>+{KEEPER_BONUS} happiness</b>. After a night you skipped them, they're upset: <b style={{ color: BAD }}>−{KEEPER_BONUS}</b>. It's a way to feel which habits matter to whom.</P>

      <H n="08">Coins and decorations</H>
      <P>Every XP you earn also gives you 1 coin. Spend coins in the shop (the bag button on the map) on benches, lamps, trees, a pond and more, then place them anywhere on the grass.</P>

      <H n="09">A few more things</H>
      <P><b style={{ color: SOLID }}>Empty buildings:</b> a building only counts once it has a habit. If you never build the <BWord id="clinic"/>, <NeedWord id="healthy"/> isn't part of happiness, but nobody can be cured either. A balanced village is the strongest.</P>
      <P><b style={{ color: SOLID }}>Vacation:</b> pause the village in Settings for up to 14 days. Nothing changes and missed habits cost nothing. After a pause, wait 2 days before the next one.</P>
      <P><b style={{ color: SOLID }}>Start fresh:</b> open a habit and tap "Start fresh" to count it from today. Older days stop counting as missed.</P>
      <div style={{ height: 30 }}/>
    </Sheet>
  );
}

// ── THE SHOP ───────────────────────────────────────────────────────────────
function ShopSheet({ coins, data, onBuy, onEdit, onClose }) {
  const groups = [...new Set(SHOP_ITEMS.map(i => i.kind))];
  const owned = (id) => decorOf(data).filter(d => d.kind === id).length;
  return (
    <Sheet title="Shop" onClose={onClose} full>
      <div style={{ ...CARD, display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ flex: 1 }}>
          <div style={T.label}>Your coins</div>
          <div style={{ ...T.big(36, ACCENT), marginTop: 4 }}>{coins}</div>
        </div>
        <div style={{ ...T.body, fontSize: 12.5, flex: 1.4 }}>Every XP you earn is also 1 coin. Buy something, then place it on the map.</div>
      </div>
      {decorOf(data).length > 0 && <button onClick={onEdit} style={{ ...BTN.quiet, width: "100%", marginTop: 10, color: SOLID }}>Move or remove decorations</button>}
      {groups.map(g => (
        <div key={g}>
          <div style={{ ...T.label, margin: "22px 0 10px" }}>{g}</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            {SHOP_ITEMS.filter(i => i.kind === g && !i.retired).map(i => {
              const can = coins >= i.price;
              return (
                <button key={i.id} onClick={() => can && onBuy(i.id)} style={{ background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 16,
                  padding: "8px 6px 10px", cursor: can ? "pointer" : "default", opacity: can ? 1 : 0.45, color: SOLID }}>
                  <div style={{ height: 70, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <ThingArt kind={i.id}/>
                  </div>
                  <div style={{ fontFamily: DISPLAY, fontSize: 13, fontWeight: 600, marginTop: 4, lineHeight: 1.1 }}>{i.name}</div>
                  <div style={{ ...T.label, fontSize: 11.5, color: can ? ACCENT : FAINT, marginTop: 5 }}>{i.price} coins{owned(i.id) ? ` · own ${owned(i.id)}` : ""}</div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div style={{ height: 20 }}/>
    </Sheet>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE STORY PARTS: first-time setup, the morning report, and small tips
// ═══════════════════════════════════════════════════════════════════════════
const monthDay = (md) => { const [m, d] = md.split("-").map(Number); return `${MONTHS[m - 1].slice(0, 3)} ${d}`; };

// ── EVENT LINES (used in the night summary) ─────────────
function EventLine({ e }) {
  const nm = (x, c) => <b style={{ color: c || SOLID }}>{x}</b>;
  const b = e.building ? buildingById(e.building) : null;
  const map = {
    arrived: <>{nm(e.name, GOOD)} moved in</>,
    returned: <>{nm(e.name, GOOD)} came back home</>,
    left: <>{nm(e.name, BAD)} moved away{e.why === "not enough homes" ? " (no free home)" : ""}</>,
    sick: <>{nm(e.name, BAD)} got sick</>,
    healed: <>{nm(e.name, GOOD)} got better</>,
    friends: <>{nm(e.name)} and {nm(e.other)} became friends</>,
    birthday: <>It was {nm(e.name, ACCENT)}'s birthday</>,
    levelup: b && <>The {nm(b.name, b.color)} reached level {e.level}</>,
    leveldown: b && <>The {nm(b.name, b.color)} slipped to level {e.level}</>,
  };
  return <div style={{ ...T.body, fontSize: 13.5, marginTop: 6 }}>{map[e.kind] || null}</div>;
}

// ── THE MORNING REPORT ─────────────────────────────────────────────────────
// What happened on one night. Opens by itself the first time you open the app
// each day; also from the map (newspaper icon) and from the Calendar.
function MorningReport({ data, sim, today, dk, onClose, onVillager, closeText = "To the village" }) {
  const all = sim.nights.filter(n => n.dk < today);
  const [pick, setPick] = useState(dk || null);
  const night = (pick && all.find(n => n.dk === pick)) || all.slice(-1)[0];
  if (!night) return null;
  const idx = all.indexOf(night);
  const latest = idx === all.length - 1;
  const go = (d) => { const n = all[idx + d]; if (n) setPick(n.dk); };
  const before = sim.nights.filter(n => n.dk < night.dk).slice(-1)[0];
  const evs = sim.events.filter(e => e.dk === night.dk);
  const quote = villagerQuote(sim, night);
  const qv = quote && sim.villagers.find(v => v.name === quote.name);
  const delta = before ? night.happy - before.happy : 0;
  const monday = latest && dayOfWeek(today) === 1;
  const week = monday ? weekSummary(data, sim, today) : null;
  const letters = evs.filter(e => e.kind === "left" && e.letter);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 85, background: `radial-gradient(90% 60% at 50% 20%, ${BG_UP2} 0%, ${BG} 70%)`,
      overflowY: "auto", paddingTop: "calc(env(safe-area-inset-top, 0px) + 22px)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 24px)" }}>
      <div style={{ maxWidth: 520, margin: "0 auto", padding: "0 20px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button onClick={() => go(-1)} disabled={idx === 0} aria-label="Night before" style={{ ...BTN.quiet, width: 40, height: 40, padding: 0, color: idx === 0 ? FAINT : SOLID }}>‹</button>
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ ...T.label, color: ACCENT }}>{night.paused ? "The village rested" : "Summary for"}</div>
            <div style={{ ...T.h1, fontSize: 30, marginTop: 4 }}>{prettyDay(night.dk)}</div>
          </div>
          <button onClick={() => go(1)} disabled={latest} aria-label="Night after" style={{ ...BTN.quiet, width: 40, height: 40, padding: 0, color: latest ? FAINT : SOLID }}>›</button>
        </div>

        {quote && (
          <div onClick={() => qv && onVillager(qv.id)} style={{ ...CARD, marginTop: 20, display: "flex", gap: 14, alignItems: "center", cursor: qv ? "pointer" : "default" }}>
            {qv && <VillagerFace v={qv} size={52}/>}
            <div style={{ flex: 1 }}>
              <div style={{ ...T.body, color: SOLID, fontSize: 15, fontStyle: "italic" }}>"{quote.text}"</div>
              <div style={{ ...T.label, marginTop: 6 }}>{quote.name}</div>
            </div>
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
          <NumTile label="Happiness" value={night.happy} color={needColor(night.happy)} bar={night.happy}
            sub={before ? (delta > 0 ? `up ${delta} from the night before` : delta < 0 ? `down ${-delta} from the night before` : "same as the night before") : null}/>
          <NumTile label="Villagers" value={night.pop} sub={latest ? `${sim.sick} sick now` : null}/>
        </div>

        {!night.paused && (
          <>
            <div style={{ ...T.label, margin: "22px 0 8px" }}>Each building that night</div>
            <div style={{ ...CARD, padding: "4px 14px" }}>
              {Object.entries(night.shops || {}).length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>No buildings yet. Give one a habit to build it.</div>}
              {Object.entries(night.shops || {}).map(([bid, x], i, arr) => {
                const b = buildingById(bid), need = NEEDS.find(n => n.id === b.need);
                return (
                  <div key={bid} style={{ display: "flex", gap: 10, padding: "10px 0", borderBottom: i === arr.length - 1 ? "none" : `1px solid ${HAIR}` }}>
                    <span style={{ width: 9, height: 9, borderRadius: 5, marginTop: 6, flexShrink: 0,
                      background: x.open == null ? FAINT : x.open >= 1 ? GOOD : x.open > 0 ? ACCENT : BAD }}/>
                    <div style={{ ...T.body, fontSize: 13.5, flex: 1 }}>
                      <b style={{ color: b.color }}>{b.name}</b>: {shopLine(x, need.name)}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {evs.length > 0 && (
          <>
            <div style={{ ...T.label, margin: "22px 0 4px" }}>News</div>
            {evs.map((e, i) => <EventLine key={i} e={e}/>)}
          </>
        )}

        {letters.map((e, i) => (
          <div key={i} style={{ ...CARD, marginTop: 14, background: "#efe6d2", border: "none" }}>
            <div style={{ fontFamily: "Georgia, serif", fontSize: 15, lineHeight: 1.55, color: "#3a2f22" }}>{e.letter}</div>
          </div>
        ))}

        {week && (
          <>
            <div style={{ ...T.label, margin: "26px 0 8px", color: ACCENT }}>Your week</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <NumTile label="Habits done" value={week.pct == null ? "-" : `${week.pct}%`} color={week.pct >= 80 ? GOOD : week.pct >= 50 ? ACCENT : BAD} bar={week.pct || 0} sub={`${week.done} of ${week.due}`}/>
              <NumTile label="Time trained" value={fmtMin(week.mins)}/>
            </div>
            <div style={{ ...CARD, marginTop: 8 }}>
              {week.best && <div style={T.body}>Best habit: <b style={{ color: SOLID }}>{week.best.t.name}</b> ({week.best.done} of {week.best.due} days)</div>}
              {week.grew && <div style={{ ...T.body, marginTop: 6 }}>Grew the most: <b style={{ color: week.grew.b.color }}>{week.grew.b.name}</b> (+{week.grew.g} XP)</div>}
              {!week.best && !week.grew && <div style={T.body}>A quiet week. This one's a fresh start.</div>}
            </div>
          </>
        )}

        <button onClick={onClose} style={{ ...BTN.outline, width: "100%", marginTop: 28, background: PAPER, color: BG }}>{closeText}</button>
      </div>
    </div>
  );
}

// ── FIRST TIME: pick habits, watch the village go up, meet the villagers ────
const STARTERS = [
  { name: "Drink water", home: "ramen", effort: 1 }, { name: "Cook a meal", home: "ramen", effort: 3 },
  { name: "In bed by 11", home: "inn", effort: 3 }, { name: "No phone in bed", home: "inn", effort: 2 },
  { name: "Take vitamins", home: "clinic", effort: 1 }, { name: "Stretch 10 min", home: "clinic", effort: 2 },
  { name: "Work out", home: "dojo", effort: 4 }, { name: "Walk 20 min", home: "dojo", effort: 2 },
  { name: "Read 10 pages", home: "library", effort: 2 }, { name: "Learn something new", home: "library", effort: 3 },
  { name: "Call a friend", home: "bath", effort: 2 }, { name: "Meditate 5 min", home: "bath", effort: 2 },
];
function Onboarding({ sim, onDone }) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState([]);
  const toggle = (n) => setPicked(p => p.includes(n) ? p.filter(x => x !== n) : p.length >= 3 ? p : [...p, n]);
  const chosen = STARTERS.filter(s => picked.includes(s.name));
  const homes = [...new Set(chosen.map(s => s.home))];
  const finish = () => onDone(chosen);
  const wrap = (children, button, ok = true) => (
    <div style={{ position: "fixed", inset: 0, zIndex: 90, background: `radial-gradient(80% 50% at 50% 35%, ${BG_UP2} 0%, ${BG} 75%)`,
      display: "flex", flexDirection: "column", paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
      <div style={{ display: "flex", justifyContent: "center", gap: 6, padding: "6px 0 10px" }}>
        {[0,1,2,3].map(i => <div key={i} style={{ width: i === step ? 18 : 6, height: 6, borderRadius: 3, background: i === step ? PAPER : "rgba(243,234,216,0.2)" }}/>)}
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: "10px 22px", maxWidth: 520, width: "100%", margin: "0 auto", boxSizing: "border-box" }}>{children}</div>
      <div style={{ padding: "10px 22px 4px", maxWidth: 520, width: "100%", margin: "0 auto", boxSizing: "border-box" }}>
        <button onClick={button.on} disabled={!ok} style={{ ...BTN.outline, width: "100%", opacity: ok ? 1 : 0.3 }}>{button.label}</button>
      </div>
    </div>
  );
  if (step === 0) return wrap(
    <div style={{ textAlign: "center", paddingTop: 20 }}>
      <div style={{ display: "flex", justifyContent: "center", alignItems: "flex-end", gap: 0, marginBottom: 10 }}>
        <BuildingArt id="ramen" lv={2} size={110}/><BuildingArt id="hall" lv={3} size={150}/><BuildingArt id="dojo" lv={2} size={110}/>
      </div>
      <div style={{ ...T.h1, fontSize: 36 }}>Your habits keep a village alive</div>
      <div style={{ ...T.body, marginTop: 14 }}>Every habit you do feeds, rests and heals a little village of people. Skip them and they go hungry, get sick and move away.</div>
      <div style={{ ...T.body, marginTop: 10 }}>Let's build yours. It takes a minute.</div>
    </div>, { label: "Let's go", on: () => setStep(1) });
  if (step === 1) return wrap(
    <div>
      <div style={{ ...T.h1, textAlign: "center" }}>Pick 3 habits</div>
      <div style={{ ...T.label, textAlign: "center", marginTop: 10, lineHeight: 1.7 }}>Start small. You can add your own later. {picked.length}/3 picked</div>
      {HOME_CHOICES.map(b => (
        <div key={b.id} style={{ marginTop: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <BuildingArt id={b.id} lv={1} size={40}/>
            <div style={{ ...T.label, color: b.color }}>{b.name} · {NEEDS.find(n => n.id === b.need).name}</div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            {STARTERS.filter(s => s.home === b.id).map(s => {
              const on = picked.includes(s.name);
              return <button key={s.name} onClick={() => toggle(s.name)} style={{ ...BTN.chip(on, b.color), padding: "10px 14px", opacity: !on && picked.length >= 3 ? 0.4 : 1 }}>{s.name}</button>;
            })}
          </div>
        </div>
      ))}
    </div>, { label: "Build my village", on: () => setStep(2) }, picked.length >= 1);
  if (step === 2) return wrap(
    <div style={{ textAlign: "center" }}>
      <div style={T.h1}>Your first buildings</div>
      <div style={{ ...T.label, marginTop: 10, lineHeight: 1.7 }}>Each habit lives in a building. Do it, and that building looks after your villagers tonight.</div>
      <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 4, marginTop: 24 }}>
        {homes.map((h, i) => (
          <div key={h} style={{ width: 150, animation: `vpop .5s ${0.25 * i}s ease-out both` }}>
            <BuildingArt id={h} lv={1} size={150}/>
            <div style={{ fontFamily: DISPLAY, fontSize: 17, fontWeight: 600, color: buildingById(h).color }}>{buildingById(h).name}</div>
            <div style={{ ...T.label, fontSize: 11, marginTop: 4 }}>{chosen.filter(s => s.home === h).map(s => s.name).join(" · ")}</div>
          </div>
        ))}
      </div>
    </div>, { label: "Meet the villagers", on: () => setStep(3) });
  return wrap(
    <div style={{ textAlign: "center" }}>
      <div style={T.h1}>Meet your villagers</div>
      <div style={{ ...T.label, marginTop: 10, lineHeight: 1.7 }}>They just moved in. Look after them.</div>
      <div style={{ marginTop: 20 }}>
        {sim.villagers.slice(0, 3).map((v, i) => {
          const fav = NEEDS.find(n => n.id === v.fav);
          return (
            <div key={v.id} style={{ ...CARD, display: "flex", alignItems: "center", gap: 14, marginTop: 10, textAlign: "left", animation: `vpop .4s ${0.2 * i}s ease-out both` }}>
              <VillagerFace v={v} size={56}/>
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: DISPLAY, fontSize: 22, fontWeight: 600 }}>{v.name}</div>
                <div style={{ ...T.body, fontSize: 13 }}>The {v.trait}: {v.about}. Cares most about <b style={{ color: fav.color }}>{fav.name}</b>.</div>
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ ...T.body, marginTop: 20 }}>Do your habits today. Tomorrow morning you'll see how everyone slept.</div>
    </div>, { label: "Start", on: finish });
}

// ── SMALL ONE-TIME TIPS ────────────────────────────────────────────────────
const TIPS = {
  village: "Tap a building to do its habits, or a villager to see how they are. The sun and moon button switches day and night.",
  habits: "Hold a circle until the ring fills to log a habit. Tap the name to edit it.",
  train: "Time a habit here and it earns double XP today.",
  tasks: "Tasks are one-off to-dos. Board for what you're doing, Lists for bigger plans.",
};
function Tip({ id, data, update }) {
  const seen = (data.settings.tips || {})[id];
  if (seen || !TIPS[id]) return null;
  return (
    <div style={{ ...CARD, margin: "12px 0 0", display: "flex", gap: 12, alignItems: "center", borderColor: "rgba(238,180,95,0.4)", animation: "vpop .3s ease-out" }}>
      <div style={{ color: ACCENT }}><Icon name="bulb" size={20}/></div>
      <div style={{ ...T.body, fontSize: 13, color: SOLID, flex: 1 }}>{TIPS[id]}</div>
      <button onClick={() => update(d => ({ ...d, settings: { ...d.settings, tips: { ...(d.settings.tips || {}), [id]: true } } }))}
        style={{ ...BTN.quiet, padding: "8px 12px", color: SOLID }}>Got it</button>
    </div>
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
              <circle cx="20" cy="20" r={r} fill={all ? PAPER : sel ? "rgba(243,234,216,0.1)" : "rgba(243,234,216,0.05)"} stroke="none"/>
              {!all && f > 0 && <circle cx="20" cy="20" r={r} fill="none" stroke={SOLID} strokeWidth="2" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 20 20)" strokeLinecap="round"/>}
              {all ? <path d="m13.5 20.5 4.5 4.5 8.5-9" fill="none" stroke={BG} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"/>
                : <text x="20" y="24.5" textAnchor="middle" fontFamily={MONO} fontSize="12" fontWeight="700" fill={sel ? SOLID : FAINT}>{Number(d.slice(8))}</text>}
            </svg>
            <div style={{ ...T.label, fontSize: 11, marginTop: 5, color: sel ? SOLID : FAINT }}>{d === today ? "Today" : DOW[dayOfWeek(d)]}</div>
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
        const left = list.filter(t => !isWeekly(t) && !t.vice && !isDoneOn(t, dk)).length;
        return (
          <div key={b.id} style={{ marginTop: 30, background: "rgba(243,234,216,0.025)", border: `1px solid ${HAIR}`,
            borderRadius: 20, padding: "14px 16px 4px", borderTop: `2px solid ${b.color}` }}>
            <div style={{ display: "flex", alignItems: "baseline" }}>
              <div style={{ ...T.label, color: b.color, flex: 1 }}>{b.name}</div>
              <div style={{ ...T.label, fontSize: 11 }}>{left ? `${left} left` : "all done"}</div>
            </div>
            {list.map((t, i) => <HabitRow key={t.id} t={t} dk={dk} last={i === list.length - 1} onTap={() => onTap(t.id, dk)} onEdit={() => onEdit(t.id)}/>)}
          </div>
        );
      })}
      {due.length > 0 && <div style={{ ...T.label, fontSize: 11, textAlign: "center", marginTop: 14 }}>Hold a circle to log it</div>}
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
              background: on ? PAPER : "rgba(243,234,216,0.09)", color: on ? BG : DIM,
              fontFamily: MONO, fontSize: 14.5, fontWeight: 500 }}>{n[0]}</button>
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
              background: on ? PAPER : "rgba(243,234,216,0.08)", color: on ? BG : DIM, fontFamily: DISPLAY, fontSize: 24, fontWeight: 600 }}>{e}</div>
            <div style={{ ...T.label, fontSize: 11, marginTop: 8, color: on ? SOLID : FAINT }}>{EFFORT_NAMES[e]}</div>
          </button>
        );
      })}
    </div>
  );
}
// The six buildings a habit can live in. The Town Hall isn't one: it grows
// from everyone's XP and doesn't look after any need itself.
const HOME_CHOICES = BUILDINGS.filter(b => b.need);
function BuildingPicker({ value, onChange }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
      {HOME_CHOICES.map(b => {
        const on = value === b.id;
        return (
          <button key={b.id} onClick={() => onChange(b.id)} style={{ background: on ? "rgba(243,234,216,0.08)" : "transparent",
            border: `1.5px solid ${on ? SOLID : HAIR}`, borderRadius: 18, padding: "6px 4px 10px", cursor: "pointer", color: SOLID }}>
            <div style={{ display: "flex", justifyContent: "center" }}><BuildingArt id={b.id} lv={1} size={72}/></div>
            <div style={{ fontFamily: DISPLAY, fontSize: 14, fontWeight: 600, marginTop: 2 }}>{b.name}</div>
            <div style={{ ...T.label, fontSize: 10.5, marginTop: 3, color: on ? b.color : FAINT }}>{b.need ? NEEDS.find(n => n.id === b.need).name : "Homes"}</div>
          </button>
        );
      })}
    </div>
  );
}
function OftenPicker({ f, set }) {
  const mode = f.vice ? "avoid" : f.freq === "weekly" ? "weekly" : "days";
  return (
    <div style={{ display: "flex", background: "rgba(243,234,216,0.07)", borderRadius: 999, padding: 3 }}>
      {[["days", "Set days"], ["weekly", "X a week"], ["avoid", "Avoid"]].map(([k, l]) => (
        <button key={k} onClick={() => { set("freq", k === "weekly" ? "weekly" : "daily"); set("vice", k === "avoid"); }}
          style={{ flex: 1, border: "none", borderRadius: 999, padding: "10px 0", cursor: "pointer", fontFamily: MONO, fontSize: 12.5, fontWeight: 500, background: mode === k ? PAPER : "transparent", color: mode === k ? BG : DIM }}>{l}</button>
      ))}
    </div>
  );
}
const blankHabit = (home) => ({ name: "", home: home && home !== "hall" ? home : null, effort: 3, days: [0,1,2,3,4,5,6], targetReps: 1,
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
              fontFamily: DISPLAY, fontSize: 34, fontWeight: 600, caretColor: ACCENT }}/>
          {!f.name && (
            <div style={{ marginTop: 14 }}>
              {SUGGESTIONS.map(s => (
                <div key={s} onClick={() => set("name", s)} style={{ fontFamily: DISPLAY, fontSize: 26, fontWeight: 600,
                  color: "rgba(243,234,216,0.28)", lineHeight: 1.35, cursor: "pointer" }}>{s}</div>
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
    if (step === 0 && !f.home) { const g = guessHome({ name: f.name }); if (g !== "hall") set("home", g); }
    if (step < steps.length - 1) setStep(step + 1);
    else onSave({ ...f, name: f.name.trim(), days });
  }
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 75, background: `radial-gradient(70% 45% at 50% 42%, ${BG_UP2} 0%, ${BG} 70%)`,
      display: "flex", flexDirection: "column", paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 8px" }}>
        <button onClick={() => step ? setStep(step - 1) : onClose()} aria-label="Back" style={{ width: 48, height: 48, background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon name="back" size={24}/>
        </button>
        <div style={{ display: "flex", gap: 6 }}>
          {steps.map((_, i) => <div key={i} style={{ width: i === step ? 18 : 6, height: 6, borderRadius: 3, background: i === step ? PAPER : "rgba(243,234,216,0.2)", transition: "width .2s" }}/>)}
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

// A labelled section of the edit page. Kept outside the editor so typing in
// it never resets the text box.
function Row({ label, children }) {
  return (
    <div style={{ padding: "16px 0", borderBottom: `1px solid ${HAIR}` }}>
      <div style={{ ...T.label, marginBottom: 12 }}>{label}</div>{children}
    </div>
  );
}

// ── EDITING A HABIT: everything on one page, like a settings screen ─────────
function HabitEditor({ data, id, home, onSave, onDelete, onMove, onClose }) {
  const orig = id ? data.tasks.find(t => t.id === id) : null;
  const [f, setF] = useState(() => orig ? { ...orig } : blankHabit(home));
  const [sure, setSure] = useState(false);
  const [resetAsk, setResetAsk] = useState(false), [moveAsk, setMoveAsk] = useState(false);
  if (!orig) return <NewHabitFlow home={home} onSave={onSave} onClose={onClose}/>;
  const today = todayKey(dayStartOf(data));
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const days = Array.isArray(f.days) && f.days.length ? f.days : [0,1,2,3,4,5,6];
  return (
    <Sheet title="Edit habit" onClose={onClose} full>
      <Row label="Name">
        <input value={f.name} onChange={e => set("name", e.target.value)}
          style={{ width: "100%", boxSizing: "border-box", background: "transparent", border: "none", outline: "none", color: SOLID,
            fontFamily: DISPLAY, fontSize: 26, fontWeight: 600, padding: 0, caretColor: ACCENT }}/>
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
      <Row label="Counting since">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ flex: 1, fontFamily: DISPLAY, fontSize: 20, fontWeight: 600 }}>{bornOn(f) ? prettyDay(bornOn(f)) : "Always"}</div>
          <button onClick={() => setResetAsk(true)} style={{ ...BTN.quiet, padding: "10px 14px" }}>Start fresh</button>
        </div>
        <div style={{ ...T.label, fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>Days before this don't count as missed, and its success rate starts here.</div>
      </Row>
      <HabitHistory t={f} today={today}/>
      {f.home === "hall" && <div style={{ ...T.body, color: ACCENT, marginTop: 14 }}>Pick a building for this habit. The Town Hall no longer holds habits.</div>}
      <button onClick={() => f.name.trim() && f.home !== "hall" && onSave({ ...f, name: f.name.trim(), days })}
        style={{ ...BTN.solid, width: "100%", marginTop: 22, opacity: f.home === "hall" ? 0.4 : 1 }}>Save</button>
      {!orig.vice && <button onClick={() => setMoveAsk(true)} style={{ ...BTN.quiet, width: "100%", marginTop: 10, color: SOLID }}>Move to side quests</button>}
      <button onClick={() => setSure(true)} style={{ ...BTN.quiet, width: "100%", marginTop: 10, color: BAD }}>Delete habit</button>
      {moveAsk && <Confirm title="Move to side quests?" danger={false} yes="Move it" body={`"${orig.name}" goes on the board by the Town Hall. It stops counting for or against you, and its house keeps the XP it earned. You can move it back anytime.`} onYes={() => { setMoveAsk(false); onMove(orig.id); }} onNo={() => setMoveAsk(false)}/>}
      {sure && <Confirm title="Delete this habit?" body={`"${orig.name}" and all of its history will be gone for good.`}
        onYes={() => { setSure(false); onDelete(orig.id); }} onNo={() => setSure(false)}/>}
      {resetAsk && (
        <Confirm title="Start fresh?" danger={false} yes="Today"
          body={`"${orig.name}" will count from today. Earlier days won't count as missed anymore. Your past logs are kept.`}
          onYes={() => { setResetAsk(false); set("activeFrom", today); }} onNo={() => setResetAsk(false)}/>
      )}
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
  const [ask, setAsk] = useState(null);    // "restart" or "clear"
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

      <div style={{ ...T.label, margin: "26px 0 4px" }}>Tabs at the bottom</div>
      {TABS.map((t, i) => {
        const fixed = t.id === "village", hid = hiddenTabs(data), on = !hid.includes(t.id);
        return (
          <button key={t.id} role="switch" aria-checked={on} aria-label={`${t.label} tab`} disabled={fixed}
            onClick={() => { haptic(8); update(d => { const h = hiddenTabs(d); return { ...d, settings: { ...d.settings, hiddenTabs: h.includes(t.id) ? h.filter(x => x !== t.id) : [...h, t.id] } }; }); }}
            style={{ display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 50, padding: "6px 0", background: "transparent", border: "none", textAlign: "left",
              borderTop: i ? `1px solid ${HAIR}` : "none", color: on ? SOLID : FAINT, cursor: fixed ? "default" : "pointer", fontFamily: FONT }}>
            <Icon name={t.icon} size={21}/>
            <span style={{ flex: 1, fontSize: 15.5, fontWeight: 600 }}>{t.label}</span>
            {fixed ? <span style={T.small}>Always on</span> : (
              <span aria-hidden="true" style={{ width: 46, height: 28, borderRadius: 14, padding: 3, boxSizing: "border-box", background: on ? ACCENT : "rgba(243,234,216,0.16)", transition: "background .15s", flexShrink: 0 }}>
                <span style={{ display: "block", width: 22, height: 22, borderRadius: 11, background: on ? "#1a1206" : "rgba(243,234,216,0.75)", transform: on ? "translateX(18px)" : "none", transition: "transform .15s" }}/>
              </span>
            )}
          </button>
        );
      })}
      <div style={{ ...T.small, marginTop: 6 }}>Turning a tab off only hides it. Everything in it is kept, and comes back when you turn it on again.</div>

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

      <div style={{ ...T.label, margin: "26px 0 8px" }}>Start over</div>
      <button onClick={() => setAsk("restart")} style={{ ...BTN.ghost, width: "100%" }}>Restart village</button>
      <div style={{ ...T.small, marginTop: 6 }}>Every building back to level 0, coins to 0, new villagers. Your habits and their history stay.</div>
      <button onClick={() => setAsk("clear")} style={{ ...BTN.ghost, width: "100%", marginTop: 14, color: BAD }}>Clear habit history</button>
      <div style={{ ...T.small, marginTop: 6 }}>Keeps every habit but wipes what you've logged, so each one starts fresh today. The village restarts too.</div>
      {ask && <Confirm title={ask === "restart" ? "Restart the village?" : "Clear all habit history?"} yes={ask === "restart" ? "Restart" : "Clear history"}
        body={ask === "restart"
          ? "Buildings go back to level 0, coins to 0, and new villagers move in. Bought decorations are removed. Your habits and their history stay."
          : "Every habit stays, but all its ticks are wiped and it counts from today. The village restarts too. This can't be undone (but you can download a backup first)."}
        onYes={() => { update(d => ask === "restart" ? restartVillage(d, today) : clearHabitHistory(d, today)); setAsk(null); onClose(); }}
        onNo={() => setAsk(null)}/>}
    </Sheet>
  );
}

// ── ONE HABIT'S HISTORY: a month of circles and its success rate ───────────
function HabitHistory({ t, today }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const lead = (dayOfWeek(first) + 6) % 7;
  const count = new Date(y, m, 0).getDate();
  const shift = (n) => { const d = new Date(y, m - 1 + n, 1); setMonth(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`); };
  // success rate since it became active
  const born = bornOn(t) || today;
  let due = 0, done = 0, streak = 0, best = 0, run = 0;
  for (let d = born; d <= today; d = addDays(d, 1)) {
    if (isWeekly(t)) continue;
    if (!isDueOn(t, d)) continue;
    if (d === today && !isDoneOn(t, d)) continue;    // today isn't over yet
    due++;
    if (isDoneOn(t, d)) { done++; run++; best = Math.max(best, run); } else run = 0;
  }
  streak = run;
  const rate = due ? Math.round((done / due) * 100) : null;
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= count; d++) cells.push(`${month}-${pad2(d)}`);
  return (
    <div style={{ padding: "16px 0", borderBottom: `1px solid ${HAIR}` }}>
      <div style={{ ...T.label, marginBottom: 12 }}>History</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 14 }}>
        <NumTile label="Success" value={rate == null ? "-" : `${rate}%`} color={rate == null ? FAINT : rate >= 80 ? GOOD : rate >= 50 ? ACCENT : BAD} bar={rate || 0}/>
        <NumTile label="Streak" value={streak}/>
        <NumTile label="Best" value={best}/>
      </div>
      <div style={{ display: "flex", alignItems: "center", marginBottom: 8 }}>
        <button onClick={() => shift(-1)} aria-label="Previous month" style={{ background: "none", border: "none", color: DIM, padding: 6, cursor: "pointer" }}><Icon name="back" size={18}/></button>
        <div style={{ flex: 1, textAlign: "center", ...T.label, color: SOLID }}>{MONTHS[m - 1]} {y}</div>
        <button onClick={() => shift(1)} aria-label="Next month" style={{ background: "none", border: "none", color: DIM, padding: 6, cursor: "pointer" }}><Icon name="next" size={18}/></button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6 }}>
        {cells.map((d, i) => {
          if (!d) return <div key={i}/>;
          const isDue = isDueOn(t, d), ok = isDoneOn(t, d) && (getReps(t, d) > 0 || t.vice);
          const past = d < today, before = d < born;
          const bg = before || d > today ? "transparent" : ok ? PAPER : isDue && past ? "rgba(232,120,95,0.35)" : "rgba(243,234,216,0.06)";
          return (
            <div key={d} style={{ aspectRatio: "1 / 1", borderRadius: "50%", background: bg, display: "flex", alignItems: "center", justifyContent: "center",
              fontFamily: MONO, fontSize: 11.5, fontWeight: 500, color: ok && !before ? BG : before ? "rgba(243,234,216,0.18)" : FAINT,
              outline: d === today ? `1.5px solid ${ACCENT}` : "none" }}>{Number(d.slice(8))}</div>
          );
        })}
      </div>
    </div>
  );
}

// ── HABITS THAT NEED A NEW HOME ────────────────────────────────────────────
// Shown once when some habits still live in the Town Hall (or never got a
// building): pick one for each and they start helping villagers.
function RehomeSheet({ data, update, onClose }) {
  const list = data.tasks.filter(t => !t.archived && t.home === "hall");
  if (!list.length) return null;
  const set = (id, home) => update(d => ({ ...d, tasks: d.tasks.map(t => t.id === id ? { ...t, home } : t) }));
  return (
    <Sheet title="Give these a building" onClose={onClose}>
      <div style={{ ...T.body, marginBottom: 8 }}>The Town Hall doesn't hold habits anymore, since it can't help your villagers. Pick a building for each of these. Their history and XP come with them.</div>
      {list.map(t => (
        <div key={t.id} style={{ padding: "14px 0", borderBottom: `1px solid ${HAIR}` }}>
          <div style={{ fontFamily: DISPLAY, fontSize: 20, fontWeight: 600, marginBottom: 10 }}>{t.name}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {HOME_CHOICES.map(b => <button key={b.id} onClick={() => set(t.id, b.id)} style={BTN.chip(false, b.color)}>{b.name}</button>)}
          </div>
        </div>
      ))}
      <button onClick={onClose} style={{ ...BTN.quiet, width: "100%", marginTop: 18 }}>Later</button>
    </Sheet>
  );
}
// ═══════════════════════════════════════════════════════════════════════════
//  TASKS  (one-off to-dos, separate from habits)
//  Two halves, as in the old app:
//   · Board: cards that move To do → Doing → Today → Done.
//   · Lists: pages of bullets and sub-bullets, any of which can be sent to
//     the board.
//  Same data as the old app kept, so nothing made there is lost.
// ═══════════════════════════════════════════════════════════════════════════
const uid = (p) => p + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);

function TasksScreen({ data, update }) {
  const [view, setView] = useState(() => { try { return localStorage.getItem("life-rpg-tasks-view") || "board"; } catch { return "board"; } });
  useEffect(() => { try { localStorage.setItem("life-rpg-tasks-view", view); } catch {} }, [view]);
  return (
    <div style={{ padding: "0 18px 40px" }}>
      <div style={{ padding: "22px 0 14px" }}>
        <div style={T.label}>One-off things to get done</div>
        <div style={{ ...T.h1, fontSize: 34, marginTop: 6 }}>Tasks</div>
      </div>
      <div style={{ display: "flex", background: "rgba(243,234,216,0.07)", borderRadius: 999, padding: 3, marginBottom: 18 }}>
        {[["board", "Board"], ["lists", "Lists"]].map(([k, l]) => (
          <button key={k} onClick={() => setView(k)} style={{ flex: 1, border: "none", borderRadius: 999, padding: "11px 0", cursor: "pointer",
            fontFamily: MONO, fontSize: 13, fontWeight: 500,
            background: view === k ? PAPER : "transparent", color: view === k ? BG : DIM }}>{l}</button>
        ))}
      </div>
      {view === "board" ? <Board data={data} update={update}/> : <Lists data={data} update={update}/>}
    </div>
  );
}

// ── THE BOARD ──────────────────────────────────────────────────────────────
function Board({ data, update }) {
  const [col, setCol] = useState("todo");
  const [text, setText] = useState("");
  const [menu, setMenu] = useState(null);          // a card's options
  const k = data.kanban;
  const add = () => {
    const t = text.trim(); if (!t) return;
    update(d => ({ ...d, kanban: { ...d.kanban, [col === "done" ? "todo" : col]: [...d.kanban[col === "done" ? "todo" : col], { id: uid("k"), text: t }] } }));
    setText("");
  };
  const move = (from, id, to) => update(d => {
    const card = d.kanban[from].find(c => c.id === id); if (!card) return d;
    return { ...d, kanban: { ...d.kanban, [from]: d.kanban[from].filter(c => c.id !== id), [to]: [...d.kanban[to], card] } };
  });
  const remove = (from, id) => update(d => ({ ...d, kanban: { ...d.kanban, [from]: d.kanban[from].filter(c => c.id !== id) } }));
  const toList = (from, card, listId) => update(d => ({ ...d,
    kanban: { ...d.kanban, [from]: d.kanban[from].filter(c => c.id !== card.id) },
    lists: d.lists.map(l => l.id !== listId ? l : { ...l, items: [...l.items, { id: uid("i"), text: card.text, done: false, children: [] }] }) }));
  const cards = k[col] || [];
  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
        {BOARD_COLS.map(c => (
          <button key={c.id} onClick={() => setCol(c.id)} style={{ border: `1.5px solid ${col === c.id ? SOLID : HAIR}`, borderRadius: 16,
            background: col === c.id ? "rgba(243,234,216,0.08)" : "transparent", padding: "10px 0 9px", cursor: "pointer", color: SOLID }}>
            <div style={T.big(24, col === c.id ? SOLID : DIM)}>{(k[c.id] || []).length}</div>
            <div style={{ ...T.label, fontSize: 11, marginTop: 5, color: col === c.id ? SOLID : FAINT }}>{c.name}</div>
          </button>
        ))}
      </div>
      {col !== "done" && (
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && add()}
            placeholder={`Add to ${BOARD_COLS.find(c => c.id === col).name.toLowerCase()}`}
            style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 14, padding: "13px 14px",
              color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
          <button onClick={add} aria-label="Add" style={{ width: 48, borderRadius: 14, border: "none", background: PAPER, color: BG, cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="plus" size={20} stroke={2.4}/></button>
        </div>
      )}
      <div style={{ marginTop: 12 }}>
        {cards.length === 0 && <div style={{ ...T.label, textAlign: "center", padding: "30px 0", lineHeight: 1.7 }}>{col === "done" ? "Nothing finished yet" : "Nothing here"}</div>}
        {cards.map((c, i) => {
          const idx = BOARD_COLS.findIndex(x => x.id === col);
          const next = BOARD_COLS[idx + 1];
          return (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 0", borderBottom: i === cards.length - 1 ? "none" : `1px solid ${HAIR}` }}>
              <button onClick={() => move(col, c.id, col === "done" ? "todo" : "done")} aria-label={col === "done" ? "Not done" : "Done"}
                style={{ width: 30, height: 30, borderRadius: 15, flexShrink: 0, cursor: "pointer", padding: 0,
                  border: col === "done" ? "none" : `1.5px solid rgba(243,234,216,0.3)`, background: col === "done" ? PAPER : "transparent",
                  display: "flex", alignItems: "center", justifyContent: "center", color: BG }}>
                {col === "done" && <svg width="14" height="14" viewBox="0 0 14 14"><path d="m2.5 7.5 3 3 6-7" fill="none" stroke={BG} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
              </button>
              <div onClick={() => setMenu({ col, card: c })} style={{ flex: 1, minWidth: 0, cursor: "pointer", fontFamily: FONT, fontSize: 15.5, fontWeight: 600,
                color: col === "done" ? FAINT : SOLID, textDecorationLine: col === "done" ? "line-through" : "none", wordBreak: "break-word" }}>{c.text}</div>
              {next && next.id !== "done" && (
                <button onClick={() => move(col, c.id, next.id)} style={{ ...BTN.quiet, padding: "7px 11px", fontSize: 10 }}>{next.name} ›</button>
              )}
            </div>
          );
        })}
        {col === "done" && cards.length > 0 && (
          <button onClick={() => update(d => ({ ...d, kanban: { ...d.kanban, done: [] } }))} style={{ ...BTN.quiet, width: "100%", marginTop: 16 }}>Clear done</button>
        )}
      </div>
      {menu && (
        <Sheet title="Task" onClose={() => setMenu(null)}>
          <CardEditor card={menu.card} onSave={(t) => { update(d => ({ ...d, kanban: { ...d.kanban, [menu.col]: d.kanban[menu.col].map(x => x.id === menu.card.id ? { ...x, text: t } : x) } })); }}/>
          <div style={{ ...T.label, margin: "18px 0 8px" }}>Move to</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {BOARD_COLS.filter(c => c.id !== menu.col).map(c => (
              <button key={c.id} onClick={() => { move(menu.col, menu.card.id, c.id); setMenu(null); }} style={BTN.chip(false)}>{c.name}</button>
            ))}
          </div>
          {data.lists.length > 0 && (
            <>
              <div style={{ ...T.label, margin: "18px 0 8px" }}>Move into a list</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {data.lists.map(l => <button key={l.id} onClick={() => { toList(menu.col, menu.card, l.id); setMenu(null); }} style={BTN.chip(false, l.color)}>{l.name}</button>)}
              </div>
            </>
          )}
          <button onClick={() => { remove(menu.col, menu.card.id); setMenu(null); }} style={{ ...BTN.quiet, width: "100%", marginTop: 22, color: BAD }}>Delete task</button>
        </Sheet>
      )}
    </div>
  );
}
function CardEditor({ card, onSave }) {
  const [t, setT] = useState(card.text);
  return (
    <textarea value={t} onChange={e => setT(e.target.value)} onBlur={() => t.trim() && t !== card.text && onSave(t.trim())} rows={2}
      style={{ width: "100%", boxSizing: "border-box", background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 14, padding: "13px 14px",
        color: SOLID, fontFamily: FONT, fontSize: 16, outline: "none", resize: "none" }}/>
  );
}

// ── LISTS: pages of bullets and sub-bullets ─────────────────────────────────
function Lists({ data, update }) {
  const [open, setOpen] = useState(null);
  const [name, setName] = useState("");
  const add = () => {
    const n = name.trim(); if (!n) return;
    update(d => ({ ...d, lists: [...d.lists, { id: uid("l"), name: n, color: LIST_COLORS[d.lists.length % LIST_COLORS.length], items: [] }] }));
    setName("");
  };
  const list = open && data.lists.find(l => l.id === open);
  if (list) return <ListPage list={list} data={data} update={update} onBack={() => setOpen(null)}/>;
  return (
    <div>
      {data.lists.length === 0 && <div style={{ ...T.label, textAlign: "center", padding: "24px 0", lineHeight: 1.8 }}>Make a page for anything: a trip, a project, groceries.<br/>Each page holds bullets and sub-bullets.</div>}
      {data.lists.map((l, i) => {
        const all = l.items.reduce((s, it) => s + 1 + it.children.length, 0);
        const done = l.items.reduce((s, it) => s + (it.done ? 1 : 0) + it.children.filter(c => c.done).length, 0);
        return (
          <div key={l.id} onClick={() => setOpen(l.id)} style={{ display: "flex", alignItems: "center", gap: 14, padding: "15px 0",
            borderBottom: i === data.lists.length - 1 ? "none" : `1px solid ${HAIR}`, cursor: "pointer" }}>
            <div style={{ width: 10, height: 34, borderRadius: 5, background: l.color, flexShrink: 0 }}/>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 21, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.name}</div>
              <div style={{ ...T.label, fontSize: 11, marginTop: 4 }}>{done}/{all} done</div>
            </div>
            <Icon name="next" size={18} color={FAINT}/>
          </div>
        );
      })}
      <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
        <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === "Enter" && add()} placeholder="New page"
          style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 14, padding: "13px 14px", color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
        <button onClick={add} aria-label="Add page" style={{ width: 48, borderRadius: 14, border: "none", background: PAPER, color: BG, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="plus" size={20} stroke={2.4}/></button>
      </div>
    </div>
  );
}

function ListPage({ list, update, onBack }) {
  const [text, setText] = useState("");
  const [subFor, setSubFor] = useState(null);
  const [subText, setSubText] = useState("");
  const [edit, setEdit] = useState(null);            // { id, parent, text }
  const [ask, setAsk] = useState(false);
  const mut = (fn) => update(d => ({ ...d, lists: d.lists.map(l => l.id === list.id ? fn(l) : l) }));
  const addItem = () => { const t = text.trim(); if (!t) return; mut(l => ({ ...l, items: [...l.items, { id: uid("i"), text: t, done: false, children: [] }] })); setText(""); };
  const addSub = (pid) => { const t = subText.trim(); if (!t) return;
    mut(l => ({ ...l, items: l.items.map(it => it.id !== pid ? it : { ...it, collapsed: false, children: [...it.children, { id: uid("i"), text: t, done: false }] }) }));
    setSubText(""); };
  const toggle = (id, pid) => { haptic(8); mut(l => ({ ...l, items: l.items.map(it => pid
    ? (it.id !== pid ? it : { ...it, children: it.children.map(c => c.id === id ? { ...c, done: !c.done } : c) })
    : (it.id === id ? { ...it, done: !it.done } : it)) })); };
  const del = (id, pid) => mut(l => ({ ...l, items: pid ? l.items.map(it => it.id !== pid ? it : { ...it, children: it.children.filter(c => c.id !== id) }) : l.items.filter(it => it.id !== id) }));
  const save = () => { if (!edit) return; const t = edit.text.trim(); setEdit(null); if (!t) return;
    if (edit.kind === "page") { mut(l => ({ ...l, name: t })); return; }
    mut(l => ({ ...l, items: l.items.map(it => edit.parent ? (it.id !== edit.parent ? it : { ...it, children: it.children.map(c => c.id === edit.id ? { ...c, text: t } : c) }) : (it.id === edit.id ? { ...it, text: t } : it)) })); };
  const toBoard = (id, pid) => update(d => {
    const l = d.lists.find(x => x.id === list.id); if (!l) return d;
    let texts = [];
    if (pid) { const p = l.items.find(i => i.id === pid); const c = p && p.children.find(c => c.id === id); if (c) texts = [c.text]; }
    else { const it = l.items.find(i => i.id === id); if (it) texts = [it.text, ...it.children.map(c => c.text)]; }
    const items = pid ? l.items.map(it => it.id !== pid ? it : { ...it, children: it.children.filter(c => c.id !== id) }) : l.items.filter(it => it.id !== id);
    return { ...d, lists: d.lists.map(x => x.id === list.id ? { ...x, items } : x), kanban: { ...d.kanban, todo: [...d.kanban.todo, ...texts.map(t => ({ id: uid("k"), text: t }))] } };
  });
  const circle = ({ on, small, onClick }) => (
    <button onClick={onClick} style={{ width: small ? 22 : 28, height: small ? 22 : 28, borderRadius: "50%", flexShrink: 0, padding: 0, cursor: "pointer",
      border: on ? "none" : `1.5px solid ${list.color}`, background: on ? list.color : "transparent", display: "flex", alignItems: "center", justifyContent: "center" }}>
      {on && <svg width="12" height="12" viewBox="0 0 14 14"><path d="m2.5 7.5 3 3 6-7" fill="none" stroke={BG} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></svg>}
    </button>
  );
  const text_ = ({ it, pid, small }) => edit && edit.id === it.id && edit.parent === pid
    ? <input autoFocus value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} onBlur={save} onKeyDown={e => e.key === "Enter" && save()}
        style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 10, padding: "8px 10px", color: SOLID, fontFamily: FONT, fontSize: small ? 14 : 15.5, outline: "none" }}/>
    : <div onClick={() => setEdit({ id: it.id, parent: pid, text: it.text })} style={{ flex: 1, minWidth: 0, fontFamily: FONT, fontSize: small ? 14 : 15.5, fontWeight: small ? 500 : 600,
        color: it.done ? FAINT : small ? DIM : SOLID, textDecorationLine: it.done ? "line-through" : "none", wordBreak: "break-word", cursor: "text" }}>{it.text}</div>;
  const mini = ({ icon, label, onClick }) => (
    <button onClick={onClick} aria-label={label} style={{ width: 30, height: 30, background: "transparent", border: "none", color: FAINT, cursor: "pointer", padding: 0, flexShrink: 0,
      display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name={icon} size={16}/></button>
  );
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
        <button onClick={onBack} aria-label="All pages" style={{ width: 40, height: 40, background: "transparent", border: "none", color: SOLID, cursor: "pointer", marginLeft: -8 }}><Icon name="back" size={22}/></button>
        {edit && edit.kind === "page"
          ? <input autoFocus value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} onBlur={save} onKeyDown={e => e.key === "Enter" && save()}
              style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: SOLID, fontFamily: DISPLAY, fontSize: 26, fontWeight: 600 }}/>
          : <div onClick={() => setEdit({ kind: "page", text: list.name })} style={{ flex: 1, minWidth: 0, fontFamily: DISPLAY, fontSize: 26, fontWeight: 600, color: list.color, cursor: "text" }}>{list.name}</div>}
        <button onClick={() => setAsk(true)} aria-label="Delete page" style={{ width: 40, height: 40, background: "transparent", border: "none", color: FAINT, cursor: "pointer" }}><Icon name="trash" size={19}/></button>
      </div>
      {list.items.map(it => (
        <div key={it.id} style={{ borderBottom: `1px solid ${HAIR}`, padding: "6px 0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0" }}>
            {circle({on: it.done, onClick: () => toggle(it.id, null)})}
            {text_({ it, pid: null })}
            {it.children.length > 0 && (
              <button onClick={() => mut(l => ({ ...l, items: l.items.map(x => x.id === it.id ? { ...x, collapsed: !x.collapsed } : x) }))}
                style={{ ...T.label, fontSize: 11, background: "rgba(243,234,216,0.07)", border: "none", borderRadius: 999, padding: "5px 8px", cursor: "pointer", color: DIM }}>
                {it.collapsed ? `+${it.children.length}` : "hide"}
              </button>
            )}
            {mini({ icon: "plus", label: "Add sub-bullet", onClick: () => { setSubFor(subFor === it.id ? null : it.id); setSubText(""); } })}
            {mini({ icon: "next", label: "Send to board", onClick: () => toBoard(it.id, null) })}
            {mini({ icon: "close", label: "Delete", onClick: () => del(it.id, null) })}
          </div>
          {!it.collapsed && it.children.map(c => (
            <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0 6px 38px" }}>
              {circle({small: true, on: c.done, onClick: () => toggle(c.id, it.id)})}
              {text_({ it: c, pid: it.id, small: true })}
              {mini({ icon: "next", label: "Send to board", onClick: () => toBoard(c.id, it.id) })}
              {mini({ icon: "close", label: "Delete", onClick: () => del(c.id, it.id) })}
            </div>
          ))}
          {subFor === it.id && (
            <div style={{ display: "flex", gap: 8, padding: "4px 0 8px 38px" }}>
              <input autoFocus value={subText} onChange={e => setSubText(e.target.value)} onKeyDown={e => e.key === "Enter" && addSub(it.id)} placeholder="Sub-bullet"
                style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 12, padding: "10px 12px", color: SOLID, fontFamily: FONT, fontSize: 14, outline: "none" }}/>
              <button onClick={() => addSub(it.id)} style={{ ...BTN.quiet, padding: "0 14px" }}>Add</button>
            </div>
          )}
        </div>
      ))}
      {list.items.length === 0 && <div style={{ ...T.label, textAlign: "center", padding: "20px 0" }}>No bullets yet</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && addItem()} placeholder="Add a bullet"
          style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 14, padding: "13px 14px", color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
        <button onClick={addItem} aria-label="Add bullet" style={{ width: 48, borderRadius: 14, border: "none", background: list.color, color: BG, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="plus" size={20} stroke={2.4}/></button>
      </div>
      <div style={{ ...T.label, fontSize: 11, textAlign: "center", marginTop: 12, lineHeight: 1.7 }}>Tap text to edit · + adds a sub-bullet · › sends it to the board</div>
      {ask && <Confirm title="Delete this page?" body={`"${list.name}" and everything on it will be gone.`}
        onYes={() => { setAsk(false); update(d => ({ ...d, lists: d.lists.filter(l => l.id !== list.id) })); onBack(); }} onNo={() => setAsk(false)}/>}
    </div>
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
  const [mode, setMode] = useState(() => { try { return localStorage.getItem("life-rpg-train-mode") || "up"; } catch { return "up"; } });
  const [picking, setPicking] = useState(false);
  useEffect(() => { try { localStorage.setItem("life-rpg-train-mode", mode); } catch {} }, [mode]);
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
  // ── RUNNING ──
  if (tm) {
    const color = ph.phase === "rest" ? "#8fa8e0" : ACCENT;
    const big = ph.phase === "up" ? fmtClock(el) : fmtClock(Math.ceil(ph.left));
    const phaseLen = ph.phase === "work" ? tm.work * 60 : ph.phase === "rest" ? tm.rest * 60 : 0;
    const frac = ph.phase === "up" ? (el % 60) / 60 : phaseLen ? 1 - ph.left / phaseLen : 1;
    const R = 128, C = 2 * Math.PI * R;
    const b = habit ? buildingById(habit.home) : null;
    return (
      <div style={{ padding: "0 18px 30px", minHeight: "100%", display: "flex", flexDirection: "column" }}>
        <div style={{ textAlign: "center", padding: "26px 0 0" }}>
          <div style={{ ...T.label, color: b ? b.color : FAINT }}>{b ? b.name : "Training"} · double XP</div>
          <div style={{ ...T.h1, fontSize: 34, marginTop: 8 }}>{habit ? habit.name : "Habit"}</div>
        </div>
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "20px 0" }}>
          <div style={{ position: "relative", width: 290, height: 290 }}>
            <svg width="290" height="290" style={{ position: "absolute", inset: 0 }}>
              <circle cx="145" cy="145" r={R} fill="none" stroke="rgba(243,234,216,0.07)" strokeWidth="10"/>
              <circle cx="145" cy="145" r={R} fill="none" stroke={tm.runningSince ? color : FAINT} strokeWidth="10" strokeLinecap="round"
                strokeDasharray={`${C * Math.max(0.002, frac)} ${C}`} transform="rotate(-90 145 145)" style={{ transition: "stroke-dasharray .25s linear" }}/>
            </svg>
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
              <div style={{ ...T.label, color: tm.runningSince ? color : ACCENT }}>
                {!tm.runningSince ? "Paused" : ph.phase === "up" ? "Counting up" : ph.phase === "work" ? (tm.rounds > 1 ? `Work · ${ph.round}/${tm.rounds}` : "Countdown") : `Rest · ${ph.round}/${tm.rounds}`}
              </div>
              <div style={{ ...T.big(68, tm.runningSince ? SOLID : FAINT), marginTop: 8 }}>{big}</div>
              {ph.phase !== "up" && <div style={{ ...T.label, marginTop: 10 }}>worked {fmtClock(ph.workDone)}</div>}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={pauseResume} style={{ ...BTN.outline, flex: 1 }}>{tm.runningSince ? "Pause" : "Resume"}</button>
          <button onClick={() => finish(false)} style={{ ...BTN.outline, flex: 1, background: PAPER, color: BG }}>Finish</button>
        </div>
        <button onClick={cancel} style={{ background: "none", border: "none", ...T.label, marginTop: 18, cursor: "pointer", padding: 8 }}>
          Throw this session away
        </button>
        <div style={{ ...T.label, fontSize: 11, textAlign: "center", marginTop: 4, lineHeight: 1.7, opacity: 0.8 }}>Keeps counting if you lock your phone or close the app</div>
      </div>
    );
  }

  // ── SETTING UP ──
  const todaySecs = (data.town.sessions || []).filter(s => s.dk === today).reduce((a, s) => a + s.sec, 0);
  const chosen = data.tasks.find(t => t.id === pick);
  const cb = chosen ? buildingById(chosen.home) : null;
  const totalMin = mode === "intervals" ? rounds * work + (rounds - 1) * rest : mode === "down" ? work : null;
  const startIt = () => {
    if (!pick) { setPicking(true); return; }
    if (mode === "down") { beep(660, 60); save({ habit: pick, mode: "intervals", work, rest: 0, rounds: 1, dk: today, acc: 0, runningSince: Date.now(), startedAt: Date.now() }); setNow(Date.now()); return; }
    start();
  };
  return (
    <div style={{ padding: "0 18px 40px" }}>
      <div style={{ padding: "22px 0 6px", display: "flex", alignItems: "flex-end" }}>
        <div style={{ flex: 1 }}>
          <div style={T.label}>Put the phone down</div>
          <div style={{ ...T.h1, fontSize: 34, marginTop: 6 }}>Train</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={T.big(30)}>{fmtMin(todaySecs / 60)}</div>
          <div style={{ ...T.label, marginTop: 3 }}>today</div>
        </div>
      </div>
      <div style={{ ...T.label, fontSize: 11.5, lineHeight: 1.7, marginTop: 6 }}>Time a habit for at least a minute and it pays its XP <span style={{ color: ACCENT }}>twice</span> today: a 6 XP habit becomes 12.</div>

      {/* which habit: one big row, opens a clean picker */}
      <button onClick={() => setPicking(true)} aria-label="Choose habit" style={{ width: "100%", marginTop: 22, background: "rgba(243,234,216,0.04)", border: `1px solid ${HAIR}`,
        borderLeft: `3px solid ${cb ? cb.color : HAIR}`, borderRadius: 18, padding: "16px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer", textAlign: "left", color: SOLID }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ ...T.label, fontSize: 11, color: cb ? cb.color : FAINT }}>{cb ? cb.name : "Habit"}</div>
          <div style={{ fontFamily: DISPLAY, fontSize: 24, fontWeight: 600, marginTop: 4,
            color: chosen ? SOLID : FAINT, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{chosen ? chosen.name : "Choose a habit"}</div>
        </div>
        <Icon name="next" size={20} color={FAINT}/>
      </button>

      {/* what kind of timer */}
      <div style={{ display: "flex", background: "rgba(243,234,216,0.07)", borderRadius: 999, padding: 3, marginTop: 14 }}>
        {[["up", "Count up"], ["down", "Countdown"], ["intervals", "Intervals"]].map(([k, l]) => (
          <button key={k} onClick={() => setMode(k)} style={{ flex: 1, border: "none", borderRadius: 999, padding: "11px 0", cursor: "pointer",
            fontFamily: MONO, fontSize: 12.5, fontWeight: 500,
            background: mode === k ? PAPER : "transparent", color: mode === k ? BG : DIM }}>{l}</button>
        ))}
      </div>

      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "30px 0 8px", minHeight: 210 }}>
        {mode === "up" && <>
          <div style={T.big(76, FAINT)}>0:00</div>
          <div style={{ ...T.label, marginTop: 14 }}>Runs until you tap finish</div>
        </>}
        {mode === "down" && <>
          <BigDial value={work} onChange={setWork} min={1} max={180} unit="min"/>
          <div style={{ display: "flex", gap: 6, marginTop: 18 }}>
            {[10, 20, 30, 45, 60].map(m => <button key={m} onClick={() => setWork(m)} style={{ ...BTN.chip(work === m, PAPER), padding: "8px 12px" }}>{m}</button>)}
          </div>
        </>}
        {mode === "intervals" && <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, width: "100%" }}>
            <SmallDial label="Work" value={work} onChange={setWork} min={1} max={120} unit="min"/>
            <SmallDial label="Rest" value={rest} onChange={setRest} min={0} max={30} unit="min"/>
            <SmallDial label="Rounds" value={rounds} onChange={setRounds} min={1} max={20} unit="×"/>
          </div>
          <div style={{ display: "flex", gap: 6, marginTop: 16, flexWrap: "wrap", justifyContent: "center" }}>
            {[[25,5,4,"Focus"],[50,10,2,"Deep work"],[1,1,10,"Sets"]].map(([w,r,n,l]) => (
              <button key={l} onClick={() => { setWork(w); setRest(r); setRounds(n); }} style={{ ...BTN.chip(work === w && rest === r && rounds === n, PAPER), padding: "8px 12px" }}>{l} {w}/{r}</button>
            ))}
          </div>
        </>}
        {totalMin != null && <div style={{ ...T.label, marginTop: 16 }}>{fmtMin(totalMin)} total{mode === "intervals" ? " · only work time counts" : ""}</div>}
      </div>

      <div style={{ display: "flex", justifyContent: "center", marginTop: 10 }}>
        <button onClick={startIt} aria-label="Start" style={{ width: 96, height: 96, borderRadius: 48, border: "none", cursor: "pointer",
          background: pick ? PAPER : "rgba(243,234,216,0.12)", color: pick ? BG : FAINT, display: "flex", alignItems: "center", justifyContent: "center",
          boxShadow: pick ? "0 10px 40px rgba(243,234,216,0.12)" : "none" }}>
          <Icon name="play" size={38} stroke={2.2}/>
        </button>
      </div>
      <div style={{ ...T.label, textAlign: "center", marginTop: 12 }}>{pick ? "Start" : "Choose a habit first"}</div>

      {picking && (
        <Sheet title="Which habit?" onClose={() => setPicking(false)}>
          {habits.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>Add a habit first.</div>}
          {(() => {
            const dueToday = (t) => isWeekly(t) ? weekReps(t, today) < weeklyTarget(t) : isDueOn(t, today);
            const row = (t, faded) => {
              const done = !isWeekly(t) && isDoneOn(t, today);
              const bb = buildingById(t.home);
              return (
                <div key={t.id} onClick={() => { setPick(t.id); setPicking(false); }} style={{ display: "flex", alignItems: "center", gap: 10, padding: "13px 0",
                  borderBottom: `1px solid ${HAIR}`, cursor: "pointer", opacity: faded ? 0.45 : 1 }}>
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: bb.color, flexShrink: 0 }}/>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: DISPLAY, fontSize: 20, fontWeight: 600, color: pick === t.id ? ACCENT : SOLID }}>{t.name}</div>
                    <div style={{ ...T.label, fontSize: 11, marginTop: 3 }}>{bb.name} · {xpFor(t.effort)} XP, {xpFor(t.effort) * 2} if timed{done ? " · done already" : ""}</div>
                  </div>
                  {pick === t.id && <svg width="16" height="16" viewBox="0 0 14 14"><path d="m2.5 7.5 3 3 6-7" fill="none" stroke={ACCENT} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                </div>
              );
            };
            const on = habits.filter(dueToday), off = habits.filter(t => !dueToday(t));
            const byB = (a, b) => BUILDING_IDS.indexOf(a.home) - BUILDING_IDS.indexOf(b.home);
            return <>
              <div style={{ ...T.label, color: ACCENT, margin: "6px 0 2px" }}>Due today</div>
              {on.length === 0 && <div style={{ ...T.body, padding: "10px 0" }}>Nothing due today.</div>}
              {on.sort(byB).map(t => row(t, false))}
              {off.length > 0 && <>
                <div style={{ ...T.label, margin: "22px 0 2px" }}>Not due today</div>
                <div style={{ ...T.label, fontSize: 11, lineHeight: 1.6, marginBottom: 4 }}>You can still train these. The XP goes to their building as usual.</div>
                {off.sort(byB).map(t => row(t, true))}
              </>}
            </>;
          })()}
        </Sheet>
      )}
    </div>
  );
}
function BigDial({ value, onChange, min, max, unit }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
      <button onClick={() => onChange(Math.max(min, value - 5))} aria-label="Less" style={{ width: 52, height: 52, borderRadius: 26, border: `1px solid ${HAIR}`, background: "transparent", color: SOLID, fontSize: 24, cursor: "pointer" }}>−</button>
      <div style={{ textAlign: "center", minWidth: 120 }}>
        <div style={T.big(76)}>{value}</div>
        <div style={{ ...T.label, marginTop: 4 }}>{unit}</div>
      </div>
      <button onClick={() => onChange(Math.min(max, value + 5))} aria-label="More" style={{ width: 52, height: 52, borderRadius: 26, border: `1px solid ${HAIR}`, background: "transparent", color: SOLID, fontSize: 24, cursor: "pointer" }}>+</button>
    </div>
  );
}
function SmallDial({ label, value, onChange, min, max, unit }) {
  return (
    <div style={{ background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 18, padding: "12px 6px", textAlign: "center" }}>
      <div style={{ ...T.label, fontSize: 11 }}>{label}</div>
      <div style={{ ...T.big(38), margin: "8px 0 2px" }}>{value}</div>
      <div style={{ ...T.label, fontSize: 11 }}>{unit}</div>
      <div style={{ display: "flex", justifyContent: "center", gap: 6, marginTop: 10 }}>
        <button onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Less ${label}`} style={{ width: 34, height: 34, borderRadius: 17, border: `1px solid ${HAIR}`, background: "transparent", color: SOLID, fontSize: 17, cursor: "pointer" }}>−</button>
        <button onClick={() => onChange(Math.min(max, value + 1))} aria-label={`More ${label}`} style={{ width: 34, height: 34, borderRadius: 17, border: `1px solid ${HAIR}`, background: "transparent", color: SOLID, fontSize: 17, cursor: "pointer" }}>+</button>
      </div>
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
  const heat = (m) => m <= 0 ? "rgba(243,234,216,0.06)" : m < 15 ? "rgba(238,180,95,0.30)" : m < 45 ? "rgba(238,180,95,0.55)" : m < 90 ? "rgba(238,180,95,0.8)" : ACCENT;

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
function CalendarScreen({ data, sim, today, onPickDay, onNight }) {
  const hasNight = (d) => d < today && sim && sim.nights.some(n => n.dk === d);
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
  const card = useRef(null);
  const due = data.tasks.filter(t => !t.archived && isDueOn(t, sel))
    .sort((a, b) => BUILDING_IDS.indexOf(a.home) - BUILDING_IDS.indexOf(b.home));
  // a day that hasn't happened yet has nothing done, even "avoid" habits
  const doneOn = (t, d) => d > today ? false : isDoneOn(t, d);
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
          const bg = s == null ? BG_UP : s >= 1 ? GOOD : s >= 0.5 ? ACCENT : s > 0 ? "rgba(232,120,95,0.6)" : "rgba(232,120,95,0.25)";
          return (
            <button key={dk} onClick={() => { setSel(dk); haptic(6); setTimeout(() => { try { card.current.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch {} }, 40); }} style={{ aspectRatio: "1 / 1", borderRadius: 10, border: dk === sel ? `2px solid ${SOLID}` : `1px solid ${HAIR}`,
              background: bg, color: s != null && s >= 0.5 ? "#15120a" : DIM, fontFamily: FONT, fontSize: 13, fontWeight: 600,
              cursor: "pointer", opacity: dk > today ? 0.35 : 1, position: "relative", padding: 0 }}>
              {Number(dk.slice(8))}
              {isPausedOn(data, dk) && <span style={{ position: "absolute", top: 3, right: 3 }}><Icon name="pause" size={9}/></span>}
            </button>
          );
        })}
      </div>
      <div ref={card} style={{ ...CARD, marginTop: 16, scrollMarginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
          <div style={T.h2}>{prettyDay(sel)}</div>
          <div style={T.small}>{paused ? "Paused · " : ""}{mins > 0 ? `${fmtMin(mins)} trained` : ""}</div>
        </div>
        {due.length > 0 && (() => {
          const n = due.filter(t => doneOn(t, sel)).length, pct = Math.round((n / due.length) * 100);
          return (
            <div style={{ margin: "12px 0 4px" }}>
              <div style={{ display: "flex", alignItems: "baseline", marginBottom: 7 }}>
                <div style={{ ...T.big(24, pct >= 100 ? GOOD : SOLID) }}>{pct}%</div>
                <div style={{ ...T.label, marginLeft: 8, flex: 1 }}>{n} of {due.length} done</div>
              </div>
              <Bar pct={pct} color={pct >= 100 ? GOOD : pct >= 50 ? ACCENT : BAD} h={6}/>
            </div>
          );
        })()}
        {hasNight(sel) && (
          <button onClick={() => onNight(sel)} style={{ ...BTN.ghost, background: BG_UP2, width: "100%", margin: "12px 0 6px", display: "flex", alignItems: "center", justifyContent: "center", gap: 9 }}>
            <Icon name="news" size={18} color={ACCENT}/>See that night in the village
          </button>
        )}
        {due.length === 0 && <div style={{ ...T.body, marginTop: 8 }}>Nothing was due.</div>}
        {due.map(t => (
          <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: `1px solid ${HAIR}` }}>
            <span style={{ width: 20, color: doneOn(t, sel) ? GOOD : sel < today ? BAD : FAINT, fontWeight: 900 }}>{doneOn(t, sel) ? "✓" : sel < today ? "✕" : "·"}</span>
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
//  SALES: doors, conversations, quotes and objections, by day and month
// ═══════════════════════════════════════════════════════════════════════════
// Saved in data.sales:
//   days: { "2026-12-18": { doors, convos, quotes, obj: { price: 2, … }, other: [{ id, text }] } }
//   cats: [{ id, name, hidden }]   (the objection buttons, in order)
// Nothing here touches habits, XP or the village.
const SALES_CATS = [
  { id: "price",    name: "Price" },
  { id: "think",    name: "Needs to think about it" },
  { id: "notint",   name: "Not interested" },
  { id: "ring",     name: "Has Ring / cameras" },
  { id: "has",      name: "Already has security" },
  { id: "spouse",   name: "Talk to spouse first" },
  { id: "renter",   name: "Renting / not the owner" },
  { id: "busy",     name: "Bad time / busy" },
  { id: "safe",     name: "Feels safe already" },
  { id: "contract", name: "Doesn't want a contract" },
];
const PIE_COLORS = ["#f2a93b", "#6cc49a", "#8fa8e0", "#e2622a", "#c9a2f2", "#5ec2c9", "#d95a4a",
  "#e0c45a", "#7fb0a0", "#d88fb8", "#a3b86c", "#b08f6c", "#6c8fb0", "#c97a5e"];
const OTHER_COLOR = "rgba(243,234,216,0.45)";

function salesOf(data) {
  const s = (data.sales && typeof data.sales === "object") ? data.sales : {};
  const cats = Array.isArray(s.cats) && s.cats.length ? s.cats : SALES_CATS;
  return { days: (s.days && typeof s.days === "object") ? s.days : {}, cats };
}
const EMPTY_DAY = { doors: 0, convos: 0, quotes: 0, obj: {}, other: [] };
function salesDay(data, dk) {
  const d = salesOf(data).days[dk] || {};
  return { ...EMPTY_DAY, ...d, obj: d.obj || {}, other: Array.isArray(d.other) ? d.other : [] };
}
// Change one day. Keeps the counts sensible: you can't talk to more people
// than doors you knocked, or quote more people than you talked to.
function setSalesDay(data, dk, fn) {
  const s = salesOf(data);
  let d = fn(salesDay(data, dk));
  const n = (x) => Math.max(0, Math.round(Number(x) || 0));
  d = { ...d, doors: n(d.doors), convos: n(d.convos), quotes: n(d.quotes) };
  return { ...data, sales: { ...(data.sales || {}), cats: s.cats, days: { ...s.days, [dk]: d } } };
}
const objTotal = (d) => Object.values(d.obj).reduce((a, b) => a + b, 0) + d.other.length;
const pctOf = (a, b) => b > 0 ? Math.round((a / b) * 100) : null;

// Every objection from a set of days, biggest first, as pie slices.
function objSlices(data, days) {
  const { cats } = salesOf(data);
  const counts = {}, others = {};
  for (const d of days) {
    for (const [k, v] of Object.entries(d.obj)) counts[k] = (counts[k] || 0) + v;
    for (const o of d.other) { const t = (o.text || "").trim() || "Other"; others[t] = (others[t] || 0) + 1; }
  }
  const slices = cats.map((c, i) => ({ id: c.id, name: c.name, n: counts[c.id] || 0, color: PIE_COLORS[i % PIE_COLORS.length] }))
    .filter(x => x.n > 0);
  const otherN = Object.values(others).reduce((a, b) => a + b, 0);
  if (otherN) slices.push({ id: "_other", name: "Other", n: otherN, color: OTHER_COLOR });
  slices.sort((a, b) => b.n - a.n);
  const otherList = Object.entries(others).sort((a, b) => b[1] - a[1]);
  return { slices, otherList, total: slices.reduce((a, x) => a + x.n, 0) };
}

function Pie({ slices, total, size = 170 }) {
  const r = size / 2, ir = r * 0.58;
  let a0 = -Math.PI / 2;
  const pt = (a, rad) => [r + rad * Math.cos(a), r + rad * Math.sin(a)];
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: "block" }}>
      {slices.length === 1 && <circle cx={r} cy={r} r={(r + ir) / 2} fill="none" stroke={slices[0].color} strokeWidth={r - ir}/>}
      {slices.length > 1 && slices.map(s => {
        const a1 = a0 + (s.n / total) * Math.PI * 2;
        const big = a1 - a0 > Math.PI ? 1 : 0;
        const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r), [x2, y2] = pt(a1, ir), [x3, y3] = pt(a0, ir);
        const d = `M${x0} ${y0} A${r} ${r} 0 ${big} 1 ${x1} ${y1} L${x2} ${y2} A${ir} ${ir} 0 ${big} 0 ${x3} ${y3}Z`;
        a0 = a1;
        return <path key={s.id} d={d} fill={s.color} stroke={BG_UP} strokeWidth="2"/>;
      })}
      <text x={r} y={r - 2} textAnchor="middle" fill={SOLID} style={{ fontFamily: DISPLAY, fontSize: 30, fontWeight: 600 }}>{total}</text>
      <text x={r} y={r + 16} textAnchor="middle" fill={FAINT} style={{ fontFamily: MONO, fontSize: 10.5, fontWeight: 500 }}>Objections</text>
    </svg>
  );
}
function ObjectionChart({ data, days, empty, onMakeCat }) {
  const { slices, otherList, total } = objSlices(data, days);
  if (!total) return <div style={{ ...T.body, padding: "6px 0" }}>{empty}</div>;
  return (
    <>
      <div style={{ display: "flex", justifyContent: "center", padding: "6px 0 14px" }}><Pie slices={slices} total={total}/></div>
      {slices.map((s, i) => (
        <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: i ? `1px solid ${HAIR}` : "none" }}>
          <span style={{ width: 12, height: 12, borderRadius: 3, background: s.color, flexShrink: 0 }}/>
          <div style={{ flex: 1, ...T.body, color: SOLID }}>{i === 0 && slices.length > 1 ? "★ " : ""}{s.name}</div>
          <div style={{ ...T.body, color: SOLID, fontWeight: 750 }}>{s.n}</div>
          <div style={{ ...T.label, width: 42, textAlign: "right" }}>{Math.round((s.n / total) * 100)}%</div>
        </div>
      ))}
      {otherList.length > 0 && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${HAIR}` }}>
          <div style={{ ...T.label, marginBottom: 6 }}>What "Other" was</div>
          {otherList.map(([text, n]) => (
            <div key={text} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0" }}>
              <div style={{ flex: 1, ...T.body, fontSize: 13.5 }}>"{text}"{n > 1 ? ` ×${n}` : ""}</div>
              {onMakeCat && text !== "Other" && (
                <button onClick={() => onMakeCat(text)} style={{ ...BTN.chip(false), padding: "5px 10px", fontSize: 11.5 }}>Make a button</button>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
function RateTile({ label, a, b, sub }) {
  const p = pctOf(a, b);
  return (
    <div style={{ ...CARD, padding: 12, flex: 1, minWidth: 0 }}>
      <div style={{ ...T.label, fontSize: 11 }}>{label}</div>
      <div style={{ ...T.big(26, p == null ? FAINT : SOLID), marginTop: 6 }}>{p == null ? "–" : `${p}%`}</div>
      <div style={{ ...T.small, fontSize: 10.5, marginTop: 4 }}>{sub}</div>
    </div>
  );
}
function Rates({ d }) {
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
      <RateTile label="Talk rate" a={d.convos} b={d.doors} sub="doors → convos"/>
      <RateTile label="Quote rate" a={d.quotes} b={d.convos} sub="convos → quotes"/>
      <RateTile label="Overall" a={d.quotes} b={d.doors} sub="doors → quotes"/>
    </div>
  );
}

// One big counter: − number +. The number can be typed in too.
function Counter({ label, value, color, onChange }) {
  const [txt, setTxt] = useState(null);
  return (
    <div style={{ ...CARD, padding: "12px 12px 10px", display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{ flex: 1 }}>
        <div style={{ ...T.label, color }}>{label}</div>
        <input value={txt ?? String(value)} inputMode="numeric" aria-label={label}
          onFocus={(e) => { setTxt(String(value)); setTimeout(() => e.target.select(), 0); }}
          onChange={(e) => setTxt(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
          onBlur={() => { if (txt !== null) { onChange(Number(txt) || 0); setTxt(null); } }}
          onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }}
          style={{ ...T.big(40), background: "transparent", border: "none", outline: "none", padding: 0, width: "100%", marginTop: 4 }}/>
      </div>
      <button onClick={() => { haptic(6); onChange(value - 1); }} disabled={value <= 0} aria-label={`One less ${label}`}
        style={{ ...BTN.ghost, width: 50, height: 50, padding: 0, fontSize: 24, color: value <= 0 ? FAINT : SOLID }}>−</button>
      <button onClick={() => { haptic(10); onChange(value + 1); }} aria-label={`One more ${label}`}
        style={{ ...BTN.solid, width: 64, height: 64, padding: 0, fontSize: 30, background: color, borderRadius: 18 }}>+</button>
    </div>
  );
}

function SalesScreen({ data, today, update }) {
  const [view, setView] = useState("day");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [sel, setSel] = useState(today);
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherTxt, setOtherTxt] = useState("");
  const [catsOpen, setCatsOpen] = useState(false);
  const { days, cats } = salesOf(data);
  const d = salesDay(data, sel);
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const lead = (dayOfWeek(first) + 6) % 7;
  const count = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let i = 1; i <= count; i++) cells.push(`${month}-${pad2(i)}`);
  const shift = (n) => { const dt = new Date(y, m - 1 + n, 1); setMonth(`${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}`); };
  const monthDays = cells.filter(Boolean).map(k => salesDay(data, k));
  const tot = monthDays.reduce((a, x) => ({ doors: a.doors + x.doors, convos: a.convos + x.convos, quotes: a.quotes + x.quotes }), { doors: 0, convos: 0, quotes: 0 });
  const worked = monthDays.filter(x => x.doors > 0 || x.convos > 0 || x.quotes > 0).length;
  const maxDoors = Math.max(1, ...monthDays.map(x => x.doors));

  const change = (fn) => update(dd => setSalesDay(dd, sel, fn));
  // Counting up keeps the funnel in order (a quote means you talked, a talk
  // means you knocked). Counting down never touches the other numbers.
  const setDoors = (v) => change(x => ({ ...x, doors: v }));
  const setConvos = (v) => change(x => ({ ...x, convos: v, doors: Math.max(x.doors, v) }));
  const setQuotes = (v) => change(x => ({ ...x, quotes: v, convos: Math.max(x.convos, v), doors: Math.max(x.doors, v) }));
  const addObj = (id, by) => change(x => {
    const n = Math.max(0, (x.obj[id] || 0) + by);
    const obj = { ...x.obj, [id]: n };
    if (!n) delete obj[id];
    const next = { ...x, obj };
    // logging an objection counts the conversation it came from
    if (by > 0 && objTotal(next) > x.convos) { next.convos = objTotal(next); next.doors = Math.max(x.doors, next.convos); }
    return next;
  });
  const addOther = () => {
    const text = otherTxt.trim();
    if (!text) return;
    change(x => {
      const next = { ...x, other: [...x.other, { id: "o" + Date.now().toString(36), text }] };
      if (objTotal(next) > x.convos) { next.convos = objTotal(next); next.doors = Math.max(x.doors, next.convos); }
      return next;
    });
    haptic(10); setOtherTxt(""); setOtherOpen(false);
  };
  const removeOther = (oid) => change(x => ({ ...x, other: x.other.filter(o => o.id !== oid) }));
  // Turns an "Other" answer into its own button, and moves every time you
  // logged it (on any day) over to that button, so nothing counts twice.
  const makeCat = (name) => update(dd => {
    const s = salesOf(dd);
    const same = (t) => (t || "").trim().toLowerCase() === name.trim().toLowerCase();
    const found = s.cats.find(c => same(c.name));
    const cat = found || { id: "c" + Date.now().toString(36), name };
    const days = {};
    for (const [k, v] of Object.entries(s.days)) {
      const other = Array.isArray(v.other) ? v.other : [];
      const n = other.filter(o => same(o.text)).length;
      days[k] = n ? { ...v, other: other.filter(o => !same(o.text)), obj: { ...(v.obj || {}), [cat.id]: ((v.obj || {})[cat.id] || 0) + n } } : v;
    }
    const cats = found ? s.cats.map(c => c.id === cat.id ? { ...c, hidden: false } : c) : [...s.cats, cat];
    return { ...dd, sales: { ...(dd.sales || {}), days, cats } };
  });
  const dropLastOther = () => change(x => ({ ...x, other: x.other.slice(0, -1) }));
  const shown = cats.filter(c => !c.hidden);
  const future = sel > today;

  return (
    <div style={{ padding: "0 16px 40px" }}>
      <div style={{ display: "flex", alignItems: "flex-end", padding: "18px 0 12px" }}>
        <div style={{ flex: 1 }}>
          <div style={T.label}>Door to door</div>
          <div style={{ ...T.h1, marginTop: 4 }}>Sales</div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {[["day", "Day"], ["month", "Month"]].map(([id, nm]) => (
            <button key={id} onClick={() => setView(id)} style={BTN.chip(view === id)}>{nm}</button>
          ))}
        </div>
      </div>

      {/* the calendar */}
      <div style={{ ...CARD, padding: 12 }}>
        <div style={{ display: "flex", alignItems: "center", paddingBottom: 10 }}>
          <button onClick={() => shift(-1)} aria-label="Month before" style={{ ...BTN.ghost, padding: "6px 12px" }}>‹</button>
          <div style={{ flex: 1, textAlign: "center", ...T.h2, fontSize: 17 }}>{MONTHS[m - 1]} {y}</div>
          <button onClick={() => shift(1)} aria-label="Month after" style={{ ...BTN.ghost, padding: "6px 12px" }}>›</button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4 }}>
          {["M","T","W","T","F","S","S"].map((l, i) => <div key={i} style={{ ...T.label, fontSize: 11, textAlign: "center", paddingBottom: 3 }}>{l}</div>)}
          {cells.map((k, i) => {
            if (!k) return <div key={i}/>;
            const x = salesDay(data, k);
            const on = k === sel;
            return (
              <button key={k} onClick={() => { setSel(k); setView("day"); }} aria-label={prettyDay(k)}
                style={{ aspectRatio: "1 / 1", borderRadius: 9, padding: 0, cursor: "pointer", position: "relative",
                  border: on ? `2px solid ${SOLID}` : `1px solid ${HAIR}`,
                  background: x.doors ? `rgba(238,180,95,${0.15 + 0.6 * (x.doors / maxDoors)})` : BG,
                  color: x.doors ? SOLID : DIM, opacity: k > today ? 0.35 : 1,
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontFamily: FONT }}>
                <span style={{ fontSize: 12.5, fontWeight: 800 }}>{Number(k.slice(8))}</span>
                {x.doors > 0 && <span style={{ fontFamily: MONO, fontSize: 10, fontWeight: 500, marginTop: 1 }}>{x.doors}</span>}
                {x.quotes > 0 && <span style={{ position: "absolute", top: 3, right: 4, width: 5, height: 5, borderRadius: 3, background: GOOD }}/>}
              </button>
            );
          })}
        </div>
        <div style={{ ...T.small, fontSize: 10.5, marginTop: 8, textAlign: "center" }}>Number = doors knocked · green dot = a quote sent</div>
      </div>

      {view === "day" && (
        <>
          <div style={{ display: "flex", alignItems: "baseline", margin: "20px 0 10px" }}>
            <div style={{ ...T.h2, flex: 1 }}>{sel === today ? "Today" : prettyDay(sel)}</div>
            {sel !== today && <button onClick={() => { setSel(today); setMonth(today.slice(0, 7)); }} style={{ ...BTN.chip(false), padding: "6px 11px" }}>Back to today</button>}
          </div>
          {future ? <div style={{ ...CARD, ...T.body }}>This day hasn't happened yet.</div> : (
            <>
              <div style={{ display: "grid", gap: 8 }}>
                <Counter label="Doors knocked" value={d.doors} color={ACCENT} onChange={setDoors}/>
                <Counter label="Conversations" value={d.convos} color="#8fa8e0" onChange={setConvos}/>
                <Counter label="Quotes sent" value={d.quotes} color={GOOD} onChange={setQuotes}/>
              </div>
              <Rates d={d}/>

              <div style={{ display: "flex", alignItems: "baseline", margin: "22px 0 8px" }}>
                <div style={{ ...T.label, flex: 1 }}>Objections · tap to log one</div>
                <button onClick={() => setCatsOpen(true)} style={{ ...BTN.chip(false), padding: "5px 10px", fontSize: 11.5 }}>Edit list</button>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 7 }}>
                {shown.map(c => {
                  const n = d.obj[c.id] || 0;
                  return (
                    <div key={c.id} style={{ display: "flex", borderRadius: 13, border: `1px solid ${n ? ACCENT : HAIR}`, background: n ? "rgba(238,180,95,0.12)" : BG_UP, overflow: "hidden" }}>
                      <button onClick={() => { haptic(8); addObj(c.id, 1); }}
                        style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", padding: "11px 10px", textAlign: "left", cursor: "pointer",
                          fontFamily: FONT, fontSize: 13, fontWeight: 600, color: SOLID, lineHeight: 1.25 }}>
                        {c.name}{n > 0 && <span style={{ color: ACCENT, fontWeight: 850 }}> · {n}</span>}
                      </button>
                      {n > 0 && (
                        <button onClick={() => addObj(c.id, -1)} aria-label={`One less ${c.name}`}
                          style={{ width: 34, background: "transparent", border: "none", borderLeft: `1px solid ${HAIR}`, color: DIM, fontSize: 18, cursor: "pointer" }}>−</button>
                      )}
                    </div>
                  );
                })}
                <div style={{ display: "flex", borderRadius: 13, border: `1px dashed ${d.other.length ? ACCENT : FAINT}`, background: d.other.length ? "rgba(238,180,95,0.12)" : "transparent", overflow: "hidden" }}>
                  <button onClick={() => setOtherOpen(true)} style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", padding: "11px 10px", textAlign: "left", cursor: "pointer",
                    fontFamily: FONT, fontSize: 13, fontWeight: 600, color: d.other.length ? SOLID : DIM }}>Other…{d.other.length > 0 && <span style={{ color: ACCENT, fontWeight: 850 }}> · {d.other.length}</span>}</button>
                  {d.other.length > 0 && (
                    <button onClick={dropLastOther} aria-label="One less Other"
                      style={{ width: 34, background: "transparent", border: "none", borderLeft: `1px solid ${HAIR}`, color: DIM, fontSize: 18, cursor: "pointer" }}>−</button>
                  )}
                </div>
              </div>
              {otherOpen && (
                <div style={{ ...CARD, marginTop: 8, display: "flex", gap: 8 }}>
                  <input autoFocus value={otherTxt} onChange={(e) => setOtherTxt(e.target.value)} placeholder="What did they say?"
                    onKeyDown={(e) => { if (e.key === "Enter") addOther(); }}
                    style={{ flex: 1, minWidth: 0, background: BG, border: `1px solid ${HAIR}`, borderRadius: 11, padding: "10px 12px", color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
                  <button onClick={addOther} style={{ ...BTN.solid, padding: "10px 14px" }}>Add</button>
                  <button onClick={() => { setOtherOpen(false); setOtherTxt(""); }} aria-label="Cancel" style={{ ...BTN.ghost, padding: "10px 12px" }}>✕</button>
                </div>
              )}
              {d.other.length > 0 && (
                <div style={{ marginTop: 8 }}>
                  {d.other.map(o => (
                    <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 4px" }}>
                      <div style={{ flex: 1, ...T.body, fontSize: 13.5 }}>Other: "{o.text}"</div>
                      <button onClick={() => makeCat(o.text)} style={{ ...BTN.chip(false), padding: "5px 10px", fontSize: 11.5 }}>Make a button</button>
                      <button onClick={() => removeOther(o.id)} aria-label="Remove" style={{ ...BTN.chip(false), padding: "5px 10px", fontSize: 11.5, color: BAD }}>Remove</button>
                    </div>
                  ))}
                </div>
              )}
              <div style={{ ...T.small, fontSize: 11, marginTop: 8, lineHeight: 1.5 }}>Logging an objection also counts the conversation. Adding a quote counts the conversation and the door too.</div>

              <div style={{ ...T.label, margin: "22px 0 8px" }}>{sel === today ? "Today's" : "That day's"} objections</div>
              <div style={CARD}><ObjectionChart data={data} days={[d]} empty="None logged yet. Tap a reason above after each no." onMakeCat={makeCat}/></div>
            </>
          )}
        </>
      )}

      {view === "month" && (
        <>
          <div style={{ ...T.h2, margin: "20px 0 10px" }}>{MONTHS[m - 1]} totals</div>
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}><NumTile label="Doors" value={tot.doors} labelColor={ACCENT}/></div>
            <div style={{ flex: 1, minWidth: 0 }}><NumTile label="Convos" value={tot.convos} labelColor="#8fa8e0"/></div>
            <div style={{ flex: 1, minWidth: 0 }}><NumTile label="Quotes" value={tot.quotes} labelColor={GOOD}/></div>
          </div>
          <Rates d={tot}/>
          <div style={{ ...T.small, marginTop: 8 }}>{worked ? `${worked} day${worked === 1 ? "" : "s"} worked · about ${Math.round(tot.doors / worked)} doors and ${(tot.quotes / worked).toFixed(1)} quotes a day` : "No days logged this month yet."}</div>

          <div style={{ ...T.label, margin: "22px 0 8px" }}>Doors each day</div>
          <div style={{ ...CARD, padding: "14px 12px 10px" }}>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 90 }}>
              {cells.filter(Boolean).map(k => {
                const x = salesDay(data, k);
                return (
                  <div key={k} onClick={() => { setSel(k); setView("day"); }} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", cursor: "pointer" }}>
                    <div style={{ height: `${(x.doors / maxDoors) * 100}%`, minHeight: x.doors ? 3 : 0, background: ACCENT, borderRadius: "3px 3px 0 0", position: "relative" }}>
                      {x.quotes > 0 && <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: `${(x.quotes / Math.max(1, x.doors)) * 100}%`, minHeight: 3, background: GOOD, borderRadius: 2 }}/>}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", ...T.label, fontSize: 10.5, marginTop: 6 }}><span>1</span><span>{count}</span></div>
            <div style={{ ...T.small, fontSize: 10.5, marginTop: 4 }}>Orange = doors · green = quotes · tap a day to open it</div>
          </div>

          <div style={{ ...T.label, margin: "22px 0 8px" }}>{MONTHS[m - 1]}'s objections</div>
          <div style={CARD}><ObjectionChart data={data} days={monthDays} empty="No objections logged this month." onMakeCat={makeCat}/></div>
        </>
      )}

      {catsOpen && <ObjectionList data={data} update={update} onClose={() => setCatsOpen(false)}/>}
    </div>
  );
}

// Add, rename, reorder and hide objection buttons. Hiding keeps the history.
function ObjectionList({ data, update, onClose }) {
  const { cats } = salesOf(data);
  const [name, setName] = useState("");
  const setCats = (fn) => update(dd => { const s = salesOf(dd); return { ...dd, sales: { ...(dd.sales || {}), days: s.days, cats: fn(s.cats) } }; });
  const add = () => {
    const nm = name.trim();
    if (!nm || cats.some(c => c.name.toLowerCase() === nm.toLowerCase())) return;
    setCats(cs => [...cs, { id: "c" + Date.now().toString(36), name: nm }]);
    setName("");
  };
  const move = (i, by) => setCats(cs => { const n = [...cs]; const j = i + by; if (j < 0 || j >= n.length) return cs; [n[i], n[j]] = [n[j], n[i]]; return n; });
  return (
    <Sheet title="Objection buttons" onClose={onClose}>
      <div style={{ ...T.body, marginBottom: 12 }}>Add a new one when you keep hearing the same thing. Hiding a button keeps everything already logged with it.</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New objection" onKeyDown={(e) => { if (e.key === "Enter") add(); }}
          style={{ flex: 1, minWidth: 0, background: BG, border: `1px solid ${HAIR}`, borderRadius: 11, padding: "11px 12px", color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
        <button onClick={add} style={{ ...BTN.solid, padding: "10px 16px" }}>Add</button>
      </div>
      <div style={{ ...CARD, padding: "2px 12px" }}>
        {cats.map((c, i) => (
          <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 0", borderBottom: i === cats.length - 1 ? "none" : `1px solid ${HAIR}`, opacity: c.hidden ? 0.45 : 1 }}>
            <input defaultValue={c.name} aria-label="Name"
              onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== c.name) setCats(cs => cs.map(x => x.id === c.id ? { ...x, name: v } : x)); }}
              style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", color: SOLID, fontFamily: FONT, fontSize: 14.5, fontWeight: 650, outline: "none", padding: "6px 0" }}/>
            <button onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" style={{ ...BTN.ghost, padding: "5px 9px", color: i === 0 ? FAINT : SOLID }}>↑</button>
            <button onClick={() => move(i, 1)} disabled={i === cats.length - 1} aria-label="Move down" style={{ ...BTN.ghost, padding: "5px 9px", color: i === cats.length - 1 ? FAINT : SOLID }}>↓</button>
            <button onClick={() => setCats(cs => cs.map(x => x.id === c.id ? { ...x, hidden: !x.hidden } : x))} style={{ ...BTN.chip(false), padding: "6px 10px", fontSize: 11.5 }}>{c.hidden ? "Show" : "Hide"}</button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
//  THE APP
// ═══════════════════════════════════════════════════════════════════════════
const TABS = [
  { id: "village", label: "Village", icon: "village" },
  { id: "today",   label: "Habits",  icon: "habits" },
  { id: "tasks",   label: "Tasks",   icon: "tasks" },
  { id: "train",   label: "Train",   icon: "train" },
  { id: "stats",   label: "Time",    icon: "time" },
  { id: "calendar",label: "Calendar",icon: "calendar" },
  { id: "sales",   label: "Sales",   icon: "door" },
];

// Tabs turned off in Settings. The village can't be: it's where Settings lives.
const hiddenTabs = (data) => (Array.isArray(data.settings.hiddenTabs) ? data.settings.hiddenTabs : []).filter(id => id !== "village");

// The whole screen's height. On an iPhone home-screen app the browser's
// own measurement can stop short of the bottom, leaving a gap under the
// tabs (and the large-viewport unit can overshoot it and hide them). The
// phone's screen size is the one number that is always right there, so use
// that when running from the home screen.
function screenNumbers() {
  try {
    const vv = window.visualViewport;
    return { inner: window.innerHeight, visual: vv ? Math.round(vv.height) : null, screen: screen.height,
      standalone: !!(window.navigator.standalone || window.matchMedia("(display-mode: standalone)").matches) };
  } catch { return {}; }
}
function useScreenHeight() {
  // The visible area, measured directly. Falls back to the window's height.
  const get = () => {
    try {
      const vv = window.visualViewport;
      const h = vv && vv.height ? vv.height : window.innerHeight;
      return Math.round(h) + "px";
    } catch { return "100%"; }
  };
  const [h, setH] = useState("100%");
  useEffect(() => {
    const on = () => setH(get());
    on();
    const t = setTimeout(on, 400);
    window.addEventListener("resize", on);
    window.addEventListener("orientationchange", on);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", on);
    return () => { clearTimeout(t); window.removeEventListener("resize", on); window.removeEventListener("orientationchange", on);
      if (window.visualViewport) window.visualViewport.removeEventListener("resize", on); };
  }, []);
  return h;
}

export default function App() {
  const { data, update, err, status, retry, reload } = useSave();
  const FULL_H = useScreenHeight();
  const [tab, setTab] = useState(() => { try { return (readTimer() && "train") || localStorage.getItem("life-rpg-tab") || "village"; } catch { return "village"; } });
  // don't open on a tab that's been turned off (unless its timer is running)
  const loaded = !!data;
  useEffect(() => { if (loaded && hiddenTabs(data).includes(tab) && !(tab === "train" && readTimer())) setTab("village"); }, [loaded]);
  const [clock, setClock] = useState(Date.now());
  const [dk, setDk] = useState(null);           // the day the Habits tab shows
  const [open, setOpen] = useState(null);       // a building
  const [edit, setEdit] = useState(undefined);  // { id } or { home } for new
  const [settings, setSettings] = useState(false);
  const [help, setHelp] = useState(false);
  const [villager, setVillager] = useState(null);
  const [sickOpen, setSickOpen] = useState(false);
  const [rehomeLater, setRehomeLater] = useState(false);
  const [reportShut, setReportShut] = useState(false);
  const [board, setBoard] = useState(false);    // the side quests
  const [report, setReport] = useState(null);   // a night to show: { dk, from }
  const [toastMsg, setToastMsg] = useState(null);

  // Paint the whole page dark, so no strip of another color shows at the
  // edges or when you pull the page past its end.
  useEffect(() => {
    try {
      paintTheme(data ? skyOf(data) : "night");
      document.body.style.overscrollBehavior = "none";
      document.documentElement.style.overscrollBehavior = "none";
      // iPhone home-screen apps with a see-through status bar report a
      // window that's shorter than the screen by the status bar's height,
      // and leave that strip at the bottom unused. Making the page itself
      // that much taller makes iOS hand the app the whole screen.
      document.documentElement.style.minHeight = "calc(100% + env(safe-area-inset-top, 0px))";
      document.body.style.minHeight = "100%";
      let m = document.querySelector('meta[name="theme-color"]');
      if (!m) { m = document.createElement("meta"); m.name = "theme-color"; document.head.appendChild(m); }
      m.content = THEMES[data ? skyOf(data) : "night"].bg;
    } catch {}
  }, [data ? skyOf(data) : "night"]);
  useEffect(() => { try { localStorage.setItem("life-rpg-tab", tab); } catch {} }, [tab]);
  // Give the village its starter decorations once (and refresh them when
  // the layout changes). Things you bought are never touched.
  useEffect(() => {
    if (!data || data.town.starter === STARTER_VERSION) return;
    if (data.town.starter >= 9) { update(d => ({ ...d, town: { ...d.town, starter: STARTER_VERSION, decor: clearDecor(moveOut(decorOf(d))) } })); return; }
    update(d => ({ ...d, town: { ...d.town, starter: STARTER_VERSION,
      decor: settleDecor(moveOut(spreadDecor(decorOf(d).filter(x => !x.free)))) } }));
  }, [data && data.town.starter]);
  useEffect(() => { const it = setInterval(() => setClock(Date.now()), 30000); return () => clearInterval(it); }, []);

  setSky(skyOf(data));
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
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, height: FULL_H, maxHeight: "100lvh", background: BG, color: SOLID, fontFamily: FONT,
      display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div key={tab} style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch",
        paddingTop: tab === "village" ? "env(safe-area-inset-top, 0px)" : 0, overscrollBehavior: "contain" }}>
        {tab !== "village" && <VillageScene tab={tab} sim={sim} sky={skyOf(data)}/>}
        <div style={{ maxWidth: 560, margin: "0 auto", minHeight: "100%" }}>
          {status === "failed" && (
            <div onClick={retry} style={{ margin: "10px 16px 0", padding: "10px 14px", borderRadius: 12, background: "rgba(232,120,95,0.15)",
              border: `1px solid ${BAD}`, ...T.body, color: SOLID, cursor: "pointer" }}>
              Your last change didn't save. Tap to try again.
            </div>
          )}
          {tab === "village" && <VillageScreen data={data} sim={sim} today={today} status={status} update={update}
            onTap={(id) => tap(id, today)} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}
            onOpen={(id) => id === "board" ? setBoard(true) : setOpen(id)} onSettings={() => setSettings(true)} onHelp={() => setHelp(true)} onReport={() => setReport({ dk: null, from: "village" })}
            onVillager={setVillager} onSick={() => setSickOpen(true)}/>}
          {tab === "tasks" && <TasksScreen data={data} update={update}/>}
          {["today", "train", "tasks"].includes(tab) && <div style={{ padding: "0 18px" }}><Tip id={tab === "today" ? "habits" : tab} data={data} update={update}/></div>}
          {tab === "today" && <TodayScreen data={data} today={today} dk={shownDay} setDk={setDk}
            onTap={tap} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}/>}
          {tab === "train" && <TrainScreen data={data} today={today} update={update} toast={toast}/>}
          {tab === "stats" && <StatsScreen data={data} today={today}/>}
          {tab === "sales" && <SalesScreen data={data} today={today} update={update}/>}
          {tab === "calendar" && <CalendarScreen data={data} sim={sim} today={today} onNight={(d) => setReport({ dk: d, from: "calendar" })} onPickDay={(d) => { setDk(d); setTab("today"); }}/>}
        </div>
      </div>

      <TabBar tab={tab} order={data.settings.tabOrder} hidden={hiddenTabs(data)} onPick={(id) => { setTab(id); if (id === "today") setDk(null); }}
        onReorder={(order) => update(d => ({ ...d, settings: { ...d.settings, tabOrder: order } }))}/>

      {open && <BuildingSheet data={data} sim={sim} id={open} dk={today} onClose={() => setOpen(null)}
        onTap={(id) => tap(id, today)} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}/>}
      {board && <BoardSheet data={data} today={today} update={update} onClose={() => setBoard(false)}/>}
      {edit !== undefined && <HabitEditor data={data} id={edit.id} home={edit.home}
        onSave={saveHabit} onDelete={deleteHabit} onMove={(id) => { update(d => habitToBoard(d, id)); setEdit(undefined); toast("Moved to side quests"); }} onClose={() => setEdit(undefined)}/>}
      {settings && <SettingsSheet data={data} today={today} update={update} onClose={() => setSettings(false)}/>}
      {help && <HelpSheet data={data} onClose={() => setHelp(false)}/>}
      {data.tasks.length === 0 && !data.settings.onboarded && (
        <Onboarding sim={sim} onDone={(chosen) => update(d => ({ ...d,
          settings: { ...d.settings, onboarded: true, lastReport: today },
          tasks: [...d.tasks, ...chosen.map((c, i) => ({ id: "h" + Date.now().toString(36) + i, name: c.name, home: c.home, effort: c.effort,
            days: [0,1,2,3,4,5,6], targetReps: 1, freq: "daily", completions: {}, createdAt: new Date().toISOString(), startDate: today, order: i }))] }))}/>
      )}
      {!reportShut && data.tasks.length > 0 && data.settings.lastReport !== today && sim.nights.some(n => n.dk === addDays(today, -1)) && (
        <MorningReport data={data} sim={sim} today={today} onVillager={(id) => { setReportShut(true); update(d => ({ ...d, settings: { ...d.settings, lastReport: today } })); setTab("village"); setVillager(id); }}
          onClose={() => { setReportShut(true); update(d => ({ ...d, settings: { ...d.settings, lastReport: today } })); setTab("village"); }}/>
      )}
      {report && (
        <MorningReport data={data} sim={sim} today={today} dk={report.dk} closeText={report.from === "calendar" ? "Back to calendar" : "Close"}
          onVillager={(id) => { setReport(null); setTab("village"); setVillager(id); }} onClose={() => setReport(null)}/>
      )}
      {!rehomeLater && !edit && data.tasks.some(t => !t.archived && t.home === "hall") && (
        <RehomeSheet data={data} update={update} onClose={() => setRehomeLater(true)}/>
      )}
      {sickOpen && <SickSheet data={data} sim={sim} today={today} onClose={() => setSickOpen(false)} onVillager={(id) => { setSickOpen(false); setVillager(id); }}/>}
      {villager && <VillagerSheet data={data} sim={sim} id={villager} today={today} update={update} onClose={() => setVillager(null)}/>}
      {toastMsg && (
        <div style={{ position: "fixed", left: 16, right: 16, bottom: "calc(env(safe-area-inset-bottom, 0px) + 76px)", zIndex: 90,
          display: "flex", justifyContent: "center", pointerEvents: "none" }}>
          <div style={{ background: PAPER, color: BG, borderRadius: 14, padding: "12px 16px", fontFamily: FONT, fontSize: 14, fontWeight: 600,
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

// ── THE VIEW FROM EACH PAGE ────────────────────────────────────────────────
// A strip of the village across the top of every tab: your own building at its
// real level, under the same sky, with your villagers walking by.
const SCENE_OF = { today: "hall", tasks: "library", train: "dojo", stats: "inn", calendar: "bath", sales: "ramen" };
const SCENE_H = 116;
function drawScene(x, W, H, id, lv) {
  const night = SKY === "night", land = H - 34, g = x.createLinearGradient(0, 0, 0, land);
  for (const [p, c] of night ? [[0, "#1a2142"], [0.55, "#343a68"], [1, "#7a5a74"]] : [[0, "#5f8f98"], [0.55, "#93b3a4"], [1, "#dcc59a"]]) g.addColorStop(p, c);
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  if (night) for (let i = 0; i < 34; i++) { x.beginPath(); x.arc(rnd(i, 1, "st") * W, rnd(i, 2, "st") * land * 0.62, 0.4 + rnd(i, 3, "st") * 0.7, 0, 7); x.fillStyle = `rgba(255,244,214,${0.25 + rnd(i, 4, "st") * 0.5})`; x.fill(); }
  { const X = W * 0.2, Y = land - 58, r = night ? 11 : 13, q = x.createRadialGradient(X, Y, r * 0.6, X, Y, r * 4.4); q.addColorStop(0, night ? "rgba(255,236,190,0.36)" : "rgba(255,240,200,0.55)"); q.addColorStop(1, "rgba(255,236,190,0)"); x.fillStyle = q; x.fillRect(X - 70, Y - 70, 140, 140); x.beginPath(); x.arc(X, Y, r, 0, 7); x.fillStyle = night ? "#f6e7c2" : "#fbeecb"; x.fill(); }
  [[30, 14, night ? "#4a4a76" : "#8fae9f"], [19, 9, night ? "#35395f" : "#739a80"], [9, 5, night ? "#283152" : "#5b8463"]].forEach(([h, a, c], k) => { x.beginPath(); x.moveTo(0, H); for (let X = 0; X <= W; X += 4) x.lineTo(X, land - h - Math.sin(X * 0.013 * (1 + k * 0.4) + k * 2.1) * a - Math.sin(X * 0.031 + k) * a * 0.4); x.lineTo(W, H); x.closePath(); x.fillStyle = c; x.fill(); });
  x.fillStyle = night ? "#34503f" : "#7f9a5c"; x.fillRect(0, land - 2, W, H); x.fillStyle = night ? "#565673" : "#b3a27f"; x.beginPath(); x.ellipse(W / 2, land + 21, W * 0.7, 9, 0, 0, 7); x.fill();
  const stand = (kind, X, Y, s) => { const e = thingPic(kind); x.drawImage(e.cv, X - e.ox * s, Y - e.oy * s, e.w * s, e.h * s); };
  for (let i = 0; i < W / 26; i++) { const X = 6 + i * 27 + rnd(i, 1, id) * 10; if (Math.abs(X - W * 0.73) > 60) stand(rnd(i, 2, id) < 0.4 ? "tree-2" : "tree-4", X, land + 1 + rnd(i, 3, id) * 4, 0.42 + rnd(i, 4, id) * 0.14); }
  const e = buildingPic(id, lv, false), s = Math.min(0.62, (land - 20) / Math.max(90, -e.box.t)), X = W * 0.73, Y = land + 12 - Math.min(40, e.box.b * 0.4) * s;
  x.drawImage(e.cv, X - e.ox * s, Y - e.oy * s, e.w * s, e.h * s);
  stand("tree-2", W * 0.44, land + 9, 0.72); stand("street-lamp", W * 0.54, land + 13, 0.66); stand("street-lamp", W * 0.08, land + 13, 0.66); stand("bush", W * 0.94, land + 10, 0.7);
}
function VillageScene({ tab, sim, sky }) {
  const ref = useRef(null), id = SCENE_OF[tab] || "hall", lv = id === "hall" ? sim.ledger.hallLv : (sim.ledger.levels[id] || 0);
  const who = useRef([]); who.current = sim.villagers.filter(v => !v.sick).slice(0, 12).map(lookOf);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const r = cv.getBoundingClientRect(), W = Math.max(280, r.width), H = r.height || SCENE_H, D = Math.min(2, window.devicePixelRatio || 1);
    const back = document.createElement("canvas"); cv.width = back.width = Math.round(W * D); cv.height = back.height = Math.round(H * D);
    const b = back.getContext("2d"); b.scale(D, D); b.imageSmoothingQuality = "high"; drawScene(b, W, H, id, lv);
    const x = cv.getContext("2d"), still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches, t0 = performance.now();
    const step = () => {
      if (document.hidden) return;
      const t = (performance.now() - t0) / 1000; x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(back, 0, 0); x.setTransform(D, 0, 0, D, 0, 0); x.imageSmoothingQuality = "high";
      const L = who.current;
      for (let k = 0; k < Math.min(3, L.length); k++) { const span = W + 120, go = (t * (15 + k * 2.5) + (0.2 + k * 0.31) * span), lap = Math.floor(go / span), dir = k % 2 ? -1 : 1, X = dir > 0 ? go % span - 60 : W + 60 - go % span, Y = H - 14 + k * 3; x.fillStyle = "rgba(14,18,26,0.28)"; x.beginPath(); x.ellipse(X, Y + 0.5, 7, 2.6, 0, 0, 7); x.fill(); drawVillager(x, L[(k + lap * 3) % L.length], dir > 0 ? "east" : "west", (go / (strideOf(L[(k + lap * 3) % L.length]) * 1.27)) % 1, X, Y, 0.95); }
      for (let i = 0; i < 9; i++) { const p = (t * (0.05 + rnd(i, 1, "pt") * 0.04) + rnd(i, 2, "pt")) % 1; x.save(); x.translate(((rnd(i, 3, "pt") + p * 0.35) % 1) * W + Math.sin(t + i) * 5, p * H); x.rotate(t + i); x.beginPath(); x.ellipse(0, 0, 2.2, 1.2, 0, 0, 7); x.fillStyle = `rgba(240,184,204,${0.75 * Math.sin(p * 3.14)})`; x.fill(); x.restore(); }
    };
    step(); if (still) return;
    const h = setInterval(step, 70); return () => clearInterval(h);
  }, [id, lv, sky]);
  return <canvas ref={ref} aria-hidden="true" style={{ display: "block", width: "100%", height: `calc(${SCENE_H}px + env(safe-area-inset-top, 0px))`,
    WebkitMaskImage: "linear-gradient(#000 80%, transparent)", maskImage: "linear-gradient(#000 80%, transparent)" }}/>;
}

// ── THE TAB BAR ────────────────────────────────────────────────────────────
// Tap to switch. Press and hold one to pick it up, slide it along, let go
// to drop it in its new place. The order is saved with everything else.
function orderedTabs(order) {
  const ids = Array.isArray(order) ? order.filter(id => TABS.some(t => t.id === id)) : [];
  TABS.forEach(t => { if (!ids.includes(t.id)) ids.push(t.id); });
  return ids.map(id => TABS.find(t => t.id === id));
}
function TabBar({ tab, order, hidden, onPick, onReorder }) {
  // the tab you're on always shows, so there's always a way back
  const off = hidden.filter(id => id !== tab).join(), shown = () => orderedTabs(order).filter(t => !off.split(",").includes(t.id));
  const [tabs, setTabs] = useState(shown);
  const [drag, setDrag] = useState(null);          // id being moved
  const timer = useRef(0), startX = useRef(0), moved = useRef(false), bar = useRef(null);
  useEffect(() => { if (!drag) setTabs(shown()); }, [order, drag, off]);
  const down = (id, e) => {
    startX.current = e.clientX; moved.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setDrag(id); haptic(15); }, 450);
  };
  const move = (e) => {
    if (!drag) { if (Math.abs(e.clientX - startX.current) > 10) clearTimeout(timer.current); return; }
    moved.current = true;
    const r = bar.current.getBoundingClientRect();
    const i = Math.max(0, Math.min(tabs.length - 1, Math.floor(((e.clientX - r.left) / r.width) * tabs.length)));
    const from = tabs.findIndex(t => t.id === drag);
    if (i !== from) { const n = [...tabs]; const [x] = n.splice(from, 1); n.splice(i, 0, x); setTabs(n); haptic(6); }
  };
  const justDragged = useRef(false);
  const up = () => {
    clearTimeout(timer.current);
    if (drag) { let i = 0; onReorder(orderedTabs(order).map(t => tabs.some(x => x.id === t.id) ? tabs[i++].id : t.id)); setDrag(null); justDragged.current = true; }
  };
  if (tabs.length < 2) return null;                // only the village left: no bar needed
  return (
    <nav ref={bar} onPointerMove={move} onPointerLeave={() => clearTimeout(timer.current)}
      style={{ flexShrink: 0, display: "flex", background: BG, borderTop: `1px solid ${HAIR}`,
        // the home-bar area on iPhones is tall; tuck the tabs into the top of it
        paddingBottom: "max(4px, calc(env(safe-area-inset-bottom, 0px) - 16px))",
        touchAction: drag ? "none" : "auto", position: "relative" }}>
      {drag && <div style={{ position: "absolute", top: -26, left: 0, right: 0, textAlign: "center", ...T.label, fontSize: 11, color: ACCENT, pointerEvents: "none" }}>Slide to move · let go to drop</div>}
      {tabs.map(t => {
        const on = tab === t.id, lifted = drag === t.id;
        return (
          <button key={t.id} onPointerDown={(e) => down(t.id, e)} onPointerUp={up} onContextMenu={e => e.preventDefault()}
            onClick={() => { if (justDragged.current) { justDragged.current = false; return; } onPick(t.id); }}
            style={{ flex: 1, background: lifted ? "rgba(243,234,216,0.08)" : "transparent", border: "none", padding: "10px 0 6px", cursor: "pointer",
              color: on || lifted ? SOLID : FAINT, fontFamily: FONT, position: "relative", borderRadius: 14,
              transform: lifted ? "translateY(-6px) scale(1.08)" : "none", transition: "transform .15s",
              WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none", touchAction: "manipulation" }}>
            {on && !drag && <div style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 22, height: 2, borderRadius: 1, background: ACCENT }}/>}
            <div style={{ display: "flex", justifyContent: "center" }}><Icon name={t.icon} size={22} stroke={on ? 2.1 : 1.7}/></div>
            <div style={{ fontFamily: MONO, fontSize: 9.5, fontWeight: 500, marginTop: 5 }}>{t.label}</div>
          </button>
        );
      })}
    </nav>
  );
}
