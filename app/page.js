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
  { id: "tree-3",         name: "Maple",          price: 40,  kind: "Plants" },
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
      const born0 = bornOn(t);
      if (born0 && dk < born0) continue;       // before it was active: nothing counts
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
          if (!born || weekStart(dk) >= weekStart(born)) {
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

// ── TONIGHT ────────────────────────────────────────────────────────────────
// How open each building is on a day: the share of its habits due that day
// that you did. null means none were due: a rest day for that building, and
// its need is left alone that night.
// How much of a building's work you did on a day, weighted by XP: a 10 XP
// habit done and a 6 + 8 XP pair missed is 10 of 24, not 1 of 3.
function dayWork(data, buildingId, dk) {
  let due = 0, done = 0, n = 0, nd = 0;
  for (const t of data.tasks) {
    if (t.home !== buildingId || t.archived) continue;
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
function newVillager(serial, dk) {
  const needs = {}; NEEDS.forEach(n => needs[n.id] = START_NEED);
  return { id: "v" + serial, name: NAMES[serial % NAMES.length] + (serial >= NAMES.length ? " " + (Math.floor(serial / NAMES.length) + 1) : ""),
    serial, needs, sick: false, since: dk, pride: 0, log: [],
    fav: favOf(serial), trait: TRAITS[favOf(serial)][0], about: TRAITS[favOf(serial)][1], birthday: birthdayOf(serial),
    friends: [], friendBonus: 0, bdayBonus: 0 };
}

function simulate(data, today, led) {
  const L = led || ledger(data, today);
  const built = builtSet(data);
  const founded = data.town.founded;
  let serial = 0;
  let vs = [];
  for (let i = 0; i < START_POP; i++) vs.push(newVillager(serial++, founded));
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
              vs.push({ ...back, needs, sick: false, pride: 0, friendBonus: 0, bdayBonus: 0, since: dk, letter: undefined, leftOn: undefined });
              events.push({ dk, kind: "returned", name: back.name });
            } else {
              const v = newVillager(serial++, dk);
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
  const P = (a, b, z = 0) => [(a - b) * 32, (a + b) * 16 - z];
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
      if (o.patch) for (const [s, t, r] of o.patch) { const [X, Y] = pt(f, s, t); x.beginPath(); x.ellipse(X, Y, r, r * 0.55, f === "y" ? 0.45 : -0.45, 0, 7); x.fillStyle = f === "y" ? "#2e261f" : "#6f7d44"; x.fill(); }
    }
    const cap = lighter(col, 0.14);
    for (const [f, s] of [["y", 0], ["y", 1], ["x", 0]]) { if (o.gable) break; const l = run(t => pt(f, s, t)); line(l, darker(col, 0.4), 5); line(l.map(([X, Y]) => [X, Y - 1]), cap, 3); }
    const top = [[I[0], I[1]], [I[2], I[1]], [I[2], I[3]], [I[0], I[3]]].map(([a, b]) => P(a, b, z + h));
    if (Math.abs(I[2] - I[0]) < 0.1 || Math.abs(I[3] - I[1]) < 0.1) {
      const a = P(I[0], I[1], z + h), b = P(I[2], I[3], z + h);
      line([a, b], darker(col, 0.4), 8); line([[a[0], a[1] - 2], [b[0], b[1] - 2]], cap, 5);
      for (const q of [a, b]) { x.beginPath(); x.arc(q[0], q[1] - 4, 4, 0, 7); x.fillStyle = o.gold ? "#e8bb4a" : darker(col, 0.25); x.fill(); if (o.gold > 1) line([[q[0], q[1] - 6], [q[0] + (q === a ? -5 : 5), q[1] - 15]], "#e8bb4a", 3.5); }
    } else poly(top, darker(col, 0.3));
  };
  const lantern = (a, b, z, col, r = 5) => {
    const [X, Y] = P(a, b, z);
    if (x.lights) x.lights.push([X * 0.9 * (flip ? -1 : 1), Y * 0.9, r * 0.9, col]);
    line([[X, Y - r - 5], [X, Y - r]], "#33261c", 1.2);
    x.beginPath(); x.ellipse(X, Y, r, r * 1.25, 0, 0, 7); x.fillStyle = col; x.fill(); x.strokeStyle = darker(col, 0.3); x.lineWidth = 0.8; x.stroke();
    x.beginPath(); x.ellipse(X - r * 0.25, Y, r * 0.4, r * 0.85, 0, 0, 7); x.fillStyle = "rgba(255,236,180,0.55)"; x.fill();
    x.fillStyle = "#33261c"; x.fillRect(X - r * 0.6, Y - r * 1.4, r * 1.2, 1.8); x.fillRect(X - r * 0.6, Y + r * 1.1, r * 1.2, 1.8);
  };
  return { x, P, lit, poly, line, pane, box, sign, roof, lantern, on };
}

// w = how wide, deep = depth for its width, tall = wall height, over = how far
// the eaves reach, gable = which side the roof's pointed end faces.
const LOOKS = {
  hall:    { roof: "#465469", wall: "#f7f0e0", trim: "#54392a", cloth: "#d9a838", floors: [1, 1, 2, 3, 3, 4], w: 1.0,  deep: 1.8,  tall: 44, over: 0.32, pitch: 46, base: 20 },
  ramen:   { roof: "#b9503a", wall: "#f2e0bf", trim: "#643e28", cloth: "#cf3b2c", floors: [1, 1, 1, 2, 2, 2], w: 1.02, deep: 1.5,  tall: 45, over: 0.34, pitch: 40, base: 9,  gable: "x" },
  inn:     { roof: "#8a5f3f", wall: "#f3e5c9", trim: "#553828", cloth: "#e0913c", floors: [1, 1, 2, 2, 2, 3], w: 1.04, deep: 1.7,  tall: 43, over: 0.3,  pitch: 34, base: 11, even: true },
  clinic:  { roof: "#578c6c", wall: "#fbf8ee", trim: "#6b5640", cloth: "#4a9c74", floors: [1, 1, 1, 1, 2, 2], w: 0.98, deep: 1.7,  tall: 46, over: 0.28, pitch: 44, base: 11, gable: "y" },
  dojo:    { roof: "#4d4244", wall: "#f1e4ca", trim: "#b04331", cloth: "#b53a2c", floors: [1, 1, 1, 1, 1, 2], w: 1.12, deep: 1.6,  tall: 47, over: 0.42, pitch: 48, base: 13 },
  library: { roof: "#5269a3", wall: "#f4ecdb", trim: "#463d47", cloth: "#6482c9", floors: [1, 1, 2, 2, 3, 3], w: 0.92, deep: 1.85, tall: 45, over: 0.26, pitch: 46, base: 11, gable: "y" },
  bath:    { roof: "#448b94", wall: "#efe2c8", trim: "#60442f", cloth: "#3f9fae", floors: [1, 1, 1, 2, 2, 2], w: 0.9,  deep: 1.8,  tall: 44, over: 0.32, pitch: 38, base: 9,  gable: "x" },
};
// The badge over each door, drawn white on the building's colour.
function crest(x, id, r) {
  const k = r / 10; x.save(); x.scale(k, k); x.strokeStyle = "#fffaf0"; x.fillStyle = "#fffaf0"; x.lineWidth = 1.8; x.lineCap = "round"; x.lineJoin = "round"; x.beginPath();
  if (id === "ramen") { x.moveTo(-6, 0); x.lineTo(6, 0); x.arc(0, 0, 6, 0, Math.PI); x.fill(); x.beginPath(); x.moveTo(-1, -2); x.lineTo(4, -7); x.moveTo(2, -2); x.lineTo(6, -6); x.stroke(); }
  else if (id === "inn") { x.arc(0, 0, 6, 0.6, 4.9); x.quadraticCurveTo(-3, 0, 5, 3.4); x.fill(); }
  else if (id === "clinic") { x.fillRect(-2, -6, 4, 12); x.fillRect(-6, -2, 12, 4); }
  else if (id === "dojo") { x.moveTo(-5.5, 0); x.lineTo(5.5, 0); x.moveTo(-5, -4); x.lineTo(-5, 4); x.moveTo(5, -4); x.lineTo(5, 4); x.lineWidth = 2.6; x.stroke(); }
  else if (id === "library") { x.moveTo(0, -4); x.quadraticCurveTo(-4, -6, -7, -4); x.lineTo(-7, 4); x.quadraticCurveTo(-4, 2, 0, 5); x.quadraticCurveTo(4, 2, 7, 4); x.lineTo(7, -4); x.quadraticCurveTo(4, -6, 0, -4); x.lineTo(0, 5); x.stroke(); }
  else if (id === "bath") { for (const d of [-4, 0, 4]) { x.moveTo(d, 1); x.bezierCurveTo(d - 3, -2, d + 3, -4, d, -7); } x.moveTo(-6, 3); x.quadraticCurveTo(0, 9, 6, 3); x.stroke(); }
  else { for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? 2.8 : 6.8; x.lineTo(Math.cos(a) * q, Math.sin(a) * q); } x.closePath(); x.fill(); }
  x.restore();
}

const FRONT = 1.7;                  // where every front wall stands, in tiles from the plot's middle
function drawBuilding(x, id, lv, flip) {
  x.save(); x.scale(flip ? -0.9 : 0.9, 0.9);
  const { P, lit, poly, line, pane, box, sign, roof, lantern } = isoPen(x, flip);
  const L = LOOKS[id], old = lv === 0, worn = (c) => old ? mixHex(c, "#857b64", 0.5) : c;
  const col = worn(L.roof), wall = old ? "#cdc0a2" : L.wall, trim = worn(L.trim), cloth = worn(L.cloth);
  const W = [1.3, 1.42, 1.54, 1.64, 1.72, 1.8][lv] * L.w, D = W * L.deep, F = FRONT, B = F - D;
  const stone = old ? "#8b8878" : "#a9a496", base = L.base * (old ? 0.7 : lv >= 3 ? 1.25 : 1);

  // soft shade on the ground
  const shadow = [[-W - 0.3, B - 0.2], [W + 0.75, B + 0.1], [W + 0.75, F + 0.6], [-W - 0.2, F + 0.45]].map(q => P(...q));
  x.beginPath(); shadow.forEach((q, i) => i ? x.lineTo(...q) : x.moveTo(...q)); x.closePath(); x.fillStyle = "rgba(38,48,24,0.22)"; x.fill();

  // stone base, with the steps in the middle of the front
  box(-W - 0.22, B - 0.15, W + 0.22, F + 0.3, 0, base, stone, lighter(stone, 0.28));
  for (const k of [0.33, 0.66]) line([P(-W - 0.22, F + 0.3, base * k), P(W + 0.22, F + 0.3, base * k), P(W + 0.22, B - 0.15, base * k)], "rgba(60,56,46,0.28)", 0.8);
  const steps = base > 16 ? 4 : 3, sw = lv >= 4 ? 0.62 : 0.52, run = 0.86 / steps;
  for (let i = 0; i < steps; i++) { const y1 = F + 0.3 + (steps - i) * run, z = base * (i + 1) / (steps + 1); box(-sw, F + 0.3, sw, y1, 0, z, darker(stone, 0.08), lighter(stone, 0.5)); }
  for (const s of [-1, 1]) box(s * sw - 0.07, F + 0.3, s * sw + 0.07, F + 0.5, 0, base + 5, stone, lighter(stone, 0.35));

  // something out on the right-hand side
  if (id === "bath") {
    const n = lv < 1 ? 0 : lv < 4 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const [X, Y] = P(W + 0.95, i ? -0.85 : 0.55, 0), r = 25 + lv * 1.5;
      for (const [q, c, dy] of [[1.18, "#6d675b", 3], [1.18, "#b3ad9d", 0], [0.92, "#7cc6cc", 0], [0.66, "#a5dfe0", 1]]) { x.beginPath(); x.ellipse(X, Y + dy, r * q, r * q * 0.5, 0, 0, 7); x.fillStyle = c; x.fill(); }
      x.strokeStyle = "rgba(255,255,255,0.75)"; x.lineWidth = 2.6; x.lineCap = "round";
      for (const d of [-8, 3]) { x.beginPath(); x.moveTo(X + d, Y - 5); x.bezierCurveTo(X + d - 6, Y - 13, X + d + 6, Y - 18, X + d, Y - 27); x.stroke(); }
    }
  }

  // floors, bottom to top
  const floors = L.floors[lv]; let z = base, w = W, d0 = B, f = F;
  for (let k = 0; k < floors; k++) {
    const h = k ? 31 : L.tall, last = k === floors - 1, z1 = z + h;
    pane("y", f, -w, w, z, z1, wall); pane("x", w, d0, f, z, z1, wall);
    // the lower boards
    if (!k) { pane("y", f, -w, w, z, z + 9, mixHex(trim, wall, 0.18)); pane("x", w, d0, f, z, z + 9, mixHex(trim, wall, 0.18)); }
    const win = (side, at, c, ww, a, b) => {
      const p0 = c - ww / 2, p1 = c + ww / 2;
      pane(side, at, p0 - 0.05, p1 + 0.05, a - 2, b + 2, trim);
      pane(side, at, p0, p1, a, b, id === "library" && !old ? "#7b5a3c" : "#ffe9b0", false);
      if (old) { line([P(...(side === "y" ? [p0, at] : [at, p0]), a), P(...(side === "y" ? [p1, at] : [at, p1]), b)], "#8d7552", 3); return; }
      if (id === "library") { const cs = ["#c8553d", "#e0b04c", "#5b8f7a", "#e9dcc0", "#5f79b8"]; const n = Math.round(ww * 11);
        for (let i = 0; i < n; i++) for (const row of [0, 1]) { const q = p0 + (i + 0.15) * ww / n; pane(side, at, q, q + ww / n * 0.75, a + row * (b - a) / 2 + 1, a + row * (b - a) / 2 + (b - a) * (0.3 + 0.1 * ((i * 7 + row) % 3) / 2), cs[(i * 3 + row * 2 + k) % 5], false); } return; }
      const pt = (q, zz) => side === "y" ? P(q, at, zz) : P(at, q, zz);
      line([pt(c, a), pt(c, b)], trim, 1.2); line([pt(p0, (a + b) / 2), pt(p1, (a + b) / 2)], trim, 1.2);
    };
    const mid = (d0 + f) / 2, len = f - d0;
    if (!k) {
      // the door
      const dw = id === "dojo" ? 0.62 : 0.46, dz = z + 31;
      pane("y", f, -dw - 0.08, dw + 0.08, z, dz + 3, trim);
      pane("y", f, -dw, dw, z, dz, old ? "#4a3626" : "#5b3d28");
      if (old) pane("y", f, -dw * 0.55, dw * 0.55, z, dz - 3, "#fbe7b4");
      if (!old) { pane("y", f, -dw, -dw * 0.42, z, dz, "#fbe7b4"); pane("y", f, dw * 0.42, dw, z, dz, "#fbe7b4"); line([P(-dw * 0.7, f, z), P(-dw * 0.7, f, dz)], trim, 1); line([P(dw * 0.7, f, z), P(dw * 0.7, f, dz)], trim, 1);
        for (let i = 0; i < 4; i++) pane("y", f + 0.03, -dw + i * dw / 2 + 0.02, -dw + (i + 1) * dw / 2 - 0.02, dz - 11, dz + 1, cloth); }
      if (id === "ramen" && !old) { const n = 10; for (let i = 0; i < n; i++) if (Math.abs(i - 4.5) > 2.6) pane("y", f + 0.05, -w + i * w / 5 + 0.03, -w + (i + 1) * w / 5 - 0.03, dz - 1, dz + 9, i % 2 ? cloth : "#fdf3dd"); }
      const side = (dw + w) / 2 + 0.03, ww = Math.min(0.6, w - dw - 0.3);
      for (const s of [-1, 1]) win("y", f, s * side, ww, z + 14, z + 30);
      const n = len > 2.2 ? 2 : 1; for (let i = 0; i < n; i++) win("x", w, d0 + len * (i + 0.5) / n, len / n * 0.55, z + 14, z + 30);
    } else {
      const n = w > 1.1 ? 3 : 2; for (let i = 0; i < n; i++) win("y", f, -w + 2 * w * (i + 0.5) / n, 2 * w / n * 0.6, z + 9, z + 23);
      const m = len > 1.8 ? 2 : 1; for (let i = 0; i < m; i++) win("x", w, d0 + len * (i + 0.5) / m, len / m * 0.6, z + 9, z + 23);
    }
    // timber posts and beams
    const post = (side, at, q) => pane(side, at, q - 0.05, q + 0.05, z, z1, trim, false);
    for (const q of [-w + 0.05, w - 0.05]) post("y", f, q);
    for (const q of [d0 + 0.05, f - 0.05]) post("x", w, q);
    if (!k && id === "dojo" && !old) for (const q of [-w * 0.62, w * 0.62]) post("y", f, q);
    pane("y", f, -w, w, z1 - 4, z1, trim, false); pane("x", w, d0, f, z1 - 4, z1, trim, false);
    // shade under the eaves
    pane("y", f, -w, w, z1 - 9, z1, "rgba(40,24,20,0.22)", false); poly([P(w, d0, z1 - 9), P(w, f, z1 - 9), P(w, f, z1), P(w, d0, z1)], "rgba(40,24,20,0.22)", false);
    // a railing with quilts hung out, on the inn's upper floors
    if (k && id === "inn") {
      const cs = ["#e8a23f", "#5d86b8", "#c9574a"];
      line([P(-w - 0.1, f + 0.1, z + 9), P(w + 0.1, f + 0.1, z + 9), P(w + 0.1, d0, z + 9)], trim, 2.4);
      for (let i = 0; i < 3; i++) pane("y", f + 0.13, -w + 0.25 + i * w * 0.62, -w + 0.25 + i * w * 0.62 + 0.4, z - 1, z + 9, cs[(i + k) % 3]);
    }
    const o = L.over + (last ? 0 : 0.02), E = [-w - o, d0 - o, w + o, f + o], opt = { trim, gold: id === "hall" ? (lv >= 5 ? 2 : lv >= 3 ? 1 : 0) : lv >= 5 ? 1 : 0, patch: old ? [[0.3, 0.45, 7], [0.72, 0.25, 5], [0.55, 0.7, 5]] : null };
    if (last) {
      const c = (d0 + f) / 2, rl = w * 0.55, I = L.gable === "x" ? [E[0], c, E[2], c] : L.gable === "y" ? [0, E[1], 0, E[3]] : [-rl, c, rl, c];
      roof(E, I, z1 - 2, L.pitch * (0.72 + w * 0.2), col, { ...opt, gable: L.gable, wall, lift: L.gable ? 0 : 7 });
      if (lv >= 3 && (id === "ramen" || id === "bath")) {      // a chimney with steam
        const [X, Y] = P(-w * 0.35, c - 0.3, z1 + 30); x.fillStyle = "#7d6a5c"; x.fillRect(X - 5, Y - 20, 10, 24); x.fillStyle = "#5e4f45"; x.fillRect(X - 6.5, Y - 23, 13, 5);
        x.fillStyle = "rgba(255,255,255,0.7)"; for (const [a, b, r] of [[2, -31, 5], [7, -40, 6.5], [4, -51, 5]]) { x.beginPath(); x.arc(X + a, Y + b, r, 0, 7); x.fill(); }
      }
    } else {
      const s = L.even ? 0.95 : id === "hall" ? 0.8 : 0.86, nw = w * s, nd = (len * (1 - s)) / 2;
      roof(E, [-nw, d0 + nd, nw, f - nd], z1 - 2, 12, col, { ...opt, gold: 0 });
      w = nw; d0 += nd; f -= nd; z = z1 + 8;
    }
    // the badge, over the door and in front of the first roof
    if (!k) sign("y", 0, F + L.over + 0.1, z1 + (id === "hall" ? 2 : 4), (c) => {
      const r = lv >= 3 ? 12 : 10.5; c.beginPath(); c.arc(0, 0, r + 2, 0, 7); c.fillStyle = old ? "#6b5c45" : lv >= 5 ? "#e8bb4a" : darker(L.trim, 0.1); c.fill();
      c.beginPath(); c.arc(0, 0, r, 0, 7); c.fillStyle = cloth; c.fill(); crest(c, id, r);
    });
  }

  // things that hang and stand out front, more of them as it levels up
  const lamp = id === "ramen" ? "#dc4532" : id === "clinic" ? "#eef0d8" : "#f2c25a";
  if (old) lantern(0.78, F + 0.34, base + 28, lamp, 4.6);
  if (lv >= 1) for (const s of [-1, 1]) lantern(s * 0.78, F + 0.34, base + 30, lamp, 5);
  if (lv >= 3) for (const s of [-1, 1]) lantern(s * (W + 0.2), F + 0.34, base + 30, lamp, 5);
  if (lv >= 4) for (const s of [-1, 1]) {          // tall banners by the steps
    const a = s * (sw + 0.42), [X, Y] = P(a, F + 0.62), top = Y - 62;
    line([[X, Y], [X, top]], "#4b3526", 2.4); poly([[X, top + 2], [X + 13, top + 6], [X + 13, top + 38], [X, top + 34]], cloth); x.save(); x.translate(X + 6.5, top + 19); if (flip) x.scale(-1, 1); crest(x, id, 6); x.restore();
  }
  const pot = (a, b, c, r = 6) => { const [X, Y] = P(a, b); x.fillStyle = "#a5613f"; x.beginPath(); x.moveTo(X - r * 0.8, Y - r); x.lineTo(X + r * 0.8, Y - r); x.lineTo(X + r * 0.55, Y + 1); x.lineTo(X - r * 0.55, Y + 1); x.fill(); for (const [p, q] of [[-0.6, -1.5], [0.6, -1.5], [0, -2.2]]) { x.beginPath(); x.arc(X + p * r, Y + q * r, r * 0.75, 0, 7); x.fillStyle = c; x.fill(); } };
  if (id === "clinic" && lv >= 1) for (let i = 0; i < Math.min(3, lv); i++) pot(W + 0.5, F - 0.1 - i * 0.62, ["#6fae5c", "#a8c65a", "#8c78c9"][i]);
  if (id === "dojo" && lv >= 1) for (let i = 0; i < Math.min(3, lv); i++) { const [X, Y] = P(W + 0.58, F - 0.05 - i * 0.7); x.fillStyle = "#6f4b30"; x.fillRect(X - 3.5, Y - 27, 7, 28); x.fillStyle = "#e8d6ae"; x.fillRect(X - 4.5, Y - 21, 9, 8); line([[X - 9, Y - 24], [X + 9, Y - 24]], "#6f4b30", 3); }
  if (id === "ramen" && lv >= 2) for (const a of [-W * 0.72, W * 0.72]) { const [X, Y] = P(a, F + 0.62); x.fillStyle = "#6a432b"; x.fillRect(X - 5, Y - 8, 2.5, 9); x.fillRect(X + 3, Y - 8, 2.5, 9); x.beginPath(); x.ellipse(X, Y - 9, 8, 4, 0, 0, 7); x.fillStyle = "#cf4a38"; x.fill(); }
  if (old) for (const [a, b] of [[-W, F + 0.5], [W + 0.35, F - 0.4], [W * 0.75, F + 0.5]]) { const [X, Y] = P(a, b); for (const d of [-5, -2, 1, 4]) line([[X + d * 0.5, Y], [X + d * 1.5, Y - 9]], "#6f8f45", 1.8); }
  x.restore();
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
  const flowers = (cols, stem) => { for (const [a, b] of [[-11, -3], [-4, 1], [5, -2], [12, 0], [0, -8], [8, -9], [-8, -10]]) { ln([[a, b], [a, b - 7]], stem, 1.6); } [[-11, -11], [-4, -7], [5, -10], [12, -8], [0, -16], [8, -17], [-8, -18]].forEach(([a, b], i) => { const c = cols[i % cols.length]; for (const [p, q] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) ball(a + p, b + q, 2, c); ball(a, b, 1.3, "#fff1a8"); }); };
  const wood = "#7a5236";
  switch (kind) {
    case "tree-1": ln([[0, 0], [4, -16], [-3, -32], [2, -48]], "#5e4230", 6); for (const [a, b, w] of [[-13, -26, 17], [14, -34, 16], [-9, -46, 16], [4, -60, 15]]) { oval(a, b + 3, w, 7, "#3a5f45"); oval(a, b, w, 7, "#4d7d57"); oval(a - 4, b - 2, w * 0.55, 3.4, "#6b9a6a"); } break;
    case "tree-2": leafy("#c98ba2", "#e6b0c1", "#f8dbe3", true); break;
    case "tree-3": leafy("#a8442f", "#d4643a", "#eb9250", true); break;
    case "tree-4": leafy("#567f43", "#719d53", "#93ba69"); break;
    case "tree-5": for (const [a, h, t] of [[-9, 58, -4], [-3, 70, 2], [4, 62, 5], [10, 50, 8]]) { ln([[a, 0], [a + t * 0.4, -h]], "#a9bf62", 3.6); for (let i = 1; i < 5; i++) ln([[a - 2 + t * 0.08 * i, -h * i / 5], [a + 2 + t * 0.08 * i, -h * i / 5]], "#5f7f3b", 1.2); for (let i = 0; i < 4; i++) { const Y = -h + i * 9, X = a + t * 0.35; oval(X - 7, Y, 7, 2.8, "#4f7a3c"); oval(X + 7, Y + 3, 7, 2.8, "#6b9a48"); } } break;
    case "bush": for (const [a, b, r, c] of [[-9, -7, 9, "#567f43"], [9, -7, 9, "#567f43"], [0, -10, 11, "#5f8a49"], [-8, -10, 7, "#7aa659"], [6, -11, 7, "#7aa659"], [-1, -15, 7, "#8fb868"]]) ball(a, b, r, c); break;
    case "flowers-1": for (const [a, b, r, c] of [[-9, -6, 8, "#5b8346"], [9, -6, 8, "#5b8346"], [0, -9, 10, "#6a9550"]]) ball(a, b, r, c); for (const [a, b] of [[-12, -8], [-5, -14], [3, -8], [10, -11], [-3, -4], [5, -16], [13, -5]]) { ball(a, b, 3, "#e77f9d"); ball(a, b - 0.6, 1.4, "#fbd0dc"); } break;
    case "flowers-2": flowers(["#ffffff", "#fdf4dc"], "#6a9550"); break;
    case "flowers-3": flowers(["#f3c948", "#f8dc7c"], "#6a9550"); break;
    case "flowers-4": flowers(["#8c78cf", "#b09be6"], "#5b8346"); break;
    case "rock": for (const [a, b, w, h, c] of [[-9, 0, 10, 9, "#8f8c80"], [10, 0, 9, 7, "#85827a"], [1, 2, 12, 13, "#9d998c"]]) { shape([[a - w, b], [a - w * 0.7, b - h], [a + w * 0.2, b - h * 1.25], [a + w * 0.9, b - h * 0.6], [a + w, b]], c); shape([[a - w * 0.7, b - h], [a + w * 0.2, b - h * 1.25], [a + w * 0.3, b - h * 0.7], [a - w * 0.4, b - h * 0.55]], lighter(c, 0.28)); } oval(-6, -11, 5, 2, "#86a35c"); break;
    case "lantern": block(0, 4, 12, 5, "#a9a496"); block(0, -2, 5, 16, "#b4afa1"); block(0, -17, 10, 4, "#a9a496"); block(0, -21, 7, 11, "#b9b4a6"); shape([[-5, -25], [-1.5, -23], [-1.5, -31], [-5, -33]], "#ffdc86"); shape([[1.5, -23], [5, -25], [5, -33], [1.5, -31]], "#f0c263"); shape([[-15, -35], [0, -27], [15, -35], [0, -48]], "#8d897d"); shape([[-15, -35], [0, -27], [0, -48]], "#a5a194"); ball(0, -49, 3, "#b9b4a6"); break;
    case "street-lamp": block(0, 2, 6, 5, "#8d897d"); ln([[0, -4], [0, -36]], "#4c3728", 4); block(0, -34, 7, 14, "#5b4230"); shape([[-5.5, -37.5], [-1.5, -35.5], [-1.5, -45], [-5.5, -47]], "#ffe08e"); shape([[1.5, -35.5], [5.5, -37.5], [5.5, -47], [1.5, -45]], "#f3c566"); shape([[-11, -50], [0, -44], [11, -50], [0, -60]], "#3f3236"); shape([[-11, -50], [0, -44], [0, -60]], "#574549"); break;
    case "bench": for (const [a, b] of [[-15, -6], [13, 7]]) ln([[a, b], [a, b - 8]], "#54382a", 3.2); shape([[-20, -13], [-10, -18], [21, -3], [11, 2]], "#c75442"); shape([[-20, -13], [11, 2], [11, 5], [-20, -10]], "#96392d"); shape([[11, 2], [21, -3], [21, 0], [11, 5]], "#7e2f26"); break;
    case "fence": for (const a of [-22, -8, 6, 20]) ln([[a, a / 2], [a, a / 2 - 19]], "#8a6a3f", 4); for (const h of [7, 15]) ln([[-24, -12 - h], [22, 11 - h]], "#b08d55", 3.2); break;
    case "signpost": ln([[0, 0], [0, -38]], wood, 4.5); shape([[-14, -37], [9, -37], [15, -32], [9, -27], [-14, -27]], "#b98a57"); shape([[13, -23], [-8, -23], [-14, -18.5], [-8, -14], [13, -14]], "#a5784a"); ln([[-9, -32], [6, -32]], "#6b4a33", 1.4); ln([[-5, -18.5], [9, -18.5]], "#6b4a33", 1.4); break;
    case "flower-planter": block(0, 5, 16, 10, "#a8713f"); [[-9, -13], [0, -9], [9, -13], [-4, -17], [5, -17], [0, -21]].forEach(([a, b], i) => { ball(a, b + 2, 4.6, "#6a9550"); ball(a, b, 3.3, ["#e77f9d", "#f3c948", "#ffffff"][i % 3]); }); break;
    case "stone-path": for (const [a, b, w] of [[-13, -3, 10], [5, -8, 9], [1, 5, 11], [17, 2, 8]]) { oval(a, b + 1.5, w, w * 0.5, "#8d897d"); oval(a, b, w, w * 0.5, "#bdb8aa"); } break;
    case "well": oval(0, -2, 19, 9.5, "#7f7b70"); x.fillStyle = "#a9a496"; x.fillRect(-19, -14, 38, 12); oval(0, -2, 19, 9.5, "#a9a496"); oval(0, -14, 19, 9.5, "#c0bbad"); oval(0, -14, 13, 6, "#35606b"); for (const a of [-16, 16]) ln([[a, -14], [a, -44]], wood, 4); ln([[-16, -33], [16, -33]], "#54382a", 3); ln([[0, -33], [0, -22]], "#d9c9a0", 1.4); block(0, -15, 4, 6, "#8a6038"); shape([[-25, -42], [0, -32], [25, -42], [0, -60]], "#4f6d86"); shape([[-25, -42], [0, -32], [0, -60]], "#6688a3"); break;
    case "pond": oval(0, 3, 40, 20, "#6d8a4b"); oval(0, 0, 40, 20, "#a9a496"); oval(0, 0, 33, 16, "#3f7f8c"); oval(0, 2, 32, 14, "#5fa3a8"); for (const [a, b, c] of [[-10, 0, "#ee7f45"], [9, 5, "#ffffff"]]) { oval(a, b, 6, 2.5, c); shape([[a - 5, b], [a - 10, b - 3], [a - 10, b + 3]], c); } oval(15, -5, 6, 3, "#5b9150"); ball(15, -7, 2.2, "#f7c6d9"); break;
    case "gate": break;
    default: ball(0, -8, 8, "#719d53");
  }
}

// Drawn once at a good size and kept, so the map only has to copy pictures.
const ART = new Map();
const ART_SCALE = 2.5;
const ART_BOX = { b: [320, 372, 160, 290], t: [96, 110, 48, 84] };      // width, height, and where (0, 0) is
// ── EVENING LIGHT ──────────────────────────────────────────────────────────
// The town has two skies, night and day; the sun/moon button on the map swaps
// them. Every picture is tinted once for the sky it's under. At night anything
// the colour of lamplight (windows, doors, lamps) stays lit and gets a soft
// glow. k: 0 = as drawn, 1 = the full effect.
let SKY = "night";                                    // set by the app from your settings
const setSky = (v) => { if (v === SKY) return; SKY = v; ART.clear(); };
const skyOf = (data) => data && data.settings && data.settings.sky === "day" ? "day" : "night";
const TINTS = {
  night: { all: [0.60, 0.60, 0.72], blossom: [0.86, 0.77, 0.84], people: [0.68, 0.65, 0.74], fade: 0.2 },
  day:   { all: [0.95, 0.92, 0.88], blossom: [1.0, 0.97, 0.97], people: [0.97, 0.95, 0.92], fade: 0.2 },
};
function toDusk(cv, k, tint, lights) {
  const x = cv.getContext("2d"), im = x.getImageData(0, 0, cv.width, cv.height), d = im.data;
  const glow = x.createImageData(cv.width, cv.height), q = glow.data, T = tint.map(v => 1 + (v - 1) * k);
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2], warm = (r - b) / (r || 1), pale = g / (r || 1);
    if (lights && r > 175 && warm > 0.25 && warm < 0.66 && pale > 0.785 && pale < 0.95) {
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
  for (const [X, Y, r, col] of lights) lampGlow(x, X, Y, r, col);
}
function lampGlow(x, X, Y, r, col = "#dc4532") {
  const red = parseInt(col.slice(3, 5), 16) < 120, halo = red ? "255,84,48" : "255,176,84";
  x.save(); x.globalCompositeOperation = "lighter";
  const g = x.createRadialGradient(X, Y, 0, X, Y, r * 5); g.addColorStop(0, `rgba(${halo},0.5)`); g.addColorStop(0.35, `rgba(${halo},0.17)`); g.addColorStop(1, `rgba(${halo},0)`);
  x.fillStyle = g; x.beginPath(); x.arc(X, Y, r * 5, 0, 7); x.fill(); x.restore();
  const f = x.createRadialGradient(X, Y + r * 0.2, 0, X, Y, r * 1.25); f.addColorStop(0, red ? "#ffd9a0" : "#fff3cc"); f.addColorStop(0.55, red ? "#ff7a4d" : "#ffcb76"); f.addColorStop(1, red ? "#cf3a2b" : "#e39a45");
  x.fillStyle = f; x.beginPath(); x.ellipse(X, Y, r, r * 1.25, 0, 0, 7); x.fill();
  x.fillStyle = "#1d1718"; x.fillRect(X - r * 0.55, Y - r * 1.42, r * 1.1, 1.8); x.fillRect(X - r * 0.55, Y + r * 1.12, r * 1.1, 1.8);
}
const LIT_THINGS = new Set(["street-lamp", "lantern"]);
function paintArt(kind, draw, k = 1, name = "") {
  const [w, h, ox, oy] = ART_BOX[kind], cv = document.createElement("canvas");
  cv.width = w * ART_SCALE; cv.height = h * ART_SCALE;
  const x = cv.getContext("2d"); x.scale(ART_SCALE, ART_SCALE); x.translate(ox, oy);
  const lit = SKY === "night" && (kind === "b" || LIT_THINGS.has(name)); x.lights = lit ? [] : null; draw(x);
  toDusk(cv, k, TINTS[SKY][name === "tree-2" ? "blossom" : "all"], lit ? x.lights : null);
  // measure what was actually drawn, for taps and for trimming
  const d = x.getImageData(0, 0, cv.width, cv.height).data; let l = cv.width, r = 0, t = cv.height, b = 0;
  for (let Y = 0; Y < cv.height; Y += 2) for (let X = 0; X < cv.width; X += 2) if (d[(Y * cv.width + X) * 4 + 3] > 90) { if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > b) b = Y; }
  return { cv, w, h, ox, oy, box: { l: l / ART_SCALE - ox, r: r / ART_SCALE - ox, t: t / ART_SCALE - oy, b: b / ART_SCALE - oy } };
}
function keepArt(key, kind, draw, name) { let e = ART.get(key); if (!e) { e = paintArt(kind, draw, 1, name); ART.set(key, e); } return e; }
const buildingPic = (id, lv, flip) => keepArt(`b:${id}:${lv}:${flip ? 1 : 0}`, "b", x => drawBuilding(x, id, lv, flip));
const thingPic = (kind) => keepArt("t:" + kind, "t", x => drawThing(x, kind), kind);
// The same drawings as ordinary pictures, trimmed, for everywhere else in the app.
const ART_URL = new Map();
function artUrl(key, kind, draw, name) {
  if (typeof document === "undefined") return "";
  key = SKY + key;
  if (!ART_URL.has(key)) {
    const e = paintArt(kind, draw, 0.5, name), s = ART_SCALE, B = e.box, cv = document.createElement("canvas");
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
        <div style={{ fontFamily: DISPLAY, fontSize: 21, fontWeight: 600, letterSpacing: 0.5, textTransform: "uppercase",
          color: done ? FAINT : SOLID, textDecorationLine: done ? "line-through" : "none", textDecorationThickness: 1.5,
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1.15 }}>{t.name}</div>
        <div style={{ ...T.label, fontSize: 9.5, marginTop: 5 }}>{bits.join(" · ")}</div>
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
function HoldTick({ t, dk, onDone, size = 48 }) {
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
        <Tick t={t} dk={dk} onTap={() => {}} size={size} still/>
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
      <div style={{ ...T.label, fontSize: 9, color: labelColor || FAINT }}>{label}</div>
      <div style={{ ...T.big(26, color), marginTop: 5 }}>{value}</div>
      {bar != null && <div style={{ marginTop: 7 }}><Bar pct={bar} color={color} h={4}/></div>}
      {sub && <div style={{ ...T.label, fontSize: 8.5, marginTop: 6 }}>{sub}</div>}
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
const GRID = 42;                    // tiles along each side (decorations snap to these)
const TW2 = 32, TH2 = 16;           // half a tile, in pixels
// The town is a grid of streets with one building on each lot. c, r is the
// middle of the lot. Buildings face down-left onto the street below them, or
// down-right if "flip" is set, so the front steps always meet the street.
const MAP_PLOTS = {
  hall:    { c: 13, r: 13 },
  inn:     { c: 13, r: 21, flip: true }, library: { c: 21, r: 13 },
  ramen:   { c: 21, r: 21 },
  dojo:    { c: 21, r: 29, flip: true }, bath:    { c: 29, r: 21 },
  clinic:  { c: 29, r: 29 },
};
const STREETS = [17, 25, 33];       // streets run along these lines, both ways
const STREET_W = 0.86;              // half a street's width, in tiles
const WORLD_W = 1240, WORLD_H = 1500;
const MID = { x: 620, y: 760 };     // the middle of the town, on the picture
const ORIGIN_X = MID.x, ORIGIN_Y = MID.y - GRID * TH2;
const wx = (c, r) => ORIGIN_X + (c - r) * TW2;
const wy = (c, r) => ORIGIN_Y + (c + r) * TH2;
const VIEW_BOX = { x0: MID.x - 500, x1: MID.x + 500, y0: MID.y - 700, y1: MID.y + 580 };
const LAND = { night: "#3d5342", day: "#7f9764" };      // the grass past the edge of the picture
// Lampposts beside every front walk. They're part of the town, not decorations.
const LAMPS = Object.values(MAP_PLOTS).flatMap(p => [{ c: p.c - 1.2, r: p.r + 3.02, lc: p.c - 1.2, lr: p.r + 3.9 }, { c: p.c + 3.02, r: p.r - 1.2, lc: p.c + 3.9, lr: p.r - 1.2 }]);

// Small, repeatable randomness, so the map is the same every time you open it.
function rnd(a, b, salt) { return roll(`${a},${b},${salt}`); }

const POND = { c: 28.6, r: 37 };    // the pond garden, bottom left
const FIELD = { c: 37, r: 28.6 };   // the rice fields, bottom right
const onStreet = (c, r, pad = 0) => STREETS.some(q => Math.abs(c - q) < STREET_W + pad || Math.abs(r - q) < STREET_W + pad);

const MAP_LAYOUT = (() => {
  // tiles under each building and its steps
  const blocked = new Set();
  for (const [id, p] of Object.entries(MAP_PLOTS)) {
    const tiles = [];
    for (let a = -2; a < 2; a++) for (let b = -2; b < 2; b++) tiles.push([a, b]);
    tiles.push([-1, 2], [0, 2]);
    if (id === "bath") tiles.push([2, -2], [2, -1], [2, 0], [2, 1]);
    for (const [a, b] of tiles) blocked.add(p.flip ? (p.c + b) + "," + (p.r + a) : (p.c + a) + "," + (p.r + b));
  }
  // the woods along the top and a few trees at the sides: scenery, always there
  const woods = [];
  for (let c = -8; c < 50; c++) for (let r = -8; r < 50; r++) {
    const X = wx(c + 0.5, r + 0.5) - MID.x, Y = wy(c + 0.5, r + 0.5) - MID.y;
    if (Math.abs(X) > 590 || Y < -700 || Y > 700 || onStreet(c + 0.5, r + 0.5, 0.5)) continue;
    const top = c < 9 || r < 9;                              // behind the town
    const far = c - r > 13 || r - c > 13;                    // the left and right edges
    const low = c > 34 && r > 34;                            // past the last street
    if (!top && !far && !low) continue;
    if (Math.hypot(c - POND.c, r - POND.r) < 4 || Math.hypot(c - FIELD.c, r - FIELD.r) < 4.4) continue;
    const deep = top ? Math.max(8 - c, 8 - r) : 2;
    if (rnd(c, r, "wood") > (top ? Math.min(0.2, 0.03 + deep * 0.025) : 0.09)) continue;
    const k = rnd(c, r, "kind");
    woods.push({ kind: k < 0.42 ? "tree-4" : k < 0.55 ? "tree-1" : k < 0.93 ? "tree-2" : "bush", c, r, x: MID.x + X + (rnd(c, r, "jx") - 0.5) * 18, y: MID.y + Y, sc: 1.05 + rnd(c, r, "sz") * 0.3 });
  }
  return { blocked, woods };
})();

// ── STARTER DECORATIONS ────────────────────────────────────────────────────
// Placed by hand on the lots: a tree at the side of each building, flowers by
// the front corner, lamps where the streets meet. Every piece can be removed.
const STARTER_SPOTS = [
  // a tree at each lot's left and right corners, mostly cherry
  ["tree-2", 10, 15], ["tree-2", 15, 10], ["tree-4", 10, 23], ["bush", 15, 18], ["tree-2", 23, 10], ["bush", 18, 15],
  ["tree-2", 18, 23], ["bush", 23, 18], ["tree-4", 18, 31], ["bush", 23, 26], ["tree-1", 26, 23], ["tree-2", 26, 31], ["tree-2", 31, 26],
  // flowers beside the front steps
  ["flowers-4", 15, 19], ["flowers-2", 19, 15], ["flowers-2", 23, 27], ["flowers-1", 27, 23], ["flowers-1", 27, 31],
  // stone lanterns either side of the Town Hall's steps, and by the pond
  ["lantern", 11, 15], ["lantern", 14, 15], ["lantern", 31, 35], ["street-lamp", 26, 35],
  ["bench", 27, 34], ["rock", 30, 40], ["tree-2", 26, 36], ["signpost", 15, 34],
];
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
    for (let c = 8; c < 36; c++) for (let r = 8; r < 36; r++) {
      if (Math.abs(c - r) > 10 || used.has(c + "," + r) || !onLand(c, r) || covered(c, r)) continue;
      const far = Math.hypot(c - d.c, r - d.r);
      if (!best || far < best.far) best = { c, r, far };
    }
    const spot = best || d;
    used.add(spot.c + "," + spot.r); out.push({ ...d, c: spot.c, r: spot.r });
  }
  return [...out, ...starterDecor().filter(d => !used.has(d.c + "," + d.r))];
}
const STARTER_VERSION = 6;

// ── THE GROUND ─────────────────────────────────────────────────────────────
// Grass, lots, streets, the pond garden and the rice fields. Drawn once and kept.
const GROUND_SCALE = 2;
function drawGroundArt(x) {
  const oval = (X, Y, rx, ry, col) => { x.beginPath(); x.ellipse(X, Y, rx, ry, 0, 0, 7); x.fillStyle = col; x.fill(); };
  const quad = (c0, r0, c1, r1, col, dy = 0) => { x.beginPath(); x.moveTo(wx(c0, r0), wy(c0, r0) + dy); x.lineTo(wx(c1, r0), wy(c1, r0) + dy); x.lineTo(wx(c1, r1), wy(c1, r1) + dy); x.lineTo(wx(c0, r1), wy(c0, r1) + dy); x.closePath(); x.fillStyle = col; x.fill(); };
  const edge = (col, w) => { x.strokeStyle = col; x.lineWidth = w; x.lineJoin = "round"; x.stroke(); };
  const ln = (a, b, col, w) => { x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.strokeStyle = col; x.lineWidth = w; x.lineCap = "round"; x.stroke(); };
  const at = (c, r) => [wx(c, r), wy(c, r)];
  x.fillStyle = "#86a56b"; x.fillRect(0, 0, WORLD_W, WORLD_H);
  // the ground gets a little darker under the woods at the top
  const g = x.createLinearGradient(0, MID.y - 620, 0, MID.y - 300); g.addColorStop(0, "rgba(84,120,62,0.75)"); g.addColorStop(1, "rgba(84,120,62,0)");
  x.fillStyle = g; x.fillRect(0, 0, WORLD_W, MID.y - 300);
  // small tufts of grass
  x.lineCap = "round"; x.strokeStyle = "rgba(92,124,62,0.5)"; x.lineWidth = 1.6;
  for (let a = 0; a < 33; a++) for (let b = 0; b < 46; b++) {
    if (rnd(a, b, "tf") > 0.34) continue;
    const X = a * 38 + rnd(a, b, "tx") * 26, Y = b * 33 + rnd(a, b, "ty") * 22;
    x.beginPath(); x.moveTo(X - 4, Y - 4); x.lineTo(X - 1, Y); x.moveTo(X, Y - 6); x.lineTo(X, Y); x.moveTo(X + 4, Y - 4); x.lineTo(X + 1, Y); x.stroke();
  }
  // each lot: a trimmed lawn with a low stone edge
  for (const p of Object.values(MAP_PLOTS)) {
    quad(p.c - 2.92, p.r - 2.92, p.c + 2.92, p.r + 2.92, "#7a9a56", 3); quad(p.c - 2.92, p.r - 2.92, p.c + 2.92, p.r + 2.92, "#8fae74"); edge("#a8a79c", 2.4);
  }
  // streets: kerb, then packed earth, then a line of worn flagstones
  const A = -14, Z = 56;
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
  for (const p of Object.values(MAP_PLOTS)) {
    const y0 = 2.0, y1 = 4 - STREET_W + 0.1, w = 0.66, q = (a0, b0, a1, b1, col, dy) => p.flip ? quad(p.c + b0, p.r + a0, p.c + b1, p.r + a1, col, dy) : quad(p.c + a0, p.r + b0, p.c + a1, p.r + b1, col, dy);
    q(-w, y0, w, y1, "#aaa7a4"); edge("#827f82", 1.6);
    const n = 3; for (let i = 0; i < n; i++) for (const k of [0, 1]) { const b0 = y0 + (y1 - y0) * i / n, b1 = y0 + (y1 - y0) * (i + 1) / n; q(k ? 0.03 : -w + 0.05, b0 + 0.03, k ? w - 0.05 : -0.03, b1 - 0.03, (i + k) % 2 ? "#9d9a9a" : "#b5b2ae"); }
  }
  // the pond garden
  {
    const [X, Y] = at(POND.c, POND.r); x.save(); x.translate(X, Y);
    const blob = (k, dy) => { x.beginPath(); [[-112, 0], [-70, -40], [0, -46], [66, -34], [110, -4], [78, 34], [10, 40], [-60, 36]].forEach(([a, b], i, L) => { const [c, d] = L[(i + 1) % L.length], m = [(a + c) / 2 * k, (b + d) / 2 * k + dy]; if (!i) { const z = L[L.length - 1]; x.moveTo((z[0] + a) / 2 * k, (z[1] + b) / 2 * k + dy); } x.quadraticCurveTo(a * k, b * k + dy, m[0], m[1]); }); x.closePath(); };
    blob(1.13, 4); x.fillStyle = "#6f8f4c"; x.fill(); blob(1.12, 0); x.fillStyle = "#b3ad9d"; x.fill(); blob(1, 0); x.fillStyle = "#3f7f8c"; x.fill(); blob(0.95, 4); x.fillStyle = "#5fa3a8"; x.fill(); blob(0.6, 6); x.fillStyle = "#72b5b7"; x.fill();
    for (const [a, b, r] of [[-60, 4, 10], [-42, 14, 7], [56, -8, 10], [40, 2, 7]]) { x.beginPath(); x.ellipse(a, b, r, r * 0.5, 0, 0.5, 6); x.lineTo(a, b); x.fillStyle = "#4f8a4a"; x.fill(); }
    oval(-60, 1, 3.6, 2.6, "#f7c6d9"); oval(56, -11, 3.6, 2.6, "#f7c6d9");
    for (const [a, b, c] of [[-8, 14, "#ee7f45"], [14, 6, "#ffffff"], [2, -12, "#ee7f45"]]) { oval(a, b, 7, 2.6, c); x.beginPath(); x.moveTo(a - 6, b); x.lineTo(a - 12, b - 3); x.lineTo(a - 12, b + 3); x.fill(); }
    x.restore();
  }
  // the rice fields: flooded squares with rows of green
  for (const [a, b] of [[-2.6, -2.6], [0.15, -2.6], [-2.6, 0.15], [0.15, 0.15]]) {
    const c = FIELD.c + a, r = FIELD.r + b, n = 2.45;
    quad(c - 0.14, r - 0.14, c + n + 0.14, r + n + 0.14, "#8a7a52", 3); quad(c - 0.14, r - 0.14, c + n + 0.14, r + n + 0.14, "#a5945f"); quad(c, r, c + n, r + n, "#79aeb0");
    for (let i = 0; i < 7; i++) for (let j = 0; j < 9; j++) { const [X, Y] = at(c + 0.2 + i * (n - 0.4) / 6, r + 0.2 + j * (n - 0.4) / 8); ln([X, Y], [X - 2.5, Y - 6], "#6fa04a", 1.6); ln([X, Y], [X + 2.5, Y - 6.5], "#93bf5f", 1.6); }
  }
}
// The light on the ground. By day, a mellow haze. By night: dim and cool it, then put the light back in —
// warm pools at the doors, lanterns mirrored in the wet stone.
function duskOnGround(x) {
  const at = (c, r) => [wx(c, r), wy(c, r)];
  // fallen petals, thickest where the cherry trees are
  const trees = [...MAP_LAYOUT.woods.filter(t => t.kind === "tree-2").map(t => [t.x, t.y]), ...STARTER_SPOTS.filter(t => t[0] === "tree-2").map(t => at(t[1] + 0.5, t[2] + 0.5))];
  trees.forEach(([X, Y], i) => { for (let k = 0; k < 34; k++) { const a = rnd(i, k, "pa") * 7, d = Math.sqrt(rnd(i, k, "pd")) * 58; x.fillStyle = k % 3 ? "rgba(255,196,216,0.85)" : "rgba(255,226,236,0.9)"; x.beginPath(); x.ellipse(X + Math.cos(a) * d, Y + Math.sin(a) * d * 0.5, 2.1, 1.3, a, 0, 7); x.fill(); } });
  x.save();
  x.globalCompositeOperation = "multiply"; x.fillStyle = SKY === "day" ? "rgb(242,234,218)" : "rgb(116,128,158)"; x.fillRect(0, 0, WORLD_W, WORLD_H);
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
  // candles floating on the pond
  const [PX, PY] = at(POND.c, POND.r);
  for (const [a, b] of [[-26, -14], [22, -22], [30, 18], [-84, -6], [82, 10]]) { pool(PX + a, PY + b, 34, 18, "255,170,90", 0.5); pool(PX + a, PY + b + 9, 5, 16, "255,180,100", 0.45); }
  x.restore();
  for (const [a, b] of [[-26, -14], [22, -22], [30, 18], [-84, -6], [82, 10]]) { x.fillStyle = "#ffdf9e"; x.fillRect(PX + a - 3.5, PY + b - 8, 7, 8); x.fillStyle = "#e58f45"; x.fillRect(PX + a - 3.5, PY + b - 2, 7, 2); }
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
// A string of paper lanterns across a street corner, on two poles.
function drawGarland(x, c, r, now) {
  const X = wx(c, r), Y = wy(c, r), w = 88, top = 40;
  x.fillStyle = "#231c22"; for (const s of [-1, 1]) x.fillRect(X + s * w - 1.6, Y - top - 5, 3.2, top + 5);
  const sag = (u) => Y - top + 13 * (1 - u * u);
  x.strokeStyle = "#1b161c"; x.lineWidth = 1.3; x.beginPath(); x.moveTo(X - w, Y - top); for (let i = -9; i <= 10; i++) x.lineTo(X + w * i / 10, sag(i / 10)); x.stroke();
  for (let i = -2; i <= 2; i++) { const u = i * 0.36, sway = Math.sin(now / 1300 + i * 0.9 + c * 2 + r) * 1.1; hungLamp(x, X + w * u + sway, sag(u) + 9); }
}
// The red gate over the street into town.
function drawGate(x) {
  const a = [wx(9, 15.95), wy(9, 15.95)], b = [wx(9, 18.05), wy(9, 18.05)];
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
// A villager's pictures, dimmed to match the evening. Made once each.
function duskSprite(e) {
  if (e.dusk && e.sky === SKY) return e.dusk;
  e.sky = SKY;
  try {
    const cv = document.createElement("canvas"); cv.width = e.img.width; cv.height = e.img.height;
    const x = cv.getContext("2d"); x.drawImage(e.img, 0, 0); toDusk(cv, 1, TINTS[SKY].people, null); e.dusk = cv;
  } catch { e.dusk = e.img; }
  return e.dusk;
}

const DIRS = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];
const facing = (dx, dy) => DIRS[(Math.round(Math.atan2(dy * 2, dx) / (Math.PI / 4)) + 8) % 8];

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
// The walk between two buildings: down the front walk, along the streets by
// the shortest way, and up the other front walk.
const ROUTES = new Map();
function planRoute(from, to) {
  const key = from + ">" + to; if (ROUTES.has(key)) return ROUTES.get(key);
  const A = MAP_PLOTS[from] || MAP_PLOTS.hall, B = MAP_PLOTS[to] || MAP_PLOTS.hall;
  const front = (p, d) => p.flip ? [p.c + d, p.r] : [p.c, p.r + d];
  const s = front(A, 4), e = front(B, 4), k = (q) => q[0] + "," + q[1];
  const prev = new Map([[k(s), null]]), open = [s];
  while (open.length && !prev.has(k(e))) {
    const q = open.shift();
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = [q[0] + a, q[1] + b];
      if (n[0] < 8 || n[1] < 8 || n[0] > 34 || n[1] > 34 || prev.has(k(n)) || !(STREETS.includes(n[0]) || STREETS.includes(n[1]))) continue;
      prev.set(k(n), q); open.push(n);
    }
  }
  const mid = []; for (let q = e; q; q = prev.get(k(q))) mid.unshift(q);
  const stops = [front(A, 2.7), ...mid, front(B, 2.7)].map(([c, r]) => [wx(c, r), wy(c, r)]), out = [];
  for (let i = 0; i < stops.length - 1; i++) { const [a, b] = [stops[i], stops[i + 1]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)); for (let j = 0; j < n; j++) out.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]); }
  out.push(stops[stops.length - 1]);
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
  if (Math.hypot(c + 0.5 - POND.c, r + 0.5 - POND.r) < 2.9 && Math.abs(c + r + 1 - POND.c - POND.r) < 3.2) return false;
  if (Math.abs(c + 0.5 - FIELD.c) < 3 && Math.abs(r + 0.5 - FIELD.r) < 3) return false;
  return !MAP_LAYOUT.woods.some(w => w.c === c && w.r === r);
}
// Can a decoration go on this tile?
function canPlace(data, c, r) {
  if (!onLand(c, r)) return false;
  if (decorOf(data).some(d => d.c === c && d.r === r)) return false;
  return true;
}

function VillageCanvas({ data, sim, dk, onOpen, onVillager, height, mode, onPlace, onPickDecor }) {
  const ref = useRef(null);
  const view = useRef({ x: 0, y: 0, z: 0.6, ready: false });
  const live = useRef({ sim, data, dk, mode });
  live.current = { sim, data, dk, mode };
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
    walkers.current = healthy.map((v, i) => { const w = old.get(v.id) || makeWalker(v, i, sim.built); w.v = v; return w; });
  }, [sim]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext("2d");
    let raf = 0, last = performance.now(), alive = true;
    for (let i = 1; i <= 4; i++) for (const d of DIRS) getImg(`/villager-${i}-walk-${d}.png`);

    const fit = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      if (!view.current.ready) {
        // open on the whole town, between the panels at the top and bottom
        const z = Math.max(r.width / 1000, r.height / 1280, Math.min(r.width / 716, r.height / 1000));
        view.current = { z, x: r.width / 2 - MID.x * z, y: r.height / 2 - (MID.y - 62) * z, ready: true };
      }
      clampView();
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (ro) ro.observe(cv);

    const drawGround = () => {
      const g = document.createElement("canvas");
      g.width = WORLD_W * GROUND_SCALE; g.height = WORLD_H * GROUND_SCALE;
      const x = g.getContext("2d");
      x.scale(GROUND_SCALE, GROUND_SCALE);
      drawGroundArt(x);
      duskOnGround(x);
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
      ctx.fillStyle = LAND[SKY]; ctx.fillRect(0, 0, W, H);
      ctx.setTransform(v.z * dpr, 0, 0, v.z * dpr, v.x * dpr, v.y * dpr);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      ctx.drawImage(groundCache.current, 0, 0, WORLD_W, WORLD_H);
      ctx.imageSmoothingEnabled = v.z * dpr < 2;      // crisp pixels up close, no jagged edges from afar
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
            ctx.drawImage(e.cv, X - e.ox, Y - e.oy, e.w, e.h);
            newHits.push({ id: b.id, x0: X + e.box.l, x1: X + e.box.r, y0: Y + e.box.t, y1: Y + e.box.b, d: p.c + p.r });
          }
          // name tag: drawn last, so trees and roofs never hide it
          labels.push(() => {
            const tn = tonightOf(D, b.id, DK, lv);
            const left = b.need && !empty ? leftToday(D, b.id, DK) : 0;
            const k = Math.max(1, Math.min(2.2, 0.8 / view.current.z));
            ctx.save();
            ctx.textBaseline = "middle";
            ctx.font = "600 13px Oswald, 'Arial Narrow', ui-sans-serif, sans-serif";
            const name = (empty ? `Build ${b.name}` : b.name).toUpperCase();
            const nw = ctx.measureText(name).width;
            ctx.font = "700 10px 'JetBrains Mono', ui-monospace, monospace";
            const lvTxt = empty ? "" : `LVL ${lv}`;
            const lw = lvTxt ? ctx.measureText(lvTxt).width + 12 : 0;
            const badge = left > 0 ? 18 : 0;
            const tw = 20 + nw + lw + badge + (badge ? 4 : 0);
            // nudge a tag that would be cut off by the edge of the screen
            const vw = view.current, half = tw / 2 * k + 5 / vw.z, x0 = -vw.x / vw.z + half, x1 = (W / dpr - vw.x) / vw.z - half;
            const tagX = Math.max(baseX - 60, Math.min(baseX + 60, Math.max(x0, Math.min(x1, baseX))));
            ctx.translate(tagX, baseY - 2); ctx.scale(k, k);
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
      // your decorations
      for (const d of decorOf(D)) if (d.kind === "street-lamp" || d.kind === "lantern") glows.push([wx(d.c + 0.5, d.r + 0.5), wy(d.c + 0.5, d.r + 0.5) - 38, 62]);
      const M = live.current.mode;
      for (const d of decorOf(D)) {
        const e = thingPic(d.kind);
        const X = wx(d.c + 0.5, d.r + 0.5), Y = wy(d.c + 0.5, d.r + 0.5);
        const flat = d.kind === "stone-path" || d.kind === "pond", sc = d.kind.startsWith("tree") ? 1.2 : 1;
        items.push({ depth: flat ? d.c + d.r - 0.4 : d.c + d.r + 1, draw: () => {
          if (!flat) shade(X, Y, d.kind.startsWith("tree") ? 22 : d.kind === "street-lamp" ? 8 : 15);
          ctx.drawImage(e.cv, X - e.ox * sc, Y - e.oy * sc, e.w * sc, e.h * sc);
          if (M && M.kind === "edit") {
            ctx.strokeStyle = "rgba(242,169,59,0.9)"; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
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
          ctx.fillStyle = ok ? "rgba(124,207,138,0.45)" : "rgba(239,106,85,0.45)";
          ctx.beginPath(); ctx.moveTo(wx(c, r), wy(c, r)); ctx.lineTo(wx(c + 1, r), wy(c + 1, r));
          ctx.lineTo(wx(c + 1, r + 1), wy(c + 1, r + 1)); ctx.lineTo(wx(c, r + 1), wy(c, r + 1)); ctx.closePath(); ctx.fill();
          const sc = M.item.startsWith("tree") ? 1.2 : 1, X = wx(c + 0.5, r + 0.5), Y = wy(c + 0.5, r + 0.5);
          ctx.globalAlpha = 0.7; ctx.drawImage(e.cv, X - e.ox * sc, Y - e.oy * sc, e.w * sc, e.h * sc); ctx.globalAlpha = 1;
        } });
      }
      for (const t of MAP_LAYOUT.woods) {
        const e = thingPic(t.kind);
        items.push({ depth: (t.y - ORIGIN_Y) / TH2, draw: () => { shade(t.x, t.y, 20 * t.sc); ctx.drawImage(e.cv, t.x - e.ox * t.sc, t.y - e.oy * t.sc, e.w * t.sc, e.h * t.sc); } });
      }
      items.push({ depth: 26.5, draw: () => drawGate(ctx) });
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
      for (const a of STREETS) for (const c of STREETS) if (Math.abs(a - c) < 9) items.push({ depth: a + c, draw: () => drawGarland(ctx, a, c, now) });
      // villagers
      for (const w of walkers.current) {
        w.X = null;                                // indoors: can't be tapped
        if (!w.route) {
          w.wait -= dt;
          if (w.wait > 0) continue;
          const k = Math.floor(now / 1000);
          const from = w.at || "hall";
          let to = pickTarget(w, S.built, k);
          if (to === from) to = from === "hall" ? (pickTarget(w, S.built, k + 1)) : "hall";
          w.route = planRoute(from, to); w.to = to; w.t = 0;
        }
        w.t += dt * 7;                            // steps are about 5 pixels apart
        const i = Math.floor(w.t);
        if (i >= w.route.length - 1) { w.at = w.to; w.route = null; w.wait = 2 + roll(w.id + now) * 5; continue; }
        const a = w.route[i], b = w.route[i + 1], f = w.t - i;
        const ahead = w.route[Math.min(w.route.length - 1, i + 4)];
        const e = IMG.get(`/villager-${w.look}-walk-${facing(ahead[0] - a[0], ahead[1] - a[1])}.png`);
        const lane = ((w.seed * 5) % 13) - 6;       // so they don't walk in single file
        const X = a[0] + (b[0] - a[0]) * f + lane, Y = a[1] + (b[1] - a[1]) * f + lane * 0.4;
        w.X = X; w.Y = Y;
        items.push({ depth: (Y - ORIGIN_Y) / TH2, draw: () => {
          ctx.fillStyle = "rgba(0,0,0,0.25)";
          ctx.beginPath(); ctx.ellipse(X, Y + 1, 9, 4, 0, 0, 7); ctx.fill();
          if (e && e.ok) {
            const frames = Math.max(1, Math.round(e.img.width / e.img.height));
            const fw = e.img.width / frames, fr = Math.floor(now / 110 + w.seed) % frames;
            const s = 0.62;
            ctx.drawImage(duskSprite(e), fr * fw, 0, fw, e.img.height, X - (fw * s) / 2, Y + 2 - e.img.height * s, fw * s, e.img.height * s);
          } else {
            ctx.fillStyle = "#e9d8b4"; ctx.beginPath(); ctx.arc(X, Y - 12, 6, 0, 7); ctx.fill();
          }
        } });
      }
      items.sort((a, b) => a.depth - b.depth);
      items.forEach(it => it.draw());
      hits.current = newHits;
      cv.__map = { view: view.current, hits: newHits, people: walkers.current.filter(w => w.X != null).map(w => ({ id: w.id, name: w.v.name, x: w.X, y: w.Y })), sky: SKY, tile: (c, r) => ({ x: wx(c + 0.5, r + 0.5), y: wy(c + 0.5, r + 0.5) }), can: (c, r) => canPlace(live.current.data, c, r) };   // lets the tests find buildings

      // lamplight, on top of everything that isn't in front of it
      ctx.globalCompositeOperation = "lighter";
      if (SKY === "night") for (const [X, Y, R] of glows) {
        if (newHits.some(h => X > h.x0 + 12 && X < h.x1 - 12 && Y > h.y0 + 14 && Y < h.y1 - 60)) continue;   // that lamp is behind a roof
        lightAt(ctx, X, Y, R, R, 0.5);
      }
      ctx.globalCompositeOperation = "source-over";
      // petals drifting down, slowly
      for (let i = 0; i < 46; i++) {
        const t = now / 1000, sp = 11 + rnd(i, 1, "pt") * 13, X = MID.x - 420 + (rnd(i, 2, "pt") * 900 + t * sp * 0.55) % 900 + Math.sin(t * 0.7 + i) * 16;
        const Y = MID.y - 640 + (rnd(i, 3, "pt") * 1180 + t * sp) % 1180, turn = t * (0.5 + rnd(i, 4, "pt")) + i;
        ctx.save(); ctx.translate(X, Y); ctx.rotate(turn); ctx.scale(1, 0.45 + 0.4 * Math.abs(Math.sin(turn * 1.3)));
        ctx.fillStyle = i % 3 ? (SKY === "day" ? "rgba(240,160,186,0.9)" : "rgba(244,178,202,0.8)") : "rgba(255,222,232,0.9)"; ctx.beginPath(); ctx.ellipse(0, 0, 3.4, 2.3, 0, 0, 7); ctx.fill(); ctx.restore();
      }
      // the edges fall away, so your eye stays on the town
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const vg = ctx.createRadialGradient(W / 2, H * 0.52, Math.min(W, H) * 0.42, W / 2, H * 0.52, Math.hypot(W, H) * 0.58);
      const edgeCol = SKY === "day" ? "74,62,44" : "9,11,24"; vg.addColorStop(0, `rgba(${edgeCol},0)`); vg.addColorStop(1, `rgba(${edgeCol},${SKY === "day" ? 0.26 : 0.5})`); ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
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
      const reach = Math.max(18, 19 / v.z);
      const near = walkers.current.filter(w => w.X != null).map(w => ({ w, d: Math.hypot(w.X - X, (w.Y - 15 - Y) * 0.85) })).filter(q => q.d < reach).sort((a, b) => a.d - b.d)[0];
      if (near && onVillager) { haptic(8); onVillager(near.w.id); return; }
      const hit = hits.current.filter(h => X >= h.x0 && X <= h.x1 && Y >= h.y0 && Y <= h.y1).sort((a, b) => b.d - a.d)[0];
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
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
// ═══════════════════════════════════════════════════════════════════════════
//  THE VILLAGE
// ═══════════════════════════════════════════════════════════════════════════
// What a building will do tonight, given what you've done today so far.
function tonightOf(data, id, dk, lv) {
  const b = buildingById(id);
  if (!b.need) return null;
  const built = data.tasks.some(t => !t.archived && t.home === id);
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
const glass = { background: "rgba(12,12,10,0.62)", backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
  border: "1px solid rgba(244,239,230,0.12)" };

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
  return (
    <div style={{ padding: "0 16px 30px" }}>
      {/* THE MAP, edge to edge, with the numbers floating on it */}
      <div style={{ margin: "0 -16px", position: "relative" }}>
        <VillageCanvas data={data} sim={sim} dk={today} onOpen={onOpen} onVillager={onVillager} update={update}
          mode={mode} onPlace={place} onPickDecor={setSell}
          height="max(420px, calc(100dvh - 150px - env(safe-area-inset-top, 0px)))"/>
        <div style={{ position: "absolute", top: 12, left: 12, right: 12, display: "flex", alignItems: "flex-start", gap: 8, pointerEvents: "none" }}>
          <div onClick={() => setInfo(true)} style={{ ...glass, borderRadius: 16, padding: "8px 12px 9px", pointerEvents: "auto", flexShrink: 0, cursor: "pointer" }}>
            <div style={{ ...T.label, fontSize: 9.5 }}>Your village ›</div>
            <div style={{ ...T.h2, fontSize: 19, marginTop: 2, color: needColor(sim.happy), whiteSpace: "nowrap" }}>{moodWord(sim.happy)}</div>
          </div>
          <div style={{ flex: 1 }}/>
          <div style={{ ...glass, borderRadius: 999, padding: "0 4px 0 12px", height: 44, display: "flex", alignItems: "center", gap: 2, pointerEvents: "auto", flexShrink: 0 }}>
            <SaveDot status={status} compact/>
            <button onClick={() => setShop(true)} aria-label="Shop" style={{ height: 40, marginLeft: 6, padding: "0 6px", background: "transparent", border: "none", color: SOLID, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>
              <Icon name="bag" size={20}/><span style={{ ...T.label, color: ACCENT, fontSize: 10 }}>{coins}</span>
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
          <button onClick={() => { haptic(8); update(d => ({ ...d, settings: { ...d.settings, sky: skyOf(d) === "day" ? "night" : "day" } })); }}
            aria-label={skyOf(data) === "day" ? "Switch to night" : "Switch to day"}
            style={{ position: "absolute", top: 64, right: 12, width: 44, height: 44, borderRadius: 22, ...glass, color: ACCENT, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name={skyOf(data) === "day" ? "moon" : "sun"} size={21}/>
          </button>
        )}
        <div style={{ position: "absolute", left: 12, right: 12, bottom: 12, ...glass, borderRadius: 18, display: "flex" }}>
          <HudStat label="Happiness" value={sim.happy} color={needColor(sim.happy)} bar={sim.happy} onClick={() => setInfo(true)}/>
          <div style={{ width: 1, background: HAIR, margin: "10px 0" }}/>
          <HudStat label="Villagers" value={`${sim.pop}/${sim.homes}`} note={sim.pop >= sim.homes ? "full" : "homes"} onClick={() => onOpen("hall")}/>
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
      <div style={{ ...T.label, textAlign: "center", margin: "12px 0 4px", fontSize: 9.5 }}>Tap a building or a villager · drag · pinch</div>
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
                <div style={{ fontFamily: DISPLAY, fontSize: 18, fontWeight: 600, letterSpacing: 0.4, textTransform: "uppercase", color: SOLID }}>
                  {v.name}{v.sick && <span style={{ ...T.label, color: BAD, marginLeft: 8 }}>sick</span>}
                </div>
                <div style={{ ...T.label, fontSize: 9, marginTop: 3 }}>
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
                <div style={{ flex: 1, fontFamily: DISPLAY, fontSize: 17, fontWeight: 600, textTransform: "uppercase" }}>{g.name}</div>
                <div style={T.label}>left {prettyDay(g.leftOn)}</div>
              </div>
            ))}
          </div>
          <div style={{ ...T.label, fontSize: 9, marginTop: 8, lineHeight: 1.6 }}>Get happiness back to 80 and they'll come home before any newcomers.</div>
        </>
      )}
      {letter && <Confirm title={`A note from ${letter.name}`} danger={false} yes="Close" onYes={() => setLetter(null)} onNo={() => setLetter(null)}
        body={<div style={{ background: "#efe6d2", borderRadius: 12, padding: 14, fontFamily: "Georgia, serif", fontSize: 15, lineHeight: 1.55, color: "#3a2f22", textAlign: "left" }}>{letter.letter}</div>}/>}

      {info && <VillageInfo sim={sim} onClose={() => setInfo(false)} onVillager={(id) => { setInfo(false); onVillager(id); }}/>}
    </div>
  );
}
function HudStat({ label, value, color = SOLID, bar, note, onClick }) {
  return (
    <div onClick={onClick} style={{ flex: 1, padding: "10px 12px 11px", minWidth: 0, cursor: onClick ? "pointer" : "default" }}>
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
            <div style={{ ...T.label, fontSize: 9 }}>{bd.to == null ? "Fully built" : `${bd.need} XP to level ${bd.lv + 1}`}</div>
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
              style={{ width: 40, height: 40, borderRadius: 20, border: "none", cursor: "pointer", fontFamily: MONO, fontSize: 12, fontWeight: 700,
                background: shown === l ? SOLID : l === bd.lv ? "rgba(242,169,59,0.25)" : "rgba(244,239,230,0.07)",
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
            <div style={{ width: 28, height: 28, borderRadius: 14, background: l === bd.lv ? ACCENT : "rgba(244,239,230,0.08)",
              color: l === bd.lv ? BG : SOLID, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: MONO, fontSize: 12, fontWeight: 700 }}>{l}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: DISPLAY, fontSize: 15, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4 }}>{LEVEL_NAMES[l]}</div>
              <div style={{ ...T.label, fontSize: 9, marginTop: 2 }}>{(isHall ? HALL_XP : BUILD_XP)[l]} XP</div>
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
        <div style={{ width: 110, height: 110, borderRadius: 24, background: "radial-gradient(circle at 50% 60%, #3a3a2e, #1a1915)", display: "flex",
          alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 }}>
          <div style={{ width: 128, height: 128, backgroundImage: `url(/villager-${(v.serial % 4) + 1}-walk-south.png)`,
            backgroundSize: "768px 128px", backgroundPosition: "0 0", imageRendering: "pixelated", backgroundRepeat: "no-repeat",
            filter: v.sick ? "saturate(0.3) brightness(0.85)" : "none" }}/>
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
        <div style={{ fontFamily: DISPLAY, fontSize: 19, fontWeight: 600, textTransform: "uppercase", color: ACCENT }}>The {v.trait}</div>
        <div style={{ ...T.body, marginTop: 4 }}>{v.name} is {v.about}. <NeedWord id={v.fav}/> counts <b style={{ color: SOLID }}>double</b> in their happiness.</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 10, ...T.label, fontSize: 9.5 }}>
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
      <div style={{ ...T.label, fontSize: 9, marginTop: 10, lineHeight: 1.7 }}>
        Happiness = the average of the built bars (★ counts double){v.sick ? `. Sick: every bar loses ${SICK_DRAIN} extra a night` : ""}{v.pride ? `, ${v.pride > 0 ? "+" : "−"}${Math.abs(v.pride)} from their shop` : ""}{v.friendBonus ? `, +${v.friendBonus} from friends` : ""}{v.bdayBonus ? `, +${v.bdayBonus} birthday` : ""}.
      </div>

      <div style={{ ...T.label, margin: "22px 0 10px" }}>Job</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        <button onClick={() => setJob(null)} style={BTN.chip(!job, SOLID)}>None</button>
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
      {!slim && now.length > 0 && <div style={{ ...T.label, fontSize: 9, margin: "8px 4px 0" }}>Hold a circle to log it · tap a name to edit</div>}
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
      {!n && <div style={{ ...T.label, fontSize: 9, margin: "-6px 0 16px" }}>Hold a circle to log it · tap a name to edit</div>}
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
          <span style={{ ...T.label, fontSize: 9, width: 86, textAlign: "right" }}>{SICK_WORDS[i]}</span>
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
              <div style={{ fontFamily: DISPLAY, fontSize: 17, fontWeight: 600, textTransform: "uppercase" }}>{v.name}</div>
              <div style={{ ...T.label, fontSize: 9 }}>{Math.round(recoverChance(v.happy, v.needs.healthy, sim.built.has("clinic"), share) * 100)}% chance to get better tonight, so far</div>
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
              <div style={{ fontFamily: DISPLAY, fontSize: 17, fontWeight: 600, textTransform: "uppercase" }}>{v.name}</div>
              <div style={{ ...T.label, fontSize: 9 }}>Happiness {v.happy}</div>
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
              <div style={{ fontFamily: DISPLAY, fontSize: 16, fontWeight: 600, textTransform: "uppercase", color: i === cur ? SOLID : DIM }}>{name}{i === cur ? " · you are here" : ""}</div>
              <div style={{ ...T.body, fontSize: 13, marginTop: 2 }}>{what}</div>
            </div>
          </div>
        ))}
      </div>
      <div style={{ ...T.label, fontSize: 9, marginTop: 8, lineHeight: 1.6 }}>Under 40, the unhappiest villager leaves. Your last villager always stays.</div>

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
            <div style={{ flex: 1, fontFamily: DISPLAY, fontSize: 17, fontWeight: 600, textTransform: "uppercase" }}>{v.name}{v.sick && <span style={{ ...T.label, color: BAD, marginLeft: 8 }}>sick</span>}</div>
            <div style={T.big(22, BAD)}>{v.happy}</div>
          </div>
        ))}
      </div>
      {risk.length > 0 && <div style={{ ...T.label, fontSize: 9, marginTop: 8, lineHeight: 1.6 }}>The village as a whole has to be under 40 for anyone to leave. When it is, the unhappiest one goes first.</div>}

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
  const P = ({ children }) => <div style={{ ...T.body, marginTop: 8, color: "rgba(244,239,230,0.78)" }}>{children}</div>;
  const Box = ({ children }) => <div style={{ ...CARD, padding: "4px 14px", marginTop: 12 }}>{children}</div>;
  const Line = ({ children, last }) => <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0", borderBottom: last ? "none" : `1px solid ${HAIR}`, ...T.body, fontSize: 13.5, color: SOLID }}>{children}</div>;
  return (
    <Sheet title="How it works" onClose={onClose} full>
      <div style={{ ...CARD, borderColor: "rgba(242,169,59,0.4)" }}>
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
        <div style={{ display: "flex", gap: 8, padding: "10px 0 6px", ...T.label, fontSize: 8.5 }}>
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
      <div style={{ ...CARD, marginTop: 12, borderColor: "rgba(242,169,59,0.35)" }}>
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
            {SHOP_ITEMS.filter(i => i.kind === g).map(i => {
              const can = coins >= i.price;
              return (
                <button key={i.id} onClick={() => can && onBuy(i.id)} style={{ background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 16,
                  padding: "8px 6px 10px", cursor: can ? "pointer" : "default", opacity: can ? 1 : 0.45, color: SOLID }}>
                  <div style={{ height: 70, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <ThingArt kind={i.id}/>
                  </div>
                  <div style={{ fontFamily: DISPLAY, fontSize: 13, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.3, marginTop: 4, lineHeight: 1.1 }}>{i.name}</div>
                  <div style={{ ...T.label, fontSize: 9.5, color: can ? ACCENT : FAINT, marginTop: 5 }}>{i.price} coins{owned(i.id) ? ` · own ${owned(i.id)}` : ""}</div>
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
    <div style={{ position: "fixed", inset: 0, zIndex: 85, background: "radial-gradient(90% 60% at 50% 20%, #2b2a24 0%, #0f0e0c 70%)",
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

        <button onClick={onClose} style={{ ...BTN.outline, width: "100%", marginTop: 28, background: SOLID, color: BG }}>{closeText}</button>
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
    <div style={{ position: "fixed", inset: 0, zIndex: 90, background: "radial-gradient(80% 50% at 50% 35%, #2a2824 0%, #0f0e0c 75%)",
      display: "flex", flexDirection: "column", paddingTop: "calc(env(safe-area-inset-top, 0px) + 16px)", paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
      <div style={{ display: "flex", justifyContent: "center", gap: 6, padding: "6px 0 10px" }}>
        {[0,1,2,3].map(i => <div key={i} style={{ width: i === step ? 18 : 6, height: 6, borderRadius: 3, background: i === step ? SOLID : "rgba(244,239,230,0.2)" }}/>)}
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
            <div style={{ fontFamily: DISPLAY, fontSize: 17, fontWeight: 600, textTransform: "uppercase", color: buildingById(h).color }}>{buildingById(h).name}</div>
            <div style={{ ...T.label, fontSize: 9, marginTop: 4 }}>{chosen.filter(s => s.home === h).map(s => s.name).join(" · ")}</div>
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
                <div style={{ fontFamily: DISPLAY, fontSize: 22, fontWeight: 600, textTransform: "uppercase" }}>{v.name}</div>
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
    <div style={{ ...CARD, margin: "12px 0 0", display: "flex", gap: 12, alignItems: "center", borderColor: "rgba(242,169,59,0.4)", animation: "vpop .3s ease-out" }}>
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
        const left = list.filter(t => !isWeekly(t) && !t.vice && !isDoneOn(t, dk)).length;
        return (
          <div key={b.id} style={{ marginTop: 30, background: "rgba(244,239,230,0.025)", border: `1px solid ${HAIR}`,
            borderRadius: 20, padding: "14px 16px 4px", borderTop: `2px solid ${b.color}` }}>
            <div style={{ display: "flex", alignItems: "baseline" }}>
              <div style={{ ...T.label, color: b.color, flex: 1 }}>{b.name}</div>
              <div style={{ ...T.label, fontSize: 9 }}>{left ? `${left} left` : "all done"}</div>
            </div>
            {list.map((t, i) => <HabitRow key={t.id} t={t} dk={dk} last={i === list.length - 1} onTap={() => onTap(t.id, dk)} onEdit={() => onEdit(t.id)}/>)}
          </div>
        );
      })}
      {due.length > 0 && <div style={{ ...T.label, fontSize: 9, textAlign: "center", marginTop: 14 }}>Hold a circle to log it</div>}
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
// The six buildings a habit can live in. The Town Hall isn't one: it grows
// from everyone's XP and doesn't look after any need itself.
const HOME_CHOICES = BUILDINGS.filter(b => b.need);
function BuildingPicker({ value, onChange }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
      {HOME_CHOICES.map(b => {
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
    if (step === 0 && !f.home) { const g = guessHome({ name: f.name }); if (g !== "hall") set("home", g); }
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
function HabitEditor({ data, id, home, onSave, onDelete, onClose }) {
  const orig = id ? data.tasks.find(t => t.id === id) : null;
  const [f, setF] = useState(() => orig ? { ...orig } : blankHabit(home));
  const [sure, setSure] = useState(false);
  const [resetAsk, setResetAsk] = useState(false);
  if (!orig) return <NewHabitFlow home={home} onSave={onSave} onClose={onClose}/>;
  const today = todayKey(dayStartOf(data));
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const days = Array.isArray(f.days) && f.days.length ? f.days : [0,1,2,3,4,5,6];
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
      <Row label="Counting since">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ flex: 1, fontFamily: DISPLAY, fontSize: 20, fontWeight: 600, textTransform: "uppercase" }}>{bornOn(f) ? prettyDay(bornOn(f)) : "Always"}</div>
          <button onClick={() => setResetAsk(true)} style={{ ...BTN.quiet, padding: "10px 14px" }}>Start fresh</button>
        </div>
        <div style={{ ...T.label, fontSize: 9, marginTop: 8, lineHeight: 1.6 }}>Days before this don't count as missed, and its success rate starts here.</div>
      </Row>
      <HabitHistory t={f} today={today}/>
      {f.home === "hall" && <div style={{ ...T.body, color: ACCENT, marginTop: 14 }}>Pick a building for this habit. The Town Hall no longer holds habits.</div>}
      <button onClick={() => f.name.trim() && f.home !== "hall" && onSave({ ...f, name: f.name.trim(), days })}
        style={{ ...BTN.solid, width: "100%", marginTop: 22, opacity: f.home === "hall" ? 0.4 : 1 }}>Save</button>
      <button onClick={() => setSure(true)} style={{ ...BTN.quiet, width: "100%", marginTop: 10, color: BAD }}>Delete habit</button>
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
          const bg = before || d > today ? "transparent" : ok ? SOLID : isDue && past ? "rgba(239,106,85,0.35)" : "rgba(244,239,230,0.06)";
          return (
            <div key={d} style={{ aspectRatio: "1 / 1", borderRadius: "50%", background: bg, display: "flex", alignItems: "center", justifyContent: "center",
              fontFamily: MONO, fontSize: 10, fontWeight: 700, color: ok && !before ? BG : before ? "rgba(244,239,230,0.18)" : FAINT,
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
          <div style={{ fontFamily: DISPLAY, fontSize: 20, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 10 }}>{t.name}</div>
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
      <div style={{ display: "flex", background: "rgba(244,239,230,0.07)", borderRadius: 999, padding: 3, marginBottom: 18 }}>
        {[["board", "Board"], ["lists", "Lists"]].map(([k, l]) => (
          <button key={k} onClick={() => setView(k)} style={{ flex: 1, border: "none", borderRadius: 999, padding: "11px 0", cursor: "pointer",
            fontFamily: MONO, fontSize: 11.5, fontWeight: 700, letterSpacing: 1.2, textTransform: "uppercase",
            background: view === k ? SOLID : "transparent", color: view === k ? BG : DIM }}>{l}</button>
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
            background: col === c.id ? "rgba(244,239,230,0.08)" : "transparent", padding: "10px 0 9px", cursor: "pointer", color: SOLID }}>
            <div style={T.big(24, col === c.id ? SOLID : DIM)}>{(k[c.id] || []).length}</div>
            <div style={{ ...T.label, fontSize: 9, marginTop: 5, color: col === c.id ? SOLID : FAINT }}>{c.name}</div>
          </button>
        ))}
      </div>
      {col !== "done" && (
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && add()}
            placeholder={`Add to ${BOARD_COLS.find(c => c.id === col).name.toLowerCase()}`}
            style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 14, padding: "13px 14px",
              color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
          <button onClick={add} aria-label="Add" style={{ width: 48, borderRadius: 14, border: "none", background: SOLID, color: BG, cursor: "pointer",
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
                  border: col === "done" ? "none" : `1.5px solid rgba(244,239,230,0.3)`, background: col === "done" ? SOLID : "transparent",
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
              <div style={{ fontFamily: DISPLAY, fontSize: 21, fontWeight: 600, letterSpacing: 0.5, textTransform: "uppercase", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.name}</div>
              <div style={{ ...T.label, fontSize: 9, marginTop: 4 }}>{done}/{all} done</div>
            </div>
            <Icon name="next" size={18} color={FAINT}/>
          </div>
        );
      })}
      <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
        <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === "Enter" && add()} placeholder="New page"
          style={{ flex: 1, minWidth: 0, background: BG_UP, border: `1px solid ${HAIR}`, borderRadius: 14, padding: "13px 14px", color: SOLID, fontFamily: FONT, fontSize: 15, outline: "none" }}/>
        <button onClick={add} aria-label="Add page" style={{ width: 48, borderRadius: 14, border: "none", background: SOLID, color: BG, cursor: "pointer",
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
              style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", outline: "none", color: SOLID, fontFamily: DISPLAY, fontSize: 26, fontWeight: 700, textTransform: "uppercase" }}/>
          : <div onClick={() => setEdit({ kind: "page", text: list.name })} style={{ flex: 1, minWidth: 0, fontFamily: DISPLAY, fontSize: 26, fontWeight: 700, textTransform: "uppercase", color: list.color, cursor: "text" }}>{list.name}</div>}
        <button onClick={() => setAsk(true)} aria-label="Delete page" style={{ width: 40, height: 40, background: "transparent", border: "none", color: FAINT, cursor: "pointer" }}><Icon name="trash" size={19}/></button>
      </div>
      {list.items.map(it => (
        <div key={it.id} style={{ borderBottom: `1px solid ${HAIR}`, padding: "6px 0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 0" }}>
            {circle({on: it.done, onClick: () => toggle(it.id, null)})}
            {text_({ it, pid: null })}
            {it.children.length > 0 && (
              <button onClick={() => mut(l => ({ ...l, items: l.items.map(x => x.id === it.id ? { ...x, collapsed: !x.collapsed } : x) }))}
                style={{ ...T.label, fontSize: 9, background: "rgba(244,239,230,0.07)", border: "none", borderRadius: 999, padding: "5px 8px", cursor: "pointer", color: DIM }}>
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
      <div style={{ ...T.label, fontSize: 9, textAlign: "center", marginTop: 12, lineHeight: 1.7 }}>Tap text to edit · + adds a sub-bullet · › sends it to the board</div>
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
              <circle cx="145" cy="145" r={R} fill="none" stroke="rgba(244,239,230,0.07)" strokeWidth="10"/>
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
          <button onClick={() => finish(false)} style={{ ...BTN.outline, flex: 1, background: SOLID, color: BG }}>Finish</button>
        </div>
        <button onClick={cancel} style={{ background: "none", border: "none", ...T.label, marginTop: 18, cursor: "pointer", padding: 8 }}>
          Throw this session away
        </button>
        <div style={{ ...T.label, fontSize: 9, textAlign: "center", marginTop: 4, lineHeight: 1.7, opacity: 0.8 }}>Keeps counting if you lock your phone or close the app</div>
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
      <div style={{ ...T.label, fontSize: 9.5, lineHeight: 1.7, marginTop: 6 }}>Time a habit for at least a minute and it pays its XP <span style={{ color: ACCENT }}>twice</span> today: a 6 XP habit becomes 12.</div>

      {/* which habit: one big row, opens a clean picker */}
      <button onClick={() => setPicking(true)} aria-label="Choose habit" style={{ width: "100%", marginTop: 22, background: "rgba(244,239,230,0.04)", border: `1px solid ${HAIR}`,
        borderLeft: `3px solid ${cb ? cb.color : HAIR}`, borderRadius: 18, padding: "16px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer", textAlign: "left", color: SOLID }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ ...T.label, fontSize: 9, color: cb ? cb.color : FAINT }}>{cb ? cb.name : "Habit"}</div>
          <div style={{ fontFamily: DISPLAY, fontSize: 24, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, marginTop: 4,
            color: chosen ? SOLID : FAINT, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{chosen ? chosen.name : "Choose a habit"}</div>
        </div>
        <Icon name="next" size={20} color={FAINT}/>
      </button>

      {/* what kind of timer */}
      <div style={{ display: "flex", background: "rgba(244,239,230,0.07)", borderRadius: 999, padding: 3, marginTop: 14 }}>
        {[["up", "Count up"], ["down", "Countdown"], ["intervals", "Intervals"]].map(([k, l]) => (
          <button key={k} onClick={() => setMode(k)} style={{ flex: 1, border: "none", borderRadius: 999, padding: "11px 0", cursor: "pointer",
            fontFamily: MONO, fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase",
            background: mode === k ? SOLID : "transparent", color: mode === k ? BG : DIM }}>{l}</button>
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
            {[10, 20, 30, 45, 60].map(m => <button key={m} onClick={() => setWork(m)} style={{ ...BTN.chip(work === m, SOLID), padding: "8px 12px" }}>{m}</button>)}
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
              <button key={l} onClick={() => { setWork(w); setRest(r); setRounds(n); }} style={{ ...BTN.chip(work === w && rest === r && rounds === n, SOLID), padding: "8px 12px" }}>{l} {w}/{r}</button>
            ))}
          </div>
        </>}
        {totalMin != null && <div style={{ ...T.label, marginTop: 16 }}>{fmtMin(totalMin)} total{mode === "intervals" ? " · only work time counts" : ""}</div>}
      </div>

      <div style={{ display: "flex", justifyContent: "center", marginTop: 10 }}>
        <button onClick={startIt} aria-label="Start" style={{ width: 96, height: 96, borderRadius: 48, border: "none", cursor: "pointer",
          background: pick ? SOLID : "rgba(244,239,230,0.12)", color: pick ? BG : FAINT, display: "flex", alignItems: "center", justifyContent: "center",
          boxShadow: pick ? "0 10px 40px rgba(244,239,230,0.12)" : "none" }}>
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
                    <div style={{ fontFamily: DISPLAY, fontSize: 20, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.4, color: pick === t.id ? ACCENT : SOLID }}>{t.name}</div>
                    <div style={{ ...T.label, fontSize: 9, marginTop: 3 }}>{bb.name} · {xpFor(t.effort)} XP, {xpFor(t.effort) * 2} if timed{done ? " · done already" : ""}</div>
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
                <div style={{ ...T.label, fontSize: 9, lineHeight: 1.6, marginBottom: 4 }}>You can still train these. The XP goes to their building as usual.</div>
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
      <div style={{ ...T.label, fontSize: 9 }}>{label}</div>
      <div style={{ ...T.big(38), margin: "8px 0 2px" }}>{value}</div>
      <div style={{ ...T.label, fontSize: 9 }}>{unit}</div>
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
          const bg = s == null ? BG_UP : s >= 1 ? GOOD : s >= 0.5 ? ACCENT : s > 0 ? "rgba(239,106,85,0.6)" : "rgba(239,106,85,0.25)";
          return (
            <button key={dk} onClick={() => { setSel(dk); if (hasNight(dk)) onNight(dk); }} style={{ aspectRatio: "1 / 1", borderRadius: 10, border: dk === sel ? `2px solid ${SOLID}` : `1px solid ${HAIR}`,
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
        {due.length === 0 && <div style={{ ...T.body, marginTop: 8 }}>Nothing was due.</div>}
        {due.map(t => (
          <div key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: `1px solid ${HAIR}` }}>
            <span style={{ width: 20, color: doneOn(t, sel) ? GOOD : sel < today ? BAD : FAINT, fontWeight: 900 }}>{doneOn(t, sel) ? "✓" : sel < today ? "✕" : "·"}</span>
            <span style={{ ...T.body, color: SOLID, flex: 1 }}>{t.name}</span>
            <span style={{ ...T.small, color: buildingById(t.home).color }}>{buildingById(t.home).name}</span>
          </div>
        ))}
        {hasNight(sel) && (
          <button onClick={() => onNight(sel)} style={{ ...BTN.ghost, width: "100%", marginTop: 12 }}>That night's summary</button>
        )}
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
const OTHER_COLOR = "rgba(244,239,230,0.45)";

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
      <text x={r} y={r - 2} textAnchor="middle" fill={SOLID} style={{ fontFamily: DISPLAY, fontSize: 30, fontWeight: 700 }}>{total}</text>
      <text x={r} y={r + 16} textAnchor="middle" fill={FAINT} style={{ fontFamily: MONO, fontSize: 9, fontWeight: 700, letterSpacing: 1.2 }}>OBJECTIONS</text>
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
      <div style={{ ...T.label, fontSize: 9 }}>{label}</div>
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
          {["M","T","W","T","F","S","S"].map((l, i) => <div key={i} style={{ ...T.label, fontSize: 9, textAlign: "center", paddingBottom: 3 }}>{l}</div>)}
          {cells.map((k, i) => {
            if (!k) return <div key={i}/>;
            const x = salesDay(data, k);
            const on = k === sel;
            return (
              <button key={k} onClick={() => { setSel(k); setView("day"); }} aria-label={prettyDay(k)}
                style={{ aspectRatio: "1 / 1", borderRadius: 9, padding: 0, cursor: "pointer", position: "relative",
                  border: on ? `2px solid ${SOLID}` : `1px solid ${HAIR}`,
                  background: x.doors ? `rgba(242,169,59,${0.15 + 0.6 * (x.doors / maxDoors)})` : BG,
                  color: x.doors ? SOLID : DIM, opacity: k > today ? 0.35 : 1,
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", fontFamily: FONT }}>
                <span style={{ fontSize: 12.5, fontWeight: 800 }}>{Number(k.slice(8))}</span>
                {x.doors > 0 && <span style={{ fontFamily: MONO, fontSize: 8.5, fontWeight: 700, marginTop: 1 }}>{x.doors}</span>}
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
                    <div key={c.id} style={{ display: "flex", borderRadius: 13, border: `1px solid ${n ? ACCENT : HAIR}`, background: n ? "rgba(242,169,59,0.12)" : BG_UP, overflow: "hidden" }}>
                      <button onClick={() => { haptic(8); addObj(c.id, 1); }}
                        style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", padding: "11px 10px", textAlign: "left", cursor: "pointer",
                          fontFamily: FONT, fontSize: 13, fontWeight: 700, color: SOLID, lineHeight: 1.25 }}>
                        {c.name}{n > 0 && <span style={{ color: ACCENT, fontWeight: 850 }}> · {n}</span>}
                      </button>
                      {n > 0 && (
                        <button onClick={() => addObj(c.id, -1)} aria-label={`One less ${c.name}`}
                          style={{ width: 34, background: "transparent", border: "none", borderLeft: `1px solid ${HAIR}`, color: DIM, fontSize: 18, cursor: "pointer" }}>−</button>
                      )}
                    </div>
                  );
                })}
                <div style={{ display: "flex", borderRadius: 13, border: `1px dashed ${d.other.length ? ACCENT : FAINT}`, background: d.other.length ? "rgba(242,169,59,0.12)" : "transparent", overflow: "hidden" }}>
                  <button onClick={() => setOtherOpen(true)} style={{ flex: 1, minWidth: 0, background: "transparent", border: "none", padding: "11px 10px", textAlign: "left", cursor: "pointer",
                    fontFamily: FONT, fontSize: 13, fontWeight: 700, color: d.other.length ? SOLID : DIM }}>Other…{d.other.length > 0 && <span style={{ color: ACCENT, fontWeight: 850 }}> · {d.other.length}</span>}</button>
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
            <div style={{ display: "flex", justifyContent: "space-between", ...T.label, fontSize: 8.5, marginTop: 6 }}><span>1</span><span>{count}</span></div>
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
  const [report, setReport] = useState(null);   // a night to show: { dk, from }
  const [toastMsg, setToastMsg] = useState(null);

  // Paint the whole page dark, so no strip of another color shows at the
  // edges or when you pull the page past its end.
  useEffect(() => {
    try {
      document.documentElement.style.background = BG;
      document.body.style.background = BG;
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
      m.content = BG;
    } catch {}
  }, []);
  useEffect(() => { try { localStorage.setItem("life-rpg-tab", tab); } catch {} }, [tab]);
  // Give the village its starter decorations once (and refresh them when
  // the layout changes). Things you bought are never touched.
  useEffect(() => {
    if (!data || data.town.starter === STARTER_VERSION) return;
    update(d => ({ ...d, town: { ...d.town, starter: STARTER_VERSION,
      decor: settleDecor(decorOf(d).filter(x => !x.free)) } }));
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
        paddingTop: "env(safe-area-inset-top, 0px)", overscrollBehavior: "contain" }}>
        <div style={{ maxWidth: 560, margin: "0 auto", minHeight: "100%" }}>
          {status === "failed" && (
            <div onClick={retry} style={{ margin: "10px 16px 0", padding: "10px 14px", borderRadius: 12, background: "rgba(239,106,85,0.15)",
              border: `1px solid ${BAD}`, ...T.body, color: SOLID, cursor: "pointer" }}>
              Your last change didn't save. Tap to try again.
            </div>
          )}
          {tab === "village" && <VillageScreen data={data} sim={sim} today={today} status={status} update={update}
            onTap={(id) => tap(id, today)} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}
            onOpen={setOpen} onSettings={() => setSettings(true)} onHelp={() => setHelp(true)} onReport={() => setReport({ dk: null, from: "village" })}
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

      <TabBar tab={tab} order={data.settings.tabOrder} onPick={(id) => { setTab(id); if (id === "today") setDk(null); }}
        onReorder={(order) => update(d => ({ ...d, settings: { ...d.settings, tabOrder: order } }))}/>

      {open && <BuildingSheet data={data} sim={sim} id={open} dk={today} onClose={() => setOpen(null)}
        onTap={(id) => tap(id, today)} onEdit={(id) => setEdit({ id })} onNew={(home) => setEdit({ home })}/>}
      {edit !== undefined && <HabitEditor data={data} id={edit.id} home={edit.home}
        onSave={saveHabit} onDelete={deleteHabit} onClose={() => setEdit(undefined)}/>}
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

// ── THE TAB BAR ────────────────────────────────────────────────────────────
// Tap to switch. Press and hold one to pick it up, slide it along, let go
// to drop it in its new place. The order is saved with everything else.
function orderedTabs(order) {
  const ids = Array.isArray(order) ? order.filter(id => TABS.some(t => t.id === id)) : [];
  TABS.forEach(t => { if (!ids.includes(t.id)) ids.push(t.id); });
  return ids.map(id => TABS.find(t => t.id === id));
}
function TabBar({ tab, order, onPick, onReorder }) {
  const [tabs, setTabs] = useState(() => orderedTabs(order));
  const [drag, setDrag] = useState(null);          // id being moved
  const timer = useRef(0), startX = useRef(0), moved = useRef(false), bar = useRef(null);
  useEffect(() => { if (!drag) setTabs(orderedTabs(order)); }, [order, drag]);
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
    if (drag) { onReorder(tabs.map(t => t.id)); setDrag(null); justDragged.current = true; }
  };
  return (
    <nav ref={bar} onPointerMove={move} onPointerLeave={() => clearTimeout(timer.current)}
      style={{ flexShrink: 0, display: "flex", background: BG, borderTop: `1px solid ${HAIR}`,
        // the home-bar area on iPhones is tall; tuck the tabs into the top of it
        paddingBottom: "max(4px, calc(env(safe-area-inset-bottom, 0px) - 16px))",
        touchAction: drag ? "none" : "auto", position: "relative" }}>
      {drag && <div style={{ position: "absolute", top: -26, left: 0, right: 0, textAlign: "center", ...T.label, fontSize: 9, color: ACCENT, pointerEvents: "none" }}>Slide to move · let go to drop</div>}
      {tabs.map(t => {
        const on = tab === t.id, lifted = drag === t.id;
        return (
          <button key={t.id} onPointerDown={(e) => down(t.id, e)} onPointerUp={up} onContextMenu={e => e.preventDefault()}
            onClick={() => { if (justDragged.current) { justDragged.current = false; return; } onPick(t.id); }}
            style={{ flex: 1, background: lifted ? "rgba(244,239,230,0.08)" : "transparent", border: "none", padding: "10px 0 6px", cursor: "pointer",
              color: on || lifted ? SOLID : FAINT, fontFamily: FONT, position: "relative", borderRadius: 14,
              transform: lifted ? "translateY(-6px) scale(1.08)" : "none", transition: "transform .15s",
              WebkitUserSelect: "none", userSelect: "none", WebkitTouchCallout: "none", touchAction: "manipulation" }}>
            {on && !drag && <div style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 22, height: 2, borderRadius: 1, background: ACCENT }}/>}
            <div style={{ display: "flex", justifyContent: "center" }}><Icon name={t.icon} size={22} stroke={on ? 2.1 : 1.7}/></div>
            <div style={{ fontFamily: MONO, fontSize: 8, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", marginTop: 5 }}>{t.label}</div>
          </button>
        );
      })}
    </nav>
  );
}
