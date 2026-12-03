"use client";

import { useState, useEffect, useRef } from "react";

const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

// ── ECONOMY ───────────────────────────────────────────────────────────────────
// THE ECONOMY. Gains and decay are deliberately EQUAL: clearing a mission pays
// what missing it costs. Gains used to be 0.012 against a decay of 0.015, so
// every mission was a losing bet by 25% before a curse mark was anywhere near
// it — and with curses in the mix a bad day cost about 1.5x what a perfect one
// paid. The effect was that a low-motivation week did not just stall you, it
// dug a hole, and coming back to a hole is exactly when you least want to open
// the app. Break-even went from needing 61% of days clean to 55%.
//
// Raising this does NOT move your rank: category values are stored, and only
// what missions pay from here on changes.
const GAIN_MULT  = 0.015;
const DECAY_MULT = 0.015;
const BONUS_PER_EXTRA = 0.25;
const MAX_BONUS_MULT  = 2.0;
// Reward curves with difficulty rather than running flat, so an S+ mission is
// worth several B missions. Normalised at 5 so overall pacing is unchanged.
const DIFF_CURVE = (imp) => Math.pow(Math.max(1, Math.min(10, imp)), 1.7) / Math.pow(5, 0.7);
const calcPoints = (imp) => +(DIFF_CURVE(imp) * GAIN_MULT).toFixed(4);
// CURSE MARK — the hard mode. A cursed mission pays exactly the same chakra for
// clearing it, but the toll for leaving it undone is raised. Reward untouched,
// stakes raised, which is the whole point of marking a mission you must not skip.
// Was 2x. At that rate a cursed miss cost two and a half times what clearing it
// paid, so a week with one bad day went backwards however well the rest went.
// A forbidden mission reads this too: slipping on a cursed one costs the
// multiplied toll, while holding out still pays the plain reward.
const CURSE_MULT = 1.5;

// ── SLIPPING ─────────────────────────────────────────────────────────────────
// Giving in to a forbidden mission no longer costs XP at midnight; it takes a
// whole rank, immediately, and drops you to the BOTTOM of the one below. The
// point is that it is visible: the fit changes, so you are looking at the cost
// rather than reading about it.
//
// The rating a demotion lands on: the floor of the rank below the current one.
// Rank comes off a 0-100 reading, and each rung is RANK_SPAN wide.
const RANK_SPAN = 4.2;
function demotedRating(xpNow) {
  const lvl = getLevel(xpNow).lvl;
  return Math.max(0, (lvl - 1) * RANK_SPAN);
}

// The rank is read off the FIRST category, so that is the one that has to land
// exactly on the floor. The charge is then taken off every category, the same
// way a downtime session is charged, so nothing drifts out of step behind it.
function demoteCats(cats) {
  if (!cats || !cats.length) return { cats, drop: 0, toLvl: 0 };
  const lead = cats[0];
  const maxV = lead.maxValue || XP_MAX;
  const xpNow = Math.max(0, Math.min(100, (lead.value / maxV) * 100));
  const target = demotedRating(xpNow);
  const toLvl = getLevel(xpNow).lvl > 0 ? getLevel(xpNow).lvl - 1 : 0;
  const drop = Math.max(0, lead.value - (target / 100) * maxV);
  if (drop <= 1e-9) return { cats, drop: 0, toLvl };
  return { cats: cats.map(c=>({ ...c, value: Math.max(0, c.value - drop) })),
           drop, toLvl };
}
function rankNameAt(data, cats) {
  const c0 = (cats||[])[0];
  if (!c0) return "";
  const x = Math.max(0, Math.min(100, (c0.value / (c0.maxValue || XP_MAX)) * 100));
  const lvl = getLevel(x).lvl;
  return getTitle(data, lvl) || (LEVELS[lvl] || {}).name || "";
}

// ── ESSENTIAL ─────────────────────────────────────────────────────────────────
// The axis that actually decides what the day is about. Rank says how hard a
// mission is and a curse mark says how badly you must not skip it, but neither
// of them says whether it MATTERS — so a tidy-the-desk mission sat in the same
// list as the one thing that had to happen, and got done first because it was
// easier.
//
// There used to be two classes of mission — essential ones that moved your rank
// and casual ones that paid a third and never cost anything. It was one dial too
// many: deciding which bucket a habit belonged in was its own chore, and the
// answer changed week to week. Now, if a mission is on the list, it counts. What
// separates a big one from a small one is its RANK, which already sets what it
// is worth, and that is enough.
//
// The curse mark still multiplies the penalty on top of all this.
const MISSION_MULT = 1.5;        // what any mission is worth, up and down

// How far back a per-day record is worth keeping. Only the slip snapshots use
// it now, but they NEED it: without a floor a save accumulates one entry per
// slip for ever. (This declaration went missing when the essential flag was
// removed — its other user went with it and took the const along. Every load
// of a save with a slip snapshot in it then threw.)
const DAY_MEMORY = 120;

// THE TWO FUNCTIONS EVERY XP MOVE GOES THROUGH. task.points and task.decayRate
// are the BASE figures from the difficulty curve; these are what the mission is
// actually worth. Nothing should read the raw fields to move XP — keeping it to
// two functions is what stopped the rules drifting apart last time, and the day
// argument stays on both so a future per-day rule has somewhere to live.
function taskGainOn(task, dk) {
  return (task.points || 0) * MISSION_MULT;
}
function taskDecayOn(task, dk) {
  return (task.decayRate || 0) * MISSION_MULT;
}
const isCursed = (t) => !!(t && t.curse);
// THE DAY ROLLOVER. A day does not end at midnight, it ends at 3am, so a late
// night still logs against the day it belongs to. 1am Saturday is still Friday.
//
// The rule that keeps this safe: anything asking "what day is it RIGHT NOW"
// goes through dayNow(); anything handed a specific date is left exactly as it
// is, because a stored day key is already a day, not a moment, and shifting it
// would walk it back to the day before. That is why dateKey() shifts only when
// it is called with no argument.
// THE BOARD COLUMNS, defined once. They lay out as a 2x2 grid — To Do and In
// Progress across the top, Today and Done underneath — and five separate places
// read this order: the count tiles, the grid itself, the MOVE TO buttons, the
// long-press advance and the drag targeting. They used to carry their own
// copies of the list; one array means they cannot drift apart.
const BOARD_COLS = [
  { col:"todo",  label:"TO DO",       short:"To Do",       color:"#3b82f6", chip:"#38bdf8", icon:"\u2630" },
  { col:"doing", label:"IN PROGRESS", short:"In Progress", color:"#f59e0b", chip:"#f59e0b", icon:"\u25d1" },
  { col:"today", label:"TODAY",       short:"Today",       color:"#a855f7", chip:"#c084fc", icon:"\u2605" },
  { col:"done",  label:"DONE",        short:"Done",        color:"#22c55e", chip:"#34d399", icon:"\u2713" },
];
const BOARD_COL_IDS = BOARD_COLS.map(c => c.col);
const EMPTY_BOARD = () => BOARD_COL_IDS.reduce((o,c)=>(o[c]=[], o), {});

const DAY_ROLLOVER_HOUR = 3;
function dayNow() {
  const d = new Date();
  d.setHours(d.getHours() - DAY_ROLLOVER_HOUR);
  return d;                       // day fields only — its clock time is a lie
}
// Milliseconds until the next rollover, for the timer that flips the app over.
function msToRollover() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(DAY_ROLLOVER_HOUR, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next - now;
}
// XP is shown as whole numbers — internally a point is a tenth of one. A real
// gain never rounds away to zero, or the smallest missions would read "+0".
const xpInt = (v) => {
  const n = Math.round((v||0) * 10);
  return (n === 0 && Math.abs(v||0) > 1e-9) ? ((v||0) > 0 ? 1 : -1) : n;
};
const CURSE_COLOR = "#c039d8";
// One magatama — a ball with a tail that wraps right back around it, which is
// what makes it read as a "9". The shape is fixed in local units and placed by
// transform, so it keeps those proportions at any size instead of flattening
// into a scratch. `deg` turns it, so a row of them can follow a curve.
function magatamaEls(key, cx, cy, size, deg, fill, op) {
  return [
    <g key={key} fill={fill} opacity={op}
       transform={`translate(${cx} ${cy}) rotate(${deg}) scale(${size}) translate(-0.26 0)`}>
      <circle cx="0" cy="0" r="0.46"/>
      <path d="M 0.12 -0.44 Q 1.06 -0.3 0.94 0.5 Q 0.62 -0.06 -0.06 0.44 Z"/>
    </g>,
  ];
}
// A Sharingan tomoe: a fat comma whose hooked tail points outward from the
// centre of the eye. Short and radial on purpose — tails swept ALONG the ring
// run into one another and make the single bladed pinwheel of a Mangekyo,
// which is the shape this must not be. The three slots never move, so a tomoe
// earned at one rank sits in the same place at the next.
const TOMOE_HEAD = 0.52;
const TOMOE_TAIL = "M .02 -.52 C .75 -.62 1.45 -.34 1.62 .12 C 1.0 -.02 .5 .2 .18 .52 Z";
function tomoeRing(key, cx, cy, anchorR, size, fill, n) {
  const els = [];
  for (let i=0;i<n;i++){
    const deg = i*120 - 90;
    const rad = deg * Math.PI/180;
    els.push(
      <g key={`${key}${i}`} fill={fill} transform={
        `translate(${cx + Math.cos(rad)*anchorR} ${cy + Math.sin(rad)*anchorR})`
        + ` rotate(${deg + 25}) scale(${size})`}>
        <circle cx="0" cy="0" r={TOMOE_HEAD}/>
        <path d={TOMOE_TAIL}/>
      </g>
    );
  }
  return els;
}
// Three tomoe round a point — the cursed-seal mark, legible down to 13px. It
// keeps its own geometry: three big commas filling a ring and six small ones
// strung along a necklace want different proportions, and sharing one shape
// between them made both worse.
function curseMarkEls(cx, cy, r, op, fill) {
  const F = fill || CURSE_COLOR;
  const els = [];
  const P = (ang, rad) => [cx + Math.cos(ang)*rad, cy + Math.sin(ang)*rad];
  for (let i=0;i<3;i++){
    const a  = (i*120 - 90) * Math.PI/180;
    const hr = r*0.21;
    const [hx,hy]   = P(a, r*0.58);
    const [b1x,b1y] = [hx + Math.cos(a)*hr, hy + Math.sin(a)*hr];
    const [b2x,b2y] = [hx - Math.cos(a)*hr, hy - Math.sin(a)*hr];
    const [tx,ty]   = P(a + 1.42, r*0.80);
    const [ox,oy]   = P(a + 0.74, r*0.99);
    const [ix,iy]   = P(a + 0.74, r*0.60);
    els.push(<circle key={`ch${i}`} cx={hx} cy={hy} r={hr} fill={F} opacity={op}/>);
    els.push(<path key={`ct${i}`} opacity={op} fill={F}
      d={`M ${b1x} ${b1y} Q ${ox} ${oy} ${tx} ${ty} Q ${ix} ${iy} ${b2x} ${b2y} Z`}/>);
  }
  return els;
}
// Round the base first, THEN multiply, so a cursed mission's penalty is exactly
// CURSE_MULT times the number shown on the same mission uncursed — not
// multiply-then-round, which lands a hair off and makes the claim a lie in the
// display.
const calcDecay  = (imp, cursed) => {
  const base = +(DIFF_CURVE(imp) * DECAY_MULT).toFixed(4);
  return cursed ? +(base * CURSE_MULT).toFixed(4) : base;
};
function calcEarnedPoints(basePoints, targetReps, reps) {
  if (reps <= 0) return 0;
  if (reps < targetReps) return basePoints * (reps / targetReps);
  const extra = reps - targetReps;
  const bonusMult = Math.min(MAX_BONUS_MULT, extra * BONUS_PER_EXTRA);
  return basePoints * (1 + bonusMult);
}
// Difficulty 1-10 maps onto the mission ranks, one per step.
const MISSION_RANKS = ["D","D+","C","C+","B","B+","A","A+","S","S+"];
const MISSION_COLORS = ["#8d9299","#8d9299","#4ade80","#4ade80","#38bdf8","#38bdf8",
                        "#a855f7","#a855f7","#f59e0b","#ffd34a"];
function diffLabel(imp) {
  const i = Math.max(1, Math.min(10, Math.round(imp ?? 5)));
  return MISSION_RANKS[i-1] + " RANK";
}
function diffShort(imp) {
  const i = Math.max(1, Math.min(10, Math.round(imp ?? 5)));
  return MISSION_RANKS[i-1];
}
function diffColor(imp) {
  const i = Math.max(1, Math.min(10, Math.round(imp ?? 5)));
  return MISSION_COLORS[i-1];
}


// ── SKY THEMES (Not Boring style scenes; keys unchanged so saves migrate) ─────
// Inlined artwork for the Dawn theme's hero banner.
const AKATSUKI_BANNER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAUAAAADACAMAAABCiUr0AAAAh1BMVEVMaXHIwM1+f37wKCAwKiwYGhgEAgRANEgECQTsj4+MgJyICBj44LBBi15JqkS+c3lAN0xzcnPyrYlGRmEwKDW3Kybw0GaoUFBMTFDBdkYgbBDdl1XUhoZ3ktl9QV5aKzJ3w9N3nKPDWUP/4bfzKCdYeJn4+vTTgmnO4OyOCRn7+YX506VIZ4q4a6geAAAAAXRSTlMAQObYZgAAAAlwSFlzAAALEwAACxMBAJqcGAAADP1JREFUeNrtnH9D6joPxx10WdnQcTYQ+eFA9CJ6fP+v70nabmxdR72u/nOffNU5aYHsQ9K0Xc65u2OxWCwWi8VisVgsFovFYrFYLBaLxWKxWCwWi8VisVgsFovFYrFYLBaLxWKxWCwWi8VisVgsFovFYrFYLBaLxWKxWCwWi8X6sf60xDR+AG/WEkP8l/T2Blw+mbQhMptv4ds3zPJJPus6IvPx4msDm0xaHsgIv8Pv6n37Sa0837cRMqUb/Bp6CG2vPRBdcI9/EkQAmKkjk7rtfpPG5VohvIftw8MDzACPW0Z4w/0m+5lLBO5eeeA9gWReA/wG8Gl+91s8294zwWF++WyYn3LBXDkgExwY/9qTFsocWti2fTDYJgblw5ah9R1wMrPSsD7f5zU1HARrD2QXvMFvf6XXjWA9BjJAD7987x4C700WvmeAN/lNhnPINm95IK9JOgAn9fZLPpyEMXXkdTphgJYD5moJ0t8+6AK8ZmFclDBB2wEnExug2RC8euBsywCHR8DcBlhvCNZzFzUGNjMaJngFiGCk1ARzOmltCObXzIvQJu2MzAA7ABM5m0j9+4pPuyQCxIXwFpSnwnZLfzLAFj+aN8skkZK+DUBai6iYppVIDVB9NQCZYA1QkkSSiIQO8rqtkDchrARbEM05A2wBTJIkFkAyALuzQdjWAMXWANwywCvAPXkfVBtSBULIVh7R2mpmGL10UH/wDZJ2CpExrDebdVWtN2t0wsQGCHoM3AqBLqjGQMiZYBsg8kN4G4K4Jh+cNfPCvAZ4T+gEYbxngBZAmYDhp4I4ltY0ps4iNAbWwyEDbOcQdMCaHzohyOu6RPtgDZAckAHaAKUQsK5U+NIgSKOgbDkguaDoARQMsOWBsQKoghhPECANgh2AFLg0hxH4pc8ZYHsMhPVhXdVjIGYR2wNpHkMzmBJKobLwdsYAWx6IIXw4NENgpcfADkChsvDlXJbaAwUD7HpgdTis1wc9BFb9JKKziAAECEIv5BhgB+DhAIAI1xVxhN40Rs+kQVxqD2SANkBaB69JSNAAbE2kCSAOgRAJWjFvGWA/iUA2VS64pqWItG5s5gRtC3N4QoBzdc7zwPZmwl4e1uSAlXLBg7SKe3Ocu0gVwgSQHFDiI8yv64IUu8oFaQicdG5vTnB/QdLAF0WiVBuCuP/FADsApYpfBRCktG4uTdQGTYlZ+KKycEn7hwywfVMO9/LrCAY819lXF8jssVqaACLBUgEsFT8GaG0nCKmyMABurkq9kz/R1W0TGgORmKDwxcGvFOovvqlk7+mL+s5IbzsVZzHqYaEACmn4McDrfozilsTTONEkewDVLSepAOpTBtgmKONYNABFHDsAxribTwTxBxVLjuBWeS/yQyGWjA4km6DUHdDxND/VgwHWBKXBhgANyh7AugdcezC/WjioGT6ZoZNYBK894NqDATYAVeJoQriViOvpdNNDZrLpweC6ACm3ToU5w6ngfr830+l97uzB4K4RjDiiJ4MniTWu6470zOrxFOke/5e0YMgBs6gGKJoYrit+rR5R5nZBKe2T/yJAcAKUMkoNnpdIOZhslahaPdJISifAHT4kze//qPtBDLYT6oXFUxOg0TSTdZGb3tSye+CZfqgHcCclff8cIHj+NTI4Yyige8EtC+imrsCJiA2wzqu1f03VskO2J4GdHiYjdwCqdXS+2+U7OvwUIOCtwQMMf/ywAsjAR+Cn7UAXBXSxA12EWkRgnx5AFZKNf2GE9gC2e6iAtgHukFuV3wbo+YAJIGqgHeFlq1WW3Xg+pBEphR+1K34KoI3oCjBWHbouqKZ3ahMhxbVwqjYV1GSvtY4b6NF+lZwI5uonzyvpyCNQps+ktBxCtHkkbQaub4X8SIMuCFEt+EG75ifMEZwRIHAIVB4I3eSp4zNdIZ7IRCjG41WdHqu07tH9HGqC+tAfBqF81gCfn90E4bGWy3pYNRpwQvQv42FuHzP+N+SDECcNwESAmzDgegxdsDcMKjzRyfgXvkFvLXztcYr0jpedQfL87y7/+3f3d4ffuR3FuI+dHmuAaXmTn4MgZKuWMqcTloYeqfzXABGPAig0wNjZg/A6AeJLPzUjXEp52AbY6fFEiK2XQHJ/cwUQj31+6BXl8bkG6CK4aQHc9K3Ppg2/6crjYG5CKXVIhTr222uA8TBAlALYH8dllkVpgyeaOgB2eqRRlkl7BtMELyWSygYYlRECTGuADvMeP1sAoe+BbYAuDySA128nQPwURRnjcQBgon1Q7Yn2O1BRhpYorUFIZtNp1ODBmfQ/0vrPx7o9FGIrfnf5rp7EOMZA44Fpqvk93wb42QeI2GqCdJK5ARl6qfMTEvgwXrqI6bcboNrzjOMhgKV4IeGL2AD/wQClqXGm3FjPkTv//V27RyKeCLE9Aua7ZghRbtjtgO+JyQPzyBEDGUfD0jEEbkDn4c/PT+gPgfihTZHdlA4rpweW8zmxS+fz0gUQb4bFBIGitARniqCdulilCQdAuqmm9gbotppjNdKa5Tn2CXw9KAmXehgvy92u6g2CAM/HtHjGVIJKXQA3mGdg80l6dHgg5Y7VNNPZxAUQ+TUqXR5YlrEyMKZglD2AyK5UA2RJFB0A8RoUQApiuHPkYbUf6Mqw/h4yr3Y5AiCVZb6rZH8SqDykKGk26BqDHilRpyYX29eHLphl7xkdVzQfzKyJGBYGWABBdueieNUIUBmIAPvTefK+5gJiF0B4eTFjIJ30HExe5dyo8vSQVV41IVy5AJYYWnP8QYRl3wNB14eZIH60DATkVmQFEnwvVlmxslYrEsMa5mXR8CvKOeBjHYARiCYJCIhcAJsLcAM8CnjB8HkBcewDnM/NwkLG87kT4O0e8rWqiletoqheewDRKZ6Pz0gQj9Afo2B+KADw2g8ugGh9VhQaEJ4c5vYQhACLFKsCChJWCKQFdPkhQHGi9hO1n4QTIDbg07HbAMBzJBCgiM4OgLK1mTcQwjd7SLRMSvX+UhbvRQ9gUaLhoC4Pz/sAseGSJAhn4wRYQIFR+v7+jrGJvtiznwAWlzTGN0jjS0EA7XmAKLYPcDqd4GFbiL4BSO1ynuLzz9MLsewPol/R+eXl+PJyjr7CbwkRtEu0OBWnKL24AJZpcbys0b7L+liUpRPgWQF2A8wOeFkIEC/z0Ad4h9WNUJzpEyiS5Iyf0jTrEcLQPgn6lOdzFx98fkZ+nmX0fNdq8vhivn7jfwCUiCZ9Igd4uhSFYyWcFmeMcgzv6lykfQuQ3Vl5qHJBx1quhccxC8SZPtRBTp+CPdPHHvCnkDQPxAj5A455BuCzT3P1UzjaEeDX8fj1RYdfAaiGwBN+4SBY9QEq++oxHv9y2q8bNw6A1tPv3ASbDn1+OPAA8St1eYADoIS5+QDmA+0qh1AWgV+4aYHj4skkkZN0v//1+qQDoATTTHlSep7uBJg1r5C5AOImplQAJVXw3bnaDUA51C7R/Y5f7uePBriQsnpHfO+4Gbhwv39FBhbVoP1S2e+0j5oP6umHAfNlYnyQ/M/5BteJmPhpOwy3jwe4bN5/uQhuv+/p6t4YOSGQ+yXON+hU8AVvHw9wYRAu8Sy4fV7zqWGaJVgjmmRT11rJruAL3D5+CCRui/gtXmiSYe3zm68q9KaqcmeqKvRc7e0KvsDtowHG8bIBuAxun9d8XaGH7FJD0eriqOAL2h6AH2q5jD/oENw+v/mm/i6rS8yEtVx3VPAFbR8N0GBDgAZlUPu85jf1d+/Fe1N/56vgC9g+nt/CEPww/BbLgPb5zW/q76bvU1f9nbOCL2B7mBTchHAvEY+0z29+U3+Hm4au+jtffd7Y9jAAEdvybWnOFgHt85rfqr9bu+rvBir4grUHiGAEFj0ZgItYAw1ln9/8Vv1d5qq/G6jgC9YexgE/ohqg7YIj7fOb76u/G6jgC9YeAiC9vgFI5Uk9gCPs85rvq78brOAL1B4igpf0+gZg9PahHwpjn998X/3dYAVfoPYAk0CTeTXANHqjjLwMZJ/ffF/93WAFX6D2EAAlBW0rhKUFcIR9fvN99Xe/3T5+HYew1CZCimvhVG0q0NIkkH3fMN9XfzdQwResffxWjI5gfP23ONLbMQHt+475vvo7RwVf0PYwu1n4+toDQ9vnN99Xf+eo4AvaPhogvX49BlIW+Qhqn998b/1dv4IvaPtogB8fNA00AKO3HsBx9vnN99TfuSr4graPB/j2FjUAn0Lb5zffW3/nquAL2D4aIL0+TZ4/aGNruVgsg9r3DfO99Xe/3B5kP6H2wB6/0fZ9w3xfhd5vtwfJw2o/0HVPabR93yhg9FTo/Xb7eBdsvf4yuH3fKGD0VOj9dvtogK+v5rqkeH0Nbt83Chg9FXq/3R6gNuY37ftt81ksFovFYrFYLBaLxWKxWCwWi8VisVgsFovFYrFYwfU/EWuGIMZK0yEAAAAASUVORK5CYII=";

const THEMES = {
  ember: {
    name:"Dawn", swatch:"#f2723f",
    sky:["#2a1654","#8a2f63","#f2723f"], sun:"#ffc46b", stars:false,
    m1:"#6b2a5e", m2:"#471d49", m3:"#2b1238",
    accent:"#ffb13d", glass:"18,10,30",
  },
  midnight: {
    name:"Night", swatch:"#34418c",
    sky:["#070822","#1c1f52","#34418c"], sun:"#e8ecff", stars:true,
    m1:"#232a66", m2:"#161b4a", m3:"#0c0f33",
    accent:"#9db4ff", glass:"12,14,40",
  },
  ocean: {
    name:"Ocean", swatch:"#18a0a8",
    sky:["#04263f","#0a5070","#18a0a8"], sun:"#aef0e4", stars:false,
    m1:"#0d5c7c", m2:"#07415c", m3:"#032b40",
    accent:"#5eead4", glass:"6,26,38",
  },
  forest: {
    name:"Forest", swatch:"#3f8f5f",
    sky:["#0c2b22","#1d5c40","#a4c25f"], sun:"#ffe9a3", stars:false,
    m1:"#2e6b4f", m2:"#1c4a37", m3:"#0e2e21",
    accent:"#a3e635", glass:"8,28,22",
  },
  rose: {
    name:"Rose", swatch:"#ff8e6e",
    sky:["#3b1042","#91356f","#ff8e6e"], sun:"#ffd9c2", stars:false,
    m1:"#7c2f63", m2:"#54204c", m3:"#321336",
    accent:"#ffa9c9", glass:"30,12,32",
  },
  crimson: {
    name:"Blood Moon", swatch:"#c43e2a",
    sky:["#1c0610","#5c0f1e","#c43e2a"], sun:"#ff6b4a", stars:true,
    m1:"#571423", m2:"#380c18", m3:"#20060e",
    accent:"#ff8f5e", glass:"28,8,12",
  },
  akatsuki: {
    name:"Akatsuki", swatch:"#8c1020", banner:AKATSUKI_BANNER,
    sky:["#050206","#140509","#24060f"], sun:"#c21828", stars:true, ember:true,
    m1:"#3a0c16", m2:"#1e060c", m3:"#0c0206",
    accent:"#c93040", glass:"20,6,10",
  },
  voxel: {
    name:"Blockland", swatch:"#5d9e3c", blocky:true,
    sky:["#16233d","#2f629a","#63a8d8"], sun:"#ffe98a", stars:false,
    m1:"#4a7699", m2:"#2e4c6b", m3:"#5d9e3c",
    accent:"#7ed957", glass:"26,34,24",
  },
  forge: {
    name:"Forge", swatch:"#ec5e23",
    sky:["#070609","#161219","#2a1c10"], sun:"#ff7a2e", stars:false, ember:true,
    m1:"#3a2415", m2:"#241711", m3:"#120b09",
    accent:"#ff7a2e", glass:"26,16,10",
  },
};
const QUEST_ICONS = ["🏋️","🏃","🚴","🚶","🤸","🧘","💧","💊","🥗","🍳","😴","🛏️","📖","📚","✍️","📝","🙏","⛪","✝️","💼","💻","📞","📊","💰","🧹","🧺","🧼","🍽️","🚿","🪥","💈","🧴","🐕","🌱","🎸","🎨","🎯","🎮","☀️","🌙","⏰","🧠","❤️","👨‍👩‍👧","🎓","🔧","📵","🚭"];
const iconFor = (task, cat) => (task && task.icon) || (cat && cat.icon) || "⭐";

const NAV_ORDERABLE = ["tasks","boss","training","plan","board","downtime","shop","stats"];
// Every tab that can carry a custom emoji, including the two fixed ends.
const NAV_ALL = ["dashboard", ...NAV_ORDERABLE, "settings"];
const NAV_ICON_DEFAULTS = {
  dashboard:"⛰", tasks:"⚔", boss:"🔥", training:"🧘", plan:"🗓",
  board:"🧮", downtime:"⏳", shop:"🦊", stats:"🪵", settings:"⚙",
};
// ── THE WAYS A DAY CAN BE DRAWN ──────────────────────────────────────────────
// Five presentations of the same missions. They are alternatives, not layers:
// the list cannot also be a path. Keeping them in one table means the picker,
// the save guard and the renderer can never disagree about which exist.
const QUEST_LAYOUTS = [
  { id:"list",    label:"LIST",    blurb:"Rows, with the must-do bar you can drag." },
  { id:"circles", label:"CIRCLES", blurb:"Big tappable rings. They shrink as you add missions so everything stays on one page." },
  { id:"scrolls", label:"SCROLLS", blurb:"Each mission as a sealed scroll. The rank is a wax seal, so the hardest ones look it." },
  { id:"path",    label:"PATH",    blurb:"A trail your character walks. Each mission is a stop; clearing one moves him on toward the gate." },
  { id:"focus",   label:"FOCUS",   blurb:"One mission at a time, full size. Swipe for the next. Nothing else on screen." },
  { id:"village", label:"VILLAGE", blurb:"Your missions as a village you can walk around. Build what you like, put missions in it, and the XP they pay raises the building — neglect takes it back down. Drag to look around, tap a building to log it." },
];
const QUEST_LAYOUT_IDS = QUEST_LAYOUTS.map(l=>l.id);

const THEME_KEYS = Object.keys(THEMES);

// ── THE SKY THAT FOLLOWS THE DAY ─────────────────────────────────────────────
// The scene was whichever theme you picked once, forever — so the thing you
// look at most never changed, and a screen you have stared at for months looks
// the same at 6am as at 11pm. "Live" picks from the themes you already have by
// where you actually are in the day, measured against the 3am rollover rather
// than midnight, so the sky agrees with the day the app is counting.
//
// Two of these are not times of day at all. If essentials are still open with
// the rollover closing in, the sky turns, because that IS the news.
const LIVE_THEME = "live";
const LIVE_BANDS = [
  { from: 3,  key: "ember"    },  // first light
  { from: 7,  key: "forest"   },  // morning
  { from: 12, key: "ocean"    },  // afternoon
  { from: 17, key: "rose"     },  // sunset
  { from: 20, key: "midnight" },  // night
];
// `hour` is 0-23 local; `atRisk` means decay is coming for something unfinished.
function liveThemeKey(hour, atRisk) {
  if (atRisk) return "crimson";
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  // Before 3am you are still in the previous day, which is its deepest part.
  if (h < 3) return "midnight";
  let key = "midnight";
  for (const b of LIVE_BANDS) if (h >= b.from) key = b.key;
  return key;
}
function resolveTheme(themeKey, hour, atRisk) {
  if (themeKey === LIVE_THEME) return THEMES[liveThemeKey(hour, atRisk)] || THEMES.ember;
  return THEMES[themeKey] || THEMES.ember;
}

// ══════════════════════════════════════════════════════════════════════════════
// BLOCKLAND — an original voxel skin. Hard edges, bevelled panels, dithered
// stone, and a chunky hotbar instead of a floating glass nav.
// ══════════════════════════════════════════════════════════════════════════════
const BLK = {
  panel:"#33402f", panelL:"#61784f", panelD:"#182116",
  btn:"#6f8a5f",   btnL:"#a3bd8c",   btnD:"#3e5334",
  slot:"#1e2a1c",  slotL:"#4a5b44",  slotD:"#0d120c",
  ink:"#121a11",   accent:"#7ed957", gold:"#ffcf4a",
  // solid, quiet plate used behind small artwork so texture can't compete
  plate:"#18211a",  plateLit:"#232f20",
};
// Deterministic 16x16 dither, emitted as a CSS data-URI so any surface can wear it.
function blockTexCSS(base, dark, light, seed) {
  let st = seed;
  const rnd = () => { st = (st*1103515245 + 12345) & 0x7fffffff; return st/0x7fffffff; };
  let r = `<rect width='16' height='16' fill='${base}'/>`;
  for (let i=0;i<40;i++) {
    const x = Math.floor(rnd()*16), y = Math.floor(rnd()*16), w = rnd()<0.3 ? 2 : 1;
    r += `<rect x='${x}' y='${y}' width='${w}' height='${w}' fill='${rnd()<0.55?dark:light}'/>`;
  }
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' shape-rendering='crispEdges'>${r}</svg>`)}")`;
}
const TEX_STONE = blockTexCSS("#33402f","#2e3a2a","#3a4935",7);
const TEX_DEEP  = blockTexCSS("#151d14","#111811","#1b241a",19);
const TEX_BTN   = blockTexCSS("#6f8a5f","#657f56","#7a9668",23);
const TEX_SLOT  = blockTexCSS("#1e2a1c","#1a2519","#242f21",29);
// Raised bevel (light top-left, dark bottom-right). Pass w for thickness.
const bevelUp   = (l,d,w=3)=>({borderRadius:0,borderTop:`${w}px solid ${l}`,borderLeft:`${w}px solid ${l}`,borderRight:`${w}px solid ${d}`,borderBottom:`${w}px solid ${d}`});
// Sunken bevel — used for inputs and empty hotbar slots.
const bevelIn   = (l,d,w=3)=>({borderRadius:0,borderTop:`${w}px solid ${d}`,borderLeft:`${w}px solid ${d}`,borderRight:`${w}px solid ${l}`,borderBottom:`${w}px solid ${l}`});
const PX = { backgroundSize:"48px 48px", imageRendering:"pixelated" };

// Same dither, as an SVG <pattern> for the scene's terrain.
function pxPattern(id, base, dark, light, seed) {
  let st = seed;
  const rnd = () => { st = (st*1103515245 + 12345) & 0x7fffffff; return st/0x7fffffff; };
  const cells = [];
  for (let i=0;i<40;i++) {
    const x = Math.floor(rnd()*16), y = Math.floor(rnd()*16), w = rnd()<0.3 ? 2 : 1;
    cells.push(<rect key={i} x={x} y={y} width={w} height={w} fill={rnd()<0.55?dark:light}/>);
  }
  return (
    <pattern id={id} key={id} width="16" height="16" patternUnits="userSpaceOnUse">
      <rect width="16" height="16" fill={base}/>
      {cells}
    </pattern>
  );
}
// Shared glass / text tokens (constant across skies for guaranteed contrast)
const GLASS = "rgba(12,10,34,0.42)";
const GLASS_SOFT = "rgba(12,10,34,0.30)";
const GLASS_HEAVY = "rgba(12,10,34,0.72)";
const LINE = "rgba(255,255,255,0.16)";
const TXT = "#ffffff";
const DIM = "rgba(255,255,255,0.75)";
const FAINT = "rgba(255,255,255,0.45)";
const GOOD = "#4ade80";
const BAD = "#ff7b7b";
// The mission you put first gets its own colour. The whole order panel used to
// be one shade of gold, so the one thing to do RIGHT NOW looked exactly like
// the five queued behind it. Every place that draws a position reads these two
// constants, so they can never drift into different greens.
//
// Deliberately NOT the usual GOOD green: at #4ade80 it is the same BRIGHTNESS
// as the gold (0.72 against 0.72), so red-green colour blindness — or just
// sunlight on a phone — would turn the two into the same grey. This one is
// darker as well as greener, so the difference survives losing the hue.
const ORDER_FIRST = "#22c55e";
const ORDER_FIRST_INK = "#001b0c";       // 5.1:1 against the fill, so the digit reads

const DEFAULT_SETTINGS = {
  kanbanEnabled: true,
  downtimeEnabled: true,
  pomodoroEnabled: false,
  showXP: false,   // always words now; the toggle is gone
  statStyle: "radar", // "radar" | "bars" | "none"
  theme: "ember",
  cardStyle: "vivid", // "vivid" | "tinted"
  questLayout: "village", // see QUEST_LAYOUTS
  handSigns: false,    // S-rank missions ask you to run the seals
  questWeekView: "last7", // "last7" | "week" (Mon→Sun)
  navOrder: [],   // bottom-bar arrangement; empty means the default order
  casinoEnabled: false,
  shopEnabled: true,
  questsEnabled: true,
  statsEnabled: true,
  trainingEnabled: true,
  navIcons: {},          // per-tab emoji overrides; empty means the defaults
  collapsed: {},         // which Settings sections are folded shut
  weeklyOnHome: true,
  planEnabled: true,
  bossEnabled: true,
  devMode: false,
};
const DEFAULT_EQUIPPED = {
  headband:true, vest:true, gloves:true, anbu:true,
  cloak:true, sagemode:true, hat:true, sage:true,
};
const DEFAULT_CHARACTER = {
  skin:"#9c6b3c", hair:"#1a0e08", shirt:"#a16207", pants:"#1f2937",
  body:"m", hairstyle:"classic",
  equipped: { ...DEFAULT_EQUIPPED },
};
const DEFAULT_POMO = { workMin:25, breakMin:5, sessionsByDay:{} };

const SKINS  = ["#f6d7b0","#eac086","#c98c53","#9c6b3c","#7b4a24","#5a3318"];
const HAIRS  = ["#1a0e08","#3b2219","#6b3e1e","#a8763e","#d9a05b","#4a4a4a","#b5b5b5","#e8c14d","#8a2f1d","#46355c"];
const SHIRTS = ["#a16207","#7c2d12","#1d4ed8","#15803d","#7e22ce","#be185d","#0e7490","#3f3f46","#b91c1c","#ca8a04"];
const PANTS  = ["#1f2937","#3f2d1d","#1e3a8a","#14532d","#4c1d95","#52525b","#7f1d1d","#374151"];
const HAIRSTYLES = [["classic","Classic"],["long","Long"],["fro","Fro"],["braids","Braids"],["buzz","Buzz"],["bald","Bald"]];
const BODIES = [["m","Champion"],["f","Champion (F)"]];
const LIST_COLORS = ["#3b82f6","#f59e0b","#22c55e","#a855f7","#ef4444","#ec4899","#14b8a6","#f97316"];

// ── REWARD ECONOMY ────────────────────────────────────────────────────────────
// Coins are earned by completing missions (scaled to difficulty). They are BET in
// the spin games, which pay out Gems. Gems are spent in the Shop. The ledger is
// lifetime-earned minus lifetime-spent, clamped at zero, so unchecking can never
// create a negative balance or an infinite farm (spent coins are gone for good).
const COIN_PER_IMPORTANCE = 2;          // a 10-difficulty mission mints 20 coins
const coinsForTask = (task) => Math.max(1, Math.round((task.importance ?? 5) * COIN_PER_IMPORTANCE));
// Daily spins unlock as the day's earned XP crosses these fractions of the day's max.
const SPIN_THRESHOLDS = [0.15, 0.40, 0.70, 1.0]; // up to 4 spins/day on a full day
const SPIN_COST = 25;                    // coins per pull
// ── DOWNTIME PASSES ───────────────────────────────────────────────────────────
// The apps that actually pull at you, rationed instead of replaced. Nothing in
// here can block or launch anything: this is a browser tab, and it cannot reach
// another app on the phone. The real friction is that the app is DELETED. What
// this does is decide whether a session was earned, run the clock, and write
// down what it cost — which is the part a Screen Time limit never gives you.
//
// Passes are deliberately scarce. Coins mint on every mission and there are
// always too many; a Pass is half a day's work, so spending one is a decision.
// A pass every two missions cleared. This replaced thresholds at half and full
// day, which only ever paid out twice and paid nothing at all until half the
// day was gone — no reason to clear the third mission, and no reason to start
// at two in the afternoon. Counting makes every second mission worth something.
const TASKS_PER_PASS = 2;
const PASS_DAILY_CAP = 10;               // a ceiling, so a 40-mission day is not a free pass farm
const SINK_DEFAULT_MINS = 30;
const TIME_SINKS = [
  { id:"youtube",   name:"YouTube",      mins:30, color:"#ff3b30", icon:"\u25b6" },
  { id:"instagram", name:"Instagram",    mins:30, color:"#e1306c", icon:"\u25ce" },
  { id:"clash",     name:"Clash Royale", mins:30, color:"#4f93ff", icon:"\u2694" },
  { id:"other",     name:"Other",        mins:30, color:"#9ca3af", icon:"\u22ef" },
];
const sinkById = (id) => TIME_SINKS.find(x => x.id === id) || TIME_SINKS[3];
// An unlicensed session costs XP by the minute, shown draining while it runs.
// 0.5 display XP a minute puts a 20-minute session at 10 XP — about half a
// perfect day, which is the right order of hurt: real, not ruinous.
const DRAIN_XP_PER_MIN = 0.5;
const drainRawPerMin = () => (DRAIN_XP_PER_MIN / 1000) * XP_MAX;
// Overrunning a licensed session falls back to the same rate for the overrun.
const OVERRUN_GRACE_SEC = 60;            // a minute to get back and tap END
const SESSION_LOG_MAX = 2000;            // a year of sessions, pruned by age not count

// ── THE DUEL, WITH SOMETHING ON IT ────────────────────────────────────────────
// It used to be unlosable: you could only challenge him once you were already
// ahead, and STRIKE always won. A fight you cannot lose is not a fight, which
// is why it stopped being worth opening.
//
// Now you can call him out from behind, the odds come off the power gap, and
// you wager real XP. The safety rail is that YOU CAN ONLY WAGER WHAT SITS ABOVE
// YOUR RANK FLOOR — so a bad roll costs you progress but can never take a rank
// off you. That is the line between stakes and tilt.
// The floor is 0.25 rather than something longer because the payout is capped
// at 3x, and 3x is EXACTLY the fair price of a 1-in-4 shot. Offering 15% odds
// at a 3x cap would have been a trap: the worse your position, the worse the
// deal, dressed up as a bigger number. Every stake in the range is now priced
// honestly, with a small edge on top so that turning up is worth it.
const DUEL_MIN_ODDS = 0.25;              // however far behind, a one-in-four shot
const DUEL_MAX_ODDS = 0.90;              // and a sure thing never quite is
const DUEL_MAX_PAYOUT = 3;               // the fair price of the longest odds offered
const DUEL_EDGE = 1.1;                   // a reason to show up, not a farm: once a day,
                                         // and never more than your room above the floor
// Your chance of taking him, from the gap between you.
function duelOdds(playerPow, rivalPow) {
  if (rivalPow <= 0) return DUEL_MAX_ODDS;
  const edge = (playerPow - rivalPow) / (2 * rivalPow);
  return Math.max(DUEL_MIN_ODDS, Math.min(DUEL_MAX_ODDS, 0.5 + edge));
}
// What a win pays, per XP staked. Long odds pay more, capped.
function duelPayout(p) {
  const fair = (1 - p) / Math.max(0.01, p);
  return Math.max(0.1, Math.min(DUEL_MAX_PAYOUT, fair * DUEL_EDGE));
}

const PERFECT_DAY_BONUS_GEMS = 30;
const PERFECT_DAY_XP = 0.50;

const DEFAULT_WALLET = {
  coinsEarned: 0, coinsSpent: 0,
  gemsEarned: 0, gemsSpent: 0, shields: 0,
  coinsByTaskDay: {},                 // "taskId|YYYY-MM-DD" -> coins banked (prevents double-earn)
  lastCoinDecay: null,                // date we last applied coin decay
  spinsUsedByDay: {}, perfectClaimedByDay: {},
  owned: [], equippedCosmetics: {}, pet: null,
  passesUsedByDay: {},                // "YYYY-MM-DD" -> passes spent that day
  sinkMins: {},                       // sink id -> minutes, when overridden
  sinkVice: {},                       // sink id -> forbidden mission id, when linked
  sessions: [],                       // closed sessions, newest last (capped)
};

// Rarity → gem payout weighting for the spin games
const RARITY = {
  common:   { label:"D-RANK", color:"#9ca3af", gems:[3,6] },
  uncommon: { label:"C-RANK", color:"#4ade80", gems:[7,14] },
  rare:     { label:"B-RANK", color:"#38bdf8", gems:[16,30] },
  epic:     { label:"A-RANK", color:"#a855f7", gems:[34,60] },
  legendary:{ label:"S-RANK", color:"#f59e0b", gems:[80,150] },
};

// ── AURA SHAPES (each recolorable; colors bought separately) ──────────────────
const AURA_SHAPES = [
  { id:"saiyan",  name:"Chakra Flare" },
  { id:"cloud",   name:"Cursed Haze" },
  { id:"electric",name:"Lightning Release" },
  { id:"halo",    name:"Sage Ring" },
  { id:"orbit",   name:"Orbiting Shuriken" },
];

// ── METAL/GEM COLOR TIERS (shared by auras + capes), ordered by real-world value
// gate.streak = consecutive 100% days required; basic three have no gate.
const METALS = [
  { id:"bronze",   name:"Bronze",   color:"#b87333", rarity:"common",    gems:40  },
  { id:"silver",   name:"Silver",   color:"#cbd5e1", rarity:"common",    gems:70  },
  { id:"gold",     name:"Gold",     color:"#f5b827", rarity:"uncommon",  gems:120 },
  { id:"ruby",     name:"Ruby",     color:"#e0115f", rarity:"rare",      gems:150, gate:{streak:7}  },
  { id:"emerald",  name:"Emerald",  color:"#10b981", rarity:"rare",      gems:200, gate:{streak:14} },
  { id:"sapphire", name:"Sapphire", color:"#1d6ef2", rarity:"epic",      gems:280, gate:{streak:30} },
  { id:"amethyst", name:"Amethyst", color:"#9b4dff", rarity:"epic",      gems:360, gate:{streak:60} },
  { id:"diamond",  name:"Diamond",  color:"#9af4ff", rarity:"legendary",gems:500, gate:{streak:90} },
];
const AURA_COLORS = METALS.map(m=>m.color); // legacy ref (free recolor disabled)

// ── PET DEFINITIONS (hand-drawn SVG creatures; streak tiers 3/7/14/30/60/90) ──
const PETS = [
  { id:"pet_cat",     name:"Shukaku · One-Tail",  rarity:"common",    gems:0,  art:"tb1", color:"#d8bd84", gate:{streak:1} },
  { id:"pet_owl",     name:"Matatabi · Two-Tails",   rarity:"common",    gems:0,  art:"tb2", color:"#3fa9e0", gate:{streak:2} },
  { id:"pet_dog",     name:"Isobu · Three-Tails", rarity:"uncommon", gems:0, art:"tb3", color:"#7f9aa8", gate:{streak:3} },
  { id:"pet_fox",     name:"Son Goku · Four-Tails",   rarity:"rare",      gems:0, art:"tb4", color:"#c23a22", gate:{streak:4}  },
  { id:"pet_wolf",    name:"Kokuo · Five-Tails",rarity:"rare",      gems:0, art:"tb5", color:"#e3e0d6", gate:{streak:5}  },
  { id:"pet_stag",    name:"Saiken · Six-Tails",   rarity:"epic",      gems:0, art:"tb6", color:"#cfe3c0", gate:{streak:6} },
  { id:"pet_dragon",  name:"Chomei · Seven-Tails", rarity:"epic",  gems:0, art:"tb7", color:"#e08b2a", gate:{streak:7} },
  { id:"pet_griffin", name:"Gyuki · Eight-Tails",  rarity:"legendary", gems:0, art:"tb8", color:"#8e86c4", gate:{streak:8} },
  { id:"pet_phoenix", name:"Kurama · Nine-Tails",        rarity:"legendary", gems:0, art:"tb9", color:"#f2622a", gate:{streak:9} },
];

// ── SHOP CATALOG (auras [shape×metal], pets, capes [metal]) ───────────────────
// Auras: one entry per shape×metal so each colored aura is a separate purchase.
const AURA_ITEMS = [];
AURA_SHAPES.forEach(shape=>{
  METALS.forEach(m=>{
    AURA_ITEMS.push({
      id:`aura_${shape.id}_${m.id}`, type:"aura", auraShape:shape.id, metal:m.id,
      name:`${m.name} ${shape.name}`, rarity:m.rarity, gems:m.gems, gate:m.gate, color:m.color,
    });
  });
});
const CAPE_ITEMS = METALS.map(m=>({
  id:`cape_${m.id}`, type:"cape", metal:m.id, name:`${m.name} Cloak`,
  rarity:m.rarity, gems:m.gems, gate:m.gate, color:m.color,
}));
const SHOP = [
  ...PETS.map(p=>({ id:p.id, type:"pet", name:p.name, rarity:p.rarity, gems:p.gems, gate:p.gate, art:p.art, color:p.color })),
];
const SHOP_TYPES = [["all","ALL"],["pet","SUMMONS"]];
const SPIN_GAMES = ["slot","wheel","blackjack"];
const CAT_COLORS = ["#f59e0b","#ef4444","#38bdf8","#34d399","#a78bfa","#f472b6","#fb923c","#22c55e","#e879f9","#fbbf24"];

// Everything moved down a rung so rank 0 is already a Genin — the empty
// Academy Student slot it freed up is where Sage Mode now sits, between
// Akatsuki and Kage. The eight rungs and their XP thresholds are unchanged.
const GEAR = [
  { slot:"headband", lvl:0, name:"Village Headband & Sandals" },
  { slot:"vest",     lvl:1, name:"Green Flak Vest" },
  { slot:"gloves",   lvl:2, name:"Gloves, Sash & Tanto" },
  { slot:"anbu",     lvl:3, name:"ANBU Mask" },
  { slot:"cloak",    lvl:4, name:"Akatsuki Cloak" },
  { slot:"sagemode", lvl:5, name:"Sage Haori & Toad Scroll" },
  { slot:"hat",      lvl:6, name:"Kage Haori & Hat" },
  { slot:"sage",     lvl:7, name:"Sage Robe & Truth-Seeking Orbs" },
];

const LEVELS = [
  { lvl:0, name:"Genin",               unlock:"Village headband & sandals" },
  { lvl:1, name:"Chunin",              unlock:"Green flak vest" },
  { lvl:2, name:"Jonin",               unlock:"Gloves, sash & tanto" },
  { lvl:3, name:"ANBU Black Ops",      unlock:"Porcelain mask & sleeveless armour" },
  { lvl:4, name:"Akatsuki",            unlock:"Long red-cloud cloak" },
  { lvl:5, name:"Sage Mode",           unlock:"Red toad-sage haori & scroll" },
  { lvl:6, name:"Kage",                unlock:"Kage haori & hat" },
  { lvl:7, name:"Sage of Six Paths",   unlock:"White robe, six magatama & nine orbs" },
  // The reserve. It keeps the same name and the same robe on purpose: it is
  // not a new identity, it is the surplus above the last one. `reserve` keeps
  // it off the Ascent ladder, and no GEAR entry points at level 8, so the Sage
  // robe (which asks for level >= 7) simply stays on.
  { lvl:8, name:"Sage of Six Paths",   unlock:"Reserve \u2014 banked headroom", reserve:true },
];
// Where the reserve band starts. Deliberately well clear of the Sage of Six
// Paths floor at 29.4: the gap between them is the leeway, and it has to be
// worth more than one bad day or it is decoration.
const RESERVE_AT = 42;
const TOP_RANK = LEVELS.filter(L=>!L.reserve).length - 1;   // 7 — the last costume

const QUOTES = [
  ["I can do all things through Christ who strengthens me.","Philippians 4:13"],
  ["Discipline is the bridge between goals and accomplishment.","Jim Rohn"],
  ["The supreme art of war is to subdue the enemy without fighting.","Sun Tzu"],
  ["Whatever you do, work at it with all your heart.","Colossians 3:23"],
  ["We are what we repeatedly do. Excellence is a habit.","Aristotle"],
  ["Hard choices, easy life. Easy choices, hard life.","Jerzy Gregorek"],
  ["Do not despise these small beginnings.","Zechariah 4:10"],
  ["A small daily task, if it be really daily, beats a spasmodic effort.","A. Trollope"],
  ["Iron sharpens iron, and one man sharpens another.","Proverbs 27:17"],
  ["You do not rise to your goals. You fall to your systems.","James Clear"],
  ["The man who moves a mountain begins by carrying small stones.","Confucius"],
  ["Let us not grow weary of doing good; in due season we will reap.","Galatians 6:9"],
  ["Victory is reserved for those willing to pay its price.","Sun Tzu"],
  ["Each day is a new battle. Win the morning, win the day.","Unknown"],
];
function quoteOfDay() {
  const now = dayNow();
  const start = new Date(now.getFullYear(),0,0);
  const doy = Math.floor((now - start) / 86400000);
  return QUOTES[doy % QUOTES.length];
}

// A single XP pool replaces the old seven attributes. Keeping it in the same
// shape means every existing reward, decay and rating path keeps working.
const XP_MAX = 36;
const INIT_CATEGORIES = [
  { id:"xp", name:"XP", icon:"🌀", color:"#e2622a", value:0, maxValue:XP_MAX },
];
const mkTask = (id, name, catId, importance, days, targetReps=1) => ({
  id, name, catId, importance, targetReps,
  points: calcPoints(importance), decayRate: calcDecay(importance),
  days, freq:"daily", weeklyTarget:1, completions:{},
});
const INIT_TASKS = [
  mkTask("t1","Apply to jobs","career",9,[1,2,3,4,5]),
  mkTask("t16","To-do list task","career",5,[1,2,3,4,5]),
  mkTask("t2","Study cloud engineering","mind",7,[1,2,3,4,5,6]),
  mkTask("t3","Gym","body",10,[1,2,3,4,5,6,0]),
  mkTask("t4","Run","body",3,[1,3,5]),
  mkTask("t5","Ab workout","body",3,[1,2,3,4,5,6,0]),
  mkTask("t6","Cardio","body",2,[2,4,6]),
  mkTask("t7","Take vitamins","body",5,[1,2,3,4,5,6,0]),
  mkTask("t8","Read Bible","faith",10,[1,2,3,4,5,6,0]),
  mkTask("t9","Pray","faith",5,[1,2,3,4,5,6,0]),
  mkTask("t10","Brush teeth","grooming",4,[1,2,3,4,5,6,0]),
  mkTask("t11","Apply acne med (face)","grooming",7,[1,2,3,4,5,6,0]),
  mkTask("t12","Apply acne med (body)","grooming",6,[1,2,3,4,5,6,0]),
  mkTask("t13","Moisturize","grooming",3,[1,2,3,4,5,6,0]),
  mkTask("t14","Clean","home",6,[1,2,3,4,5,6,0]),
  mkTask("t15","Iron clothes","home",2,[1,3,5]),
  mkTask("t17","Do something for GF","love",6,[1,2,3,4,5,6,0]),
  mkTask("t18","Write a note","love",2,[1,2,3,4,5,6,0]),
];
const INIT = {
  categories: INIT_CATEGORIES, tasks: INIT_TASKS,
  settings: { ...DEFAULT_SETTINGS },
  character: { ...DEFAULT_CHARACTER, equipped:{ ...DEFAULT_EQUIPPED } },
  customTitles: {},
  kanban: EMPTY_BOARD(),
  village: [],          // buildings you have placed; starts empty on purpose
  lists: [],
  schedule: {},
  combo: { count:0, lastAt:0 },
  challengeClaims: {},
  bossClaims: {},
  rev: 0,           // bumped on every successful save — guards against cross-device clobbering
  rival: { power:0, rate:0, tick:"", arc:1, wins:0, born:"" },
  story: { unlocked:0, last:"" },
  priorityBar: [0,0,0,0,0,0,0],
  trophies: {},
  flags: {},
  pomodoro: { ...DEFAULT_POMO },
  wallet: { ...DEFAULT_WALLET },
  lastDecayDate: null,
};

// ── DATE / COMPLETION HELPERS ─────────────────────────────────────────────────
// minutes-from-midnight → "9:05 AM"
function fmtTime(mins) {
  let h = Math.floor(mins/60), m = mins%60;
  const ap = h>=12 ? "PM" : "AM";
  let hh = h%12; if (hh===0) hh=12;
  return `${hh}:${String(m).padStart(2,"0")} ${ap}`;
}
// "9:05 AM"-style end label given start+dur
const fmtRange = (start, dur) => `${fmtTime(start)} – ${fmtTime(Math.min(1439, start+dur))}`;
const durLabel = (d) => d>=60 ? `${Math.floor(d/60)}h${d%60?` ${d%60}m`:""}` : `${d}m`;

function dateKey(date) {
  // No argument means "today" — which is a rollover question. An argument is a
  // date someone already decided on, and is never second-guessed.
  const d = date || dayNow();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
// N days on from a day key, as a day key. Built from the key itself rather
// than from the clock, so it never picks up the 3am shift twice.
function addDays(dk, n) {
  const d = new Date(dk + "T00:00:00");
  d.setDate(d.getDate() + n);
  return dateKey(d);
}
// How far ahead the planner lets you order. Seven days on top of today.
const ORDER_AHEAD_DAYS = 7;
// "OCT 19" — short enough to sit in a summary chip
function prettyDay(dateStr) {
  if (!dateStr) return "";
  const [y,m,d] = dateStr.split("-").map(Number);
  return `${MONTHS[(m||1)-1].slice(0,3).toUpperCase()} ${d}`;
}
function getReps(task, dateStr) {
  const v = task.completions && task.completions[dateStr];
  if (v === true) return 1;
  return Number(v) || 0;
}
function isCompletedOn(task, dateStr) {
  return getReps(task, dateStr) >= (task.targetReps || 1);
}
// Did this mission go your way on this day?
//
// For a forbidden mission the answer is inverted: it is a habit being quit, so
// an untouched day is the win and a tap is the failure. Everything that SCORES
// a day asks this — the badge, the ledger, the streak, the night — while
// anything that just wants to know whether reps were logged keeps asking
// isCompletedOn.
function isWonOn(task, dateStr) {
  if (task && task.vice) return getReps(task, dateStr) === 0;
  return isCompletedOn(task, dateStr);
}
function getDayOfWeek(dateStr) {
  const [y,m,d] = dateStr.split("-").map(Number);
  return new Date(y, m-1, d).getDay();
}
// ── START DATE + WEEKLY RAMP ─────────────────────────────────────────────────
// A mission can be dated into the future, and can ease itself in: week 1 two days,
// week 2 three days, and so on for up to 8 weeks. Once the ramp runs out the
// mission settles onto its normal schedule. Everything downstream — the home list,
// decay, badges, the forecast — already asks isScheduledOn, so teaching that one
// function about both is enough.
const RAMP_MAX_WEEKS = 8;
function mondayOf(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  const dow = (d.getDay() + 6) % 7;             // Mon = 0
  d.setDate(d.getDate() - dow);
  d.setHours(0,0,0,0);
  return d;
}
// Has this mission gone live yet? No start date means it has always been live.
function isLiveOn(task, dateStr) {
  const st = task && task.startDate;
  return !st || dateStr >= st;
}
// Which ramp week a date falls in, counting from the week the mission starts.
function rampWeekIndex(task, dateStr) {
  if (!task || !task.startDate) return -1;
  const diff = mondayOf(dateStr).getTime() - mondayOf(task.startDate).getTime();
  return Math.round(diff / 604800000);          // DST-safe: weeks are never off by more than an hour
}
function rampEntryOn(task, dateStr) {
  const r = task && task.ramp;
  if (!Array.isArray(r) || !r.length) return null;
  const i = rampWeekIndex(task, dateStr);
  if (i < 0 || i >= r.length) return null;
  return r[i] || null;
}
function scheduledDaysOn(task, dateStr) {
  const e = rampEntryOn(task, dateStr);
  if (e && Array.isArray(e.days)) return e.days;
  return task.days || [];
}
function isScheduledOn(task, dateStr) {
  if (!task) return false;
  if (!isLiveOn(task, dateStr)) return false;
  return scheduledDaysOn(task, dateStr).includes(getDayOfWeek(dateStr));
}
// What the night charged a past day, as that day now stands.
// A day is billed all-or-nothing: anything short of the full target loses the
// WHOLE amount, multiplied if the mission carries a curse mark. So the charge only
// ever changes when a day crosses the finish line, in either direction.
function decayHeldOn(task, dateStr, reps) {
  if (!task || !isScheduledOn(task, dateStr)) return 0;
  return reps >= (task.targetReps || 1) ? 0 : taskDecayOn(task, dateStr);
}
// The correction to apply when a settled day's reps change: positive gives the
// charge back, negative puts it back on. Both editing directions read this one
// function. They used to carry their own copy of the rule, and the copies
// drifted — the refund fired on the FIRST rep, so one tap of ten handed back a
// cursed mission's entire penalty while the day still read as missed.
function decayDeltaOn(task, dateStr, prevReps, newReps) {
  return decayHeldOn(task, dateStr, prevReps) - decayHeldOn(task, dateStr, newReps);
}
// A streak cannot start before the mission existed. That guard is why the walk
// stops: for an ordinary mission the first unlogged day ends it anyway, but a
// FORBIDDEN mission counts a day it was not tapped, and it was not tapped on
// any day before it was created either — so without this it walked all the way
// to the 730-day safety bound and reported a two-year streak on a mission made
// that morning. That number was not only on screen: getStreak is what pays out
// a dojutsu goal, so an eye goal on a forbidden mission awarded instantly.
// missedStreak and cleanDays already stopped at createdAt; this is the one
// that did not.
function getStreak(task) {
  let s = 0;
  const cur = dayNow();
  const todayK = dateKey(cur);
  const born = (task && task.createdAt) || "0000-00-00";
  // Today gets the benefit of the doubt on an ordinary mission: an unfinished
  // day is not a failed one, so the run stands until the day actually ends.
  // A FORBIDDEN mission is the other way round — a tap is not "not yet", it is
  // the failure itself, and the run has to end the moment it happens. Without
  // this the streak kept quoting yesterday's figure while the clean counter
  // beside it had already gone to zero.
  const graceToday = !(task && task.vice);
  if (graceToday && isScheduledOn(task, todayK) && !isWonOn(task, todayK)) {
    cur.setDate(cur.getDate()-1);
  }
  for (let i = 0; i < 730; i++) {
    const dk = dateKey(cur);
    if (born > dk) break;                 // before the mission existed
    if (isScheduledOn(task, dk)) {
      if (isWonOn(task, dk)) s++;
      else if ((task.frozen||{})[dk]) { /* shielded day — streak survives */ }
      else break;
    }
    cur.setDate(cur.getDate()-1);
  }
  return s;
}
function totalCompletions(task) {
  return Object.keys(task.completions||{}).length;
}
// Per-mission level (levels up every 7 lifetime completions) — HabitForge-style badge
function questLevel(task) { return Math.floor(totalCompletions(task) / 7) + 1; }
function questLevelPct(task) { return ((totalCompletions(task) % 7) / 7) * 100; }
// Current week (Mon → Sun) date keys
function weekDateKeys() {
  const now = dayNow();
  const dow = (now.getDay() + 6) % 7; // Mon=0
  const mon = new Date(now); mon.setDate(now.getDate() - dow);
  return Array.from({length:7}, (_,i)=>{ const d=new Date(mon); d.setDate(mon.getDate()+i); return dateKey(d); });
}
// Mon→Sun date keys for the week containing a given date
function weekKeysFor(dateStr) {
  const d = dateStr ? new Date(dateStr+"T00:00:00") : dayNow();
  const dow = (d.getDay() + 6) % 7;
  const mon = new Date(d); mon.setDate(d.getDate() - dow);
  return Array.from({length:7}, (_,i)=>{ const x=new Date(mon); x.setDate(mon.getDate()+i); return dateKey(x); });
}
const isWeekly = (task) => task && task.freq === "weekly";
// Total times a weekly habit has been logged across the week containing dateStr
// (sums reps per day, so you can log several in a single day toward a big target)
function weeklyDone(task, dateStr) {
  const keys = weekKeysFor(dateStr);
  return keys.reduce((s,dk)=> s + (getReps(task, dk) || 0), 0);
}
// A weekly habit can ramp its target too — 2 a week to start, 3 the next week.
// Defaults to today so the many call sites that pass no date stay correct.
const weeklyTargetOf = (task, dateStr) => {
  const e = rampEntryOn(task, dateStr || dateKey());
  if (e && e.target) return Math.max(1, e.target);
  return Math.max(1, task.weeklyTarget || 1);
};
// Weekly completion fraction (capped at 1) for the week containing dateStr
function weeklyFrac(task, dateStr) {
  return Math.min(1, weeklyDone(task, dateStr) / weeklyTargetOf(task, dateStr));
}
const weeklyMet = (task, dateStr) => weeklyDone(task, dateStr) >= weeklyTargetOf(task, dateStr);
// Unified "is this task active/relevant on this date?" — daily uses schedule,
// weekly is active any day of a week it has already started in.
function taskActiveOn(task, dateStr) {
  return isWeekly(task) ? isLiveOn(task, dateStr) : isScheduledOn(task, dateStr);
}
// Weekly streak: consecutive prior weeks (excluding current in-progress) the target was met
function weeklyStreak(task) {
  let s = 0;
  const cur = dayNow();
  // step back to previous full week
  cur.setDate(cur.getDate() - 7);
  for (let i=0;i<104;i++){
    const k = dateKey(cur);
    if (weeklyMet(task, k)) s++; else break;
    cur.setDate(cur.getDate()-7);
  }
  return s;
}

// ── RATING / LEVEL ────────────────────────────────────────────────────────────
// The exact standing, 0-100. getRating below rounds it, which is right for a
// number on a card and wrong for deciding a rank: at a boundary the rounded
// copy and the exact one disagree, and the app ends up believing two different
// things about what rank you are. Ranks use this one. Displays use getRating.
function exactRating(cats) {
  if (!cats || !cats.length) return 0;
  return Math.max(0, Math.min(100,
    cats.reduce((sum,c)=>sum + (c.value / (c.maxValue || 1)) * 100, 0) / cats.length));
}
function getRating(cats) {
  if (!cats || !cats.length) return 0;
  return Math.max(0, Math.min(100, Math.round(cats.reduce((s,c)=>s+(c.value/c.maxValue)*100,0)/cats.length)));
}
function getTier(r) {
  if (r >= 90) return { label:"LEGENDARY", color:"#f59e0b" };
  if (r >= 75) return { label:"ELITE",     color:"#a78bfa" };
  if (r >= 60) return { label:"SKILLED",   color:"#38bdf8" };
  if (r >= 40) return { label:"AVERAGE",   color:"#34d399" };
  return               { label:"NOVICE",   color:"#9ca3af" };
}
function getLevel(rating) {
  if (rating >= RESERVE_AT) {
    return { ...LEVELS[TOP_RANK+1], lvl: TOP_RANK+1,
             ratingForNext: 100, ratingFloor: RESERVE_AT };
  }
  const lvl = Math.min(TOP_RANK, Math.floor((rating + 1e-9) / 4.2));
  // The last costume rank climbs toward the reserve, not toward a rung that
  // is not there.
  return { ...LEVELS[lvl], lvl, ratingFloor: lvl*4.2,
           ratingForNext: lvl === TOP_RANK ? RESERVE_AT : (lvl+1)*4.2 };
}
function getTitle(data, lvl) {
  return (data.customTitles && data.customTitles[lvl]) || (LEVELS[lvl] ? LEVELS[lvl].name : "");
}
function projectRating(categories, tasks, dateStr, scenario) {
  const cats = categories.map(c=>({...c}));
  tasks.forEach(task=>{
    if (!task.catId) return;
    if (!isScheduledOn(task,dateStr)) return;
    const target = task.targetReps || 1;
    const reps = getReps(task, dateStr);
    const done = reps >= target;
    const ci = cats.findIndex(c=>c.id===task.catId);
    if (ci===-1) return;
    if (scenario==="full" && !done) {
      const sofar = calcEarnedPoints(taskGainOn(task, dateStr), target, reps);
      const atTarget = calcEarnedPoints(taskGainOn(task, dateStr), target, target);
      cats[ci].value = Math.min(cats[ci].maxValue, cats[ci].value + (atTarget - sofar));
    }
    if (scenario==="decay" && !done) {
      cats[ci].value = Math.max(0, cats[ci].value - taskDecayOn(task, dateStr));
    }
  });
  return Math.max(0, Math.min(100, Math.round(cats.reduce((s,c)=>s+(c.value/c.maxValue)*100,0)/cats.length)));
}

// ── DECAY ENGINE (anchor-based; each missed day decays exactly once) ──────────
// Is this mission a scheduled daily obligation on this date?
//
// The Training Grounds forecast, the daily badge percentage and the nightly
// decay all have to answer this identically. They used to each keep their own
// copy of the rules, the copies drifted, and the result was a day the app
// itself scored 100% that still cost XP at midnight — enough to lose a rank
// overnight. One function now, so they cannot disagree again.
//
// A weekly habit is not a daily obligation: it is judged across its week, and
// the Training Grounds says in as many words that weekly habits never decay.
// Nor is a day that fell before the mission existed.
// Due today AND one of the few that actually count. The day's percentage, the
// perfect-day bonus and the badge all read this rather than isDailyDueOn, so a
// pile of cleared trivia can never read as a finished day.

function isDailyDueOn(task, dk, cats) {
  if (!task || !task.catId) return false;
  if (cats && !cats.find(c => c.id === task.catId)) return false;
  if (isWeekly(task)) return false;
  if ((task.createdAt || "0000-00-00") > dk) return false;
  return isScheduledOn(task, dk);
}

function applyDecay(data) {
  const today = dateKey();
  const anchor = data.lastDecayDate;
  if (!anchor) return { data: { ...data, lastDecayDate: today }, lost: 0 };
  if (anchor >= today) return { data, lost: 0 };
  let cats = data.categories.map(c=>({...c}));
  let lost = 0, gained = 0;
  // A receipt. A rank dropping overnight with nothing to show for it is the
  // thing that has gone wrong twice, and the app knew the answer both times.
  const bill = {};
  // What each building owes for the nights being settled. Collected while
  // walking the days and applied once at the end.
  const villageBill = [];
  const note = (task, dk, amount, kind) => {
    const k = task.id;
    if (!bill[k]) bill[k] = { name: task.name, kind, days: [], total: 0 };
    bill[k].days.push(dk);
    bill[k].total = +(bill[k].total + amount).toFixed(4);
  };
  try {
    // Process every elapsed day from the anchor up to and INCLUDING yesterday.
    // (The old version started at anchor+1 and ran while < today, which skipped
    //  the anchor day's own missed missions entirely — so rank never dropped.)
    const cursor = new Date(anchor + "T00:00:00");
    const todayD = new Date(today + "T00:00:00");
    let safety = 0;
    while (cursor < todayD && safety < 400) {
      const dk = dateKey(cursor);
      data.tasks.forEach(task=>{
        try {
          if (!isDailyDueOn(task, dk, data.categories)) return;
          const ci = cats.findIndex(c=>c.id===task.catId);
          if (ci === -1) return;
          // Whatever this night moves for the mission, it moves for its
          // building too — recorded at each branch below, not here. Pushing it
          // at this point billed every mission that was DUE, which charged a
          // building for work that had in fact been done.
          const owe = (amount) => villageBill.push({ id: task.buildingId, amount });
          // A forbidden mission pays for a day you left it alone and charges
          // for a day you did not. This is where it settles, because holding
          // out all day is only known once the day is over.
          if (task.vice) {
            if ((task.frozen||{})[dk]) return;
            // A slip that took a rank the moment it was tapped is already
            // paid for. Charging it again tonight would take one slip twice.
            if ((task.slipDemoted||{})[dk]) return;
            const before = cats[ci].value;
            if (getReps(task, dk) > 0) {
              cats[ci].value = Math.max(0, before - taskDecayOn(task, dk));
              lost += before - cats[ci].value;
              note(task, dk, before - cats[ci].value, "slip");
              owe(-taskDecayOn(task, dk));
            } else {
              cats[ci].value = Math.min(cats[ci].maxValue ?? XP_MAX, before + taskGainOn(task, dk));
              gained += cats[ci].value - before;
              note(task, dk, cats[ci].value - before, "held");
              owe(+taskGainOn(task, dk));
            }
            return;
          }
          if (isCompletedOn(task, dk)) return;
          if ((task.frozen||{})[dk]) return;      // streak shield — no decay
          {
            const before = cats[ci].value;
            cats[ci].value = Math.max(0, cats[ci].value - taskDecayOn(task, dk));
            lost += before - cats[ci].value;
            note(task, dk, before - cats[ci].value, "missed");
            owe(-taskDecayOn(task, dk));
          }
        } catch {}
      });
      cursor.setDate(cursor.getDate()+1);
      safety++;
    }
  } catch {}
  const rows = Object.values(bill).filter(r=>r.total > 0.0001)
    .sort((a,b)=> b.total - a.total);
  // What was BANKED on the days being settled. Normal missions pay out the
  // moment they are tapped, so none of that XP passes through here — without
  // it the receipt reported a day full of work as nothing earned.
  let earned = 0;
  try {
    const seen = {};
    rows.forEach(r=>r.days.forEach(dk=>{ seen[dk] = true; }));
    Object.keys(seen).forEach(dk=>{ earned += dayLedger(data, dk).banked; });
  } catch {}
  // A building moves by exactly what its missions moved. Same figures, applied
  // once, so one night can never be charged twice.
  let village = data.village;
  try {
    for (const { id, amount } of villageBill) village = addBuildingXp(village, id, amount);
  } catch {}
  return { data: { ...data, categories: cats, village, lastDecayDate: today,
    flags: { ...(data.flags||{}),
      lastNight: rows.length ? { on: today, lost:+lost.toFixed(4),
                                 gained:+gained.toFixed(4),
                                 earned:+(earned + gained).toFixed(4),
                                 days: Object.keys(rows.reduce((a,r)=>{
                                   r.days.forEach(d=>{a[d]=1;}); return a; }, {})).sort(),
                                 rows } : (data.flags||{}).lastNight || null } },
    lost, gained };
}

// ── MOVING AN EXISTING SAVE TO THE VILLAGE ─────────────────────────────────
// A new default only reaches a NEW save. Every save that already exists has a
// layout stored in it, so shipping the village as a default changed nothing for
// anybody already using the app — the home page looked exactly as before and
// the village may as well not have been there.
//
// So an existing save is moved across once, and the flag means once. If you
// then pick another layout it sticks: this never runs again and never argues
// with a choice you made.
function moveToVillage(d) {
  if ((d.flags||{}).villageDefault) return d;
  return { ...d,
    settings: { ...(d.settings||{}), questLayout: "village" },
    flags: { ...(d.flags||{}), villageDefault: true } };
}

// ── ONE-OFF REPAIR ─────────────────────────────────────────────────────────
// Asked for directly: his standing read 315 before a run of overnight charges
// he disputes, and his save lives in his own database, which nothing outside
// the app can reach. So the app puts it back itself, on the next load.
//
// It only ever adds — if the standing is already at or above the mark it
// changes nothing — and the flag means it cannot run twice. This is a repair
// for one incident, not a feature: once it has run it can be deleted.
const RESTORE_TO = 31.5;                 // 315 on the XP bar
function restoreStanding(d) {
  if ((d.flags||{}).standingRestored) return d;
  const cats = (d.categories||[]).map(c=>({...c}));
  if (!cats.length) return d;
  const want = (RESTORE_TO / 100) * (cats[0].maxValue || XP_MAX);
  const before = cats[0].value || 0;
  if (before >= want) {
    return { ...d, flags: { ...(d.flags||{}), standingRestored: { amount: 0 } } };
  }
  cats[0].value = want;
  return { ...d, categories: cats,
    flags: { ...(d.flags||{}), standingRestored: { amount: +(want - before).toFixed(4) } } };
}

// A perfect day is earned by clearing every scheduled mission. It was only
// PAID if the button got tapped before midnight — close the app first and the
// day was earned and the bonus gone for good, with nothing to say so.
//
// The day itself is still in the completion history, so it can be settled
// afterwards. Each day is marked as it is paid, which makes this safe to run on
// every load: a day already claimed is never paid twice.
function settlePerfectDays(d) {
  const cats = (d.categories||[]).map(c=>({...c}));
  if (!cats.length) return d;
  const today = dateKey();
  const claimed = { ...(((d.wallet||{}).perfectClaimedByDay)||{}) };
  // Start at the oldest day any mission could have been due on.
  let first = today;
  (d.tasks||[]).forEach(t=>{
    const c = t && (t.createdAt || Object.keys(t.completions||{}).sort()[0]);
    if (c && c < first) first = c;
  });
  let owed = 0, days = 0;
  const cur = new Date(first + "T12:00:00");
  for (let i = 0; i < 500; i++) {
    const dk = dateKey(cur);
    if (dk >= today) break;                    // today still has its button
    if (!claimed[dk] && dayPctOf(d, dk) === 100) {
      claimed[dk] = true; owed += PERFECT_DAY_XP; days++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  if (!days) return d;
  const before = cats[0].value || 0;
  cats[0].value = Math.min(cats[0].maxValue || XP_MAX, before + owed);
  return { ...d, categories: cats,
    wallet: { ...(d.wallet||{}), perfectClaimedByDay: claimed },
    flags: { ...(d.flags||{}),
             perfectSettled: { days, amount: +(cats[0].value - before).toFixed(4) } } };
}

// Weekly habits were charged decay for every day they were not logged, which
// no part of the app ever said would happen. The charge is recoverable: it was
// decided by the completion history, which is still here, so the same walk
// back over it gives the exact figure to return. Once only, stamped in flags.
//
// The walk starts at the habit's creation because applyDecay processes every
// elapsed day from its anchor each time the app opens — so every day since the
// habit existed was charged.
function refundWeeklyDecay(d) {
  if ((d.flags||{}).weeklyDecayRefund) return d;
  const cats = (d.categories||[]).map(c=>({...c}));
  if (!cats.length) return d;
  const today = dateKey();
  let owed = 0;
  (d.tasks||[]).forEach(t=>{
    if (!t || !t.catId || !isWeekly(t)) return;
    if (!cats.some(c=>c.id===t.catId)) return;
    // Read per day, since a weekly can be essential on some days and not others.
    if ((t.decayRate || 0) <= 0) return;
    const cur = new Date((t.createdAt || today) + "T12:00:00");
    for (let i = 0; i < 800; i++) {
      const dk = dateKey(cur);
      if (dk >= today) break;                       // today was never charged
      const rate = taskDecayOn(t, dk);   // zero for a non-essential week
      if (isScheduledOn(t, dk) && !isCompletedOn(t, dk) && !(t.frozen||{})[dk]) owed += rate;
      cur.setDate(cur.getDate() + 1);
    }
  });
  owed = +owed.toFixed(4);
  if (owed <= 0) return { ...d, flags: { ...(d.flags||{}), weeklyDecayRefund: { amount: 0 } } };
  // The bar is the ceiling, and a value that bottomed out at zero absorbed
  // some of those charges — so what comes back is capped, never invented.
  const before = cats[0].value || 0;
  cats[0].value = Math.min(cats[0].maxValue || XP_MAX, before + owed);
  const given = +(cats[0].value - before).toFixed(4);
  return { ...d, categories: cats,
    flags: { ...(d.flags||{}), weeklyDecayRefund: { amount: given } } };
}

// ── MIGRATION (protects existing cloud saves; adds new fields) ────────────────
function migrate(d) {
  if (!d || !d.categories || !d.tasks) return { ...INIT, lastDecayDate: dateKey() };
  const settings = { ...DEFAULT_SETTINGS, ...(d.settings||{}) };
  if (settings.theme !== LIVE_THEME && !THEMES[settings.theme]) settings.theme = "ember";

  if (!["radar","bars","none"].includes(settings.statStyle)) settings.statStyle = "radar";
  if (!["vivid","tinted"].includes(settings.cardStyle)) settings.cardStyle = "vivid";
  if (!QUEST_LAYOUT_IDS.includes(settings.questLayout)) settings.questLayout = "village";
  settings.handSigns = !!settings.handSigns;
  if (!["last7","week"].includes(settings.questWeekView)) settings.questWeekView = "last7";
  settings.navOrder = Array.isArray(settings.navOrder)
    ? settings.navOrder.filter((v,i,a)=>NAV_ORDERABLE.includes(v) && a.indexOf(v)===i) : [];
  settings.collapsed = (settings.collapsed && typeof settings.collapsed === "object")
    ? settings.collapsed : {};
  settings.navIcons = (()=>{
    const src = (settings.navIcons && typeof settings.navIcons === "object") ? settings.navIcons : {};
    const out = {};
    NAV_ALL.forEach(v=>{
      const ic = src[v];
      if (typeof ic === "string" && ic.trim() && ic.length <= 4) out[v] = ic;
    });
    return out;
  })();
  // Collapse any legacy multi-attribute save into the single XP pool, keeping
  // the rating the user already earned.
  {
    const cats = Array.isArray(d.categories) ? d.categories : [];
    const isPool = cats.length === 1 && cats[0] && cats[0].id === "xp";
    if (!isPool) {
      const ratio = cats.length
        ? cats.reduce((sum,c)=>sum + (Number(c.value)||0)/(Number(c.maxValue)||10), 0) / cats.length
        : 0;
      d = { ...d,
        categories: [{ id:"xp", name:"XP", icon:"🌀", color:"#e2622a",
          value: Math.max(0, Math.min(XP_MAX, ratio * XP_MAX)), maxValue: XP_MAX }],
        tasks: (d.tasks||[]).map(t=>({...t, catId:"xp"})) };
    } else {
      d = { ...d, categories:[{...cats[0], maxValue: XP_MAX}],
            tasks: (d.tasks||[]).map(t=>({...t, catId:"xp"})) };
    }
  }
  // One goal became many; fold any legacy single goal into the list.
  d = { ...d, tasks: (d.tasks||[]).map(t=>{
    let goals = Array.isArray(t.goals) ? t.goals : [];
    if (!goals.length && t.goal && t.goal.eye) goals = [t.goal];
    goals = goals.filter(g=>g && g.eye)
      .map(g=>({ eye:g.eye, days: Math.max(1, Math.min(30, parseInt(g.days)||7)),
                 side: goalSide(g),
                 // Upkeep is opt-in and stays off unless it was switched on, so
                 // no eye already earned is ever taken away by an update.
                 lossOn: !!g.lossOn,
                 lossDays: Math.max(1, Math.min(GOAL_LOSS_MAX, parseInt(g.lossDays)||1)) }))
      .slice(0, MAX_GOALS);
    const { goal, ...rest } = t;
    return { ...rest, goals };
  }) };
  // Missions store their own points; refresh them so the difficulty curve applies.
  d = { ...d, tasks: (d.tasks||[]).map(t=>({
    // `essential` and `essentialDays` are deliberately NOT carried forward. The
    // two-class system is gone — if a mission is on the list it counts — and
    // leaving the fields on the task would invite something to start reading
    // them again. Old saves simply lose them on the next write.
    ...t, essential: undefined, essentialDays: undefined,
    curse: !!t.curse, vice: !!t.vice,
    // The standing a slip took, so UNDO can put it back exactly. Only real
    // date -> list-of-numbers pairs survive a load: a junk entry here would
    // otherwise be read as "already settled" and quietly cancel a night's
    // charge, or be restored over a real standing.
    // Which PLACED building this mission lives in. Null means it is not in the
    // village yet, which is the state every mission starts in now — buildings
    // are put down deliberately rather than conjured one per mission.
    buildingId: typeof t.buildingId === "string" && t.buildingId ? t.buildingId : null,
    slipDemoted: (()=>{
      const src = t.slipDemoted;
      if (!src || typeof src !== "object" || Array.isArray(src)) return {};
      const floor = addDays(dateKey(), -DAY_MEMORY);
      const out = {};
      Object.keys(src).forEach(k=>{
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < floor) return;
        const v = src[k];
        if (!Array.isArray(v) || !v.length) return;
        if (!v.every(n=>typeof n === "number" && isFinite(n) && n >= 0)) return;
        out[k] = v.slice(0, 24);
      });
      return out;
    })(),
    points: calcPoints(t.importance ?? 5),
    decayRate: calcDecay(t.importance ?? 5, !!t.curse) })) };
  const chr = { ...DEFAULT_CHARACTER, ...(d.character||{}),
    equipped: { ...DEFAULT_EQUIPPED, ...((d.character||{}).equipped||{}) } };
  if (!["m","f"].includes(chr.body)) chr.body = "m";
  if (!HAIRSTYLES.some(h=>h[0]===chr.hairstyle)) chr.hairstyle = "classic";
  chr.appearLevel = (typeof chr.appearLevel === "number" && chr.appearLevel >= 0
                     && chr.appearLevel < LEVELS.length) ? chr.appearLevel : null;
  const out = {
    ...d,
    settings,
    character: chr,
    tasks: (d.tasks||[]).map((t,i)=>({
      ...t,
      order: typeof t.order === "number" ? t.order : i,
      freq: t.freq === "weekly" ? "weekly" : "daily",
      weeklyTarget: Math.max(1, t.weeklyTarget || 1),
      createdAt: t.createdAt || Object.keys(t.completions||{}).sort()[0] || dateKey(),
      frozen: (t.frozen && typeof t.frozen === "object") ? t.frozen : {},
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(t.startDate || "") ? t.startDate : null,
      ramp: Array.isArray(t.ramp) ? t.ramp.slice(0, RAMP_MAX_WEEKS).map(w=>{
        const o = {};
        if (Array.isArray(w && w.days)) o.days = w.days.filter(n=>n>=0 && n<=6);
        if (w && w.target) o.target = Math.max(1, Math.min(999, parseInt(w.target) || 1));
        return o;
      }) : [],
    })),
    customTitles: d.customTitles || {},
    // The Done column empties overnight, so the board shows today rather than a
    // growing pile. Done here, on load, so it still happens for every night the
    // app sat closed. A save that has never carried the stamp just gets today's
    // — it never wipes a column it has not seen.
    kanban: (()=>{
      // Every column is forced to an array first, so a save written before a
      // column existed — Today, on every save made until now — loads without
      // the board going blank or a drop throwing.
      const raw = (d.kanban && typeof d.kanban === "object") ? d.kanban : {};
      const k = { ...raw };
      BOARD_COL_IDS.forEach(c => { if (!Array.isArray(k[c])) k[c] = []; });
      const td = dateKey();
      if (!k.clearedOn) return { ...k, clearedOn: td };
      if (k.clearedOn === td) return k;
      // A new day. Done is wiped, and anything still sitting in Today goes back
      // to To Do rather than being deleted — yesterday's plan is not today's,
      // but the cards themselves are still work you wanted doing.
      return { ...k, todo: [...k.today, ...k.todo], today: [], done: [], clearedOn: td };
    })(),
    lists: Array.isArray(d.lists) ? d.lists : [],
    schedule: (d.schedule && typeof d.schedule === "object") ? d.schedule : {},
    combo: (d.combo && typeof d.combo === "object") ? { count:d.combo.count||0, lastAt:d.combo.lastAt||0 } : { count:0, lastAt:0 },
    challengeClaims: (()=>{ const src=(d.challengeClaims && typeof d.challengeClaims==="object")?d.challengeClaims:{};
      const out={}; Object.keys(src).forEach(k=>{ out[k] = (src[k] && typeof src[k]==="object") ? src[k] : {}; });
      return out; })(),
    trophies: (d.trophies && typeof d.trophies === "object") ? d.trophies : {},
    bossClaims: (()=>{ const src=(d.bossClaims && typeof d.bossClaims==="object")?d.bossClaims:{}; const out={};
      const ids=["sloth","procrast","wraith","golem","hydra","fiend","fog","snooze"];
      Object.entries(src).forEach(([wk,v])=>{ if (typeof v==="string") out[wk]=v;
        else { const seed=String(wk).split("").reduce((x,c)=>x+c.charCodeAt(0),0); out[wk]=ids[seed%ids.length]; } });
      return out; })(),
    // The session in progress, if any. Top-level rather than in the wallet
    // because there is only ever one, and it has to survive the app being shut
    // halfway through — that is the whole point of charging on return.
    session: (()=>{ const x = d.session;
      if (!x || typeof x !== "object" || typeof x.sinkId !== "string") return null;
      const started = Number(x.startedAt);
      if (!started || !isFinite(started)) return null;
      // A session older than six hours is the app having been left open, not a
      // session: close it quietly rather than charging for a night's sleep.
      if (Date.now() - started > 6*3600*1000) return null;
      return { sinkId:x.sinkId, startedAt:started,
               mins: Math.max(1, Math.min(240, Number(x.mins)||SINK_DEFAULT_MINS)),
               licensed: !!x.licensed };
    })(),
    rev: Math.max(0, Number(d.rev)||0),
    rival: (()=>{ const r=(d.rival && typeof d.rival==="object")?d.rival:{};
      return { power:Math.max(0,Number(r.power)||0), rate:Math.max(0,Number(r.rate)||0),
               tick:typeof r.tick==="string"?r.tick:"", arc:Math.max(1,parseInt(r.arc)||1),
               wins:Math.max(0,parseInt(r.wins)||0), born:typeof r.born==="string"?r.born:"" }; })(),
    story: (()=>{ const st=(d.story && typeof d.story==="object")?d.story:{};
      return { unlocked:Math.max(0,parseInt(st.unlocked)||0), last:typeof st.last==="string"?st.last:"" }; })(),
    priorityBar: (()=>{ const src=Array.isArray(d.priorityBar)?d.priorityBar:[];
      return [0,1,2,3,4,5,6].map(i=>Math.max(0, parseInt(src[i])||0)); })(),
    flags: (d.flags && typeof d.flags === "object") ? d.flags : {},
    pomodoro: { ...DEFAULT_POMO, ...(d.pomodoro||{}), sessionsByDay: { ...((d.pomodoro||{}).sessionsByDay||{}) } },
    wallet: { ...DEFAULT_WALLET, ...(d.wallet||{}),
      coinsByTaskDay: { ...((d.wallet||{}).coinsByTaskDay||{}) },
      shields: (d.wallet||{}).shields || 0,
      spinsUsedByDay: { ...((d.wallet||{}).spinsUsedByDay||{}) },
      // Downtime. Every field is forced to the right shape, so a save written
      // before any of this existed loads without the panel throwing.
      passesUsedByDay: { ...((d.wallet||{}).passesUsedByDay||{}) },
      duelByDay: { ...((d.wallet||{}).duelByDay||{}) },   // one roll a day
      sinkMins: (()=>{ const src=((d.wallet||{}).sinkMins)||{}, out={};
        TIME_SINKS.forEach(k=>{ const v = Math.round(Number(src[k.id]));
          if (v >= 1 && v <= 240) out[k.id] = v; });
        return out; })(),
      sinkVice: (()=>{ const src=((d.wallet||{}).sinkVice)||{}, out={};
        TIME_SINKS.forEach(k=>{ if (typeof src[k.id] === "string") out[k.id] = src[k.id]; });
        return out; })(),
      sessions: (()=>{ const src=((d.wallet||{}).sessions);
        if (!Array.isArray(src)) return [];
        // Pruned by AGE rather than by count, so the month-by-month log can
        // page back through a year without a busy fortnight evicting it.
        const floor = new Date(); floor.setFullYear(floor.getFullYear() - 1);
        const cut = floor.toISOString();
        return src
          .filter(x=>x && typeof x==="object" && typeof x.sinkId==="string"
                   && typeof x.at === "string" && x.at >= cut)
          .map(x=>({ sinkId:x.sinkId, at:String(x.at||""),
            mins:Math.max(0,Number(x.mins)||0), over:Math.max(0,Number(x.over)||0),
            licensed:!!x.licensed, cost:Math.max(0,Number(x.cost)||0) }))
          .slice(-SESSION_LOG_MAX);
      })(),
      perfectClaimedByDay: { ...((d.wallet||{}).perfectClaimedByDay||{}) },
      owned: Array.isArray((d.wallet||{}).owned) ? d.wallet.owned : [],
      eyeSides: (()=>{
        const src = (((d.wallet||{}).eyeSides) && typeof d.wallet.eyeSides === "object") ? d.wallet.eyeSides : {};
        const out = {};
        Object.keys(src).forEach(k=>{ const v = src[k];
          if (v && typeof v === "object") out[k] = { l: !!v.l, r: !!v.r }; });
        // A save from before eyes had sides recorded only "eye_<id>" in owned,
        // and that always meant both of them.
        (((d.wallet||{}).owned)||[]).forEach(id=>{
          const m = /^eye_(.+)$/.exec(String(id));
          if (m && !out[m[1]]) out[m[1]] = { l:true, r:true };
        });
        return out;
      })(),
      // Ten standing places beside the character. A save from before this had
      // one equipped beast and no slots — it keeps its beast, on the right.
      petSlots: (()=>{
        const src = ((d.wallet||{}).petSlots) || {};
        const out = {};
        PET_SLOTS.forEach(k=>{ out[k] = typeof src[k] === "string" ? src[k] : null; });
        if (!PET_SLOTS.some(k=>out[k]) && (d.wallet||{}).pet) out.R1 = d.wallet.pet;
        return out;
      })(),
      // When each beast answered. The reckoning never judges a beast on a
      // month he was earned in — he earned his place that month by turning up.
      // A beast already owned before this existed is stamped today, so his
      // first reckoning is the month after this update rather than some month
      // he was never being measured on.
      petEarned: (()=>{
        const src = ((d.wallet||{}).petEarned) || {};
        const out = {};
        const today = dateKey();
        (((d.wallet||{}).owned)||[]).forEach(id=>{
          if (!PETS.some(p=>p.id===id)) return;
          out[id] = /^\d{4}-\d{2}-\d{2}$/.test(src[id]) ? src[id] : today;
        });
        return out;
      })(),
      petKeep: (()=>{
        const src = ((d.wallet||{}).petKeep) || {};
        const out = {};
        PETS.forEach(p=>{
          const k = src[p.id];
          if (k && typeof k === "object") {
            out[p.id] = { on: !!k.on,
              need: Math.max(1, Math.min(PET_KEEP_MAX, parseInt(k.need) || 1)) };
          }
        });
        return out;
      })(),
      equippedCosmetics: (()=>{
        const ec = { ...((d.wallet||{}).equippedCosmetics||{}) };
        if (ec.eyeL === undefined && ec.eyeR === undefined && ec.eye) { ec.eyeL = ec.eye; ec.eyeR = ec.eye; }
        if (ec.eyeL === undefined) ec.eyeL = null;
        if (ec.eyeR === undefined) ec.eyeR = null;
        return ec;
      })(),
    },
    lastDecayDate: d.lastDecayDate || dateKey(),
    freezeAll: (d.freezeAll && typeof d.freezeAll === "object"
                && /^\d{4}-\d{2}-\d{2}$/.test(d.freezeAll.from || "")) ? { from: d.freezeAll.from } : null,
    // The running order is now a map of day -> ids, so a day can be ordered
    // before it arrives and the order is simply waiting when the day turns
    // over at 3am. Yesterday's is dropped on load, exactly as before, and
    // anything further out than the planner reaches is dropped with it so the
    // map cannot grow without end.
    //
    // The old shape was a single { date, ids }. It is converted here rather
    // than discarded, so an order set tonight survives the update.
    dayOrder: (()=>{
      const o = d && d.dayOrder;
      if (!o || typeof o !== "object") return {};
      const clean = (v) => Array.isArray(v) ? v.filter(x => typeof x === "string") : null;
      const src = (typeof o.date === "string" && Array.isArray(o.ids))
        ? { [o.date]: clean(o.ids) }                   // the old single-day shape
        : o;
      const today = dateKey(), out = {};
      Object.keys(src).forEach(k=>{
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
        if (k < today || k > addDays(today, ORDER_AHEAD_DAYS)) return;
        const ids = clean(src[k]);
        if (ids && ids.length) out[k] = ids;
      });
      return out;
    })(),

    // ── THE VILLAGE: the buildings you have put down ──────────────────────
    // Junk here would draw a building on nothing or stack two on one plot, so
    // only entries with a real type and whole coordinates inside the grid get
    // through, and a duplicate id is dropped rather than drawn twice.
    village: (()=>{
      const src = d && d.village;
      if (!Array.isArray(src)) return [];
      const seen = new Set();
      const out = [];
      for (const b of src) {
        if (!b || typeof b !== "object") continue;
        if (typeof b.id !== "string" || !b.id || seen.has(b.id)) continue;
        if (!VILLAGE_TYPE_IDS.includes(b.type)) continue;
        const c = Math.round(Number(b.c)), r = Math.round(Number(b.r));
        if (!Number.isFinite(c) || !Number.isFinite(r)) continue;
        const t = villageType(b.type);
        if (c < 0 || r < 0 || c + t.w > VILLAGE_COLS || r + t.d > VILLAGE_ROWS) continue;
        seen.add(b.id);
        // The XP banked into this building is what its level is read from, so
        // it has to survive a load. Anything that is not a finite number is a
        // fresh building, not a broken one.
        const xp = Number(b.xp);
        out.push({ id: b.id, type: b.type, c, r,
          xp: Number.isFinite(xp) ? Math.max(0, +xp.toFixed(4)) : 0 });
      }
      return out.slice(0, 80);
    })(),
  };
  return moveToVillage(restoreStanding(settlePerfectDays(refundWeeklyDecay(runBeastUpkeep(stampGlobalFreeze(out))))));
}

// A global freeze is open-ended, so it can't be written into the per-mission
// frozen maps up front. Stamping it on every load — for every day from the
// freeze onward — closes the gap where the app sits unopened for a week and
// those days would otherwise be charged the moment it is unfrozen. Everything
// that already understands task.frozen (decay, streaks, the calendar dots)
// then needs no changes at all.
function stampGlobalFreeze(d) {
  const from = d.freezeAll && d.freezeAll.from;
  if (!from) return d;
  const today = dateKey();
  if (from > today) return d;
  const days = [];
  const cur = new Date(from + "T00:00:00");
  const end = new Date(today + "T00:00:00");
  let safety = 0;
  while (cur <= end && safety < 400) { days.push(dateKey(cur)); cur.setDate(cur.getDate()+1); safety++; }
  let touched = false;
  const tasks = (d.tasks||[]).map(t=>{
    const frozen = { ...(t.frozen||{}) };
    let changed = false;
    days.forEach(dk=>{ if (!frozen[dk] && isScheduledOn(t, dk)) { frozen[dk] = true; changed = true; } });
    if (!changed) return t;
    touched = true;
    return { ...t, frozen };
  });
  return touched ? { ...d, tasks } : d;
}

// Spendable balances (never negative; spent currency is gone for good)
const coinBalance = (w) => Math.max(0, (w.coinsEarned||0) - (w.coinsSpent||0));
const gemBalance  = (w) => Math.max(0, (w.gemsEarned||0) - (w.gemsSpent||0));

// XP earned today (sum of points actually banked from today's completions)
function earnedXpToday(data, dk) {
  let xp = 0;
  data.tasks.forEach(t=>{
    if (!t.catId) return;
    if (!isScheduledOn(t, dk)) return;
    const target = t.targetReps||1;
    const reps = getReps(t, dk);
    xp += calcEarnedPoints(taskGainOn(t, dk), target, reps);
  });
  return xp;
}
// Max XP attainable today (everything to target)
function maxXpToday(data, dk) {
  let xp = 0;
  data.tasks.forEach(t=>{
    if (!t.catId) return;
    if (!isScheduledOn(t, dk)) return;
    const target = t.targetReps||1;
    xp += calcEarnedPoints(taskGainOn(t, dk), target, target);
  });
  return xp;
}
// How many spins the day's progress has UNLOCKED (vs used)
function spinsUnlocked(data, dk) {
  const max = maxXpToday(data, dk);
  if (max <= 0) return 0;
  const frac = earnedXpToday(data, dk) / max;
  return SPIN_THRESHOLDS.filter(t => frac >= t - 0.0001).length;
}
// ── DOWNTIME ACCOUNTING ──────────────────────────────────────────────────────
// One pass per TASKS_PER_PASS missions cleared today. Counted from the same
// won/lost rule the night settles with, so a forbidden mission you left alone
// counts exactly like an ordinary one you did.
function tasksClearedOn(data, dk) {
  if (!data || !Array.isArray(data.tasks)) return 0;
  return data.tasks.filter(t =>
    isDailyDueOn(t, dk, data.categories) && isWonOn(t, dk)).length;
}
function passesUnlocked(data, dk) {
  return Math.min(PASS_DAILY_CAP,
    Math.floor(tasksClearedOn(data, dk) / TASKS_PER_PASS));
}
function passesLeft(data, dk) {
  const used = (((data||{}).wallet||{}).passesUsedByDay||{})[dk] || 0;
  return Math.max(0, passesUnlocked(data, dk) - used);
}
// How long a sink runs for, honouring an override.
function sinkMins(data, id) {
  const o = (((data||{}).wallet||{}).sinkMins||{})[id];
  return (o >= 1 && o <= 240) ? o : (sinkById(id).mins || SINK_DEFAULT_MINS);
}
// Where a running session stands, worked out from the clock rather than from a
// ticking counter, so closing the app mid-session changes nothing.
function sessionState(session, nowMs) {
  if (!session) return null;
  const now = nowMs == null ? Date.now() : nowMs;
  const total = session.mins * 60000;
  const elapsed = Math.max(0, now - session.startedAt);
  const leftMs = total - elapsed;
  const overMs = Math.max(0, elapsed - total - OVERRUN_GRACE_SEC * 1000);
  return {
    elapsedMs: elapsed, leftMs, overMs,
    elapsedMin: elapsed / 60000,
    overMin: overMs / 60000,
    over: overMs > 0,
    // An unlicensed session is charged from the first minute. A licensed one is
    // paid for already, and is only charged for running past its block.
    chargedMin: session.licensed ? (overMs / 60000) : (elapsed / 60000),
  };
}
// What the session has cost so far, in raw category units.
function sessionCostRaw(session, nowMs) {
  const st = sessionState(session, nowMs);
  if (!st) return 0;
  return st.chargedMin * drainRawPerMin();
}

// ── READING THE SESSION LOG ──────────────────────────────────────────────────
// Every closed session carries an ISO timestamp, so the log is grouped by the
// LOCAL day it belongs to, not the UTC one. A 10pm session in New York is still
// that day; sliced by the ISO string it would land on tomorrow.
function sessionDayKey(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return null;
  // Same 3am rollover the rest of the app runs on: a session at 1am belongs to
  // the night before, which is exactly when these happen.
  d.setHours(d.getHours() - DAY_ROLLOVER_HOUR);
  return dateKey(d);
}
function sessionLog(data) {
  const src = ((data||{}).wallet||{}).sessions;
  return Array.isArray(src) ? src : [];
}
// Minutes per app over a span of day keys, split by whether a pass was spent.
function downtimeTotals(data, fromKey, toKey) {
  const out = {};
  TIME_SINKS.forEach(k => { out[k.id] = { pass:0, noPass:0, total:0, n:0, cost:0 }; });
  let grand = { pass:0, noPass:0, total:0, n:0, cost:0 };
  sessionLog(data).forEach(sx => {
    const dk = sessionDayKey(sx.at);
    if (!dk || dk < fromKey || dk > toKey) return;
    const row = out[sx.sinkId] || out.other;
    const m = Math.max(0, sx.mins || 0);
    if (sx.licensed) { row.pass += m; grand.pass += m; }
    else { row.noPass += m; grand.noPass += m; }
    row.total += m; row.n += 1; row.cost += (sx.cost || 0);
    grand.total += m; grand.n += 1; grand.cost += (sx.cost || 0);
  });
  return { byApp: out, grand };
}
// Minutes per day across a month, for the calendar.
function downtimeByDay(data, year, month) {
  const out = {};
  sessionLog(data).forEach(sx => {
    const dk = sessionDayKey(sx.at);
    if (!dk) return;
    const d = new Date(dk + "T00:00:00");
    if (d.getFullYear() !== year || d.getMonth() !== month) return;
    const e = out[dk] || (out[dk] = { pass:0, noPass:0, total:0, cost:0 });
    const m = Math.max(0, sx.mins || 0);
    if (sx.licensed) e.pass += m; else e.noPass += m;
    e.total += m; e.cost += (sx.cost || 0);
  });
  return out;
}
const prettyMins = (m) => {
  const r = Math.round(m);
  return r >= 60 ? `${Math.floor(r/60)}h ${r%60}m` : `${r}m`;
};

// Best run of consecutive 100%-complete days ending today (drives shop gates)
function bestPerfectStreak(data) {
  const cur = dayNow();
  let streak = 0;
  for (let i=0;i<400;i++){
    const dk = dateKey(cur);
    const sched = data.tasks.filter(t=>t.catId && isScheduledOn(t,dk));
    if (i===0 && sched.length===0) { cur.setDate(cur.getDate()-1); continue; }
    if (sched.length===0) { cur.setDate(cur.getDate()-1); continue; }
    const allDone = sched.every(t=>isWonOn(t,dk));
    if (allDone) streak++;
    else {
      if (i===0) { cur.setDate(cur.getDate()-1); continue; } // today not finished yet — don't break
      break;
    }
    cur.setDate(cur.getDate()-1);
  }
  return streak;
}
function rollRarity() {
  const r = Math.random();
  if (r < 0.50) return "common";
  if (r < 0.78) return "uncommon";
  if (r < 0.93) return "rare";
  if (r < 0.985) return "epic";
  return "legendary";
}

// Coin decay: for every elapsed day, lose coins proportional to the XP-weight of
// the scheduled missions you DIDN'T complete. Skip a hard mission, lose more coins.
function applyCoinDecay(data) {
  const w = data.wallet || DEFAULT_WALLET;
  const today = dateKey();
  const anchor = w.lastCoinDecay;
  if (!anchor) return { wallet: { ...w, lastCoinDecay: today }, lostCoins: 0 };
  if (anchor >= today) return { wallet: w, lostCoins: 0 };
  let bal = Math.max(0, (w.coinsEarned||0) - (w.coinsSpent||0));
  let lost = 0;
  try {
    const cursor = new Date(anchor + "T00:00:00");
    const todayD = new Date(today + "T00:00:00");
    let safety = 0;
    while (cursor < todayD && safety < 400) {
      const dk = dateKey(cursor);
      let dayMax = 0, dayMissed = 0;
      data.tasks.forEach(t=>{
        if (!t.catId || !isScheduledOn(t, dk)) return;
        const val = coinsForTask(t);
        dayMax += val;
        if (!isWonOn(t, dk)) dayMissed += val;
      });
      if (dayMax > 0 && dayMissed > 0) {
        const frac = dayMissed / dayMax;
        const drop = Math.round(bal * frac * 0.5); // soften so one bad day isn't a wipeout
        lost += drop;
        bal = Math.max(0, bal - drop);
      }
      cursor.setDate(cursor.getDate()+1);
      safety++;
    }
  } catch {}
  return { wallet: { ...w, coinsSpent: (w.coinsSpent||0) + lost, lastCoinDecay: today }, lostCoins: lost };
}

function gemsForRarity(rarity) {
  const [lo,hi] = RARITY[rarity].gems;
  return Math.floor(lo + Math.random()*(hi-lo+1));
}

// Per-mission stats: completion rate since the mission became active
function questStats(task) {
  const keys = Object.keys(task.completions||{}).sort();
  const start = task.createdAt || keys[0] || dateKey();
  // Weekly habits: measure in weeks — how many weeks hit the target since start
  if (isWeekly(task)) {
    let expected = 0, done = 0;
    try {
      let cur = new Date(weekKeysFor(start)[0] + "T00:00:00");
      const endMon = new Date(weekKeysFor(dateKey())[0] + "T00:00:00");
      let safety = 0;
      while (cur <= endMon && safety < 520) {
        expected++;
        if (weeklyMet(task, dateKey(cur))) done++;
        cur.setDate(cur.getDate()+7);
        safety++;
      }
    } catch {}
    const rate = expected > 0 ? Math.min(100, Math.round((done/expected)*100)) : 0;
    return { start, expected, done, rate, weekly:true };
  }
  let expected = 0;
  try {
    const cur = new Date(start + "T00:00:00");
    const end = new Date(dateKey() + "T00:00:00");
    let safety = 0;
    while (cur <= end && safety < 1500) {
      if (isScheduledOn(task, dateKey(cur))) expected++;
      cur.setDate(cur.getDate()+1);
      safety++;
    }
  } catch {}
  const done = totalCompletions(task);
  const rate = expected > 0 ? Math.min(100, Math.round((done/expected)*100)) : 0;
  return { start, expected, done, rate };
}

// ── DAILY CHALLENGE (deterministic per date) ─────────────────────────────────
// Three trials a day, drawn deterministically from the date so they're the same
// all day but different tomorrow. Some are racing a clock.
// Three trials a day, drawn from the date so they're stable until tomorrow.
// Targets scale with how many missions you actually have, and the earlier the
// deadline the smaller the ask — so a 2pm trial is never harder than a 6pm one.
function dailyTrialsFor(d, todayK) {
  const dailies  = (d.tasks||[]).filter(t=>t.catId && !isWeekly(t) && isScheduledOn(t, todayK));
  const weeklies = (d.tasks||[]).filter(t=>t.catId && isWeekly(t));
  if (!dailies.length && !weeklies.length) return [];
  let seed = todayK.split("").reduce((a,c)=>a+c.charCodeAt(0),0);
  const rnd = () => { seed = (seed*1103515245 + 12345) & 0x7fffffff; return seed/0x7fffffff; };
  const n = dailies.length;
  const frac = (f, min) => Math.max(min||1, Math.min(n, Math.ceil(n*f)));
  const pool = [];
  if (n >= 2) {
    pool.push({ id:"early", xp:0.35, need:frac(0.25,1), by:11, text:g=>`Clear ${g} ${g===1?"mission":"missions"} before 11am` });
    pool.push({ id:"half",  xp:0.40, need:frac(0.50,2), by:14, text:g=>`Be ${g} missions deep by 2pm` });
    pool.push({ id:"dusk",  xp:0.45, need:frac(0.75,3), by:18, text:g=>`${g} missions done before 6pm` });
    pool.push({ id:"count", xp:0.30, need:frac(0.60,2),         text:g=>`Finish ${g} missions today` });
    pool.push({ id:"sweep", xp:0.60, need:n,                    text:g=>`Clear the whole board — all ${g}` });
    // the hardest missions, specifically
    const hard = [...dailies].sort((a,b)=>(b.importance||5)-(a.importance||5));
    if ((hard[0]?.importance||5) >= 6) {
      pool.push({ id:"toprank", xp:0.45, need:Math.min(2,hard.length), rankMin:6,
                  text:g=>`Clear ${g} ${g===1?"mission":"missions"} of B+ or higher` });
    }
  }
  // a named mission, against a clock
  if (dailies.length) {
    const pick = dailies[Math.floor(rnd()*dailies.length)];
    const hour = [11,14,16,19][Math.floor(rnd()*4)];
    pool.push({ id:`named:${pick.id}`, xp:0.40, need:1, by:hour, taskId:pick.id,
                text:()=>`${pick.name} — done before ${hour>12?(hour-12)+"pm":hour+"am"}` });
  }
  if (weeklies.length) {
    pool.push({ id:"weekly", xp:0.30, need:2+Math.floor(rnd()*3), text:g=>`Log ${g} weekly-habit reps today` });
  }
  if (!pool.length) return [];
  const order = pool.map(pp=>({pp, k:rnd()})).sort((a,b)=>a.k-b.k).map(x=>x.pp);
  // keep at most one timed trial per deadline so they can't contradict each other
  const out = []; const seenBy = new Set();
  for (const t of order) {
    if (t.by != null && seenBy.has(t.by)) continue;
    if (t.by != null) seenBy.add(t.by);
    out.push({ id:t.id, xp:t.xp, need:t.need, by:t.by||null, taskId:t.taskId||null,
               rankMin:t.rankMin||null, label:t.text(t.need) });
    if (out.length === 3) break;
  }
  return out;
}



// Original boss illustrations for Life RPG — drawn as SVG strings so the exact
// art previews here and ships in the app via dangerouslySetInnerHTML.
function bossArtSVG(id) {
  const W=380, H=300;
  const open = (defs)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" height="100%"><defs>${defs}</defs>`;
  const close = `</svg>`;

  if (id==="sloth") {
    return open(`
      <linearGradient id="sl_b" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5c4c36"/><stop offset="100%" stop-color="#241c11"/></linearGradient>
      <linearGradient id="sl_f" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6d5b41"/><stop offset="100%" stop-color="#33291a"/></linearGradient>
      <radialGradient id="sl_e" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffd27a"/><stop offset="55%" stop-color="#ff8c1e"/><stop offset="100%" stop-color="#8a2c00"/></radialGradient>`)+
      `<ellipse cx="190" cy="276" rx="158" ry="16" fill="#000" opacity="0.45"/>`+
      `<path d="M46 268 C 40 200 58 140 96 104 L 88 84 L 112 92 L 112 70 L 134 84 L 142 58 L 162 78 L 182 50 L 200 76 L 224 56 L 232 82 L 258 68 L 260 92 L 286 86 L 276 108 C 314 146 328 204 334 268 Z" fill="url(#sl_b)"/>`+
      `<path d="M84 236 Q 104 196 96 156" stroke="#1d160d" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.7"/>`+
      `<path d="M296 232 Q 276 196 284 158" stroke="#1d160d" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.7"/>`+
      `<path d="M150 262 Q 158 228 150 196 M 230 262 Q 222 228 230 196" stroke="#1d160d" stroke-width="6" fill="none" stroke-linecap="round" opacity="0.55"/>`+
      `<ellipse cx="122" cy="118" rx="24" ry="9" fill="#44601f" opacity="0.85" transform="rotate(-20 122 118)"/>`+
      `<ellipse cx="262" cy="106" rx="18" ry="7" fill="#52702a" opacity="0.8" transform="rotate(16 262 106)"/>`+
      `<path d="M124 210 C 118 156 146 126 190 126 C 234 126 262 156 256 210 C 240 232 140 232 124 210 Z" fill="url(#sl_f)"/>`+
      `<path d="M128 158 C 156 138 224 138 252 158 L 246 176 C 220 160 160 160 134 176 Z" fill="#171008"/>`+
      `<path d="M146 176 L 182 168 L 182 182 L 148 186 Z" fill="#0a0603"/>`+
      `<path d="M234 176 L 198 168 L 198 182 L 232 186 Z" fill="#0a0603"/>`+
      `<ellipse cx="166" cy="177" rx="14" ry="6" fill="url(#sl_e)" transform="rotate(-8 166 177)"/>`+
      `<ellipse cx="214" cy="177" rx="14" ry="6" fill="url(#sl_e)" transform="rotate(8 214 177)"/>`+
      `<path d="M158 200 l 26 10 M 172 198 l -4 14" stroke="#8a7458" stroke-width="4" stroke-linecap="round" opacity="0.8"/>`+
      `<path d="M146 214 C 160 232 220 232 234 214 L 232 228 C 216 242 164 242 148 228 Z" fill="#2a2013"/>`+
      `<path d="M156 222 L 150 200 L 166 216 Z" fill="#e8dcc2"/>`+
      `<path d="M224 222 L 230 200 L 214 216 Z" fill="#e8dcc2"/>`+
      `<path d="M176 226 l 3 -8 l 4 8 M 196 226 l 3 -8 l 4 8" stroke="#e8dcc2" stroke-width="3.5" fill="none" stroke-linecap="round"/>`+
      `<path d="M96 196 C 66 214 56 244 62 266 L 118 266 C 122 240 118 216 108 200 Z" fill="url(#sl_b)"/>`+
      `<path d="M284 196 C 314 214 324 244 318 266 L 262 266 C 258 240 262 216 272 200 Z" fill="url(#sl_b)"/>`+
      `<path d="M62 266 C 52 274 46 284 46 292 M 78 268 C 74 280 74 290 76 296 M 96 268 C 96 280 98 290 102 296 M 114 266 C 118 278 122 286 128 292" stroke="#e8dcc2" stroke-width="7" fill="none" stroke-linecap="round"/>`+
      `<path d="M318 266 C 328 274 334 284 334 292 M 302 268 C 306 280 306 290 304 296 M 284 268 C 284 280 282 290 278 296 M 266 266 C 262 278 258 286 252 292" stroke="#e8dcc2" stroke-width="7" fill="none" stroke-linecap="round"/>`+close;
  }

  if (id==="procrast") {
    return open(`
      <radialGradient id="pr_c" cx="50%" cy="45%" r="60%"><stop offset="0%" stop-color="#d24a3a"/><stop offset="100%" stop-color="#7a1f1c"/></radialGradient>
      <linearGradient id="pr_g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffd98a"/><stop offset="100%" stop-color="#c9902e"/></linearGradient>`)+
      `<circle cx="190" cy="140" r="112" fill="none" stroke="#c9902e" stroke-width="5" opacity="0.35"/>`+
      Array.from({length:12},(_,i)=>{const a=i*Math.PI/6;const x=190+Math.sin(a)*112,y=140-Math.cos(a)*112;return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="4" fill="#c9902e" opacity="0.5"/>`;}).join("")+
      `<ellipse cx="190" cy="272" rx="120" ry="16" fill="#000" opacity="0.35"/>`+
      `<path d="M130 250 Q 190 218 250 250 Q 226 268 190 266 Q 154 268 130 250 Z" fill="#8f2a22"/>`+
      `<path d="M150 250 C 140 190 158 150 190 148 C 222 150 240 190 230 250 Z" fill="url(#pr_c)"/>`+
      `<ellipse cx="190" cy="212" rx="26" ry="30" fill="#e8b06a" opacity="0.9"/>`+
      `<circle cx="190" cy="120" r="42" fill="url(#pr_c)"/>`+
      `<path d="M156 92 C 138 76 136 54 152 44 C 146 62 154 74 166 82 Z" fill="#5a1512"/>`+
      `<path d="M224 92 C 242 76 244 54 228 44 C 234 62 226 74 214 82 Z" fill="#5a1512"/>`+
      `<path d="M164 112 q 12 -8 24 0" stroke="#2a0c0a" stroke-width="5" fill="none" stroke-linecap="round"/>`+
      `<circle cx="172" cy="118" r="6" fill="#ffd98a"/><circle cx="208" cy="118" r="6" fill="#ffd98a"/>`+
      `<circle cx="172" cy="118" r="3" fill="#2a0c0a"/><circle cx="208" cy="118" r="3" fill="#2a0c0a"/>`+
      `<path d="M198 106 q 12 -8 22 -2" stroke="#2a0c0a" stroke-width="5" fill="none" stroke-linecap="round"/>`+
      `<path d="M168 138 Q 190 152 214 134" stroke="#2a0c0a" stroke-width="5" fill="none" stroke-linecap="round"/>`+
      `<path d="M206 139 l 2 8" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`+
      `<path d="M228 180 C 258 172 274 190 272 208" stroke="#8f2a22" stroke-width="18" fill="none" stroke-linecap="round"/>`+
      `<g transform="translate(272,208)">
        <rect x="-26" y="-4" width="52" height="8" rx="4" fill="#6b4a1c"/>
        <rect x="-26" y="56" width="52" height="8" rx="4" fill="#6b4a1c"/>
        <path d="M-20 4 L 20 4 L 4 30 L 20 56 L -20 56 L -4 30 Z" fill="#f7e9c8" opacity="0.35" stroke="#c9902e" stroke-width="3"/>
        <path d="M-14 8 L 14 8 L 1 28 L -1 28 Z" fill="url(#pr_g)"/>
        <path d="M-12 52 L 12 52 L 6 44 L -6 44 Z" fill="url(#pr_g)"/>
        <rect x="-1.5" y="28" width="3" height="16" fill="url(#pr_g)"/>
      </g>`+
      `<path d="M150 250 C 110 246 92 220 100 198" stroke="#8f2a22" stroke-width="12" fill="none" stroke-linecap="round"/>`+
      `<path d="M100 198 l -12 -4 l 10 -10 z" fill="#8f2a22"/>`+close;
  }

  if (id==="wraith") {
    return open(`
      <linearGradient id="wr_b" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#aeb8cf"/><stop offset="55%" stop-color="#5b6478"/><stop offset="100%" stop-color="#5b647800"/></linearGradient>
      <radialGradient id="wr_e" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#e8fbff"/><stop offset="45%" stop-color="#6fd0ff"/><stop offset="100%" stop-color="#1c4f8a"/></radialGradient>`)+
      `<ellipse cx="190" cy="280" rx="120" ry="10" fill="#000" opacity="0.3"/>`+
      `<path d="M92 96 l 10 5 l -7 9 z M 296 120 l -11 4 l 6 10 z M 300 60 l -9 7 l 10 5 z M 76 180 l 9 -6 l 3 11 z" fill="#7d9cc9" opacity="0.75"/>`+
      `<path d="M190 26 L 206 44 L 226 40 L 232 62 C 258 86 266 128 262 168 C 258 204 266 234 276 258 L 254 246 L 246 274 L 228 248 L 216 282 L 202 250 L 190 284 L 178 250 L 164 282 L 152 248 L 134 274 L 126 246 L 104 258 C 114 234 122 204 118 168 C 114 128 122 86 148 62 L 154 40 L 174 44 Z" fill="url(#wr_b)"/>`+
      `<path d="M154 44 C 132 66 122 100 122 134" stroke="#dfe9fb" stroke-width="3" fill="none" opacity="0.5"/>`+
      `<path d="M190 58 C 154 58 140 92 144 126 C 148 156 166 172 190 172 C 214 172 232 156 236 126 C 240 92 226 58 190 58 Z" fill="#0b0e16"/>`+
      `<path d="M152 118 L 184 106 L 184 122 L 154 128 Z" fill="url(#wr_e)"/>`+
      `<path d="M228 118 L 196 106 L 196 122 L 226 128 Z" fill="url(#wr_e)"/>`+
      `<path d="M160 118 L 178 111 M 220 118 L 202 111" stroke="#eafaff" stroke-width="3" stroke-linecap="round" opacity="0.9"/>`+
      `<path d="M172 148 l 8 6 l 8 -6 l 8 6 l 8 -6" stroke="#3c6ea8" stroke-width="3.5" fill="none" opacity="0.6" stroke-linecap="round"/>`+
      `<path d="M124 148 C 96 150 78 168 74 192 M 74 192 C 66 186 60 178 58 170 M 74 192 C 68 194 60 194 54 190 M 74 192 C 74 200 78 208 84 212" stroke="#8b98b4" stroke-width="9" fill="none" stroke-linecap="round"/>`+
      `<path d="M256 148 C 284 150 302 168 306 192 M 306 192 C 314 186 320 178 322 170 M 306 192 C 312 194 320 194 326 190 M 306 192 C 306 200 302 208 296 212" stroke="#8b98b4" stroke-width="9" fill="none" stroke-linecap="round"/>`+
      `<path d="M150 270 q -14 16 -34 18 M 230 270 q 14 16 34 18" stroke="#7d8aa8" stroke-width="5" fill="none" opacity="0.5" stroke-linecap="round"/>`+close;
  }

  if (id==="golem") {
    return open(`
      <linearGradient id="go_s" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#767b84"/><stop offset="100%" stop-color="#33363c"/></linearGradient>
      <linearGradient id="go_d" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#565b63"/><stop offset="100%" stop-color="#24262b"/></linearGradient>
      <linearGradient id="go_m" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffb64a"/><stop offset="100%" stop-color="#d43a12"/></linearGradient>
      <radialGradient id="go_e" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffd27a"/><stop offset="100%" stop-color="#c93a08"/></radialGradient>`)+
      `<ellipse cx="190" cy="276" rx="160" ry="16" fill="#000" opacity="0.45"/>`+
      `<path d="M58 268 C 50 232 62 204 88 198 C 112 194 126 212 126 238 L 122 268 Z" fill="url(#go_d)"/>`+
      `<path d="M322 268 C 330 232 318 204 292 198 C 268 194 254 212 254 238 L 258 268 Z" fill="url(#go_d)"/>`+
      `<path d="M70 238 l 40 -4 M 74 254 l 40 -2 M 310 238 l -40 -4 M 306 254 l -40 -2" stroke="#1b1d21" stroke-width="5" stroke-linecap="round"/>`+
      `<path d="M112 250 L 104 128 Q 104 98 138 92 L 242 92 Q 276 98 276 128 L 268 250 Z" fill="url(#go_s)"/>`+
      `<path d="M192 96 l -12 30 l 18 14 l -14 28 l 20 16 l -12 30" stroke="url(#go_m)" stroke-width="9" fill="none" stroke-linecap="round"/>`+
      `<path d="M192 96 l -12 30 l 18 14 l -14 28 l 20 16 l -12 30" stroke="#ffe9b0" stroke-width="3" fill="none" stroke-linecap="round" opacity="0.85"/>`+
      `<path d="M180 126 l -26 -6 M 198 140 l 26 -10 M 184 168 l -30 4 M 204 184 l 28 8" stroke="url(#go_m)" stroke-width="4" fill="none" stroke-linecap="round" opacity="0.9"/>`+
      `<path d="M136 122 l 12 8 M 250 148 l -14 6 M 130 200 l 16 2" stroke="#1b1d21" stroke-width="5" stroke-linecap="round"/>`+
      `<circle cx="96" cy="130" r="38" fill="url(#go_d)"/>`+
      `<circle cx="284" cy="130" r="38" fill="url(#go_d)"/>`+
      `<path d="M78 116 l 24 10 M 268 112 l 20 16" stroke="#1b1d21" stroke-width="5" stroke-linecap="round"/>`+
      `<path d="M150 96 L 152 46 Q 154 30 174 28 L 206 28 Q 226 30 228 46 L 230 96 Z" fill="url(#go_s)"/>`+
      `<path d="M146 52 L 234 52 L 230 70 L 150 70 Z" fill="#17181c"/>`+
      `<path d="M158 66 L 186 62 L 186 74 L 160 76 Z" fill="url(#go_e)"/>`+
      `<path d="M222 66 L 194 62 L 194 74 L 220 76 Z" fill="url(#go_e)"/>`+
      `<path d="M166 84 L 214 84 M 178 84 l -3 7 M 200 84 l 3 7" stroke="#17181c" stroke-width="5" stroke-linecap="round"/>`+
      `<ellipse cx="140" cy="98" rx="16" ry="6" fill="#4a5a2c" opacity="0.7"/>`+
      `<ellipse cx="252" cy="118" rx="11" ry="5" fill="#4a5a2c" opacity="0.6"/>`+close;
  }

  if (id==="hydra") {
    return open(`
      <linearGradient id="hy_g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#2f8a5c"/><stop offset="100%" stop-color="#0f3d28"/></linearGradient>
      <linearGradient id="hy_p" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5f48b8"/><stop offset="100%" stop-color="#2a1c60"/></linearGradient>
      <linearGradient id="hy_o" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#c86a1e"/><stop offset="100%" stop-color="#6e340c"/></linearGradient>
      <radialGradient id="hy_e" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffe98a"/><stop offset="100%" stop-color="#b8860a"/></radialGradient>`)+
      `<ellipse cx="190" cy="274" rx="145" ry="15" fill="#000" opacity="0.4"/>`+
      `<path d="M104 270 C 96 210 134 182 190 182 C 246 182 284 210 276 270 Z" fill="url(#hy_g)"/>`+
      `<path d="M128 200 l 8 -14 l 8 14 M 158 190 l 8 -15 l 8 15 M 206 190 l 8 -15 l 8 15 M 236 200 l 8 -14 l 8 14" fill="#0c2e1e"/>`+
      `<path d="M136 252 q 54 -18 108 0 M 146 234 q 44 -14 88 0" stroke="#8fd8b4" stroke-width="6" fill="none" opacity="0.35"/>`+
      `<path d="M152 194 C 116 168 98 128 110 92" stroke="url(#hy_g)" stroke-width="26" fill="none" stroke-linecap="round"/>`+
      `<g transform="translate(106,84) rotate(-24)">
        <path d="M-6 -14 l -7 -14 l 12 6 l 6 -12 l 6 11 z" fill="#0c2e1e"/>
        <path d="M-30 -6 C -34 -18 -18 -26 2 -24 C 22 -22 34 -12 32 -2 L -8 2 Z" fill="url(#hy_g)"/>
        <path d="M-30 8 C -34 20 -16 28 4 26 C 22 24 32 14 30 6 L -8 4 Z" fill="#1c5438"/>
        <path d="M-26 -2 l 7 8 M -14 -4 l 6 9 M -2 -5 l 5 10 M -24 6 l 6 -7 M -12 8 l 5 -8" stroke="#f2ead0" stroke-width="3.5" stroke-linecap="round"/>
        <path d="M-30 2 L -52 -2 L -52 6 Z" fill="#c92f2f"/>
        <ellipse cx="14" cy="-12" rx="8" ry="6" fill="url(#hy_e)"/><path d="M14 -17 L 14 -7" stroke="#141005" stroke-width="3"/>
      </g>`+
      `<path d="M190 186 C 190 148 184 112 192 76" stroke="url(#hy_p)" stroke-width="28" fill="none" stroke-linecap="round"/>`+
      `<g transform="translate(194,64)">
        <path d="M-8 -22 l -6 -16 l 12 7 l 6 -14 l 6 13 l 12 -6 l -6 15 z" fill="#1c1244"/>
        <path d="M-32 -4 C -30 -20 -12 -28 6 -26 C 26 -24 38 -12 34 2 C 22 12 -20 12 -32 -4 Z" fill="url(#hy_p)"/>
        <path d="M-24 10 C -14 24 16 24 28 8 L 20 30 L 8 22 L -2 32 L -12 22 L -20 28 Z" fill="#3a2a80"/>
        <path d="M-16 12 l 5 10 M 0 14 l 3 11 M 14 12 l -3 10" stroke="#f2ead0" stroke-width="4" stroke-linecap="round"/>
        <ellipse cx="-12" cy="-10" rx="9" ry="7" fill="url(#hy_e)"/><path d="M-12 -16 L -12 -4" stroke="#141005" stroke-width="3.5"/>
        <ellipse cx="16" cy="-10" rx="9" ry="7" fill="url(#hy_e)"/><path d="M16 -16 L 16 -4" stroke="#141005" stroke-width="3.5"/>
        <path d="M-24 -16 l 14 4 M 28 -16 l -14 4" stroke="#150e38" stroke-width="4" stroke-linecap="round"/>
      </g>`+
      `<path d="M230 196 C 266 172 286 134 272 96" stroke="url(#hy_o)" stroke-width="26" fill="none" stroke-linecap="round"/>`+
      `<g transform="translate(276,88) rotate(22)">
        <path d="M6 -14 l 7 -14 l -12 6 l -6 -12 l -6 11 z" fill="#4a2408"/>
        <path d="M30 -6 C 34 -18 18 -26 -2 -24 C -22 -22 -34 -12 -32 -2 L 8 2 Z" fill="url(#hy_o)"/>
        <path d="M30 8 C 34 20 16 28 -4 26 C -22 24 -32 14 -30 6 L 8 4 Z" fill="#7a3c10"/>
        <path d="M26 -2 l -7 8 M 14 -4 l -6 9 M 2 -5 l -5 10 M 24 6 l -6 -7 M 12 8 l -5 -8" stroke="#f2ead0" stroke-width="3.5" stroke-linecap="round"/>
        <path d="M30 2 L 52 -2 L 52 6 Z" fill="#c92f2f"/>
        <ellipse cx="-14" cy="-12" rx="8" ry="6" fill="url(#hy_e)"/><path d="M-14 -17 L -14 -7" stroke="#141005" stroke-width="3"/>
      </g>`+close;
  }

  if (id==="fiend") {
    return open(`
      <linearGradient id="fi_b" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5a2f8a"/><stop offset="100%" stop-color="#241040"/></linearGradient>`)+
      `<ellipse cx="190" cy="272" rx="130" ry="16" fill="#000" opacity="0.35"/>`+
      `<path d="M190 60 L 226 84 L 262 76 L 252 116 L 286 142 L 250 158 L 268 206 L 226 198 L 224 252 L 190 226 L 156 252 L 154 198 L 112 206 L 130 158 L 94 142 L 128 116 L 118 76 L 154 84 Z" fill="url(#fi_b)"/>`+
      `<path d="M162 70 C 148 44 152 24 170 14 C 164 36 170 52 180 62 Z" fill="#180a2e"/>`+
      `<path d="M216 68 C 236 52 240 30 228 18 C 232 40 224 54 212 62 Z" fill="#180a2e"/>`+
      `<path d="M234 60 C 250 52 256 40 252 30 C 252 44 244 52 236 56 Z" fill="#180a2e"/>`+
      `<circle cx="168" cy="118" r="15" fill="#ff5a3c"/><circle cx="168" cy="118" r="7" fill="#ffe08a"/>`+
      `<circle cx="216" cy="112" r="9" fill="#ff5a3c"/><circle cx="216" cy="112" r="4" fill="#ffe08a"/>`+
      `<path d="M156 152 L 172 162 L 184 150 L 198 164 L 212 148 L 226 158" stroke="#ffe08a" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`+
      `<path d="M150 190 l 12 -10 l -4 14 l 14 -6" stroke="#c084fc" stroke-width="4" fill="none" stroke-linecap="round"/>`+
      `<path d="M228 184 l -10 -12 l 14 2 l -6 -14" stroke="#c084fc" stroke-width="4" fill="none" stroke-linecap="round"/>`+
      `<path d="M186 78 l 6 12 l -10 2 l 8 12" stroke="#c084fc" stroke-width="4" fill="none" stroke-linecap="round"/>`+
      `<path d="M96 96 l 10 6 l -8 8 z" fill="#7a5fd0" opacity="0.8"/>`+
      `<path d="M292 108 l -10 4 l 6 10 z" fill="#7a5fd0" opacity="0.8"/>`+
      `<path d="M280 220 l 10 4 l -6 10 z" fill="#7a5fd0" opacity="0.7"/>`+
      `<path d="M92 214 l -8 8 l 12 4 z" fill="#7a5fd0" opacity="0.7"/>`+close;
  }

  if (id==="fog") {
    return open(`
      <linearGradient id="fo_a" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6e7d68"/><stop offset="100%" stop-color="#39443a"/></linearGradient>
      <linearGradient id="fo_b" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#8a9a80"/><stop offset="100%" stop-color="#525f4e"/></linearGradient>
      <radialGradient id="fo_e" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#f4ffdf"/><stop offset="100%" stop-color="#9fc060"/></radialGradient>`)+
      `<ellipse cx="190" cy="272" rx="150" ry="12" fill="#000" opacity="0.3"/>`+
      `<path d="M96 224 C 62 232 44 224 34 206 M 34 206 C 30 214 32 224 38 230 M 34 206 C 26 206 20 202 16 196" stroke="#5d6c58" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.85"/>`+
      `<path d="M286 216 C 320 224 340 214 348 196 M 348 196 C 354 202 356 212 352 220 M 348 196 C 356 194 362 188 364 182" stroke="#5d6c58" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.85"/>`+
      `<path d="M150 254 C 142 268 128 276 112 276 M 236 252 C 246 266 260 274 276 272" stroke="#5d6c58" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.7"/>`+
      `<path d="M64 226 C 44 192 74 160 108 168 C 100 132 148 106 182 126 C 196 92 260 96 268 136 C 310 128 336 172 310 200 C 330 224 302 254 272 244 C 262 266 216 270 200 252 C 180 270 138 266 128 246 C 96 258 68 250 64 226 Z" fill="url(#fo_a)"/>`+
      `<path d="M104 234 C 88 208 110 186 136 194 C 132 164 172 148 196 166 C 208 142 254 148 256 178 C 288 174 304 208 280 226 C 292 244 268 260 246 252 C 236 266 202 268 192 254 C 176 268 142 264 136 248 C 118 256 104 250 104 234 Z" fill="url(#fo_b)"/>`+
      `<g>
        <path d="M138 208 a 15 15 0 0 1 30 0 z" fill="#141a12"/>
        <ellipse cx="153" cy="206" rx="9" ry="5" fill="url(#fo_e)"/><circle cx="153" cy="206" r="2.5" fill="#101408"/>
        <path d="M134 200 L 170 194" stroke="#141a12" stroke-width="6" stroke-linecap="round"/>
      </g>`+
      `<g>
        <path d="M196 196 a 19 19 0 0 1 38 0 z" fill="#141a12"/>
        <ellipse cx="215" cy="193" rx="12" ry="7" fill="url(#fo_e)"/><circle cx="215" cy="193" r="3.5" fill="#101408"/>
        <path d="M192 186 L 240 182" stroke="#141a12" stroke-width="7" stroke-linecap="round"/>
      </g>`+
      `<g>
        <path d="M252 220 a 11 11 0 0 1 22 0 z" fill="#141a12"/>
        <ellipse cx="263" cy="219" rx="7" ry="4" fill="url(#fo_e)"/><circle cx="263" cy="219" r="2" fill="#101408"/>
        <path d="M249 214 L 276 210" stroke="#141a12" stroke-width="5" stroke-linecap="round"/>
      </g>`+
      `<circle cx="176" cy="232" r="5" fill="url(#fo_e)" opacity="0.9"/><circle cx="176" cy="232" r="1.8" fill="#101408"/>`+
      `<circle cx="238" cy="240" r="4" fill="url(#fo_e)" opacity="0.8"/><circle cx="238" cy="240" r="1.5" fill="#101408"/>`+
      `<path d="M158 248 L 172 242 L 184 250 L 198 242 L 210 250 L 224 244 L 218 256 L 202 252 L 190 258 L 176 252 L 164 256 Z" fill="#10150f"/>`+close;
  }

  if (id==="snooze") {
    return open(`
      <linearGradient id="sn_r" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5c3f9e"/><stop offset="100%" stop-color="#2a1a54"/></linearGradient>
      <linearGradient id="sn_p" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4a3d6e"/><stop offset="100%" stop-color="#241c3c"/></linearGradient>
      <linearGradient id="sn_g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffd76b"/><stop offset="100%" stop-color="#a8741c"/></linearGradient>`)+
      `<ellipse cx="190" cy="276" rx="148" ry="14" fill="#000" opacity="0.4"/>`+
      `<path d="M66 268 Q 56 222 100 216 L 280 216 Q 324 222 314 268 Q 252 256 190 260 Q 128 256 66 268 Z" fill="url(#sn_p)"/>`+
      `<path d="M72 260 l -16 10 M 308 260 l 16 10 M 84 224 l -14 -12 M 296 224 l 14 -12" stroke="#171129" stroke-width="6" stroke-linecap="round"/>`+
      `<path d="M118 232 C 106 158 140 118 190 118 C 240 118 274 158 262 232 C 240 248 140 248 118 232 Z" fill="url(#sn_r)"/>`+
      `<path d="M126 218 Q 190 198 254 218" stroke="#1c1238" stroke-width="9" fill="none" opacity="0.7"/>`+
      `<path d="M132 226 Q 190 208 248 226" stroke="#cbb2e8" stroke-width="5" fill="none" opacity="0.4"/>`+
      `<path d="M128 216 C 108 224 100 238 102 250 M 102 250 l -8 8 M 110 252 l -4 10 M 118 252 l 0 11" stroke="url(#sn_r)" stroke-width="12" fill="none" stroke-linecap="round"/>`+
      `<path d="M94 258 l -6 7 M 106 262 l -3 8 M 118 263 l 1 8" stroke="#d8cbb2" stroke-width="4.5" stroke-linecap="round"/>`+
      `<path d="M252 216 C 272 222 282 234 282 246" stroke="url(#sn_r)" stroke-width="12" fill="none" stroke-linecap="round"/>`+
      `<rect x="278" y="140" width="8" height="112" rx="4" fill="#6b4a1c"/>`+
      `<path d="M282 138 C 306 130 318 108 310 88 C 312 108 300 122 282 126 Z" fill="url(#sn_g)"/>`+
      `<circle cx="282" cy="134" r="7" fill="url(#sn_g)"/>`+
      `<path d="M148 128 C 144 88 162 66 190 66 C 218 66 236 88 232 128 C 222 144 158 144 148 128 Z" fill="#d8b287"/>`+
      `<path d="M150 130 Q 162 142 178 142 M 230 130 Q 218 142 202 142" stroke="#b28a5c" stroke-width="4" fill="none" opacity="0.8"/>`+
      `<path d="M156 96 L 184 106 M 224 96 L 196 106" stroke="#3a2410" stroke-width="7" stroke-linecap="round"/>`+
      `<path d="M162 112 Q 172 118 182 112 M 198 112 Q 208 118 218 112" stroke="#3a2410" stroke-width="4.5" fill="none" stroke-linecap="round"/>`+
      `<path d="M170 128 Q 190 118 210 128" stroke="#3a2410" stroke-width="5" fill="none" stroke-linecap="round"/>`+
      `<path d="M150 70 L 156 34 L 170 56 L 184 26 L 198 56 L 212 30 L 224 56 L 230 70 Z" fill="url(#sn_g)"/>`+
      `<rect x="148" y="66" width="84" height="11" rx="4" fill="url(#sn_g)"/>`+
      `<circle cx="190" cy="72" r="4.5" fill="#c01f1f"/>`+
      `<path d="M258 88 l 22 0 l -22 18 l 22 0" stroke="#8f7ac9" stroke-width="6" fill="none" stroke-linejoin="miter"/>`+
      `<path d="M292 62 l 15 0 l -15 13 l 15 0" stroke="#8f7ac9" stroke-width="4.5" fill="none" opacity="0.75"/>`+
      `<path d="M314 42 l 10 0 l -10 9 l 10 0" stroke="#8f7ac9" stroke-width="3.5" fill="none" opacity="0.55"/>`+close;
  }
  return open("")+`<circle cx="190" cy="150" r="60" fill="#666"/>`+close;
}

function BossArt({ id, style }) {
  return <div style={{lineHeight:0, ...style}} dangerouslySetInnerHTML={{__html: bossArtSVG(id)}}/>;
}

// ── WEEKLY BOSS (deterministic per week; every completion deals damage) ──────
const BOSSES = [
  { id:"sloth",    name:"Sloth Behemoth",     icon:"🦥", desc:"A mountain of fur that grows heavier every hour you wait. It feeds on \u201Clater.\u201D" },
  { id:"procrast", name:"The Procrastinator", icon:"👹", desc:"He flips his hourglass and whispers \u201Ctomorrow.\u201D Every finished mission cracks the glass a little more." },
  { id:"wraith",   name:"Doubt Wraith",       icon:"👻", desc:"It repeats your worst questions back in your own voice. Action is the one light it cannot survive." },
  { id:"golem",    name:"Inertia Golem",      icon:"🗿", desc:"Stone carved from abandoned plans. It only moves when you don\u2019t." },
  { id:"hydra",    name:"Distraction Hydra",  icon:"🐉", desc:"Cut off one head and three notifications grow back. Only focused strikes land." },
  { id:"fiend",    name:"Chaos Fiend",        icon:"😈", desc:"It thrives in the mess. Unplanned days are its playground \u2014 order is poison to it." },
  { id:"fog",      name:"Fog of Excuses",     icon:"🌫️", desc:"A haze of perfectly reasonable excuses. Every completion burns a hole in it." },
  { id:"snooze",   name:"The Snooze King",    icon:"👑", desc:"He rules from a pillow throne and calls it rest. Every rep you log is treason." },
];
function roman(n){const R=[[10,"X"],[9,"IX"],[5,"V"],[4,"IV"],[1,"I"]];let o="";for(const[v,c]of R){while(n>=v){o+=c;n-=v;}}return o||"I";}
// Strict rotation: every boss appears once before any repeats (index = week number mod roster)
function bossWeekIndex(wkStart){ return Math.floor(Math.round(Date.parse(wkStart+"T00:00:00")/86400000)/7); }
const bossAt = (wkStart) => BOSSES[((bossWeekIndex(wkStart) % BOSSES.length) + BOSSES.length) % BOSSES.length];
// How many times this boss was slain BEFORE the given week → its generation number
function bossGen(d, id, beforeWk){ return Object.entries(d.bossClaims||{}).filter(([wk,v])=>v===id && wk<beforeWk).length + 1; }
function nextBosses(d, fromDay, n){
  const out=[]; const cur=new Date(weekKeysFor(fromDay)[0]+"T00:00:00");
  for(let k=1;k<=n;k++){ const m=new Date(cur); m.setDate(m.getDate()+7*k); const wk=dateKey(m);
    const b=bossAt(wk); const g=bossGen(d,b.id,wk);
    out.push({...b, wkStart:wk, title: g>1?`${b.name} ${roman(g)}`:b.name, when:`WEEK OF ${MONTHS[m.getMonth()].slice(0,3).toUpperCase()} ${m.getDate()}`});
  } return out;
}
function nextAppearance(d, fromDay, id){
  const cur=new Date(weekKeysFor(fromDay)[0]+"T00:00:00");
  for(let k=1;k<=BOSSES.length;k++){ const m=new Date(cur); m.setDate(m.getDate()+7*k);
    if (bossAt(dateKey(m)).id===id) return `${MONTHS[m.getMonth()].slice(0,3).toUpperCase()} ${m.getDate()}`; }
  return "";
}
function bossForWeek(d, anyDay) {
  const wk = weekKeysFor(anyDay);
  const wkStart = wk[0];
  const b = bossAt(wkStart);
  let E = 0;
  (d.tasks||[]).forEach(t=>{
    if (!t.catId) return;
    if (isWeekly(t)) { if (isLiveOn(t, wkStart)) E += weeklyTargetOf(t, wkStart); }
    else wk.forEach(dk=>{ if (isScheduledOn(t,dk)) E++; });
  });
  if (E === 0) return null;
  const hp = Math.max(5, Math.round(E * 0.6));
  let dmg = 0;
  const todayK = dateKey();
  (d.tasks||[]).forEach(t=>{
    if (!t.catId) return;
    if (isWeekly(t)) dmg += weeklyDone(t, wkStart);
    else wk.forEach(dk=>{ if (dk<=todayK && isScheduledOn(t,dk) && isCompletedOn(t,dk)) dmg++; });
  });
  const gen = bossGen(d, b.id, wkStart);
  const xp = Math.min(0.5, 0.12 + hp*0.008);   // "significant" — boosts EVERY stat on a kill
  return { ...b, wkStart, gen, title: gen>1 ? `${b.name} ${roman(gen)}` : b.name,
    hp, dmg: Math.min(dmg, hp), gems: Math.max(15, Math.round(hp*1.2)), xp };
}

// ── TROPHIES (permanent achievements; claim once for gems) ───────────────────
const TROPHIES = [
  { id:"first_blood", icon:"⚔", name:"First Blood", desc:"Complete your first mission", gems:5,
    check:(d)=>(d.tasks||[]).some(t=>totalCompletions(t)>0) },
  { id:"streak_7", icon:"🔥", name:"On Fire", desc:"Hold a 7-day streak on any mission", gems:15,
    check:(d)=>(d.tasks||[]).some(t=>!isWeekly(t)&&getStreak(t)>=7) },
  { id:"streak_30", icon:"☄️", name:"Unbreakable", desc:"Hold a 30-day streak on any mission", gems:40,
    check:(d)=>(d.tasks||[]).some(t=>!isWeekly(t)&&getStreak(t)>=30) },
  { id:"century", icon:"💯", name:"Century", desc:"100 total completions", gems:20,
    check:(d)=>(d.tasks||[]).reduce((a,t)=>a+totalCompletions(t),0)>=100 },
  { id:"relentless", icon:"🏛", name:"Relentless", desc:"500 total completions", gems:50,
    check:(d)=>(d.tasks||[]).reduce((a,t)=>a+totalCompletions(t),0)>=500 },
  { id:"clean_sweep", icon:"📅", name:"Clean Sweep", desc:"Meet every weekly target in one week", gems:15,
    check:(d)=>{ const w=(d.tasks||[]).filter(t=>t.catId&&isWeekly(t)); return w.length>0 && w.every(t=>weeklyMet(t, dateKey())); } },
  { id:"knighted", icon:"🏯", name:"Kage", desc:"Reach the highest rank", gems:25,
    check:(d)=>getLevel(exactRating(d.categories||[])).lvl>=7 },
  { id:"war_chest", icon:"📜", name:"Devoted", desc:"Log 250 mission completions", gems:20,
    check:(d)=>(d.wallet?.coinsEarned||0)>=1000 },
  { id:"gem_hoard", icon:"🌀", name:"Ascendant", desc:"Reach rating 50", gems:25,
    check:(d)=>(d.wallet?.gemsEarned||0)>=100 },
  { id:"tactician", icon:"🗓", name:"Tactician", desc:"Schedule 10 time blocks on the Plan page", gems:10,
    check:(d)=>Object.values(d.schedule||{}).reduce((a,l)=>a+(l?.length||0),0)>=10 },
  { id:"chain_lightning", icon:"⚡", name:"Chain Lightning", desc:"Hit a x2 coin combo", gems:15,
    check:(d)=>(d.flags?.maxCombo||1)>=3 },
];

// Last 7 day keys ending today (HabitKit grid)
function last7Keys() {
  const out = [];
  const cur = dayNow();
  for (let i=6;i>=0;i--) { const d=new Date(cur); d.setDate(cur.getDate()-i); out.push(dateKey(d)); }
  return out;
}

// ── COLOR HELPERS ─────────────────────────────────────────────────────────────
function shade(hex, p) {
  try {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) + p, g = ((n >> 8) & 255) + p, b = (n & 255) + p;
    r = Math.max(0, Math.min(255, r));
    g = Math.max(0, Math.min(255, g));
    b = Math.max(0, Math.min(255, b));
    return `rgb(${r},${g},${b})`;
  } catch { return hex; }
}

// ── PET ART (little rounded creatures, drawn in the champion's pixel style) ───
// Renders at roughly 7x7 units centered on (cx,cy) in the 24-unit grid.
function drawPet(els, art, color, cx, cy, s, nk) {
  const R = (x,y,w,h,fill,rx) => els.push(<rect key={nk()} x={x*s} y={y*s} width={w*s} height={h*s} fill={fill} rx={(rx!==undefined?rx:0.3)*s}/>);
  const C = (x,y,r,fill) => els.push(<circle key={nk()} cx={x*s} cy={y*s} r={r*s} fill={fill}/>);
  const dark = shade(color,-40), light = shade(color,40);
  const eyeW = "#ffffff", eyeB = "#16131f";
  // shadow
  els.push(<ellipse key={nk()} cx={cx*s} cy={(cy+2.6)*s} rx={2.4*s} ry={0.6*s} fill="#000" opacity="0.25"/>);
  // ── THE TAILED BEASTS — each built to its own silhouette ──────────────────
  if (art && art[0]==="t" && art[1]==="b") {
    const n = parseInt(art.slice(2)) || 1;
    const P = (d,f,o) => els.push(<path key={nk()} d={d} fill={f} opacity={o===undefined?1:o}/>);
    const L = (d,st,w,o) => els.push(<path key={nk()} d={d} stroke={st} strokeWidth={w*s} fill="none"
                 strokeLinecap="round" opacity={o===undefined?1:o}/>);
    const E = (x,y,r,ic,pc) => { C(x,y,r,ic); C(x,y,r*0.4,pc||"#140e06"); };
    const Q = (x0,y0,xm,ym,x1,y1) => `M ${x0*s} ${y0*s} Q ${xm*s} ${ym*s} ${x1*s} ${y1*s}`;
    const TRI = (ax,ay,bx,by,cx2,cy2) => `M ${ax*s} ${ay*s} L ${bx*s} ${by*s} L ${cx2*s} ${cy2*s} Z`;
    // a tapering tail laid along an arc
    const arc = (i,count,len,wid,col,a0,a1) => {
      const ang = count===1 ? Math.PI*1.3 : a0 + (a1-a0)*(i/(count-1));
      const x0 = cx + Math.cos(ang)*1.3, y0 = cy-0.4 + Math.sin(ang)*1.3;
      const x1 = cx + Math.cos(ang)*len, y1 = cy-0.4 + Math.sin(ang)*len;
      const xm = cx + Math.cos(ang+0.26)*(len*0.7), ym = cy-0.4 + Math.sin(ang+0.26)*(len*0.7);
      L(Q(x0,y0,xm,ym,x1,y1), col, wid);
      return [x1,y1,ang];
    };
    const A0 = Math.PI*1.04, A1 = Math.PI*1.96;
    // the pattern: inward-curling spirals, the markings he actually wears
    const swirl = (sx,sy,rad,wid,turns) => {
      let d = "", first = true;
      for (let t=0; t<=1.001; t+=0.05) {
        const ang = t*Math.PI*2*(turns||1.5);
        const rr  = rad*(1 - t*0.80);
        const px  = (sx + Math.cos(ang)*rr)*s, py = (sy + Math.sin(ang)*rr)*s;
        d += (first ? `M ${px} ${py}` : ` L ${px} ${py}`); first = false;
      }
      els.push(<path key={nk()} d={d} stroke="#10203c" strokeWidth={wid*s} fill="none"
        strokeLinecap="round" strokeLinejoin="round"/>);
    };


    if (n===1) {            // SHUKAKU — heavy sitting tanuki, one thick segmented tail
      // the tail is a broad plume curling up behind him
      for (let i=0;i<5;i++) {
        const t=i/4, ang=Math.PI*(1.22+0.30*t), rr=2.0+2.4*t;
        const px=cx+Math.cos(ang)*rr, py=cy-0.2+Math.sin(ang)*rr;
        C(px,py,0.95-0.1*i,"#d9c89a");
        L(Q(px-0.35,py+0.1,px,py-0.3,px+0.35,py+0.1),"#3a4766",0.15,0.75);
      }
      R(cx-2.3,cy-0.6,4.6,3.2,"#d9c89a",1.7);                        // broad heavy haunches
      R(cx-1.8,cy-2.6,3.6,2.6,"#d9c89a",1.3);                        // squat shoulders/head
      P(TRI(cx-1.7,cy-2.5,cx-1.9,cy-4.0,cx-0.7,cy-2.9),"#2e3650");   // small dark ears
      P(TRI(cx+1.7,cy-2.5,cx+1.9,cy-4.0,cx+0.7,cy-2.9),"#2e3650");
      R(cx-1.3,cy+0.1,2.6,2.3,"#e4d6ab",1.1);                        // pale belly
      [[-1.9,0.4],[1.3,0.2],[-1.6,1.6],[1.1,1.5],[-0.4,-2.1],[0.9,-2.0]].forEach(([dx,dy])=>
        L(Q(cx+dx,cy+dy,cx+dx+0.45,cy+dy-0.55,cx+dx+0.8,cy+dy+0.15),"#3a4766",0.17,0.85));
      R(cx-2.6,cy+2.0,1.3,0.8,"#d9c89a",0.4); R(cx+1.3,cy+2.0,1.3,0.8,"#d9c89a",0.4);
      E(cx-0.78,cy-1.95,0.5,"#1d1710","#f0d98a");                     // black sclera, pale iris
      E(cx+0.78,cy-1.95,0.5,"#1d1710","#f0d98a");
      R(cx-1.0,cy-1.25,2.0,0.8,"#1d1710",0.3);                        // wide jagged maw
      [-0.7,-0.1,0.5].forEach(dx=> P(TRI(cx+dx,cy-1.25,cx+dx+0.2,cy-0.75,cx+dx+0.4,cy-1.25),"#efe6cf"));
    } else if (n===2) {     // MATATABI — lithe blue cat wreathed in flame, two tails
      // Both tails leave the haunches low and sweep up and outward, so they read
      // as tails rather than arms. The swirl pattern runs along them.
      [-1,1].forEach(side=>{
        const bx = cx + side*1.5, by = cy + 2.0;              // rooted at the rump
        const mx = cx + side*4.3, my = cy + 0.6;
        const tx = cx + side*4.9, ty = cy - 2.6;
        L(`M ${bx*s} ${by*s} Q ${mx*s} ${my*s} ${tx*s} ${ty*s}`,"#2f7fd8",0.72);
        P(TRI(tx-0.52, ty+0.42, tx, ty-1.32, tx+0.52, ty+0.42),"#10203c");   // centred on the tip
        swirl(cx + side*3.1, cy + 1.25, 0.46, 0.17);
        swirl(cx + side*4.45, cy - 0.85, 0.42, 0.16);
      });
      // long low cat body with four legs
      P(`M ${(cx-2.4)*s} ${(cy+2.4)*s} L ${(cx-2.1)*s} ${(cy-0.1)*s} Q ${cx*s} ${(cy-1.5)*s} ${(cx+2.1)*s} ${(cy-0.2)*s} L ${(cx+2.4)*s} ${(cy+2.4)*s} Z`,"#2f7fd8");
      [-2.0,-0.8,0.45,1.6].forEach(dx=>{
        R(cx+dx,cy+1.3,0.78,1.9,"#2f7fd8",0.3);          // legs, same blue as the body
        R(cx+dx-0.06,cy+3.0,0.9,0.5,"#10203c",0.22);     // dark paw
      });
      R(cx-1.7,cy-2.9,3.0,2.5,"#2f7fd8",1.0);                        // head
      P(TRI(cx-1.7,cy-2.7,cx-2.2,cy-4.7,cx-0.6,cy-3.1),"#2f7fd8");   // tall ears
      P(TRI(cx+1.3,cy-2.7,cx+1.8,cy-4.7,cx+0.2,cy-3.1),"#2f7fd8");
      P(TRI(cx-1.55,cy-3.0,cx-1.9,cy-4.2,cx-0.9,cy-3.2),"#10203c");
      P(TRI(cx+1.15,cy-3.0,cx+1.5,cy-4.2,cx+0.5,cy-3.2),"#10203c");
      // flank, haunch and shoulder
      swirl(cx-1.35, cy+0.85, 0.95, 0.34, 1.6);
      swirl(cx+1.30, cy+0.80, 0.95, 0.34, 1.6);
      swirl(cx-0.05, cy+1.55, 0.72, 0.30, 1.5);
      swirl(cx+0.55, cy-0.05, 0.62, 0.28, 1.4);
      swirl(cx-1.75, cy-0.05, 0.55, 0.26, 1.3);
      // down the legs
      swirl(cx-1.62, cy+2.15, 0.42, 0.22, 1.2);
      swirl(cx+1.98, cy+2.15, 0.42, 0.22, 1.2);
      // and on each cheek, so the pattern carries onto the head
      swirl(cx-1.15, cy-1.55, 0.58, 0.26, 1.4);
      swirl(cx+0.85, cy-1.55, 0.58, 0.26, 1.4);
      // narrow slanted eyes under heavy brows
      P(`M ${(cx-1.35)*s} ${(cy-2.35)*s} L ${(cx-0.25)*s} ${(cy-2.05)*s} L ${(cx-0.35)*s} ${(cy-1.7)*s} L ${(cx-1.4)*s} ${(cy-1.95)*s} Z`,"#f6e05a");
      P(`M ${(cx+1.0)*s} ${(cy-2.35)*s} L ${(cx-0.1)*s} ${(cy-2.05)*s} L ${cx*s} ${(cy-1.7)*s} L ${(cx+1.05)*s} ${(cy-1.95)*s} Z`,"#4fd06a");
      R(cx-1.0,cy-2.15,0.32,0.42,"#141019",0.05);
      R(cx+0.5,cy-2.15,0.32,0.42,"#141019",0.05);
      P(`M ${(cx-1.5)*s} ${(cy-2.7)*s} L ${(cx-0.2)*s} ${(cy-2.25)*s} L ${(cx-0.25)*s} ${(cy-2.5)*s} L ${(cx-1.5)*s} ${(cy-2.95)*s} Z`,"#10203c");
      P(`M ${(cx+1.15)*s} ${(cy-2.7)*s} L ${(cx-0.15)*s} ${(cy-2.25)*s} L ${(cx-0.1)*s} ${(cy-2.5)*s} L ${(cx+1.15)*s} ${(cy-2.95)*s} Z`,"#10203c");
      C(cx-0.2,cy-1.5,0.2,"#6b5a4a");                                // nose
      // a snarl, wider at the fangs
      P(`M ${(cx-0.95)*s} ${(cy-1.25)*s} L ${(cx+0.6)*s} ${(cy-1.25)*s} L ${(cx+0.25)*s} ${(cy-0.55)*s} L ${(cx-0.6)*s} ${(cy-0.55)*s} Z`,"#8a1f28");
      P(TRI(cx-0.95,cy-1.25,cx-0.72,cy-0.62,cx-0.5,cy-1.25),"#ffffff");
      P(TRI(cx+0.15,cy-1.25,cx+0.38,cy-0.62,cx+0.6,cy-1.25),"#ffffff");
    } else if (n===3) {     // ISOBU — grey turtle, maroon shell, one red eye
      for (let i=0;i<3;i++) { const [x1,y1]=arc(i,3,4.2,0.78,"#8d9aa4",A0,A1); C(x1,y1,0.4,"#6f7d88"); }
      R(cx-2.4,cy-1.6,4.8,3.8,"#7d2b38",2.0);                        // maroon shell
      P(`M ${(cx-2.6)*s} ${(cy-0.5)*s} Q ${cx*s} ${(cy-2.9)*s} ${(cx+2.6)*s} ${(cy-0.5)*s} L ${(cx+2.2)*s} ${(cy+0.1)*s} Q ${cx*s} ${(cy-2.1)*s} ${(cx-2.2)*s} ${(cy+0.1)*s} Z`,"#aab6bf");
      [-1.8,-0.6,0.6,1.8].forEach(dx=> P(TRI(cx+dx-0.4,cy-1.2,cx+dx,cy-2.3,cx+dx+0.4,cy-1.2),"#cfd9e0"));
      R(cx-2.9,cy+1.2,1.3,0.9,"#9aa6b0",0.4); R(cx+1.6,cy+1.2,1.3,0.9,"#9aa6b0",0.4);
      R(cx-1.4,cy+0.4,2.8,2.0,"#aab6bf",0.9);                        // head
      [-0.9,0,0.9].forEach(dx=> P(TRI(cx+dx-0.3,cy+0.5,cx+dx,cy-0.4,cx+dx+0.3,cy+0.5),"#cfd9e0"));
      E(cx,cy+1.3,0.62,"#e04a3a","#2a0d0a");
    } else if (n===4) {     // SON GOKU — red ape, pale green face and belly, horns
      // two tails to each side, kept wide of the horns so all four stay readable
      [Math.PI*1.00, Math.PI*1.24, Math.PI*1.76, Math.PI*2.00].forEach(ang=>{
        const x0=cx+Math.cos(ang)*1.9, y0=cy+0.6+Math.sin(ang)*1.9;
        const x1=cx+Math.cos(ang)*5.6, y1=cy+0.6+Math.sin(ang)*5.6;
        const xm=cx+Math.cos(ang+0.20)*3.9, ym=cy+0.6+Math.sin(ang+0.20)*3.9;
        L(Q(x0,y0,xm,ym,x1,y1),"#b8311f",0.95);
        const bx=cx+Math.cos(ang)*4.7, by=cy+0.6+Math.sin(ang)*4.7;
        C(bx,by,0.44,"#d8c08a"); C(x1,y1,0.3,"#8e2416");
      });
      R(cx-2.1,cy-1.1,4.2,3.4,"#b8311f",1.3);
      R(cx-1.2,cy-0.7,2.4,2.9,"#bcd9ac",1.0);                        // pale green belly
      R(cx-2.7,cy-0.6,0.9,2.4,"#b8311f",0.5); R(cx+1.8,cy-0.6,0.9,2.4,"#b8311f",0.5);
      R(cx-2.75,cy+1.5,1.0,0.8,"#bcd9ac",0.35); R(cx+1.75,cy+1.5,1.0,0.8,"#bcd9ac",0.35);
      R(cx-1.6,cy-3.3,3.2,2.5,"#b8311f",1.0);
      R(cx-1.1,cy-2.6,2.2,1.7,"#bcd9ac",0.8);                        // pale green face
      P(`M ${(cx-1.6)*s} ${(cy-3.0)*s} Q ${(cx-2.6)*s} ${(cy-4.1)*s} ${(cx-1.1)*s} ${(cy-4.4)*s}`,"none");
      L(Q(cx-1.5,cy-3.2,cx-2.6,cy-4.1,cx-1.0,cy-4.3),"#e8d9a8",0.34);   // curved horns
      L(Q(cx+1.5,cy-3.2,cx+2.6,cy-4.1,cx+1.0,cy-4.3),"#e8d9a8",0.34);
      E(cx-0.6,cy-2.5,0.32,"#ffffff","#1b1508"); E(cx+0.6,cy-2.5,0.32,"#ffffff","#1b1508");
      R(cx-0.8,cy-1.95,1.6,0.75,"#6b1410",0.3);
      R(cx-0.65,cy-1.88,1.3,0.2,"#e8dca8",0.05);
    } else if (n===5) {     // KOKUO — white horse, head carried low
      // Tails leave the rump itself, not a point floating above the body.
      for (let i=0;i<5;i++) {
        const ang = Math.PI*(1.34 + 0.16*i);
        const bx = cx + 1.9, by = cy + 0.4;                 // anchored inside the barrel
        const x1 = bx + Math.cos(ang)*4.3, y1 = by + Math.sin(ang)*4.3;
        const xm = bx + Math.cos(ang+0.30)*2.7, ym = by + Math.sin(ang+0.30)*2.7;
        L(Q(bx,by,xm,ym,x1,y1),"#e6e8ee",0.62);
        C(x1,y1,0.3,"#c9a469");
      }
      // barrel
      R(cx-2.05,cy-1.15,4.7,2.75,"#e6e8ee",1.0);        // a level barrel, square to the legs
      [-1.6,-0.6,1.0,1.95].forEach(dx=>{
        R(cx+dx,cy+0.9,0.66,2.2,"#e6e8ee",0.22);
        R(cx+dx-0.03,cy+2.9,0.72,0.55,"#c9a469",0.18);
      });
      // neck leaving the shoulder and descending to the left
      P(`M ${(cx-1.5)*s} ${(cy-1.0)*s} L ${(cx-3.4)*s} ${(cy-1.5)*s} L ${(cx-3.7)*s} ${(cy-0.1)*s} L ${(cx-1.2)*s} ${(cy+0.3)*s} Z`,"#e6e8ee");
      // head, carried low
      P(`M ${(cx-3.25)*s} ${(cy-1.65)*s} L ${(cx-4.5)*s} ${(cy-1.4)*s} L ${(cx-4.75)*s} ${(cy+0.05)*s} L ${(cx-3.5)*s} ${(cy-0.05)*s} Z`,"#eef0f4");
      // a shorter muzzle, still angled down
      P(`M ${(cx-4.7)*s} ${(cy-0.3)*s} L ${(cx-3.7)*s} ${(cy-0.2)*s} L ${(cx-3.95)*s} ${(cy+0.95)*s} L ${(cx-4.9)*s} ${(cy+0.8)*s} Z`,"#eef0f4");
      P(`M ${(cx-4.88)*s} ${(cy+0.7)*s} L ${(cx-3.98)*s} ${(cy+0.85)*s} L ${(cx-4.12)*s} ${(cy+1.35)*s} L ${(cx-4.98)*s} ${(cy+1.2)*s} Z`,"#e2e5ec");
      C(cx-4.62,cy+1.08,0.18,"#9aa3b0");                              // nostril
      L(Q(cx-3.3,cy-1.6,cx-2.2,cy-1.45,cx-1.3,cy-1.05),"#cfd3dd",0.5,0.95);  // mane along the crest
      L(Q(cx-4.1,cy-1.5,cx-4.0,cy-3.0,cx-3.1,cy-3.6),"#c9a469",0.3);  // horns sweeping up and back
      L(Q(cx-3.4,cy-1.6,cx-2.8,cy-2.9,cx-1.9,cy-3.2),"#c9a469",0.3);
      P(TRI(cx-3.5,cy-1.6,cx-3.1,cy-2.5,cx-2.7,cy-1.4),"#eef0f4");    // ear
      E(cx-4.25,cy-0.75,0.3,"#6fb9d8","#8a2b22");
    } else if (n===6) {     // SAIKEN — pale slug, eyes on stalks, dripping
      for (let i=0;i<6;i++) { const [x1,y1]=arc(i,6,4.1,0.72,"#b9b6c9",A0,A1); C(x1,y1,0.32,"#cfccdd"); }
      R(cx-2.2,cy-0.9,4.4,3.3,"#cfccdd",1.8);                        // fat lower body
      R(cx-1.6,cy-2.9,3.2,2.4,"#cfccdd",1.4);                        // soft head blob
      L(Q(cx-0.9,cy-2.2,cx-1.5,cy-3.8,cx-1.6,cy-4.8),"#cfccdd",0.3);  // stalks rooted in the head
      L(Q(cx+0.9,cy-2.2,cx+1.5,cy-3.8,cx+1.6,cy-4.8),"#cfccdd",0.3);
      C(cx-1.62,cy-4.9,0.42,"#cfccdd"); C(cx-1.62,cy-4.9,0.33,"#17141f");
      C(cx+1.62,cy-4.9,0.42,"#cfccdd"); C(cx+1.62,cy-4.9,0.33,"#17141f");
      [[-0.9,-1.9],[-0.3,-1.85],[0.3,-1.85],[0.9,-1.9]].forEach(([dx,dy])=> C(cx+dx,cy+dy,0.17,"#8e8aa4"));
      [[-1.4,1.0],[0.2,1.4],[1.3,0.8],[-0.4,0.3]].forEach(([dx,dy])=>
        L(Q(cx+dx,cy+dy,cx+dx,cy+dy+0.5,cx+dx+0.1,cy+dy+0.9),"#b2aec4",0.16,0.9));
    } else if (n===7) {     // CHOMEI — grey beetle, six orange leaf wings + tail
      for (let i=0;i<7;i++) {
        const ang = A0 + (A1-A0)*(i/6);
        const bx = cx + Math.cos(ang)*1.2, by = cy-0.4 + Math.sin(ang)*1.2;
        const tx = cx + Math.cos(ang)*4.6, ty = cy-0.4 + Math.sin(ang)*4.6;
        const px = cx + Math.cos(ang+0.26)*3.0, py = cy-0.4 + Math.sin(ang+0.26)*3.0;
        const qx = cx + Math.cos(ang-0.26)*3.0, qy = cy-0.4 + Math.sin(ang-0.26)*3.0;
        P(`M ${bx*s} ${by*s} Q ${px*s} ${py*s} ${tx*s} ${ty*s} Q ${qx*s} ${qy*s} ${bx*s} ${by*s} Z`,"#e2762a");
        L(`M ${bx*s} ${by*s} L ${tx*s} ${ty*s}`,"#e8dc8a",0.14,0.9);
      }
      L(Q(cx,cy+2.0,cx+0.9,cy+3.4,cx-0.3,cy+4.1),"#8fbf5a",0.26,0.8);   // trailing abdomen tip
      R(cx-0.95,cy-0.6,1.9,3.0,"#6f7a8c",0.8);                       // segmented abdomen
      [0.2,0.9,1.6].forEach(dy=> R(cx-0.95,cy+dy,1.9,0.2,"#4c5566",0.05));
      R(cx-1.2,cy-2.6,2.4,2.1,"#7d8898",0.7);                        // thorax/head
      [[-1.2,-1.4],[1.2,-1.4],[-1.3,-0.5],[1.3,-0.5]].forEach(([dx,dy])=>
        L(Q(cx+dx,cy+dy,cx+dx*1.7,cy+dy+0.2,cx+dx*2.1,cy+dy+1.0),"#5b6475",0.16));
      P(TRI(cx-0.35,cy-2.6,cx-0.1,cy-4.6,cx+0.35,cy-2.6),"#8d98a8"); // horn
      R(cx-1.05,cy-2.05,0.85,0.22,"#2a313e",0.06);     // a plated faceplate, not eyes
      R(cx+0.2, cy-2.05,0.85,0.22,"#2a313e",0.06);
      R(cx-1.0, cy-1.58,0.7,0.18,"#2a313e",0.05);
      R(cx+0.3, cy-1.58,0.7,0.18,"#2a313e",0.05);
      R(cx-0.12,cy-2.35,0.24,1.1,"#2a313e",0.05);
    } else if (n===8) {     // GYUKI — ox head, suckered tentacles
      for (let i=0;i<8;i++) {
        const ang=A0+(A1-A0)*(i/7);
        const x0=cx+Math.cos(ang)*1.4, y0=cy-0.3+Math.sin(ang)*1.4;
        const x1=cx+Math.cos(ang)*4.1, y1=cy-0.3+Math.sin(ang)*4.1;
        const xm=cx+Math.cos(ang+0.24)*2.9, ym=cy-0.3+Math.sin(ang+0.24)*2.9;
        L(Q(x0,y0,xm,ym,x1,y1),"#c87a74",0.46);
        C(x1,y1,0.28,"#ede4de"); C(xm,ym,0.18,"#ede4de");
      }
      R(cx-2.0,cy-1.0,4.0,3.2,"#c87a74",1.3);
      R(cx-1.5,cy-3.2,3.0,2.5,"#c87a74",1.0);
      P(TRI(cx-1.4,cy-3.1,cx-2.4,cy-4.8,cx-0.5,cy-3.7),"#eee6e0");
      P(TRI(cx+1.4,cy-3.1,cx+2.4,cy-4.8,cx+0.5,cy-3.7),"#eee6e0");
      C(cx-0.72,cy-2.2,0.5,"#ede4de"); C(cx+0.72,cy-2.2,0.5,"#ede4de");
      els.push(<circle key={nk()} cx={(cx-0.72)*s} cy={(cy-2.2)*s} r={0.34*s} fill="none" stroke="#1a0f0c" strokeWidth={0.17*s}/>);
      els.push(<circle key={nk()} cx={(cx+0.72)*s} cy={(cy-2.2)*s} r={0.34*s} fill="none" stroke="#1a0f0c" strokeWidth={0.17*s}/>);
      R(cx-0.45,cy-1.35,0.9,0.42,"#d8cdc6",0.2);
      R(cx-0.9,cy-0.7,1.8,0.34,"#7d3f3a",0.15);
    } else {                // KURAMA — nine-tailed fox
      for (let i=0;i<9;i++) {
        const ang=A0+(A1-A0)*(i/8);
        const x0=cx+Math.cos(ang)*1.3, y0=cy-0.2+Math.sin(ang)*1.3;
        const x1=cx+Math.cos(ang)*5.0, y1=cy-0.2+Math.sin(ang)*5.0;
        const xm=cx+Math.cos(ang+0.34)*3.3, ym=cy-0.2+Math.sin(ang+0.34)*3.3;
        const px=cx+Math.cos(ang+0.80)*4.2, py=cy-0.2+Math.sin(ang+0.80)*4.2;
        P(`M ${x0*s} ${y0*s} Q ${xm*s} ${ym*s} ${x1*s} ${y1*s} Q ${px*s} ${py*s} ${x0*s} ${y0*s} Z`,"#ef6a22");
      }
      // low prowling body
      P(`M ${(cx-2.3)*s} ${(cy+2.3)*s} L ${(cx-2.0)*s} ${(cy-0.3)*s} Q ${cx*s} ${(cy-1.4)*s} ${(cx+2.1)*s} ${(cy-0.2)*s} L ${(cx+2.4)*s} ${(cy+2.3)*s} Z`,"#ef6a22");
      [-1.95,-0.8,0.6,1.6].forEach(dx=> R(cx+dx,cy+1.5,0.72,1.7,"#ef6a22",0.22));
      // a long lean head: a single tapering wedge, no blocky muzzle
      P(`M ${(cx+0.9)*s} ${(cy-2.7)*s} L ${(cx+1.25)*s} ${(cy-1.0)*s} L ${(cx-0.9)*s} ${(cy-0.45)*s} L ${(cx-4.4)*s} ${(cy-1.15)*s} L ${(cx-4.25)*s} ${(cy-1.85)*s} L ${(cx-1.1)*s} ${(cy-2.45)*s} Z`,"#ef6a22");
      // a single dark line for the closed mouth — no teeth
      L(Q(cx-4.1,cy-1.08,cx-2.6,cy-0.72,cx-1.15,cy-0.48),"#b84a16",0.17,0.85);
      C(cx-4.4,cy-1.5,0.24,"#2b1008");                                   // nose
      // ears, tall and swept back
      P(TRI(cx-0.6,cy-2.5,cx-1.1,cy-4.9,cx+0.4,cy-2.8),"#ef6a22");
      P(TRI(cx+0.6,cy-2.6,cx+0.7,cy-4.9,cx+1.5,cy-2.85),"#ef6a22");
      P(TRI(cx-0.68,cy-2.85,cx-0.98,cy-4.3,cx-0.08,cy-3.0),"#2b1008");
      P(TRI(cx+0.68,cy-2.95,cx+0.72,cy-4.35,cx+1.18,cy-3.05),"#2b1008");
      // a narrow slit of an eye, with the dark brow mark running back from it
      P(`M ${(cx-2.45)*s} ${(cy-1.72)*s} L ${(cx-1.35)*s} ${(cy-1.95)*s} L ${(cx-1.3)*s} ${(cy-1.6)*s} L ${(cx-2.4)*s} ${(cy-1.42)*s} Z`,"#e8333a");
      R(cx-1.95,cy-1.78,0.3,0.3,"#1b0608",0.03);
      P(`M ${(cx-2.7)*s} ${(cy-2.05)*s} L ${(cx+0.2)*s} ${(cy-2.6)*s} L ${(cx+0.15)*s} ${(cy-2.25)*s} L ${(cx-2.6)*s} ${(cy-1.8)*s} Z`,"#2b1008");
    }
  } else if (art==="slime") {
    R(cx-2.2,cy-1.4,4.4,3.8,color,1.8);
    R(cx-2.2,cy+0.6,4.4,1.8,dark,1.2);
    C(cx-0.9,cy-0.1,0.45,eyeB); C(cx+0.9,cy-0.1,0.45,eyeB);
    C(cx-0.7,cy-0.2,0.16,eyeW); C(cx+1.1,cy-0.2,0.16,eyeW);
    R(cx-2,cy-1.5,4,1,light,1);
  } else if (art==="cat") {
    R(cx-2,cy-1.2,4,3.4,color,1.4);            // body
    els.push(<polygon key={nk()} points={`${(cx-2)*s},${(cy-1.4)*s} ${(cx-1.1)*s},${(cy-2.6)*s} ${(cx-0.4)*s},${(cy-1.2)*s}`} fill={color}/>);
    els.push(<polygon key={nk()} points={`${(cx+2)*s},${(cy-1.4)*s} ${(cx+1.1)*s},${(cy-2.6)*s} ${(cx+0.4)*s},${(cy-1.2)*s}`} fill={color}/>);
    C(cx-0.8,cy-0.1,0.4,eyeW); C(cx+0.8,cy-0.1,0.4,eyeW);
    C(cx-0.8,cy-0.1,0.2,eyeB); C(cx+0.8,cy-0.1,0.2,eyeB);
    R(cx+2,cy-0.4,1.6,0.5,color,0.3);          // tail
  } else if (art==="dog") {
    R(cx-2,cy-1.2,4,3.4,color,1.3);
    R(cx-2.4,cy-1.4,1.2,2.4,dark,0.7);         // floppy ear
    R(cx+1.2,cy-1.4,1.2,2.4,dark,0.7);
    C(cx-0.8,cy-0.2,0.35,eyeB); C(cx+0.8,cy-0.2,0.35,eyeB);
    C(cx,cy+0.7,0.45,dark);                    // nose
  } else if (art==="owl") {
    R(cx-2,cy-1.6,4,4,color,1.6);
    C(cx-0.9,cy-0.6,0.85,eyeW); C(cx+0.9,cy-0.6,0.85,eyeW);
    C(cx-0.9,cy-0.6,0.4,eyeB); C(cx+0.9,cy-0.6,0.4,eyeB);
    els.push(<polygon key={nk()} points={`${(cx-0.35)*s},${(cy)*s} ${(cx+0.35)*s},${(cy)*s} ${cx*s},${(cy+0.8)*s}`} fill="#f59e0b"/>);
    els.push(<polygon key={nk()} points={`${(cx-2)*s},${(cy-1.7)*s} ${(cx-1.2)*s},${(cy-2.6)*s} ${(cx-0.9)*s},${(cy-1.5)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${(cx+2)*s},${(cy-1.7)*s} ${(cx+1.2)*s},${(cy-2.6)*s} ${(cx+0.9)*s},${(cy-1.5)*s}`} fill={dark}/>);
  } else if (art==="fox") {
    R(cx-2,cy-1,4,3.2,color,1.3);
    els.push(<polygon key={nk()} points={`${(cx-2)*s},${(cy-1.2)*s} ${(cx-1.2)*s},${(cy-2.8)*s} ${(cx-0.3)*s},${(cy-1)*s}`} fill={color}/>);
    els.push(<polygon key={nk()} points={`${(cx+2)*s},${(cy-1.2)*s} ${(cx+1.2)*s},${(cy-2.8)*s} ${(cx+0.3)*s},${(cy-1)*s}`} fill={color}/>);
    els.push(<polygon key={nk()} points={`${(cx-2)*s},${(cy-1.2)*s} ${(cx-1.5)*s},${(cy-2.2)*s} ${(cx-0.9)*s},${(cy-1.1)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${(cx+2)*s},${(cy-1.2)*s} ${(cx+1.5)*s},${(cy-2.2)*s} ${(cx+0.9)*s},${(cy-1.1)*s}`} fill={dark}/>);
    R(cx-1.6,cy+0.4,3.2,1.8,light,1);          // white snout/belly
    C(cx-0.8,cy-0.1,0.3,eyeB); C(cx+0.8,cy-0.1,0.3,eyeB);
    els.push(<polygon key={nk()} points={`${(cx+2)*s},${cy*s} ${(cx+3.4)*s},${(cy-0.6)*s} ${(cx+3.4)*s},${(cy+0.8)*s}`} fill={color}/>);
    C(cx+3.3,cy+0.2,0.4,light);                // tail tip
  } else if (art==="wolf") {
    R(cx-2.2,cy-1.1,4.4,3.4,color,1.2);
    els.push(<polygon key={nk()} points={`${(cx-2.2)*s},${(cy-1.3)*s} ${(cx-1.4)*s},${(cy-2.8)*s} ${(cx-0.5)*s},${(cy-1.1)*s}`} fill={color}/>);
    els.push(<polygon key={nk()} points={`${(cx+2.2)*s},${(cy-1.3)*s} ${(cx+1.4)*s},${(cy-2.8)*s} ${(cx+0.5)*s},${(cy-1.1)*s}`} fill={color}/>);
    R(cx-1.6,cy+0.3,3.2,1.9,light,1);
    C(cx-0.85,cy-0.1,0.32,"#fbbf24"); C(cx+0.85,cy-0.1,0.32,"#fbbf24");
    C(cx-0.85,cy-0.1,0.15,eyeB); C(cx+0.85,cy-0.1,0.15,eyeB);
    C(cx,cy+0.9,0.35,eyeB);
  } else if (art==="dragon") {
    R(cx-2,cy-1.2,4,3.4,color,1.3);
    els.push(<polygon key={nk()} points={`${(cx-1.2)*s},${(cy-1.2)*s} ${(cx-0.6)*s},${(cy-2.6)*s} ${cx*s},${(cy-1.2)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${cx*s},${(cy-1.2)*s} ${(cx+0.6)*s},${(cy-2.6)*s} ${(cx+1.2)*s},${(cy-1.2)*s}`} fill={dark}/>);
    R(cx-1.6,cy+0.4,3.2,1.8,light,1);
    C(cx-0.8,cy-0.2,0.34,eyeB); C(cx+0.8,cy-0.2,0.34,eyeB);
    els.push(<polygon key={nk()} points={`${(cx-2)*s},${cy*s} ${(cx-3.6)*s},${(cy-1.4)*s} ${(cx-2.2)*s},${(cy+1)*s}`} fill={shade(color,20)}/>); // wing
  } else if (art==="stag") {
    // body
    R(cx-1.8,cy-0.8,3.6,3,color,1.2);
    R(cx-1.4,cy+0.6,2.8,1.7,light,1);
    // antlers
    els.push(<polygon key={nk()} points={`${(cx-1.1)*s},${(cy-0.8)*s} ${(cx-1.9)*s},${(cy-2.9)*s} ${(cx-1.3)*s},${(cy-0.9)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${(cx-1.7)*s},${(cy-2)*s} ${(cx-2.7)*s},${(cy-2.4)*s} ${(cx-1.6)*s},${(cy-1.6)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${(cx+1.1)*s},${(cy-0.8)*s} ${(cx+1.9)*s},${(cy-2.9)*s} ${(cx+1.3)*s},${(cy-0.9)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${(cx+1.7)*s},${(cy-2)*s} ${(cx+2.7)*s},${(cy-2.4)*s} ${(cx+1.6)*s},${(cy-1.6)*s}`} fill={dark}/>);
    // ears
    els.push(<polygon key={nk()} points={`${(cx-1.8)*s},${(cy-0.9)*s} ${(cx-2.4)*s},${(cy-1.4)*s} ${(cx-1.3)*s},${(cy-0.4)*s}`} fill={color}/>);
    els.push(<polygon key={nk()} points={`${(cx+1.8)*s},${(cy-0.9)*s} ${(cx+2.4)*s},${(cy-1.4)*s} ${(cx+1.3)*s},${(cy-0.4)*s}`} fill={color}/>);
    C(cx-0.75,cy-0.1,0.3,eyeB); C(cx+0.75,cy-0.1,0.3,eyeB);
    C(cx,cy+0.95,0.32,eyeB);
    els.push(<circle key={nk()} cx={cx*s} cy={(cy-0.2)*s} r={3.4*s} fill={color} opacity="0.12"/>);
  } else if (art==="griffin") {
    els.push(<circle key={nk()} cx={cx*s} cy={cy*s} r={3*s} fill={color} opacity="0.16"/>);
    // body
    R(cx-1.7,cy-0.9,3.4,3,color,1.2);
    R(cx-1.4,cy+0.5,2.8,1.8,shade(color,30),1);   // golden chest
    // wings
    els.push(<polygon key={nk()} points={`${(cx-1.7)*s},${(cy-0.4)*s} ${(cx-3.6)*s},${(cy-1.8)*s} ${(cx-3.4)*s},${(cy+1)*s}`} fill={shade(color,-15)}/>);
    els.push(<polygon key={nk()} points={`${(cx+1.7)*s},${(cy-0.4)*s} ${(cx+3.6)*s},${(cy-1.8)*s} ${(cx+3.4)*s},${(cy+1)*s}`} fill={shade(color,-15)}/>);
    // ears/tufts
    els.push(<polygon key={nk()} points={`${(cx-1.4)*s},${(cy-0.9)*s} ${(cx-1.7)*s},${(cy-2.2)*s} ${(cx-0.8)*s},${(cy-1)*s}`} fill={dark}/>);
    els.push(<polygon key={nk()} points={`${(cx+1.4)*s},${(cy-0.9)*s} ${(cx+1.7)*s},${(cy-2.2)*s} ${(cx+0.8)*s},${(cy-1)*s}`} fill={dark}/>);
    // beak
    els.push(<polygon key={nk()} points={`${(cx-0.4)*s},${cy*s} ${(cx+0.4)*s},${cy*s} ${cx*s},${(cy+0.9)*s}`} fill="#f59e0b"/>);
    C(cx-0.7,cy-0.3,0.3,eyeB); C(cx+0.7,cy-0.3,0.3,eyeB);
  } else if (art==="phoenix") {
    els.push(<circle key={nk()} cx={cx*s} cy={cy*s} r={2.8*s} fill="#f97316" opacity="0.25"/>);
    R(cx-1.6,cy-1,3.2,3,color,1.3);
    els.push(<polygon key={nk()} points={`${(cx-1.6)*s},${cy*s} ${(cx-3.4)*s},${(cy-1.6)*s} ${(cx-1.4)*s},${(cy-1.4)*s}`} fill="#fbbf24"/>);
    els.push(<polygon key={nk()} points={`${(cx+1.6)*s},${cy*s} ${(cx+3.4)*s},${(cy-1.6)*s} ${(cx+1.4)*s},${(cy-1.4)*s}`} fill="#fbbf24"/>);
    els.push(<polygon key={nk()} points={`${(cx-0.6)*s},${(cy-1)*s} ${cx*s},${(cy-2.8)*s} ${(cx+0.6)*s},${(cy-1)*s}`} fill="#fde047"/>);
    C(cx-0.7,cy-0.1,0.3,eyeB); C(cx+0.7,cy-0.1,0.3,eyeB);
    els.push(<polygon key={nk()} points={`${(cx-0.3)*s},${(cy+0.4)*s} ${(cx+0.3)*s},${(cy+0.4)*s} ${cx*s},${(cy+1)*s}`} fill="#f59e0b"/>);
  }
}


// A beast on its own, for the slots beside the character and for the menu.
// drawPet works on the character's 24-unit grid, so an 8-unit box around it is
// enough to hold the longest tails.
function BeastChip({ art, color, size = 28, fill = false }) {
  const els = [];
  let k = 0;
  drawPet(els, art, color, 4, 4.3, size / 8, () => k++);
  return (
    <svg width={fill ? "100%" : size} height={fill ? "100%" : size}
      viewBox={`0 0 ${size} ${size}`}
      style={{display:"block", overflow:"visible"}}>{els}</svg>
  );
}

function PixelCharacter({ level, character, scale=7, previewAllGear=false, idle=false, cosmetics=null, pet=null }) {
  const cz = character || DEFAULT_CHARACTER;
  const eq = previewAllGear ? DEFAULT_EQUIPPED : (cz.equipped || DEFAULT_EQUIPPED);
  const s = scale;
  const W = 24, H = 24;
  const has = (slot, lvlNeeded) => level >= lvlNeeded && eq[slot] !== false;
  // Which outfit is on top. Worked out up here rather than beside the torso,
  // because the trousers and the scroll on the back are drawn before it.
  const sage   = has("sage",7);                                     // Sage of Six Paths
  const robe   = !sage && has("hat",6);                             // Kage
  const sagemd = !sage && !robe && has("sagemode",5);               // Sage Mode
  const cloak  = !sage && !robe && !sagemd && has("cloak",4);       // Akatsuki
  // The gear is the rank; the mask is the disguise. The wardrobe switch takes
  // off the mask alone, so he can wear black ops and still show his face —
  // which also means his dojutsu are visible with it off.
  const anbu     = !sage && !robe && !sagemd && !cloak && level >= 3;
  const anbuMask = anbu && eq.anbu !== false;
  const vest   = !sage && !robe && !sagemd && !cloak && has("vest",1);
  const SAGE_ORANGE = "#e2701c";
  const els = [];
  let k = 0;
  const R = (x,y,w,h,fill,rx) => els.push(
    <rect key={k++} x={x*s} y={y*s} width={w*s} height={h*s} fill={fill} rx={(rx!==undefined?rx:0.35)*s} />
  );

  const skin = cz.skin, hair = cz.hair;
  const shirt = cz.shirt, pants = cz.pants;

  // ── Purchased cosmetics (from the shop) ──
  const cos = cosmetics || {};
  const cosItem = (type) => SHOP.find(it=>it.id===cos[type]);
  const auraC = cosItem("aura"), capeC = cosItem("cape"), weaponC = cosItem("weapon");
  const auraColor = (auraC && auraC.color) || "#f5b827";

  // Cosmetic aura (drawn behind everything) — shape determined by purchase
  if (auraC) {
    const shape = auraC.auraShape;
    if (shape === "saiyan") {
      // upward flame licks + glow
      els.push(<circle key={k++} cx={12*s} cy={12*s} r={11*s} fill={auraColor} opacity="0.18" />);
      els.push(<path key={k++} d={`M ${5*s} ${20*s} Q ${3*s} ${10*s} ${7*s} ${4*s} Q ${7*s} ${11*s} ${9*s} ${9*s} Q ${8*s} ${3*s} ${12*s} ${0.5*s} Q ${16*s} ${3*s} ${15*s} ${9*s} Q ${17*s} ${11*s} ${17*s} ${4*s} Q ${21*s} ${10*s} ${19*s} ${20*s} Z`} fill={auraColor} opacity="0.55" style={{animation: idle?"breathe 1.4s ease-in-out infinite":"none"}}/>);
      els.push(<path key={k++} d={`M ${7*s} ${20*s} Q ${6*s} ${12*s} ${9*s} ${7*s} Q ${10*s} ${12*s} ${12*s} ${9*s} Q ${14*s} ${12*s} ${15*s} ${7*s} Q ${18*s} ${12*s} ${17*s} ${20*s} Z`} fill={shade(auraColor,60)} opacity="0.6"/>);
    } else if (shape === "cloud") {
      // Dark Omen — a brooding storm mass with a jagged underside + inner shadow + lightning glow
      const dk = shade(auraColor,-45), mid = shade(auraColor,-10), lt = shade(auraColor,35);
      els.push(<circle key={k++} cx={12*s} cy={9*s} r={12*s} fill={auraColor} opacity="0.13"/>);
      // billowing top lobes
      [[6.5,6,3.4],[10,4.3,4.2],[14.5,4.6,4],[17.6,7,3.2],[8.8,7.2,3.6],[13.2,7.4,3.8]].forEach(([x,y,r])=>
        els.push(<circle key={k++} cx={x*s} cy={y*s} r={r*s} fill={mid} opacity="0.6"/>));
      // dark underbelly
      els.push(<path key={k++} d={`M ${4*s} ${9*s} Q ${6*s} ${12.5*s} ${8*s} ${9.5*s} Q ${10*s} ${13*s} ${12*s} ${9.5*s} Q ${14*s} ${13*s} ${16*s} ${9.5*s} Q ${18*s} ${12.5*s} ${20*s} ${9*s} L ${20*s} ${6*s} L ${4*s} ${6*s} Z`} fill={dk} opacity="0.7"/>);
      // top highlight
      els.push(<circle key={k++} cx={10*s} cy={4.3*s} r={2.2*s} fill={lt} opacity="0.5"/>);
      // lightning flicker beneath
      els.push(<polyline key={k++} points={`${12*s},${9*s} ${10.6*s},${13*s} ${12.4*s},${13*s} ${10.8*s},${17*s}`} fill="none" stroke={shade(auraColor,80)} strokeWidth={0.5*s} opacity="0.8" style={{animation: idle?"sparkle 1.1s ease-in-out infinite":"none"}}/>);
    } else if (shape === "electric") {
      // Static Storm — radiating lightning bolts around an energized core
      els.push(<circle key={k++} cx={12*s} cy={12*s} r={12*s} fill={auraColor} opacity="0.12"/>);
      els.push(<circle key={k++} cx={12*s} cy={11*s} r={4*s} fill={auraColor} opacity="0.22" style={{animation: idle?"sparkle 0.9s ease-in-out infinite":"none"}}/>);
      const bolt = (deg) => {
        const a = deg*Math.PI/180, c=Math.cos(a), sn=Math.sin(a);
        const px=(r)=>(12+r*c)*s, py=(r)=>(11+r*sn)*s;
        // zig-zag bolt from r=4 out to r=12, kinked at the midpoint perpendicular
        const perpc = Math.cos(a+Math.PI/2), perps = Math.sin(a+Math.PI/2);
        const mx = (12 + 8*c + 1.6*perpc)*s, my = (11 + 8*sn + 1.6*perps)*s;
        return `${px(4)},${py(4)} ${mx},${my} ${px(12)},${py(12)}`;
      };
      [25,90,160,210,300,340].forEach(deg=>
        els.push(<polyline key={k++} points={bolt(deg)} fill="none" stroke={shade(auraColor,85)} strokeWidth={0.55*s} strokeLinejoin="round" opacity="0.9"/>));
    } else if (shape === "halo") {
      els.push(<circle key={k++} cx={12*s} cy={12*s} r={11*s} fill={auraColor} opacity="0.16"/>);
      els.push(<ellipse key={k++} cx={12*s} cy={1.2*s} rx={4*s} ry={1.3*s} fill="none" stroke={auraColor} strokeWidth={0.8*s} style={{filter:`drop-shadow(0 0 ${0.6*s}px ${auraColor})`}}/>);
    } else if (shape === "orbit") {
      // Orbiting Sparks — comet-like orbs with trailing tails on an elliptical ring
      els.push(<circle key={k++} cx={12*s} cy={11*s} r={4.5*s} fill={auraColor} opacity="0.2"/>);
      els.push(<ellipse key={k++} cx={12*s} cy={11*s} rx={10*s} ry={6*s} fill="none" stroke={auraColor} strokeWidth={0.3*s} opacity="0.4"/>);
      [10,130,250].forEach((deg)=>{
        const a=deg*Math.PI/180, ox=(12+10*Math.cos(a)), oy=(11+6*Math.sin(a));
        // tail (a few fading dots back along the ellipse)
        for (let t=1;t<=3;t++){
          const at=(deg-t*14)*Math.PI/180;
          els.push(<circle key={k++} cx={(12+10*Math.cos(at))*s} cy={(11+6*Math.sin(at))*s} r={(0.5-t*0.1)*s} fill={shade(auraColor,55)} opacity={0.5-t*0.12}/>);
        }
        els.push(<circle key={k++} cx={ox*s} cy={oy*s} r={1.2*s} fill={shade(auraColor,70)} opacity="0.95" style={{filter:`drop-shadow(0 0 ${0.5*s}px ${auraColor})`}}/>);
      });
    }
  }
  // Cape (behind the torso)
  if (capeC) {
    R(8.2,10.4,7.6,9.2,capeC.color,1.4);
    R(8.2,10.4,7.6,1.2,shade(capeC.color,28),0.8);
  }

  // ── SAGE MODE: THE TOAD SCROLL ────────────────────────────────────────────
  // Slung across the small of his back at belt height, which is where it sits
  // in the reference — not up on the shoulders. Drawn before the body so only
  // the ends, which reach past the coat, show.
  if (sagemd) {
    R(4.0,13.2,16.0,2.5,"#5d5f45",0.4);                 // olive barrel
    R(4.0,13.2,16.0,0.6,"#73765a",0.3);                 // lit top
    R(4.0,15.0,16.0,0.7,"#43452f",0.3);                 // shaded underside
    R(6.3,13.2,0.9,2.5,"#3b3d2a",0.2);                  // binding rings
    R(16.8,13.2,0.9,2.5,"#3b3d2a",0.2);
    [3.8, 17.9].forEach(cx=>{                           // deep red end caps
      R(cx,12.9,2.3,3.1,"#8e2a22",0.55);
      R(cx,12.9,2.3,0.7,"#ab382b",0.35);
      R(cx,15.3,2.3,0.7,"#6b1d17",0.3);
    });
  }

  // ── THE SAGE'S TRUTH-SEEKING ORBS ─────────────────────────────────────────  // ── THE SAGE'S TRUTH-SEEKING ORBS ─────────────────────────────────────────
  // Nine black spheres hanging in the air around him, drawn before the body so
  // they read as floating behind. Kept out in the margins so they never crowd
  // the face, the staff arm or the summon beside him.
  if (has("sage",7)) {
    els.push(<circle key={k++} cx={12*s} cy={11*s} r={10.8*s} fill="url(#auraGrad)" opacity="0.5"/>);
    [[12.0,1.1],[6.0,2.4],[18.0,2.4],[2.3,6.8],[21.7,6.8],
     [1.9,12.6],[22.1,12.6],[3.3,18.2],[20.9,17.4]].forEach(([ox,oy],i)=>{
      els.push(<circle key={k++} cx={ox*s} cy={oy*s} r={1.15*s} fill="#17171c"/>);
      els.push(<circle key={k++} cx={ox*s} cy={oy*s} r={1.15*s} fill="none"
        stroke="#4a4a56" strokeWidth={0.12*s} opacity="0.8"/>);
      els.push(<circle key={k++} cx={(ox-0.34)*s} cy={(oy-0.38)*s} r={0.3*s} fill="#6d6d7c" opacity="0.75"/>);
    });
  }

  const legColor = sagemd ? SAGE_ORANGE : pants;
  R(9,16,2.2,4.4,legColor,0.5);
  R(12.8,16,2.2,4.4,legColor,0.5);
  R(9,16,5.9,1.2,legColor,0.4);
  if (sagemd) {                      // the dark band round each shin
    R(9,19.0,2.2,0.7,"#23272e",0.3);
    R(12.8,19.0,2.2,0.7,"#23272e",0.3);
  }
  if (has("headband",0)) {
    // open-toe shinobi sandals with wrapped shins
    R(8.9,18.4,2.4,1.5,"#2b3340",0.4); R(12.7,18.4,2.4,1.5,"#2b3340",0.4);
    R(8.4,19.9,3.4,1.5,"#1a2029",0.5); R(8.4,20.7,3.4,0.9,"#0f141b",0.4);
    R(12.3,19.9,3.4,1.5,"#1a2029",0.5); R(12.3,20.7,3.4,0.9,"#0f141b",0.4);
  } else {
    R(9,19.8,2.2,1.4,skin,0.6); R(12.8,19.8,2.2,1.4,skin,0.6);
  }

  const fem = cz.body === "f";
  const steel = false, leather = false;   // retired: knight plate
  let torsoColor = steel ? "#9fb0c1" : leather ? "#6b3a1f" : (sagemd ? "#383d45" : shirt);
  if (fem) {
    R(9.1,10.8,5.8,5.4,torsoColor,1.1);
    R(8.8,14.6,6.4,1.6,torsoColor,0.8);
    R(9.1,15.2,5.8,1.0,shade(torsoColor,-26),0.5);
  } else {
    R(8.7,10.8,6.6,5.4,torsoColor,0.9);
    R(8.7,15.2,6.6,1.0,shade(torsoColor,-26),0.5);
  }
  // ── GREEN FLAK VEST (Chunin → Jonin) ──────────────────────────────────────
  if (vest) {
    R(8.4,10.6,7.2,4.6,"#1f3b2e",0.6);
    R(8.4,10.6,7.2,0.9,"#2d5443",0.4);
    R(7.9,10.9,1.4,2.4,"#162c22",0.5);
    R(14.7,10.9,1.4,2.4,"#162c22",0.5);
    R(9.4,12.4,1.5,1.5,"#132620",0.3);
    R(13.1,12.4,1.5,1.5,"#132620",0.3);
    R(11.4,11.0,1.2,4.0,"#132620",0.3);
  }
  // ── ANBU BLACK OPS — grey plate vest, bandaged arms, shoulder guard ───────
  if (anbu) {
    R(9.0,10.4,6.0,5.0,"#9aa0a8",0.5);          // grey chest plate, narrow: arms stay bare
    R(9.0,10.4,6.0,0.8,"#b4bac2",0.3);
    R(9.3,9.6,1.3,1.4,"#9aa0a8",0.4);           // shoulder straps over bare shoulders
    R(13.4,9.6,1.3,1.4,"#9aa0a8",0.4);
    R(11.6,11.0,0.8,4.2,"#7d838b",0.25);        // centre seam
    R(9.5,13.0,1.6,1.1,"#868d95",0.3);          // chest pouches
    R(12.9,13.0,1.6,1.1,"#868d95",0.3);
    R(8.9,15.0,6.2,0.8,"#2b3038",0.3);          // dark underlayer at the waist
    R(7.7,11.6,1.1,2.6,"#6f757d",0.4);          // arm guards on bare arms
    R(15.2,11.6,1.1,2.6,"#6f757d",0.4);
  }
  // ── AKATSUKI CLOAK — full length, past the knees ──────────────────────────
  if (cloak) {
    R(7.3,10.0,9.4,9.6,"#15131b",0.9);          // the long body of it
    R(7.3,10.0,9.4,1.0,"#33303d",0.4);          // high collar
    R(11.4,10.9,1.2,8.7,"#0b090f",0.2);         // the opening
    R(11.86,10.1,0.28,9.2,"#a82d22",0.1);       // the red zip down the front
    R(7.3,19.0,9.4,0.7,"#0b090f",0.3);          // hem
    [[8.5,12.2],[13.3,13.6],[8.9,16.0],[13.0,17.4]].forEach(([x,y])=>{
      // a flat-bottomed cluster reads as a cloud; stacked circles read as a heart
      //
      // The cloud is drawn twice: a slightly fatter white silhouette, then the
      // red on top. That leaves one clean rim around the whole cluster.
      // Stroking each circle instead would draw the seams where they overlap,
      // and the cloud would come out looking like three bubbles.
      const O = 0.13, RIM = "#f2efe6";
      els.push(<circle key={k++} cx={(x+0.35)*s} cy={y*s} r={(0.46+O)*s} fill={RIM}/>);
      els.push(<circle key={k++} cx={(x+1.05)*s} cy={(y-0.18)*s} r={(0.56+O)*s} fill={RIM}/>);
      els.push(<circle key={k++} cx={(x+1.75)*s} cy={y*s} r={(0.44+O)*s} fill={RIM}/>);
      R(x+0.3-O, y-O, 1.8+O*2, 0.52+O*2, RIM, 0.22);
      els.push(<circle key={k++} cx={(x+0.35)*s} cy={y*s} r={0.46*s} fill="#c7342a"/>);
      els.push(<circle key={k++} cx={(x+1.05)*s} cy={(y-0.18)*s} r={0.56*s} fill="#c7342a"/>);
      els.push(<circle key={k++} cx={(x+1.75)*s} cy={y*s} r={0.44*s} fill="#c7342a"/>);
      R(x+0.3,y,1.8,0.52,"#c7342a",0.22);
      els.push(<circle key={k++} cx={(x+1.0)*s} cy={(y-0.3)*s} r={0.3*s} fill="#e8604a"/>);
    });
  }
  // ── KAGE — long white haori with red trim over dark robes ─────────────────
  if (robe) {
    R(8.6,10.6,6.8,6.0,"#39405e",0.6);          // dark under-robe
    R(7.3,10.2,9.4,9.5,"#f6f3ea",0.9);          // long white haori
    R(7.3,10.2,9.4,0.85,"#c9c3b4",0.4);         // shoulder line
    R(10.7,10.5,2.6,9.2,"#39405e",0.3);         // the open front, robe showing through
    R(10.7,10.5,2.6,0.9,"#b3281f",0.3);         // collar
    // flame tongues licking up the hem
    R(7.3,18.3,9.4,1.4,"#b3281f",0.3);
    [7.8,9.4,11.0,12.6,14.2,15.6].forEach(x=> R(x,17.5,1.0,1.0,"#b3281f",0.3));
    [8.6,10.2,11.8,13.4,15.0].forEach(x=> R(x,17.9,0.8,0.7,"#d8452f",0.3));
  }
  // ── SAGE MODE — long red haori over the charcoal jumpsuit ────────────────
  // Nearly closed: a narrow strip of jumpsuit and orange trousers runs down
  // the middle. The hem is a dark band with flames licking upward into the
  // red, which is the way round they run in the reference.
  if (sagemd) {
    const H = "#c0392b", HL = "#d4503a", DK = "#3c3f2c";
    R(7.3,10.0,9.4,9.6,H,0.9);                          // the coat, Akatsuki's width
    R(7.3,10.0,9.4,1.0,HL,0.45);                        // light across the shoulders
    R(7.3,10.0,9.4,0.5,"#8d241c",0.25);                 // collar edge
    // Dark hem, with flame tongues reaching up out of it.
    R(7.3,17.8,9.4,1.8,DK,0.3);
    [7.3,8.7,10.1,13.1,14.5,15.9].forEach(fx=> els.push(
      <path key={k++} fill={DK}
        d={`M ${fx*s} ${18.0*s} Q ${(fx+0.37)*s} ${15.9*s} ${(fx+0.75)*s} ${18.0*s} Z`}/>));
    // The opening, drawn after the hem so it runs unbroken from collar down.
    R(11.35,10.3,1.3,5.5,"#383d45",0.2);                // jumpsuit
    R(11.72,10.5,0.56,5.1,"#575d66",0.18);              // its zip
    R(11.35,15.6,1.3,4.0,SAGE_ORANGE,0.2);              // trousers below it
    // Belt at the scroll's own height, lining up with its two ends — this is
    // what the sash runs down into, so the strap reads as holding something.
    R(7.3,13.9,9.4,1.1,"#2b2f3a",0.3);
    R(7.3,13.9,9.4,0.3,"#3e4453",0.2);
    R(11.62,13.95,0.76,1.0,"#8c929e",0.22);             // buckle
  }

  // ── SAGE OF SIX PATHS — white high-collar robe, six magatama, ringed staff ─  // ── SAGE OF SIX PATHS — white high-collar robe, six magatama, ringed staff ─  // ── SAGE OF SIX PATHS — white high-collar robe, six magatama, ringed staff ─  // ── SAGE OF SIX PATHS — white high-collar robe, six magatama, ringed staff ─
  if (sage) {
    const SW = "#f2f1ec", SG = "#d6d5cf", SD = "#b9b8b2", SI = "#131317";
    // The robe flares toward the floor, so it's built from two blocks rather
    // than one slab — narrow through the chest, wide at the hem.
    R(7.6,9.8,8.8,5.6,SW,0.8);
    R(6.5,15.0,11.0,5.2,SW,0.9);
    R(6.5,19.6,11.0,0.6,SD,0.3);                 // hem
    R(11.5,10.6,1.0,9.6,SG,0.2);                 // centre seam
    R(8.2,15.2,0.6,4.6,SG,0.2);                  // fold shadows in the skirt
    R(15.2,15.2,0.6,4.6,SG,0.2);
    // Shakujo — a black staff with a ring and hanging hoops at the foot.
    R(17.9,4.8,0.5,12.4,SI,0.2);
    els.push(<circle key={k++} cx={18.15*s} cy={18.1*s} r={1.15*s}
      fill="none" stroke={SI} strokeWidth={0.36*s}/>);
    [-0.78,0,0.78].forEach(dx=> els.push(
      <ellipse key={k++} cx={(18.15+dx)*s} cy={19.6*s} rx={0.36*s} ry={0.72*s}
        fill="none" stroke={SI} strokeWidth={0.22*s}/>));
  }
  const armColor = sage ? "#f7e7b8" : robe ? "#f4f1e8" : sagemd ? "#c0392b"
                 : cloak ? "#15131b"
                 : anbu ? skin : vest ? "#24402f" : (level>=0 ? shirt : skin);
  R(7.6,11.2,1.3,4.0,armColor,0.6);
  R(15.1,11.2,1.3,4.0,armColor,0.6);
  if (sagemd) {
    // Flush with the coat, not proud of it: sleeves that stuck out past the
    // edge made him noticeably boxier than every other rank.
    [7.3, 14.9].forEach(px=>{
      R(px,10.0,1.8,3.8,"#c0392b",0.75);                // elbow-length sleeve
      R(px,10.0,1.8,0.8,"#d4503a",0.4);
    });
    [7.4, 15.4].forEach(px=>{
      R(px,13.6,1.2,2.0,"#474d57",0.5);                 // undersuit forearm
      R(px,15.3,1.2,1.3,skin,0.6);                      // bare hand
    });
    // The sash runs from the shoulder down into the belt, where the scroll is
    // slung — before, it carried on past it and connected to nothing.
    els.push(<path key={k++} fill="#9c8b63"
      d={`M ${13.9*s} ${10.0*s} L ${15.0*s} ${10.0*s} L ${11.0*s} ${14.5*s}
          L ${9.9*s} ${14.5*s} Z`}/>);
    els.push(<path key={k++} fill="#7d6e49"
      d={`M ${14.72*s} ${10.0*s} L ${15.0*s} ${10.0*s} L ${11.0*s} ${14.5*s}
          L ${10.73*s} ${14.5*s} Z`}/>);
  } else if (sage) {
    R(6.7,10.9,2.5,5.8,"#f2f1ec",0.7);                    // wide sage sleeves
    R(14.8,10.9,2.5,5.8,"#f2f1ec",0.7);
    R(6.9,16.0,2.1,0.75,"#131317",0.3);                   // black lining inside the cuffs
    R(15.0,16.0,2.1,0.75,"#131317",0.3);
    // ── SIX MAGATAMA ────────────────────────────────────────────────────────
    // Each comma curls tightly around ITS OWN centre, which is what makes it
    // read as a 9; only its position and rotation follow the big arc. Curling
    // the tails along the arc instead flattened them into dashes.
    // Drawn after the sleeves so the arc can run the full width of the robe —
    // the outer two sit up on the shoulders, as they should.
    // Each one is turned by its own place on the arc, so the row splays along
    // the curve the way a strung necklace does.
    [150,126,102,78,54,30].forEach((deg,i)=>{
      const th = deg*Math.PI/180;
      magatamaEls(`mg${i}`,
        (12 + Math.cos(th)*4.9)*s, (9.0 + Math.sin(th)*4.9)*s,
        0.95*s, deg, "#131317", 1).forEach(e=>els.push(e));
    });
  } else if (has("gloves",2)) {
    R(7.5,14.4,1.5,1.5,"#20252e",0.5);
    R(15.0,14.4,1.5,1.5,"#20252e",0.5);
    R(7.6,14.6,1.3,0.4,"#39404e",0.2);
    R(15.1,14.6,1.3,0.4,"#39404e",0.2);
    // The sash is the Jonin's alone, in the same green as the flak vest it
    // sits over — it used to be blue, which belonged to no other tier.
    if (level === 2) R(8.4,15.6,7.2,0.8,"#1f3b2e",0.3);
  } else {
    R(7.6,14.9,1.3,1.2,skin,0.6);
    R(15.1,14.9,1.3,1.2,skin,0.6);
  }

  R(8.2,3.8,7.6,7.2,skin,1.6);
  R(8.2,10.0,7.6,1.0,shade(skin,-18),0.8);
  const helm = false;   // retired: the great helm
  const hs = cz.hairstyle || "classic";
  if (!helm && hs !== "bald") {
    if (hs === "classic") {
      R(8.0,2.9,8.0,2.2,hair,1.0);
      R(8.0,4.6,1.3,1.9,hair,0.5);
      R(14.7,4.6,1.3,1.9,hair,0.5);
      R(11.2,4.8,1.6,0.9,hair,0.4);
    } else if (hs === "long") {
      R(8.0,2.9,8.0,2.2,hair,1.0);
      R(7.7,4.4,1.6,6.8,hair,0.8);
      R(14.7,4.4,1.6,6.8,hair,0.8);
      R(11.2,4.8,1.6,0.9,hair,0.4);
    } else if (hs === "fro") {
      R(7.2,1.2,9.6,5.2,hair,2.6);
      R(7.0,3.4,1.6,2.6,hair,1.0);
      R(15.4,3.4,1.6,2.6,hair,1.0);
    } else if (hs === "braids") {
      R(8.0,2.9,8.0,2.2,hair,1.0);
      R(7.8,4.4,1.2,6.4,hair,0.6);
      R(15.0,4.4,1.2,6.4,hair,0.6);
      R(7.8,7.2,1.2,0.7,"#caa05a",0.3);
      R(15.0,7.2,1.2,0.7,"#caa05a",0.3);
      R(7.8,9.4,1.2,0.7,"#caa05a",0.3);
      R(15.0,9.4,1.2,0.7,"#caa05a",0.3);
    } else if (hs === "buzz") {
      R(8.2,3.2,7.6,1.3,hair,0.9);
    }
  }
  // Each eye is set on its own, so a dojutsu can sit in one and not the other.
  const cosEye = (v) => (v && eyeById(v)) ? v : null;
  const wornL = anbuMask ? null : cosEye(cosmetics && cosmetics.eyeL);
  const wornR = anbuMask ? null : cosEye(cosmetics && cosmetics.eyeR);
  // The face is centred on x=12, and every piece of the eye is mirrored about
  // it: whites at 10.55 and 13.45, pupils dead centre inside them. The old
  // values drifted right by about a tenth of a unit, and the pupil drifted
  // further than its own white, which read as him glancing off to one side.
  // sclera
  R(9.85,6.8,1.4,1.8,"#ffffff",0.7);
  R(12.75,6.8,1.4,1.8,"#ffffff",0.7);
  // the dojutsu is the iris, sitting inside the eye rather than replacing it
  if (wornL) drawEye(els, wornL, 10.55*s, 7.78*s, 0.62*s, () => k++, true);
  else       R(10.15,7.4,0.8,1.0,"#1c1410",0.4);
  if (wornR) drawEye(els, wornR, 13.45*s, 7.78*s, 0.62*s, () => k++, true);
  else       R(13.05,7.4,0.8,1.0,"#1c1410",0.4);
  // eyelids: a hood of skin across the top of each eye, with a lash line under it
  R(9.77,6.72,1.56,0.62,shade(skin,-6),0.34);
  R(12.67,6.72,1.56,0.62,shade(skin,-6),0.34);
  R(9.81,7.26,1.48,0.17,shade(skin,-62),0.06);
  R(12.71,7.26,1.48,0.17,shade(skin,-62),0.06);
  R(11.15,9.4,1.7,0.55,shade(skin,-55),0.3);

  // ── ANBU PORCELAIN MASK — animal face, hair left showing above it ─────────
  if (anbuMask) {
    R(8.4,4.3,7.2,5.9,"#f3ede1",1.9);                 // face plate
    R(8.4,4.3,7.2,0.7,"#fffdf6",1.1);                 // sheen
    R(8.4,9.3,7.2,0.9,"#ded5c4",1.0);                 // jaw shadow
    R(11.1,7.3,1.8,1.5,"#e7dfd0",0.7);                // muzzle
    R(11.5,7.6,1.0,0.5,"#2b2520",0.25);               // nose
    R(10.9,9.0,2.2,0.3,"#bdb3a1",0.15);               // mouth line
    els.push(<circle key={k++} cx={10.35*s} cy={6.5*s} r={0.66*s} fill="#1a1620"/>);
    els.push(<circle key={k++} cx={13.65*s} cy={6.5*s} r={0.66*s} fill="#1a1620"/>);
    els.push(<circle key={k++} cx={10.2*s}  cy={6.3*s} r={0.2*s}  fill="#ffffff"/>);
    els.push(<circle key={k++} cx={13.5*s}  cy={6.3*s} r={0.2*s}  fill="#ffffff"/>);
    R(9.0,5.2,2.6,0.5,"#c0392b",0.22);                // red sweeps over the brows
    R(8.7,5.6,0.9,0.5,"#c0392b",0.22);
    R(12.4,5.2,2.6,0.5,"#c0392b",0.22);
    R(14.4,5.6,0.9,0.5,"#c0392b",0.22);
    R(9.1,8.0,1.5,0.45,"#c0392b",0.2);                // cheek marks
    R(13.4,8.0,1.5,0.45,"#c0392b",0.2);
  }
  // ── VILLAGE HEADBAND ───────────────────────────────────────────────────────
  if (has("headband",0) && !robe && !sage) {
    R(7.9,4.6,8.2,1.7,"#15181f",0.4);
    R(10.2,4.7,3.6,1.5,"#9aa6b4",0.35);
    R(10.2,4.7,3.6,0.4,"#c3ccd8",0.2);
    R(11.7,5.1,0.6,0.7,"#4a5362",0.2);                  // leaf crest, centred on 12
    R(11.4,5.4,1.2,0.25,"#4a5362",0.1);
    R(15.6,5.0,0.9,3.2,"#15181f",0.3);
    R(16.2,5.6,0.7,2.6,"#1d2129",0.3);
  }
  // ── KAGE HAT ───────────────────────────────────────────────────────────────
  if (robe) {
    // wide triangular brim, peaked crown, rank plate on the front
    // Deep red crown with a pale panel down the front carrying the kanji for
    // fire — the Hokage's mark. The panel has to be wide enough to hold the
    // whole character or the outer strokes spill onto red and vanish.
    els.push(<path key={k++} d={`M ${12*s} ${0.6*s} L ${18.1*s} ${4.0*s} L ${5.9*s} ${4.0*s} Z`} fill="#a32a21"/>);
    els.push(<path key={k++} d={`M ${12*s} ${0.6*s} L ${18.1*s} ${4.0*s} L ${12*s} ${4.0*s} Z`} fill="#8d2119"/>);
    els.push(<path key={k++} fill="#f4f1e8"
      d={`M ${12*s} ${0.95*s} L ${15.35*s} ${3.9*s} L ${8.65*s} ${3.9*s} Z`}/>);
    els.push(<g key={k++} stroke="#b3281f" strokeWidth={0.32*s} strokeLinecap="round" fill="none">
      <path d={`M ${11.08*s} ${2.46*s} L ${10.72*s} ${3.02*s}`}/>
      <path d={`M ${12.92*s} ${2.46*s} L ${13.28*s} ${3.02*s}`}/>
      <path d={`M ${12.0*s} ${2.1*s} L ${11.2*s} ${3.56*s}`}/>
      <path d={`M ${12.1*s} ${2.72*s} L ${12.92*s} ${3.56*s}`}/>
    </g>);
    R(5.9,3.9,12.2,0.8,"#f0ece0",0.3);                  // pale brim edge
    R(7.6,4.5,8.8,0.9,"#2b2520",0.3);
  }
  // The Sage tier adds nothing at the head. A standing collar was tried twice
  // and read as panels floating beside his face both times — the robe, the
  // magatama and the orbs carry the look on their own.
  // ── TOOL POUCH + TANTO (Jonin onward) ─────────────────────────────────────
  if (level === 2) {                             // the tanto is the Jonin's alone
    const wc = weaponC ? weaponC.color : null;
    R(16.2,6.6,0.9,7.6, wc||"#dfe6ef",0.3);
    R(17.1,6.6,0.5,7.6, wc?shade(wc,30):"#aab6c4",0.3);
    R(15.8,14.1,2.6,0.8,"#1f2630",0.35);
    R(16.6,14.8,1.0,2.4,"#5a2f22",0.3);
    R(16.5,17.0,1.2,0.7,"#2b2f3a",0.3);
  }
  // Pet companion (hand-drawn, idle beside the champion)
  if (pet) {
    const petItem = SHOP.find(it=>it.id===pet);
    if (petItem && petItem.art) {
      drawPet(els, petItem.art, petItem.color, 19.2, 18.6, s*0.86, () => k++);
    }
  }

  return (
    <svg width={W*s} height={H*s} viewBox={`0 0 ${W*s} ${H*s}`}
      style={{display:"block", animation: idle ? "breathe 3.2s ease-in-out infinite" : "none"}}>
      <defs>
        <radialGradient id="auraGrad" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fde68a" stopOpacity="0.55"/>
          <stop offset="70%" stopColor="#fbbf24" stopOpacity="0.12"/>
          <stop offset="100%" stopColor="#fbbf24" stopOpacity="0"/>
        </radialGradient>
      </defs>
      {els}
    </svg>
  );
}

// ── HOLD-TO-COMPLETE BUTTON (chunky Not Boring style) ─────────────────────────
function HoldRing({ color="#ffffff", checkColor="#222", trackColor="rgba(255,255,255,0.35)", reps, target, onComplete, onShortTap, size=54, holdMs=650, icon=null, signs=0, taskId=null }) {
  // With seals the hold is longer and segmented; with none it is exactly the
  // hold it has always been, down to the millisecond.
  const seals = signs > 0 ? signSequence(taskId, signs) : null;
  const holdFor = seals ? signs * SIGN_HOLD_MS : holdMs;
  const [prog, setProg] = useState(0);
  const raf = useRef(null);
  const startT = useRef(0);
  const fired = useRef(false);
  const moved = useRef(false);      // finger travelled → this was a scroll, not a press
  const buzzed = useRef(false);     // haptic waits out the grace window
  const sealsDone = useRef(0);      // how many seals have locked in this press
  const startXY = useRef(null);
  const boxRef = useRef(null);
  const startBox = useRef(null);   // the ring's centre at press time
  const done = reps >= target;
  const isBonus = reps > target;
  const stroke = 5;
  const r = (size - stroke*2) / 2;
  const circ = 2 * Math.PI * r;
  const GRACE_MS = 110;   // nothing lights up or buzzes before this
  const SLOP_PX  = 11;    // travel past this and we hand the gesture to the scroller
  const TAP_MS   = 400;   // a release later than this is an abandoned hold, not a tap

  const stop = () => { cancelAnimationFrame(raf.current); setProg(0); };

  const begin = (e) => {
    // No preventDefault here — that's what used to kill the page scroll.
    e.stopPropagation();
    fired.current = false; moved.current = false; buzzed.current = false;
    sealsDone.current = 0;
    startXY.current = { x:e.clientX, y:e.clientY };
    // Where the ring is RIGHT NOW, while the element is certainly mounted.
    // By the time the hold completes the ref can be null — a re-render during
    // the 650ms press remounts the row and the closure below is left holding a
    // dead ref. That was silently handing the burst a null position, which is
    // why the completion particles have never appeared.
    try { const r0 = boxRef.current.getBoundingClientRect();
      startBox.current = { x: r0.left + r0.width/2, y: r0.top + r0.height/2 };
    } catch { startBox.current = { x: e.clientX, y: e.clientY }; }
    startT.current = performance.now();
    const tick = (t) => {
      if (moved.current) return;
      const el = t - startT.current;
      const p = Math.min(1, el / holdFor);
      if (el > GRACE_MS) {
        if (!buzzed.current) { buzzed.current = true; try { navigator.vibrate && navigator.vibrate(8); } catch {} }
        // One tick per seal as it locks in, so the sequence is felt as well as
        // seen. sealsDone is a ref so a tick cannot fire twice for one seal.
        if (seals) {
          const locked = Math.min(signs, Math.floor(p * signs));
          if (locked > sealsDone.current) {
            sealsDone.current = locked;
            try { navigator.vibrate && navigator.vibrate(18); } catch {}
          }
        }
        setProg(p);
      }
      if (p >= 1) {
        if (!fired.current) {
          fired.current = true;
          try { navigator.vibrate && navigator.vibrate([20,40,30]); } catch {}
          // Prefer where it is now; fall back to where it was when pressed.
          let cx2=null, cy2=null;
          try { const r2 = boxRef.current.getBoundingClientRect(); cx2 = r2.left + r2.width/2; cy2 = r2.top + r2.height/2; } catch {}
          if (cx2 == null && startBox.current) { cx2 = startBox.current.x; cy2 = startBox.current.y; }
          onComplete(cx2, cy2);
        }
        setTimeout(()=>setProg(0), 200);
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };

  // Any real travel means the user is scrolling past this ring — bail out silently.
  const move = (e) => {
    if (moved.current || fired.current || !startXY.current) return;
    const dx = e.clientX - startXY.current.x, dy = e.clientY - startXY.current.y;
    if (dx*dx + dy*dy > SLOP_PX*SLOP_PX) { moved.current = true; stop(); }
  };

  const end = (e) => {
    if (e) e.stopPropagation();
    cancelAnimationFrame(raf.current);
    const el = performance.now() - startT.current;
    const scrolled = moved.current;
    moved.current = false; startXY.current = null;
    if (!fired.current && !scrolled && el < TAP_MS && onShortTap) onShortTap();
    setProg(0);
  };

  // Finger left the ring, or the browser claimed the gesture for scrolling.
  const cancel = () => { moved.current = true; startXY.current = null; stop(); };

  const ringPct = prog > 0 ? prog : (done ? 1 : Math.min(1, reps/target));
  return (
    <div ref={boxRef}
      onPointerDown={begin} onPointerMove={move} onPointerUp={end}
      onPointerLeave={cancel} onPointerCancel={cancel}
      onContextMenu={e=>e.preventDefault()} onClick={e=>{e.stopPropagation();e.preventDefault();}}
      style={{ width:size, height:size, position:"relative", flexShrink:0, cursor:"pointer",
        touchAction:"pan-y", WebkitUserSelect:"none", userSelect:"none", WebkitTouchCallout:"none",
        transform: prog>0 ? "scale(1.08)" : "scale(1)", transition:"transform .15s" }}
    >
      <svg width={size} height={size}>
        <circle cx={size/2} cy={size/2} r={r} fill={done ? color : "rgba(0,0,0,0.18)"}
          stroke={trackColor} strokeWidth={stroke}/>
        {/* With seals the arc is cut into one segment per seal, so you can see
            how many are left rather than watching one unbroken sweep. */}
        {seals && !done && (
          <circle cx={size/2} cy={size/2} r={r} fill="none"
            stroke="rgba(255,255,255,0.14)" strokeWidth={stroke}
            strokeDasharray={`${(circ/signs) - 4} 4`}
            transform={`rotate(-90 ${size/2} ${size/2})`}/>
        )}
        <circle cx={size/2} cy={size/2} r={r} fill="none"
          stroke={color} strokeWidth={stroke} strokeLinecap={seals ? "butt" : "round"}
          strokeDasharray={seals && !done
            ? `${(circ/signs) - 4} 4`
            : circ}
          strokeDashoffset={seals && !done ? 0 : circ * (1 - ringPct)}
          transform={`rotate(-90 ${size/2} ${size/2})`}
          style={{ transition: prog>0 ? "none" : "stroke-dashoffset .3s ease",
            filter: prog>0||done ? `drop-shadow(0 0 7px ${color})` : "none",
            ...(seals && !done ? { clipPath:`inset(0 ${(1-ringPct)*100}% 0 0)` } : {}) }}/>
      </svg>
      <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center",
        justifyContent:"center", pointerEvents:"none" }}>
        {seals && prog > 0 && !done
          ? <span style={{ display:"flex", flexDirection:"column", alignItems:"center",
              lineHeight:1, gap:2 }}>
              <span style={{ fontSize: Math.max(7, size*0.15), fontWeight:900,
                letterSpacing:0.5, color:"#fff",
                textShadow:`0 0 7px ${color}` }}>
                {seals[Math.min(signs-1, Math.floor(prog * signs))]}
              </span>
              <span style={{ fontSize: Math.max(6.5, size*0.12), fontWeight:900,
                color:"rgba(255,255,255,0.75)" }}>
                {Math.min(signs, Math.floor(prog * signs) + 1)}/{signs}
              </span>
            </span>
        : done
          ? <span style={{ color:checkColor, fontSize:size*0.44, fontWeight:900 }}>✓</span>
          : icon
            ? <span style={{ display:"flex", flexDirection:"column", alignItems:"center", lineHeight:1 }}>
                {/* With a counter under it the emoji has to make room; on its
                    own it carries the circle, so it matches the weight of the
                    tick that replaces it once the mission is done. */}
                <span style={{ fontSize:size*(target > 1 ? 0.36 : 0.44),
                  filter:prog>0?`drop-shadow(0 0 6px ${color})`:"none" }}>{icon}</span>
                {target > 1 && <span style={{ color:"rgba(255,255,255,0.9)", fontSize:size*0.17, fontWeight:800, marginTop:size*0.04 }}>{reps}/{target}</span>}
              </span>
            : target > 1
              ? <span style={{ color:"rgba(255,255,255,0.9)", fontSize:size*0.26, fontWeight:800 }}>{reps}/{target}</span>
              : prog > 0
                ? <span style={{ color, fontSize:size*0.3 }}>●</span>
                : null
        }
      </div>
      {isBonus && (
        <div style={{ position:"absolute", top:-5, right:-5, background:"#ffb13d", color:"#3a2200",
          fontSize:9.5, fontWeight:900, padding:"1.5px 6px", borderRadius:9 }}>
          +{reps-target}
        </div>
      )}
    </div>
  );
}

// ── RADAR CHART (white-on-glass) ──────────────────────────────────────────────
function RadarChart({ categories, ghostCategories, accent }) {
  const sz=230, cx=115, cy=115, Rr=82;
  if (!categories || categories.length<3) return <div style={{color:FAINT,textAlign:"center",padding:"40px 0",fontSize:13}}>Add 3+ categories</div>;
  const n=categories.length;
  const ang=i=>(Math.PI*2*i/n)-Math.PI/2;
  const pt=(a,r)=>({x:cx+r*Math.cos(a),y:cy+r*Math.sin(a)});
  const polyPath=(cats)=>{
    const pts=cats.map((c,i)=>{const ratio=Math.max(0,Math.min(1,c.value/c.maxValue));return pt(ang(i),Rr*ratio);});
    return pts.map((p,i)=>`${i===0?"M":"L"}${p.x},${p.y}`).join(" ")+"Z";
  };
  return (
    <svg width={sz} height={sz} viewBox={`0 0 ${sz} ${sz}`} style={{overflow:"visible"}}>
      <defs>
        <radialGradient id="polyFill"><stop offset="0%" stopColor="#ffffff" stopOpacity="0.22"/><stop offset="100%" stopColor="#ffffff" stopOpacity="0.04"/></radialGradient>
      </defs>
      {[.25,.5,.75,1].map((lv,li)=>{
        const pts=Array.from({length:n},(_,i)=>pt(ang(i),Rr*lv));
        const d=pts.map((p,i)=>`${i===0?"M":"L"}${p.x},${p.y}`).join(" ")+"Z";
        return <path key={li} d={d} fill="none" stroke={li===3?"rgba(255,255,255,0.3)":"rgba(255,255,255,0.12)"} strokeWidth={li===3?1.4:0.8}/>;
      })}
      {Array.from({length:n},(_,i)=>{const o=pt(ang(i),Rr);return <line key={i} x1={cx} y1={cy} x2={o.x} y2={o.y} stroke="rgba(255,255,255,0.12)" strokeWidth="1"/>;})}
      {ghostCategories && ghostCategories.length>=3 && <path d={polyPath(ghostCategories)} fill="none" stroke={GOOD} strokeWidth="1.6" strokeDasharray="4,3" opacity="0.8"/>}
      <path d={polyPath(categories)} fill="url(#polyFill)" stroke="#ffffff" strokeWidth="2.5" strokeLinejoin="round" style={{filter:"drop-shadow(0 0 6px rgba(255,255,255,0.5))"}}/>
      {categories.map((c,i)=>{
        const ratio=Math.max(0,Math.min(1,c.value/c.maxValue));
        const dot=pt(ang(i),Rr*ratio);
        const lab=pt(ang(i),Rr+22);
        return (<g key={c.id}>
          <circle cx={dot.x} cy={dot.y} r="5" fill={c.color} stroke="#fff" strokeWidth="1.5"/>
          <text x={lab.x} y={lab.y-6} textAnchor="middle" fontSize="13" fill="#fff">{c.icon}</text>
          <text x={lab.x} y={lab.y+7} textAnchor="middle" fontSize="8" fill={DIM} fontWeight="800">{(c.name||"").slice(0,7).toUpperCase()}</text>
        </g>);
      })}
    </svg>
  );
}

// ── MONTH CALENDAR (glass) ────────────────────────────────────────────────────
// ── SCROLL-WHEEL TIME PICKER (hour · minute · AM/PM) ──────────────────────────
function TimeWheel({ value, onChange }) {
  // value = minutes from midnight
  const ROW = 38;                       // px per row
  const h24 = Math.floor(value/60), min = value%60;
  const ap = h24>=12 ? 1 : 0;           // 0=AM 1=PM
  let h12 = h24%12; if (h12===0) h12=12;
  const hours = Array.from({length:12},(_,i)=>i+1);     // 1..12
  const mins = Array.from({length:60},(_,i)=>i);        // 0..59
  const aps = ["AM","PM"];
  const hourRef = useRef(null), minRef = useRef(null), apRef = useRef(null);
  const settle = useRef({});

  const toMinutes = (hh, mm, a) => {
    let H = hh%12; if (a===1) H += 12;
    return H*60 + mm;
  };
  // initialize scroll positions once
  useEffect(()=>{
    if (hourRef.current) hourRef.current.scrollTop = (h12-1)*ROW;
    if (minRef.current) minRef.current.scrollTop = min*ROW;
    if (apRef.current) apRef.current.scrollTop = ap*ROW;
  }, []);
  const onScroll = (which, ref, list) => {
    clearTimeout(settle.current[which]);
    settle.current[which] = setTimeout(()=>{
      const idx = Math.max(0, Math.min(list.length-1, Math.round(ref.current.scrollTop / ROW)));
      ref.current.scrollTo({ top: idx*ROW, behavior:"smooth" });
      const curH = Math.round((hourRef.current?.scrollTop||0)/ROW)+1;
      const curM = Math.round((minRef.current?.scrollTop||0)/ROW);
      const curA = Math.round((apRef.current?.scrollTop||0)/ROW);
      onChange(toMinutes(
        which==="h"?idx+1:curH,
        which==="m"?idx:curM,
        which==="a"?idx:curA
      ));
    }, 120);
  };
  const col = (list, ref, which, fmt) => (
    <div ref={ref} onScroll={()=>onScroll(which,ref,list)}
      style={{height:ROW*3,overflowY:"scroll",scrollSnapType:"y mandatory",flex:1,
        WebkitOverflowScrolling:"touch",maskImage:"linear-gradient(180deg,transparent,#000 35%,#000 65%,transparent)",
        WebkitMaskImage:"linear-gradient(180deg,transparent,#000 35%,#000 65%,transparent)"}}>
      <div style={{height:ROW}}/>
      {list.map((v,i)=>(
        <div key={i} style={{height:ROW,scrollSnapAlign:"center",display:"flex",alignItems:"center",justifyContent:"center",
          fontSize:18,fontWeight:900,color:"#fff"}}>{fmt(v)}</div>
      ))}
      <div style={{height:ROW}}/>
    </div>
  );
  return (
    <div style={{position:"relative",display:"flex",gap:6,background:"rgba(0,0,0,0.28)",borderRadius:16,padding:"6px 10px"}}>
      {/* center selection band */}
      <div style={{position:"absolute",left:8,right:8,top:ROW+6,height:ROW,borderRadius:10,
        background:"rgba(255,255,255,0.10)",pointerEvents:"none"}}/>
      {col(hours, hourRef, "h", v=>v)}
      <div style={{display:"flex",alignItems:"center",fontSize:18,fontWeight:900,color:DIM}}>:</div>
      {col(mins, minRef, "m", v=>String(v).padStart(2,"0"))}
      {col(aps, apRef, "a", v=>v)}
    </div>
  );
}

function MonthCalendar({ task, color, viewYear, viewMonth, onPrev, onNext, onToggleDay }) {
  const first = new Date(viewYear, viewMonth, 1);
  const startDow = first.getDay();
  const daysInMonth = new Date(viewYear, viewMonth+1, 0).getDate();
  const todayK = dateKey();
  const cells = [];
  for (let i=0;i<startDow;i++) cells.push(null);
  for (let d=1; d<=daysInMonth; d++) {
    cells.push(`${viewYear}-${String(viewMonth+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`);
  }
  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
        <button onClick={onPrev} style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:12,color:"#fff",padding:"6px 16px",cursor:"pointer",fontSize:16,fontWeight:800}}>‹</button>
        <div style={{fontSize:13,fontWeight:800,color:TXT}}>{MONTHS[viewMonth]} {viewYear}</div>
        <button onClick={onNext} style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:12,color:"#fff",padding:"6px 16px",cursor:"pointer",fontSize:16,fontWeight:800}}>›</button>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4,marginBottom:4}}>
        {DAYS.map(d=>(<div key={d} style={{textAlign:"center",fontSize:8.5,color:FAINT,fontWeight:800}}>{d.toUpperCase().slice(0,2)}</div>))}
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4}}>
        {cells.map((dk,i)=>{
          if (!dk) return <div key={`e${i}`}/>;
          const isFuture = dk > todayK;
          const isToday = dk === todayK;
          const sched = isScheduledOn(task, dk);
          const done = isCompletedOn(task, dk);
          const partial = !done && getReps(task, dk) > 0;
          const dayNum = parseInt(dk.split("-")[2],10);
          return (
            <button key={dk}
              onClick={()=>{ if (!isFuture) onToggleDay(dk); }}
              style={{
                aspectRatio:"1", borderRadius:"50%", border: isToday ? `2px solid #fff` : "none",
                background: done ? color : partial ? `${color}55` : (task.frozen||{})[dk] ? "rgba(157,180,255,0.4)" : "rgba(255,255,255,0.07)",
                color: done ? "#fff" : sched ? DIM : FAINT,
                fontSize:10.5, fontWeight: done?900:600, cursor: isFuture?"default":"pointer",
                opacity: isFuture ? 0.3 : sched ? 1 : 0.5,
                display:"flex",alignItems:"center",justifyContent:"center",
                boxShadow: done ? `0 0 8px ${color}88` : "none", padding:0,
              }}>
              {dayNum}
            </button>
          );
        })}
      </div>
      <div style={{display:"flex",gap:14,marginTop:10,justifyContent:"center",fontSize:8.5,color:FAINT,fontWeight:700}}>
        <span><span style={{color}}>●</span> DONE</span>
        <span><span style={{color:`${color}88`}}>◐</span> PARTIAL</span>
        <span>○ MISSED</span>
      </div>
    </div>
  );
}

// ── SWITCH ────────────────────────────────────────────────────────────────────
function Switch({ on, onToggle, color=GOOD }) {
  return (
    <button onClick={onToggle} style={{
      width:50, height:30, borderRadius:15, border:"none", cursor:"pointer",
      background: on ? color : "rgba(255,255,255,0.18)", position:"relative", transition:"background .2s", flexShrink:0, padding:0,
    }}>
      <div style={{
        width:24, height:24, borderRadius:"50%", background:"#fff", position:"absolute", top:3,
        left: on ? 23 : 3, transition:"left .2s", boxShadow:"0 1px 4px #0006",
      }}/>
    </button>
  );
}

// ── WEEK PILLS (white-on-color, for colored mission cards) ──────────────────────
// ── HOW HEAVY A MISSION LOOKS ────────────────────────────────────────────────
// An S+ essential and a C-rank you tick for the sake of it used to be the same
// card in the same colour, with the rank shrunk to a 10px chip at the bottom
// corner — so the screen said nothing about what mattered. Everything visual
// that separates them is worked out here, once, so a new layout inherits the
// scale instead of inventing its own and drifting away from it.
function rankWeight(task) {
  // Clamping alone is not enough: Math.min(10, NaN) is NaN and Math.max(1, NaN)
  // is NaN too, so a single bad importance would turn every size and colour on
  // the card into NaN and the mission would render as a blank sliver.
  const raw = task && task.importance != null ? Number(task.importance) : 5;
  const imp = Number.isFinite(raw) ? Math.max(1, Math.min(10, raw)) : 5;
  const t = (imp - 1) / 9;                 // 0 at the bottom of the ladder, 1 at the top
  return {
    imp, t,
    // The rank's own colour, so the EDGE of a mission says what rank it is.
    // The fill still comes from its category, which is how they are grouped —
    // the rank rides the border and the glow instead of fighting the fill.
    hue:    diffColor(imp),
    pad:    Math.round(10 + t * 7),        // 10 .. 17
    radius: Math.round(15 + t * 9),        // 15 .. 24
    title:  +(13.2 + t * 4.3).toFixed(2),  // 13.2 .. 17.5
    // Weight comes from rank alone now. It used to also depend on whether a
    // mission was "essential", which no longer exists.
    border: +(1.0 + t * 1.6).toFixed(2),
    glow:   +(0.14 + t * 0.56).toFixed(3),
    ring:   Math.round(46 + t * 14),       // 46 .. 60
  };
}

// ── THE VILLAGE ─────────────────────────────────────────────────────────────
// An isometric village where every mission is a building. Streaks raise a
// building's level, neglect shows as disrepair, and clearing a mission from
// here is the same completion as clearing it from a list.
//
// The geometry is a 2:1 diamond grid, which is what makes a plane of tiles
// read as ground seen at an angle. Everything below is pure: it takes a tile,
// a level and a condition and returns SVG, so it can be tested without a DOM.
// Isometric village renderer, prototyped standalone so the art can be got
// right before any of it is wired into the app.
//
// Screen position of a tile. The 2:1 diamond is the classic isometric ratio —
// it is what makes a grid read as ground seen at an angle rather than a table.
const TW = 64, TH = 32;
const sx = (c, r) => (c - r) * (TW / 2);
const sy = (c, r) => (c + r) * (TH / 2);

// A diamond, as an SVG path, centred on the tile's top-left anchor.
function tilePath(c, r) {
  const x = sx(c, r), y = sy(c, r);
  return `M ${x} ${y + TH/2} L ${x + TW/2} ${y} L ${x + TW} ${y + TH/2} L ${x + TW/2} ${y + TH} Z`;
}

// ── colour helpers ─────────────────────────────────────────────────────────
function isoShade(hex, pct) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = pct / 100;
  r = Math.round(f < 0 ? r * (1 + f) : r + (255 - r) * f);
  g = Math.round(f < 0 ? g * (1 + f) : g + (255 - g) * f);
  b = Math.round(f < 0 ? b * (1 + f) : b + (255 - b) * f);
  return "#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
}

// ── a building ─────────────────────────────────────────────────────────────
// Drawn as a box standing on its tile: a top face (diamond) and two side faces
// (parallelograms). The left face is darker than the right so the whole village
// is lit from one direction and the boxes read as solid.
// `lift` raises the whole box off the ground, which is how a storey SITS ON
// the one below it. Growing `h` instead draws every storey from the ground up,
// and with a growing inset that produces a stepped ziggurat rather than a tower.
function box(c, r, { w = 1, d = 1, h = 26, color = "#8a6a44", roof = null, inset = 6, lift = 0 }) {
  // The footprint's four ground corners, in screen space.
  const x0 = sx(c, r) + TW/2, y0 = sy(c, r) + TH/2;              // north corner
  const ex = (TW/2) * w, ey = (TH/2) * w;                         // east edge
  const gx = -(TW/2) * d, gy = (TH/2) * d;                        // south edge
  const N = [x0, y0];
  const E = [x0 + ex, y0 + ey];
  const S = [x0 + ex + gx, y0 + ey + gy];
  const W = [x0 + gx, y0 + gy];
  // Pull the walls in from the tile edge so buildings do not touch.
  const k = inset / TW;
  const lerp = (a, b, t) => [a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t];
  const cen = [(N[0]+S[0])/2, (N[1]+S[1])/2];
  const n = lerp(N, cen, k), e = lerp(E, cen, k), s = lerp(S, cen, k), w2 = lerp(W, cen, k);
  // the box's own floor and ceiling, both raised by `lift`
  const dn = (p) => [p[0], p[1] - lift];
  const up = (p) => [p[0], p[1] - lift - h];
  const P = (pts) => pts.map(p=>p.join(",")).join(" ");
  const parts = [];
  // left wall (facing south-west), right wall (facing south-east), then the top
  parts.push(`<polygon points="${P([dn(w2), dn(s), up(s), up(w2)])}" fill="${isoShade(color,-34)}"/>`);
  parts.push(`<polygon points="${P([dn(s), dn(e), up(e), up(s)])}" fill="${isoShade(color,-14)}"/>`);
  parts.push(`<polygon points="${P([up(n), up(e), up(s), up(w2)])}" fill="${roof || isoShade(color, 16)}"/>`);
  // `ceil` is where the next storey starts: this box's lift plus its height.
  return { svg: parts.join(""), top: { n: up(n), e: up(e), s: up(s), w: up(w2) },
           h, ceil: lift + h };
}

// A pitched roof sitting on top of a box: a ridge running north-east.
function roofPitch(top, { rise = 14, color = "#8d3b2f" }) {
  const { n, e, s, w } = top;
  const midNE = [(n[0]+e[0])/2, (n[1]+e[1])/2 - rise];
  const midSW = [(s[0]+w[0])/2, (s[1]+w[1])/2 - rise];
  const P = (pts) => pts.map(p=>p.join(",")).join(" ");
  return `<polygon points="${P([w, n, midNE, midSW])}" fill="${isoShade(color,-20)}"/>`
       + `<polygon points="${P([n, e, midSW, midNE])}" fill="${color}"/>`
       + `<polygon points="${P([e, s, midSW])}" fill="${isoShade(color,-34)}"/>`
       + `<polygon points="${P([s, w, midSW])}" fill="${isoShade(color,-44)}"/>`;
}

function shadow(c, r, w = 1, d = 1) {
  const x0 = sx(c, r) + TW/2, y0 = sy(c, r) + TH/2;
  const pts = [[x0, y0], [x0 + (TW/2)*w, y0 + (TH/2)*w],
               [x0 + (TW/2)*w - (TW/2)*d, y0 + (TH/2)*w + (TH/2)*d],
               [x0 - (TW/2)*d, y0 + (TH/2)*d]];
  return `<polygon points="${pts.map(p=>p.join(",")).join(" ")}" fill="rgba(0,0,0,0.26)"/>`;
}


const P = (pts) => pts.map(p=>p.join(",")).join(" ");

// The Will of Fire mark, drawn so it needs no font anywhere.
function flame(cx, cy, h, color) {
  const w = h * 0.62;
  return `<path d="M ${cx} ${cy - h*0.52}`
    + ` C ${cx + w*0.52} ${cy - h*0.12}, ${cx + w*0.40} ${cy + h*0.34}, ${cx} ${cy + h*0.5}`
    + ` C ${cx - w*0.40} ${cy + h*0.34}, ${cx - w*0.52} ${cy - h*0.12}, ${cx} ${cy - h*0.52} Z"`
    + ` fill="${color}"/>`
    + `<path d="M ${cx} ${cy - h*0.08}`
    + ` C ${cx + w*0.26} ${cy + h*0.12}, ${cx + w*0.20} ${cy + h*0.34}, ${cx} ${cy + h*0.44}`
    + ` C ${cx - w*0.20} ${cy + h*0.34}, ${cx - w*0.26} ${cy + h*0.12}, ${cx} ${cy - h*0.08} Z"`
    + ` fill="${isoShade(color, 42)}"/>`;
}

// ── BUILDING RECIPES ───────────────────────────────────────────────────────
// Each takes its tile, a level 1-5 and a condition 0-1 (1 = kept up, 0 = let go)
// and returns SVG. Level changes the SHAPE — storeys, a tower, a banner — not
// just the colour, because a recolour does not feel like an upgrade.

// The screen centre of a w x d footprint. Anchoring an overlay to the tile's
// corner instead put every label off to one side and made it look like it
// belonged to the building next door.
function centre(c, r, w = 1, d = 1) {
  const nx = sx(c, r) + TW/2, ny = sy(c, r) + TH/2;
  return [ nx + (TW/2) * (w - d) / 2, ny + (TH/2) * (w + d) / 2 ];
}
// ── SHAPE PRIMITIVES ───────────────────────────────────────────────────────
// The first set of buildings was all one form — a box with a pitched roof —
// in twenty colours, which is exactly why none of them could be told apart.
// Clash buildings are legible because their SILHOUETTES differ: a mine is a
// hole in the ground, a barracks is tents, a storehouse is an open tub you
// can see the contents of. These are the forms needed to say that.
// Shape primitives beyond "box with a pitched roof".
//
// Everything in the first pass was that one form in twenty colours, which is
// exactly why none of them could be told apart. Clash buildings are legible
// because their SILHOUETTES differ: a mine is a hole in the ground, a barracks
// is tents, a storage is an open tub you can see the contents of. These are the
// forms needed to say that.



// ── a cylinder: silos, basins, towers with round bodies ────────────────────
function cyl(cx, cy, rx, h, color, { ry = null, top = null, rim = 0 } = {}) {
  const r2 = ry == null ? rx * 0.5 : ry;
  return `<path d="M ${cx-rx} ${cy} L ${cx-rx} ${cy-h} A ${rx} ${r2} 0 0 1 ${cx+rx} ${cy-h}`
       + ` L ${cx+rx} ${cy} A ${rx} ${r2} 0 0 1 ${cx-rx} ${cy} Z" fill="${isoShade(color,-22)}"/>`
       + `<path d="M ${cx-rx} ${cy-h} A ${rx} ${r2} 0 0 0 ${cx+rx} ${cy-h} L ${cx+rx} ${cy}`
       + ` A ${rx} ${r2} 0 0 1 ${cx-rx} ${cy} Z" fill="${color}" opacity="0"/>`
       + `<ellipse cx="${cx}" cy="${cy-h}" rx="${rx}" ry="${r2}" fill="${top || isoShade(color,16)}"/>`
       + (rim ? `<ellipse cx="${cx}" cy="${cy-h}" rx="${rx}" ry="${r2}" fill="none"
            stroke="${isoShade(color,-34)}" stroke-width="${rim}"/>` : "");
}

// ── an open-topped tub, with its contents visible ──────────────────────────
// This is the one that makes a storehouse read as a storehouse: you can see how
// full it is, and "how full" is the level.
function tub(cx, cy, rx, h, color, fill01, fillColor) {
  const r2 = rx * 0.5;
  let s = `<path d="M ${cx-rx} ${cy} L ${cx-rx} ${cy-h} A ${rx} ${r2} 0 0 0 ${cx+rx} ${cy-h}`
        + ` L ${cx+rx} ${cy} A ${rx} ${r2} 0 0 1 ${cx-rx} ${cy} Z" fill="${isoShade(color,-26)}"/>`;
  // the inside of the far wall
  s += `<ellipse cx="${cx}" cy="${cy-h}" rx="${rx}" ry="${r2}" fill="${isoShade(color,-48)}"/>`;
  const f = Math.max(0, Math.min(1, fillColor ? fill01 : 0));
  if (f > 0.02) {
    const fy = cy - h * (0.12 + f * 0.8);
    s += `<ellipse cx="${cx}" cy="${fy}" rx="${rx*0.86}" ry="${r2*0.86}" fill="${fillColor}"/>`;
    s += `<ellipse cx="${cx}" cy="${fy-1}" rx="${rx*0.52}" ry="${r2*0.5}" fill="${isoShade(fillColor,24)}"/>`;
  }
  // the near rim, drawn over the contents so it reads as a container
  s += `<path d="M ${cx-rx} ${cy-h} A ${rx} ${r2} 0 0 0 ${cx+rx} ${cy-h}" fill="none"
        stroke="${isoShade(color,10)}" stroke-width="3.2" stroke-linecap="round"/>`;
  return s;
}

// ── a tent: barracks, camps ────────────────────────────────────────────────
function tent(cx, cy, w, h, color) {
  return `<path d="M ${cx} ${cy-h} L ${cx+w} ${cy+w*0.5} L ${cx} ${cy+w} Z" fill="${isoShade(color,-16)}"/>`
       + `<path d="M ${cx} ${cy-h} L ${cx-w} ${cy+w*0.5} L ${cx} ${cy+w} Z" fill="${isoShade(color,-38)}"/>`
       + `<path d="M ${cx} ${cy-h} L ${cx-w*0.30} ${cy+w*0.72} L ${cx} ${cy+w*0.88}`
       + ` L ${cx+w*0.30} ${cy+w*0.72} Z" fill="rgba(0,0,0,0.45)"/>`;
}

// ── a tiered pagoda roof: the tower, the dojo, anything ceremonial ─────────
function pagoda(cx, cy, w, tiers, color, step) {
  let s = "", y = cy, ww = w;
  for (let i = 0; i < tiers; i++) {
    const r2 = ww * 0.5;
    // the eaves: a wide flat diamond with a lifted edge
    s += `<path d="M ${cx} ${y-r2*0.9} L ${cx+ww} ${y} L ${cx} ${y+r2*0.9} L ${cx-ww} ${y} Z"
          fill="${isoShade(color, i%2 ? -6 : 4)}"/>`;
    s += `<path d="M ${cx} ${y+r2*0.9} L ${cx+ww} ${y} L ${cx+ww*0.98} ${y+2.6} L ${cx} ${y+r2*0.9+2.6} Z"
          fill="${isoShade(color,-30)}"/>`;
    s += `<path d="M ${cx} ${y+r2*0.9} L ${cx-ww} ${y} L ${cx-ww*0.98} ${y+2.6} L ${cx} ${y+r2*0.9+2.6} Z"
          fill="${isoShade(color,-42)}"/>`;
    y -= step; ww *= 0.74;
  }
  return s;
}

// ── a pit: dug ground, for the mine ────────────────────────────────────────
function pit(c, r, w, d, color) {
  let s = "";
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) {
    s += `<path d="${tilePath(c+i, r+j)}" fill="${isoShade(color,-30)}"
          stroke="${isoShade(color,-44)}" stroke-width="0.6"/>`;
  }
  const [cx, cy] = centre(c, r, w, d);
  const rx = (w + d) * (TW/2) / 2 * 0.62;
  s += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${rx*0.5}" fill="${isoShade(color,-56)}"/>`;
  s += `<ellipse cx="${cx}" cy="${cy+1.5}" rx="${rx*0.62}" ry="${rx*0.31}" fill="#1b1611"/>`;
  return s;
}

// ── a fence or low wall around a footprint ─────────────────────────────────
function fence(c, r, w, d, color, h) {
  const n = [sx(c,r)+TW/2, sy(c,r)+TH/2];
  const E = [n[0]+(TW/2)*w, n[1]+(TH/2)*w];
  const S = [E[0]-(TW/2)*d, E[1]+(TH/2)*d];
  const W = [n[0]-(TW/2)*d, n[1]+(TH/2)*d];
  const up = (p)=>[p[0], p[1]-h];
  let s = "";
  // only the two near sides, so the inside stays visible
  s += `<polygon points="${P([W, S, up(S), up(W)])}" fill="${isoShade(color,-34)}"/>`;
  s += `<polygon points="${P([S, E, up(E), up(S)])}" fill="${isoShade(color,-14)}"/>`;
  return s;
}

// ── steam, smoke, sparks ───────────────────────────────────────────────────
function puffs(cx, cy, n, color, spread) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    s += `<ellipse cx="${cx + Math.sin(i*1.9) * spread}" cy="${cy - i*6.5}"
          rx="${5 - t*1.6}" ry="${3 - t}" fill="${color}" opacity="${0.30 - t*0.16}"/>`;
  }
  return s;
}

// ── a banner on a pole ─────────────────────────────────────────────────────
function banner(x, y, h, color) {
  return `<rect x="${x-1}" y="${y-h}" width="2.2" height="${h}" fill="#5c4a30"/>`
       + `<path d="M ${x+1} ${y-h} L ${x+12} ${y-h+3.5} L ${x+1} ${y-h+9} Z" fill="${color}"/>`;
}

// Every building redrawn so its SHAPE says what it does.
//
// The test for each one: cover the colour and you should still know which it is.


const VB = {};

// ── THE CENTRE: a tiered pagoda. Nothing else in the village is tiered. ────
VB.tower = (c, r, lv, cond) => {
  const red = cond > 0.5 ? "#d9534a" : "#9b5f58";
  const wall = cond > 0.5 ? "#efe4cd" : "#b9b2a4";
  const [cx, cy] = centre(c, r, 2, 2);
  let s = shadow(c, r, 2, 2);
  const b1 = box(c, r, { w:2, d:2, h:17, color:wall, roof:isoShade(wall,-12), inset:9 });
  s += b1.svg;
  s += pagoda(cx, cy - 17, (TW/2)*1.5, 1 + Math.min(3, Math.floor((lv-1)/1.3)), red, 11);
  if (lv >= 2) s += banner(cx + 26, cy - 10, 26, red);
  if (lv >= 3) {
    const ey = cy - 17 - 11 * (1 + Math.min(3, Math.floor((lv-1)/1.3)));
    s += `<circle cx="${cx}" cy="${ey}" r="8" fill="#f4ecd8" stroke="${isoShade(red,-30)}" stroke-width="1.6"/>`;
    s += `<path d="M ${cx} ${ey-5} C ${cx+4} ${ey-1}, ${cx+3} ${ey+3}, ${cx} ${ey+4.6}`
       + ` C ${cx-3} ${ey+3}, ${cx-4} ${ey-1}, ${cx} ${ey-5} Z" fill="${red}"/>`;
  }
  return s;
};

// ── A PIT WITH A HEADFRAME. The only hole in the ground. ──────────────────
VB.mine = (c, r, lv, cond) => {
  const rock = cond > 0.5 ? "#8a8176" : "#6f6a62";
  const ore  = cond > 0.5 ? "#e8c04a" : "#948a68";
  let s = pit(c, r, 1, 1, rock);
  const [cx, cy] = centre(c, r, 1, 1);
  const hh = 15 + lv * 4;
  // the A-frame over the shaft
  s += `<path d="M ${cx-13} ${cy+4} L ${cx} ${cy-hh} L ${cx+13} ${cy+4}" fill="none"
        stroke="${isoShade(rock,-40)}" stroke-width="3"/>`;
  s += `<path d="M ${cx-7} ${cy-hh*0.45} L ${cx+7} ${cy-hh*0.45}" stroke="${isoShade(rock,-40)}" stroke-width="2.2"/>`;
  s += `<circle cx="${cx}" cy="${cy-hh+2}" r="3.4" fill="${isoShade(rock,-50)}"/>`;
  s += `<path d="M ${cx} ${cy-hh+5} L ${cx} ${cy-6}" stroke="${isoShade(rock,-46)}" stroke-width="1.4"/>`;
  // ore carts, one per level
  for (let i = 0; i < Math.min(4, lv); i++) {
    const bx2 = cx + 11 + (i%2)*11, by = cy + 3 + Math.floor(i/2)*7;
    s += `<path d="M ${bx2-5} ${by} l 10 0 l -1.6 5 l -6.8 0 Z" fill="${isoShade(rock,-30)}"/>`;
    s += `<ellipse cx="${bx2}" cy="${by}" rx="4.6" ry="2.3" fill="${ore}"/>`;
  }
  return s;
};

// ── AN OPEN GRANARY. You can see how full it is; full IS the level. ───────
VB.storehouse = (c, r, lv, cond) => {
  const wood = cond > 0.5 ? "#a8884f" : "#847558";
  const grain = cond > 0.5 ? "#e8cf7a" : "#a39878";
  const [cx, cy] = centre(c, r, 2, 2);
  let s = shadow(c, r, 2, 2);
  s += tub(cx, cy, 30, 20 + lv, wood, lv / 5, grain);
  // staves down the outside, so it reads as built rather than moulded
  for (let i = -2; i <= 2; i++)
    s += `<rect x="${cx + i*11 - 1.2}" y="${cy - (20+lv) + Math.abs(i)*2.6}" width="2.4"
          height="${(20+lv) - Math.abs(i)*2.6}" fill="${isoShade(wood,-38)}" opacity="0.65"/>`;
  s += `<path d="M ${cx-30} ${cy-7} A 30 15 0 0 0 ${cx+30} ${cy-7}" fill="none"
        stroke="${isoShade(wood,-42)}" stroke-width="2.6"/>`;
  return s;
};

// ── TENTS. No walls, no roof — a camp. ────────────────────────────────────
VB.barracks = (c, r, lv, cond) => {
  const canvas = cond > 0.5 ? "#9aa37e" : "#7d8372";
  const [cx, cy] = centre(c, r, 2, 1);
  let s = shadow(c, r, 2, 1);
  const n = Math.min(4, 1 + Math.floor(lv * 0.8));
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n);
    s += tent(cx - 20 + i*15, cy - 2 + (i%2)*5, 10, 17, canvas);
  }
  if (lv >= 3) s += banner(cx + 22, cy + 2, 20, "#c2543f");
  return s;
};

// ── A TALL TOWER WITH SCROLL RACKS OUTSIDE. The only thin tall one. ──────
VB.library = (c, r, lv, cond) => {
  const stone = cond > 0.5 ? "#9b8fb0" : "#7e7889";
  const [cx, cy] = centre(c, r, 1, 2);
  let s = shadow(c, r, 1, 2);
  const hh = 22 + lv * 5;
  s += cyl(cx, cy + 6, 15, hh, stone, { rim: 2, top: isoShade(stone, 18) });
  // a dome, not a pitched roof
  s += `<path d="M ${cx-15} ${cy+6-hh} A 15 17 0 0 1 ${cx+15} ${cy+6-hh} Z"
        fill="${cond>0.5?"#5e4a7a":"#564f61"}"/>`;
  // scroll racks banded round the outside
  for (let b = 0; b < Math.min(4, lv); b++) {
    const by = cy + 2 - b*8;
    for (let i = -2; i <= 2; i++)
      s += `<rect x="${cx + i*5.4 - 1.7}" y="${by - 5}" width="3.4" height="7" rx="1.7"
            fill="${cond>0.5?"#f0e5c8":"#b9b2a0"}" stroke="${isoShade(stone,-40)}" stroke-width="0.5"/>`;
  }
  return s;
};

// ── A STONE BASIN OF GLOWING WATER. Round, low, lit. ─────────────────────
VB.spring = (c, r, lv, cond) => {
  const stone = cond > 0.5 ? "#9a958c" : "#7b766e";
  const water = cond > 0.5 ? "#49c6e8" : "#5c7f8a";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  s += cyl(cx, cy + 4, 19, 8, stone, { rim: 2.4 });
  s += `<ellipse cx="${cx}" cy="${cy-4}" rx="15" ry="7.5" fill="${water}"/>`;
  s += `<ellipse cx="${cx}" cy="${cy-5}" rx="9" ry="4.4" fill="${isoShade(water,30)}"/>`;
  // the spout, and chakra rising from it — more as it levels
  s += `<path d="M ${cx} ${cy-6} l 0 -${7+lv*2}" stroke="${isoShade(stone,-30)}" stroke-width="3"
        stroke-linecap="round"/>`;
  for (let i = 0; i < lv; i++)
    s += `<circle cx="${cx + Math.sin(i*2.1)*5}" cy="${cy - 13 - lv*2 - i*5}" r="${2.8 - i*0.3}"
          fill="${isoShade(water,40)}" opacity="${0.9 - i*0.13}"/>`;
  return s;
};

// ── AN OPEN-AIR POOL IN ROCKS. Wide, rimmed, steaming. ───────────────────
VB.onsen = (c, r, lv, cond) => {
  const rock = cond > 0.5 ? "#7d7368" : "#6a635a";
  const water = cond > 0.5 ? "#7fd4c8" : "#6f8f8a";
  const [cx, cy] = centre(c, r, 2, 1);
  let s = shadow(c, r, 2, 1);
  s += `<ellipse cx="${cx}" cy="${cy}" rx="30" ry="15" fill="${isoShade(rock,-18)}"/>`;
  s += `<ellipse cx="${cx}" cy="${cy-1}" rx="25" ry="12" fill="${water}"/>`;
  s += `<ellipse cx="${cx}" cy="${cy-2}" rx="15" ry="7" fill="${isoShade(water,20)}"/>`;
  // boulders round the rim
  for (let i = 0; i < 7; i++) {
    const a = i * (Math.PI*2/7) + 0.4;
    s += `<ellipse cx="${cx + Math.cos(a)*29}" cy="${cy + Math.sin(a)*14.5}"
          rx="${5.5 - (i%2)}" ry="${4 - (i%2)*0.8}" fill="${i%2?isoShade(rock,8):rock}"/>`;
  }
  s += puffs(cx - 9, cy - 10, 2 + lv, "#ffffff", 6);
  if (lv >= 4) {  // a bamboo screen once it is a proper bath house
    for (let i = 0; i < 5; i++)
      s += `<rect x="${cx - 30 + i*5}" y="${cy - 26}" width="2.4" height="15" rx="1.2" fill="#8a9a5a"/>`;
  }
  return s;
};

// ── A STREET STALL. Counter, stools, a steaming pot. ─────────────────────
VB.ramen = (c, r, lv, cond) => {
  const wood = cond > 0.5 ? "#b5884f" : "#8c7a5e";
  const cloth = cond > 0.5 ? "#c8603e" : "#8e6a5c";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  // counter
  s += `<path d="M ${cx-19} ${cy+2} l 38 0 l 0 -6 l -38 0 Z" fill="${isoShade(wood,-26)}"/>`;
  s += `<ellipse cx="${cx}" cy="${cy-4}" rx="19" ry="6" fill="${wood}"/>`;
  // posts and the noren across the top
  s += `<rect x="${cx-19}" y="${cy-26}" width="2.6" height="22" fill="${isoShade(wood,-34)}"/>`;
  s += `<rect x="${cx+17}" y="${cy-26}" width="2.6" height="22" fill="${isoShade(wood,-20)}"/>`;
  s += `<path d="M ${cx-20} ${cy-26} l 40 0 l 0 9 l -40 0 Z" fill="${cloth}"/>`;
  s += `<path d="M ${cx-20} ${cy-22.5} l 40 0 l 0 1.8 l -40 0 Z" fill="#f2e2c6"/>`;
  // stools, one per level
  for (let i = 0; i < Math.min(4, lv); i++)
    s += `<ellipse cx="${cx - 13 + i*9}" cy="${cy + 9}" rx="4" ry="2" fill="${isoShade(wood,-40)}"/>`;
  s += puffs(cx + 7, cy - 8, 3, "#ffffff", 3);
  return s;
};

// ── A HEXAGONAL HUT UNDER A FLOATING SEAL ARRAY. ─────────────────────────
VB.workshop = (c, r, lv, cond) => {
  const wall = cond > 0.5 ? "#6f5b7d" : "#625a68";
  const glow = cond > 0.5 ? "#c9a0ff" : "#8a8294";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  s += cyl(cx, cy + 3, 16, 14, wall, { rim: 2 });
  s += `<path d="M ${cx} ${cy-21} L ${cx+16} ${cy-11} L ${cx} ${cy-4} L ${cx-16} ${cy-11} Z"
        fill="${isoShade(wall,20)}"/>`;
  // the seal: concentric rings that multiply with level
  for (let i = 0; i < Math.max(1, lv); i++)
    s += `<ellipse cx="${cx}" cy="${cy - 26 - i*4}" rx="${12 - i*1.8}" ry="${6 - i*0.9}"
          fill="none" stroke="${glow}" stroke-width="1.5" opacity="${0.85 - i*0.13}"/>`;
  if (lv >= 4) s += `<circle cx="${cx}" cy="${cy-30}" r="3" fill="${glow}" opacity="0.7"/>`;
  return s;
};

// ── A WALLED COURTYARD. You see the wall first, the house inside second. ─
VB.compound = (c, r, lv, cond) => {
  const wall = cond > 0.5 ? "#9a8f7e" : "#7d766a";
  const roof = cond > 0.5 ? "#8d4a3e" : "#6e5a52";
  let s = shadow(c, r, 2, 2);
  s += fence(c, r, 2, 2, wall, 11);
  const inner = box(c, r, { w:2, d:2, h:9 + lv, color:"#c8b08a", inset:20 });
  s += inner.svg + roofPitch(inner.top, { rise: 9 + lv*0.8, color: roof });
  const [cx, cy] = centre(c, r, 2, 2);
  if (lv >= 3) {   // the clan fan over the gate
    s += `<path d="M ${cx} ${cy+16} l 7 -9 l -14 0 Z" fill="${cond>0.5?"#d8584a":"#8f6d66"}"/>`;
    s += `<path d="M ${cx} ${cy+16} l 7 -9 l -7 0 Z" fill="#f0e6d6"/>`;
  }
  return s;
};

// ── A WHITE DOME WITH A GREEN CROSS AND A TENT ANNEX. ────────────────────
VB.hospital = (c, r, lv, cond) => {
  const wall = cond > 0.5 ? "#e4e0d6" : "#aaa69e";
  const green = cond > 0.5 ? "#4fae82" : "#6f8a7c";
  const [cx, cy] = centre(c, r, 2, 1);
  let s = shadow(c, r, 2, 1);
  s += cyl(cx - 6, cy + 4, 21, 15 + lv, wall, { rim: 2 });
  s += `<path d="M ${cx-27} ${cy+4-15-lv} A 21 23 0 0 1 ${cx+15} ${cy+4-15-lv} Z" fill="${isoShade(wall,-14)}"/>`;
  const ty = cy + 4 - 15 - lv - 9;
  s += `<rect x="${cx-8.4}" y="${ty-6}" width="4.8" height="13" rx="1" fill="${green}"/>`;
  s += `<rect x="${cx-12.4}" y="${ty-1.8}" width="12.8" height="4.8" rx="1" fill="${green}"/>`;
  if (lv >= 2) s += tent(cx + 23, cy + 2, 9, 14, "#dcd6c8");
  return s;
};

// ── A WIDE LOW HALL WITH A SWEEPING ROOF AND POSTS OUT FRONT. ────────────
VB.dojo = (c, r, lv, cond) => {
  const wood = cond > 0.5 ? "#c09a62" : "#8e8068";
  const roof = cond > 0.5 ? "#3f5f7a" : "#525c66";
  const [cx, cy] = centre(c, r, 2, 2);
  let s = shadow(c, r, 2, 2);
  const b1 = box(c, r, { w:2, d:2, h:11, color:wood, inset:11 });
  s += b1.svg;
  // the roof is the signature: very wide eaves, low pitch
  s += pagoda(cx, cy - 11, (TW/2)*1.8, 1, roof, 0);
  s += `<path d="M ${cx} ${cy-11-(TW/2)*1.8*0.5*0.9-8} L ${cx+(TW/2)*1.3} ${cy-13}
        L ${cx} ${cy-6} L ${cx-(TW/2)*1.3} ${cy-13} Z" fill="${isoShade(roof,12)}"/>`;
  // the open front: a dark doorway you can see into
  s += `<path d="M ${cx-9} ${cy+3} l 18 0 l 0 -9 l -18 0 Z" fill="rgba(0,0,0,0.5)"/>`;
  // makiwara posts
  for (let i = 0; i < Math.min(3, lv); i++)
    s += `<rect x="${cx - 24 + i*8}" y="${cy + 8}" width="4" height="13" rx="2" fill="#6b5436"/>`;
  return s;
};

// ── TWO STOREYS WITH A BELL AND A FENCED YARD. ───────────────────────────
VB.academy = (c, r, lv, cond) => {
  const wall = cond > 0.5 ? "#d8c49a" : "#a89f8a";
  const roof = cond > 0.5 ? "#4a7a8c" : "#5a6a74";
  const [cx, cy] = centre(c, r, 2, 1);
  let s = shadow(c, r, 2, 1);
  const b1 = box(c, r, { w:2, d:1, h:13, color:wall, inset:8 });
  s += b1.svg + roofPitch(b1.top, { rise: 8, color: roof });
  if (lv >= 2) {   // a second storey, stepped back
    const b2 = box(c, r, { w:2, d:1, h:10, color:wall, inset:16, lift:13 });
    s += b2.svg + roofPitch(b2.top, { rise: 7, color: roof });
  }
  // the bell tower — the thing that says "school"
  const top = cy - (lv >= 2 ? 23 : 13);
  s += `<rect x="${cx-5}" y="${top-13}" width="10" height="13" fill="${isoShade(wall,-14)}"/>`;
  s += `<path d="M ${cx-8} ${top-13} l 16 0 l -8 -7 Z" fill="${isoShade(roof,-10)}"/>`;
  s += `<circle cx="${cx}" cy="${top-6}" r="2.8" fill="${cond>0.5?"#e8c04a":"#9a9183"}"/>`;
  // windows in a row: a schoolhouse look
  for (let i = -1; i <= 1; i++)
    s += `<rect x="${cx + i*10 - 3}" y="${cy-9}" width="6" height="6" rx="1" fill="rgba(0,0,0,0.42)"/>`;
  return s;
};

// ── A THIN TOWER ON LEGS WITH A LOOKOUT PLATFORM. ───────────────────────
VB.watchtower = (c, r, lv, cond) => {
  const wood = cond > 0.5 ? "#9a8c6e" : "#7b7363";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  const hh = 22 + lv * 5;
  // Four braced legs, not two thin ones — two legs and a flat top read as a
  // table, which is exactly what this looked like.
  for (const dx of [-11, -4, 4, 11]) {
    s += `<path d="M ${cx+dx} ${cy+4} L ${cx+dx*0.42} ${cy-hh+4}"
          stroke="${dx<0?isoShade(wood,-40):isoShade(wood,-26)}" stroke-width="${Math.abs(dx)>8?3.4:2.4}"/>`;
  }
  // cross-bracing, which is what makes a frame look like a frame
  for (let i = 1; i <= 2; i++) {
    const y = cy + 4 - (hh*i)/3;
    s += `<path d="M ${cx-11+(i*2)} ${y+4} L ${cx+11-(i*2)} ${y-3}"
          stroke="${isoShade(wood,-44)}" stroke-width="1.5"/>`;
    s += `<path d="M ${cx-11+(i*2)} ${y-3} L ${cx+11-(i*2)} ${y+4}"
          stroke="${isoShade(wood,-44)}" stroke-width="1.5"/>`;
  }
  // the platform, overhanging
  const py = cy - hh + 4;
  s += `<path d="M ${cx} ${py-8} L ${cx+17} ${py} L ${cx} ${py+8} L ${cx-17} ${py} Z" fill="${wood}"/>`;
  s += `<path d="M ${cx} ${py+8} L ${cx+17} ${py} L ${cx+17} ${py+3.5} L ${cx} ${py+11.5} Z"
        fill="${isoShade(wood,-28)}"/>`;
  s += `<path d="M ${cx} ${py+8} L ${cx-17} ${py} L ${cx-17} ${py+3.5} L ${cx} ${py+11.5} Z"
        fill="${isoShade(wood,-42)}"/>`;
  // a railing round the near edge — the detail that says "someone stands here"
  for (let i = 0; i <= 4; i++) {
    const t = i/4;
    s += `<rect x="${cx - 17 + t*17 - 0.9}" y="${py + t*8 - 7}" width="1.8" height="7"
          fill="${isoShade(wood,-20)}"/>`;
    s += `<rect x="${cx + t*17 - 0.9}" y="${py + 8 - t*8 - 7}" width="1.8" height="7"
          fill="${isoShade(wood,-20)}"/>`;
  }
  if (lv >= 2) {   // a roof on posts above the platform
    s += `<rect x="${cx-12}" y="${py-17}" width="2.2" height="10" fill="${isoShade(wood,-30)}"/>`;
    s += `<rect x="${cx+10}" y="${py-17}" width="2.2" height="10" fill="${isoShade(wood,-30)}"/>`;
    s += `<path d="M ${cx} ${py-24} L ${cx+15} ${py-15} L ${cx} ${py-8} L ${cx-15} ${py-15} Z"
          fill="${cond>0.5?"#4b6b4e":"#55604f"}"/>`;
  }
  if (lv >= 4) s += banner(cx + 15, py - 2, 16, "#c2543f");
  return s;
};

// ── A DARK MONOLITH ON A STEPPED PLINTH. ────────────────────────────────
VB.memorial = (c, r, lv, cond) => {
  const stone = cond > 0.5 ? "#8f9aa4" : "#6d737a";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  // plinth steps
  for (let i = 0; i < 2; i++) {
    const w = 20 - i*5;
    s += `<path d="M ${cx} ${cy+4-i*4-w*0.5} L ${cx+w} ${cy+4-i*4} L ${cx} ${cy+4-i*4+w*0.5}
          L ${cx-w} ${cy+4-i*4} Z" fill="${isoShade(stone,-20+i*8)}"/>`;
  }
  const hh = 16 + lv * 2;
  // the slab, leaning back
  s += `<path d="M ${cx-9} ${cy-2} L ${cx-6} ${cy-hh} L ${cx+6} ${cy-hh} L ${cx+9} ${cy-2} Z"
        fill="${stone}"/>`;
  s += `<path d="M ${cx+9} ${cy-2} L ${cx+6} ${cy-hh} L ${cx+9} ${cy-hh+1} L ${cx+12} ${cy-1} Z"
        fill="${isoShade(stone,-30)}"/>`;
  // engraved lines
  for (let i = 0; i < Math.min(4, lv+1); i++)
    s += `<rect x="${cx-4}" y="${cy-hh+5+i*4}" width="8" height="1.3" fill="${isoShade(stone,-42)}"/>`;
  return s;
};

// ── A TORII WITH A SHRINE BOX AND LANTERNS. ─────────────────────────────
VB.shrine = (c, r, lv, cond) => {
  const red = cond > 0.5 ? "#c2543f" : "#8d6257";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  const hh = 17 + lv * 2;
  s += `<rect x="${cx-12}" y="${cy-hh}" width="3.6" height="${hh+3}" fill="${isoShade(red,-26)}"/>`;
  s += `<rect x="${cx+8.4}" y="${cy-hh}" width="3.6" height="${hh+3}" fill="${red}"/>`;
  s += `<path d="M ${cx-17} ${cy-hh-6} l 34 0 l 0 4.4 l -34 0 Z" fill="${red}"/>`;
  s += `<path d="M ${cx-19} ${cy-hh-6} l 38 0 l -2 -2.6 l -34 0 Z" fill="${isoShade(red,16)}"/>`;
  s += `<rect x="${cx-13}" y="${cy-hh+4}" width="26" height="3.2" fill="${isoShade(red,-14)}"/>`;
  if (lv >= 2) {   // the shrine box behind it
    s += `<path d="M ${cx-7} ${cy+2} l 14 0 l 0 -9 l -14 0 Z" fill="#8a6a44"/>`;
    s += `<path d="M ${cx-9} ${cy-7} l 18 0 l -9 -5 Z" fill="${isoShade(red,-20)}"/>`;
  }
  for (let i = 0; i < Math.min(3, lv-1); i++)
    s += `<circle cx="${cx - 10 + i*10}" cy="${cy-hh-12}" r="2.8"
          fill="${cond>0.5?"#ffd27a":"#9a9183"}"/>`;
  return s;
};

// ── TWO HEAVY POSTS AND A CROSSBEAM. Wide, not tall. ────────────────────
VB.gate = (c, r, lv, cond) => {
  const wood = cond > 0.5 ? "#8a6a44" : "#736354";
  const [cx, cy] = centre(c, r, 1, 2);
  let s = shadow(c, r, 1, 2);
  const hh = 21 + lv * 2;
  // Heavy stone footings, so it is planted rather than perched.
  for (const dx of [-24, 15]) {
    s += `<path d="M ${cx+dx-2} ${cy+6} l 13 0 l 0 -5 l -13 0 Z" fill="${isoShade(wood,-48)}"/>`;
  }
  s += `<rect x="${cx-24}" y="${cy-hh}" width="10" height="${hh+5}" fill="${isoShade(wood,-32)}"/>`;
  s += `<rect x="${cx+15}" y="${cy-hh}" width="10" height="${hh+5}" fill="${wood}"/>`;
  // the doors, always there — a gate with no doors is a frame
  s += `<path d="M ${cx-14} ${cy+4} l 29 0 l 0 -${hh*0.78} l -29 0 Z" fill="${isoShade(wood,-52)}"/>`;
  s += `<path d="M ${cx-0.8} ${cy+4} l 1.6 0 l 0 -${hh*0.78} l -1.6 0 Z" fill="${isoShade(wood,-20)}"/>`;
  for (const dx of [-8, 8]) {   // door studs
    for (let i = 0; i < 3; i++)
      s += `<circle cx="${cx+dx}" cy="${cy - 4 - i*7}" r="1.3" fill="${isoShade(wood,6)}"/>`;
  }
  // a tiled roof over the beam, which is what makes it a village gate
  s += `<path d="M ${cx-28} ${cy-hh-2} l 58 0 l 0 7 l -58 0 Z" fill="${isoShade(wood,14)}"/>`;
  s += `<path d="M ${cx} ${cy-hh-16} L ${cx+34} ${cy-hh-3} L ${cx} ${cy-hh+2}
        L ${cx-34} ${cy-hh-3} Z" fill="${cond>0.5?"#5e4336":"#574c45"}"/>`;
  s += `<path d="M ${cx} ${cy-hh-16} L ${cx+34} ${cy-hh-3} L ${cx} ${cy-hh-1} Z"
        fill="${cond>0.5?"#6e5040":"#60544c"}"/>`;
  if (lv >= 3) s += banner(cx + 28, cy - hh - 6, 15, "#c2543f");
  return s;
};

// ── FLAT GROUND WITH TARGETS AND A DUMMY. No building at all. ───────────
VB.grounds = (c, r, lv, cond) => {
  const dirt = cond > 0.5 ? "#9a7f54" : "#73685a";
  let s = "";
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
    s += `<path d="${tilePath(c+i, r+j)}" fill="${(i+j)%2?isoShade(dirt,-8):dirt}"
          stroke="${isoShade(dirt,-18)}" stroke-width="0.5"/>`;
  const [cx, cy] = centre(c, r, 2, 2);
  // target boards on posts
  for (let i = 0; i < Math.min(4, lv + 1); i++) {
    const px = cx - 22 + i*14, py = cy - 2 + (i%2)*6;
    s += `<rect x="${px-1.4}" y="${py-4}" width="2.8" height="10" fill="#6b5436"/>`;
    s += `<circle cx="${px}" cy="${py-8}" r="5" fill="#e8dcc0" stroke="${isoShade(dirt,-40)}" stroke-width="1"/>`;
    s += `<circle cx="${px}" cy="${py-8}" r="2.2" fill="${cond>0.5?"#d6604a":"#8d7a72"}"/>`;
  }
  // a straw dummy once it is worth training on
  if (lv >= 3) {
    s += `<rect x="${cx+20}" y="${cy+2}" width="3.4" height="14" fill="#6b5436"/>`;
    s += `<ellipse cx="${cx+21.7}" cy="${cy-1}" rx="5" ry="6" fill="#c9a86a"/>`;
    s += `<path d="M ${cx+15} ${cy+2} l 14 0" stroke="#c9a86a" stroke-width="3" stroke-linecap="round"/>`;
  }
  return s;
};

// ── A SMALL HUT UNDER SCAFFOLDING, WITH TIMBER. ────────────────────────
VB.carpenter = (c, r, lv, cond) => {
  const wood = cond > 0.5 ? "#a37d4f" : "#80705a";
  const [cx, cy] = centre(c, r, 1, 1);
  let s = shadow(c, r, 1, 1);
  const b1 = box(c, r, { w:1, d:1, h:10, color:wood, inset:14 });
  s += b1.svg + roofPitch(b1.top, { rise: 7, color: cond>0.5?"#7b4f32":"#645647" });
  // Scaffolding poles with a plank across them — the thing that marks it as
  // the builder's. Without the plank it read as an open crate.
  s += `<path d="M ${cx-15} ${cy+4} l 0 -24 M ${cx+15} ${cy+4} l 0 -24" fill="none"
        stroke="${isoShade(wood,-40)}" stroke-width="2.4"/>`;
  s += `<path d="M ${cx-17} ${cy-20} l 34 0" stroke="${isoShade(wood,-26)}" stroke-width="3"
        stroke-linecap="round"/>`;
  s += `<path d="M ${cx-15} ${cy-9} l 30 0" stroke="${isoShade(wood,10)}" stroke-width="2.6"/>`;
  s += `<path d="M ${cx-14} ${cy-11} l 28 0" stroke="${isoShade(wood,-40)}" stroke-width="1.6"/>`;
  // a stack of timber, taller with level
  for (let i = 0; i < Math.min(4, lv); i++)
    s += `<rect x="${cx+8}" y="${cy+2 - i*3.4}" width="13" height="3" rx="1.5"
          fill="${i%2?isoShade(wood,10):isoShade(wood,-16)}"/>`;
  return s;
};

// ── A STONE SEGMENT WITH BATTLEMENTS. ──────────────────────────────────
VB.wall = (c, r, lv, cond) => {
  const stone = cond > 0.5 ? "#9a968a" : "#767267";
  const b1 = box(c, r, { w:1, d:1, h:8 + lv*1.8, color:stone, roof:isoShade(stone,14), inset:4 });
  let s = shadow(c, r, 1, 1) + b1.svg;
  const { n, e, s: so, w } = b1.top;
  for (let i = 0; i < 3; i++) {
    const t = (i + 0.5) / 3;
    const x = n[0] + (e[0]-n[0])*t, y = n[1] + (e[1]-n[1])*t;
    s += `<rect x="${x-2.6}" y="${y-5}" width="5.2" height="5" fill="${isoShade(stone,6)}"/>`;
  }
  return s;
};
// ── DISREPAIR ──────────────────────────────────────────────────────────────
// A building that has been let go must be obviously let go. A duller colour is
// not enough — at a glance a dull building just looks like a different
// building. So neglect adds THINGS: boards come loose, weeds come up, and a
// warning pip sits over it. All of it comes off, instantly, when you log.
function disrepair(c, r, cond, h, w = 1, d = 1) {
  if (cond > 0.66) return "";
  const [x, y] = centre(c, r, w, d);
  const bad = 1 - cond;            // 0 fine .. 1 derelict
  let s = "";
  // weeds creeping over the footprint
  // The ring of weeds has to follow the FOOTPRINT. A fixed radius of 20 put
  // them on the roof of anything bigger than one tile, so a neglected dojo grew
  // grass out of its tiles.
  const rx = ((w + d) * (TW/2)) / 2 * 0.86, ry = rx * 0.5;
  const weeds = Math.round(bad * 6) + (w + d > 2 ? 2 : 0);
  for (let i = 0; i < weeds; i++) {
    const a = (i * 2.399) % (Math.PI * 2);
    const wx = x + Math.cos(a) * rx, wy = y + Math.sin(a) * ry + 3;
    s += `<path d="M ${wx} ${wy} q 1.5 -5 0.5 -8 M ${wx} ${wy} q -2 -4 -3 -6.5" `
      + `stroke="#6d8a3f" stroke-width="1.6" fill="none" stroke-linecap="round" opacity="0.85"/>`;
  }
  // a board hanging loose off the near wall
  if (bad > 0.45) {
    const bx = x - rx * 0.34;
    s += `<polygon points="${bx-6},${y-h*0.42} ${bx+2},${y-h*0.49} ${bx+3},${y-h*0.27} ${bx-5},${y-h*0.20}" `
      + `fill="#6b5436" transform="rotate(14 ${bx} ${y - h*0.36})"/>`;
  }
  // and a pip, so you can find it without hunting
  if (bad > 0.33) {
    s += `<circle cx="${x}" cy="${y - h - 13}" r="7.5" fill="#1a1115" stroke="#ff6b4a" stroke-width="1.6"/>`;
    s += `<rect x="${x-1}" y="${y-h-17}" width="2" height="5.5" rx="1" fill="#ff6b4a"/>`;
    s += `<circle cx="${x}" cy="${y-h-9.6}" r="1.2" fill="#ff6b4a"/>`;
  }
  return s;
}

// ── THE PIP ────────────────────────────────────────────────────────────────
// Clash does not caption every building, and neither should this: a village
// captioned on every roof is a list with extra steps. The pip is just the
// level, small, and a warning ring when the building is asking for attention.
// The NAME belongs on tap, where there is room for it.
function pip(c, r, h, lv, accent, due, w = 1, d = 1) {
  const [x, y0] = centre(c, r, w, d);
  const y = y0 - h - 9;
  let s = "";
  if (due) {
    // The call to action, not decoration — it gets the loud treatment.
    s += `<circle cx="${x}" cy="${y}" r="9.5" fill="#1a1115" stroke="#ff6b4a" stroke-width="1.8"/>`;
    s += `<rect x="${x-1.2}" y="${y-5}" width="2.4" height="6" rx="1.2" fill="#ff6b4a"/>`;
    s += `<circle cx="${x}" cy="${y+3.4}" r="1.4" fill="#ff6b4a"/>`;
    return s;
  }
  s += `<circle cx="${x}" cy="${y}" r="7.6" fill="rgba(10,12,18,0.86)" stroke="${accent}" stroke-width="1.5"/>`;
  s += `<text x="${x}" y="${y + 3}" font-size="9" font-weight="900" text-anchor="middle"`
    + ` fill="${accent}" font-family="sans-serif">${lv}</text>`;
  return s;
}

// ── GROUND ─────────────────────────────────────────────────────────────────
// Environment tiers: the ground itself improves as the village is kept up.
const GROUND = [
  { name:"DUST",   base:"#6e6150", alt:"#655a4b" },
  { name:"SCRUB",  base:"#5f6b4a", alt:"#586343" },
  { name:"GRASS",  base:"#4f7a45", alt:"#487040" },
  { name:"GARDEN", base:"#47854a", alt:"#3f7b44" },
  { name:"STONE",  base:"#5c7f52", alt:"#6d7a63" },
];



// ── THE REST OF THE CATALOGUE ──────────────────────────────────────────────
VB.mine = (c, r, lv, cond) => {           // Ore Mine — a collector, like a gold mine
  const rock = cond > 0.5 ? "#8a8176" : "#726c64";
  let s = shadow(c, r, 1, 1);
  const b1 = box(c, r, { w:1, d:1, h:8, color:rock, roof:isoShade(rock,12), inset:10 });
  s += b1.svg;
  const [x, y] = centre(c, r, 1, 1);
  // the headframe, taller as it levels
  const hh = 10 + lv*3;
  s += `<path d="M ${x-9} ${y-8} L ${x} ${y-8-hh} L ${x+9} ${y-8} Z" fill="none" stroke="${isoShade(rock,-30)}" stroke-width="2.4"/>`;
  s += `<rect x="${x-1.4}" y="${y-8-hh}" width="2.8" height="${hh*0.55}" fill="${isoShade(rock,-36)}"/>`;
  for (let i=0;i<Math.min(4,lv);i++)   // ore heaped beside it
    s += `<circle cx="${x+10+((i%2)*5)}" cy="${y-2-Math.floor(i/2)*4}" r="3.1" fill="${cond>0.5?"#c9a24a":"#8e8058"}"/>`;
  return s;
};

VB.storehouse = (c, r, lv, cond) => {     // Storehouse — a HUB, several missions
  const col = cond > 0.5 ? "#a8884f" : "#847558";
  let s = shadow(c, r, 2, 2);
  const b1 = box(c, r, { w:2, d:2, h:13 + lv*2, color:col, inset:8 });
  s += b1.svg + roofPitch(b1.top, { rise: 9 + lv, color: cond > 0.5 ? "#7a5236" : "#64584a" });
  // barrels against the wall — one per level
  const [x, y] = centre(c, r, 2, 2);
  for (let i=0;i<Math.min(5,lv);i++)
    s += `<ellipse cx="${x-18+i*9}" cy="${y+10}" rx="3.6" ry="4.6" fill="${isoShade(col,-16)}" stroke="${isoShade(col,-40)}" stroke-width="0.8"/>`;
  return s;
};

VB.barracks = (c, r, lv, cond) => {       // Barracks — a HUB
  const col = cond > 0.5 ? "#7d6f58" : "#6b6557";
  let s = shadow(c, r, 2, 1);
  const b1 = box(c, r, { w:2, d:1, h:12 + lv*1.6, color:col, inset:8 });
  s += b1.svg + roofPitch(b1.top, { rise: 7 + lv*0.6, color: cond > 0.5 ? "#4a5a46" : "#525648" });
  const [x, y] = centre(c, r, 2, 1);
  for (let i=0;i<Math.min(4,lv);i++)     // spears racked outside
    s += `<path d="M ${x-14+i*8} ${y+8} l 2 -17" stroke="${isoShade(col,-42)}" stroke-width="1.8" stroke-linecap="round"/>`;
  return s;
};

VB.workshop = (c, r, lv, cond) => {       // Seal Workshop — a HUB
  const col = cond > 0.5 ? "#6f5b7d" : "#625a68";
  let s = shadow(c, r, 1, 1);
  const b1 = box(c, r, { w:1, d:1, h:12 + lv*2, color:col, inset:9 });
  s += b1.svg + roofPitch(b1.top, { rise: 8, color: cond > 0.5 ? "#4a3a60" : "#4c4653" });
  const [x, y] = centre(c, r, 1, 1);
  if (lv >= 2) s += `<circle cx="${x}" cy="${y - 14 - lv*2}" r="${3 + lv}" fill="none" stroke="${cond>0.5?"#c9a0ff":"#8a8294"}" stroke-width="1.6" opacity="0.9"/>`;
  if (lv >= 4) s += `<circle cx="${x}" cy="${y - 14 - lv*2}" r="${1.6 + lv*0.5}" fill="${cond>0.5?"#c9a0ff":"#8a8294"}" opacity="0.65"/>`;
  return s;
};

VB.compound = (c, r, lv, cond) => {       // Clan Compound — a HUB
  const col = cond > 0.5 ? "#8d5f52" : "#75615a";
  let s = shadow(c, r, 2, 2);
  const b1 = box(c, r, { w:2, d:2, h:11 + lv, color:col, inset:7 });
  s += b1.svg + roofPitch(b1.top, { rise: 10 + lv, color: cond > 0.5 ? "#5e3a34" : "#55474a" });
  const [x, y] = centre(c, r, 2, 2);
  if (lv >= 3) {    // the clan fan
    s += `<path d="M ${x} ${y-24-lv} l 8 11 l -16 0 Z" fill="${cond>0.5?"#d8584a":"#8f6d66"}"/>`;
    s += `<path d="M ${x} ${y-24-lv} l 8 11 l -8 0 Z" fill="#f0e6d6"/>`;
  }
  return s;
};

VB.hospital = (c, r, lv, cond) => {       // Medical Corps
  const col = cond > 0.5 ? "#dcd8d0" : "#aaa69e";
  let s = shadow(c, r, 2, 1);
  const b1 = box(c, r, { w:2, d:1, h:13 + lv*2, color:col, inset:8 });
  s += b1.svg + roofPitch(b1.top, { rise: 7, color: cond > 0.5 ? "#8fb6a8" : "#7f8c88" });
  const [x, y] = centre(c, r, 2, 1);
  const g = cond > 0.5 ? "#4fae82" : "#6f8a7c";
  s += `<rect x="${x-2.2}" y="${y-18-lv*2}" width="4.4" height="12" rx="1" fill="${g}"/>`;
  s += `<rect x="${x-6}" y="${y-14-lv*2}" width="12" height="4.4" rx="1" fill="${g}"/>`;
  return s;
};

VB.shrine = (c, r, lv, cond) => {         // Sannin Shrine
  const col = cond > 0.5 ? "#c2543f" : "#8d6257";
  let s = shadow(c, r, 1, 1);
  const [x, y] = centre(c, r, 1, 1);
  const hh = 16 + lv*2;
  // a torii
  s += `<rect x="${x-11}" y="${y-hh}" width="3.4" height="${hh}" fill="${isoShade(col,-24)}"/>`;
  s += `<rect x="${x+7.6}" y="${y-hh}" width="3.4" height="${hh}" fill="${col}"/>`;
  s += `<rect x="${x-15}" y="${y-hh-5}" width="30" height="4" rx="1.6" fill="${col}"/>`;
  s += `<rect x="${x-12}" y="${y-hh+2.5}" width="24" height="3" rx="1.2" fill="${isoShade(col,-14)}"/>`;
  if (lv >= 3) for (let i=0;i<Math.min(3,lv-2);i++)   // lanterns
    s += `<circle cx="${x-9+i*9}" cy="${y-hh-10}" r="2.6" fill="${cond>0.5?"#ffd27a":"#9a9183"}"/>`;
  return s;
};

VB.gate = (c, r, lv, cond) => {           // Village Gate
  const col = cond > 0.5 ? "#8a6a44" : "#736354";
  let s = shadow(c, r, 1, 2);
  const [x, y] = centre(c, r, 1, 2);
  const hh = 20 + lv*3;
  s += `<rect x="${x-20}" y="${y-hh}" width="6" height="${hh}" fill="${isoShade(col,-28)}"/>`;
  s += `<rect x="${x+14}" y="${y-hh}" width="6" height="${hh}" fill="${col}"/>`;
  s += `<rect x="${x-24}" y="${y-hh-7}" width="48" height="7" rx="2" fill="${isoShade(col,10)}"/>`;
  if (lv >= 2) s += `<rect x="${x-14}" y="${y-hh*0.72}" width="28" height="${hh*0.72}" fill="${isoShade(col,-40)}"/>`;
  return s;
};

VB.dojo = (c, r, lv, cond) => {           // Dojo — training missions
  const col = cond > 0.5 ? "#9c7d52" : "#7c6d58";
  let s = shadow(c, r, 2, 2);
  const b1 = box(c, r, { w:2, d:2, h:10 + lv*1.4, color:col, inset:9 });
  s += b1.svg + roofPitch(b1.top, { rise: 12 + lv*1.2, color: cond > 0.5 ? "#4a5f74" : "#55606a" });
  const [x, y] = centre(c, r, 2, 2);
  if (lv >= 2) for (let i=0;i<Math.min(3,lv-1);i++)   // makiwara posts
    s += `<rect x="${x-16+i*13}" y="${y+2}" width="4.4" height="14" rx="2" fill="#6b5436"/>`;
  return s;
};

VB.wall = (c, r, lv, cond) => {           // a stretch of village wall
  const col = cond > 0.5 ? "#8e8a7e" : "#767267";
  const b1 = box(c, r, { w:1, d:1, h:7 + lv*1.6, color:col, roof:isoShade(col,14), inset:4 });
  return shadow(c, r, 1, 1) + b1.svg;
};

VB.carpenter = (c, r, lv, cond) => {      // Carpenter's Hut
  const col = cond > 0.5 ? "#a37d4f" : "#80705a";
  let s = shadow(c, r, 1, 1);
  const b1 = box(c, r, { w:1, d:1, h:10 + lv, color:col, inset:11 });
  s += b1.svg + roofPitch(b1.top, { rise: 7, color: cond > 0.5 ? "#7b4f32" : "#645647" });
  const [x, y] = centre(c, r, 1, 1);
  s += `<path d="M ${x+9} ${y-2} l 7 -9" stroke="${isoShade(col,-40)}" stroke-width="2.2" stroke-linecap="round"/>`;
  return s;
};

VB.grounds = (c, r, lv, cond) => {        // Training Grounds — a HUB, flat
  const dirt = cond > 0.5 ? "#8a7350" : "#73685a";
  let s = "";
  for (let i=0;i<2;i++) for (let j=0;j<2;j++)
    s += `<path d="${tilePath(c+i, r+j)}" fill="${(i+j)%2?isoShade(dirt,-6):dirt}" stroke="${isoShade(dirt,-14)}" stroke-width="0.5"/>`;
  const [x, y] = centre(c, r, 2, 2);
  for (let i=0;i<Math.min(5,lv+1);i++)   // targets
    s += `<circle cx="${x-20+i*10}" cy="${y-6}" r="4.2" fill="none" stroke="${cond>0.5?"#d6604a":"#8d7a72"}" stroke-width="1.8"/>`;
  return s;
};

// ── THE CATALOGUE ──────────────────────────────────────────────────────────
// Clash's roles, mapped to the village. `hub` marks a building several missions
// can share — a place to send the odds and ends rather than giving every small
// habit its own hut.
//
// `h` is the drawn height, which the pip and the disrepair overlay both need.
// These are MEASURED against what each recipe actually draws, not guessed —
// after the buildings were redrawn every hand-written height was out by 15 to
// 40 pixels and every warning marker floated somewhere above its building.
// Footprints: any type with pixel art must be SQUARE (w === d). The art is a
// square plot drawn at a fixed angle, so stretching it onto an oblong
// footprint skews the whole building. Types without art can be any shape.
const VILLAGE_TYPES = [
  { id:"tower",     label:"Hokage Tower",   w:2, d:2, h:(lv)=>40+lv*5, accent:"#ff8a5c", fixed:true,  blurb:"The heart of the village. Its level is your rank." },
  { id:"dojo",      label:"Dojo",           w:2, d:2, h:(lv)=>37+lv*2.5, accent:"#7fb2d6", blurb:"Training, lifting, anything physical." },
  { id:"academy",   label:"Ninja Academy",  w:2, d:2, h:(lv)=>31+lv*3.5,      accent:"#5ab0d6", blurb:"Learning a skill, practising a craft." },
  { id:"library",   label:"Scroll Library", w:2, d:2, h:(lv)=>35+lv*5,  accent:"#a98ad6", blurb:"Reading and study." },
  { id:"spring",    label:"Chakra Spring",  w:1, d:1, h:(lv)=>28+lv*3,                    accent:"#49b6d6", blurb:"A collector. Fills as you keep it up." },
  { id:"mine",      label:"Ore Mine",       w:1, d:1, h:(lv)=>18+lv*3,             accent:"#c9a24a", blurb:"A collector for the grind — applications, outreach, admin." },
  { id:"hospital",  label:"Medical Corps",  w:2, d:1, h:(lv)=>34+lv*2,           accent:"#4fae82", blurb:"Sleep, food, anything you do to stay in one piece." },
  { id:"onsen",     label:"Onsen",          w:2, d:1, h:(lv)=>36+lv*2.6,                    accent:"#7fd4c8", blurb:"Rest and downtime." },
  { id:"ramen",     label:"Ichiraku",       w:1, d:1, h:()=>32,         accent:"#e2622a", blurb:"Small pleasures worth keeping." },
  { id:"workshop",  label:"Seal Workshop",  w:1, d:1, h:(lv)=>27+lv*2,           accent:"#c9a0ff", hub:true, blurb:"A hub. Send several missions here." },
  { id:"storehouse",label:"Storehouse",     w:2, d:2, h:(lv)=>41+lv*2,        accent:"#a8884f", hub:true, blurb:"A hub for the odds and ends." },
  { id:"barracks",  label:"Barracks",       w:2, d:1, h:(lv)=>34+lv*1.5,  accent:"#8a9a6a", hub:true, blurb:"A hub for anything with a squad feel." },
  { id:"grounds",   label:"Training Grounds",w:2,d:2, h:()=>20,                     accent:"#d6604a", hub:true, blurb:"A flat hub. Several missions, no walls." },
  { id:"compound",  label:"Clan Compound",  w:2, d:2, h:(lv)=>40+lv,         accent:"#d8584a", hub:true, blurb:"A hub for family and home." },
  { id:"watchtower",label:"Watchtower",     w:1, d:1, h:(lv)=>26+lv*5+(lv>=2?16:0),           accent:"#8fbf6a", blurb:"Keeping guard — a habit you hold rather than do." },
  { id:"memorial",  label:"Memorial Stone", w:1, d:1, h:(lv)=>16+lv*2,             accent:"#8f9aa4", blurb:"For the forbidden. Stands clean as long as you hold out." },
  { id:"shrine",    label:"Sannin Shrine",  w:1, d:1, h:(lv)=>26+lv*2,           accent:"#c2543f", blurb:"A streak you want in front of you." },
  { id:"gate",      label:"Village Gate",   w:2, d:2, h:(lv)=>30+lv*2,           accent:"#8a6a44", blurb:"The way in and out." },
  { id:"carpenter", label:"Carpenter's Hut",w:1, d:1, h:(lv)=>26+lv,             accent:"#a37d4f", blurb:"Fixing and making." },
  { id:"wall",      label:"Village Wall",   w:1, d:1, h:(lv)=>10+lv*1.8,            accent:"#8e8a7e", deco:true, blurb:"Decoration. Walls off a district." },
];
const VILLAGE_TYPE_IDS = VILLAGE_TYPES.map(t=>t.id);
const villageType = (id) => VILLAGE_TYPES.find(t=>t.id===id) || VILLAGE_TYPES[1];

// Which building a mission gets if you never choose one. Guessing from the name
// is better than dropping everything into one shed, and you can always move it.
const VILLAGE_GUESS = [
  [/gym|lift|weight|workout|train|run|cardio|exercise|push|squat|ab\b/i, "dojo"],
  [/read|book|page|study|learn|course|class|lecture|revis/i,             "library"],
  [/apply|applicat|job|resume|cv|outreach|cold|email|invoice|admin/i,    "mine"],
  [/sleep|bed|water|eat|meal|cook|vitamin|stretch|walk|hygiene|teeth/i,  "hospital"],
  [/rest|relax|game|watch|scroll|youtube|instagram|clash|tv/i,           "onsen"],
  [/code|build|project|write|draw|design|practice|guitar|music/i,        "academy"],
  [/clean|tidy|laundry|dish|chore|fix|repair|house/i,                    "carpenter"],
  [/family|call|mom|dad|wife|kid|son|daughter|friend/i,                  "compound"],
  [/pray|meditat|journal|gratitude|reflect/i,                            "shrine"],
];
function guessVillageType(task) {
  if (!task) return "spring";
  if (task.vice) return "memorial";          // the forbidden get the stone
  const name = String(task.name || "");
  for (const [re, id] of VILLAGE_GUESS) if (re.test(name)) return id;
  return "spring";
}

// ── LEVEL AND CONDITION ────────────────────────────────────────────────────
// A building's LEVEL is what you have built up: the streak. Its CONDITION is
// whether you have kept it up lately. The two are deliberately different — a
// long streak you have just broken should look like a fine building gone to
// seed, not like a shack.
// ── WHAT LEVELS A BUILDING ─────────────────────────────────────────────────
// XP, not days. A day-streak treated every mission the same: thirty days of a
// D-rank built the same building as thirty days of an S-rank, which made the
// rank badge decorative. On XP an S-rank moves a building roughly fifty times
// as fast as a D-rank, because that is already what the two are worth — no
// separate rule needed. And a hub with three missions in it climbs on all
// three, so putting more work in one place genuinely builds it faster.
//
// Internal units; xpInt() turns them into the numbers on screen, so these read
// as 15 / 40 / 100 / 200 XP.
const VILLAGE_XP = [0, 1.5, 4, 10, 20];
function villageLevelFromXp(xp) {
  const v = Math.max(0, Number(xp) || 0);
  let lv = 1;
  for (let i = 0; i < VILLAGE_XP.length; i++) if (v >= VILLAGE_XP[i]) lv = i + 1;
  return Math.min(5, lv);
}
// The band a building is working through, for the progress bar.
function villageBand(xp) {
  const lv = villageLevelFromXp(xp);
  const from = VILLAGE_XP[lv - 1] || 0;
  const to = lv >= 5 ? null : VILLAGE_XP[lv];
  const v = Math.max(0, Number(xp) || 0);
  return { lv, from, to,
    pct: to == null ? 100 : Math.max(0, Math.min(100, ((v - from) / (to - from)) * 100)),
    need: to == null ? 0 : Math.max(0, to - v) };
}

// Moving a building's XP. One function, so the completion path and the nightly
// charge cannot disagree about clamping or about what a missing building means.
function addBuildingXp(village, buildingId, amount) {
  if (!buildingId || !Array.isArray(village) || !Number.isFinite(amount) || amount === 0) {
    return village;
  }
  let touched = false;
  const out = village.map(b => {
    if (b.id !== buildingId) return b;
    touched = true;
    return { ...b, xp: +Math.max(0, (Number(b.xp) || 0) + amount).toFixed(4) };
  });
  return touched ? out : village;
}

// 1.0 the day you log, falling away over a week of silence. Weekly missions are
// judged on their own clock, or every one of them would look derelict by Friday.
function villageCondition(daysSince, graceDays) {
  const g = Math.max(1, Number(graceDays) || 1);
  const d = Math.max(0, Number(daysSince) || 0);
  if (d <= g) return 1;
  return Math.max(0, 1 - (d - g) / 6);
}

// ── PLACED BUILDINGS ───────────────────────────────────────────────────────
// Buildings used to be conjured from the missions: every mission got one
// whether you wanted it or not, which is how you end up looking at twenty
// buildings you never asked for. Now a building is a THING YOU PUT DOWN, and a
// mission is assigned to one afterwards. The village starts empty.
//
// A building lives in data.village as { id, type, c, r }. A mission points at
// one by buildingId. A mission with no buildingId simply is not in the village
// yet, which is a perfectly good state to be in.
function villageCellMap(village) {
  const m = new Map();
  for (const b of village || []) {
    const t = villageType(b.type);
    for (const k of footprintCells(b.c, b.r, t.w, t.d)) m.set(k, b.id);
  }
  return m;
}
// Can a footprint of this type sit here? The halo is honoured so roofs cannot
// run into each other, and `skipId` lets a building be checked against the
// village minus itself, which is what moving one needs.
function canPlace(village, typeId, c, r, skipId) {
  const t = villageType(typeId);
  if (!Number.isFinite(c) || !Number.isFinite(r)) return false;
  if (c < 0 || r < 0 || c + t.w > VILLAGE_COLS || r + t.d > VILLAGE_ROWS) return false;
  const taken = new Set(haloCells(VILLAGE_CENTRE.c, VILLAGE_CENTRE.r, 2, 2));
  for (const b of village || []) {
    if (skipId && b.id === skipId) continue;
    const bt = villageType(b.type);
    for (const k of haloCells(b.c, b.r, bt.w, bt.d)) taken.add(k);
  }
  return footprintCells(c, r, t.w, t.d).every(k => !taken.has(k));
}
// The first free spot for a type, walking out from the tower. Used by the
// build sheet to say whether there is room at all.
function firstFreeSpot(village, typeId) {
  const hit = SPIRAL.find(([c, r]) => canPlace(village, typeId, c, r));
  return hit ? { c: hit[0], r: hit[1] } : null;
}
function placeBuilding(village, typeId, c, r) {
  const id = "vb" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return [...(village || []), { id, type: typeId, c, r, xp: 0 }];
}
function moveBuilding(village, id, c, r) {
  return (village || []).map(b => b.id === id ? { ...b, c, r } : b);
}
function removeBuilding(village, id) {
  return (village || []).filter(b => b.id !== id);
}
// Screen point -> tile. This MUST be the exact inverse of centre(c,r,1,1),
// which is where everything is actually drawn. It wasn't: it inverted the
// tile's anchor instead, which is half a tile higher. Every tap therefore
// landed one plot down and one plot right of where you touched, so putting a
// building where you wanted it was guesswork and most taps came back "no room
// there" because they were testing a neighbour's ground.
//
//   centre(c, r, 1, 1) === [ (c-r)*TW/2 + TW/2, (c+r)*TH/2 + TH ]
//
// so the two lines below are that, rearranged. The round-trip is asserted for
// every tile on the board in the sprite suite — if these two ever drift apart
// again, that test goes red instead of the village quietly misbehaving.
function tileAtPoint(X, Y) {
  const u = (X - TW/2) / (TW/2);       // c - r
  const v = (Y - TH) / (TH/2);         // c + r
  return { c: Math.round((u + v) / 2), r: Math.round((v - u) / 2) };
}

// One building's picture, wherever the app wants to show it off the field:
// the pixel art if this type and level have any, the drawn portrait if not.
// Both paths exist for every building, so the ladder in the sheet always
// matches what is standing out in the village.
function BuildingArt({ typeId, lv, cond, height, dim }) {
  const url = spriteUrl(typeId, lv);
  const meta = url ? spriteInfo(url) : null;
  if (url && (!meta || !meta.missing)) {
    return (
      <img src={url} alt="" width="100%" height={height}
        style={{display:"block", width:"100%", height, objectFit:"contain",
          imageRendering:"pixelated",
          filter: dim ? "grayscale(0.75)" : "none"}}/>
    );
  }
  const art = buildingPortrait(typeId, lv, cond);
  return (
    <svg viewBox={art.box} width="100%" height={height}
      preserveAspectRatio="xMidYMid meet"
      style={{display:"block", filter: dim ? "grayscale(0.75)" : "none"}}
      dangerouslySetInnerHTML={{ __html: art.svg }}/>
  );
}

// ── A PORTRAIT OF ONE BUILDING ─────────────────────────────────────────────
// Clash shows you the thing itself when you open it, and shows you what the
// next level looks like before you pay for it. Both matter: a level is only
// meaningful if you can see what it buys. This draws a single building on its
// own patch of ground, framed tight, so the sheet can show NOW beside NEXT.
function buildingPortrait(typeId, lv, cond) {
  const t = VILLAGE_TYPES.find(x=>x.id===typeId) || VILLAGE_TYPES[1];
  const L = Math.max(1, Math.min(5, Math.round(Number(lv)) || 1));
  const C = Number.isFinite(Number(cond)) ? Math.max(0, Math.min(1, Number(cond))) : 1;
  const h = t.h(L);
  let g = "";
  // the ground it stands on, one tile wider than the footprint all round
  for (let i = -1; i <= t.w; i++) for (let j = -1; j <= t.d; j++) {
    const fill = (i + j) % 2 === 0 ? "#4f7a45" : "#487040";
    g += `<path d="${tilePath(i, j)}" fill="${fill}" stroke="${isoShade(fill,-7)}" stroke-width="0.5"/>`;
  }
  let art = "";
  try { art = (VB[t.id] || VB.spring)(0, 0, L, C); } catch { art = ""; }
  // Frame it on the footprint's centre rather than the tile corner, or the
  // building sits off to one side of its own portrait.
  const [cx, cy] = centre(0, 0, t.w, t.d);
  const halfW = (t.w + t.d) * (TW/2) / 2 + TW * 0.75;
  const top = cy - h - 22;
  const bot = cy + (t.w + t.d) * (TH/2) / 2 + TH * 0.9;
  return { svg: g + art, box: `${cx - halfW} ${top} ${halfW*2} ${bot - top}` };
}

// ── THE GROUND PLAN ────────────────────────────────────────────────────────
// Buildings claim the cells under them, so two can never share ground. Plots
// are handed out in rings from the tower outward: the first missions land in
// the middle, so a village with four buildings looks like a village rather
// than four sheds scattered over a field.
const VILLAGE_COLS = 17, VILLAGE_ROWS = 17;
// How far back you may stand. 1 is close enough to read a building's detail;
// at the far end most of the village is on screen at once.
const VZOOM_IN = 0.8, VZOOM_OUT = 3.2;
const VILLAGE_CENTRE = { c: 7, r: 7 };        // where the Hokage Tower stands

function footprintCells(c, r, w, d) {
  const out = [];
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) out.push((c+i) + "," + (r+j));
  return out;
}
// A building claims a ring of ground around itself as well. The footprint alone
// is not enough: roofs overhang their walls in this projection, so two
// buildings on touching tiles have their roofs run into each other and the
// village reads as one dark heap. The halo is claimed but never drawn.
function haloCells(c, r, w, d) {
  const out = [];
  for (let i = -1; i <= w; i++) for (let j = -1; j <= d; j++) out.push((c+i) + "," + (r+j));
  return out;
}
function fitsAt(taken, c, r, w, d) {
  if (c < 0 || r < 0 || c + w > VILLAGE_COLS || r + d > VILLAGE_ROWS) return false;
  return footprintCells(c, r, w, d).every(k => !taken.has(k));
}
// Rings outward from the centre, nearest first. Deterministic, so a mission
// does not jump plot every time the page renders.
function spiralOrder() {
  const out = [];
  for (let ring = 1; ring <= Math.max(VILLAGE_COLS, VILLAGE_ROWS); ring++) {
    for (let dc = -ring; dc <= ring; dc++) for (let dr = -ring; dr <= ring; dr++) {
      if (Math.max(Math.abs(dc), Math.abs(dr)) !== ring) continue;
      out.push([VILLAGE_CENTRE.c + dc, VILLAGE_CENTRE.r + dr]);
    }
  }
  return out;
}
const SPIRAL = spiralOrder();

// Lay out the village. A mission keeps a plot once it has one — a village that
// rearranges itself behind your back is not a place.
function allocateVillage(entries) {
  const taken = new Set(haloCells(VILLAGE_CENTRE.c, VILLAGE_CENTRE.r, 2, 2));
  const placed = [];
  // Anything already holding a valid plot keeps it.
  const pending = [];
  for (const e of entries) {
    const t = villageType(e.type);
    const p = e.plot;
    if (p && Number.isFinite(p.c) && Number.isFinite(p.r) && fitsAt(taken, p.c, p.r, t.w, t.d)) {
      haloCells(p.c, p.r, t.w, t.d).forEach(k=>taken.add(k));
      placed.push({ ...e, c: p.c, r: p.r, w: t.w, d: t.d, moved: false });
    } else pending.push(e);
  }
  // The rest take the nearest free ground.
  for (const e of pending) {
    const t = villageType(e.type);
    const spot = SPIRAL.find(([c,r]) => fitsAt(taken, c, r, t.w, t.d));
    if (!spot) continue;                       // village full: it simply is not drawn
    haloCells(spot[0], spot[1], t.w, t.d).forEach(k=>taken.add(k));
    placed.push({ ...e, c: spot[0], r: spot[1], w: t.w, d: t.d, moved: true });
  }
  return placed;
}

// ── PIXEL ART ──────────────────────────────────────────────────────────────
// The village can be drawn two ways: with the vector art generated by the
// recipes above, or with a pixel-art PNG dropped into public/village/. A PNG
// wins wherever one exists, so the art can arrive one building at a time
// rather than all twenty at once, and a missing file costs nothing — that
// building simply keeps the drawing it has now.
//
// Every sprite is a square image holding one isometric plot. WHERE the plot
// sits inside that square is not fixed: a three-storey pagoda pushes it to the
// bottom, a hut leaves it in the middle. So nothing here is measured by hand.
// Each sprite is measured once when it loads by finding its widest row, which
// on an isometric plot is the diamond's waist — its exact centre. Adding art
// for a new building means adding a line to SPRITE_ART and nothing else.
// The PNGs live at the top of public/, so a sprite is asked for by its bare
// name. If they ever move into a folder, this one line is the only change.
const SPRITE_DIR = "/";
const GROUND_SPRITE = SPRITE_DIR + "grass.png";
// type id -> the levels that have a drawing of their own. A level with no art
// of its own wears the highest one below it, because a building only needs
// redrawing at the levels where it visibly changes.
const SPRITE_ART = {
  tower:   [1, 3, 5],
  dojo:    [1, 3, 5],
  academy: [1, 3, 5],
  ramen:   [1, 3, 5],
};
function spriteUrl(typeId, lv) {
  const have = SPRITE_ART[typeId];
  if (!have || !have.length) return null;
  const want = Math.max(1, Math.min(5, Math.round(Number(lv)) || 1));
  let pick = have[0];
  for (const l of have) if (l <= want) pick = l;
  return SPRITE_DIR + typeId + "-" + pick + ".png";
}

// url -> { ax, ay, tw } as fractions of the image, or { missing:true }.
// Undefined means never asked for; null means in flight.
const spriteMeta = new Map();
function spriteInfo(url) { const m = spriteMeta.get(url); return m || null; }
function loadSprite(url, onDone) {
  if (!url || spriteMeta.has(url)) return;
  spriteMeta.set(url, null);
  let img;
  try { img = new Image(); } catch { spriteMeta.set(url, { missing:true }); return; }
  img.onerror = () => { spriteMeta.set(url, { missing:true }); if (onDone) onDone(); };
  img.onload = () => {
    let meta = { ax: 0.5, ay: 0.5, tw: 1 };
    try {
      const cv = document.createElement("canvas");
      cv.width = img.naturalWidth || img.width;
      cv.height = img.naturalHeight || img.height;
      const g2 = cv.getContext("2d");
      g2.drawImage(img, 0, 0);
      const d = g2.getImageData(0, 0, cv.width, cv.height).data;
      // Only the lower part of the image is considered, so a wide roof is
      // never mistaken for the ground it stands on.
      let bestY = Math.floor(cv.height * 0.6), bestW = -1, bl = 0, br = 0, topY = -1;
      for (let y = 0; y < cv.height; y++) {
        let x0 = -1, x1 = -1, row = y * cv.width;
        for (let x = 0; x < cv.width; x++) {
          if (d[(row + x) * 4 + 3] > 8) { if (x0 < 0) x0 = x; x1 = x; }
        }
        if (x0 >= 0 && topY < 0) topY = y;
        if (y >= cv.height * 0.35 && x0 >= 0 && x1 - x0 > bestW) {
          bestW = x1 - x0; bestY = y; bl = x0; br = x1;
        }
      }
      if (bestW > 0) meta = {
        ax: ((bl + br) / 2) / cv.width,
        ay: bestY / cv.height,
        tw: (bestW + 1) / cv.width,
        // Only meaningful on a bare ground tile, where the topmost pixel IS the
        // diamond's far corner. On a building the topmost pixel is a roof, so
        // this is read from the ground tile alone and applied to everything.
        th: topY >= 0 ? (2 * (bestY - topY)) / cv.height : 0,
      };
    } catch { /* a canvas the browser will not read back: centre it and move on */ }
    spriteMeta.set(url, meta);
    if (onDone) onDone();
  };
  img.src = url;
}

// One sprite, placed so its plot sits exactly on the footprint it belongs to.
// The plot is scaled to the footprint's own width rather than to the image's,
// which is what lets sprites of different proportions share one grid.
// How tall a plot's diamond is as a fraction of its sprite, taken from the
// ground tile and applied to every sprite, since they all come from the same
// generator at the same angle.
//
// This is the whole reason the sprites are scaled on each axis separately. The
// art's tile is 248 x 136, which is not the 2:1 the grid is built on. Scaling
// it to fit by width alone left every tile about three pixels too tall, so the
// ground did not tessellate and the field read as a quilt of separate squares
// with seams of earth showing between them.
const PLOT_TH_FALLBACK = 136 / 256;
function plotTh() {
  const g = spriteInfo(GROUND_SPRITE);
  return (g && !g.missing && g.th > 0.05) ? g.th : PLOT_TH_FALLBACK;
}
function spriteTag(url, c, r, w, d) {
  const m = spriteInfo(url);
  if (!m || m.missing || !(m.tw > 0)) return "";
  const [cx, cy] = centre(c, r, w, d);
  const span = w + d;
  const W = (span * (TW / 2)) / m.tw;      // plot exactly as wide as the footprint
  const H = (span * (TH / 2)) / plotTh();  // and exactly as tall
  const x = cx - m.ax * W, y = cy - m.ay * H;
  return `<image href="${url}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" `
    + `width="${W.toFixed(2)}" height="${H.toFixed(2)}" `
    + `preserveAspectRatio="none" `
    + `style="image-rendering:pixelated;image-rendering:crisp-edges"/>`;
}

// ── DRAWING THE WHOLE THING ────────────────────────────────────────────────
function villageSvg(buildings, tier, opts) {
  const o = opts || {};
  const g = GROUND[Math.max(0, Math.min(GROUND.length-1, tier))];
  let out = "";
  // The ground. With a pixel tile it is painted back to front like everything
  // else, because the tile carries soil below it: drawn row by row instead,
  // a tile's earth sits on top of the grass in front of it. The soil is also
  // what gives the map an edge — past the last row you see the side of the
  // island rather than the field simply stopping.
  const groundArt = spriteInfo(GROUND_SPRITE);
  const cells = [];
  for (let r = 0; r < VILLAGE_ROWS; r++) for (let c = 0; c < VILLAGE_COLS; c++) cells.push([c, r]);
  cells.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
  for (const [c, r] of cells) {
    if (groundArt && !groundArt.missing) { out += spriteTag(GROUND_SPRITE, c, r, 1, 1); continue; }
    const fill = (c + r) % 2 === 0 ? g.base : g.alt;
    out += `<path d="${tilePath(c,r)}" fill="${fill}" stroke="${isoShade(fill,-7)}" stroke-width="0.5"/>`;
  }
  // Painted back to front, so nearer buildings overlap farther ones. Without
  // this the village looks like cut-outs pasted in whatever order.
  // Normalised ONCE, here, rather than in twenty recipes — and before anything
  // is drawn, so the drawing and the marker over it cannot disagree. The whole
  // village is a single SVG string: one recipe throwing on a stray level takes
  // down the entire scene rather than one building, and a level of 0 left the
  // tower with no storeys and no roof to put on them.
  const sorted = [...buildings]
    .map(b => ({
      ...b,
      lv: Math.max(1, Math.min(5, Math.round(Number(b.lv)) || 1)),
      cond: Number.isFinite(Number(b.cond))
        ? Math.max(0, Math.min(1, Number(b.cond))) : 1,
      h: Number.isFinite(Number(b.h)) ? Math.max(0, Number(b.h)) : 24,
      w: Math.max(1, Math.round(Number(b.w)) || 1),
      d: Math.max(1, Math.round(Number(b.d)) || 1),
      accent: /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent : "#ffb020",
    }))
    .sort((a,b)=>(a.c+a.r)-(b.c+b.r));
  for (const b of sorted) {
    // Pixel art if this type and level have a drawing, the generated vector
    // art otherwise. The two look nothing alike side by side, which is the
    // point: it is obvious which buildings are still waiting for art.
    const art = spriteTag(spriteUrl(b.type, b.lv), b.c, b.r, b.w, b.d);
    if (art) {
      out += art;
      // The weeds are drawn in the vector style and would sit oddly on a
      // painted plot, so a sprite building shows neglect by fading instead.
      continue;
    }
    const fn = VB[b.type] || VB.spring;
    try {
      out += fn(b.c, b.r, b.lv, b.cond);
      out += disrepair(b.c, b.r, b.cond, b.h, b.w, b.d);
    } catch { /* one building missing beats a blank village */ }
  }
  for (const b of sorted) {
      if (b.noPip) continue;
    // The tower wears its emblem where the pip would go, so its pip sits higher.
    const lift = b.type === "tower" ? 15 : 0;
    try { out += pip(b.c, b.r, b.h + lift, b.lv, b.accent, b.due, b.w, b.d); } catch {}
  }
  const minX = sx(0, VILLAGE_ROWS-1) - 24, maxX = sx(VILLAGE_COLS-1, 0) + TW + 24;
  const minY = -80, maxY = sy(VILLAGE_COLS-1, VILLAGE_ROWS-1) + TH + 26;
  return { svg: out, box: { minX, minY, w: maxX-minX, h: maxY-minY } };
}

// Where a building's tap target sits, in the same coordinates as the SVG.
function villageHit(b) {
  const [cx, cy] = centre(b.c, b.r, b.w, b.d);
  const wpx = (b.w + b.d) * (TW/2);
  return { cx, cy, w: wpx, h: (b.h || 24) + (b.w + b.d) * (TH/2) };
}

// ── HAND SIGNS ───────────────────────────────────────────────────────────────
// Effort should scale with what is at stake: a D-rank is a tap-and-hold, an S+
// asks you to run the seals. Mechanically this is still the one hold gesture —
// it is a LONGER hold, broken into segments that lock in one at a time. It is
// deliberately not a swipe sequence: a swipe inside a scrolling list fights the
// scroller, and the hold already handles that properly.
//
// Off unless you turn it on, because it makes the thing you do most take longer.
const HAND_SIGNS = ["TIGER","RAM","SNAKE","OX","DOG","BIRD","HORSE","MONKEY",
                    "BOAR","DRAGON","RAT","HARE"];
const SIGN_HOLD_MS = 520;          // per seal
function signsForRank(imp, enabled) {
  if (!enabled) return 0;
  const i = Number.isFinite(Number(imp)) ? Number(imp) : 5;
  return i >= 9 ? 3 : i >= 7 ? 2 : 0;   // only the top two bands ask for seals
}
// Deterministic per mission: the same mission always wants the same seals, so
// it becomes something you know rather than a fresh lottery every morning.
function signSequence(taskId, n) {
  const seed = String(taskId || "").split("")
    .reduce((a,c)=>(a + c.charCodeAt(0) * 7) % 9973, 17);
  return Array.from({length:n}, (_,k)=> HAND_SIGNS[(seed + k*5) % HAND_SIGNS.length]);
}

function WeekPills({ task, cardColor, tinted }) {
  const wk = weekDateKeys();
  const labels = ["M","T","W","T","F","S","S"];
  const todayK = dateKey();
  return (
    <div style={{display:"flex",gap:4}}>
      {wk.map((dk,i)=>{
        const sched = isScheduledOn(task, dk);
        const done = isCompletedOn(task, dk);
        const isToday = dk === todayK;
        return (
          <div key={dk} style={{
            width:18, height:18, borderRadius:9, fontSize:9, fontWeight:900,
            display:"flex", alignItems:"center", justifyContent:"center",
            background: done ? (tinted ? cardColor : "#ffffff") : sched ? (tinted ? `${cardColor}33` : "rgba(255,255,255,0.22)") : "rgba(255,255,255,0.07)",
            color: done ? (tinted ? "#ffffff" : cardColor) : sched ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.4)",
            boxShadow: isToday ? "0 0 0 1.5px rgba(255,255,255,0.9)" : "none",
          }}>
            {done ? "✓" : labels[i]}
          </div>
        );
      })}
    </div>
  );
}

// ── MOUNTAIN SCENE (layered ridges + sun/stars; the Not Boring hero) ──────────
// ── BLOCKLAND SCENE — a voxel world rendered from a deterministic heightmap ───
function BlockScene({ H }) {
  const B = 16, W = 430, cols = Math.ceil(W/B) + 1;
  const hAt   = (i)=> ((Math.sin(i*0.42) + Math.sin(i*0.19+1.7)) > 0.75 ? 1 : 0);
  const topAt = (i)=> H - (3 + hAt(i))*B;
  const idx   = Array.from({length:cols},(_,i)=>i);
  const sx = 344, sy = Math.round(H*0.17);

  const cloud = (kx,x,y,sc)=> [[0,1,3,1],[1,0,2,1],[3,1,2,1],[0,2,4,1]].map(([a,b,w,h],j)=>(
    <rect key={`${kx}${j}`} x={x+a*11*sc} y={y+b*11*sc} width={w*11*sc} height={h*11*sc} fill="#ffffff" opacity="0.82"/>
  ));
  const tree = (kx,i,th)=>(
    <g key={kx}>
      <rect x={i*B}     y={topAt(i)-B*th}      width={B}   height={B*th} fill="url(#pWood)"/>
      <rect x={(i-2)*B} y={topAt(i)-B*(th+2)}  width={B*5} height={B*2}  fill="url(#pLeaf)"/>
      <rect x={(i-1)*B} y={topAt(i)-B*(th+3)}  width={B*3} height={B}    fill="url(#pLeaf)"/>
    </g>
  );

  const grid = [];
  idx.forEach(i=>{
    const top = topAt(i);
    grid.push(<rect key={`gv${i}`} x={i*B} y={top} width="1" height={H-top} fill="#000" opacity="0.13"/>);
    for (let y=top; y<H; y+=B) grid.push(<rect key={`gh${i}-${y}`} x={i*B} y={y} width={B} height="1" fill="#000" opacity="0.13"/>);
  });

  return (
    <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice"
      shapeRendering="crispEdges"
      style={{display:"block",position:"absolute",bottom:0,left:0,right:0,pointerEvents:"none"}}>
      <defs>
        <linearGradient id="bsSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#16233d"/><stop offset="0.55" stopColor="#2f629a"/><stop offset="1" stopColor="#63a8d8"/>
        </linearGradient>
        {pxPattern("pGrass","#5d9e3c","#40782a","#7bbd52",7)}
        {pxPattern("pDirt", "#8a6141","#6b4830","#a37a55",13)}
        {pxPattern("pStone","#7b7b84","#5c5c66","#9a9aa3",21)}
        {pxPattern("pLeaf", "#3f7f2c","#2c5f1e","#55a03b",31)}
        {pxPattern("pWood", "#6d4a2c","#513620","#8a6240",41)}
      </defs>

      <rect width={W} height={H} fill="url(#bsSky)"/>

      {/* a square sun with stubby rays */}
      <g>
        {[[-1,0],[1,0],[0,-1],[0,1]].map(([dx,dy],j)=>(
          <rect key={j} x={sx+dx*29-4} y={sy+dy*29-4} width="8" height="8" fill="#fff6c0" opacity="0.45"/>
        ))}
        <rect x={sx-18} y={sy-18} width="36" height="36" fill="#ffe98a"/>
        <rect x={sx-11} y={sy-11} width="22" height="22" fill="#fffdf0"/>
      </g>

      {cloud("c1",24,Math.round(H*0.30),0.9)}
      {cloud("c2",150,Math.round(H*0.10),0.75)}
      {cloud("c3",268,Math.round(H*0.36),0.6)}

      {/* far stepped range */}
      {idx.map(i=>{ const rh=2+Math.round(2.2+2.2*Math.sin(i*0.29+0.6)); const top=H-(4+rh)*B;
        return <rect key={`r1${i}`} x={i*B} y={top} width={B} height={(4+rh)*B-3*B} fill="#4a7699" opacity="0.62"/>; })}
      {/* nearer range */}
      {idx.map(i=>{ const rh=1+Math.round(1.5+1.5*Math.sin(i*0.4+2.4)); const top=H-(3+rh)*B;
        return <rect key={`r2${i}`} x={i*B} y={top} width={B} height={(3+rh)*B-3*B} fill="#2e4c6b" opacity="0.8"/>; })}

      {tree("t1",5,3)}
      {tree("t2",22,2)}

      {/* grass / dirt / stone columns */}
      {idx.map(i=>{ const top=topAt(i); return (
        <g key={`c${i}`}>
          <rect x={i*B} y={top}     width={B} height={B}            fill="url(#pGrass)"/>
          <rect x={i*B} y={top+B}   width={B} height={B}            fill="url(#pDirt)"/>
          <rect x={i*B} y={top+B*2} width={B} height={H-(top+B*2)}  fill="url(#pStone)"/>
        </g>); })}

      {/* a little buried ore, because why not */}
      {[2,11,17,25].map(i=>{ const y=topAt(i)+B*2+4; if (y>=H-10) return null; return (
        <g key={`o${i}`}>
          <rect x={i*B+4} y={y}   width="8" height="8" fill="#63cde4"/>
          <rect x={i*B+6} y={y+2} width="4" height="4" fill="#e0fbff"/>
        </g>); })}

      {grid}
    </svg>
  );
}

function Scene({ T, height=150 }) {
  if (T.blocky) return <BlockScene H={height}/>;
  if (T.banner) {
    // A theme can supply its own artwork for the hero instead of a ridgeline.
    const stars2 = T.stars ? Array.from({length:30},(_,i)=>{
      const x = ((i*83) % 430); const y = ((i*41) % Math.max(40, height-60));
      const r = 0.5 + ((i*11)%10)/12;
      return <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.25 + ((i*7)%6)/12}/>;
    }) : null;
    return (
      <svg width="100%" height={height} viewBox={`0 0 430 ${height}`} preserveAspectRatio="xMidYMax slice"
        style={{display:"block",position:"absolute",bottom:0,left:0,right:0,pointerEvents:"none"}}>
        {stars2}
        {/* Sits high enough that your character stands in front of the line, not inside it */}
        <image href={T.banner} x="0" y={height*0.02} width="430" height={height*0.66}
          preserveAspectRatio="xMidYMid meet" style={{imageRendering:"pixelated"}}/>
      </svg>
    );
  }
  // deterministic star field
  const stars = T.stars ? Array.from({length:26},(_,i)=>{
    const x = ((i*73) % 430); const y = ((i*37) % Math.max(40, height-70));
    const r = 0.6 + ((i*13)%10)/10;
    return <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity={0.3 + ((i*7)%6)/10}/>;
  }) : null;
  return (
    <svg width="100%" height={height} viewBox={`0 0 430 ${height}`} preserveAspectRatio="xMidYMax slice"
      style={{display:"block",position:"absolute",bottom:0,left:0,right:0,pointerEvents:"none"}}>
      {stars}
      {T.ember ? (
        <>
          <circle cx="330" cy={height*0.28} r="70" fill={T.sun} opacity="0.10"/>
          <circle cx="330" cy={height*0.28} r="48" fill={T.sun} opacity="0.22"/>
          <circle cx="330" cy={height*0.28} r="28" fill={T.sun} opacity="0.95"/>
          <circle cx="330" cy={height*0.28} r="16" fill="#ffe2a8" opacity="0.9"/>
        </>
      ) : (
        <>
          <circle cx="330" cy={height*0.28} r="30" fill={T.sun} opacity="0.95"/>
          <circle cx="330" cy={height*0.28} r="48" fill={T.sun} opacity="0.18"/>
        </>
      )}
      {/* far ridge */}
      <polygon fill={T.m1} opacity="0.85" points={`0,${height} 0,${height*0.62} 55,${height*0.38} 110,${height*0.58} 170,${height*0.30} 235,${height*0.56} 300,${height*0.36} 365,${height*0.60} 430,${height*0.42} 430,${height}`}/>
      {/* mid ridge */}
      <polygon fill={T.m2} opacity="0.95" points={`0,${height} 0,${height*0.78} 70,${height*0.52} 140,${height*0.74} 215,${height*0.46} 290,${height*0.72} 360,${height*0.54} 430,${height*0.74} 430,${height}`}/>
      {/* near ridge */}
      <polygon fill={T.m3} points={`0,${height} 0,${height*0.88} 90,${height*0.70} 180,${height*0.90} 280,${height*0.66} 370,${height*0.88} 430,${height*0.80} 430,${height}`}/>
    </svg>
  );
}


// ══════════════════════════════════════════════════════════════════════════════
// SPIN GAME COMPONENTS
// ══════════════════════════════════════════════════════════════════════════════
const SLOT_SYMBOLS = ["🍒","🔔","💎","⭐","7️⃣","🪙","👑","🍀"];
// Shared payout ladder (gems). All three games draw from this so they're fair.
// Wheel: 8 segments, max 25, three zeros (real chance to lose). Order matters for layout.
const WHEEL_SEGMENTS = [25, 0, 15, 5, 20, 0, 10, 0];
const gemsToRarity = (g) => g>=25?"legendary":g>=20?"epic":g>=15?"rare":g>=5?"uncommon":"common";
// Slot: weighted so big wins are rare; max 25, average ~10, plenty of 0s.
const SLOT_PAYOUTS = [0,0,0,0,5,5,5,10,10,10,10,15,15,20,25]; // weighted pool

function SlotMachine({ state, onSettle }) {
  const reels = [0,1,2];
  const [finals, setFinals] = useState([0,0,0]);
  useEffect(()=>{
    if (state==="spinning") {
      const t = setTimeout(()=>{
        const gem = SLOT_PAYOUTS[Math.floor(Math.random()*SLOT_PAYOUTS.length)];
        if (gem > 0) {
          // win: three matching symbols (symbol picked by payout size)
          const sym = gem>=25?6 : gem>=20?2 : gem>=15?3 : gem>=10?0 : 5;
          setFinals([sym,sym,sym]);
        } else {
          // loss: deliberately mismatched
          setFinals([0,3,6]);
        }
        onSettle(gem, gemsToRarity(gem));
      }, 2200);
      return ()=>clearTimeout(t);
    }
  }, [state]);
  return (
    <div style={{display:"flex",gap:10,justifyContent:"center"}}>
      {reels.map(ri=>{
        const spinning = state==="spinning";
        return (
          <div key={ri} style={{width:72,height:88,borderRadius:16,overflow:"hidden",position:"relative",
            background:"rgba(0,0,0,0.45)",border:"2px solid rgba(255,255,255,0.18)"}}>
            {spinning ? (
              <div style={{position:"absolute",left:0,right:0,top:0,display:"flex",flexDirection:"column",alignItems:"center",
                animation:`reelSpin ${0.45+ri*0.18}s linear infinite`}}>
                {Array.from({length:24}).map((_,i)=>(
                  <div key={i} style={{fontSize:38,height:50,display:"flex",alignItems:"center"}}>{SLOT_SYMBOLS[i%SLOT_SYMBOLS.length]}</div>
                ))}
              </div>
            ) : (
              <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",
                fontSize:42,animation: state==="done"?"popIn .4s ease":"none"}}>
                {state==="done" ? SLOT_SYMBOLS[finals[ri]] : "❔"}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PrizeWheel({ state, onSettle }) {
  const n = WHEEL_SEGMENTS.length;
  const segAng = 360/n;
  const segColor = (g) => g>=25?"#f5b827" : g>=20?"#9b4dff" : g>=15?"#1d6ef2" : g>=10?"#10b981" : g>=5?"#e0115f" : "#2f2f47";
  const [rot, setRot] = useState(0);
  useEffect(()=>{
    if (state==="spinning") {
      const idx = Math.floor(Math.random()*n);
      const gem = WHEEL_SEGMENTS[idx];
      const target = 360*6 + (360 - (idx*segAng + segAng/2));
      requestAnimationFrame(()=>setRot(target));
      const t = setTimeout(()=>onSettle(gem, gemsToRarity(gem)), 2500);
      return ()=>clearTimeout(t);
    } else if (state==="ready") { setRot(0); }
  }, [state]);

  const R = 100, cx = 105, cy = 105;
  // Build each slice as an SVG path wedge. Slice i spans [i*segAng, (i+1)*segAng), measured from top (−90°).
  const polar = (deg, r) => {
    const a = (deg - 90) * Math.PI/180;
    return [cx + r*Math.cos(a), cy + r*Math.sin(a)];
  };
  const slices = WHEEL_SEGMENTS.map((g,i)=>{
    const a0 = i*segAng, a1 = (i+1)*segAng;
    const [x0,y0] = polar(a0, R), [x1,y1] = polar(a1, R);
    const large = segAng > 180 ? 1 : 0;
    const d = `M ${cx} ${cy} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
    const [lx,ly] = polar(a0 + segAng/2, R*0.66); // label position
    return { d, color:segColor(g), g, lx, ly };
  });

  return (
    <div style={{position:"relative",width:210,height:210,margin:"0 auto"}}>
      <div style={{position:"absolute",top:-6,left:"50%",transform:"translateX(-50%)",zIndex:3,fontSize:28,color:"#fff",filter:"drop-shadow(0 2px 3px #000)"}}>▼</div>
      <svg width="210" height="210" viewBox="0 0 210 210"
        style={{display:"block",borderRadius:"50%",boxShadow:"0 8px 30px rgba(0,0,0,0.45)",
          transition: state==="spinning" ? "transform 2.4s cubic-bezier(.12,.85,.2,1)" : "none",
          transform:`rotate(${rot}deg)`}}>
        {slices.map((s,i)=>(
          <g key={i}>
            <path d={s.d} fill={s.color} stroke="rgba(0,0,0,0.28)" strokeWidth="1.5"/>
            <text x={s.lx} y={s.ly} fill={s.g===0?"#8a8aa8":"#0d0a1a"} fontSize="19" fontWeight="900"
              textAnchor="middle" dominantBaseline="central"
              transform={`rotate(${(i+0.5)*segAng}, ${s.lx}, ${s.ly})`}>
              {s.g===0 ? "✕" : s.g}
            </text>
          </g>
        ))}
        <circle cx={cx} cy={cy} r={R} fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="5"/>
      </svg>
      <div style={{position:"absolute",left:"50%",top:"50%",transform:"translate(-50%,-50%)",width:42,height:42,borderRadius:"50%",
        background:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,boxShadow:"0 2px 8px #0007",zIndex:2}}>💎</div>
    </div>
  );
}

// Real, playable blackjack — hit / stand, beat the dealer for more gems
function deal() { return 1 + Math.floor(Math.random()*13); }
function cardLabel(v){ return v===1?"A":v===11?"J":v===12?"Q":v===13?"K":String(v); }
function cardVal(v){ return v===1?11:v>=11?10:v; }
function handTotal(cards){
  let t = cards.reduce((s,c)=>s+cardVal(c),0);
  let aces = cards.filter(c=>c===1).length;
  while (t>21 && aces>0){ t-=10; aces--; }
  return t;
}
function Blackjack({ state, onSettle }) {
  const [player, setPlayer] = useState([]);
  const [dealer, setDealer] = useState([]);
  const [phase, setPhase] = useState("idle"); // idle | player | reveal | over
  const settledRef = useRef(false);

  useEffect(()=>{
    if (state==="playing" && phase==="idle") {
      const p = [deal(), deal()], d = [deal(), deal()];
      setPlayer(p); setDealer(d); setPhase("player"); settledRef.current=false;
    }
    if (state==="ready") { setPlayer([]); setDealer([]); setPhase("idle"); settledRef.current=false; }
  }, [state]);

  const finish = (pl, dl) => {
    if (settledRef.current) return; settledRef.current = true;
    const pt = handTotal(pl), dt = handTotal(dl);
    let gem;
    if (pt>21) gem = 0;                 // bust
    else if (dt>21 || pt>dt) gem = 10;  // win
    else if (pt===dt) gem = 5;          // push
    else gem = 0;                       // loss
    setPhase("over");
    onSettle(gem, gemsToRarity(gem));
  };

  const hit = () => {
    const np = [...player, deal()];
    setPlayer(np);
    if (handTotal(np) >= 21) stand(np);
  };
  const stand = (pl) => {
    const usePl = Array.isArray(pl) ? pl : player;
    setPhase("reveal");
    let dl = [...dealer];
    const step = () => {
      if (handTotal(dl) < 17) { dl = [...dl, deal()]; setDealer([...dl]); setTimeout(step, 550); }
      else finish(usePl, dl);
    };
    setTimeout(step, 550);
  };

  const Card = ({c,i,hidden,red}) => (
    <div style={{width:44,height:62,borderRadius:9,background:hidden?"#4338ca":"#fff",color:red?"#dc2626":"#1c1430",
      display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,fontWeight:900,
      boxShadow:"0 3px 8px rgba(0,0,0,0.4)",animation:`cardDeal .35s ${i*0.1}s ease both`}}>
      {hidden ? "🂠" : cardLabel(c)}
    </div>
  );
  const showDealerHole = phase==="reveal" || phase==="over";

  if (state==="ready" || phase==="idle") {
    return <div style={{fontSize:13,color:FAINT,fontWeight:700,padding:"30px 0"}}>Press DEAL to play a hand.</div>;
  }
  return (
    <div style={{display:"flex",flexDirection:"column",gap:14,alignItems:"center"}}>
      <div>
        <div style={{fontSize:9,fontWeight:800,color:FAINT,marginBottom:5,letterSpacing:1}}>
          DEALER {showDealerHole ? `· ${handTotal(dealer)}` : ""}
        </div>
        <div style={{display:"flex",gap:7}}>
          {dealer.map((c,i)=><Card key={i} c={c} i={i} hidden={i===1 && !showDealerHole} red={[1].includes(c)||false}/>)}
        </div>
      </div>
      <div>
        <div style={{fontSize:9,fontWeight:800,color:"#4ade80",marginBottom:5,letterSpacing:1}}>
          YOU · {handTotal(player)} {phase==="over" && handTotal(player)>21 ? "· BUST" : ""}
          {phase==="over" && handTotal(player)===21 && player.length===2 ? "· BLACKJACK!" : ""}
        </div>
        <div style={{display:"flex",gap:7}}>
          {player.map((c,i)=><Card key={i} c={c} i={i} red={[1].includes(c)||false}/>)}
        </div>
      </div>
      {phase==="player" && (
        <div style={{display:"flex",gap:10,marginTop:4}}>
          <button onClick={hit} style={{background:"#fff",color:"#1c1430",border:"none",borderRadius:14,padding:"11px 26px",fontSize:14,fontWeight:900,cursor:"pointer",fontFamily:"ui-rounded,sans-serif"}}>HIT</button>
          <button onClick={()=>stand()} style={{background:"rgba(255,255,255,0.16)",color:"#fff",border:"none",borderRadius:14,padding:"11px 26px",fontSize:14,fontWeight:900,cursor:"pointer",fontFamily:"ui-rounded,sans-serif"}}>STAND</button>
        </div>
      )}
    </div>
  );
}

// Small preview thumbnail for a shop item
function ShopPreview({ item }) {
  if (item.type === "pet") {
    const els = []; let kk = 0;
    drawPet(els, item.art, item.color, 7.5, 8.0, 3.4, ()=>kk++);
    return <svg width="58" height="58" viewBox="0 0 51 51" style={{overflow:"visible"}}>{els}</svg>;
  }
  if (item.type === "aura") {
    const c = item.color || "#f5b827";
    if (item.auraShape==="saiyan") return <div style={{width:30,height:30,borderRadius:"50%",background:`radial-gradient(circle,${c} 20%,transparent 72%)`,boxShadow:`0 0 12px ${c}`}}/>;
    if (item.auraShape==="cloud") return <div style={{width:36,height:26,borderRadius:"48% 48% 42% 42%",background:`radial-gradient(ellipse at 50% 30%, ${c}, ${c}99 55%, transparent)`,boxShadow:`inset 0 -4px 6px rgba(0,0,0,0.4), 0 0 8px ${c}66`}}/>;
    if (item.auraShape==="electric") return <div style={{position:"relative",width:34,height:34,display:"flex",alignItems:"center",justifyContent:"center"}}><div style={{position:"absolute",width:12,height:12,borderRadius:"50%",background:c,boxShadow:`0 0 8px ${c}`}}/>{[0,60,120,180,240,300].map(d=><div key={d} style={{position:"absolute",width:2,height:14,background:c,transformOrigin:"center",transform:`rotate(${d}deg) translateY(-9px)`,boxShadow:`0 0 4px ${c}`}}/>)}</div>;
    if (item.auraShape==="halo") return <div style={{width:30,height:30,borderRadius:"50%",border:`3px solid ${c}`,boxShadow:`0 0 10px ${c}`}}/>;
    if (item.auraShape==="orbit") return <div style={{position:"relative",width:34,height:24}}>{[20,140,260].map((d,i)=><div key={d} style={{position:"absolute",left:"50%",top:"50%",width:6,height:6,borderRadius:"50%",background:c,boxShadow:`0 0 6px ${c}`,transform:`translate(-50%,-50%) rotate(${d}deg) translateX(13px)`}}/>)}<div style={{position:"absolute",left:"50%",top:"50%",width:8,height:8,borderRadius:"50%",background:c,opacity:0.4,transform:"translate(-50%,-50%)"}}/></div>;
  }
  // cape — color swatch
  return <div style={{width:30,height:30,borderRadius:"50%",background:item.color||"#888",border:"2px solid rgba(255,255,255,0.3)"}}/>;
}

// ══════════════════════════════════════════════════════════════════════════════
// DAILY BADGES — four ranks earned by how much of the day's mission load you clear
// ══════════════════════════════════════════════════════════════════════════════
// The Sharingan's pattern assembles across the day and the eye opens only at
// the end: one tomoe, two, all three, and then the eye awakens around them.
// Nothing below 100% is an eye, and the eye itself is the plain three-tomoe
// Sharingan — never a Mangekyo.
const BADGE_TIERS = [
  { t:1, need:25,  tomoe:1, name:"FIRST TOMOE",  lore:"A quarter cleared",     base:"#b0672c", light:"#e69a52", dark:"#5f330f" },
  { t:2, need:50,  tomoe:2, name:"SECOND TOMOE", lore:"Half the day held",     base:"#8fa3b8", light:"#dde7f1", dark:"#42505f" },
  { t:3, need:75,  tomoe:3, name:"THE PATTERN",  lore:"Three quarters down",   base:"#e0a52a", light:"#ffd873", dark:"#7d5206" },
  { t:4, need:100, tomoe:3, name:"SHARINGAN",    lore:"Nothing left standing", base:"#ff8c1a", light:"#ffeab0", dark:"#9c4007" },
];
function badgeTierFor(pct) {
  if (pct == null) return 0;
  if (pct >= 100) return 4;
  if (pct >= 75)  return 3;
  if (pct >= 50)  return 2;
  if (pct >= 25)  return 1;
  return 0;
}
const BADGE_SHIELD = "M20 3.5 L34.5 8.4 V19.6 C34.5 28.4 27.8 34.6 20 36.8 C12.2 34.6 5.5 28.4 5.5 19.6 V8.4 Z";

function DayBadge({ tier, size=32, earned=true, pulse=false }) {
  const b = BADGE_TIERS[tier-1];
  if (!b) return null;
  const id = `bdg${tier}`;
  const rivet = (x,y)=><circle key={`${x}-${y}`} cx={x} cy={y} r="1.05" fill={b.light} opacity="0.85"/>;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" style={{
      display:"block", overflow:"visible",
      opacity: earned ? 1 : 0.22,
      filter: earned
        ? `drop-shadow(0 0 ${tier>=4?8:tier>=3?5:3}px ${b.base}bb)`
        : "grayscale(1) brightness(0.6)",
      animation: (earned && pulse && tier===4) ? "glowPulse 1.8s ease-in-out infinite" : "none",
    }}>
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor={b.light}/>
          <stop offset="0.48" stopColor={b.base}/>
          <stop offset="1" stopColor={b.dark}/>
        </linearGradient>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.5"/>
          <stop offset="0.42" stopColor="#ffffff" stopOpacity="0.05"/>
          <stop offset="1" stopColor="#000000" stopOpacity="0.26"/>
        </linearGradient>
        <radialGradient id={`${id}c`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ffffff"/>
          <stop offset="0.55" stopColor={b.light}/>
          <stop offset="1" stopColor={b.base} stopOpacity="0"/>
        </radialGradient>
        {/* the iris — hot at the centre, deepening to near-black at the rim,
            which is what gives the eye its depth instead of a flat red disc */}
        <radialGradient id={`${id}e`} cx="0.5" cy="0.46" r="0.56">
          <stop offset="0" stopColor="#ff4a2e"/>
          <stop offset="0.42" stopColor="#e5101b"/>
          <stop offset="1" stopColor="#7a0008"/>
        </radialGradient>
      </defs>

      {/* RANK 4 — radiant crown of rays */}
      {tier===4 && (
        <g opacity="0.9">
          {[0,30,60,90,120,150,180,210,240,270,300,330].map(ang=>(
            <rect key={ang} x="19.35" y="-2.4" width="1.3" height="5.4" rx="0.65"
              fill={b.light} transform={`rotate(${ang} 20 20)`}/>
          ))}
        </g>
      )}

      {/* the shield plate */}
      <path d={BADGE_SHIELD} fill={`url(#${id}f)`} stroke={b.dark} strokeWidth="1.7"/>
      <path d={BADGE_SHIELD} fill={`url(#${id}g)`}/>

      {/* RANK 2+ — riveted rim */}
      {tier>=2 && <g>{rivet(20,6.6)}{rivet(9.4,10.6)}{rivet(30.6,10.6)}</g>}
      {tier>=3 && <g>{rivet(7.6,21)}{rivet(32.4,21)}</g>}

      {/* ── 25 / 50 / 75% · the pattern assembling ── tomoe on their ring and
           nothing else. No eye until the day is actually cleared. */}
      {tier<4 && (
        <g>
          <circle cx="20" cy="21.3" r="9.0" fill={b.dark} opacity="0.58"/>
          <circle cx="20" cy="21.3" r="5.2" fill="none" stroke={b.light}
            strokeWidth="0.5" opacity="0.45"/>
          <g stroke={b.dark} strokeWidth="0.13" strokeLinejoin="round">
            {tomoeRing("ti", 20, 21.3, 4.7, 2.8, "#ffffff", b.tomoe)}
          </g>
        </g>
      )}

      {/* ── 100% · the Sharingan ── a red iris inside a heavy black rim, the
           three tomoe out on the ring, a small pupil. No white of the eye and
           no gap at the centre: that is the shape in the reference. */}
      {tier===4 && (
        <g>
          <circle cx="20" cy="21.3" r="9.7" fill="#0a0406"/>
          <circle cx="20" cy="21.3" r="8.45" fill={`url(#${id}e)`}/>
          <circle cx="20" cy="21.3" r="5.2" fill="none" stroke="#0a0406" strokeWidth="0.5"/>
          {tomoeRing("ts", 20, 21.3, 4.7, 2.8, "#0a0406", 3)}
          <circle cx="20" cy="21.3" r="1.7" fill="#0a0406"/>
        </g>
      )}

    </svg>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// THE RIVAL — he trains every day whether you do or not.
// ══════════════════════════════════════════════════════════════════════════════
const RIVAL_NAME = "KAEDO";
const ARC_TITLES = ["the Unproven","the Relentless","the Ashen","the Undimmed","the Inevitable"];
const arcTitle = (arc) => ARC_TITLES[Math.min(ARC_TITLES.length-1, Math.max(0,(arc||1)-1))];
const arcStage = (arc) => Math.min(4, Math.max(0, (arc||1)-1));

function kaedoArtSVG(stage) {
  const A  = ["#7a3fd6","#9a3fd6","#c23fa8","#e0432f","#ffb020"][stage] || "#7a3fd6";
  const A2 = ["#2a1050","#331055","#560f42","#5c1208","#6b3d04"][stage] || "#2a1050";
  return `
<defs>
 <radialGradient id="au" cx="0.5" cy="0.55" r="0.52"><stop offset="0" stop-color="${A}" stop-opacity="0.5"/><stop offset="0.45" stop-color="${A}" stop-opacity="0.2"/><stop offset="1" stop-color="${A2}" stop-opacity="0"/></radialGradient>
 <linearGradient id="hg" x1="0" y1="0" x2="0.3" y2="1"><stop offset="0" stop-color="#eef0f7"/><stop offset="0.45" stop-color="#b3b9cc"/><stop offset="1" stop-color="#5e6479"/></linearGradient>
 <linearGradient id="cg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#2b2f45"/><stop offset="0.55" stop-color="#181b2a"/><stop offset="1" stop-color="#0b0d15"/></linearGradient>
 <linearGradient id="pg" x1="0" y1="0" x2="0.5" y2="1"><stop offset="0" stop-color="#5a6180"/><stop offset="0.5" stop-color="#343a52"/><stop offset="1" stop-color="#191d2c"/></linearGradient>
 <linearGradient id="sg" x1="0" y1="0" x2="0.3" y2="1"><stop offset="0" stop-color="#e8c4a2"/><stop offset="1" stop-color="#b98a66"/></linearGradient>
 <linearGradient id="kg" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="#78202e"/><stop offset="1" stop-color="#280910"/></linearGradient>
</defs>
<ellipse cx="190" cy="160" rx="165" ry="145" fill="url(#au)"/>
${[[86,246,4],[108,270,3],[272,250,4],[294,272,3],[70,206,3],[308,212,4],[128,288,3],[252,292,3]].map(([x,y,s],i)=>`<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="${A}" opacity="${0.45+0.06*i}"/>`).join("")}
<path d="M190 118 L302 170 L320 294 L256 278 L190 252 L124 278 L60 294 L78 170 Z" fill="url(#kg)"/>
<path d="M190 128 L288 174 L302 288 L252 272 L190 248 Z" fill="#000" opacity="0.25"/>
<path d="M190 124 L268 160 L284 294 L96 294 L112 160 Z" fill="url(#cg)"/>
<path d="M146 152 L190 132 L234 152 L228 190 L190 170 L152 190 Z" fill="url(#pg)" stroke="#080a10" stroke-width="2"/>
<path d="M94 162 C102 142 134 138 146 152 L140 200 C118 204 98 192 94 174 Z" fill="url(#pg)" stroke="#080a10" stroke-width="2"/>
<path d="M286 162 C278 142 246 138 234 152 L240 200 C262 204 282 192 286 174 Z" fill="url(#pg)" stroke="#080a10" stroke-width="2"/>
<path d="M102 168 L138 160 M278 168 L242 160" stroke="${A}" stroke-width="3.5" opacity="0.9"/>
<path d="M190 198 L205 215 L190 246 L175 215 Z" fill="${A}"/>
<path d="M190 206 L198 216 L190 234 L182 216 Z" fill="#fff" opacity="0.5"/>
<path d="M172 116 h36 v28 h-36 z" fill="#a87a58"/>
<!-- head: longer jaw, pointed chin -->
<path d="M190 36 C219 36 237 58 237 86 C237 104 232 120 222 130 L190 142 L158 130 C148 120 143 104 143 86 C143 58 161 36 190 36 Z" fill="url(#sg)"/>
<!-- hair cap, swept back -->
<path d="M141 104 C134 56 157 26 190 26 C223 26 246 56 239 104 L233 80 C219 68 161 68 147 80 Z" fill="url(#hg)"/>
<!-- upward-swept spikes -->
<path d="M152 40 L128 8 L174 30 Z" fill="url(#hg)"/>
<path d="M176 30 L166 2 L200 24 Z" fill="url(#hg)"/>
<path d="M204 28 L218 2 L224 34 Z" fill="url(#hg)"/>
<path d="M226 38 L252 10 L238 48 Z" fill="url(#hg)"/>
<!-- long side strands -->
<path d="M144 88 L128 156 L148 146 L153 98 Z" fill="url(#hg)"/>
<path d="M236 88 L252 156 L232 146 L227 98 Z" fill="url(#hg)"/>
<!-- heavy brow shadow -->
<path d="M147 80 C165 70 215 70 233 80 L231 96 C214 84 166 84 149 96 Z" fill="#000" opacity="0.42"/>
<!-- narrow angled eyes -->
<path d="M152 88 L183 94 L181 103 L154 99 Z" fill="#100c18"/>
<path d="M228 88 L197 94 L199 103 L226 99 Z" fill="#100c18"/>
<rect x="163" y="93" width="12" height="6.5" fill="${A}"/>
<rect x="205" y="93" width="12" height="6.5" fill="${A}"/>
<rect x="167" y="93" width="3" height="6.5" fill="#07050c"/>
<rect x="210" y="93" width="3" height="6.5" fill="#07050c"/>
<!-- hard angled brows -->
<path d="M148 76 L186 88 L184 94 L147 83 Z" fill="#5e6479"/>
<path d="M232 76 L194 88 L196 94 L233 83 Z" fill="#5e6479"/>
<!-- scar across the right eye -->
<path d="M222 62 L214 116" stroke="#9c5d44" stroke-width="3.5" opacity="0.9"/>
<path d="M222 62 L214 116" stroke="#c98a6d" stroke-width="1.2" opacity="0.7"/>
<path d="M190 100 L185 114 h10 z" fill="#a8734f" opacity="0.65"/>
<!-- flat hard mouth, faint downturn -->
<path d="M173 126 L207 122" stroke="#6b3f2c" stroke-width="3.5" stroke-linecap="round"/>
<path d="M173 126 L170 122 M207 122 L210 127" stroke="#6b3f2c" stroke-width="3" stroke-linecap="round"/>
<g transform="rotate(-24 300 200)">
 <rect x="294" y="86" width="15" height="134" fill="#c6cde0"/>
 <rect x="294" y="86" width="5" height="134" fill="#ffffff" opacity="0.65"/>
 <path d="M294 86 L301.5 62 L309 86 Z" fill="#eaf0fa"/>
 <rect x="281" y="220" width="41" height="10" rx="3" fill="${A}"/>
 <rect x="297" y="230" width="9" height="26" fill="#252a3c"/>
</g>`;
}
function KaedoArt({ stage, style }) {
  return (
    <svg viewBox="0 0 380 300" style={style} preserveAspectRatio="xMidYMid meet"
      dangerouslySetInnerHTML={{ __html: kaedoArtSVG(stage) }}/>
  );
}

// Your strength is every rep you have ever actually done. Nothing else moves it.
function playerPowerOf(d) {
  let reps = 0;
  (d.tasks||[]).forEach(t=>{
    Object.values(t.completions||{}).forEach(v=>{ reps += (v===true ? 1 : (Number(v)||0)); });
  });
  return Math.round(reps * 14);
}
// What you've earned per day lately — used to keep him just barely ahead.
function recentDailyGain(d) {
  const today = dayNow();
  let reps = 0;
  for (let i=0;i<14;i++) {
    const k = dateKey(new Date(today.getFullYear(), today.getMonth(), today.getDate()-i));
    (d.tasks||[]).forEach(t=>{ const v=(t.completions||{})[k]; reps += (v===true?1:(Number(v)||0)); });
  }
  return (reps * 14) / 14;
}

// ── TRANSFORMATIONS ───────────────────────────────────────────────────────────
const FORMS = [
  { n:0, at:0,     name:"SQUIRE",      aura:null,      line:"Untested." },
  { n:1, at:1200,  name:"KINDLED",     aura:"#ff8a3c", line:"Something caught." },
  { n:2, at:3600,  name:"TEMPERED",    aura:"#4fc3f7", line:"The shaking stopped." },
  { n:3, at:8000,  name:"ASCENDANT",   aura:"#b06bff", line:"The air moves around you now." },
  { n:4, at:16000, name:"RADIANT",     aura:"#ffd24a", line:"They can see you from the wall." },
  { n:5, at:32000, name:"TRANSCENDENT",aura:"#ffffff", line:"There is no one left above you." },
];
const formFor = (pw) => { let f = FORMS[0]; FORMS.forEach(x=>{ if (pw >= x.at) f = x; }); return f; };
const nextForm = (pw) => FORMS.find(x=>x.at > pw) || null;

// ── THE ARC — one chapter for each day you clear everything ────────────────────
const STORY = [
  { t:"The Notice Board", b:"You were not the only one reading it.\n\nHe stood at the far end of the board with his arms folded, silver hair catching the torchlight, and he did not look at you once. He read the same posting you did. He tore it down before you could reach for it.\n\n\"You were slow,\" he said, not unkindly. \"That's all it was.\"\n\nBy the time you found your voice he was already through the gate." },
  { t:"What He Left Behind", b:"The training yard was empty at dawn, but the dummies were splintered and the sand was churned in a wide arc, over and over, the same six steps.\n\nThe quartermaster shrugged. \"He's been here since the fourth bell.\"\n\n\"Every day?\"\n\n\"Every day you haven't.\"" },
  { t:"The First Word", b:"He caught you on the stair and looked you over like a blade he was deciding whether to buy.\n\n\"Kaedo,\" he said. \"You'll want the name. You'll be saying it a lot.\"\n\n\"Why would I say it?\"\n\n\"Because you'll be explaining to people why you're behind me.\" He shrugged. \"Or you won't. Either way, I'll be up before you tomorrow.\"" },
  { t:"The Gap", b:"There is a board in the hall where they chalk the numbers.\n\nYou stopped looking at yours weeks ago. You looked tonight. His was higher, and it had been higher long enough that someone had stopped bothering to erase the space between.\n\nSomeone had drawn a small line through the gap, the way you mark a distance on a map. A day's walk. That is all it was. A day's walk." },
  { t:"He Trains in the Rain", b:"You went to the yard expecting it empty.\n\nHe was there in it, soaked through, running the same six steps. He did not stop when he saw you. He did not speed up either. He just kept going, like the weather was a rumour he had not heard.\n\n\"You came out in this,\" he said eventually. It was not a compliment. It was a data point, and he filed it." },
  { t:"The Honest Question", b:"\"Do you ever not want to?\" you asked him.\n\nHe stopped. Actually stopped, for the first time.\n\n\"Every morning,\" he said. \"Every single one. I used to wait until I wanted to.\" He picked his sword back up. \"I was very weak for a very long time.\"" },
  { t:"Closing", b:"The chalk line got shorter.\n\nNobody announced it. The hall did not go quiet. But the quartermaster looked at the board twice, and when he caught you watching he pretended he had not.\n\nKaedo said nothing at all that week, which was its own kind of announcement." },
  { t:"The Bad Week", b:"You lost four days. It happens.\n\nHe did not gloat. That was somehow worse. He simply trained, and the gap reopened, and when you finally came back to the yard he handed you a practice blade without comment.\n\n\"You think I am angry,\" he said.\n\n\"Aren't you?\"\n\n\"I am relieved. I thought you had stopped.\"" },
  { t:"Within Reach", b:"The numbers are close enough now that people have started watching the board in the evenings.\n\nHe has noticed. He has begun rising earlier. You have begun rising earlier than that.\n\nNeither of you has said a word about it. There is nothing to say about it. There is only the yard, and the six steps, and the chalk." },
  { t:"The Duel", b:"He was waiting at the gate with two blades and no expression.\n\n\"Today,\" he said.\n\n\"Today.\"\n\nHe threw you one. \"I want you to know something before we start. I did not train to beat you.\" He set his feet. \"I trained so that beating me would be worth something.\"" },
  { t:"After", b:"You won.\n\nYou sat in the churned sand a long while afterward and it did not feel the way you thought it would. It felt quiet. It felt like a Tuesday.\n\nHe sat down next to you, breathing hard, and laughed once, a short surprised sound, like he had found money in an old coat.\n\n\"Right,\" he said. \"Again, then. From higher up.\"" },
  { t:"From Higher Up", b:"He is training again. Of course he is.\n\nThe difference is that now you know exactly what it cost him to get where he was, because you paid the same price to get there.\n\nHe is further ahead than he was when you started. He is also, for the first time, looking over his shoulder." },
];

// Days since you last gave in. The streak that matters for something you are
// trying to stop is the one you are NOT doing.
function cleanDays(task, todayStr) {
  if (!task) return 0;
  const start = task.createdAt || null;
  const cur = new Date((todayStr || dateKey()) + "T12:00:00");
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const dk = dateKey(cur);
    if (start && dk < start) break;
    if (getReps(task, dk) > 0) break;
    n++;
    cur.setDate(cur.getDate() - 1);
  }
  return n;
}

// ── MISSED DAYS IN A ROW ────────────────────────────────────────────────────
// The mirror of getStreak: scheduled days missed, counting back from
// YESTERDAY. Today is left out because the day is not over — an unfinished
// mission is not yet a missed one. A frozen day neither counts nor breaks the
// run, which is the same shield it gives the streak and the nightly decay.
function missedStreak(task, todayStr) {
  if (!task) return 0;
  const cur = new Date((todayStr || dateKey()) + "T12:00:00");
  cur.setDate(cur.getDate() - 1);
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const dk = dateKey(cur);
    if ((task.createdAt || "0000-00-00") > dk) break;
    if (isScheduledOn(task, dk)) {
      if (isCompletedOn(task, dk)) break;
      if (!(task.frozen||{})[dk]) n++;
    }
    cur.setDate(cur.getDate() - 1);
  }
  return n;
}
// A goal can be set to hand its dojutsu back. Off by default, so an eye you
// have already earned is never taken away by an update.
const GOAL_LOSS_MAX = 14;
const goalLossOn   = (g) => !!(g && g.lossOn);
const goalLossDays = (g) => Math.max(1, Math.min(GOAL_LOSS_MAX, parseInt(g && g.lossDays) || 1));

// ── PERFECT DAYS BY MONTH ───────────────────────────────────────────────────
// A Sharingan is the 100% badge, so counting them is counting the days every
// scheduled mission was cleared. Module scope because the monthly reckoning
// runs inside migrate, long before the component exists.
const monthKey = (dt) => `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}`;
function dayPctOf(d, dk) {
  let total = 0, done = 0;
  (d.tasks||[]).forEach(t=>{
    if (!isDailyDueOn(t, dk, d.categories)) return;
    total++;
    if (isWonOn(t, dk)) done++;
  });
  // null when nothing essential was scheduled: a day of only small stuff has
  // no score rather than a free 100%.
  return total ? Math.round((done/total)*100) : null;
}
function sharinganInMonth(d, year, month0) {
  const last = new Date(year, month0 + 1, 0).getDate();
  let n = 0;
  for (let day = 1; day <= last; day++) {
    if (dayPctOf(d, dateKey(new Date(year, month0, day))) === 100) n++;
  }
  return n;
}

// ── TAILED BEASTS ───────────────────────────────────────────────────────────
// Ten places to stand: five down the left of the scene, five down the right.
// They sit OUTSIDE the character sprite so nothing about his position changes.
const PET_SLOTS = ["L1","L2","L3","L4","L5","R1","R2","R3","R4","R5"];
const PET_KEEP_MAX = 31;
const petKeepOf = (wallet, id) => ((wallet||{}).petKeep||{})[id] || null;
const petSlotOf = (wallet, id) => {
  const sl = (wallet||{}).petSlots || {};
  return PET_SLOTS.find(k => sl[k] === id) || null;
};
// The first of the month is the reckoning: every beast set to need N perfect
// days is measured against the month just gone, and leaves if it came up
// short. Stamped by month so it fires once even if the app sat closed for
// weeks — and when several months were missed they are judged in order, oldest
// first, so a beast lost in March is not re-tested in April.
function runBeastUpkeep(d) {
  const now = dayNow();
  const nowKey = monthKey(now);
  const stamp = ((d.flags||{}).beastMonth) || null;
  if (!stamp) return { ...d, flags: { ...(d.flags||{}), beastMonth: nowKey } };
  if (stamp === nowKey) return d;

  const keep = (d.wallet||{}).petKeep || {};
  const earned = (d.wallet||{}).petEarned || {};
  let owned = [...(((d.wallet||{}).owned)||[])];
  const slots = { ...((d.wallet||{}).petSlots||{}) };
  let pet = (d.wallet||{}).pet || null;
  const lost = [];

  const [sy, sm] = stamp.split("-").map(Number);
  const cur = new Date(sy, sm - 1, 1);
  const guard = new Date(now.getFullYear(), now.getMonth(), 1);
  for (let i = 0; i < 60 && cur < guard; i++) {
    const got = sharinganInMonth(d, cur.getFullYear(), cur.getMonth());
    PETS.forEach(p=>{
      const k = keep[p.id];
      if (!k || !k.on) return;
      if (!owned.includes(p.id)) return;
      // He answered during this month (or later) — that month is his, won.
      // Only the months he started already standing are ones he has to hold.
      const since = earned[p.id];
      if (since && since.slice(0,7) >= monthKey(cur)) return;
      if (got >= Math.max(1, Math.min(PET_KEEP_MAX, k.need || 1))) return;
      owned = owned.filter(x => x !== p.id);
      delete earned[p.id];
      PET_SLOTS.forEach(sk=>{ if (slots[sk] === p.id) slots[sk] = null; });
      if (pet === p.id) pet = null;
      lost.push({ id:p.id, name:p.name, need:k.need, got, month: monthKey(cur) });
    });
    cur.setMonth(cur.getMonth() + 1);
  }
  return { ...d,
    wallet: { ...(d.wallet||{}), owned, petSlots: slots, pet, petEarned: earned },
    flags: { ...(d.flags||{}), beastMonth: nowKey,
             beastLost: lost.length ? lost : null } };
}

// ── TODAY'S RUNNING ORDER ───────────────────────────────────────────────────
// A number you pin to a mission for one day. It lives as a single list against
// a single date, not as a field on each mission — which is what gives both of
// the behaviours asked for without any extra bookkeeping: clearing #1 slides
// #2 up into its place, and a new date arrives with the list already empty.
// (`task.order` is something else entirely: the permanent manual sort on the
// Missions page. These two never touch.)
const ORDER_MAX = 20;
// Every day the planner can reach: today first, then the next seven.
function orderPlannerDays() {
  const t = dateKey();
  return Array.from({length: ORDER_AHEAD_DAYS + 1}, (_,i) => addDays(t, i));
}
function dayOrderIds(d, dk) {
  const o = d && d.dayOrder;
  if (!o || typeof o !== "object") return [];
  // Tolerates the old single-day shape too, so a render that happens before
  // migrate has run does not come back empty and wipe the list on screen.
  const ids = Array.isArray(o[dk]) ? o[dk]
            : (o.date === dk && Array.isArray(o.ids)) ? o.ids
            : null;
  if (!ids) return [];
  return ids.filter(id => (d.tasks||[]).some(t => t.id === id));
}
// Writing one day's list without touching the others, and dropping the key
// entirely when it empties so the map stays as small as the planner needs.
function dayOrderWith(d, dk, ids) {
  const base = (d && d.dayOrder && typeof d.dayOrder === "object"
                && !Array.isArray(d.dayOrder.ids)) ? d.dayOrder : {};
  const next = { ...base };
  if (ids && ids.length) next[dk] = ids; else delete next[dk];
  return next;
}
// Ranks are dense: 1..N with no gaps, counting only what is still open. A
// cleared mission keeps its place in the list and reports 0, so un-clearing it
// puts every number back exactly where it was.
function dayOrderRanks(d, dk) {
  const map = {};
  let n = 0;
  dayOrderIds(d, dk).forEach(id => {
    const t = (d.tasks||[]).find(x => x.id === id);
    if (!t) return;
    map[id] = isCompletedOn(t, dk) ? 0 : ++n;
  });
  return map;
}
// Numbering a mission in TODAY'S ORDER should MOVE it, not just badge it.
// Ordered missions lead, in the order they were numbered; everything else
// keeps the order it already had, underneath them.
function byDayOrder(ranks) {
  return (x, y) => {
    // dayOrderRanks gives a cleared mission rank 0 and renumbers the open ones
    // from 1, so one you have finished leaves the running order and falls in
    // with the unordered rest instead of holding the top spot all day.
    const rx = ranks[x.id] > 0 ? ranks[x.id] : Infinity;
    const ry = ranks[y.id] > 0 ? ranks[y.id] : Infinity;
    if (rx !== ry) return rx - ry;
    return (x.order ?? 0) - (y.order ?? 0);
  };
}
// Insert so the mission lands on the rank actually tapped. The picker counts
// only open missions, so walk past the cleared ones; a rank past the end just
// means last, which is what makes a 20-button picker safe with three missions.
function dayOrderInsert(d, dk, tid, rank) {
  const ids = dayOrderIds(d, dk).filter(id => id !== tid);
  if (rank <= 0) return ids;
  let seen = 0, pos = ids.length;
  for (let i = 0; i < ids.length; i++) {
    const t = (d.tasks||[]).find(x => x.id === ids[i]);
    if (t && isCompletedOn(t, dk)) continue;
    seen++;
    if (seen === rank) { pos = i; break; }
  }
  ids.splice(pos, 0, tid);
  return ids;
}

// ══════════════════════════════════════════════════════════════════════════════
// DOJUTSU — eyes earned by holding a streak on one specific mission
// ══════════════════════════════════════════════════════════════════════════════
const EYES = [
  { id:"sharingan", name:"Sharingan" },
  { id:"mangekyo",  name:"Mangekyo" },
  { id:"byakugan",  name:"Byakugan" },
  { id:"rinnegan",  name:"Rinnegan" },
  { id:"tenseigan", name:"Tenseigan" },
  { id:"rinne",     name:"Rinne Sharingan" },
  { id:"sage",      name:"Sage Mode" },
];
const eyeById = (id) => EYES.find(e=>e.id===id) || null;

// ── WHICH EYE ────────────────────────────────────────────────────────────────
// A goal can awaken a dojutsu in one eye or both. "left" and "right" are from
// the viewer's side — the eye you see on the left of the screen is the left
// one — because that is what someone picking from a preview means by it.
// Ownership lives in wallet.eyeSides as { <eyeId>: {l, r} }; legacy saves only
// recorded "eye_<id>" in wallet.owned, which always meant both.
const goalSide    = (g) => (g && (g.side === "left" || g.side === "right")) ? g.side : "both";
const sideSlots   = (side) => side === "left" ? ["l"] : side === "right" ? ["r"] : ["l","r"];
const eyeOwnedOn  = (wallet, id, lr) => !!((((wallet||{}).eyeSides)||{})[id]||{})[lr];
const eyeOwnedAny = (wallet, id) => eyeOwnedOn(wallet,id,"l") || eyeOwnedOn(wallet,id,"r");
// Keep the legacy key shape for both-eye goals so existing locks keep holding
// and nothing already earned pays out a second time.
const eyeLockKey  = (tid, g) => `${tid}|${g.eye}` + (goalSide(g) === "both" ? "" : `|${goalSide(g)}`);
const SIDE_LABEL  = { both:"BOTH", left:"LEFT", right:"RIGHT" };
// Six goals per mission: three dojutsu, one eye at a time.
const MAX_GOALS = 6;

// The next dojutsu this mission is working toward, and how many more days of
// streak it needs — a countdown to look forward to rather than a goal count.
// Of several unearned goals it picks the nearest one. `streak` can be passed in
// where the caller already has it, since walking a streak is not free.
//   null            → this mission has no eye goals at all
//   { done:true }   → every goal on it is already awakened
//   { eye, left }   → `left` more days on `eye`
function nextEyeFor(task, wallet, streak) {
  const gs = (task && task.goals) || [];
  if (!gs.length) return null;
  const weekly = isWeekly(task);
  const st = (typeof streak === "number") ? streak : (weekly ? weeklyStreak(task) : getStreak(task));
  let best = null;
  gs.forEach(g=>{
    if (!g || !g.eye || !g.days) return;
    // A goal still counts as pending while any eye it covers is unawakened.
    const pending = sideSlots(goalSide(g)).some(lr=>!eyeOwnedOn(wallet, g.eye, lr));
    if (!pending) return;
    const left = Math.max(0, g.days - st);
    if (!best || left < best.left) best = { eye:g.eye, left, side:goalSide(g), weekly };
  });
  return best || { done:true };
}

// ── TODAY'S XP LEDGER ────────────────────────────────────────────────────────
// Everything scheduled for a given day, with exactly what it has paid, what it
// still would pay, and what tonight's decay will take if it is left undone.
// Weekly habits are excluded from the risk side: the decay engine only charges
// days a mission is scheduled on, and a weekly has no scheduled days, so one
// can never cost XP.
//
// The asymmetry worth knowing: GAINS are pro-rata (2 of 3 reps pays two thirds)
// but DECAY is all-or-nothing — anything short of the full target loses the
// whole penalty. That is what makes a part-finished day feel so expensive.
function dayLedger(d, dk) {
  const rows = [];
  let banked = 0, remaining = 0, atRisk = 0, atRiskCursed = 0, cursedCount = 0;
  (d.tasks||[]).forEach(t=>{
    if (!isDailyDueOn(t, dk, d.categories)) return;
    const target = t.targetReps || 1;
    const reps   = getReps(t, dk);
    const frozen = !!((t.frozen||{})[dk]);
    const done   = isWonOn(t, dk);
    // A forbidden mission banks nothing during the day: holding out is only
    // paid once the day is over, so what is clean reads as still to come.
    const gain   = taskGainOn(t, dk);
    const full   = t.vice ? gain : calcEarnedPoints(gain, target, target);
    const got    = t.vice ? 0 : calcEarnedPoints(gain, target, Math.min(reps, target));
    const left   = t.vice ? (done ? gain : 0) : Math.max(0, full - got);
    const risk   = (done || frozen) ? 0 : taskDecayOn(t, dk);
    banked += got; remaining += left; atRisk += risk;
    if (risk > 0 && isCursed(t)) { atRiskCursed += risk; cursedCount++; }
    rows.push({ id:t.id, name:t.name, reps, target, done, frozen,
                cursed:isCursed(t), importance:t.importance, got, left, risk, full });
  });
  // Worst first: the biggest thing still bleeding XP belongs at the top.
  rows.sort((a,b)=> (b.risk - a.risk) || (b.left - a.left) || a.name.localeCompare(b.name));
  return { rows, banked, remaining, atRisk, atRiskCursed, cursedCount };
}

function drawEye(els, id, ex, ey, r, nk, irisOnly) {
  const C=(x,y,rr,f,o)=>els.push(<circle key={nk()} cx={x} cy={y} r={rr} fill={f} opacity={o===undefined?1:o}/>);
  const RING=(x,y,rr,st,w)=>els.push(<circle key={nk()} cx={x} cy={y} r={rr} fill="none" stroke={st} strokeWidth={w}/>);
  const P=(d,f)=>els.push(<path key={nk()} d={d} fill={f}/>);
  // a tomoe: a comma — round head with a tail curling around the pupil
  // a tomoe: a round head with a short tapering tail — kept apart so three of
  // them read as three, not one blob
  const tomoe=(ang,rr,size,col)=>{
    const a=ang*Math.PI/180;
    const hx=ex+Math.cos(a)*rr, hy=ey+Math.sin(a)*rr;
    const px=Math.cos(a+Math.PI/2), py=Math.sin(a+Math.PI/2);
    const t=a+1.05;
    P(`M ${hx+px*size*0.95} ${hy+py*size*0.95}
       L ${ex+Math.cos(t)*rr*1.02} ${ey+Math.sin(t)*rr*1.02}
       L ${hx-px*size*0.95} ${hy-py*size*0.95} Z`, col);
    C(hx,hy,size,col);
  };
  if (!irisOnly) els.push(<ellipse key={nk()} cx={ex} cy={ey} rx={r*1.12} ry={r} fill="#f6f2ea"/>);
  if (id==="sharingan") {
    C(ex,ey,r*0.92,"#c2201f"); RING(ex,ey,r*0.92,"#6b0f0e",r*0.12);
    C(ex,ey,r*0.26,"#140606");
    [90,210,330].forEach(a=>tomoe(a,r*0.58,r*0.17,"#140606"));
  } else if (id==="mangekyo") {
    C(ex,ey,r*0.92,"#c2201f"); RING(ex,ey,r*0.92,"#6b0f0e",r*0.12);
    [0,120,240].forEach(a=>{
      const t=a*Math.PI/180;
      P(`M ${ex} ${ey} L ${ex+Math.cos(t)*r*0.88} ${ey+Math.sin(t)*r*0.88}
         Q ${ex+Math.cos(t+0.9)*r*0.95} ${ey+Math.sin(t+0.9)*r*0.95}
           ${ex+Math.cos(t+1.6)*r*0.5} ${ey+Math.sin(t+1.6)*r*0.5} Z`,"#140606");
    });
    C(ex,ey,r*0.2,"#140606");
  } else if (id==="rinnegan") {
    C(ex,ey,r*0.95,"#b9a7e6");
    [0.78,0.6,0.42,0.26].forEach(f=>RING(ex,ey,r*f,"#4b3a7a",r*0.085));
    C(ex,ey,r*0.13,"#2a1f47");
  } else if (id==="byakugan") {
    C(ex,ey,r*0.95,"#ece7f2"); RING(ex,ey,r*0.95,"#c8c0d8",r*0.09);
    C(ex,ey,r*0.4,"#dcd5e8",0.85);
    [[-1,-0.55],[-1,0.45],[1,-0.55],[1,0.45]].forEach(([dx,dy])=>
      els.push(<path key={nk()} d={`M ${ex+dx*r*0.52} ${ey+dy*r*0.55} q ${dx*r*0.26} ${dy*r*0.22} ${dx*r*0.42} ${dy*r*0.05}`}
        stroke="#a99bc4" strokeWidth={r*0.085} fill="none" strokeLinecap="round"/>));
  } else if (id==="tenseigan") {
    C(ex,ey,r*0.95,"#7fd4f0");
    [0,60,120,180,240,300].forEach(a=>{
      const t=a*Math.PI/180;
      P(`M ${ex} ${ey} Q ${ex+Math.cos(t-0.3)*r*0.8} ${ey+Math.sin(t-0.3)*r*0.8}
         ${ex+Math.cos(t)*r*0.92} ${ey+Math.sin(t)*r*0.92}
         Q ${ex+Math.cos(t+0.3)*r*0.8} ${ey+Math.sin(t+0.3)*r*0.8} ${ex} ${ey} Z`,"#1b5f86");
    });
    C(ex,ey,r*0.22,"#0d3350");
  } else if (id==="sage") {      // Sage Mode — an amber toad eye with a bar pupil
    C(ex,ey,r*0.95,"#e8b531");
    RING(ex,ey,r*0.95,"#8a5f08",r*0.1);
    C(ex,ey,r*0.62,"#f5d978");
    els.push(<rect key={nk()} x={ex-r*0.62} y={ey-r*0.2} width={r*1.24} height={r*0.4} rx={r*0.08} fill="#1d1403"/>);
    els.push(<rect key={nk()} x={ex-r*0.66} y={ey-r*0.46} width={r*1.32} height={r*0.14} rx={r*0.06} fill="#f7e6a8" opacity="0.5"/>);
  } else {                       // rinne-sharingan
    C(ex,ey,r*0.95,"#c2201f");
    [0.78,0.58,0.38].forEach(f=>RING(ex,ey,r*f,"#2a0708",r*0.085));
    C(ex,ey,r*0.14,"#140606");
    [90,210,330].forEach(a=>tomoe(a,r*0.70,r*0.13,"#140606"));
    [30,150,270].forEach(a=>tomoe(a,r*0.50,r*0.11,"#140606"));
  }
  if (!irisOnly) RING(ex,ey,r*1.0,"#2b231c",r*0.09);
  return els;
}

// Keeps <meta name="theme-color"> in step with the theme. iOS paints the area
// beyond the page in a standalone PWA from this, which is why a stale manifest
// colour kept showing when you overscrolled.
function ThemeColorMeta({ color }) {
  useEffect(() => {
    if (typeof document === "undefined") return;
    let m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement("meta"); m.setAttribute("name","theme-color"); document.head.appendChild(m); }
    m.setAttribute("content", color);
    document.documentElement.style.backgroundColor = color;
    document.body.style.backgroundColor = color;
  }, [color]);
  return null;
}

// ══════════════════════════════════════════════════════════════════════════════
// MAIN APP
// ══════════════════════════════════════════════════════════════════════════════
export default function App() {
  const [data, setData] = useState(null);
  const [view, setView] = useState("dashboard");
  const [forecastDate, setForecastDate] = useState(null);
  const [planDate, setPlanDate] = useState(dateKey());
  // Which day the running-order planner is looking at. Today unless you scroll
  // it forward; reset whenever the day turns over, so you never come back to
  // the app still pointed at a day that has since passed.
  const [orderDay, setOrderDay] = useState(dateKey());
  // A second hand for the session overlay. It only exists while a session is
  // running, and it drives nothing but the display — the charge is read off
  // the clock when the session ends, never accumulated here.
  const [sessionTick, setSessionTick] = useState(0);
  // Which month the downtime calendar is showing. Null means the current one,
  // worked out at render so it follows the rollover rather than freezing on
  // whatever month the app happened to open in.
  const [dtCursor, setDtCursor] = useState(null);
  // THE CHECK-OFF. Three things fire together when a mission lands: the XP
  // flies from where you tapped into the rank bar, the champion reacts, and if
  // that was the last one of the day the whole screen knows about it.
  const xpBarRef = useRef(null);
  const [flyers, setFlyers] = useState([]);
  const [charReact, setCharReact] = useState(0);
  const [dayDone, setDayDone] = useState(0);
  const [planMode, setPlanMode] = useState("month"); // "month" | "day"
  const [planMonth, setPlanMonth] = useState({ y:dayNow().getFullYear(), m:dayNow().getMonth() });
  const [scheduleSheet, setScheduleSheet] = useState(null); // {title,color,source,refId, editId?, start, dur}
  const [editTask, setEditTask] = useState(null);
  const [rampOpen, setRampOpen] = useState(false);   // the start-date / ramp disclosure
  // Fold it away again whenever a different mission form opens.
  useEffect(()=>{ setRampOpen(false); }, [editTask && editTask.id, view]);
  const [detailTaskId, setDetailTaskId] = useState(null);
  const [beastId, setBeastId] = useState(null);
  const [calCursor, setCalCursor] = useState({ y: dayNow().getFullYear(), m: dayNow().getMonth() });
  const [wkEditCursor, setWkEditCursor] = useState(dateKey()); // anchor date for weekly per-day editor
  const [duel, setDuel] = useState(null);        // {stage:"fight"|"won", pw, rp}
  const [formUp, setFormUp] = useState(null);    // transformation overlay
  const [storyOpen, setStoryOpen] = useState(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [trialsOpen, setTrialsOpen] = useState(false);
  // Overlays must never survive a page change — that's how one got stranded.
  useEffect(()=>{ setTrialsOpen(false); setRestoreOpen(false); }, [view]);


  const [barDrag, setBarDrag] = useState(false);   // priority divider being dragged
  const barDragRef = useRef(false);
  const [barPreview, setBarPreview] = useState(null); // live position while dragging
  // FOCUS shows one mission at a time; this is which one. It is an index into
  // the day's list, clamped at render, so a mission being cleared or the day
  // rolling over can never leave it pointing past the end.
  const [focusIdx, setFocusIdx] = useState(0);
  const focusSwipe = useRef(null);

  // The village pans. Kept in a ref during the drag and mirrored to state only
  // on release, so dragging does not re-render the whole page sixty times a
  // second with an SVG the size of this one inside it.
  const [villagePan, setVillagePan] = useState(null);   // null = centre on the tower
  const panRef = useRef(null);
  const villageBoxRef = useRef(null);
  const pinchRef = useRef(new Map());        // live pointers on the field
  const pinchStart = useRef(null);           // the span and zoom a pinch began at
  const [villageOpen, setVillageOpen] = useState(null);  // which building's sheet
  // Build mode: a type chosen from the catalogue, waiting for a plot. Move
  // mode: an already-placed building waiting for a new plot. Only one at a time.
  const [villageBuild, setVillageBuild] = useState(null);   // a type id
  const [villageMove, setVillageMove] = useState(null);     // a building id
  // How far back you are standing. 1 is the old framing, which showed about
  // two buildings on a phone and read as a diorama rather than a village.
  const [villageZoom, setVillageZoom] = useState(1.7);
  // Which level's picture is being looked at full size, as { type, lv }. The
  // ladder's thumbnails are 52px tall, which is enough to say "it gets
  // bigger" and not enough to see what you are working towards.
  const [levelPeek, setLevelPeek] = useState(null);
  // The real size of the field on screen. The viewBox is drawn with "slice",
  // which scales by whichever axis needs MORE, so the world actually visible
  // is narrower than the viewBox asks for. Working in viewBox percentages
  // instead put every tap target out by a third of the screen near the edges.
  const [villageBox, setVillageBox] = useState({ w: 0, h: 0 });
  // Bumped when a sprite finishes loading and has been measured, so the field
  // redraws with the art in place of the drawn fallback.
  const [spriteTick, setSpriteTick] = useState(0);
  // Fetch and measure every sprite once. Loading is deliberately not tied to
  // the village being on screen: the art wants to be ready before you get
  // there, and a handful of PNGs is cheaper than the flicker would be.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const bump = () => setSpriteTick(x => x + 1);
    loadSprite(GROUND_SPRITE, bump);
    Object.keys(SPRITE_ART).forEach(type =>
      SPRITE_ART[type].forEach(lv => loadSprite(spriteUrl(type, lv), bump)));
  }, []);
  // The field is redrawn whenever a sprite lands; naming the tick here is what
  // makes that happen, since the drawing reads the measurements through a
  // module-level map rather than through state.
  void spriteTick;
  const [villageShop, setVillageShop] = useState(false);    // the catalogue sheet
  const [villageAssign, setVillageAssign] = useState(null); // assign-missions sheet
  const barPreviewRef = useRef(null);
  const [listEdit, setListEdit] = useState(null);  // {kind:"list"|"item", listId, itemId, parentId, text}
  const [recCursor, setRecCursor] = useState({y:dayNow().getFullYear(), m:dayNow().getMonth()});
  const [anyOverlay, setAnyOverlay] = useState(false);
  // While a sheet is up the page behind it must not scroll — otherwise a swipe
  // that misses the sheet drags the home screen instead.
  useEffect(()=>{
    if (typeof document === "undefined") return;
    const b = document.body;
    if (anyOverlay) { b.style.overflow = "hidden"; b.style.touchAction = "none"; }
    else { b.style.overflow = ""; b.style.touchAction = ""; }
    return () => { b.style.overflow = ""; b.style.touchAction = ""; };
  }, [anyOverlay]);
  const [vw, setVw] = useState(390);
  // Real measured screen height. `vh` units lie inside an installed iOS PWA,
  // so sheets get a hard pixel ceiling instead.
  const [vpH, setVpH] = useState(0);
  useEffect(()=>{
    const measure = () => {
      setVw(Math.min(window.innerWidth || 390, 430));
      const vv = window.visualViewport;
      setVpH(Math.round((vv && vv.height) || window.innerHeight || 0));
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", measure);
    return ()=>{
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      if (window.visualViewport) window.visualViewport.removeEventListener("resize", measure);
    };
  },[]);
  useEffect(()=>{ if (detailTaskId) setWkEditCursor(dateKey()); }, [detailTaskId]);
  const [cardMenu, setCardMenu] = useState(null); // {col, cardId} for the send-to-list popover
  const [toast, setToast] = useState(null);
  const [confirmBox, setConfirmBox] = useState(null);
  useEffect(()=>{ setAnyOverlay(!!(trialsOpen || restoreOpen || detailTaskId || confirmBox || cardMenu)); },
    [trialsOpen, restoreOpen, detailTaskId, confirmBox, cardMenu]);

  const [showLevelUp, setShowLevelUp] = useState(null);
  const [editingCat, setEditingCat] = useState(null);
  const [editingTitleLvl, setEditingTitleLvl] = useState(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [currentDay, setCurrentDay] = useState(dateKey());

  // Migration handles the nights the app was closed; this handles it being
  // left open across the 3am rollover. Same roll as migrate does, so the board
  // reads the same whether the app was open or shut when the day turned.
  useEffect(()=>{
    if (!data || !data.kanban) return;
    if (data.kanban.clearedOn === currentDay) return;
    setData(cur=>{
      if (!cur.kanban || cur.kanban.clearedOn === currentDay) return cur;
      const k = cur.kanban;
      const n = { ...cur, kanban: { ...k,
        todo: [...(k.today||[]), ...(k.todo||[])],
        today: [], done: [], clearedOn: currentDay } };
      persistRaw(n); return n;
    });
  }, [currentDay, data && data.kanban && data.kanban.clearedOn]);

  // Tick once a second, but only while something is actually running, so an
  // idle app is not re-rendering forever.
  useEffect(()=>{
    if (!data || !data.session) return;
    const t = setInterval(()=>setSessionTick(x=>x+1), 1000);
    return ()=>clearInterval(t);
  }, [data && data.session && data.session.startedAt]);

  // The planner follows the rollover: a day that is now in the past can never
  // stay selected.
  useEffect(()=>{ setOrderDay(d => (d < currentDay ? currentDay : d)); }, [currentDay]);

  // He trains every day. This catches him up for every day since you last looked.
  useEffect(()=>{
    if (!data) return;
    const todayK = currentDay;
    const R = data.rival || { power:0, rate:0, tick:"", arc:1, wins:0, born:"" };
    if (R.tick === todayK) return;
    const basePow = playerPowerOf(data);
    // First meeting: he starts a day's walk ahead.
    if (!R.born) {
      const rate = Math.max(28, Math.round(Math.max(recentDailyGain(data), 28) * 1.06));
      setData(cur=>{ const n = {...cur, rival:{ power: basePow + Math.round(rate*2.5), rate,
        tick: todayK, arc:1, wins:0, born: todayK }}; persistRaw(n); return n; });
      return;
    }
    const days = Math.max(0, Math.min(400, Math.round(
      (Date.parse(todayK+"T00:00:00") - Date.parse((R.tick||todayK)+"T00:00:00")) / 86400000)));
    if (days <= 0) { setData(cur=>{ const n={...cur, rival:{...cur.rival, tick:todayK}}; persistRaw(n); return n; }); return; }
    const rate = Math.max(28, Math.round(Math.max(recentDailyGain(data), 28) * 1.06));
    setData(cur=>{
      const cr = cur.rival || R;
      const n = {...cur, rival:{ ...cr, power: Math.round((cr.power||0) + rate*days), rate, tick: todayK }};
      persistRaw(n); return n;
    });
  }, [currentDay, data]);

  // Clear everything scheduled and the next chapter opens.
  useEffect(()=>{
    if (!data) return;
    const st = data.story || {unlocked:0,last:""};
    if (st.last === currentDay) return;
    if (st.unlocked >= STORY.length) return;
    const due = (data.tasks||[]).filter(t=>t.catId && (data.categories||[]).find(c=>c.id===t.catId)
      && !isWeekly(t) && isScheduledOn(t, currentDay));
    if (!due.length) return;
    if (due.filter(t=>isCompletedOn(t, currentDay)).length < due.length) return;
    setData(cur=>{
      const cs = cur.story || {unlocked:0,last:""};
      if (cs.last === currentDay || cs.unlocked >= STORY.length) return cur;
      const n = {...cur, story:{ unlocked: cs.unlocked+1, last: currentDay }};
      persistRaw(n); return n;
    });
  }, [currentDay, data]);

  // A mission goal pays out the moment its streak reaches the target, and the eye
  // stays yours afterwards no matter what the streak does.
  useEffect(()=>{
    if (!data) return;
    const won = [];                       // [{ eye, slots:["l"|"r"] }]
    const lock = (data.flags||{}).eyeLock || {};
    const unlockKeys = [];
    (data.tasks||[]).forEach(t=>{
      const st = getStreak(t);
      (t.goals||[]).forEach(g=>{
        if (!g || !g.eye || !g.days) return;
        const key = eyeLockKey(t.id, g);
        if (lock[key]) { if (st < g.days) unlockKeys.push(key); return; }  // streak broke — goal lives again
        const slots = sideSlots(goalSide(g)).filter(lr=>!eyeOwnedOn(data.wallet, g.eye, lr));
        if (!slots.length) return;        // already awakened in every eye it covers
        if (st >= g.days) won.push({ eye:g.eye, slots });
      });
    });
    if (unlockKeys.length) {
      setData(cur=>{
        const L = {...((cur.flags||{}).eyeLock||{})};
        unlockKeys.forEach(k=>{ delete L[k]; });
        const n = {...cur, flags:{...(cur.flags||{}), eyeLock:L}};
        persistRaw(n); return n;
      });
    }
    if (!won.length) return;
    setData(cur=>{
      const sides = {...((cur.wallet||{}).eyeSides||{})};
      let changed = false;
      won.forEach(w=>{
        const cell = {...(sides[w.eye]||{})};
        w.slots.forEach(lr=>{ if (!cell[lr]) { cell[lr] = true; changed = true; } });
        sides[w.eye] = cell;
      });
      if (!changed) return cur;
      const have = (cur.wallet?.owned)||[];
      const add = won.map(w=>`eye_${w.eye}`).filter(id=>!have.includes(id));
      // Straight into the eyes its goal was set on, occupied or not. Filling
      // only a BARE slot meant that once both eyes were taken, a newly
      // awakened dojutsu was owned and completely invisible — the toast fired,
      // the character did not change, and nothing said why. Swapping back is
      // one tap in the Dojutsu section.
      const ec = {...(cur.wallet.equippedCosmetics||{})};
      won.forEach(w=>w.slots.forEach(lr=>{
        ec[lr === "l" ? "eyeL" : "eyeR"] = w.eye;
      }));
      const n = {...cur, wallet:{...cur.wallet, eyeSides:sides,
        owned:[...have, ...add], equippedCosmetics:ec}};
      persistRaw(n); return n;
    });
    const where = won[0].slots.length === 2 ? "BOTH EYES"
                : won[0].slots[0] === "l" ? "LEFT EYE" : "RIGHT EYE";
    const e = eyeById(won[0].eye);
    if (e) { toast$(`👁 ${e.name.toUpperCase()} AWAKENED · ${where}`, "#e8333a");
      try { navigator.vibrate && navigator.vibrate([30,60,30,60,120]); } catch {} }
  }, [data]);

  // An armed goal takes its dojutsu back once the mission has been missed for
  // as many days running as the goal allows.
  //
  // The guard matters: the award pass above and this one both watch `data`, so
  // if one mission revokes an eye that ANOTHER mission's live streak would
  // re-award, the two would hand it back and forth every render forever.
  // Stamping the day a goal took its eye means a goal revokes at most once a
  // day, which breaks that loop. The stamp clears the moment the mission is
  // cleared again, so the next lapse is charged normally.
  useEffect(()=>{
    if (!data) return;
    const stamps = (data.flags||{}).eyeLost || {};
    const take = [];                      // [{ eye, slots, key, name, missed, need }]
    const forgive = [];                   // keys whose mission is back on track
    (data.tasks||[]).forEach(t=>{
      const missed = missedStreak(t, currentDay);
      (t.goals||[]).forEach(g=>{
        if (!g || !g.eye || !g.days) return;
        const key = eyeLockKey(t.id, g);
        if (missed === 0) { if (stamps[key]) forgive.push(key); return; }
        if (!goalLossOn(g)) return;
        if (stamps[key] === currentDay) return;          // already charged today
        const need = goalLossDays(g);
        if (missed < need) return;
        const slots = sideSlots(goalSide(g)).filter(lr=>eyeOwnedOn(data.wallet, g.eye, lr));
        if (!slots.length) return;                       // nothing left to take
        take.push({ eye:g.eye, slots, key, name:t.name, missed, need });
      });
    });
    if (!take.length && !forgive.length) return;
    setData(cur=>{
      const st = {...((cur.flags||{}).eyeLost||{})};
      forgive.forEach(k=>{ delete st[k]; });
      const sides = {...((cur.wallet||{}).eyeSides||{})};
      const ec = {...(cur.wallet.equippedCosmetics||{})};
      let owned = [...((cur.wallet?.owned)||[])];
      take.forEach(w=>{
        st[w.key] = currentDay;
        const cell = {...(sides[w.eye]||{})};
        w.slots.forEach(lr=>{
          delete cell[lr];
          const slot = lr === "l" ? "eyeL" : "eyeR";
          if (ec[slot] === w.eye) ec[slot] = null;
        });
        if (cell.l || cell.r) sides[w.eye] = cell; else delete sides[w.eye];
        // The shop entry only goes once the eye is gone from both sides.
        if (!cell.l && !cell.r) owned = owned.filter(id=>id !== `eye_${w.eye}`);
      });
      const n = {...cur,
        wallet:{...cur.wallet, eyeSides:sides, owned, equippedCosmetics:ec},
        flags:{...(cur.flags||{}), eyeLost: st}};
      persistRaw(n); return n;
    });
    if (take.length) {
      const w = take[0], e = eyeById(w.eye);
      toast$(`\u{1f441} ${(e?e.name:"EYE").toUpperCase()} LOST \u00b7 ${w.missed} DAYS MISSED`, BAD);
      try { navigator.vibrate && navigator.vibrate([60,40,60,40,140]); } catch {} }
  }, [data, currentDay]);

  // The monthly reckoning happens in migrate, on load, so it still runs when
  // the 1st came and went with the app closed. All that is left here is
  // telling him what it cost, once, and clearing the note.
  useEffect(()=>{
    if (!data) return;
    const lost = (data.flags||{}).beastLost;
    if (!lost || !lost.length) return;
    const names = lost.map(l=>l.name.split("\u00b7")[0].trim()).join(", ");
    toast$(`\u{1f98a} ${names.toUpperCase()} LEFT \u00b7 ${lost[0].got} SHARINGAN LAST MONTH`, BAD);
    try { navigator.vibrate && navigator.vibrate([60,40,60,40,140]); } catch {}
    setData(cur=>{
      const n = {...cur, flags:{...(cur.flags||{}), beastLost:null}};
      persistRaw(n); return n;
    });
  }, [data]);

  // XP appearing out of nowhere would be its own kind of wrong, so the refund
  // says what it was for. The flag keeps the amount; this clears it to a bare
  // marker once it has been shown, so it is never paid or announced twice.
  useEffect(()=>{
    if (!data) return;
    const r = (data.flags||{}).weeklyDecayRefund;
    if (!r || typeof r.amount !== "number") return;
    if (r.amount > 0) {
      toast$(`+${xpInt(r.amount)} XP RETURNED \u00b7 WEEKLY HABITS WERE DECAYING`, GOOD);
      try { navigator.vibrate && navigator.vibrate([20,40,20]); } catch {}
    }
    setData(cur=>{
      const n = {...cur, flags:{...(cur.flags||{}), weeklyDecayRefund: true}};
      persistRaw(n); return n;
    });
  }, [data]);

  // Perfect days collected after the fact get the same treatment: said out
  // loud, once, so XP never just appears.
  useEffect(()=>{
    if (!data) return;
    const p = (data.flags||{}).perfectSettled;
    if (!p || !p.days) return;
    toast$(`\u{1f3c6} ${p.days} PERFECT DAY${p.days>1?"S":""} SETTLED \u00b7 +${xpInt(p.amount)} XP`, "#f59e0b");
    fireConfettiBig("#f59e0b");
    try { navigator.vibrate && navigator.vibrate([40,60,40,60,120]); } catch {}
    setData(cur=>{
      const n = {...cur, flags:{...(cur.flags||{}), perfectSettled:null}};
      persistRaw(n); return n;
    });
  }, [data]);

  // The one-off repair announces itself too, and then clears to a bare marker
  // so it neither repeats nor says so twice.
  useEffect(()=>{
    if (!data) return;
    const r = (data.flags||{}).standingRestored;
    if (!r || typeof r.amount !== "number") return;
    if (r.amount > 0) toast$(`STANDING RESTORED \u00b7 +${xpInt(r.amount/36*100)} XP`, GOOD);
    setData(cur=>{
      const n = {...cur, flags:{...(cur.flags||{}), standingRestored:true}};
      persistRaw(n); return n;
    });
  }, [data]);

  // Crossing into a new form is an event, not a stat change. Once per form, ever.
  useEffect(()=>{
    if (!data) return;
    const f = formFor(playerPowerOf(data));
    if (f.n <= ((data.flags||{}).maxForm || 0)) return;
    setFormUp(f);
    setData(cur=>{
      if (f.n <= ((cur.flags||{}).maxForm || 0)) return cur;
      const n = {...cur, flags:{...(cur.flags||{}), maxForm:f.n},
        wallet:{...cur.wallet, gems:(cur.wallet?.gems||0) + 25 + f.n*15}};
      persistRaw(n); return n;
    });
    try { navigator.vibrate && navigator.vibrate([40,50,40,50,120]); } catch {}
  }, [data]);

  const [newTask, setNewTask] = useState({name:"",catId:"xp",goals:[],importance:5,targetReps:1,days:[1,2,3,4,5],freq:"daily",weeklyTarget:3,icon:"",curse:false,startDate:null,ramp:[]});
  const [newCat, setNewCat] = useState({name:"",icon:"⭐",color:"#f59e0b",maxValue:10});
  const [boardInput, setBoardInput] = useState("");
  const [drag, setDrag] = useState(null); // {col,id,text,x,y}
  const [dragOverCol, setDragOverCol] = useState(null);
  const [bursts, setBursts] = useState([]);
  const [openListId, setOpenListId] = useState(null);
  const [listInput, setListInput] = useState("");
  const [itemInput, setItemInput] = useState("");
  const [subFor, setSubFor] = useState(null);
  const [subInput, setSubInput] = useState("");
  const [spinGame, setSpinGame] = useState("slot");
  const [spinState, setSpinState] = useState("ready"); // ready | spinning | done
  const [spinResult, setSpinResult] = useState(null);
  const [confetti, setConfetti] = useState([]);
  const [perfectShow, setPerfectShow] = useState(false);
  const [shopFilter, setShopFilter] = useState("all");
  // Pomodoro client state
  const [pomoPhase, setPomoPhase] = useState("work");
  const [pomoLeft, setPomoLeft] = useState(25*60);
  const [pomoRunning, setPomoRunning] = useState(false);
  const prevLevelRef = useRef(null);
  // Set when a rank is handed BACK by an undone slip, consumed by the watcher
  // below. Without it, taking back a mis-tap throws a full-screen LEVEL UP
  // celebration for a rank you never left.
  const restoringRankRef = useRef(false);
  const midnightRef = useRef(null);
  const boardRef = useRef(null);
  const dragMeta = useRef(null);

  // ── LOAD + MIGRATE + DECAY ──────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      let loaded = INIT;
      try {
        const res = await fetch("/api/storage");
        const json = await res.json();
        if (json.data && json.data.categories && json.data.tasks) loaded = json.data;
      } catch {}
      revRef.current = Math.max(0, Number(loaded && loaded.rev) || 0);
      const merged = migrate(loaded);
      const { data: decayed, lost } = applyDecay(merged);
      const { wallet: decayedWallet, lostCoins } = applyCoinDecay(decayed);
      decayed.wallet = decayedWallet;
      setData(decayed);
      setPomoLeft((decayed.pomodoro.workMin||25)*60);
      persistRaw(decayed);
      if (lost > 0.005) {
        setTimeout(()=>toast$(`THE NIGHT TOOK ITS TOLL  −${xpInt(lost)} XP`, "#ef4444"), 600);
      }
    })();
  }, []);

  // ── ROLLOVER + APP RESUME ───────────────────────────────────────────────────
  // The day flips at DAY_ROLLOVER_HOUR, not at midnight, so this timer waits
  // for 3am. Left on midnight it would roll the app over to a new day three
  // hours before anything else in the app agreed that the day had ended.
  useEffect(() => {
    const schedule = () => {
      midnightRef.current = setTimeout(()=>{ setCurrentDay(dateKey()); schedule(); },
        msToRollover() + 1500);
    };
    schedule();
    // A tab left open goes stale. Re-read before it's allowed to matter.
    const onVis = () => {
      if (document.visibilityState === "visible") { setCurrentDay(dateKey()); pullIfNewer(); }
    };
    const onFocus = () => pullIfNewer();
    const poll = setInterval(()=>{ if (document.visibilityState === "visible") pullIfNewer(); }, 45000);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    return () => { clearTimeout(midnightRef.current); clearInterval(poll);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus); };
  }, []);

  // Decay when the day changes while app is open / resumed
  useEffect(() => {
    if (!data) return;
    if (data.lastDecayDate === dateKey()) return;
    const { data: decayed, lost } = applyDecay(data);
    setData(decayed);
    persistRaw(decayed);
    if (lost > 0.005) toast$(`THE NIGHT TOOK ITS TOLL  −${xpInt(lost)} XP`, "#ef4444");
  }, [currentDay, data]);

  // ── LEVEL-UP WATCHER ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!data) return;
    // Exact, so this agrees with the rank actually on screen. Rounded, it
    // could sit a rank behind and never record the best you reached.
    const lvl = getLevel(exactRating(data.categories)).lvl;
    if (prevLevelRef.current === null) { prevLevelRef.current = lvl; return; }
    if (lvl > prevLevelRef.current) {
      // A rank coming back from an undone slip is a correction, not an
      // achievement. One undo silences exactly one celebration.
      if (restoringRankRef.current) {
        restoringRankRef.current = false;
        prevLevelRef.current = lvl;
        return;
      }
      const best = data.flags?.maxLevel || 0;
      const isNewBest = lvl > best;
      setShowLevelUp({ lvl, name: getTitle(data, lvl), unlock: (LEVELS[lvl]||{}).unlock || "", gems:0 });
      if (isNewBest) {
        setData(cur=>{ const n={...cur, flags:{...(cur.flags||{}), maxLevel:lvl}}; persistRaw(n); return n; });
      }
      try { navigator.vibrate && navigator.vibrate([30,60,30,60,80]); } catch {}
      setTimeout(()=>setShowLevelUp(null), 6000);
    }
    prevLevelRef.current = lvl;
    // Consumed either way. At the very bottom of the ladder a slip takes XP
    // without moving the rank, so the undo's flag would otherwise survive and
    // swallow the next real level-up instead.
    restoringRankRef.current = false;
  }, [data?.categories]);

  // ── RETIRED: weekly bosses were replaced by the rival. The hook stays (hook
  //    order must never change) but it no longer judges anything.
  useEffect(() => {
    return;
    // eslint-disable-next-line no-unreachable
    if (!data) return;
    const wk0 = new Date(weekKeysFor(dateKey())[0]+"T00:00:00"); wk0.setDate(wk0.getDate()-7);
    const prevMon = dateKey(wk0);
    if ((data.flags||{}).bossSettledWeek === prevMon) return;
    // First run of this feature: initialize silently — judgments start NEXT week.
    if ((data.flags||{}).bossSettledWeek === undefined) {
      setData(cur=>{ const n={...cur, flags:{...(cur.flags||{}), bossSettledWeek:prevMon}}; persistRaw(n); return n; });
      return;
    }
    const mark = (extra)=> setData(cur=>{ const n={...cur, ...(extra?extra(cur):{}), flags:{...(cur.flags||{}), bossSettledWeek:prevMon}}; persistRaw(n); return n; });
    const prevBoss = bossForWeek(data, prevMon);
    if (!prevBoss || (data.bossClaims||{})[prevMon]) { mark(); return; }
    if (prevBoss.dmg >= prevBoss.hp) {
      // slain but never claimed — grant the bounty automatically
      mark(cur=>({ categories: cur.categories.map(c=>({...c, value:Math.min(c.maxValue, c.value+prevBoss.xp)})),
        bossClaims: {...(cur.bossClaims||{}), [prevMon]: prevBoss.id},
        wallet: {...cur.wallet, gemsEarned:(cur.wallet.gemsEarned||0)+prevBoss.gems} }));
      toast$(`⚔ ${prevBoss.title.toUpperCase()} FELL LAST WEEK +${prevBoss.gems} 💎`, "#ff8f5e");
    } else {
      // it escaped — the XP is taken from you
      mark(cur=>({ categories: cur.categories.map(c=>({...c, value:Math.max(0, c.value-prevBoss.xp)})) }));
      toast$(`💀 ${prevBoss.title.toUpperCase()} ESCAPED — −${xpInt(prevBoss.xp)} XP`, "#ef4444");
    }
  }, [currentDay, data]);

  // ── SKY CLOCK ───────────────────────────────────────────────────────────────
  // Only needed by the "live" sky, but the hook itself is unconditional — a
  // hook behind an `if` is the bug this app has had more than any other.
  const [skyTick, setSkyTick] = useState(0);
  useEffect(() => {
    const it = setInterval(()=>setSkyTick(x=>x+1), 60000);
    return ()=>clearInterval(it);
  }, []);

  // ── POMODORO TICK ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!pomoRunning) return;
    const it = setInterval(() => {
      setPomoLeft(prev => {
        if (prev <= 1) {
          try { navigator.vibrate && navigator.vibrate([80,80,80,80,160]); } catch {}
          if (pomoPhase === "work") {
            setData(d => {
              if (!d) return d;
              const dk = dateKey();
              const sessions = { ...(d.pomodoro.sessionsByDay||{}) };
              sessions[dk] = (sessions[dk]||0) + 1;
              const next = { ...d, pomodoro: { ...d.pomodoro, sessionsByDay: sessions } };
              persistRaw(next);
              return next;
            });
            setPomoPhase("break");
            toast$("FOCUS COMPLETE — BREAK TIME", "#34d399");
            return (dataRef.current?.pomodoro?.breakMin||5)*60;
          } else {
            setPomoPhase("work");
            toast$("BREAK OVER — BACK TO WORK", "#f59e0b");
            return (dataRef.current?.pomodoro?.workMin||25)*60;
          }
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(it);
  }, [pomoRunning, pomoPhase]);

  const dataRef = useRef(null);
  useEffect(() => { dataRef.current = data; }, [data]);
  const spinsAvailRef = useRef(0);
  const coinBalRef = useRef(0);

  // ── PERSIST ─────────────────────────────────────────────────────────────────
  // ── SYNC SAFETY ─────────────────────────────────────────────────────────────
  // Every save carries a revision number. Before writing we check what's on the
  // server: if another device has saved since we loaded, we ADOPT their data
  // instead of overwriting it. Losing one tap beats losing a week.
  const revRef   = useRef(0);
  const saveChain = useRef(Promise.resolve());
  const lastSyncToast = useRef(0);

  const fetchRemote = async () => {
    const res = await fetch("/api/storage", { cache:"no-store" });
    const json = await res.json();
    return (json && json.data && json.data.categories && json.data.tasks) ? json.data : null;
  };

  // Rolling on-device backups, one per day, last 5 days. Never leaves the phone.
  const SNAP_KEY = "life-rpg-snapshots";
  const saveSnapshot = (d) => {
    try {
      const day = dateKey();
      const arr = JSON.parse(localStorage.getItem(SNAP_KEY) || "[]").filter(x=>x && x.day !== day);
      arr.push({ day, at:new Date().toISOString(), data:d });
      let keep = arr.slice(-5);
      while (keep.length) {
        try { localStorage.setItem(SNAP_KEY, JSON.stringify(keep)); break; }
        catch { keep = keep.slice(1); }   // quota — drop the oldest and retry
      }
    } catch {}
  };

  const adoptRemote = (remote, rr) => {
    revRef.current = rr;
    setData(migrate(remote));
    const now = Date.now();
    if (now - lastSyncToast.current > 6000) {
      lastSyncToast.current = now;
      toast$("SYNCED FROM YOUR OTHER DEVICE", "#fb923c");
    }
  };

  const persistRaw = (d) => {
    if (!d || !d.categories || !d.tasks) return Promise.resolve();
    saveChain.current = saveChain.current.then(async () => {
      try {
        const remote = await fetchRemote();
        const rr = Number(remote && remote.rev) || 0;
        if (remote && rr > revRef.current) { adoptRemote(remote, rr); return; }
        const next = revRef.current + 1;
        const body = {...d, rev: next, savedAt: new Date().toISOString()};
        await fetch("/api/storage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        revRef.current = next;
        saveSnapshot(body);
      } catch {}
    });
    return saveChain.current;
  };

  // Pull anything newer from the server — used on resume and on a slow poll.
  const pullIfNewer = async () => {
    try {
      const remote = await fetchRemote();
      const rr = Number(remote && remote.rev) || 0;
      if (remote && rr > revRef.current) adoptRemote(remote, rr);
    } catch {}
  };

  const update = (d) => { setData(d); persistRaw(d); };

  const toast$ = (msg, color) => {
    setToast({msg, color: color || (THEMES[(dataRef.current?.settings?.theme)||"ember"]||THEMES.ember).accent});
    setTimeout(()=>setToast(null),2400);
  };

  // ── TASK ACTIONS ────────────────────────────────────────────────────────────
  const addRep = (tid, dk) => {
    const d = dk || currentDay;
    const task = data.tasks.find(t=>t.id===tid); if (!task) return;

    // ── WEEKLY HABIT: each tap adds ONE completion to today (you can log many
    //    per day toward a big weekly target). Value & coins are sliced so hitting
    //    the weekly target equals a full mission's worth. ──
    if (isWeekly(task)) {
      const wt = weeklyTargetOf(task);
      const doneBefore = weeklyDone(task, d);         // total reps this week before
      const slice = taskGainOn(task, d) / wt;         // points per weekly rep
      const willCount = doneBefore < wt;              // only first wt reps add value
      const cats = data.categories.map(c => c.id !== task.catId ? c
        : {...c, value: Math.min(c.maxValue, c.value + (willCount ? slice : 0))});
      const prevDayReps = getReps(task, d);
      const tasks = data.tasks.map(t => {
        if (t.id !== tid) return t;
        const comps = {...(t.completions||{})}; comps[d] = prevDayReps + 1;
        return {...t, completions: comps};
      });
      update({...data, categories:cats, tasks});
      // coins: pay per rep up to the weekly target. Ledger key includes the rep
      // index so each of the first wt reps banks once and can't be re-farmed.
      const repIndex = doneBefore + 1;                // 1-based rep number this week
      if (repIndex <= wt) payCoins(task, `${tid}|wk|${weekKeysFor(d)[0]}|${repIndex}`, d);
      const cat = data.categories.find(c=>c.id===task.catId);
      const nowDone = doneBefore + 1;
      if (nowDone === wt) toast$(`✓ ${task.name} — WEEK COMPLETE!`, cat?.color || "#34d399");
      else if (nowDone > wt) toast$(`${nowDone}/${wt} · over target! 💪`, "#f59e0b");
      else toast$(`${nowDone}/${wt} this week · ${task.name}`, cat?.color || "#34d399");
      return;
    }

    // ── FORBIDDEN: giving in costs a RANK, taken the moment it is tapped.
    //    Not XP tonight — a whole rung, down to the bottom of the one below,
    //    so the cost is something you look at on the character rather than
    //    read in a number. Tapping again gives it straight back, because
    //    mis-taps happen.
    //
    //    The exception is a slip back-dated onto a day the night has already
    //    settled: that night's charge has happened, so the slip is only
    //    recorded there. The button on the forbidden box is always today.
    if (task.vice) {
      const slipped = getReps(task, d) > 0;
      const live = d === dateKey();

      if (slipped) {
        // Taking it back. If it cost a rank, the EXACT values come back —
        // restored, never recomputed, so an undo can't leave you a sliver
        // short of where you stood.
        const snap = (task.slipDemoted||{})[d];
        const tasks = data.tasks.map(t => {
          if (t.id !== tid) return t;
          const comps = {...(t.completions||{})}; delete comps[d];
          const sd = {...(t.slipDemoted||{})}; delete sd[d];
          return {...t, completions: comps, slipDemoted: sd};
        });
        const cats = Array.isArray(snap)
          ? data.categories.map((c,i)=> typeof snap[i] !== "number" ? c
              : {...c, value: Math.max(0, Math.min(c.maxValue ?? XP_MAX, snap[i]))})
          : data.categories;
        if (Array.isArray(snap)) restoringRankRef.current = true;
        // Give the building back exactly what the slip took it. The charge was
        // made here, at tap time, only when the slip cost a rank — so the
        // refund is conditioned on the same snapshot.
        const village = Array.isArray(snap)
          ? addBuildingXp(data.village, task.buildingId, +taskDecayOn(task, d))
          : data.village;
        update({...data, tasks, categories: cats, village});
        toast$(Array.isArray(snap)
          ? `${task.name.toUpperCase()} \u00b7 RANK RESTORED \u00b7 ${rankNameAt(data, cats).toUpperCase()}`
          : `${task.name.toUpperCase()} \u00b7 SLIP TAKEN BACK`, GOOD);
        try { navigator.vibrate && navigator.vibrate(14); } catch {}
        return;
      }

      const { cats, drop } = live ? demoteCats(data.categories)
                                  : { cats: data.categories, drop: 0 };
      const tasks = data.tasks.map(t => {
        if (t.id !== tid) return t;
        const comps = {...(t.completions||{})}; comps[d] = 1;
        // The snapshot is what makes UNDO exact, and its presence is also what
        // tells the night this slip is already settled.
        const sd = {...(t.slipDemoted||{})};
        if (drop > 0) sd[d] = data.categories.map(c=>c.value);
        return {...t, completions: comps, slipDemoted: sd};
      });
      // A building is charged for a slip in exactly one place: here when the
      // slip cost a rank, and at night when it did not. The night's matching
      // skip is the slipDemoted guard in applyDecay — the snapshot is what
      // tells both sides which of them owns this day.
      const village = drop > 0
        ? addBuildingXp(data.village, task.buildingId, -taskDecayOn(task, d))
        : data.village;
      update({...data, tasks, categories: cats, village});
      toast$(drop > 0
        ? `\u2715 ${task.name.toUpperCase()} \u00b7 RANK LOST \u00b7 NOW ${rankNameAt(data, cats).toUpperCase()}`
        : `\u2715 ${task.name.toUpperCase()} \u00b7 NO RANK LEFT TO LOSE`,
        BAD);
      try { navigator.vibrate && navigator.vibrate([50,40,50]); } catch {}
      return;
    }

    const target = task.targetReps || 1;
    const prevReps = getReps(task, d);
    const newReps = prevReps + 1;
    const g = taskGainOn(task, d);
    const delta = calcEarnedPoints(g, target, newReps) - calcEarnedPoints(g, target, prevReps);
    const processed = d < data.lastDecayDate;
    const refund = processed ? decayDeltaOn(task, d, prevReps, newReps) : 0;
    const cats = data.categories.map(c => c.id !== task.catId ? c
      : {...c, value: Math.min(c.maxValue, c.value + delta + refund)});
    const tasks = data.tasks.map(t => {
      if (t.id !== tid) return t;
      const comps = {...(t.completions||{})}; comps[d] = newReps;
      return {...t, completions: comps};
    });
    // The same XP also builds the BUILDING this mission lives in. It is the
    // identical figure, not a second currency — a building is just a second
    // place the same work accumulates, which is why an S-rank mission raises
    // one so much faster than a D-rank without any separate rule.
    const village = addBuildingXp(data.village, task.buildingId, delta + refund);
    update({...data, categories:cats, tasks, village});
    const cat = data.categories.find(c=>c.id===task.catId);
    const justDone = prevReps < target && newReps >= target;
    // Mint coins when the mission crosses into completion — but only ONCE per task
    // per day. The ledger key blocks re-earning by unchecking and rechecking.
    if (justDone) payCoins(task, `${tid}|${d}`, d);
    const showXP = data.settings.showXP;
    if (justDone) toast$(showXP ? `✓ ${task.name}  +${xpInt(delta+refund)} XP` : `✓ ${task.name}`, cat?.color || "#34d399");
    else if (newReps > target) toast$(showXP ? `BONUS +${xpInt(delta)} XP` : "BONUS!", "#f59e0b");
    else toast$(`${newReps}/${target} ${task.name}`, cat?.color);
  };

  // ── UNIFIED COIN PAYMENT: combo momentum + first-win bonus ──────────────────
  // Completing tasks back-to-back (within 45 min) builds a coin multiplier:
  // x1 → x1.5 → x2 (cap). Your FIRST completion each day pays a flat bonus.
  // Both apply only when logging TODAY — back-filling past days is bookkeeping,
  // not momentum. Every payment is ledger-keyed so nothing can be double-earned.
  const COMBO_WINDOW_MS = 45*60*1000;
  const COMBO_MULT = [1, 1.5, 2];
  const FIRST_WIN_COINS = 15;
  const payCoins = (task, key, dayKey) => {
    return;   // currencies retired — missions pay XP through their own points now
    // eslint-disable-next-line no-unreachable
    const isToday = dayKey === dateKey();
    // precompute for toasts (cosmetic; ledger inside setData is authoritative)
    const now = Date.now();
    const pc = data.combo || {count:0,lastAt:0};
    const chained = isToday && (now - (pc.lastAt||0)) <= COMBO_WINDOW_MS;
    const preCount = isToday ? (chained ? Math.min(3,(pc.count||0)+1) : 1) : 0;
    const hadFirstWin = !!((data.wallet.coinsByTaskDay||{})[`fw|${dayKey}`]);
    setData(cur=>{
      const ledger = cur.wallet.coinsByTaskDay||{};
      if (ledger[key]) return cur;
      const base = coinsForTask(task);
      let count = cur.combo?.count||0, lastAt = cur.combo?.lastAt||0, mult = 1;
      if (isToday) {
        count = (now - lastAt) <= COMBO_WINDOW_MS ? Math.min(3, count+1) : 1;
        lastAt = now;
        mult = COMBO_MULT[count-1];
      }
      const coins = Math.round(base * mult);
      const nl = {...ledger}; nl[key] = coins;
      let earned = (cur.wallet.coinsEarned||0) + coins;
      if (isToday && !nl[`fw|${dayKey}`]) { nl[`fw|${dayKey}`] = FIRST_WIN_COINS; earned += FIRST_WIN_COINS; }
      const n = {...cur,
        combo: isToday ? {count, lastAt} : (cur.combo||{count:0,lastAt:0}),
        flags: {...(cur.flags||{}), maxCombo: Math.max(cur.flags?.maxCombo||1, count)},
        wallet: {...cur.wallet, coinsEarned: earned, coinsByTaskDay: nl}};
      persistRaw(n); return n;
    });
    if (preCount >= 2) toast$(`🔥 COMBO x${COMBO_MULT[preCount-1]}`, "#ff7a2e");
    try { navigator.vibrate && navigator.vibrate(preCount>=2 ? 14 : 8); } catch {}
  };

  // Reverse a coin payment when a completion is undone. Symmetric with earning:
  // uncheck removes the coins and frees the ledger key (so re-checking pays again).
  // Safety: if the coins were already spent (balance too low), leave both the
  // coins and the ledger key alone — the wallet never goes negative and the
  // completed→unchecked→re-checked loop can't mint extra coins.
  const clawbackCoins = (key) => {
    setData(cur=>{
      const ledger = cur.wallet.coinsByTaskDay||{};
      const amt = ledger[key];
      if (!amt) return cur;
      const bal = Math.max(0, (cur.wallet.coinsEarned||0) - (cur.wallet.coinsSpent||0));
      if (bal < amt) return cur;
      const nl = {...ledger}; delete nl[key];
      const n = {...cur, wallet:{...cur.wallet, coinsEarned:(cur.wallet.coinsEarned||0)-amt, coinsByTaskDay:nl}};
      persistRaw(n); return n;
    });
  };

  const clearDay = (tid, dk) => {
    const d = dk || currentDay;
    const task = data.tasks.find(t=>t.id===tid); if (!task) return;
    const reps = getReps(task, d);
    if (reps === 0) return;

    if (isWeekly(task)) {
      const wt = weeklyTargetOf(task);
      const doneBefore = weeklyDone(task, d);          // total reps this week incl. today
      const slice = taskGainOn(task, d) / wt;
      // the rep we're removing was "counted" toward value only if its index ≤ wt
      const wasCounted = doneBefore <= wt;
      const cats = data.categories.map(c => c.id !== task.catId ? c
        : {...c, value: Math.max(0, c.value - (wasCounted ? slice : 0))});
      const dayReps = getReps(task, d);
      const tasks = data.tasks.map(t => {
        if (t.id !== tid) return t;
        const comps = {...(t.completions||{})};
        if (dayReps <= 1) delete comps[d]; else comps[d] = dayReps - 1;  // decrement
        return {...t, completions: comps};
      });
      update({...data, categories:cats, tasks});
      clawbackCoins(`${tid}|wk|${weekKeysFor(d)[0]}|${doneBefore}`);
      toast$("−1", "#ef4444");
      return;
    }

    const target = task.targetReps || 1;
    const earned = calcEarnedPoints(taskGainOn(task, d), target, reps);
    const processed = d < data.lastDecayDate;
    const penalty = processed ? -decayDeltaOn(task, d, reps, 0) : 0;
    const cats = data.categories.map(c => c.id !== task.catId ? c
      : {...c, value: Math.max(0, c.value - earned - penalty)});
    const tasks = data.tasks.map(t => {
      if (t.id !== tid) return t;
      const comps = {...(t.completions||{})}; delete comps[d];
      return {...t, completions: comps};
    });
    update({...data, categories:cats, tasks});
    clawbackCoins(`${tid}|${d}`);
    toast$("CLEARED", "#ef4444");
  };

  // Weekly per-day editor: nudge a specific day's rep count up or down by ±1,
  // adjusting the category value only for reps that fall within the weekly target.
  const weeklyAdjustDay = (tid, dk, dir) => {
    const task = data.tasks.find(t=>t.id===tid); if (!task || !isWeekly(task)) return;
    const dayReps = getReps(task, dk);
    if (dir<0 && dayReps===0) return;
    const wt = weeklyTargetOf(task);
    const weekTotal = weeklyDone(task, dk);
    const slice = taskGainOn(task, d) / wt;
    // adding: counts toward value only if we're still under target this week
    // removing: reclaims value only if we were at/under target
    let valDelta = 0;
    if (dir>0 && weekTotal < wt) valDelta = slice;
    if (dir<0 && weekTotal <= wt) valDelta = -slice;
    const cats = data.categories.map(c => c.id !== task.catId ? c
      : {...c, value: Math.max(0, Math.min(c.maxValue, c.value + valDelta))});
    const tasks = data.tasks.map(t => {
      if (t.id !== tid) return t;
      const comps = {...(t.completions||{})};
      const nv = dayReps + dir;
      if (nv <= 0) delete comps[dk]; else comps[dk] = nv;
      return {...t, completions: comps};
    });
    update({...data, categories:cats, tasks});
    // coins mirror the ring: + pays (up to the weekly target, ledger-keyed), − claws back
    const wkStart = weekKeysFor(dk)[0];
    if (dir>0) {
      const repIndex = weekTotal + 1;
      if (repIndex <= wt) payCoins(task, `${tid}|wk|${wkStart}|${repIndex}`, dk);
    } else {
      clawbackCoins(`${tid}|wk|${wkStart}|${weekTotal}`);
    }
    try { navigator.vibrate && navigator.vibrate(6); } catch {}
  };

  const toggleDay = (tid, dk) => {
    const task = data.tasks.find(t=>t.id===tid); if (!task) return;
    if (isWeekly(task)) { addRep(tid, dk); return; }   // weekly: each tap adds one rep
    // Dailies behave the same way: one tap is one rep, however many the mission
    // asks for. Only once it's full does another tap clear the day.
    const target = task.targetReps || 1;
    if (getReps(task, dk) >= target) clearDay(tid, dk);
    else addRep(tid, dk);
  };;

  const saveEditTask = () => {
    if (!editTask) return;
    const isWk = editTask.freq === "weekly";
    const updated = { ...editTask,
      freq: isWk ? "weekly" : "daily",
      days: isWk ? [] : (editTask.days || []),
      weeklyTarget: isWk ? Math.max(1, editTask.weeklyTarget || 3) : 1,
      targetReps: isWk ? 1 : (editTask.targetReps || 1),
      curse: !!editTask.curse,
      startDate: editTask.startDate || null,
      ramp: Array.isArray(editTask.ramp) ? editTask.ramp.slice(0, RAMP_MAX_WEEKS) : [],
      points: calcPoints(editTask.importance ?? 5),
      decayRate: calcDecay(editTask.importance ?? 5, !!editTask.curse) };
    update({...data, tasks: data.tasks.map(t=>t.id===editTask.id?updated:t)});
    setEditTask(null); setView("tasks");
    toast$("MISSION UPDATED ✓");
  };
  const deleteTask = (id) => update({...data, tasks:data.tasks.filter(t=>t.id!==id)});
  const addTask = () => {
    if (!newTask.name.trim()) return;
    const isWk = newTask.freq === "weekly";
    const task = { ...newTask, id:`t${Date.now()}`,
      order: data.tasks.length, createdAt: dateKey(),
      freq: isWk ? "weekly" : "daily",
      days: isWk ? [] : (newTask.days || []),
      weeklyTarget: isWk ? Math.max(1, newTask.weeklyTarget || 3) : 1,
      targetReps: isWk ? 1 : (newTask.targetReps || 1),
      curse: !!newTask.curse,
      startDate: newTask.startDate || null,
      ramp: Array.isArray(newTask.ramp) ? newTask.ramp.slice(0, RAMP_MAX_WEEKS) : [],
      points: calcPoints(newTask.importance),
      decayRate: calcDecay(newTask.importance, !!newTask.curse), completions:{} };
    update({...data, tasks:[...data.tasks, task]});
    setNewTask({name:"",catId:"xp",goals:[],importance:5,targetReps:1,days:[1,2,3,4,5],freq:"daily",weeklyTarget:3,icon:"",curse:false,startDate:null,ramp:[]});
    setView("tasks"); toast$(isWk ? "WEEKLY HABIT CREATED!" : "MISSION CREATED!");
  };

  // ── CATEGORY ACTIONS ────────────────────────────────────────────────────────
  const saveEditCat = (id, updates) =>
    update({...data, categories: data.categories.map(c=>c.id===id?{...c,...updates}:c)});
  const addCat = () => {
    if (!newCat.name.trim()) return;
    update({...data, categories:[...data.categories, {...newCat, id:`c${Date.now()}`, value:3.0, maxValue:parseInt(newCat.maxValue)}]});
    setNewCat({name:"",icon:"⭐",color:"#f59e0b",maxValue:10});
    toast$("CATEGORY ADDED!");
  };
  const deleteCat = (id) => {
    update({...data,
      categories: data.categories.filter(c=>c.id!==id),
      tasks: data.tasks.map(t=>t.catId===id?{...t,catId:null}:t)});
    toast$("CATEGORY DELETED — MISSIONS NEED REASSIGNMENT", "#fb923c");
  };

  // ── SETTINGS / CHARACTER / TITLES ───────────────────────────────────────────
  const setSetting = (key, val) => {
    const next = {...data, settings:{...data.settings, [key]:val}};
    if (key==="kanbanEnabled" && !val && view==="board") setView("dashboard");
    if (key==="downtimeEnabled" && !val && view==="downtime") setView("dashboard");
    if (key==="planEnabled" && !val && view==="plan") setView("dashboard");
    if (key==="bossEnabled" && !val && view==="boss") setView("dashboard");
    if (key==="pomodoroEnabled" && !val && view==="focus") setView("dashboard");
    if (key==="shopEnabled" && !val && view==="shop") setView("dashboard");
    if (view==="casino" || view==="focus") setView("dashboard");
    if (key==="questsEnabled" && !val && (view==="tasks"||view==="addTask"||view==="editTask"||view==="forecast")) setView("dashboard");
    if (key==="statsEnabled" && !val && view==="stats") setView("dashboard");
    if (key==="trainingEnabled" && !val && view==="training") setView("dashboard");
    update(next);
  };
  const setChar = (key, val) =>
    update({...data, character:{...data.character, [key]:val}});
  const toggleGear = (slot) =>
    update({...data, character:{...data.character,
      equipped:{...data.character.equipped, [slot]: data.character.equipped[slot]===false ? true : false}}});
  const saveTitle = (lvl) => {
    const name = titleDraft.trim();
    const ct = {...(data.customTitles||{})};
    if (name && name !== LEVELS[lvl].name) ct[lvl] = name; else delete ct[lvl];
    update({...data, customTitles: ct});
    setEditingTitleLvl(null);
    toast$("TITLE SAVED ✓");
  };

  // ── RESET (stats only — keeps missions, names, history, customization) ────────
  const resetStats = () => {
    update({...data,
      categories: data.categories.map(c=>({...c, value:0})),
      lastDecayDate: dateKey()});
    toast$("STATS RESET — BACK TO LEVEL 0", "#fb923c");
  };

  // ── BOARD (kanban) ──────────────────────────────────────────────────────────
  const boardAdd = () => {
    const text = boardInput.trim();
    if (!text) return;
    update({...data, kanban:{...data.kanban, todo:[...data.kanban.todo, {id:`k${Date.now()}`, text}]}});
    setBoardInput("");
    try { navigator.vibrate && navigator.vibrate(10); } catch {}
  };
  const boardMoveTo = (fromCol, id, toCol) => {
    if (fromCol === toCol) return;
    const card = data.kanban[fromCol].find(c=>c.id===id);
    if (!card) return;
    update({...data, kanban:{...data.kanban,
      [fromCol]: data.kanban[fromCol].filter(c=>c.id!==id),
      [toCol]: [...data.kanban[toCol], card]}});
    if (toCol==="done") { toast$("TASK COMPLETE ✓","#34d399"); try{navigator.vibrate&&navigator.vibrate([15,30,25]);}catch{} }
    else { try{navigator.vibrate&&navigator.vibrate(12);}catch{} }
  };
  const boardDelete = (col, id) =>
    update({...data, kanban:{...data.kanban, [col]: data.kanban[col].filter(c=>c.id!==id)}});
  const boardClearDone = () =>
    update({...data, kanban:{...data.kanban, done:[]}});
  // Long-press walks a card one step along the board, in the order it is laid
  // out: To Do -> In Progress -> Today -> Done. Done is the end of the line.
  const boardAdvance = (col, id) => {
    const i = BOARD_COL_IDS.indexOf(col);
    const next = (i >= 0 && i < BOARD_COL_IDS.length - 1) ? BOARD_COL_IDS[i+1] : null;
    if (next) boardMoveTo(col, id, next);
  };

  // ── COMPLETION BURST (the juice) ────────────────────────────────────────────
  // The XP leaves your finger and lands in the bar. Seeing the cause reach the
  // effect is most of why checking something off feels like anything — the
  // burst alone popped and vanished where you tapped, connected to nothing.
  const sendXpToBar = (x, y, color, label) => {
    const bar = xpBarRef.current;
    if (!bar || x == null) return;
    const r = bar.getBoundingClientRect();
    const id = Date.now() + Math.random();
    setFlyers(f=>[...f, { id, x, y, color, label,
      dx: (r.left + r.width*0.5) - x, dy: (r.top + r.height*0.5) - y }]);
    setTimeout(()=>setFlyers(f=>f.filter(z=>z.id!==id)), 900);
  };

  // Everything that happens when a mission is cleared, in one place so the
  // three call sites cannot drift into doing different amounts of it.
  const celebrate = (x, y, color, label, taskId) => {
    fireBurst(x, y, color, label);
    sendXpToBar(x, y, color, label);
    setCharReact(n=>n+1);
    // Was that the last one of the day? Worked out against how the day will
    // look once this rep lands, because state has not caught up yet.
    const due = data.tasks.filter(t => isDailyDueOn(t, today, data.categories));
    const won = due.filter(t => t.id === taskId || isWonOn(t, today));
    if (due.length > 0 && won.length >= due.length) setDayDone(n=>n+1);
  };

  const fireBurst = (x, y, color, label) => {
    if (x === null || x === undefined) return;
    const id = Date.now() + Math.random();
    setBursts(b=>[...b, {id, x, y, color, label}]);
    setTimeout(()=>setBursts(b=>b.filter(z=>z.id!==id)), 1100);
  };

  // ── MISSION ORDER / RESET ─────────────────────────────────────────────────────
  const moveTask = (id, dir) => {
    const sorted = [...data.tasks].sort((a,b)=>(a.order??0)-(b.order??0));
    const i = sorted.findIndex(t=>t.id===id);
    const j = i + dir;
    if (i<0 || j<0 || j>=sorted.length) return;
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
    const orderMap = {}; sorted.forEach((t,k)=>orderMap[t.id]=k);
    update({...data, tasks: data.tasks.map(t=>({...t, order:orderMap[t.id]}))});
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
  };
  // Reorder a task relative to a visible subset (e.g. today's list, where the
  // displayed order differs from global order). Swaps global order values with
  // the neighbor in that subset so the move matches what the user sees.
  const moveTaskWithin = (id, dir, visibleIds) => {
    const idx = visibleIds.indexOf(id);
    const nIdx = idx + dir;
    if (idx<0 || nIdx<0 || nIdx>=visibleIds.length) return;
    const otherId = visibleIds[nIdx];
    const a = data.tasks.find(t=>t.id===id), b = data.tasks.find(t=>t.id===otherId);
    if (!a || !b) return;
    const ao = a.order??0, bo = b.order??0;
    update({...data, tasks: data.tasks.map(t=>{
      if (t.id===id) return {...t, order:bo};
      if (t.id===otherId) return {...t, order:ao};
      return t;
    })});
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
  };
  // ── PLAN / SCHEDULE (time blocks on the calendar) ───────────────────────────
  const blocksForDay = (dk) => ((data.schedule||{})[dk] || []).slice().sort((a,b)=>a.start-b.start);
  const saveScheduleBlock = (dk, block) => {
    setData(cur=>{
      const sched = {...(cur.schedule||{})};
      const list = (sched[dk]||[]).slice();
      if (block.id) {
        const i = list.findIndex(b=>b.id===block.id);
        if (i>=0) list[i] = block; else list.push(block);
      } else {
        list.push({...block, id:`s${Date.now()}`});
      }
      sched[dk] = list;
      const n = {...cur, schedule:sched};
      persistRaw(n); return n;
    });
    try { navigator.vibrate && navigator.vibrate(10); } catch {}
  };
  const removeScheduleBlock = (dk, id) => {
    setData(cur=>{
      const sched = {...(cur.schedule||{})};
      sched[dk] = (sched[dk]||[]).filter(b=>b.id!==id);
      const n = {...cur, schedule:sched};
      persistRaw(n); return n;
    });
  };

  const resetAllQuests = () => {
    update({...data, tasks: data.tasks.map(t=>({...t, completions:{}, frozen:{}, createdAt: dateKey()}))});
    toast$("ALL MISSION HISTORY RESET");
  };
  const resetQuest = (id) => {
    update({...data, tasks:data.tasks.map(t=>t.id===id?{...t, completions:{}, createdAt: dateKey()}:t)});
    toast$("MISSION HISTORY RESET");
  };

  // ── SPIN GAMES (slot / wheel / blackjack, chosen at random) ─────────────────
  const spendCoins = (n) => setData(d=>{ const nd={...d, wallet:{...d.wallet, coinsSpent:(d.wallet.coinsSpent||0)+n}}; persistRaw(nd); return nd; });
  const awardGems  = (n) => setData(d=>{ const nd={...d, wallet:{...d.wallet, gemsEarned:(d.wallet.gemsEarned||0)+n}}; persistRaw(nd); return nd; });
  // Rewards are XP now — they raise every attribute, so they speed up your rank.
  const grantXP = (cur, xp) => ({
    ...cur,
    categories: cur.categories.map(c=>({...c, value: Math.min(c.maxValue, c.value + xp)})),
  });
  // XP is shown as whole numbers: internally 0.30, on screen 3.
  const trialProgress = (t) => {
    if (t.id === "weekly") return weeklyHabits.reduce((a,x)=>a+(getReps(x,today)||0),0);
    if (t.taskId) { const q = data.tasks.find(x=>x.id===t.taskId); return (q && isCompletedOn(q,today)) ? 1 : 0; }
    if (t.rankMin) return todayTasks.filter(x=>(x.importance||5) >= t.rankMin && isCompletedOn(x,today)).length;
    return todayDone;
  };
  // A timed trial can only be claimed before its hour is up.
  const trialOpen = (t) => (t.by == null) || (new Date().getHours() < t.by);
  const trialClaimed = (t) => !!(((data.challengeClaims||{})[today])||{})[t.id];
  const claimTrial = (t) => {
    if (trialClaimed(t) || trialProgress(t) < t.need || !trialOpen(t)) return;
    setData(cur=>{
      const day = {...(((cur.challengeClaims||{})[today])||{}), [t.id]:true};
      const n = {...grantXP(cur, t.xp), challengeClaims:{...(cur.challengeClaims||{}), [today]: day}};
      persistRaw(n); return n;
    });
    toast$(`TRIAL CLEARED  +${xpInt(t.xp)} XP`, "#a78bfa");
    try { navigator.vibrate && navigator.vibrate([20,40,20]); } catch {}
  };
  const claimChallenge = (gems) => {
    const xp = 0.30;
    setData(cur=>{ const n={...grantXP(cur, xp), challengeClaims:{...(cur.challengeClaims||{}), [dateKey()]:true}};
      persistRaw(n); return n; });
    toast$(`CHALLENGE COMPLETE  +${xpInt(xp)} XP`, "#a78bfa");
    try { navigator.vibrate && navigator.vibrate([10,40,20]); } catch {}
  };
  const claimBoss = (boss) => {
    setData(cur=>{ if ((cur.bossClaims||{})[boss.wkStart]) return cur;
      const n={...grantXP(cur, boss.xp), bossClaims:{...(cur.bossClaims||{}), [boss.wkStart]:boss.id}};
      persistRaw(n); return n; });
    toast$(`⚔ BOSS SLAIN  +${xpInt(boss.xp)} XP`, "#ff8f5e");
    try { navigator.vibrate && navigator.vibrate([20,50,20,50,40]); } catch {}
  };
  const claimTrophy = (t) => {
    if (data.trophies && data.trophies[t.id]) return;
    setData(cur=>{ if (cur.trophies && cur.trophies[t.id]) return cur;
      const xp = Math.max(0.12, Math.min(0.70, (t.gems||10)/70));
      const n={...grantXP(cur, xp), trophies:{...(cur.trophies||{}), [t.id]:dateKey()}};
      persistRaw(n); return n; });
    toast$(`🏆 ${t.name.toUpperCase()}  +XP`, "#ffc46b");
    try { navigator.vibrate && navigator.vibrate([10,40,20]); } catch {}
  };
  const markSpinUsed = (dk) => setData(d=>{
    const used = {...(d.wallet.spinsUsedByDay||{})}; used[dk]=(used[dk]||0)+1;
    const nd={...d, wallet:{...d.wallet, spinsUsedByDay:used}}; persistRaw(nd); return nd;
  });

  // ── DOWNTIME ────────────────────────────────────────────────────────────────
  // Starting a session writes down the clock and nothing else. The charge is
  // worked out from elapsed time when it ends, so shutting the app mid-session
  // neither escapes the cost nor double-charges it, and no ticking write storm
  // is needed to keep a number on screen moving.
  const startSession = (sinkId, licensed) => {
    if (data.session) { toast$("A SESSION IS ALREADY RUNNING", "#ffc46b"); return; }
    const dk = dateKey();
    const mins = sinkMins(data, sinkId);
    const sink = sinkById(sinkId);
    if (licensed && passesLeft(data, dk) <= 0) {
      toast$(`NO PASS \u00b7 CLEAR ${TASKS_PER_PASS} MISSIONS TO EARN ONE`, "#ffc46b"); return;
    }
    setData(cur=>{
      const used = { ...((cur.wallet||{}).passesUsedByDay||{}) };
      if (licensed) used[dk] = (used[dk] || 0) + 1;
      const n = { ...cur,
        session: { sinkId, startedAt: Date.now(), mins, licensed: !!licensed },
        wallet: { ...cur.wallet, passesUsedByDay: used } };
      persistRaw(n); return n;
    });
    toast$(licensed
      ? `\u23f1 ${mins} MIN ON ${sink.name.toUpperCase()} \u00b7 PASS SPENT`
      : `\u23f1 ${sink.name.toUpperCase()} \u00b7 NO PASS \u00b7 THIS IS COSTING YOU`,
      licensed ? sink.color : BAD);
    try { navigator.vibrate && navigator.vibrate(14); } catch {}
  };

  // Ending charges what the clock says and writes the session to the log. The
  // same path runs whether END was tapped or the app simply came back with a
  // session still open, so the two can never disagree.
  const endSession = () => {
    const sess = data.session;
    if (!sess) return;
    const st = sessionState(sess);
    const raw = sessionCostRaw(sess);
    const sink = sinkById(sess.sinkId);
    const viceId = ((data.wallet||{}).sinkVice||{})[sess.sinkId];
    setData(cur=>{
      let tasks = cur.tasks;
      // If this sink is tied to a forbidden mission, an unlicensed session is
      // a slip on it — logged the same way tapping it would, so the night
      // settles it with everything else rather than charging twice here.
      if (!sess.licensed && viceId) {
        const d = dateKey();
        tasks = cur.tasks.map(t => (t.id === viceId && t.vice)
          ? { ...t, completions: { ...(t.completions||{}), [d]: 1 } } : t);
      }
      const log = [ ...((cur.wallet||{}).sessions||[]),
        { sinkId: sess.sinkId, at: new Date(sess.startedAt).toISOString(),
          mins: +st.elapsedMin.toFixed(1), over: +st.overMin.toFixed(1),
          licensed: !!sess.licensed, cost: +raw.toFixed(4) } ].slice(-SESSION_LOG_MAX);
      const n = { ...cur, session: null, tasks,
        categories: raw > 0
          ? cur.categories.map(c=>({ ...c, value: Math.max(0, c.value - raw) }))
          : cur.categories,
        wallet: { ...cur.wallet, sessions: log } };
      persistRaw(n); return n;
    });
    const lost = xpInt(raw / XP_MAX * 1000);
    toast$(lost > 0
      ? `${sink.name.toUpperCase()} \u00b7 ${Math.round(st.elapsedMin)} MIN \u00b7 \u2212${lost} XP`
      : `${sink.name.toUpperCase()} \u00b7 ${Math.round(st.elapsedMin)} MIN \u00b7 CLEAN`,
      lost > 0 ? BAD : GOOD);
    try { navigator.vibrate && navigator.vibrate(lost > 0 ? 22 : 10); } catch {}
  };

  const openSpin = () => {
    const dk = dateKey();
    const unlocked = spinsUnlocked(data, dk);
    const used = (data.wallet.spinsUsedByDay||{})[dk]||0;
    if (used >= unlocked) { toast$("COMPLETE MORE MISSIONS TO UNLOCK A SPIN","#ffc46b"); return; }
    if (coinBalance(data.wallet) < SPIN_COST) { toast$(`NEED ${SPIN_COST} COINS TO PLAY`,"#ffc46b"); return; }
    const game = SPIN_GAMES[Math.floor(Math.random()*SPIN_GAMES.length)];
    setSpinGame(game); setSpinState("ready"); setSpinResult(null); setView("casino");
  };

  // Start a play: deduct the bet, consume a spin, hand control to the game UI
  const beginPlay = () => {
    if (spinState === "spinning" || spinState === "playing") return;
    const dk = dateKey();
    const unlocked = spinsUnlocked(data, dk);
    const used = (data.wallet.spinsUsedByDay||{})[dk]||0;
    if (used >= unlocked) { toast$("COMPLETE MORE MISSIONS TO UNLOCK A SPIN","#ffc46b"); return; }
    if (coinBalance(data.wallet) < SPIN_COST) { toast$(`NEED ${SPIN_COST} COINS`,"#ffc46b"); return; }
    spendCoins(SPIN_COST);
    markSpinUsed(dk);
    setSpinResult(null);
    setSpinState(spinGame==="blackjack" ? "playing" : "spinning");
  };
  // Called by each game when its animation/round resolves
  const settleSpin = (gems, rarity) => {
    awardGems(gems);
    setSpinResult({ rarity: rarity || (gems>=80?"legendary":gems>=34?"epic":gems>=16?"rare":gems>=7?"uncommon":"common"), gems });
    setSpinState("done");
    if (gems > 0) {
      fireConfettiBig(RARITY[rarity||"rare"].color);
      try { navigator.vibrate && navigator.vibrate(gems>=80?[40,60,40,60,120]:[30,50,40]); } catch {}
    } else {
      try { navigator.vibrate && navigator.vibrate(40); } catch {}
    }
  };
  const newRound = () => {
    if (spinsAvailRef.current > 0 && coinBalRef.current >= SPIN_COST) {
      const g = SPIN_GAMES[Math.floor(Math.random()*SPIN_GAMES.length)];
      setSpinGame(g); setSpinState("ready"); setSpinResult(null);
    } else {
      setSpinState("ready"); setSpinResult(null);
    }
  };

  // ── STREAK SHIELD (consumable item) ─────────────────────────────────────────
  const SHIELD_COST = 30;
  const buyShield = () => {
    setData(cur=>{
      const w = cur.wallet;
      const bal = Math.max(0,(w.gemsEarned||0)-(w.gemsSpent||0));
      if (bal < SHIELD_COST) { toast$("NOT ENOUGH GEMS","#ffc46b"); return cur; }
      const n = {...cur, wallet:{...w, gemsSpent:(w.gemsSpent||0)+SHIELD_COST, shields:(w.shields||0)+1}};
      persistRaw(n); return n;
    });
    toast$("🛡 STREAK SHIELD ACQUIRED", "#9db4ff");
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
  };
  // Protect a missed scheduled day: streak survives, decay refunded.
  const useShield = (tid, dk) => {
    const task = data.tasks.find(t=>t.id===tid); if (!task) return;
    if ((data.wallet.shields||0) < 1) { toast$("NO SHIELDS — BUY ONE IN THE SHOP","#ffc46b"); return; }
    if (!isScheduledOn(task, dk) || isCompletedOn(task, dk) || (task.frozen||{})[dk]) return;
    const processed = dk < data.lastDecayDate;         // decay already charged? refund it
    const refund = processed ? taskDecayOn(task, dk) : 0;
    setData(cur=>{
      const t2 = cur.tasks.map(t=> t.id!==tid ? t : {...t, frozen:{...(t.frozen||{}), [dk]:true}});
      const cats = cur.categories.map(c=> c.id!==task.catId ? c
        : {...c, value: Math.min(c.maxValue, c.value + refund)});
      const n = {...cur, tasks:t2, categories:cats,
        wallet:{...cur.wallet, shields:(cur.wallet.shields||0)-1}};
      persistRaw(n); return n;
    });
    toast$("🛡 DAY SHIELDED — STREAK PROTECTED", "#9db4ff");
    try { navigator.vibrate && navigator.vibrate([12,30,12]); } catch {}
  };

  // ── FREEZE ──────────────────────────────────────────────────────────────────
  // A frozen day still shows up and can still be completed — it just costs
  // nothing when it isn't. Days are stamped into the mission's own frozen map,
  // which decay, streaks and the calendar already understand.
  const FREEZE_MAX_DAYS = 7;
  const freezeDaysFor = (task) => {
    if (!task) return 0;
    const f = task.frozen || {};
    let n = 0;
    const cur = dayNow();
    for (let i=0;i<FREEZE_MAX_DAYS;i++) { if (f[dateKey(cur)]) n++; else break; cur.setDate(cur.getDate()+1); }
    return n;
  };
  const freezeQuest = (tid, days) => {
    const task = data.tasks.find(t=>t.id===tid); if (!task) return;
    const n = Math.max(0, Math.min(FREEZE_MAX_DAYS, days));
    setData(cur=>{
      const t2 = cur.tasks.map(t=>{
        if (t.id !== tid) return t;
        const frozen = { ...(t.frozen||{}) };
        // Clear whatever forward window is already set, then lay down the new one.
        const c = dayNow();
        for (let i=0;i<FREEZE_MAX_DAYS;i++) { delete frozen[dateKey(c)]; c.setDate(c.getDate()+1); }
        const c2 = dayNow();
        for (let i=0;i<n;i++) { frozen[dateKey(c2)] = true; c2.setDate(c2.getDate()+1); }
        return { ...t, frozen };
      });
      const nx = {...cur, tasks:t2}; persistRaw(nx); return nx;
    });
    toast$(n ? `❄ FROZEN FOR ${n} DAY${n>1?"S":""}` : "FREEZE LIFTED", n ? "#7fd4ff" : "#ffc46b");
    try { navigator.vibrate && navigator.vibrate([12,28,12]); } catch {}
  };
  // Evaluated during render, so it has to survive the pre-load pass where
  // data is still null.
  const freezeAllOn = !!(data && data.freezeAll && data.freezeAll.from);
  const toggleFreezeAll = () => {
    setData(cur=>{
      // Thawing frees today onward. Days already past stay protected — they
      // were frozen when they happened and charging them now would be a trap.
      const todayK = dateKey();
      const nx = cur.freezeAll && cur.freezeAll.from
        ? { ...cur, freezeAll: null, tasks: cur.tasks.map(t=>{
            if (!(t.frozen||{})[todayK]) return t;
            const frozen = {...t.frozen}; delete frozen[todayK];
            return {...t, frozen};
          }) }
        : stampGlobalFreeze({ ...cur, freezeAll: { from: dateKey() } });
      persistRaw(nx); return nx;
    });
    toast$(freezeAllOn ? "THAW — MISSIONS COUNT AGAIN" : "❄ EVERYTHING FROZEN",
           freezeAllOn ? "#ffc46b" : "#7fd4ff");
    try { navigator.vibrate && navigator.vibrate([14,34,14]); } catch {}
  };

  // ── SHOP ────────────────────────────────────────────────────────────────────
  const buyItem = (item) => {
    setData(cur=>{
      const w = cur.wallet;
      const alreadyOwned = (w.owned||[]).includes(item.id);
      if (alreadyOwned) return cur; // equip handled separately by tap
      const streak = bestPerfectStreak(cur);
      if (item.gate?.streak && streak < item.gate.streak) {
        toast$(`NEEDS A ${item.gate.streak}-DAY PERFECT STREAK`,"#ffc46b"); return cur;
      }
      const bal = Math.max(0,(w.gemsEarned||0)-(w.gemsSpent||0));
      if (bal < item.gems) { toast$("NOT ENOUGH GEMS","#ffc46b"); return cur; }
      const n = {...cur, wallet:{...w, gemsSpent:(w.gemsSpent||0)+item.gems,
        owned:[...(w.owned||[]), item.id],
        // Stamped so the reckoning knows which month he answered in.
        petEarned: item.type === "pet"
          ? {...(w.petEarned||{}), [item.id]: dateKey()} : (w.petEarned||{})}};
      persistRaw(n);
      fireConfettiBig(RARITY[item.rarity].color);
      toast$(`UNLOCKED ${item.name.toUpperCase()}!`, RARITY[item.rarity].color);
      try { navigator.vibrate && navigator.vibrate([20,40,30]); } catch {}
      return n;
    });
  };
  // Dojutsu aren't shop items — they're earned, so they equip on their own path.
  const setCos = (slot, val) => {
    setData(cur=>{
      const n = {...cur, wallet:{...cur.wallet,
        equippedCosmetics:{...(cur.wallet.equippedCosmetics||{}), [slot]: val}}};
      persistRaw(n); return n;
    });
    try { navigator.vibrate && navigator.vibrate(10); } catch {}
  };
  const equipCosmetic = (item) => {
    setData(cur=>{
      if (!(cur.wallet.owned||[]).includes(item.id)) return cur;
      let nw;
      if (item.type === "pet") {
        nw = {...cur.wallet, pet: cur.wallet.pet===item.id ? null : item.id};
      } else {
        const eq = {...(cur.wallet.equippedCosmetics||{})};
        eq[item.type] = eq[item.type]===item.id ? null : item.id;
        nw = {...cur.wallet, equippedCosmetics:eq};
      }
      const n = {...cur, wallet:nw};
      persistRaw(n); return n;
    });
    try { navigator.vibrate && navigator.vibrate(10); } catch {}
  };

  // ── RESET / DEVELOPER TOOLS ─────────────────────────────────────────────────
  const resetGems = () => { setData(cur=>{ const n={...cur, wallet:{...cur.wallet, gemsEarned:0, gemsSpent:0}}; persistRaw(n); return n; }); toast$("GEMS RESET","#fb923c"); };
  const resetCoins = () => { setData(cur=>{ const n={...cur, wallet:{...cur.wallet, coinsEarned:0, coinsSpent:0, coinsByTaskDay:{}}}; persistRaw(n); return n; }); toast$("COINS RESET","#fb923c"); };
  // Wardrobe = your rank and the mission history that earned it.
  const resetWardrobe = () => {
    update({...data,
      categories: data.categories.map(c=>({...c, value:0})),
      tasks: data.tasks.map(t=>({...t, completions:{}, frozen:{}, createdAt: dateKey()})),
      flags: {...(data.flags||{}), maxLevel:0, maxForm:0},
      character: {...data.character, appearLevel:null},
      lastDecayDate: dateKey()});
    toast$("WARDROBE RESET — BACK TO ACADEMY STUDENT", "#fb923c");
  };
  const resetDojutsu = () => {
    setData(cur=>{
      // Any goal already satisfied is locked, so it has to be re-earned from a
      // fresh streak instead of paying out again the instant we clear it.
      const lock = {...((cur.flags||{}).eyeLock||{})};
      (cur.tasks||[]).forEach(t=>{
        const st = getStreak(t);
        (t.goals||[]).forEach(g=>{ if (g && g.eye && g.days && st >= g.days) lock[eyeLockKey(t.id, g)] = true; });
      });
      const n = {...cur,
        flags:{...(cur.flags||{}), eyeLock: lock},
        wallet:{...cur.wallet,
          owned:((cur.wallet.owned)||[]).filter(id=>!String(id).startsWith("eye_")),
          eyeSides:{},
          equippedCosmetics:{...(cur.wallet.equippedCosmetics||{}), eye:null, eyeL:null, eyeR:null}}};
      persistRaw(n); return n;
    });
    toast$("DOJUTSU RESET — RE-EARN THEM WITH A FRESH STREAK", "#fb923c");
  };
  const resetSummons = () => {
    setData(cur=>{
      const n = {...cur, wallet:{...cur.wallet,
        owned:((cur.wallet.owned)||[]).filter(id=>!String(id).startsWith("pet_")),
        pet:null}};
      persistRaw(n); return n;
    });
    toast$("SUMMONS RESET", "#fb923c");
  };
  const resetCosmetics = () => { setData(cur=>{ const n={...cur, wallet:{...cur.wallet, owned:[], equippedCosmetics:{}, pet:null}}; persistRaw(n); return n; }); toast$("COSMETICS RESET","#fb923c"); };
  const devSetCurrency = (coinsVal, gemsVal) => {
    setData(cur=>{
      const w = {...cur.wallet};
      if (coinsVal!=null && !isNaN(coinsVal)) { w.coinsEarned = Math.max(0,Math.round(coinsVal)) + (w.coinsSpent||0); }
      if (gemsVal!=null && !isNaN(gemsVal)) { w.gemsEarned = Math.max(0,Math.round(gemsVal)) + (w.gemsSpent||0); }
      const n={...cur, wallet:w}; persistRaw(n); return n;
    });
    toast$("DEV: CURRENCY SET","#a855f7");
  };
  // Dev: force how many spins are AVAILABLE today, regardless of XP earned.
  // available = unlocked - used, so used = unlocked - want (may go negative = bonus spins).
  const devSetAvailableSpins = (avail) => {
    setData(cur=>{
      const dk = dateKey();
      const unlocked = spinsUnlocked(cur, dk);
      const want = Math.max(0, Math.min(4, Math.round(avail)));
      const used = unlocked - want;
      const map = {...(cur.wallet.spinsUsedByDay||{})}; map[dk] = used;
      const n = {...cur, wallet:{...cur.wallet, spinsUsedByDay:map}};
      persistRaw(n); return n;
    });
    toast$("DEV: SPINS SET","#a855f7");
  };

  // ── PERFECT-DAY JACKPOT ─────────────────────────────────────────────────────
  const claimPerfectDay = () => {
    const dk = dateKey();
    if ((data.wallet.perfectClaimedByDay||{})[dk]) return;
    const claimed = {...(data.wallet.perfectClaimedByDay||{})}; claimed[dk]=true;
    update({...grantXP(data, PERFECT_DAY_XP), wallet:{...data.wallet, perfectClaimedByDay:claimed}});
    setPerfectShow(true);
    fireConfettiBig("#f59e0b");
    try { navigator.vibrate && navigator.vibrate([40,60,40,60,40,60,150]); } catch {}
    setTimeout(()=>setPerfectShow(false), 3800);
  };

  const fireConfettiBig = (color) => {
    const pieces = Array.from({length:80},(_,i)=>({
      id: Date.now()+i+Math.random(),
      x: Math.random()*100,
      delay: Math.random()*0.5,
      dur: 1.6 + Math.random()*1.4,
      color: i%3===0 ? color : i%3===1 ? "#ffd76b" : "#fff",
      size: 6 + Math.random()*8,
      rot: Math.random()*360,
    }));
    setConfetti(pieces);
    setTimeout(()=>setConfetti([]), 3400);
  };

  // ── REMINDERS-STYLE LISTS ───────────────────────────────────────────────────
  const mutateList = (id, fn) => update({...data, lists: data.lists.map(l=>l.id===id?fn(l):l)});
  const addList = () => {
    const name = listInput.trim(); if (!name) return;
    const color = LIST_COLORS[data.lists.length % LIST_COLORS.length];
    update({...data, lists:[...data.lists, {id:`l${Date.now()}`, name, color, items:[]}]});
    setListInput("");
  };
  const toggleCollapse = (listId, itemId) => {
    mutateList(listId, l=>({...l, items:l.items.map(it=>it.id===itemId?{...it, collapsed:!it.collapsed}:it)}));
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
  };
  const commitListEdit = () => {
    const le = listEdit; if (!le) { return; }
    const text = (le.text||"").trim();
    setListEdit(null);
    if (!text) return;
    if (le.kind === "list") { mutateList(le.listId, l=>({...l, name:text})); return; }
    mutateList(le.listId, l=>({...l, items: le.parentId
      ? l.items.map(it=>it.id!==le.parentId?it:{...it, children:(it.children||[]).map(c=>c.id===le.itemId?{...c,text}:c)})
      : l.items.map(it=>it.id===le.itemId?{...it,text}:it)}));
  };
  const editingList = (lid)          => listEdit && listEdit.kind==="list" && listEdit.listId===lid;
  const editingItem = (lid,iid,pid)  => listEdit && listEdit.kind==="item" && listEdit.listId===lid
                                        && listEdit.itemId===iid && (listEdit.parentId||null)===(pid||null);
  const deleteList = (id) => {
    update({...data, lists:data.lists.filter(l=>l.id!==id)});
    if (openListId===id) setOpenListId(null);
  };
  const addListItem = (listId, parentId) => {
    const text = (parentId ? subInput : itemInput).trim(); if (!text) return;
    mutateList(listId, l=>{
      if (!parentId) return {...l, items:[...l.items, {id:`i${Date.now()}`, text, done:false, children:[]}]};
      return {...l, items:l.items.map(it=>it.id===parentId?{...it, collapsed:false, children:[...(it.children||[]), {id:`i${Date.now()}`, text, done:false}]}:it)};
    });
    if (parentId) { setSubInput(""); setSubFor(null); } else setItemInput("");
  };
  const toggleListItem = (listId, itemId, parentId) => mutateList(listId, l=>({...l, items:l.items.map(it=>{
    if (parentId) { if (it.id!==parentId) return it; return {...it, children:(it.children||[]).map(c=>c.id===itemId?{...c,done:!c.done}:c)}; }
    return it.id===itemId?{...it,done:!it.done}:it;
  })}));
  const deleteListItem = (listId, itemId, parentId) => mutateList(listId, l=>({...l, items: parentId
    ? l.items.map(it=>it.id!==parentId?it:{...it, children:(it.children||[]).filter(c=>c.id!==itemId)})
    : l.items.filter(it=>it.id!==itemId)}));
  const sendToBoard = (listId, itemId, parentId) => {
    const list = data.lists.find(l=>l.id===listId); if (!list) return;
    let texts = [];
    if (parentId) {
      const p = list.items.find(i=>i.id===parentId);
      const c = (p?.children||[]).find(c=>c.id===itemId);
      if (c) texts = [c.text];
    } else {
      const it = list.items.find(i=>i.id===itemId);
      if (it) texts = [it.text, ...(it.children||[]).map(c=>c.text)];
    }
    if (!texts.length) return;
    const cards = texts.map((t,i)=>({id:`k${Date.now()+i}`, text:t}));
    const newLists = data.lists.map(l=>l.id!==listId?l:{...l, items: parentId
      ? l.items.map(it=>it.id!==parentId?it:{...it, children:(it.children||[]).filter(c=>c.id!==itemId)})
      : l.items.filter(it=>it.id!==itemId)});
    update({...data, lists:newLists, kanban:{...data.kanban, todo:[...data.kanban.todo, ...cards]}});
    toast$(`SENT TO BOARD (${cards.length})`);
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
  };

  // Move a board card into a list (removes it from the board).
  const sendCardToList = (col, cardId, listId, parentId=null) => {
    const card = (data.kanban[col]||[]).find(c=>c.id===cardId);
    const list = data.lists.find(l=>l.id===listId);
    if (!card || !list) return;
    const parent = parentId ? list.items.find(i=>i.id===parentId) : null;
    if (parentId && !parent) return;
    const newItem = parentId
      ? { id:`li${Date.now()}`, text:card.text, done:false }
      : { id:`li${Date.now()}`, text:card.text, done:false, children:[] };
    update({
      ...data,
      kanban: {...data.kanban, [col]: data.kanban[col].filter(c=>c.id!==cardId)},
      lists: data.lists.map(l=> l.id!==listId ? l : (parentId
        ? {...l, items: l.items.map(it=>it.id!==parentId?it:{...it, children:[...(it.children||[]), newItem]})}
        : {...l, items:[...l.items, newItem]})),
    });
    setCardMenu(null);
    toast$(`MOVED UNDER ${(parent ? parent.text : list.name).toUpperCase()}`);
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
  };

  // Drag-and-drop (pointer-based so it works on iPhone)
  const COLS = BOARD_COL_IDS;
  // Which column is under the pointer. The board is a 2x2 grid whose rows are
  // NOT equal heights — each column grows with its cards — so splitting the
  // bounding box in half would drop cards in the wrong row. This measures the
  // real column boxes and takes the nearest one, which is exact when the
  // pointer is inside one and sensible when it is in the gutter.
  const colAtPoint = (x, y) => {
    const host = boardRef.current; if (!host) return null;
    let best = null, bestD = Infinity;
    host.querySelectorAll("[data-col]").forEach(el=>{
      const r = el.getBoundingClientRect();
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      const d = dx*dx + dy*dy;
      if (d < bestD) { bestD = d; best = el.getAttribute("data-col"); }
    });
    return best;
  };
  const dragStart = (e, col, card) => {
    if (e.button !== undefined && e.button !== 0) return;
    dragMeta.current = { col, card, startX:e.clientX, startY:e.clientY, active:false, consumed:false };
    // long-press (~480ms) = quick-advance to next column, with haptic
    const lp = setTimeout(()=>{
      const m = dragMeta.current;
      if (m && !m.active && !m.consumed) {
        m.consumed = true;
        try { navigator.vibrate && navigator.vibrate(18); } catch {}
        boardAdvance(m.col, m.card.id);
      }
    }, 480);
    const move = (ev) => {
      const m = dragMeta.current; if (!m) return;
      const dx = ev.clientX - m.startX, dy = ev.clientY - m.startY;
      if (Math.hypot(dx,dy) > 10) clearTimeout(lp);         // moving cancels long-press
      // Sideways starts a drag immediately. Downward has to beat the page
      // scroll, so it needs a longer pull before it counts — without this a
      // card could never be dragged into the row beneath it.
      if (!m.active && ((Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy))
                        || (Math.abs(dy) > 34 && Math.abs(dy) > Math.abs(dx)))) {
        m.active = true;
        try { navigator.vibrate && navigator.vibrate(10); } catch {}
      }
      if (m.active) {
        ev.preventDefault();
        setDrag({ col:m.col, id:m.card.id, text:m.card.text, x:ev.clientX, y:ev.clientY });
        setDragOverCol(colAtPoint(ev.clientX, ev.clientY));
      }
    };
    const up = (ev) => {
      clearTimeout(lp);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const m = dragMeta.current; dragMeta.current = null;
      setDrag(null); setDragOverCol(null);
      if (m && m.active && boardRef.current) {
        const target = colAtPoint(ev.clientX, ev.clientY);
        if (target) boardMoveTo(m.col, m.card.id, target);
      } else if (m && !m.active && !m.consumed) {
        const dist = Math.hypot(ev.clientX - m.startX, ev.clientY - m.startY);
        if (dist < 8) setCardMenu({ col:m.col, cardId:m.card.id, mode:"actions" }); // tap = open card sheet
      }
    };
    window.addEventListener("pointermove", move, { passive:false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // ── POMODORO CONTROLS ───────────────────────────────────────────────────────
  const pomoReset = () => {
    setPomoRunning(false);
    setPomoLeft((pomoPhase==="work" ? (data.pomodoro.workMin||25) : (data.pomodoro.breakMin||5))*60);
  };
  const setPomoDur = (key, val) => {
    const next = {...data, pomodoro:{...data.pomodoro, [key]:val}};
    update(next);
    if (!pomoRunning) {
      if (key==="workMin" && pomoPhase==="work") setPomoLeft(val*60);
      if (key==="breakMin" && pomoPhase==="break") setPomoLeft(val*60);
    }
  };

  if (!data) return (
    <div style={{
      background:"radial-gradient(ellipse at 50% 34%, #2d2634 0%, #161219 46%, #070609 100%)",
      minHeight:"100vh",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",
      fontFamily:"ui-rounded,'SF Pro Rounded',Nunito,-apple-system,sans-serif",position:"relative",overflow:"hidden"}}>
      <style>{`
        @keyframes emberPulse { 0%,100%{opacity:.55;filter:drop-shadow(0 0 6px #ff6a1e)} 50%{opacity:1;filter:drop-shadow(0 0 16px #ff7a2e)} }
        @keyframes forgeGlow { 0%,100%{opacity:.30;transform:scale(1)} 50%{opacity:.5;transform:scale(1.06)} }
        @keyframes sparkRise { 0%{transform:translateY(0);opacity:0} 20%{opacity:1} 100%{transform:translateY(-120px);opacity:0} }
        @keyframes loadFill { 0%{transform:translateX(-100%)} 100%{transform:translateX(100%)} }
        @keyframes helmRise { 0%{opacity:0;transform:translateY(14px)} 100%{opacity:1;transform:translateY(0)} }
      `}</style>
      {/* forge glow */}
      <div style={{position:"absolute",width:520,height:460,borderRadius:"50%",
        background:"radial-gradient(circle, #ec5e23 0%, rgba(236,94,35,0) 62%)",
        top:"26%",animation:"forgeGlow 3.4s ease-in-out infinite",pointerEvents:"none"}}/>
      {/* rising sparks */}
      {[0,1,2,3,4,5].map(i=>(
        <div key={i} style={{position:"absolute",bottom:"38%",left:`${40+i*4}%`,
          width:3+ (i%3),height:3+(i%3),borderRadius:"50%",background:"#ffb45a",
          animation:`sparkRise ${2.2+i*0.4}s ease-in ${i*0.5}s infinite`,opacity:0}}/>
      ))}
      {/* helm */}
      <div style={{animation:"helmRise .8s ease both",position:"relative",zIndex:2}}>
        <svg width="172" height="172" viewBox="0 0 1024 1024">
          <defs>
            <linearGradient id="ls_steel" x1="0.2" y1="0" x2="0.5" y2="1">
              <stop offset="0%" stopColor="#9eaab9"/><stop offset="40%" stopColor="#5c6672"/><stop offset="100%" stopColor="#262a31"/>
            </linearGradient>
            <linearGradient id="ls_dark" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4a525e"/><stop offset="100%" stopColor="#1b1e24"/>
            </linearGradient>
            <radialGradient id="ls_eye" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffe7a0"/><stop offset="55%" stopColor="#ff7a1e"/><stop offset="100%" stopColor="#b51d00"/>
            </radialGradient>
          </defs>
          <path d="M512 235 C 392 235 330 300 322 408 C 318 470 326 560 352 636 C 372 694 430 740 512 740 C 594 740 652 694 672 636 C 698 560 706 470 702 408 C 694 300 632 235 512 235 Z" fill="url(#ls_dark)"/>
          <path d="M512 262 C 408 262 356 318 349 412 C 345 470 353 552 376 622 C 393 672 444 712 512 712 C 580 712 631 672 648 622 C 671 552 679 470 675 412 C 668 318 616 262 512 262 Z" fill="url(#ls_steel)"/>
          <path d="M360 432 C 430 392 594 392 664 432 L 648 470 C 586 440 438 440 376 470 Z" fill="#20242b" opacity="0.9"/>
          <rect x="503" y="300" width="18" height="412" fill="#23272e" opacity="0.85"/>
          <rect x="508" y="300" width="5" height="412" fill="#a9b4c2" opacity="0.4"/>
          <path d="M398 470 L 486 506 L 486 542 L 396 512 Z" fill="#0c0e12"/>
          <path d="M626 470 L 538 506 L 538 542 L 628 512 Z" fill="#0c0e12"/>
          <g style={{animation:"emberPulse 1.8s ease-in-out infinite",transformOrigin:"center"}}>
            <ellipse cx="446" cy="510" rx="40" ry="15" fill="url(#ls_eye)"/>
            <ellipse cx="578" cy="510" rx="40" ry="15" fill="url(#ls_eye)"/>
          </g>
          {[0,1,2,3,4].map(i=>(<rect key={i} x={452+i*24} y="588" width="9" height={70-Math.abs(2-i)*10} rx="4" fill="#15181d"/>))}
          {[[372,430],[652,430],[386,600],[638,600]].map(([x,y],i)=>(<circle key={i} cx={x} cy={y} r="9" fill="#2a2f37"/>))}
          <path d="M392 560 l 60 26" stroke="#cdd6e0" strokeWidth="3" opacity="0.35" fill="none"/>
          <path d="M636 552 l -54 22" stroke="#cdd6e0" strokeWidth="3" opacity="0.30" fill="none"/>
        </svg>
      </div>
      {/* title */}
      <div style={{marginTop:20,fontSize:22,fontWeight:900,letterSpacing:6,color:"#e8e2ea",
        textShadow:"0 2px 20px rgba(0,0,0,0.7)",zIndex:2}}>LIFE&nbsp;RPG</div>
      <div style={{marginTop:7,fontSize:10.5,fontWeight:800,letterSpacing:3,color:"#c9743a",zIndex:2}}>FORGED IN DISCIPLINE</div>
      {/* loading bar */}
      <div style={{marginTop:26,width:190,height:4,borderRadius:3,background:"rgba(255,255,255,0.08)",overflow:"hidden",position:"relative",zIndex:2}}>
        <div style={{position:"absolute",inset:0,width:"60%",borderRadius:3,
          background:"linear-gradient(90deg,transparent,#ff7a2e,#ffb45a,#ff7a2e,transparent)",
          animation:"loadFill 1.3s ease-in-out infinite"}}/>
      </div>
    </div>
  );

  // ── COMPUTED ────────────────────────────────────────────────────────────────
  const S = data.settings;
  const cz = data.character;
  const today = currentDay;
  const todayTasks = data.tasks.filter(t=>t.catId && data.categories.find(c=>c.id===t.catId)
    && !isWeekly(t) && !t.vice && isScheduledOn(t,today));
  // Kept out of the day's count on purpose: a forbidden mission is not
  // something to finish, so counting it would make a clean day read as unfinished.
  const todayVices = data.tasks.filter(t=>t.catId && data.categories.find(c=>c.id===t.catId)
    && t.vice && isScheduledOn(t, today));
  // THE SPLIT. Essentials are what the day is judged on; everything else is a
  // habit log that happens to live on the same screen. Forbidden missions are
  // scored with the essentials when they are essential, because a slip costs
  // the perfect day exactly like a missed mission.
  // One list. The essential/casual split is gone: everything on the day counts.
  const todayEssential = todayTasks;
  const todayScored = [...todayTasks, ...todayVices];

  // ── THE SKY ─────────────────────────────────────────────────────────────────
  // A fixed theme resolves straight through; "live" reads the clock and the
  // state of the day. skyTick is in the expression only to make this recompute
  // on the minute — without it the sky would not turn until something else
  // re-rendered the page.
  const atRisk = (()=>{
    void skyTick;
    // Forbidden missions are deliberately NOT counted. There is nothing to
    // finish on one: a forbidden mission you have not touched is the good
    // outcome, so counting it as unfinished would turn the sky red every
    // evening you were winning.
    const openEssentials = todayEssential.filter(t => !isCompletedOn(t, today)).length;
    // No warning before the last stretch either, or it is red all evening.
    return openEssentials > 0 && msToRollover() <= 3 * 3600 * 1000;
  })();
  // The WALL CLOCK hour, not dayNow() — dayNow is shifted back three hours so
  // that date keys land on the right day, which makes its getHours() useless
  // for "what does the sky look like right now" (1am would read as 10pm).
  const T = resolveTheme(S.theme, new Date().getHours(), atRisk);
  const weeklyHabits = data.tasks.filter(t=>t.catId && data.categories.find(c=>c.id===t.catId) && isWeekly(t) && isLiveOn(t, today));
  const todayDone = todayScored.filter(t=>isWonOn(t,today)).length;
  const allDone = todayScored.length>0 && todayDone===todayScored.length;

  // ── TODAY'S ORDER ─────────────────────────────────────────────────────────
  // Keyed off `today`, which is currentDay and ticks over at midnight on its
  // own — so the numbers clear themselves even if the app is left open.
  const dayRanks   = dayOrderRanks(data, today);
  const orderedNow = dayOrderIds(data, today)
    .map(id => data.tasks.find(t => t.id === id))
    .filter(t => t && !isCompletedOn(t, today));
  // dk defaults to today, so every existing caller keeps working; the planner
  // passes a future day.
  // Promote or demote a mission for ONE day, without touching what it is the
  // rest of the time. Setting the override back to its standing value deletes
  // the entry rather than storing a redundant one, so the map stays clean.
  const setOrderSlot = (tid, rank, dk) => {
    const day = dk || dateKey();
    setData(cur => {
      const ids = dayOrderInsert(cur, day, tid, rank);
      const nx = { ...cur, dayOrder: dayOrderWith(cur, day, ids) };
      persistRaw(nx); return nx;
    });
    const when = day === dateKey() ? "TODAY" : prettyDay(day).toUpperCase();
    toast$(rank > 0 ? `① ORDERED · #${rank} ${when}` : `TAKEN OUT OF ${when}'S ORDER`,
           rank > 0 ? PRI : "#ffc46b");
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
  };
  const clearDayOrder = (dk) => {
    const day = dk || dateKey();
    setData(cur => { const nx = { ...cur, dayOrder: dayOrderWith(cur, day, []) };
      persistRaw(nx); return nx; });
    toast$("ORDER CLEARED", "#ffc46b");
  };
  // Append to the end of a day's list — what tapping an unordered mission in
  // the planner does.
  const addToOrder = (tid, dk) => {
    const day = dk || dateKey();
    const n = dayOrderIds(data, day).length;
    setOrderSlot(tid, Math.min(ORDER_MAX, n + 1), day);
  };
  // Nudge a mission one place up or down within its day.
  const nudgeOrder = (tid, dir, dk) => {
    const day = dk || dateKey();
    setData(cur => {
      const ids = [...dayOrderIds(cur, day)];
      const i = ids.indexOf(tid);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= ids.length) return cur;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      const nx = { ...cur, dayOrder: dayOrderWith(cur, day, ids) };
      persistRaw(nx); return nx;
    });
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
  };
  // ── THE RIVAL ───────────────────────────────────────────────────────────────
  const R          = data.rival || { power:0, rate:0, tick:"", arc:1, wins:0, born:"" };
  const playerPow  = playerPowerOf(data);
  const rivalPow   = Math.round(R.power || 0);
  const gap        = rivalPow - playerPow;
  const myForm     = formFor(playerPow);
  const upNextForm = nextForm(playerPow);
  const stage      = arcStage(R.arc);

  // ── DAILY BADGE MATH — what share of that day's mission load got cleared ──────
  // Returns pct:null when nothing was even scheduled (a genuine rest day).
  const dayPct = (dk) => {
    let total = 0, done = 0;
    data.tasks.forEach(t=>{
      if (!isDailyDueOn(t, dk, data.categories)) return;
      total++;
      if (isWonOn(t, dk)) done++;
    });
    return { total, done, pct: total ? Math.round((done/total)*100) : null };
  };
  const todayPct  = todayScored.length ? Math.round((todayDone/todayScored.length)*100) : null;
  const todayTier = badgeTierFor(todayPct);

  // ── PRIORITY DIVIDER — one draggable bar, remembered per weekday ────────────
  const PRI = "#ffb020";
  const priDow = new Date(today+"T00:00:00").getDay();
  const priBarPos = (()=>{ const arr = Array.isArray(data.priorityBar)?data.priorityBar:[0,0,0,0,0,0,0];
    return Math.max(0, Math.min(todayTasks.length, parseInt(arr[priDow])||0)); })();
  // ── WHAT THE HOME LIST HOLDS ────────────────────────────────────────────────
  // Every layout reads this and nothing else. Five layouts each working out
  // their own answer is exactly how rules in this app have drifted apart
  // before — one predicate copied is one predicate that will diverge.
  const homeList = (()=>{
    // TODAY'S ORDER moves a mission, it does not merely badge it. This used to
    // be wired only into the Also Tracking list, which the village replaced —
    // so numbering a mission silently stopped reordering anything. Every
    // layout reads homeList, so doing it here is doing it once.
    const byOrder = [...todayEssential].sort(byDayOrder(dayRanks));
    const mustN = Math.max(0, Math.min(byOrder.length,
      barPreview != null ? barPreview : priBarPos));
    const prio = new Set(byOrder.slice(0, mustN).map(t=>t.id));
    const isDone = (t)=> isCompletedOn(t, today);
    // Must-dos lead, then whatever is still open, then the finished ones.
    const settle = (arr)=>[...arr].sort((x,y)=>{
      const xd = isDone(x)?1:0, yd = isDone(y)?1:0;
      if (xd!==yd) return xd-yd;
      return (x.order??0)-(y.order??0);
    });
    const shown = settle(byOrder);
    return { byOrder, shown, ids: byOrder.map(t=>t.id), prio, mustN, settle, isDone,
             open: shown.filter(t=>!isDone(t)) };
  })();

  const setPriBar = (idx, persist) => {
    const arr = Array.isArray(data.priorityBar) ? [...data.priorityBar] : [0,0,0,0,0,0,0];
    while (arr.length < 7) arr.push(0);
    if (arr[priDow] === idx && !persist) return;
    arr[priDow] = idx;
    const n = {...data, priorityBar: arr};
    if (persist) update(n); else setData(n);
  };
  // Exact XP drives the rank. The rounded number is only ever for display, so a
  // rank can never lag behind what you actually have.
  const xpNow  = Math.max(0, Math.min(100,
    ((data.categories[0]?.value || 0) / (data.categories[0]?.maxValue || 36)) * 100));
  const rating = getRating(data.categories);
  const tier = getTier(rating);
  const level = getLevel(xpNow);
  // You keep your rank; you can choose to wear the look of any rank you've passed.
  const wornLvl = (cz && cz.appearLevel != null && cz.appearLevel <= level.lvl)
    ? cz.appearLevel : level.lvl;

  // What giving in would cost, worked out from the same function that charges
  // it, so the warning can never promise one thing and the button do another.
  const slipPreview = demoteCats(data.categories);
  const slipToName = slipPreview.drop > 0
    ? rankNameAt(data, slipPreview.cats) : "";

  // ── THE VILLAGE, BUILT FROM THE MISSIONS ────────────────────────────────────
  // One pass over the day's missions, turning each into a building. Nothing is
  // invented here: the level is the XP banked into the building, the condition
  // is how long since it was last logged, and whether it is "due" is the same
  // question the list asks. The village is a VIEW of the day, not a second
  // copy of it that can drift.
  const villagePlan = (()=>{
    const placedRaw = Array.isArray(data.village) ? data.village : [];
    // How long since a mission was last satisfied. A forbidden mission is
    // satisfied by being left alone, so its clean run is its freshness.
    const lastDone = (t) => {
      if (t.vice) return getReps(t, today) > 0 ? 99 : 0;
      for (let i = 0; i < 40; i++) if (isCompletedOn(t, addDays(today, -i))) return i;
      return 99;
    };
    const buildings = placedRaw.map(b => {
      const ty = villageType(b.type);
      // Everything assigned to THIS building. A hub can hold several.
      const housed = data.tasks.filter(t => t.buildingId === b.id
        && data.categories.find(c => c.id === t.catId));
      const scheduled = housed.filter(t => isScheduledOn(t, today));
      // A building's level is the LONGEST run of anything living in it; its
      // condition is the WORST. Built on your best work, kept up by your
      // weakest — which is the pressure the village is there to apply.
      const streaks = housed.map(t => isWeekly(t) ? weeklyStreak(t) : getStreak(t));
      const streak = streaks.length ? Math.max(...streaks) : 0;
      const weekly = housed.length > 0 && housed.every(isWeekly);
      const worst = housed.length ? Math.max(...housed.map(lastDone)) : 0;
      // The level is the XP banked INTO this building — the same XP the mission
      // paid you, kept a second time here. Nothing about the streak feeds it
      // any more; the streak is now only the badge on the sheet.
      const xp = Math.max(0, Number(b.xp) || 0);
      const band = villageBand(xp);
      const lv = band.lv;
      const due = scheduled.some(t => t.vice
        ? getReps(t, today) > 0 : !isCompletedOn(t, today));
      return {
        id: b.id, type: ty.id, c: b.c, r: b.r, w: ty.w, d: ty.d,
        accent: ty.accent, lv, h: ty.h(lv),
        // An empty building is not neglected, it is just empty.
        cond: housed.length ? villageCondition(worst, weekly ? 8 : 1) : 1,
        due, streak, weekly, housed, xp, band,
        task: housed[0] || null,
        empty: housed.length === 0,
      };
    });
    const towerLv = Math.max(1, Math.min(5, 1 + Math.floor(level.lvl / 2)));
    const tower = {
      id: "__tower", type: "tower", accent: "#ff8a5c", lv: towerLv,
      cond: 1, c: VILLAGE_CENTRE.c, r: VILLAGE_CENTRE.r, w: 2, d: 2, due: false,
      h: villageType("tower").h(towerLv), housed: [], empty: false, task: null,
      // The tower is the one building that is not fed by missions — it is your
      // own rank, standing in the middle. It still carries a band so the sheet
      // has the same shape for every building it can open.
      streak: 0, weekly: false, xp: 0,
      band: { lv: towerLv, from: 0, to: null, pct: 100, need: 0 },
    };
    const live = buildings.filter(b => !b.empty);
    const kept = live.filter(b => b.cond > 0.66).length;
    const tier = live.length === 0 ? 2
      : Math.max(0, Math.min(GROUND.length-1, Math.round((kept / live.length) * 4)));
    // Missions with nowhere to live yet. The village says so rather than
    // quietly inventing somewhere to put them.
    const homeless = data.tasks.filter(t =>
      data.categories.find(c => c.id === t.catId)
      && isScheduledOn(t, today)
      && !buildings.some(b => b.id === t.buildingId));
    return { buildings: [tower, ...buildings], placed: buildings, live, tier, homeless };
  })();


  // Everything above your rank floor, in display XP. This is the most you are
  // allowed to put on him — which is what makes a loss survivable: it can cost
  // you progress, never a rank.
  const duelBankroll = () => Math.max(0, Math.floor(xpNow*10 - level.ratingFloor*10));
  const duelFoughtToday = () => !!(((data.wallet||{}).duelByDay)||{})[currentDay];

  // One roll. Win and he comes back from higher up; lose and it costs the
  // stake. Either way it is the last of him for today, so a bad roll cannot
  // turn into an evening of chasing it.
  const resolveDuel = (stakeXp) => {
    const pw = playerPowerOf(data);
    const rp = ((data.rival||{}).power)||0;
    const p = duelOdds(pw, rp);
    const stake = Math.max(0, Math.min(stakeXp, duelBankroll()));
    const won = Math.random() < p;
    const deltaXp = won ? Math.round(stake * duelPayout(p)) : -stake;
    const raw = (deltaXp / 1000) * XP_MAX;
    setData(cur=>{
      const cr = cur.rival || {};
      const fought = { ...(((cur.wallet||{}).duelByDay)||{}) };
      fought[currentDay] = won ? "w" : "l";
      const cats = cur.categories.map(c=>({ ...c,
        value: Math.max(0, Math.min(c.maxValue, c.value + raw)) }));
      const rival = won
        ? { ...cr, power: pw + Math.round(Math.max(28,(cr.rate||28))*3.2),
            rate: Math.round(Math.max(28,(cr.rate||28))*1.09),
            arc: Math.min(99,(cr.arc||1)+1), wins:(cr.wins||0)+1, tick: currentDay }
        : { ...cr, losses:(cr.losses||0)+1, tick: currentDay };
      const n = { ...cur, categories:cats, rival,
        wallet:{ ...cur.wallet, duelByDay: fought } };
      persistRaw(n); return n;
    });
    setDuel({ stage: won ? "won" : "lost", stake, delta: deltaXp, odds: p });
    try { navigator.vibrate && navigator.vibrate(won ? [30,60,30,60,90] : [60,40,120]); } catch {}
  };

  // Measured against this rank's own span rather than a flat 4.2, because the
  // reserve band is wider than a normal rung — and because a bar pinned at
  // 100% is what hid the surplus in the first place.
  const lvlSpan = Math.max(0.01, level.ratingForNext - level.ratingFloor);
  const lvlProgress = Math.max(0, Math.min(100,
    ((xpNow - level.ratingFloor) / lvlSpan) * 100));
  const inReserve = level.lvl > TOP_RANK;
  // How much could be lost before the rank itself goes. This is the number the
  // top of the ladder never showed.
  const rankBuffer = Math.max(0, xpNow - (inReserve ? RESERVE_AT : level.ratingFloor));
  const ghostCategories = data.categories.map(c=>{
    let val = c.value;
    data.tasks.forEach(t=>{
      if (t.catId!==c.id || !isScheduledOn(t,today)) return;
      const target = t.targetReps||1; const reps = getReps(t,today);
      if (reps>=target) return;
      val = Math.min(c.maxValue, val + (calcEarnedPoints(taskGainOn(t,today),target,target)-calcEarnedPoints(taskGainOn(t,today),target,reps)));
    });
    return {...c, value:val};
  });
  const ratingIfAllDone = projectRating(data.categories, data.tasks, today, "full");
  const ratingIfNoneDone = projectRating(data.categories, data.tasks, today, "decay");
  const detailTask = detailTaskId ? data.tasks.find(t=>t.id===detailTaskId) : null;
  const detailCat = detailTask ? data.categories.find(c=>c.id===detailTask.catId) : null;
  const detailColor = detailTask ? (detailTask.color || detailCat?.color || "#ffffff") : "#ffffff";
  const dStats = detailTask ? questStats(detailTask) : null;
  const orphanTasks = data.tasks.filter(t=>!t.catId || !data.categories.find(c=>c.id===t.catId));
  const pomoTotal = (pomoPhase==="work" ? (data.pomodoro.workMin||25) : (data.pomodoro.breakMin||5))*60;
  const pomoToday = (data.pomodoro.sessionsByDay||{})[today]||0;
  const [qText, qAuthor] = quoteOfDay();
  const cosmetics = data.wallet.equippedCosmetics || {};
  // The slots are the truth now. Views that show a single companion — the
  // level-up card, the character page — show whichever beast stands first.
  const petSlots = data.wallet.petSlots || {};
  const pet = PET_SLOTS.map(k=>petSlots[k]).find(Boolean) || null;
  const placedBeasts = PET_SLOTS
    .map(k=>({ slot:k, item: SHOP.find(it=>it.id===petSlots[k]) }))
    .filter(x=>x.item && x.item.art);
  // Two different numbers, and the useful one is the first. The month in
  // progress is what the NEXT 1st will judge, so that is the one that says
  // whether a beast is in danger. Last month's is only history now.
  const thisMonthSharingan = (()=>{
    const d = dayNow();
    return sharinganInMonth(data, d.getFullYear(), d.getMonth());
  })();
  const lastMonthSharingan = (()=>{
    const d = dayNow(); d.setDate(1); d.setMonth(d.getMonth()-1);
    return sharinganInMonth(data, d.getFullYear(), d.getMonth());
  })();
  const monthDaysLeft = (()=>{
    const d = dayNow();
    return new Date(d.getFullYear(), d.getMonth()+1, 0).getDate() - d.getDate();
  })();
  const placeBeast = (id, slot) => {
    setData(cur=>{
      const sl = {...(cur.wallet.petSlots||{})};
      // A beast stands in one place only, so clear it out of any other slot.
      PET_SLOTS.forEach(k=>{ if (sl[k] === id) sl[k] = null; });
      if (slot) sl[slot] = id;
      const n = {...cur, wallet:{...cur.wallet, petSlots:sl,
        pet: PET_SLOTS.map(k=>sl[k]).find(Boolean) || null}};
      persistRaw(n); return n;
    });
    try { navigator.vibrate && navigator.vibrate(12); } catch {}
  };
  const setBeastKeep = (id, patch) => {
    setData(cur=>{
      const kp = {...(cur.wallet.petKeep||{})};
      const was = kp[id] || { on:false, need:1 };
      kp[id] = { on: patch.on !== undefined ? !!patch.on : was.on,
                 need: Math.max(1, Math.min(PET_KEEP_MAX,
                   patch.need !== undefined ? patch.need : was.need)) };
      const n = {...cur, wallet:{...cur.wallet, petKeep:kp}};
      persistRaw(n); return n;
    });
  };
  const coins = coinBalance(data.wallet);
  const gems = gemBalance(data.wallet);
  const spinsAvail = 0;   // the casino is retired
  spinsAvailRef.current = spinsAvail;
  coinBalRef.current = coinBalance(data.wallet);
  const perfectStreak = bestPerfectStreak(data);
  const canClaimPerfect = allDone && !((data.wallet.perfectClaimedByDay||{})[today]);
  const titleItem = SHOP.find(it=>it.id===cosmetics.title);
  const nowD = dayNow();
  const dateLabel = `${DAYS[nowD.getDay()]}, ${MONTHS[nowD.getMonth()].slice(0,3)} ${nowD.getDate()}`;

  // ── STYLES (glass-on-sky system) ────────────────────────────────────────────
  const BLOCK = !!T.blocky;
  const FONT = BLOCK
    ? `ui-monospace,'SF Mono',Menlo,Consolas,'Courier New',monospace`
    : `ui-rounded,'SF Pro Rounded',Nunito,-apple-system,system-ui,sans-serif`;
  const PXSHADOW = "2px 2px 0 rgba(0,0,0,0.6)";
  // Theme-aware glass tints: surfaces (cards, nav, sheets, modals) pick up the
  // active theme's hue so everything shifts together — warm-dark under Forge,
  // cool under Night, etc.
  const _gb = T.glass || "12,10,34";
  const GLASS = `rgba(${_gb},0.42)`;
  const GLASS_SOFT = `rgba(${_gb},0.30)`;
  const GLASS_HEAVY = `rgba(${_gb},0.72)`;
  const skyGradient = `linear-gradient(180deg,${T.sky[0]} 0%,${T.sky[1]} 52%,${T.sky[2]} 100%)`;
  // The app background is near-black in every theme. Subtracting a flat amount
  // left bright skies (Ember's purple) still bright, so scale the channels down
  // instead — that lands every theme on black with only a whisper of its tint.
  const dim = (hex, cap) => { try {
      const n = parseInt(String(hex).slice(1), 16);
      let r = (n>>16)&255, g = (n>>8)&255, b = n&255;
      const lum = 0.299*r + 0.587*g + 0.114*b;
      if (lum > cap) { const k = cap/lum; r=Math.round(r*k); g=Math.round(g*k); b=Math.round(b*k); }
      return `rgb(${r},${g},${b})`;
    } catch { return "#07070b"; } };
  const pageTop  = dim(T.sky[0], 10);
  const pageBase = dim(T.sky[2], 15);
  const pageBg   = `linear-gradient(180deg,${pageTop} 0%,${pageBase} 100%)`;
  // Sheets sit in a COLUMN flex container pinned to the bottom of the screen.
  // Column matters: the sheet then lives on the main axis, so flex-shrink can
  // squeeze it down to fit. In a row container the vertical axis is the cross
  // axis, nothing shrinks, and a tall sheet overflows up past the status bar.
  // The pixel ceiling below is belt-and-braces for when vh units misreport.
  const sheetTopGap = 74;                 // status bar + breathing room
  const sheetCeiling = vpH ? Math.max(300, vpH - sheetTopGap) : undefined;
  const modalBox = {position:"fixed",inset:0,zIndex:900,display:"flex",
    flexDirection:"column",justifyContent:"flex-end",alignItems:"center",
    boxSizing:"border-box",paddingTop:"calc(env(safe-area-inset-top, 0px) + 18px)"};
  const sheetFit = {minHeight:0,flexShrink:1,boxSizing:"border-box",
    maxHeight: sheetCeiling != null ? sheetCeiling : "82vh"};
  const C = BLOCK ? {
    // ── BLOCKLAND SKIN ────────────────────────────────────────────────────────
    app:{minHeight:"100vh",maxWidth:430,margin:"0 auto",fontFamily:FONT,color:TXT,letterSpacing:0.3,
      textShadow:PXSHADOW,paddingBottom:"calc(env(safe-area-inset-bottom, 0px) + 116px)",position:"relative"},
    header:{padding:"calc(env(safe-area-inset-top, 0px) + 14px) 16px 10px",position:"sticky",top:0,zIndex:5,
      background:`linear-gradient(180deg,${BLK.ink}f2,${BLK.ink}00)`},
    glass:{backgroundColor:BLK.panel,backgroundImage:TEX_STONE,...PX,...bevelUp(BLK.panelL,BLK.panelD,3),
      padding:"14px 15px",marginBottom:11,boxShadow:"0 4px 0 rgba(0,0,0,0.45)"},
    label:{fontSize:10.5,letterSpacing:1.4,color:"#b9b9c4",marginBottom:9,fontWeight:700,textTransform:"uppercase",textShadow:PXSHADOW},
    input:{backgroundColor:BLK.ink,backgroundImage:TEX_DEEP,...PX,...bevelIn(BLK.slotL,BLK.slotD,3),
      padding:"12px 13px",color:TXT,fontSize:14,width:"100%",boxSizing:"border-box",fontFamily:FONT,fontWeight:700,outline:"none",textShadow:PXSHADOW},
    select:{backgroundColor:BLK.ink,backgroundImage:TEX_DEEP,...PX,...bevelIn(BLK.slotL,BLK.slotD,3),
      padding:"12px 13px",color:TXT,fontSize:14,width:"100%",boxSizing:"border-box",fontFamily:FONT,fontWeight:700,outline:"none",WebkitAppearance:"none",textShadow:PXSHADOW},
    btn:{backgroundColor:BLK.btn,backgroundImage:TEX_BTN,...PX,...bevelUp(BLK.btnL,BLK.btnD,3),
      color:"#ffffff",padding:"12px 18px",fontSize:12.5,cursor:"pointer",fontFamily:FONT,fontWeight:700,
      letterSpacing:1,textShadow:PXSHADOW,boxShadow:"0 4px 0 rgba(0,0,0,0.4)"},
    btnSm:{backgroundColor:BLK.slot,backgroundImage:TEX_SLOT,...PX,...bevelUp(BLK.slotL,BLK.slotD,2),
      color:TXT,padding:"9px 13px",fontSize:11,cursor:"pointer",fontFamily:FONT,fontWeight:700,letterSpacing:0.8,textShadow:PXSHADOW},
    // the hotbar
    nav:{position:"fixed",bottom:"calc(env(safe-area-inset-bottom, 0px) + 8px)",left:"50%",transform:"translateX(-50%)",
      width:"calc(100% - 16px)",maxWidth:414,backgroundColor:BLK.panel,backgroundImage:TEX_STONE,...PX,
      ...bevelUp(BLK.panelL,BLK.panelD,3),display:"flex",justifyContent:"space-around",padding:"5px 4px",zIndex:10,
      boxShadow:"0 5px 0 rgba(0,0,0,0.5)"},
    navBtn:a=>({backgroundColor:a?"#5a5a66":BLK.slot,backgroundImage:a?"none":TEX_SLOT,...PX,
      ...(a?bevelUp("#9d9daa","#33333c",2):bevelIn(BLK.slotL,BLK.slotD,2)),
      color:a?"#ffffff":"rgba(255,255,255,0.5)",fontSize:6.5,fontWeight:700,cursor:"pointer",fontFamily:FONT,
      display:"flex",flexDirection:"column",alignItems:"center",gap:1,padding:"5px 3px",letterSpacing:0.3,textShadow:PXSHADOW}),
    dayBtn:on=>({width:38,height:38,...(on?bevelUp(BLK.btnL,BLK.btnD,2):bevelIn(BLK.slotL,BLK.slotD,2)),
      backgroundColor:on?BLK.btn:BLK.slot,backgroundImage:on?TEX_BTN:TEX_SLOT,...PX,
      color:on?"#fff":DIM,fontSize:10,cursor:"pointer",fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",textShadow:PXSHADOW}),
    modal:{...modalBox,background:"rgba(0,0,0,0.62)"},
    sheet:{backgroundColor:BLK.panel,backgroundImage:TEX_STONE,...PX,...bevelUp(BLK.panelL,BLK.panelD,4),
      borderBottom:"none",width:"100%",maxWidth:430,...sheetFit,
      overflowY:"auto",WebkitOverflowScrolling:"touch",overscrollBehavior:"contain",
      padding:"18px 18px calc(env(safe-area-inset-bottom, 0px) + 112px)"},   // clears the hotbar
    chip:(on)=>({flex:1,padding:"11px 0",...(on?bevelUp(BLK.btnL,BLK.btnD,2):bevelIn(BLK.slotL,BLK.slotD,2)),
      backgroundColor:on?BLK.btn:BLK.slot,backgroundImage:on?TEX_BTN:TEX_SLOT,...PX,
      color:on?"#fff":DIM,fontSize:11,fontWeight:700,cursor:"pointer",textAlign:"center",fontFamily:FONT,letterSpacing:0.6,textShadow:PXSHADOW}),
    // The planner's tiny square controls: nudge up, nudge down, remove.
    ordBtn:{width:22,height:22,flexShrink:0,padding:0,borderRadius:0,
      border:`1px solid ${LINE}`,background:"rgba(255,255,255,0.06)",color:DIM,
      fontFamily:FONT,fontSize:9,fontWeight:900,lineHeight:1,display:"flex",
      alignItems:"center",justifyContent:"center"},
    sectionTitle:{fontSize:14,fontWeight:700,color:TXT,letterSpacing:1.2,textTransform:"uppercase",textShadow:"2px 2px 0 #000"},
  } : {
    app:{minHeight:"100vh",maxWidth:430,margin:"0 auto",fontFamily:FONT,color:TXT,paddingBottom:"calc(env(safe-area-inset-bottom, 0px) + 110px)",position:"relative",background:pageBg},
    header:{padding:"calc(env(safe-area-inset-top, 0px) + 14px) 18px 10px",position:"sticky",top:0,zIndex:5,background:`linear-gradient(180deg,${pageTop} 55%,transparent 100%)`},
    glass:{background:GLASS,backdropFilter:"blur(18px)",WebkitBackdropFilter:"blur(18px)",border:`1px solid ${LINE}`,borderRadius:26,padding:"16px 17px",marginBottom:12,boxShadow:"0 8px 28px rgba(0,0,0,0.35)"},
    label:{fontSize:11,letterSpacing:1,color:DIM,marginBottom:10,fontWeight:800},
    input:{background:"rgba(0,0,0,0.28)",border:`1px solid ${LINE}`,borderRadius:16,padding:"13px 15px",color:TXT,fontSize:15,width:"100%",boxSizing:"border-box",fontFamily:FONT,fontWeight:600,outline:"none"},
    select:{background:"rgba(0,0,0,0.28)",border:`1px solid ${LINE}`,borderRadius:16,padding:"13px 15px",color:TXT,fontSize:15,width:"100%",boxSizing:"border-box",fontFamily:FONT,fontWeight:600,outline:"none",WebkitAppearance:"none"},
    btn:{background:"#ffffff",color:"#1c1430",border:"none",borderRadius:16,padding:"13px 20px",fontSize:13,cursor:"pointer",fontFamily:FONT,fontWeight:900,boxShadow:"0 6px 20px rgba(0,0,0,0.3)"},
    btnSm:{background:"rgba(255,255,255,0.14)",color:TXT,border:"none",borderRadius:14,padding:"10px 15px",fontSize:11.5,cursor:"pointer",fontFamily:FONT,fontWeight:800},
    nav:{position:"fixed",bottom:"calc(env(safe-area-inset-bottom, 0px) + 10px)",left:"50%",transform:"translateX(-50%)",width:"calc(100% - 24px)",maxWidth:406,background:GLASS_HEAVY,backdropFilter:"blur(20px)",WebkitBackdropFilter:"blur(20px)",border:`1px solid ${LINE}`,borderRadius:26,display:"flex",justifyContent:"space-around",padding:"10px 4px",zIndex:10,boxShadow:"0 10px 36px rgba(0,0,0,0.45)"},
    navBtn:a=>({background:a?"rgba(255,255,255,0.14)":"none",border:"none",color:a?"#fff":FAINT,fontSize:7,fontWeight:800,cursor:"pointer",fontFamily:FONT,display:"flex",flexDirection:"column",alignItems:"center",gap:2,padding:"5px 5px",borderRadius:12,transition:"all .2s"}),
    dayBtn:on=>({width:38,height:38,borderRadius:"50%",border:"none",background:on?"#ffffff":"rgba(255,255,255,0.12)",color:on?"#1c1430":DIM,fontSize:10.5,cursor:"pointer",fontWeight:900,display:"flex",alignItems:"center",justifyContent:"center"}),
    modal:{...modalBox,background:"rgba(0,0,0,0.5)"},
    sheet:{background:GLASS_HEAVY,backdropFilter:"blur(24px)",WebkitBackdropFilter:"blur(24px)",borderRadius:"26px 26px 0 0",border:`1px solid ${LINE}`,borderBottom:"none",width:"100%",maxWidth:430,...sheetFit,overflowY:"auto",WebkitOverflowScrolling:"touch",overscrollBehavior:"contain",padding:"26px 20px calc(env(safe-area-inset-bottom, 0px) + 124px)"},   // room above, clears the hotbar below
    chip:(on)=>({flex:1,padding:"12px 0",borderRadius:16,border:"none",background:on?"#ffffff":"rgba(255,255,255,0.12)",color:on?"#1c1430":DIM,fontSize:11.5,fontWeight:900,cursor:"pointer",textAlign:"center",fontFamily:FONT}),
    // The planner's tiny square controls: nudge up, nudge down, remove.
    ordBtn:{width:22,height:22,flexShrink:0,padding:0,borderRadius:7,
      border:`1px solid ${LINE}`,background:"rgba(255,255,255,0.06)",color:DIM,
      fontFamily:FONT,fontSize:9,fontWeight:900,lineHeight:1,display:"flex",
      alignItems:"center",justifyContent:"center"},
    sectionTitle:{fontSize:15,fontWeight:900,color:TXT,textShadow:"0 1px 8px rgba(0,0,0,0.4)"},
  };
  // Solid quiet plate behind small artwork in Blockland — keeps the dithered
  // stone from competing with the badge detail. Null on every other theme.
  const plate = (lit, col, w=2) => BLOCK ? ({
    backgroundColor: lit ? BLK.plateLit : BLK.plate,
    backgroundImage: "none",
    ...bevelIn(lit ? (col || BLK.btnL) : BLK.slotL, BLK.slotD, w),
  }) : null;

  // Home and Settings are pinned; everything between them is yours to arrange.
  // Any tab's glyph can be swapped in Settings; navIcon falls back to the default.
  const navIcon = (v) => ((S.navIcons||{})[v]) || NAV_ICON_DEFAULTS[v] || "•";
  const NAV_DEFS = {
    tasks:    { icon:navIcon("tasks"),    label:"MISSIONS", on: S.questsEnabled   !== false },
    boss:     { icon:navIcon("boss"),     label:"RIVAL",    on: S.bossEnabled     !== false },
    training: { icon:navIcon("training"), label:"TRAINING", on: S.trainingEnabled !== false },
    plan:     { icon:navIcon("plan"),     label:"PLAN",     on: S.planEnabled     !== false },
    board:    { icon:navIcon("board"),    label:"BOARD",    on: !!S.kanbanEnabled },
    downtime: { icon:navIcon("downtime"), label:"DOWNTIME", on: S.downtimeEnabled !== false },
    shop:     { icon:navIcon("shop"),     label:"SUMMONS",  on: !!S.shopEnabled },
    stats:    { icon:navIcon("stats"),    label:"ASCENT",   on: S.statsEnabled    !== false },
  };
  const navOrder = (()=>{
    const saved = Array.isArray(S.navOrder) ? S.navOrder.filter(v=>NAV_ORDERABLE.includes(v)) : [];
    return [...saved, ...NAV_ORDERABLE.filter(v=>!saved.includes(v))];
  })();
  const moveNav = (v, dir) => {
    const arr = [...navOrder];
    const i = arr.indexOf(v), j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    setSetting("navOrder", arr);
    try { navigator.vibrate && navigator.vibrate(8); } catch {}
  };
  const navItems = [
    { v:"dashboard", icon:navIcon("dashboard"), label:"HOME" },
    ...navOrder.filter(v=>NAV_DEFS[v] && NAV_DEFS[v].on).map(v=>({ v, ...NAV_DEFS[v] })),
    { v:"settings", icon:navIcon("settings"), label:"SETTINGS" },
  ];
  const isActive=(v)=>view===v||(view==="addTask"&&v==="tasks")||(view==="editTask"&&v==="tasks")||(view==="forecast"&&v==="tasks")||(view==="record"&&v==="stats")||(view==="design"&&v==="settings");

  // ── MISSION CARD (ring on the LEFT; vivid or tinted; per-mission color) ─────────
  // Weekly-habit card (used on Home and on the Missions page). Tap ring to log one.
  const WeeklyCard = ({task, showReorder=false, siblingIds=null}) => {
    const cat = data.categories.find(c=>c.id===task.catId);
    const color = task.color || cat?.color || T.accent;
    const wt = weeklyTargetOf(task);
    const done = weeklyDone(task, today);
    const met = done >= wt;
    const pct = Math.min(100, (done/wt)*100);
    const wkeys = weekKeysFor(today);
    const tinted = S.cardStyle==="tinted";
    return (
      <div onClick={()=>{ setDetailTaskId(task.id); setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
        style={{
          background: tinted
            ? `linear-gradient(155deg,${color}24 0%,${color}0e 50%,${GLASS} 100%)`
            : `linear-gradient(155deg,${color} 0%,${shade(color,-58)} 100%)`,
          borderRadius:22, padding:"13px 14px", marginBottom:11, cursor:"pointer",
          opacity: met ? 0.72 : 1, transition:"all .25s",
          boxShadow: tinted ? "0 4px 18px rgba(0,0,0,0.3)" : `0 8px 24px ${color}40, 0 2px 8px rgba(0,0,0,0.3)`,
          border: tinted ? `1px solid ${met?`${color}66`:`${color}33`}` : "none",
        }}>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          <button onClick={(e)=>{ e.stopPropagation(); addRep(task.id, today); }}
            style={{width:54,height:54,borderRadius:"50%",flexShrink:0,border:"none",cursor:"pointer",position:"relative",
              background:"rgba(0,0,0,0.18)",padding:0}}>
            <svg width="54" height="54" style={{position:"absolute",inset:0}}>
              <circle cx="27" cy="27" r="22" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="5"/>
              <circle cx="27" cy="27" r="22" fill="none" stroke={tinted?color:"#fff"} strokeWidth="5" strokeLinecap="round"
                strokeDasharray={2*Math.PI*22} strokeDashoffset={2*Math.PI*22*(1-pct/100)}
                transform="rotate(-90 27 27)" style={{transition:"stroke-dashoffset .4s ease"}}/>
            </svg>
            <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",
              fontSize:met?20:(done>=10?12:14),fontWeight:900,color:"#fff"}}>
              {met ? "✓" : `${done}/${wt}`}
            </div>
          </button>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:15.5,fontWeight:800,color:"#fff",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",
              textShadow:tinted?"none":"0 1px 4px rgba(0,0,0,0.25)"}}>{task.name}</div>
            <div style={{fontSize:10,color:"rgba(255,255,255,0.85)",fontWeight:800,marginTop:3}}>
              {met ? "WEEK COMPLETE ✓" : `${wt-done} more this week`}
              {weeklyStreak(task)>=1 && <span style={{color:"#ffd76b"}}> · 🔥{weeklyStreak(task)}w</span>}
            </div>
            <div style={{display:"flex",gap:5,marginTop:8}}>
              {wkeys.map((dk)=>{
                const dayReps = getReps(task,dk)||0;
                const isT = dk===today;
                return <div key={dk} style={{flex:1,height:7,borderRadius:4,position:"relative",
                  background: dayReps>0 ? (tinted?color:"#fff") : "rgba(0,0,0,0.28)",
                  boxShadow: isT ? "0 0 0 1.5px rgba(255,255,255,0.9)" : "none"}}>
                  {dayReps>1 && <span style={{position:"absolute",top:-13,left:"50%",transform:"translateX(-50%)",
                    fontSize:8,fontWeight:900,color:tinted?color:"#fff"}}>{dayReps}</span>}
                </div>;
              })}
            </div>
          </div>
          <div style={{fontSize:9.5,color:"rgba(255,255,255,0.8)",fontWeight:800,whiteSpace:"nowrap",flexShrink:0}}>{iconFor(task,cat)}</div>
          {showReorder && (
            <div style={{display:"flex",flexDirection:"column",gap:3,flexShrink:0}}>
              <button onClick={e=>{e.stopPropagation(); (siblingIds?moveTaskWithin(task.id,-1,siblingIds):moveTask(task.id,-1));}}
                style={{background:"rgba(0,0,0,0.25)",border:"none",borderRadius:7,color:(siblingIds&&siblingIds.indexOf(task.id)===0)?"rgba(255,255,255,0.3)":"#fff",fontSize:11,cursor:"pointer",padding:"3px 7px",fontWeight:900,lineHeight:1}}>▲</button>
              <button onClick={e=>{e.stopPropagation(); (siblingIds?moveTaskWithin(task.id,1,siblingIds):moveTask(task.id,1));}}
                style={{background:"rgba(0,0,0,0.25)",border:"none",borderRadius:7,color:(siblingIds&&siblingIds.indexOf(task.id)===siblingIds.length-1)?"rgba(255,255,255,0.3)":"#fff",fontSize:11,cursor:"pointer",padding:"3px 7px",fontWeight:900,lineHeight:1}}>▼</button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const QuestCard = ({task, showReorder=false, siblingIds=null, priority=false}) => {
    const cat = data.categories.find(c=>c.id===task.catId);
    const color = task.color || cat?.color || T.accent;
    const tinted = S.cardStyle === "tinted";
    const target = task.targetReps||1;
    const reps = getReps(task, today);
    const done = reps >= target;
    const streak = getStreak(task);
    const qlvl = questLevel(task);
    const qpct = questLevelPct(task);
    const schedToday = isScheduledOn(task, today);
    const burstLabel = S.showXP ? `+${xpInt(taskGainOn(task, today)/target)}` : "✦ NICE";
    const W = rankWeight(task);
    const sibs = siblingIds || [];
    const sIdx = sibs.indexOf(task.id);
    const isFirst = sIdx === 0, isLast = sIdx === sibs.length-1;
    const doMove = (dir)=> siblingIds ? moveTaskWithin(task.id, dir, siblingIds) : moveTask(task.id, dir);
    return (
      <div
        onClick={()=>{ setDetailTaskId(task.id); setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
        style={ tinted ? {
          background:`linear-gradient(155deg,${color}24 0%,${color}0e 50%,${GLASS} 100%)`,
          backdropFilter:"blur(14px)", WebkitBackdropFilter:"blur(14px)",
          border:`${W.border}px solid ${done?`${color}55`:`${W.hue}${W.t>0.6?"cc":W.t>0.3?"88":"44"}`}`,
          borderRadius:BLOCK?0:W.radius, padding:`${W.pad}px ${W.pad+1}px`,
          marginBottom:11, cursor:"pointer",
          opacity: done ? 0.65 : 1, transition:"all .25s",
          boxShadow:`0 4px 18px rgba(0,0,0,0.3)${W.glow>0.02&&!done?`, 0 0 ${Math.round(W.glow*26)}px ${W.hue}${Math.round(W.glow*130).toString(16).padStart(2,"0")}`:""}`,
        } : {
          background:`linear-gradient(155deg,${color} 0%,${shade(color,-58)} 100%)`,
          border:`${W.border}px solid ${done?"rgba(255,255,255,0.14)":`${W.hue}${W.t>0.6?"ee":W.t>0.3?"aa":"55"}`}`,
          borderRadius:BLOCK?0:W.radius, padding:`${W.pad}px ${W.pad+1}px`,
          marginBottom:11, cursor:"pointer",
          opacity: done ? 0.6 : 1, transition:"all .25s",
          boxShadow:`0 ${4+Math.round(W.t*6)}px ${18+Math.round(W.t*12)}px ${color}40${W.glow>0.02&&!done?`, 0 0 ${Math.round(W.glow*22)}px ${W.hue}${Math.round(W.glow*110).toString(16).padStart(2,"0")}`:""}, 0 2px 8px rgba(0,0,0,0.3)`,
        }}>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          {/* COMPLETE BUTTON — left side so it never fights your scroll thumb */}
          {schedToday || done ? (
            <HoldRing
              color={tinted ? color : "#ffffff"}
              checkColor={tinted ? "#ffffff" : color}
              trackColor={tinted ? "rgba(255,255,255,0.2)" : "rgba(255,255,255,0.35)"}
              reps={reps} target={target} icon={iconFor(task, cat)} size={W.ring}
              signs={signsForRank(task.importance, S.handSigns)} taskId={task.id}
              onComplete={(x,y)=>{ addRep(task.id, today); celebrate(x, y, tinted ? color : "#ffffff", burstLabel, task.id); }}
              onShortTap={()=>toast$("HOLD TO COMPLETE")} />
          ) : (
            <div style={{width:W.ring,textAlign:"center",fontSize:8.5,color:"rgba(255,255,255,0.6)",fontWeight:900,lineHeight:1.5,flexShrink:0}}>REST<br/>DAY</div>
          )}
          <div style={{flex:1,minWidth:0}}>
            <div style={{display:"flex",alignItems:"center",gap:7}}>
              <div style={{fontSize:W.title,fontWeight:W.t>0.55?900:800,color:"#fff",textDecoration:done?"line-through":"none",
                whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",textShadow:tinted?"none":"0 1px 4px rgba(0,0,0,0.25)"}}>{task.name}</div>
              {priority && (
                <div style={{flexShrink:0,fontSize:9,fontWeight:900,color:"#2a1a00",background:PRI,
                  padding:"2px 7px",borderRadius:10,letterSpacing:0.5,whiteSpace:"nowrap",
                  boxShadow:`0 0 10px ${PRI}88`}}>⚑ MUST</div>
              )}
              {streak >= 2 && (
                <div style={{flexShrink:0,fontSize:10,fontWeight:900,color:"#fff",background:"rgba(0,0,0,0.25)",
                  padding:"2px 7px",borderRadius:10}}>🔥{streak}</div>
              )}
            </div>
            <div style={{height:6,background:"rgba(0,0,0,0.3)",borderRadius:3,overflow:"hidden",marginTop:7,marginBottom:7}}>
              <div style={{height:"100%",width:`${qpct}%`,background:tinted?color:"rgba(255,255,255,0.92)",borderRadius:3,transition:"width .5s ease"}}/>
            </div>
            {/* The week strip used to live here, on every row. Seven pills
                multiplied by every mission on the page was the single largest
                source of noise on the screen, for information that barely
                changes between one glance and the next. It has moved to the
                detail sheet, next to the calendar it belongs with — nothing was
                lost, it is one tap away instead of permanently in the way. */}
            <div style={{marginTop:7}}>
              <MissionBadges task={task} streak={isWeekly(task)?weeklyStreak(task):streak}/>
            </div>
          </div>
          {/* Level badge — right side */}
          <div style={{
            width:40,height:40,borderRadius:13,flexShrink:0,
            background: tinted ? `${color}33` : "rgba(255,255,255,0.22)",
            display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",
          }}>
            <div style={{fontSize:7,fontWeight:900,color:"rgba(255,255,255,0.85)",lineHeight:1}}>LV</div>
            <div style={{fontSize:16,fontWeight:900,color:"#fff",lineHeight:1.1}}>{qlvl}</div>
          </div>
          {showReorder && (
            <div style={{display:"flex",flexDirection:"column",gap:3,flexShrink:0}}>
              <button onClick={e=>{e.stopPropagation(); doMove(-1);}}
                style={{background:"rgba(0,0,0,0.25)",border:"none",borderRadius:7,color:isFirst?"rgba(255,255,255,0.3)":"#fff",fontSize:11,cursor:"pointer",padding:"3px 7px",fontWeight:900,lineHeight:1}}>▲</button>
              <button onClick={e=>{e.stopPropagation(); doMove(1);}}
                style={{background:"rgba(0,0,0,0.25)",border:"none",borderRadius:7,color:isLast?"rgba(255,255,255,0.3)":"#fff",fontSize:11,cursor:"pointer",padding:"3px 7px",fontWeight:900,lineHeight:1}}>▼</button>
            </div>
          )}
        </div>
      </div>
    );
  };

  // ── IMPORTANCE SLIDER BLOCK ─────────────────────────────────────────────────
  const ImportanceBlock = ({ value, onChange, cursed }) => (
    <div>
      <div style={{...C.label,marginBottom:5}}>
        DIFFICULTY: <span style={{color:"#fff"}}>{S.showXP ? `${value}/10` : diffLabel(value)}</span>
      </div>
      <input type="range" min="1" max="10" step="1" value={value}
        onChange={e=>onChange(parseInt(e.target.value))}
        style={{width:"100%",accentColor:"#ffffff"}}/>
      <div style={{marginTop:8,padding:"10px 12px",background:"rgba(0,0,0,0.25)",borderRadius:14,
        display:"flex",justifyContent:"space-between",fontSize:11.5,fontWeight:800}}>
        <span style={{color:GOOD}}>+{xpInt(calcPoints(value))} XP done</span>
        <span style={{color:BAD}}>
          −{xpInt(calcDecay(value, cursed))} XP missed
          {cursed && <span style={{color:CURSE_COLOR,marginLeft:5,fontSize:9.5}}>×2</span>}
        </span>
      </div>
      <div style={{fontSize:9.5,color:FAINT,marginTop:6,textAlign:"center",fontWeight:700}}>
        HARDER MISSIONS = BIGGER REWARD AND RISK
      </div>
    </div>
  );

  // ── CURSE MARK (HARD MODE) TOGGLE ───────────────────────────────────────────
  // ── MISSION BADGES ──────────────────────────────────────────────────────────
  // Rank, the dojutsu countdown and the curse mark, in one strip. They used to
  // sit at three different corners of a mission, which meant hunting for them;
  // kept together they read as one line of status.
  const Fold = ({ id, title, children }) => {
    const open = !((S.collapsed||{})[id]);
    return (
      <div style={C.glass}>
        <div onClick={()=>{
            const next = {...(S.collapsed||{})};
            if (open) next[id] = true; else delete next[id];
            setSetting("collapsed", next);
          }}
          style={{display:"flex",alignItems:"center",gap:10,cursor:"pointer",
            marginBottom: open ? 12 : 0}}>
          <div style={{...C.label,marginBottom:0,flex:1}}>{title}</div>
          <div style={{fontSize:13,color:FAINT,fontWeight:900}}>{open ? "▴" : "▾"}</div>
        </div>
        {open && children}
      </div>
    );
  };

  const MissionBadges = ({ task, streak, align }) => {
    const nx = nextEyeFor(task, data.wallet, streak);
    const rank = diffColor(task.importance);
    const chip = (border) => ({ display:"inline-flex", alignItems:"center", gap:3,
      height:18, padding:"0 5px", borderRadius:BLOCK?0:7, lineHeight:0,
      background:"rgba(0,0,0,0.6)", border:`1px solid ${border}`, whiteSpace:"nowrap" });
    let q = 0;
    return (
      <div style={{display:"flex",flexWrap:"wrap",gap:4,alignItems:"center",
        justifyContent: align==="center" ? "center" : align==="start" ? "flex-start" : "flex-end"}}>
        {dayRanks[task.id] > 0 && (()=>{
          // Green for the one you are meant to be on; gold for the queue.
          const first = dayRanks[task.id] === 1;
          const c = first ? ORDER_FIRST : PRI;
          return (
            <span style={{...chip(c), background:c,
              color: first ? ORDER_FIRST_INK : "#2a1a00", fontSize:9.5,
              fontWeight:900, letterSpacing:0.2, fontFamily:FONT,
              boxShadow:`0 0 9px ${c}66`}}>#{dayRanks[task.id]}</span>
          );
        })()}
        <span style={{...chip(rank+"66"), color:rank, fontSize:9, fontWeight:900,
          letterSpacing:0.3, fontFamily:FONT}}>{diffShort(task.importance)}</span>
        {nx && (
          <span style={{...chip(nx.done ? LINE : T.accent+"88"), opacity: nx.done ? 0.55 : 1}}>
            <svg width="12" height="12" viewBox="0 0 28 28" style={{display:"block"}}>
              {drawEye([], nx.done ? ((task.goals[0]||{}).eye) : nx.eye, 14, 14, 12, ()=>q++)}
            </svg>
            <span style={{fontSize:8.5,fontWeight:900,color:"#fff",fontFamily:FONT}}>
              {nx.done ? "✓" : nx.left === 0 ? "!" : `${nx.left}${nx.weekly ? "w" : "d"}`}
            </span>
          </span>
        )}
        {isCursed(task) && (
          <span style={chip(CURSE_COLOR+"aa")}>
            <svg width="12" height="12" viewBox="0 0 13 13" style={{display:"block"}}>
              {curseMarkEls(6.5,6.5,6,1)}
            </svg>
          </span>
        )}
      </div>
    );
  };

  const ViceBlock = ({ on, onChange }) => (
    <div onClick={()=>onChange(!on)}
      style={{marginTop:12,padding:"13px 14px",borderRadius:BLOCK?0:16,cursor:"pointer",
        background: on ? "rgba(232,51,58,0.2)" : "rgba(0,0,0,0.25)",
        border:`1px solid ${on ? BAD+"88" : LINE}`,
        display:"flex",alignItems:"center",gap:12}}>
      <div style={{width:34,height:34,flexShrink:0,display:"flex",alignItems:"center",
        justifyContent:"center",fontSize:21,opacity:on?1:0.45}}>⛔</div>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:12.5,fontWeight:900,color: on ? BAD : "#fff",letterSpacing:0.6}}>
          FORBIDDEN
        </div>
        <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:2,lineHeight:1.45}}>
          A habit you&rsquo;re quitting. Tap it only when you slip, and it costs XP.
          Leaving it alone costs nothing.
        </div>
      </div>
      <div style={{width:46,height:26,borderRadius:13,flexShrink:0,position:"relative",
        background: on ? BAD : "rgba(255,255,255,0.16)",transition:"background .2s"}}>
        <div style={{position:"absolute",top:3,left: on ? 23 : 3,width:20,height:20,borderRadius:"50%",
          background:"#fff",transition:"left .2s",boxShadow:"0 2px 6px rgba(0,0,0,0.4)"}}/>
      </div>
    </div>
  );


  const CurseBlock = ({ on, onChange }) => (
    <div onClick={()=>onChange(!on)}
      style={{marginTop:14,padding:"13px 14px",borderRadius:16,cursor:"pointer",
        background: on ? "rgba(124,20,140,0.26)" : "rgba(0,0,0,0.25)",
        border:`1px solid ${on ? CURSE_COLOR+"88" : LINE}`,
        display:"flex",alignItems:"center",gap:12}}>
      <div style={{width:34,height:34,flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center"}}>
        <svg width="30" height="30" viewBox="0 0 30 30">{curseMarkEls(15,15,11,on?1:0.4)}</svg>
      </div>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:12.5,fontWeight:900,color: on ? CURSE_COLOR : "#fff",letterSpacing:0.6}}>
          CURSE MARK
        </div>
        <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:2,lineHeight:1.45}}>
          {/* Read off the constant, so the copy can never drift from the maths
              the way "double" did when the multiplier moved. */}
          Same XP for clearing it. {CURSE_MULT}&times; the XP lost if you don&rsquo;t.
        </div>
      </div>
      <div style={{width:46,height:26,borderRadius:13,flexShrink:0,position:"relative",
        background: on ? CURSE_COLOR : "rgba(255,255,255,0.16)",transition:"background .2s"}}>
        <div style={{position:"absolute",top:3,left: on ? 23 : 3,width:20,height:20,borderRadius:"50%",
          background:"#fff",transition:"left .2s",boxShadow:"0 2px 6px rgba(0,0,0,0.4)"}}/>
      </div>
    </div>
  );

  return (
    <div style={C.app} className={BLOCK ? "blockmode" : ""}>
      {/* One rule squares off every corner in the app when Blockland is active,
          so cards, rings, chips and sheets all become blocks without touching
          six thousand lines of inline styles. */}
      {BLOCK && <style>{`
        .blockmode *, .blockmode *::before, .blockmode *::after { border-radius: 0 !important; }
        .blockmode * { backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
        .blockmode img { image-rendering: pixelated; }
        .blockmode input, .blockmode button, .blockmode select { letter-spacing: 0.5px; }
      `}</style>}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800;900&display=swap');
        @keyframes popIn { 0%{transform:scale(.6);opacity:0} 70%{transform:scale(1.08)}
        @keyframes confettiFall { 0%{transform:translateY(-4vh) rotate(0deg)} 100%{transform:translateY(108vh) rotate(540deg)} } 100%{transform:scale(1);opacity:1} }
        @keyframes sparkle { 0%,100%{opacity:.4;transform:scale(.9)} 50%{opacity:1;transform:scale(1.15)} }
        @keyframes slideUp { from{transform:translateY(40px);opacity:0} to{transform:translateY(0);opacity:1} }
        @keyframes breathe { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-3px)} }
        @keyframes burstFly { 0%{transform:translate(0,0) scale(1);opacity:1} 100%{transform:translate(var(--dx),var(--dy)) scale(.3);opacity:0} }
        /* The XP arcs out of your finger and into the rank bar. The mid-point
           scale-up is what makes it read as thrown rather than slid. */
        @keyframes xpFly {
          0%   { transform:translate(0,0) scale(.7); opacity:0 }
          12%  { transform:translate(calc(var(--dx)*.12), calc(var(--dy)*.12 - 26px)) scale(1.35); opacity:1 }
          70%  { opacity:1 }
          100% { transform:translate(var(--dx), var(--dy)) scale(.45); opacity:0 }
        }
        /* The bar takes the hit. */
        @keyframes barHit {
          0%,100% { transform:scale(1) }
          35%     { transform:scale(1.035) }
        }
        /* The champion reacts: a quick punch up, not a bounce. */
        @keyframes charHit {
          0%   { transform:translateY(0) scale(1) }
          30%  { transform:translateY(-7px) scale(1.07) }
          100% { transform:translateY(0) scale(1) }
        }
        /* The last mission of the day. A wash of light across everything,
           once, so the sixth of six does not feel like the third of six. */
        @keyframes dayDoneFlash {
          0%   { opacity:0 }
          18%  { opacity:.5 }
          100% { opacity:0 }
        }
        @keyframes dayDoneRing {
          0%   { transform:translate(-50%,-50%) scale(.3); opacity:.9 }
          100% { transform:translate(-50%,-50%) scale(2.6); opacity:0 }
        }
        /* Its own rise, because floatUp carries a -50% X translate meant for an
           element pinned at left:50% — on a full-width centred block that
           shoved the words half off the screen. */
        @keyframes dayDoneText {
          0%   { transform:translateY(14px) scale(.85); opacity:0 }
          20%  { transform:translateY(0) scale(1.06); opacity:1 }
          70%  { opacity:1 }
          100% { transform:translateY(-26px) scale(1); opacity:0 }
        }
        @keyframes floatUp { 0%{transform:translate(-50%,0) scale(.8);opacity:0} 15%{opacity:1;transform:translate(-50%,-12px) scale(1.15)} 100%{transform:translate(-50%,-52px) scale(1);opacity:0} }
        @keyframes ringPop { 0%{transform:scale(.4);opacity:.9} 100%{transform:scale(2.4);opacity:0} }
        @keyframes glowPulse { 0%,100%{filter:brightness(1)} 50%{filter:brightness(1.18)} }
        @keyframes confettiFall { 0%{transform:translateY(-20px) rotate(0deg);opacity:1} 100%{transform:translateY(110vh) rotate(720deg);opacity:.9} }
        @keyframes reelSpin { 0%{transform:translateY(0)} 100%{transform:translateY(-1200px)} }
        @keyframes wheelSpin { 0%{transform:rotate(0)} 100%{transform:rotate(var(--spin))} }
        @keyframes flashBg { 0%{opacity:0} 30%{opacity:.85} 100%{opacity:0} }
        @keyframes cardDeal { 0%{transform:translateY(-40px) scale(.7);opacity:0} 100%{transform:translateY(0) scale(1);opacity:1} }
        * { -webkit-tap-highlight-color: transparent; }
        input[type=range]{ height: 30px; }
        body { background: ${T.sky[0]}; }
      `}</style>
      {/* FULL-BLEED SKY */}
      {/* iOS can hold a stale composited layer for a fixed background when the
          theme changes. Painting the body as well, and remounting on theme
          change, forces it to repaint. */}
      <style>{`html,body{background:${BLOCK ? "#14141a" : pageBase};}`}</style>
      {/* In a standalone PWA iOS paints the overscroll area from theme-color, which
          still held the colour baked into the manifest. Keep it with the theme. */}
      <ThemeColorMeta color={BLOCK ? "#14141a" : pageBase}/>
      {/* Blockland still wants its dithered stone; every other theme is a flat
          near-black painted on the container above, so nothing can go stale. */}
      {BLOCK && <div key="bg-block" style={{position:"fixed",inset:0,zIndex:0,
        background:"#14141a",backgroundImage:TEX_DEEP,backgroundSize:"64px 64px",
        imageRendering:"pixelated"}}/>}

      {/* CONFETTI SHOWER (full screen) */}
      {confetti.length>0 && (
        <div style={{position:"fixed",inset:0,zIndex:1250,pointerEvents:"none",overflow:"hidden"}}>
          {confetti.map(p=>(
            <div key={p.id} style={{position:"absolute",top:0,left:`${p.x}%`,width:p.size,height:p.size*1.4,
              background:p.color,borderRadius:2,opacity:0,
              animation:`confettiFall ${p.dur}s ${p.delay}s cubic-bezier(.3,.6,.5,1) forwards`,
              transform:`rotate(${p.rot}deg)`}}/>
          ))}
        </div>
      )}

      {/* PERFECT DAY OVERLAY */}
      {perfectShow && (
        <div style={{position:"fixed",inset:0,zIndex:1260,display:"flex",alignItems:"center",justifyContent:"center",pointerEvents:"none"}}>
          <div style={{position:"absolute",inset:0,background:"radial-gradient(circle,#f59e0b 0%,transparent 70%)",animation:"flashBg 1.2s ease-out"}}/>
          <div style={{textAlign:"center",animation:"popIn .5s ease"}}>
            <div style={{fontSize:64}}>🏆</div>
            <div style={{fontSize:30,fontWeight:900,color:"#fff",textShadow:"0 0 24px #f59e0b",letterSpacing:1}}>PERFECT DAY</div>
            <div style={{fontSize:16,fontWeight:800,color:"#fcd34d",marginTop:4}}>+{xpInt(PERFECT_DAY_XP)} XP</div>
          </div>
        </div>
      )}

      {/* THE XP IN FLIGHT — fixed to the viewport, so it keeps heading for the
          bar even if the list scrolls under it. */}
      {flyers.map(f=>(
        <div key={f.id} style={{position:"fixed",left:f.x,top:f.y,zIndex:8000,
          pointerEvents:"none",fontFamily:FONT,fontSize:16,fontWeight:900,
          color:f.color||"#fff",textShadow:`0 0 14px ${f.color||"#fff"}`,
          "--dx":`${f.dx}px`, "--dy":`${f.dy}px`,
          animation:"xpFly .85s cubic-bezier(.3,.1,.2,1) forwards"}}>
          {f.label}
        </div>
      ))}

      {/* THE LAST ONE OF THE DAY */}
      {dayDone > 0 && (
        <div key={dayDone} style={{position:"fixed",inset:0,zIndex:7900,
          pointerEvents:"none"}}>
          <div style={{position:"absolute",inset:0,background:T.accent,
            animation:"dayDoneFlash 1.1s ease-out forwards"}}/>
          <div style={{position:"absolute",left:"50%",top:"44%",width:220,height:220,
            borderRadius:"50%",border:`3px solid ${T.accent}`,
            animation:"dayDoneRing 1s ease-out forwards"}}/>
          <div style={{position:"absolute",left:0,right:0,top:"40%",textAlign:"center",
            fontFamily:FONT,fontSize:22,fontWeight:900,letterSpacing:3,color:"#fff",
            textShadow:`0 0 30px ${T.accent}`,
            animation:"dayDoneText 1.6s ease-out forwards"}}>
            DAY CLEARED
          </div>
        </div>
      )}

      {/* COMPLETION BURSTS */}
      {bursts.map(b=>(
        <div key={b.id} style={{position:"fixed",left:b.x,top:b.y,zIndex:1300,pointerEvents:"none"}}>
          <div style={{position:"absolute",left:-27,top:-27,width:54,height:54,borderRadius:"50%",
            border:`3px solid ${b.color}`,animation:"ringPop .55s ease-out forwards"}}/>
          {Array.from({length:12}).map((_,i)=>{
            const a = (Math.PI*2*i)/12 + (b.id%1);
            const dist = 34 + (i%3)*14;
            return <span key={i} style={{
              position:"absolute",left:-3,top:-3,width:i%2?7:5,height:i%2?7:5,borderRadius:i%3?2:"50%",
              background: i%4===0 ? "#ffd76b" : b.color,
              "--dx":`${Math.cos(a)*dist}px`, "--dy":`${Math.sin(a)*dist}px`,
              animation:"burstFly .75s cubic-bezier(.1,.6,.3,1) forwards",
            }}/>;
          })}
          {b.label && <div style={{position:"absolute",left:0,top:-34,transform:"translateX(-50%)",
            fontSize:17,fontWeight:900,color:"#fff",textShadow:`0 0 12px ${b.color}, 0 2px 6px rgba(0,0,0,0.6)`,
            whiteSpace:"nowrap",animation:"floatUp 1s ease-out forwards"}}>{b.label}</div>}
        </div>
      ))}

      {/* THE SESSION — full screen, because a countdown in a corner is a
          countdown you ignore. An unlicensed session shows the XP draining and
          the rank it is walking you toward: the stakes are the ones already
          worth something to you, which is the whole reason this works where a
          minigame did not. Nothing is written while it runs; the charge is read
          off the clock when it ends, so closing the app changes nothing. */}
      {data.session && (()=>{
        // Both of these live inside the Training Grounds block as locals, which
        // is nowhere near here — so this panel carries its own copies rather
        // than reaching for names it cannot see.
        const fmt = (v) => (Math.round(v*10)/10).toFixed(1);
        const nameOf = (R) => R.reserve ? "the Reserve" : getTitle(data, R.lvl);
        const sess = data.session;
        const st = sessionState(sess);
        const sink = sinkById(sess.sinkId);
        const raw = sessionCostRaw(sess);
        const lost = raw / XP_MAX * 1000;
        // xpNow is the 0-100 reading the rank itself is taken from, so the
        // figure on screen and the rank underneath it can never disagree.
        // Charging every category the same amount keeps the average in step
        // with it too.
        const nowXp = xpNow * 10;
        const after = Math.max(0, nowXp - lost);
        const R = getLevel(after / 10);
        const dropping = R.lvl < level.lvl;
        // A licensed session counts DOWN the block it paid for. An unlicensed
        // one counts UP, because there is no block — there is only how long
        // you have been at it, which is the number that is costing you.
        const ms = sess.licensed ? Math.max(0, st.leftMs) : st.elapsedMs;
        const mm = Math.floor(ms / 60000), ss = Math.floor((ms % 60000) / 1000);
        const tone = st.over ? BAD : sess.licensed ? sink.color : BAD;
        return (
          <div style={{position:"fixed",inset:0,zIndex:9000,background:"rgba(4,4,7,0.97)",
            backdropFilter:"blur(10px)",WebkitBackdropFilter:"blur(10px)",
            display:"flex",flexDirection:"column",alignItems:"center",
            justifyContent:"center",padding:"24px 20px",
            paddingBottom:"calc(env(safe-area-inset-bottom, 0px) + 24px)"}}>
            <div style={{fontSize:9,fontWeight:900,letterSpacing:1.2,color:FAINT,
              marginBottom:4}}>
              {sess.licensed ? "PASS SPENT" : "NO PASS"}
            </div>
            <div style={{fontSize:20,fontWeight:900,color:sink.color,marginBottom:14,
              display:"flex",alignItems:"center",gap:8}}>
              <span>{sink.icon}</span><span>{sink.name}</span>
            </div>

            <div style={{fontSize:58,fontWeight:900,lineHeight:1,color:tone,
              fontVariantNumeric:"tabular-nums",letterSpacing:-1}}>
              {st.over && sess.licensed ? "+" : ""}{st.over && sess.licensed
                ? `${Math.floor(st.overMin)}:${String(Math.floor((st.overMs%60000)/1000)).padStart(2,"0")}`
                : `${mm}:${String(ss).padStart(2,"0")}`}
            </div>
            <div style={{fontSize:9.5,fontWeight:900,color:FAINT,letterSpacing:0.8,
              marginTop:5,marginBottom:20}}>
              {st.over && sess.licensed ? "OVER YOUR BLOCK"
                : sess.licensed ? "LEFT ON THIS PASS" : "SPENT SO FAR"}
            </div>

            {/* What it is costing, as it costs it. */}
            {(!sess.licensed || st.over) && (
              <div style={{width:"100%",maxWidth:320,borderRadius:BLOCK?0:14,
                border:`1px solid ${BAD}55`,background:`${BAD}12`,padding:"12px 14px",
                marginBottom:18}}>
                <div style={{display:"flex",alignItems:"baseline",gap:6}}>
                  <span style={{fontSize:8.5,fontWeight:900,color:FAINT,
                    letterSpacing:0.6,flex:1}}>THIS IS COSTING YOU</span>
                  <span style={{fontSize:22,fontWeight:900,color:BAD}}>
                    −{fmt(lost)}
                  </span>
                  <span style={{fontSize:9,fontWeight:900,color:FAINT}}>XP</span>
                </div>
                <div style={{height:6,background:"rgba(0,0,0,0.4)",borderRadius:4,
                  overflow:"hidden",marginTop:8}}>
                  <div style={{height:"100%",borderRadius:4,background:BAD,
                    width:`${Math.max(0,Math.min(100,((after - R.ratingFloor*10) /
                      Math.max(1,(R.ratingForNext - R.ratingFloor)*10))*100))}%`,
                    transition:"width .9s linear"}}/>
                </div>
                <div style={{display:"flex",alignItems:"baseline",gap:6,marginTop:7}}>
                  <span style={{fontSize:11.5,fontWeight:900,
                    color: dropping ? BAD : DIM,flex:1,minWidth:0,
                    whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                    {dropping ? "▼ " : ""}{nameOf(R)}
                  </span>
                  <span style={{fontSize:12,fontWeight:900,color:"#fff"}}>{fmt(after)}</span>
                </div>
                {!dropping && R.ratingFloor*10 < after && (
                  <div style={{fontSize:8.5,color:FAINT,fontWeight:700,marginTop:5}}>
                    {fmt(after - R.ratingFloor*10)} XP above dropping a rank.
                  </div>
                )}
              </div>
            )}

            {sess.licensed && !st.over && (
              <div style={{fontSize:10.5,color:DIM,fontWeight:700,textAlign:"center",
                maxWidth:300,lineHeight:1.6,marginBottom:18}}>
                You earned this one. It costs nothing — unless you run past it.
              </div>
            )}

            <button onClick={endSession}
              style={{width:"100%",maxWidth:320,padding:"15px 0",borderRadius:BLOCK?0:14,
                fontFamily:FONT,fontSize:13,fontWeight:900,letterSpacing:1,
                border:`1.5px solid ${st.over||!sess.licensed ? BAD : GOOD}`,
                background: st.over||!sess.licensed ? `${BAD}1f` : `${GOOD}1f`,
                color: st.over||!sess.licensed ? BAD : GOOD,cursor:"pointer"}}>
              {st.over ? "END IT · STOP THE BLEED" : "I\u2019M DONE"}
            </button>
            <div style={{fontSize:8.5,color:FAINT,fontWeight:700,marginTop:10,
              textAlign:"center",lineHeight:1.5,maxWidth:300}}>
              Closing this app does not stop the clock.
            </div>
          </div>
        );
      })()}

      {/* TOAST */}
      {toast && (
        <div style={{position:"fixed",top:"calc(env(safe-area-inset-top, 0px) + 14px)",left:"50%",transform:"translateX(-50%)",
          background:GLASS_HEAVY,backdropFilter:"blur(16px)",WebkitBackdropFilter:"blur(16px)",
          border:`1px solid ${LINE}`,color:"#fff",padding:"11px 22px",borderRadius:30,fontSize:13,
          fontWeight:800,zIndex:999,boxShadow:"0 8px 28px rgba(0,0,0,0.5)",
          whiteSpace:"nowrap",maxWidth:"88vw",overflow:"hidden",textOverflow:"ellipsis",animation:"popIn .25s ease"}}>
          {toast.msg}
        </div>
      )}

      {/* LEVEL-UP MODAL */}
      {showLevelUp && (
        <div onClick={()=>setShowLevelUp(null)} style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",overflow:"hidden"}}>
          {Array.from({length:18}).map((_,i)=>(
            <div key={i} style={{position:"absolute",top:"-4%",left:`${(i*53)%100}%`,width:i%3?7:10,height:i%3?7:10,
              borderRadius:i%2?"50%":2,background:[T.accent,"#ffd76b","#fff",GOOD][i%4],opacity:0.9,
              animation:`confettiFall ${2.4+(i%5)*0.5}s linear ${(i%6)*0.25}s infinite`}}/>
          ))}
          <div style={{background:GLASS_HEAVY,backdropFilter:"blur(24px)",WebkitBackdropFilter:"blur(24px)",border:`2px solid ${T.accent}`,borderRadius:30,
            padding:"32px 42px",textAlign:"center",boxShadow:`0 0 70px ${T.accent}88`,maxWidth:320,animation:"popIn .4s ease"}}>
            <div style={{fontSize:13,letterSpacing:3,color:T.accent,fontWeight:900,animation:"sparkle 1.2s infinite"}}>★ LEVEL UP ★</div>
            <div style={{margin:"18px 0",display:"flex",justifyContent:"center"}}>
              <PixelCharacter level={showLevelUp.lvl} character={cz} scale={8} idle cosmetics={cosmetics} pet={pet}/>
            </div>
            <div style={{fontSize:34,fontWeight:900,color:"#fff",textShadow:`0 0 24px ${T.accent}`}}>LV {showLevelUp.lvl}</div>
            <div style={{fontSize:19,color:T.accent,fontWeight:900,marginTop:2}}>{showLevelUp.name}</div>
            <div style={{fontSize:11,color:GOOD,marginTop:12,fontWeight:900,letterSpacing:1}}>UNLOCKED</div>
            <div style={{fontSize:14,color:DIM,marginTop:3,fontWeight:700}}>{showLevelUp.unlock}</div>
            <div style={{fontSize:9,color:FAINT,fontWeight:800,marginTop:14}}>TAP ANYWHERE TO CONTINUE</div>
          </div>
        </div>
      )}

      {/* CONFIRM MODAL */}
      {confirmBox && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>setConfirmBox(null)}>
          <div onClick={e=>e.stopPropagation()} style={{background:GLASS_HEAVY,backdropFilter:"blur(24px)",WebkitBackdropFilter:"blur(24px)",border:`2px solid ${BAD}`,borderRadius:26,padding:"24px 26px",maxWidth:340,width:"100%",boxShadow:`0 0 40px ${BAD}55`,animation:"popIn .25s ease"}}>
            <div style={{fontSize:12,letterSpacing:2,color:BAD,fontWeight:900,textAlign:"center",marginBottom:14}}>
              {confirmBox.type==="reset" ? "⚠ RESET STATS" : confirmBox.type==="questReset" ? "⚠ RESET MISSION"
                : confirmBox.type==="resetCoins" ? "⚠ RESET COINS" : confirmBox.type==="resetGems" ? "⚠ RESET GEMS"
                : confirmBox.type==="resetCosmetics" ? "⚠ RESET COSMETICS"
                : confirmBox.type==="resetAllQuests" ? "⚠ RESET ALL MISSIONS"
                : confirmBox.type==="resetWardrobe" ? "⚠ RESET WARDROBE"
                : confirmBox.type==="resetDojutsu" ? "⚠ RESET DOJUTSU"
                : confirmBox.type==="resetSummons" ? "⚠ RESET SUMMONS"
                : confirmBox.type==="vice" ? "⛔ LOG A SLIP" : "⚠ CONFIRM DELETE"}
            </div>
            <div style={{fontSize:14.5,color:"#fff",textAlign:"center",marginBottom:10,lineHeight:1.5,fontWeight:600}}>
              {confirmBox.type==="reset"
                ? <>Reset your champion's stats back to the start? Your missions, names, history, and customization are <span style={{color:GOOD,fontWeight:900}}>kept</span>.</>
                : confirmBox.type==="vice"
                ? <>Log that you gave in to <span style={{color:BAD,fontWeight:900}}>{confirmBox.name}</span>?
                   {slipPreview.drop > 0
                     ? <> This takes a <span style={{color:BAD,fontWeight:900}}>whole rank</span> right now —
                       you drop to the bottom of <span style={{color:BAD,fontWeight:900}}>{slipToName}</span>,
                       and your gear changes with it.</>
                     : <> You're already at the bottom of the ladder, so there is no rank left to take.</>}
                   {" "}The day is no longer perfect either.
                   You can undo it any time before the day closes at 3am.</>
                : confirmBox.type==="questReset"
                ? <>Wipe the history and streak of <span style={{color:T.accent,fontWeight:900}}>{confirmBox.name}</span> and start counting fresh from today? Your character's stats are <span style={{color:GOOD,fontWeight:900}}>unchanged</span>.</>
                : confirmBox.type==="resetCoins"
                ? <>Set your coin (gold) balance back to <span style={{color:"#fcd34d",fontWeight:900}}>zero</span>?</>
                : confirmBox.type==="resetGems"
                ? <>Set your gem balance back to <span style={{color:"#67e8f9",fontWeight:900}}>zero</span>?</>
                : confirmBox.type==="resetAllQuests"
                ? <>Wipe the history, streaks, and shields of <span style={{color:BAD,fontWeight:900}}>every mission</span> and start them all fresh from today? Your character's stats, coins, and gems are <span style={{color:GOOD,fontWeight:900}}>kept</span>.</>
                : confirmBox.type==="resetCosmetics"
                ? <>Unequip and <span style={{color:BAD,fontWeight:900}}>permanently clear</span> every cosmetic you own? You'll have to re-earn them.</>
                : confirmBox.type==="resetWardrobe"
                ? <>Drop back to <span style={{color:BAD,fontWeight:900}}>Academy Student</span>. This wipes your XP and the completion history of every mission, so the whole rank ladder starts over. Your missions, summons and dojutsu are <span style={{color:GOOD,fontWeight:900}}>kept</span>.</>
                : confirmBox.type==="resetDojutsu"
                ? <>Lose <span style={{color:BAD,fontWeight:900}}>every awakened eye</span> and start their goals again? Nothing else is touched.</>
                : confirmBox.type==="resetSummons"
                ? <>Release <span style={{color:BAD,fontWeight:900}}>every tailed beast</span> you've earned? You'll need the streaks again. Nothing else is touched.</>
                : <>Are you sure you want to delete <span style={{color:T.accent,fontWeight:900}}>{confirmBox.name}</span>?</>}
            </div>
            {confirmBox.type==="cat" && confirmBox.taskCount > 0 && (
              <div style={{fontSize:11.5,color:"#ffc46b",textAlign:"center",marginBottom:10,fontWeight:800,background:"rgba(0,0,0,0.25)",padding:"9px 11px",borderRadius:14}}>
                {confirmBox.taskCount} mission(s) will need reassignment
              </div>
            )}
            <div style={{display:"flex",gap:10,marginTop:14}}>
              <button style={{...C.btnSm,flex:1,padding:"13px"}} onClick={()=>setConfirmBox(null)}>CANCEL</button>
              <button style={{background:BAD,color:"#fff",border:"none",borderRadius:14,padding:"13px",fontSize:12,cursor:"pointer",fontWeight:900,flex:1,fontFamily:FONT}}
                onClick={()=>{
                  if (confirmBox.type==="cat") { deleteCat(confirmBox.id); setEditingCat(null); }
                  else if (confirmBox.type==="task") { deleteTask(confirmBox.id); toast$("MISSION DELETED"); }
                  else if (confirmBox.type==="questReset") resetQuest(confirmBox.id);
                  else if (confirmBox.type==="list") deleteList(confirmBox.id);
                  else if (confirmBox.type==="reset") resetStats();
                  else if (confirmBox.type==="resetCoins") resetCoins();
                  else if (confirmBox.type==="resetGems") resetGems();
                  else if (confirmBox.type==="resetCosmetics") resetCosmetics();
                  else if (confirmBox.type==="resetAllQuests") resetAllQuests();
                  else if (confirmBox.type==="resetWardrobe") resetWardrobe();
                  else if (confirmBox.type==="resetDojutsu") resetDojutsu();
                  else if (confirmBox.type==="resetSummons") resetSummons();
                  else if (confirmBox.type==="vice") addRep(confirmBox.id, today);
                  setConfirmBox(null);
                }}>
                {confirmBox.type==="vice" ? "I SLIPPED"
                  : confirmBox.type==="resetWardrobe" ? "ERASE MY PROGRESS"
                  : confirmBox.type==="resetDojutsu" ? "RESET EYES ONLY"
                  : confirmBox.type==="resetSummons" ? "RESET BEASTS ONLY"
                  : confirmBox.type && confirmBox.type.startsWith("reset") ? "RESET" : "DELETE"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DRAG GHOST */}
      {drag && (
        <div style={{position:"fixed",left:drag.x,top:drag.y,transform:"translate(-50%,-120%)",zIndex:1200,
          background:GLASS_HEAVY,backdropFilter:"blur(12px)",WebkitBackdropFilter:"blur(12px)",
          border:"1.5px solid rgba(255,255,255,0.7)",borderRadius:14,padding:"11px 15px",
          fontSize:13.5,fontWeight:700,color:"#fff",boxShadow:"0 12px 36px rgba(0,0,0,0.5)",pointerEvents:"none",
          maxWidth:200,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
          {drag.text}
        </div>
      )}

      {/* SCHEDULE (TIME BLOCK) SHEET */}
      {/* BOARD CARD ACTION SHEET */}
      {cardMenu && (()=>{
        const card = (data.kanban[cardMenu.col]||[]).find(c=>c.id===cardMenu.cardId);
        if (!card) return null;
        const colNames  = Object.fromEntries(BOARD_COLS.map(c=>[c.col, c.label]));
        const colColors = Object.fromEntries(BOARD_COLS.map(c=>[c.col, c.chip]));
        const inLists = cardMenu.mode==="lists" || cardMenu.mode==="sublist";
        return (
        <div style={C.modal} onClick={()=>setCardMenu(null)}>
          <div style={{...C.sheet, animation:"slideUp .25s ease"}} onClick={e=>e.stopPropagation()}>
            <div style={{width:42,height:5,background:"rgba(255,255,255,0.3)",borderRadius:3,margin:"0 auto 16px"}}/>
            <div style={{fontSize:16,fontWeight:900,color:"#fff",marginBottom:2,lineHeight:1.35}}>{card.text}</div>
            <div style={{fontSize:10,color:DIM,fontWeight:800,marginBottom:16}}>
              Currently in <span style={{color:colColors[cardMenu.col]}}>{colNames[cardMenu.col]}</span>
            </div>

            {!inLists ? (
              <>
                {/* MOVE BETWEEN COLUMNS */}
                <div style={{...C.label,marginBottom:8}}>MOVE TO</div>
                {/* Three targets now, so they wrap into a grid rather than being
                    squeezed into one row. */}
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:7,marginBottom:14}}>
                  {BOARD_COL_IDS.filter(c=>c!==cardMenu.col).map(c=>(
                    <button key={c} onClick={()=>{ boardMoveTo(cardMenu.col, cardMenu.cardId, c); setCardMenu(null); }}
                      style={{flex:1,padding:"13px 0",borderRadius:14,border:`1.5px solid ${colColors[c]}66`,cursor:"pointer",fontFamily:FONT,
                        background:`linear-gradient(150deg,${colColors[c]}33,rgba(0,0,0,0.25))`,color:"#fff",fontWeight:900,fontSize:10,
                        lineHeight:1.2,whiteSpace:"normal"}}>
                      {colNames[c]}
                    </button>
                  ))}
                </div>

                {/* ACTIONS */}
                {cardMenu.col!=="done" && (
                  <button onClick={()=>{ const color=colColors[cardMenu.col]; setCardMenu(null);
                      setScheduleSheet({title:card.text,color,source:"board",refId:card.id,start:9*60,dur:30,dk:planDate}); }}
                    style={{width:"100%",display:"flex",alignItems:"center",gap:12,background:GLASS,border:`1px solid ${LINE}`,
                      borderRadius:15,padding:"14px 15px",cursor:"pointer",fontFamily:FONT,marginBottom:8,textAlign:"left"}}>
                    <span style={{fontSize:17}}>🗓</span>
                    <span style={{flex:1}}>
                      <span style={{display:"block",fontSize:13.5,fontWeight:800,color:"#fff"}}>Schedule on calendar</span>
                      <span style={{display:"block",fontSize:10,color:DIM,fontWeight:700,marginTop:1}}>Pick a date & time block on the Plan page</span>
                    </span>
                    <span style={{color:FAINT,fontSize:15}}>›</span>
                  </button>
                )}
                {data.lists.length>0 && (
                  <button onClick={()=>setCardMenu({...cardMenu, mode:"lists"})}
                    style={{width:"100%",display:"flex",alignItems:"center",gap:12,background:GLASS,border:`1px solid ${LINE}`,
                      borderRadius:15,padding:"14px 15px",cursor:"pointer",fontFamily:FONT,marginBottom:8,textAlign:"left"}}>
                    <span style={{fontSize:17}}>📋</span>
                    <span style={{flex:1}}>
                      <span style={{display:"block",fontSize:13.5,fontWeight:800,color:"#fff"}}>Move to a list</span>
                      <span style={{display:"block",fontSize:10,color:DIM,fontWeight:700,marginTop:1}}>Removes it from the board</span>
                    </span>
                    <span style={{color:FAINT,fontSize:15}}>›</span>
                  </button>
                )}
                <button onClick={()=>{ boardDelete(cardMenu.col, cardMenu.cardId); setCardMenu(null); }}
                  style={{width:"100%",display:"flex",alignItems:"center",gap:12,background:"rgba(239,68,68,0.12)",border:"1px solid rgba(239,68,68,0.4)",
                    borderRadius:15,padding:"14px 15px",cursor:"pointer",fontFamily:FONT,marginBottom:8,textAlign:"left"}}>
                  <span style={{fontSize:17}}>🗑</span>
                  <span style={{fontSize:13.5,fontWeight:800,color:BAD}}>Delete card</span>
                </button>
                <button style={{...C.btnSm,width:"100%",padding:"14px",marginTop:8}} onClick={()=>setCardMenu(null)}>CANCEL</button>
              </>
            ) : (
              <>
                {cardMenu.mode==="lists" ? (
                  <>
                    <div style={{...C.label,marginBottom:8}}>PICK A LIST</div>
                    <div style={{display:"flex",flexDirection:"column",gap:8,maxHeight:"42vh",overflowY:"auto"}}>
                      {data.lists.map(l=>(
                        <button key={l.id} onClick={()=>{
                            if ((l.items||[]).length===0) sendCardToList(cardMenu.col, cardMenu.cardId, l.id);
                            else setCardMenu({...cardMenu, mode:"sublist", listId:l.id});
                          }}
                          style={{display:"flex",alignItems:"center",gap:11,background:`linear-gradient(135deg,${l.color}cc,${shade(l.color,-45)})`,
                            border:"none",borderRadius:15,padding:"14px 15px",cursor:"pointer",fontFamily:FONT,textAlign:"left",
                            boxShadow:`0 4px 14px ${l.color}44`}}>
                          <span style={{width:12,height:12,borderRadius:"50%",background:"#fff",opacity:0.9,flexShrink:0}}/>
                          <span style={{fontSize:14,fontWeight:800,color:"#fff",flex:1}}>{l.name}</span>
                          <span style={{fontSize:10,fontWeight:800,color:"rgba(255,255,255,0.8)"}}>{l.items.length} items</span>
                        </button>
                      ))}
                    </div>
                    <button style={{...C.btnSm,width:"100%",padding:"14px",marginTop:12}} onClick={()=>setCardMenu({...cardMenu, mode:"actions"})}>‹ BACK</button>
                  </>
                ) : (()=>{
                  const tl = data.lists.find(x=>x.id===cardMenu.listId);
                  if (!tl) return <button style={{...C.btnSm,width:"100%",padding:"14px"}} onClick={()=>setCardMenu({...cardMenu, mode:"lists"})}>‹ BACK</button>;
                  return (
                    <>
                      <div style={{...C.label,marginBottom:8}}>WHERE IN {tl.name.toUpperCase()}?</div>
                      <div style={{display:"flex",flexDirection:"column",gap:8,maxHeight:"42vh",overflowY:"auto"}}>
                        <button onClick={()=>sendCardToList(cardMenu.col, cardMenu.cardId, tl.id, null)}
                          style={{display:"flex",alignItems:"center",gap:11,background:`linear-gradient(135deg,${tl.color}cc,${shade(tl.color,-45)})`,
                            border:"none",borderRadius:15,padding:"14px 15px",cursor:"pointer",fontFamily:FONT,textAlign:"left",
                            boxShadow:`0 4px 14px ${tl.color}44`}}>
                          <span style={{fontSize:15}}>📋</span>
                          <span style={{fontSize:14,fontWeight:800,color:"#fff",flex:1}}>Top of the list</span>
                        </button>
                        <div style={{...C.label,marginTop:6,marginBottom:2}}>OR TUCK IT UNDER</div>
                        {tl.items.map(it=>(
                          <button key={it.id} onClick={()=>sendCardToList(cardMenu.col, cardMenu.cardId, tl.id, it.id)}
                            style={{display:"flex",alignItems:"center",gap:11,background:GLASS,
                              border:`1px solid ${tl.color}55`,borderRadius:15,padding:"13px 15px",cursor:"pointer",fontFamily:FONT,textAlign:"left"}}>
                            <span style={{color:tl.color,fontSize:15,fontWeight:900,flexShrink:0}}>↳</span>
                            <span style={{fontSize:13.5,fontWeight:800,color:"#fff",flex:1,wordBreak:"break-word"}}>{it.text}</span>
                            <span style={{fontSize:10,fontWeight:800,color:FAINT,flexShrink:0}}>{(it.children||[]).length}</span>
                          </button>
                        ))}
                      </div>
                      <button style={{...C.btnSm,width:"100%",padding:"14px",marginTop:12}} onClick={()=>setCardMenu({...cardMenu, mode:"lists"})}>‹ BACK</button>
                    </>
                  );
                })()}
              </>
            )}
          </div>
        </div>
        );
      })()}

      {scheduleSheet && (
        <div style={C.modal} onClick={()=>setScheduleSheet(null)}>
          <div style={{...C.sheet, animation:"slideUp .25s ease"}} onClick={e=>e.stopPropagation()}>
            <div style={{width:42,height:5,background:"rgba(255,255,255,0.3)",borderRadius:3,margin:"0 auto 16px"}}/>
            <div style={{fontSize:17,fontWeight:900,color:"#fff",marginBottom:14}}>
              {scheduleSheet.id ? "Edit time block" : "Schedule a time block"}
            </div>
            {scheduleSheet.source!=="task" && (
              <>
                <div style={C.label}>TITLE</div>
                <input style={C.input} value={scheduleSheet.title} placeholder="e.g. Deep work"
                  onChange={e=>setScheduleSheet({...scheduleSheet, title:e.target.value})}/>
                <div style={{...C.label,marginTop:14}}>COLOR</div>
                <div style={{display:"flex",gap:7,flexWrap:"wrap",marginBottom:4}}>
                  {CAT_COLORS.map(col=>(
                    <button key={col} onClick={()=>setScheduleSheet({...scheduleSheet,color:col})}
                      style={{width:30,height:30,borderRadius:"50%",background:col,cursor:"pointer",
                        border:scheduleSheet.color===col?"3px solid #fff":"2px solid rgba(255,255,255,0.2)",padding:0}}/>
                  ))}
                </div>
              </>
            )}
            {scheduleSheet.source==="task" && (
              <div style={{display:"flex",alignItems:"center",gap:10,background:`linear-gradient(135deg,${scheduleSheet.color}cc,${shade(scheduleSheet.color,-45)})`,
                borderRadius:14,padding:"11px 14px",marginBottom:6}}>
                <span style={{fontSize:14,fontWeight:900,color:"#fff"}}>{scheduleSheet.title}</span>
              </div>
            )}

            {/* DATE */}
            <div style={{...C.label,marginTop:16}}>DATE</div>
            <div style={{display:"flex",gap:8,alignItems:"center"}}>
              <button style={{...C.btnSm,padding:"11px 16px"}}
                onClick={()=>setScheduleSheet(s=>{ const d=new Date(s.dk+"T00:00:00"); d.setDate(d.getDate()-1); return {...s,dk:dateKey(d)}; })}>‹</button>
              <div style={{flex:1,textAlign:"center",fontSize:13,fontWeight:900,color:"#fff"}}>
                {(()=>{ const d=new Date(scheduleSheet.dk+"T00:00:00"); return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()].slice(0,3)} ${d.getDate()}`; })()}
                {scheduleSheet.dk===dateKey() && <span style={{color:T.accent}}> · Today</span>}
              </div>
              <button style={{...C.btnSm,padding:"11px 16px"}}
                onClick={()=>setScheduleSheet(s=>{ const d=new Date(s.dk+"T00:00:00"); d.setDate(d.getDate()+1); return {...s,dk:dateKey(d)}; })}>›</button>
            </div>

            {/* START TIME */}
            <div style={{...C.label,marginTop:16}}>START TIME: <span style={{color:"#fff"}}>{fmtTime(scheduleSheet.start)}</span></div>
            <TimeWheel value={scheduleSheet.start} onChange={(mins)=>setScheduleSheet(s=>({...s,start:mins}))}/>

            {/* DURATION */}
            <div style={{...C.label,marginTop:16}}>DURATION: <span style={{color:"#fff"}}>{durLabel(scheduleSheet.dur)}</span></div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:8}}>
              {[15,30,45,60,90,120].map(m=>(
                <button key={m} onClick={()=>setScheduleSheet(s=>({...s,dur:m}))}
                  style={{flex:"1 0 28%",padding:"10px 0",borderRadius:12,cursor:"pointer",fontFamily:FONT,fontWeight:900,fontSize:12,
                    border:scheduleSheet.dur===m?"2.5px solid #fff":"2px solid rgba(255,255,255,0.2)",
                    background:scheduleSheet.dur===m?"rgba(255,255,255,0.16)":"rgba(0,0,0,0.25)",color:"#fff"}}>{durLabel(m)}</button>
              ))}
            </div>
            <div style={{display:"flex",gap:8,alignItems:"center"}}>
              <button style={{...C.btnSm,flex:1,padding:"10px 0"}} onClick={()=>setScheduleSheet(s=>({...s,dur:Math.max(5,s.dur-5)}))}>−5m</button>
              <div style={{flex:1,textAlign:"center",fontSize:13,fontWeight:900,color:"#fff"}}>{fmtTime(scheduleSheet.start)} – {fmtTime(Math.min(1439,scheduleSheet.start+scheduleSheet.dur))}</div>
              <button style={{...C.btnSm,flex:1,padding:"10px 0"}} onClick={()=>setScheduleSheet(s=>({...s,dur:Math.min(720,s.dur+5)}))}>+5m</button>
            </div>

            <div style={{display:"flex",gap:8,marginTop:20}}>
              {scheduleSheet.id && (
                <button style={{...C.btnSm,flex:1,padding:"14px",color:BAD}}
                  onClick={()=>{ removeScheduleBlock(scheduleSheet.dk, scheduleSheet.id); setScheduleSheet(null); toast$("BLOCK REMOVED","#ef4444"); }}>DELETE</button>
              )}
              <button style={{...C.btnSm,flex:1,padding:"14px"}} onClick={()=>setScheduleSheet(null)}>CANCEL</button>
              <button style={{...C.btn,flex:1,padding:"14px"}}
                onClick={()=>{
                  const s=scheduleSheet;
                  if (s.source!=="task" && !s.title.trim()) { toast$("ADD A TITLE","#ffc46b"); return; }
                  saveScheduleBlock(s.dk, {
                    id:s.id, title:s.source==="task"?s.title:s.title.trim(), color:s.color,
                    start:s.start, dur:s.dur, source:s.source, refId:s.refId||null,
                  });
                  setPlanDate(s.dk);
                  setScheduleSheet(null);
                  toast$(s.id?"BLOCK UPDATED ✓":"ADDED TO CALENDAR ✓");
                }}>{scheduleSheet.id?"SAVE":"ADD"}</button>
            </div>
          </div>
        </div>
      )}

      {/* TAILED BEAST SHEET — where a beast is placed and its upkeep is set.
          It opens whether or not the beast has been earned: a locked one shows
          what streak it answers to and nothing else. */}
      {beastId && (()=>{
        const item = SHOP.find(it=>it.id===beastId);
        if (!item) return null;
        const have = (data.wallet.owned||[]).includes(item.id);
        const slot = petSlotOf(data.wallet, item.id);
        const keep = petKeepOf(data.wallet, item.id) || { on:false, need:1 };
        const need = Math.max(1, Math.min(PET_KEEP_MAX, keep.need || 1));
        const safe = thisMonthSharingan >= need;
        const earnedThisMonth = ((data.wallet.petEarned||{})[item.id]||"").slice(0,7)
          === monthKey(dayNow());
        return (
          <div style={C.modal} onClick={()=>setBeastId(null)}>
            <div style={{...C.sheet, animation:"slideUp .25s ease"}} onClick={e=>e.stopPropagation()}>
              <div style={{width:42,height:5,background:"rgba(255,255,255,0.3)",borderRadius:3,margin:"0 auto 16px"}}/>
              <div style={{display:"flex",alignItems:"center",gap:14,marginBottom:14}}>
                <div style={{width:72,height:72,flexShrink:0,borderRadius:BLOCK?0:18,
                  background:`${item.color}22`,border:`1px solid ${item.color}55`,
                  display:"flex",alignItems:"center",justifyContent:"center",
                  filter: have ? "none" : "grayscale(1) brightness(0.55)"}}>
                  <BeastChip art={item.art} color={item.color} size={54}/>
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:17,fontWeight:900,color:"#fff"}}>{item.name}</div>
                  <div style={{fontSize:10,fontWeight:900,letterSpacing:1,marginTop:3,
                    color: RARITY[item.rarity].color}}>{RARITY[item.rarity].label}</div>
                  <div style={{fontSize:10,color:DIM,fontWeight:700,marginTop:4}}>
                    {have ? (slot ? `Standing at ${slot[0]==="L"?"left":"right"} ${slot.slice(1)}`
                                  : "Earned \u00b7 not placed")
                          : `Locked \u00b7 hold a ${item.gate.streak}-day perfect streak`}
                  </div>
                </div>
              </div>

              {have ? (
                <>
                  <div style={{...C.label,marginBottom:7}}>WHERE HE STANDS</div>
                  <div style={{display:"flex",gap:8}}>
                    {[["L","LEFT"],["R","RIGHT"]].map(([side,label])=>(
                      <div key={side} style={{flex:1}}>
                        <div style={{fontSize:8.5,fontWeight:900,letterSpacing:1,color:FAINT,
                          textAlign:"center",marginBottom:5}}>{label}</div>
                        {[1,2,3,4,5].map(n=>{
                          const k = side + n;
                          const occupant = SHOP.find(it=>it.id===(data.wallet.petSlots||{})[k]);
                          const mine = slot === k;
                          return (
                            <button key={k} onClick={()=>placeBeast(item.id, mine ? null : k)}
                              style={{width:"100%",height:34,marginBottom:5,borderRadius:BLOCK?0:10,
                                cursor:"pointer",fontFamily:FONT,fontWeight:900,fontSize:10,
                                display:"flex",alignItems:"center",justifyContent:"center",gap:6,
                                border: mine ? `2px solid ${item.color}` : `1px solid ${LINE}`,
                                background: mine ? `${item.color}2e` : "rgba(0,0,0,0.3)",
                                color: mine ? "#fff" : occupant ? DIM : FAINT}}>
                              {occupant && !mine && (
                                <span style={{width:26,flexShrink:0,display:"flex",justifyContent:"center"}}>
                                  <BeastChip art={occupant.art} color={occupant.color} size={16}/>
                                </span>
                              )}
                              {mine ? "\u2713 HERE" : occupant ? "TAKEN" : `${side}${n}`}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                  <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginTop:2,lineHeight:1.45}}>
                    Tap a place to move him there, or tap his own to send him away.
                    A taken place swaps automatically.
                  </div>

                  {/* MONTHLY UPKEEP */}
                  <div style={{marginTop:14,borderRadius:BLOCK?0:15,padding:"12px 14px",
                    background: keep.on ? "rgba(232,51,58,0.14)" : "rgba(0,0,0,0.26)",
                    border:`1px solid ${keep.on ? BAD+"77" : LINE}`}}>
                    <div onClick={()=>setBeastKeep(item.id,{on:!keep.on})}
                      style={{display:"flex",alignItems:"center",gap:10,cursor:"pointer"}}>
                      <span style={{flex:1,minWidth:0}}>
                        <span style={{display:"block",fontSize:11.5,fontWeight:900,letterSpacing:0.6,
                          color: keep.on ? BAD : "#fff"}}>HE CAN LEAVE</span>
                        <span style={{display:"block",fontSize:9.5,color:DIM,fontWeight:700,marginTop:2,lineHeight:1.45}}>
                          {keep.on
                            ? `On the 1st he checks the month just gone. Fewer than ${need} Sharingan and he goes.`
                            : "Off \u2014 once he answers, he stays."}
                        </span>
                      </span>
                      <span style={{width:42,height:24,borderRadius:12,flexShrink:0,position:"relative",
                        background: keep.on ? BAD : "rgba(255,255,255,0.16)",transition:"background .2s"}}>
                        <span style={{position:"absolute",top:3,left: keep.on ? 21 : 3,width:18,height:18,
                          borderRadius:"50%",background:"#fff",transition:"left .2s",
                          boxShadow:"0 2px 6px rgba(0,0,0,0.4)"}}/>
                      </span>
                    </div>
                    {keep.on && (
                      <>
                        <div style={{...C.label,marginTop:11,marginBottom:6}}>
                          SHARINGAN NEEDED <span style={{color:"#fff"}}>{need}</span> A MONTH
                        </div>
                        <div style={{display:"grid",gridTemplateColumns:"repeat(8,1fr)",gap:4}}>
                          {Array.from({length:PET_KEEP_MAX},(_,i)=>i+1).map(n=>(
                            <button key={n} onClick={()=>setBeastKeep(item.id,{need:n})}
                              style={{height:25,borderRadius:7,padding:0,fontFamily:FONT,
                                fontWeight:900,fontSize:9.5,cursor:"pointer",
                                border: need===n ? `2px solid ${BAD}` : `1px solid ${LINE}`,
                                background: need===n ? BAD+"33" : "rgba(0,0,0,0.3)",
                                color: need===n ? "#ff8a7a" : "#fff"}}>{n}</button>
                          ))}
                        </div>
                        <div style={{marginTop:9,fontSize:10,fontWeight:800,lineHeight:1.5}}>
                          <div style={{color: safe ? GOOD : BAD}}>
                            This month so far: {thisMonthSharingan} Sharingan · {safe
                              ? "he is safe"
                              : `${need - thisMonthSharingan} more needed`}
                          </div>
                          <div style={{color:FAINT,fontWeight:700,marginTop:2}}>
                            {earnedThisMonth
                              ? "He answered this month, so his first reckoning is the 1st after next."
                              : `Judged in ${monthDaysLeft} day${monthDaysLeft===1?"":"s"}, on the 1st. Last month: ${lastMonthSharingan}.`}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div style={{...C.glass,textAlign:"center",padding:"18px 14px"}}>
                  <div style={{fontSize:13,fontWeight:900,color:"#fff"}}>
                    {item.gate.streak}-DAY PERFECT STREAK
                  </div>
                  <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginTop:5,lineHeight:1.5}}>
                    Clear every scheduled mission {item.gate.streak} day{item.gate.streak>1?"s":""} running
                    and he answers. Best run so far: {perfectStreak}.
                  </div>
                  {perfectStreak >= item.gate.streak && (
                    <button style={{...C.btn,width:"100%",padding:"13px",marginTop:12}}
                      onClick={()=>buyItem(item)}>CALL HIM</button>
                  )}
                </div>
              )}
              <button style={{...C.btn,width:"100%",padding:"13px",marginTop:14}}
                onClick={()=>setBeastId(null)}>DONE</button>
            </div>
          </div>
        );
      })()}

      {/* TASK DETAIL SHEET */}
      {detailTask && (
        <div style={C.modal} onClick={()=>setDetailTaskId(null)}>
          <div style={{...C.sheet, animation:"slideUp .25s ease"}} onClick={e=>e.stopPropagation()}>
            <div style={{width:42,height:5,background:"rgba(255,255,255,0.3)",borderRadius:3,margin:"0 auto 16px"}}/>
            <div style={{display:"flex",alignItems:"center",gap:16,marginBottom:14}}>
              <HoldRing color={detailColor} checkColor="#fff" trackColor="rgba(255,255,255,0.25)" size={76}
                reps={getReps(detailTask,today)} target={detailTask.targetReps||1}
                icon={iconFor(detailTask, detailCat)}
                signs={signsForRank(detailTask.importance, S.handSigns)} taskId={detailTask.id}
                onComplete={(x,y)=>{ addRep(detailTask.id, today); celebrate(x, y, detailColor, S.showXP?`+${xpInt(taskGainOn(detailTask, today)/(detailTask.targetReps||1))}`:"✦ NICE", detailTask.id); }}
                onShortTap={()=>toast$("HOLD TO COMPLETE")}/>
              <div style={{flex:1}}>
                <div style={{display:"flex",alignItems:"center",gap:7}}>
                  <div style={{fontSize:19,color:"#fff",fontWeight:900,minWidth:0}}>{detailTask.name}</div>
                  {isCursed(detailTask) && (
                    <svg width="17" height="17" viewBox="0 0 17 17" style={{flexShrink:0}}>
                      {curseMarkEls(8.5,8.5,8,1)}</svg>
                  )}
                </div>
                {/* Moved off the mission card to here. This is where you come
                    to look at a mission rather than tick it, so this is where
                    the week belongs. */}
                {!isWeekly(detailTask) && (
                  <div style={{marginTop:8}}>
                    <WeekPills task={detailTask} cardColor={detailColor} tinted={true}/>
                  </div>
                )}
                <div style={{fontSize:11.5,color:DIM,marginTop:4,fontWeight:700}}>
                  {detailCat?.icon} {detailCat?.name} · {diffLabel(detailTask.importance??5)}
                  {` · +${xpInt(taskGainOn(detailTask, today))} / −${xpInt(taskDecayOn(detailTask, today))} XP`}
                </div>
                {isCursed(detailTask) && (
                  <div style={{fontSize:9.5,color:CURSE_COLOR,fontWeight:800,marginTop:3}}>
                    CURSE MARK &middot; {CURSE_MULT}&times; XP LOST IF MISSED
                  </div>
                )}
                <div style={{display:"flex",gap:18,marginTop:10}}>
                  {isWeekly(detailTask) ? (
                    <>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:17,color:"#ffc46b",fontWeight:900}}>🔥{weeklyStreak(detailTask)}w</div>
                        <div style={{fontSize:8,color:FAINT,fontWeight:800}}>WK STREAK</div>
                      </div>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:17,color:detailColor,fontWeight:900}}>{weeklyDone(detailTask,today)}/{weeklyTargetOf(detailTask)}</div>
                        <div style={{fontSize:8,color:FAINT,fontWeight:800}}>THIS WEEK</div>
                      </div>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:17,color:"#fff",fontWeight:900}}>{Math.round(weeklyFrac(detailTask,today)*100)}%</div>
                        <div style={{fontSize:8,color:FAINT,fontWeight:800}}>COMPLETE</div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:17,color:"#ffc46b",fontWeight:900}}>🔥{getStreak(detailTask)}</div>
                        <div style={{fontSize:8,color:FAINT,fontWeight:800}}>STREAK</div>
                      </div>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:17,color:detailColor,fontWeight:900}}>{totalCompletions(detailTask)}</div>
                        <div style={{fontSize:8,color:FAINT,fontWeight:800}}>TOTAL</div>
                      </div>
                      <div style={{textAlign:"center"}}>
                        <div style={{fontSize:17,color:"#fff",fontWeight:900}}>LV {questLevel(detailTask)}</div>
                        <div style={{fontSize:8,color:FAINT,fontWeight:800}}>MISSION</div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
            <div style={{fontSize:9,color:FAINT,fontWeight:800,textAlign:"center",marginBottom:14}}>
              {isWeekly(detailTask)
                ? "HOLD THE RING TO LOG ONE FOR TODAY · EDIT ANY DAY BELOW"
                : "HOLD THE RING TO COMPLETE · TAP A PAST DAY BELOW TO LOG IT"}
            </div>
            {dStats && (
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginBottom:12}}>
                <div style={{background:"rgba(0,0,0,0.25)",borderRadius:16,padding:"11px 8px",textAlign:"center"}}>
                  <div style={{fontSize:21,fontWeight:900,color:dStats.rate>=80?GOOD:dStats.rate>=50?"#ffc46b":BAD}}>{dStats.rate}%</div>
                  <div style={{fontSize:8,color:FAINT,fontWeight:800,marginTop:2}}>COMPLETION RATE</div>
                </div>
                <div style={{background:"rgba(0,0,0,0.25)",borderRadius:16,padding:"11px 8px",textAlign:"center"}}>
                  <div style={{fontSize:21,fontWeight:900,color:"#fff"}}>{dStats.done}<span style={{fontSize:12,color:FAINT}}>/{dStats.expected}</span></div>
                  <div style={{fontSize:8,color:FAINT,fontWeight:800,marginTop:2}}>{dStats.weekly?"WEEKS MET":"DONE / EXPECTED"}</div>
                </div>
                <div style={{background:"rgba(0,0,0,0.25)",borderRadius:16,padding:"11px 8px",textAlign:"center"}}>
                  <div style={{fontSize:13,fontWeight:900,color:"#fff",marginTop:4}}>{dStats.start.slice(5).replace("-","/")}</div>
                  <div style={{fontSize:8,color:FAINT,fontWeight:800,marginTop:5}}>ACTIVE SINCE</div>
                </div>
              </div>
            )}
            {isWeekly(detailTask) ? (
              <>
                {/* WEEKLY PER-DAY EDITOR */}
                <div style={{background:"rgba(0,0,0,0.22)",borderRadius:20,padding:"14px 15px",marginBottom:12}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                    <button onClick={()=>setWkEditCursor(c=>{ const d=new Date(c+"T00:00:00"); d.setDate(d.getDate()-7); return dateKey(d); })}
                      style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:10,color:"#fff",padding:"6px 13px",cursor:"pointer",fontSize:14,fontWeight:800}}>‹</button>
                    <div style={{textAlign:"center"}}>
                      <div style={{fontSize:12.5,fontWeight:900,color:"#fff"}}>
                        {(()=>{ const wk=weekKeysFor(wkEditCursor); const a=new Date(wk[0]+"T00:00:00"), b=new Date(wk[6]+"T00:00:00");
                          return `${MONTHS[a.getMonth()].slice(0,3)} ${a.getDate()} – ${MONTHS[b.getMonth()].slice(0,3)} ${b.getDate()}`; })()}
                      </div>
                      <div style={{fontSize:9,color:FAINT,fontWeight:800,marginTop:2}}>
                        {weeklyDone(detailTask, wkEditCursor)}/{weeklyTargetOf(detailTask)} this week
                      </div>
                    </div>
                    <button onClick={()=>setWkEditCursor(c=>{ const d=new Date(c+"T00:00:00"); d.setDate(d.getDate()+7); return dateKey(d); })}
                      style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:10,color:"#fff",padding:"6px 13px",cursor:"pointer",fontSize:14,fontWeight:800}}>›</button>
                  </div>
                  <div style={{display:"flex",gap:5}}>
                    {weekKeysFor(wkEditCursor).map(dk=>{
                      const d=new Date(dk+"T00:00:00");
                      const reps=getReps(detailTask,dk);
                      const isT=dk===today;
                      const future=dk>today;
                      return (
                        <div key={dk} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:4}}>
                          <div style={{fontSize:8.5,fontWeight:800,color:isT?"#fff":FAINT}}>{DAYS[d.getDay()].slice(0,2).toUpperCase()}</div>
                          <div style={{fontSize:8.5,fontWeight:700,color:FAINT}}>{d.getDate()}</div>
                          <div style={{width:"100%",borderRadius:10,padding:"6px 0",textAlign:"center",
                            background: reps>0 ? detailColor : "rgba(255,255,255,0.06)",
                            border: isT?"1.5px solid #fff":`1px solid ${LINE}`,
                            fontSize:14,fontWeight:900,color:"#fff",opacity:future?0.5:1}}>{reps}</div>
                          <div style={{display:"flex",flexDirection:"column",gap:3,width:"100%"}}>
                            <button onClick={()=>weeklyAdjustDay(detailTask.id, dk, +1)} disabled={future}
                              style={{background:future?"rgba(255,255,255,0.04)":"rgba(255,255,255,0.14)",border:"none",borderRadius:7,color:"#fff",cursor:future?"default":"pointer",fontSize:11,fontWeight:900,padding:"2px 0"}}>＋</button>
                            <button onClick={()=>weeklyAdjustDay(detailTask.id, dk, -1)} disabled={reps===0}
                              style={{background:reps===0?"rgba(255,255,255,0.04)":"rgba(255,255,255,0.14)",border:"none",borderRadius:7,color:reps===0?"rgba(255,255,255,0.3)":"#fff",cursor:reps===0?"default":"pointer",fontSize:11,fontWeight:900,padding:"2px 0"}}>－</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div style={{fontSize:9,color:FAINT,fontWeight:700,textAlign:"center",marginTop:10}}>
                    TAP ＋ / － ON ANY DAY · USE ‹ › TO FIX PAST WEEKS
                  </div>
                </div>
                <div style={{display:"flex",gap:8}}>
                  {getReps(detailTask,today)>0 && (
                    <button style={{...C.btnSm,flex:1,padding:"13px",color:BAD}}
                      onClick={()=>clearDay(detailTask.id, today)}>↺ CLEAR</button>
                  )}
                  <button style={{...C.btnSm,flex:1,padding:"13px"}}
                    onClick={()=>{ setEditTask({...detailTask}); setDetailTaskId(null); setView("editTask"); }}>✎ EDIT</button>
                  <button style={{...C.btnSm,flex:1,padding:"13px",color:"#ffc46b"}}
                    onClick={()=>setConfirmBox({type:"questReset",id:detailTask.id,name:detailTask.name})}>↺ RESET</button>
                  <button style={{...C.btn,flex:1,padding:"13px"}} onClick={()=>setDetailTaskId(null)}>DONE</button>
                </div>
              </>
            ) : (
              <>
            <div style={{background:"rgba(0,0,0,0.22)",borderRadius:20,padding:"14px 15px",marginBottom:12}}>
              <MonthCalendar task={detailTask} color={detailColor}
                viewYear={calCursor.y} viewMonth={calCursor.m}
                onPrev={()=>setCalCursor(c=>c.m===0?{y:c.y-1,m:11}:{y:c.y,m:c.m-1})}
                onNext={()=>setCalCursor(c=>c.m===11?{y:c.y+1,m:0}:{y:c.y,m:c.m+1})}
                onToggleDay={(dk)=>toggleDay(detailTask.id, dk)}/>
            </div>
            {(()=>{
              const oRank  = dayRanks[detailTask.id] || 0;
              const listed = dayOrderIds(data, today).indexOf(detailTask.id) >= 0;
              // One past the end of the open missions is the furthest a number
              // can actually mean anything. Beyond that it would just land last
              // anyway, so those buttons are shown dim and inert rather than
              // quietly doing something else.
              const reach = Math.min(ORDER_MAX, orderedNow.length + (oRank > 0 ? 0 : 1));
              // Green when this IS the one to do next, gold when it is in the
              // queue behind it — the same two colours as the order list.
              const oc = oRank === 1 ? ORDER_FIRST : PRI;
              return (
                <>
                <div style={{marginBottom:10,
                  background: oRank>0 ? `${oc}1f` : "rgba(0,0,0,0.25)",
                  border:`1.5px solid ${oRank>0 ? oc+"88" : LINE}`,borderRadius:15,padding:"12px 14px"}}>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <span style={{fontSize:17,color:oRank>0?oc:"#fff",fontWeight:900,
                      width:17,textAlign:"center",lineHeight:1}}>{oRank>0?oRank:"①"}</span>
                    <span style={{flex:1,minWidth:0}}>
                      <span style={{display:"block",fontSize:12.5,fontWeight:900,color:oRank>0?oc:"#fff"}}>
                        {oRank===1 ? "#1 · DO THIS FIRST"
                          : oRank>0 ? `#${oRank} IN TODAY'S ORDER`
                          : listed ? "CLEARED \u00b7 SLOT HELD FOR TODAY" : "ORDER THIS MISSION"}
                      </span>
                      <span style={{display:"block",fontSize:9.5,color:DIM,fontWeight:700,marginTop:1,lineHeight:1.4}}>
                        Today only. Clear one and the rest move up a place. Gone by morning.
                      </span>
                    </span>
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(10,1fr)",gap:4,marginTop:10}}>
                    {Array.from({length:ORDER_MAX},(_,i)=>i+1).map(n=>{
                      const live = n <= reach, on = oRank === n;
                      return (
                        <button key={n} disabled={!live}
                          onClick={()=>setOrderSlot(detailTask.id, n)}
                          style={{height:28,borderRadius:8,padding:0,fontFamily:FONT,
                            fontWeight:900,fontSize:10.5,cursor:live?"pointer":"default",
                            border: on ? `2px solid ${oc}` : `1px solid ${LINE}`,
                            background: on ? `${oc}33` : "rgba(0,0,0,0.3)",
                            color: on ? oc : live ? "#fff" : "rgba(255,255,255,0.16)"}}>{n}</button>
                      );
                    })}
                  </div>
                  {listed && (
                    <button onClick={()=>setOrderSlot(detailTask.id, 0)}
                      style={{...C.btnSm,width:"100%",marginTop:8,padding:"9px",color:"#ffc46b"}}>
                      ✕ TAKE OUT OF TODAY&rsquo;S ORDER
                    </button>
                  )}
                </div>
                </>
              );
            })()}
            {(()=>{
              const held = freezeDaysFor(detailTask);
              return (
                <div style={{marginBottom:10,background:held?"rgba(127,212,255,0.12)":"rgba(0,0,0,0.25)",
                  border:`1.5px solid ${held?"rgba(127,212,255,0.5)":LINE}`,borderRadius:15,padding:"12px 14px"}}>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <span style={{fontSize:17}}>❄</span>
                    <span style={{flex:1,minWidth:0}}>
                      <span style={{display:"block",fontSize:12.5,fontWeight:900,color:held?"#7fd4ff":"#fff"}}>
                        {held ? `FROZEN · ${held} DAY${held>1?"S":""} LEFT` : "FREEZE THIS MISSION"}
                      </span>
                      <span style={{display:"block",fontSize:9.5,color:DIM,fontWeight:700,marginTop:1,lineHeight:1.4}}>
                        Still here, still loggable — missing it just costs nothing.
                      </span>
                    </span>
                  </div>
                  <div style={{display:"flex",gap:6,marginTop:10}}>
                    {[0,1,2,3,4,5,6,7].map(n=>(
                      <button key={n} onClick={()=>freezeQuest(detailTask.id, n)}
                        style={{flex:1,height:32,borderRadius:10,cursor:"pointer",fontFamily:FONT,
                          fontWeight:900,fontSize:11,padding:0,
                          border: held===n ? "2px solid #7fd4ff" : `1px solid ${LINE}`,
                          background: held===n ? "rgba(127,212,255,0.22)" : "rgba(0,0,0,0.3)",
                          color: n===0 ? DIM : "#fff"}}>{n===0?"OFF":n}</button>
                    ))}
                  </div>
                </div>
              );
            })()}
            <div style={{display:"flex",gap:8}}>
              {getReps(detailTask,today)>0 && (
                <button style={{...C.btnSm,flex:1,padding:"13px",color:BAD}}
                  onClick={()=>clearDay(detailTask.id, today)}>↺ CLEAR</button>
              )}
              <button style={{...C.btnSm,flex:1,padding:"13px"}}
                onClick={()=>{ setEditTask({...detailTask}); setDetailTaskId(null); setView("editTask"); }}>✎ EDIT</button>
              <button style={{...C.btnSm,flex:1,padding:"13px",color:"#ffc46b"}}
                onClick={()=>setConfirmBox({type:"questReset",id:detailTask.id,name:detailTask.name})}>↺ RESET</button>
              <button style={{...C.btn,flex:1,padding:"13px"}} onClick={()=>setDetailTaskId(null)}>DONE</button>
            </div>
              </>
            )}
          </div>
        </div>
      )}

      <div style={{position:"relative",zIndex:1}}>
        {/* ══ HEADER ══ */}
        {/* The village is meant to be the screen, so on it the title bar steps
            aside along with everything else — the only furniture left is the
            hotbar. Every other page keeps its header. */}
        {!(view==="dashboard" && S.questLayout==="village") && (
        <div style={C.header}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <div>
              <div style={{fontSize:18,fontWeight:900,color:"#fff",textShadow:"0 2px 10px rgba(0,0,0,0.4)"}}>Life RPG</div>
              <div style={{fontSize:10,color:DIM,fontWeight:800}}>{dateLabel}</div>
            </div>
            <div style={{display:"flex",alignItems:"center",gap:10,background:GLASS,backdropFilter:"blur(14px)",WebkitBackdropFilter:"blur(14px)",borderRadius:20,padding:"6px 12px",border:`1px solid ${LINE}`}}>
              {/* Essentials only. Counting the small stuff here is exactly
                  what made a half-finished day read as nearly done. */}
              <div style={{fontSize:13,fontWeight:900,color:allDone?GOOD:"#fff"}}>{todayDone}<span style={{color:FAINT}}>/{todayScored.length}</span></div>
              <div style={{position:"relative",width:26,height:26}}>
                <svg width="26" height="26">
                  <circle cx="13" cy="13" r="10" fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="3.5"/>
                  <circle cx="13" cy="13" r="10" fill="none" stroke={allDone?GOOD:"#fff"} strokeWidth="3.5" strokeLinecap="round"
                    strokeDasharray={2*Math.PI*10}
                    strokeDashoffset={2*Math.PI*10*(1-(todayScored.length?todayDone/todayScored.length:0))}
                    transform="rotate(-90 13 13)" style={{transition:"stroke-dashoffset .4s ease"}}/>
                </svg>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* ══ DASHBOARD ══ */}
        {/* The village is not a panel on the home page — it IS the home page.
            Everything the old dashboard stacked above and below it (the hero
            scene, the XP block, trials, the rival strip, the running order,
            downtime, also tracking, this week, the stat chart) is gone from
            here, because a field with six cards bolted under it is not a place
            you walk around. None of it is lost: each has its own tab. */}
        {view==="dashboard" && S.questLayout !== "village" && (
          <div>
            {/* HERO SCENE — character in the landscape */}
            <div style={{position:"relative",height:252,overflow:"hidden",marginBottom:4}}>
              <Scene T={T} height={252}/>
              <div style={{position:"absolute",top:6,left:0,right:0,textAlign:"center"}}>
                <div style={{display:"inline-flex",alignItems:"center",gap:7,background:GLASS,backdropFilter:"blur(12px)",WebkitBackdropFilter:"blur(12px)",border:`1px solid ${LINE}`,borderRadius:20,padding:"5px 14px"}}>
                  <span style={{fontSize:11,fontWeight:900,color:T.accent}}>LV {level.lvl}</span>
                  <span style={{fontSize:11,fontWeight:800,color:"#fff"}}>{getTitle(data, level.lvl)}</span>
                </div>
              </div>
              {/* DAILY BADGE RACK — floats beside the character, tap for the full record */}
              <div onClick={()=>setView("record")}
                style={{position:"absolute",left:10,bottom:46,display:"flex",flexDirection:"column-reverse",
                  gap:5,alignItems:"center",cursor:"pointer"}}>
                <div style={{fontSize:8.5,fontWeight:900,letterSpacing:0.8,marginTop:1,
                  color: todayPct==null ? FAINT : todayTier>0 ? BADGE_TIERS[todayTier-1].light : "rgba(255,255,255,0.6)",
                  textShadow:"0 1px 6px rgba(0,0,0,0.7)",
                  ...(BLOCK ? {background:"rgba(10,16,10,0.85)",padding:"2px 6px",width:36,
                    boxSizing:"border-box",textAlign:"center"} : {})}}>
                  {todayPct==null ? "REST" : `${todayPct}%`}
                </div>
                {BADGE_TIERS.map(bt=>{
                  const got = todayPct!=null && todayPct>=bt.need;
                  const art = <DayBadge tier={bt.t} size={BLOCK?26:30} earned={got} pulse/>;
                  if (!BLOCK) return <div key={bt.t}>{art}</div>;
                  return (
                    <div key={bt.t} style={{width:36,height:36,display:"flex",alignItems:"center",
                      justifyContent:"center",...plate(got, bt.light)}}>{art}</div>
                  );
                })}
              </div>
              <div style={{position:"absolute",bottom:6,left:"50%",transform:"translateX(-50%)"}}>
                {myForm.aura && (
                  <div style={{position:"absolute",left:"50%",top:"52%",transform:"translate(-50%,-50%)",
                    width:160,height:160,borderRadius:"50%",pointerEvents:"none",
                    background:`radial-gradient(circle, ${myForm.aura}5e 0%, ${myForm.aura}22 42%, transparent 70%)`,
                    animation:"forgeGlow 2.4s ease-in-out infinite"}}/>
                )}
                {/* key changes on every completion, which restarts the
                    animation — without it React keeps the element and the
                    second check of the day does nothing. */}
                <div key={charReact} style={{animation: charReact ? "charHit .55s cubic-bezier(.2,1.6,.4,1)" : undefined}}>
                  <PixelCharacter level={wornLvl} character={cz} scale={4.6} idle cosmetics={cosmetics} pet={null}/>
                </div>
              </div>
              {/* THE BEASTS — drawn here, in the scene, rather than inside the
                  character sprite. That is what keeps him dead centre on the
                  background while they stand beside him. Five places down each
                  side, clear of the badge rack on the left and the rival's
                  score on the right. */}
              {placedBeasts.map(({slot,item})=>{
                const i = parseInt(slot.slice(1)) - 1;      // 0 is nearest him
                const left = slot[0] === "L";
                // Measured out from the middle, not from the screen edge, so
                // the line stays centred on him at any phone width. 48 clears
                // his shoulders; five 26s then reach 178 out, which still fits
                // inside the narrowest phone this runs on.
                // 26px each where there is room, and smaller rather than off
                // the edge where there is not — a 320px phone has only 160 a
                // side to give, and five of them plus his shoulders must fit.
                const BW = "min(26px, (50vw - 54px) / 5)";
                const out = left
                  ? `translateX(calc(-1 * (46px + ${BW} * ${i+1})))`
                  : `translateX(calc(46px + ${BW} * ${i})) scaleX(-1)`;
                return (
                  <div key={slot} onClick={()=>setBeastId(item.id)}
                    style={{position:"absolute", bottom:8, left:"50%",
                      width:BW, height:BW, cursor:"pointer",
                      filter:`drop-shadow(0 0 7px ${item.color}66)`,
                      transform: out}}>
                    <BeastChip art={item.art} color={item.color} size={26} fill/>
                  </div>
                );
              })}
              <div onClick={()=>setView("boss")}
                style={{position:"absolute",right:10,bottom:46,textAlign:"right",cursor:"pointer"}}>
                <div style={{fontSize:8,fontWeight:900,letterSpacing:1.2,color:FAINT,
                  textShadow:"0 1px 6px rgba(0,0,0,0.8)"}}>VS KAEDO</div>
                <div style={{fontSize:19,fontWeight:900,lineHeight:1.05,
                  color: myForm.aura || "#fff", textShadow:`0 0 14px ${myForm.aura||"#000"}aa, 0 1px 6px rgba(0,0,0,0.9)`}}>
                  {playerPow.toLocaleString()}
                </div>
                <div style={{fontSize:8,fontWeight:900,letterSpacing:1,color:gap>0?"#ff8a7a":GOOD,
                  textShadow:"0 1px 6px rgba(0,0,0,0.8)"}}>{gap>0 ? `${gap.toLocaleString()} BEHIND` : "AHEAD"}</div>
              </div>
            </div>

            <div style={{padding:"0 16px"}}>
              {/* LEVEL PROGRESS */}
              <div ref={xpBarRef} style={{...C.glass,padding:"10px 14px",marginBottom:10,
                animation: charReact ? "barHit .5s ease-out" : undefined}}>
                <div style={{height:8,background:"rgba(0,0,0,0.3)",borderRadius:5,overflow:"hidden"}}>
                  <div style={{height:"100%",width:`${lvlProgress}%`,
                    background: inReserve
                      ? `linear-gradient(90deg,${T.accent},#ffd873)`
                      : "linear-gradient(90deg,rgba(255,255,255,0.75),#ffffff)",
                    borderRadius:6,boxShadow:`0 0 12px ${inReserve?T.accent:"rgba(255,255,255,0.6)"}`,
                    transition:"width .6s ease"}}/>
                </div>
                <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:DIM,marginTop:6,fontWeight:800}}>
                  <span>{xpInt(xpNow)} XP</span>
                  {inReserve
                    ? <span style={{color:T.accent}}>RESERVE &middot; {xpInt(rankBuffer)} BANKED</span>
                    : <span style={{color:"#fff"}}>
                        {Math.max(0, xpInt(level.ratingForNext - xpNow))} XP to{" "}
                        {level.lvl === TOP_RANK ? "RESERVE" : getTitle(data, level.lvl+1)}
                      </span>}
                  <span>{xpInt(level.ratingForNext)}</span>
                </div>
                {/* The number the top of the ladder never showed: how much can
                    be lost before the rank goes. */}
                <div style={{fontSize:9.5,fontWeight:800,marginTop:5,
                  color: rankBuffer <= 0 ? BAD : rankBuffer < 40 ? "#ffc46b" : FAINT}}>
                  {rankBuffer > 0
                    ? `${xpInt(rankBuffer)} XP of room before you drop a rank`
                    : "On the line \u2014 a missed day costs the rank"}
                </div>
              </div>

              {/* The order the page is read in is the order the day is lived in:
                  the character, then what you are doing about it, then the
                  planning and the spending. Missions used to sit behind six
                  blocks of context, so the one thing you do ten times a day
                  was the one thing below the fold. */}
              {/* TODAY'S MISSIONS */}
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",margin:"6px 2px 11px"}}>
                <div style={C.sectionTitle}>Today's Missions</div>
                <div style={{fontSize:11,color:DIM,fontWeight:800}}>{todayDone} of {todayScored.length}</div>
              </div>
              {/* TRIALS + RIVAL, as one strip. These were two full cards stacked
                  between the heading and the first mission — about 200px of
                  standing before you could touch anything. Neither is something
                  you act on from here; both are a number you glance at and a tap
                  through to the real page. So: one row, two halves, a number
                  each. Nothing was removed, only folded. */}
              {(()=>{
                const trials = dailyTrialsFor(data, today);
                const t0 = trials[0];
                const claims = (data.challengeClaims||{})[today] || {};
                const haveTrials = !!t0;
                const p0 = haveTrials ? trialProgress(t0) : 0;
                const claimed = haveTrials && !!claims[t0.id];
                const openN = trials.filter(t=>!claims[t.id]).length;
                const pct = haveTrials ? Math.min(100,(p0/t0.need)*100) : 0;
                const comboHot = data.combo
                  && (Date.now()-(data.combo.lastAt||0))<=COMBO_WINDOW_MS
                  && (data.combo.count||0)>=1;
                const haveRival = S.bossEnabled !== false;
                const caught = haveRival && playerPow >= rivalPow;
                const aur = ["#7a3fd6","#9a3fd6","#c23fa8","#e0432f","#ffb020"][stage];
                if (!haveTrials && !haveRival) return null;

                const half = (opts) => (
                  <div onClick={opts.onClick} style={{flex:1,minWidth:0,cursor:"pointer",
                    position:"relative",overflow:"hidden",
                    background:"rgba(255,255,255,0.03)",
                    borderRadius:BLOCK?0:12,
                    border:`1px solid ${opts.edge}`,
                    padding:"8px 10px 9px",
                    ...(opts.pulse?{animation:"glowPulse 1.6s ease-in-out infinite"}:{})}}>
                    <div style={{display:"flex",alignItems:"center",gap:7}}>
                      <span style={{fontSize:14,lineHeight:1,flexShrink:0}}>{opts.icon}</span>
                      <span style={{flex:1,minWidth:0,fontSize:8.5,fontWeight:900,
                        letterSpacing:1.1,color:opts.tint,whiteSpace:"nowrap",
                        overflow:"hidden",textOverflow:"ellipsis"}}>{opts.kicker}</span>
                      <span style={{fontSize:12.5,fontWeight:900,color:"#fff",
                        whiteSpace:"nowrap",flexShrink:0}}>{opts.value}</span>
                    </div>
                    <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:3,
                      whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                      {opts.sub}
                    </div>
                    {opts.pct != null && (
                      <div style={{position:"absolute",left:0,right:0,bottom:0,height:2.5,
                        background:"rgba(0,0,0,0.35)"}}>
                        <div style={{height:"100%",width:`${opts.pct}%`,
                          background:opts.tint,transition:"width .4s"}}/>
                      </div>
                    )}
                  </div>
                );

                return (
                  <div style={{display:"flex",gap:8,marginBottom:11,alignItems:"stretch"}}>
                    {haveTrials && half({
                      onClick: ()=>setTrialsOpen(true),
                      edge: claimed ? LINE : `${T.accent}55`,
                      icon: claimed ? "\u{1F3C5}" : (comboHot ? "\u{1F525}" : "\u{1F3AF}"),
                      tint: comboHot ? "#ff9a4e" : T.accent,
                      kicker: comboHot ? "MOMENTUM" : `TRIALS \u00b7 ${openN} OPEN`,
                      value: `${Math.min(p0,t0.need)}/${t0.need}`,
                      sub: t0.label,
                      pct,
                    })}
                    {haveRival && half({
                      onClick: ()=>setView("boss"),
                      edge: `${caught?T.accent:aur}55`,
                      icon: caught ? "\u2694\ufe0f" : "\u{1F464}",
                      tint: caught ? T.accent : aur,
                      kicker: caught ? "FIGHT HIM" : RIVAL_NAME.toUpperCase(),
                      value: caught ? "\u203a" : `+${gap.toLocaleString()}`,
                      sub: caught ? "he's waiting at the gate"
                                  : `you're at ${playerPow.toLocaleString()}`,
                      pulse: caught,
                    })}
                  </div>
                );
              })()}
              {spinsAvail > 0 && (
                <div onClick={openSpin} style={{
                  background:`linear-gradient(135deg,${shade(T.accent,-40)},${T.accent},${T.sun})`,borderRadius:20,padding:"14px 16px",marginBottom:11,
                  cursor:"pointer",display:"flex",alignItems:"center",gap:12,boxShadow:`0 8px 26px ${T.accent}55`,
                  animation:"glowPulse 1.8s ease-in-out infinite"}}>
                  <div style={{fontSize:30}}>🎰</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:15,fontWeight:900,color:"#fff"}}>{spinsAvail} SPIN{spinsAvail>1?"S":""} READY!</div>
                    <div style={{fontSize:10.5,fontWeight:700,color:"rgba(255,255,255,0.9)"}}>&nbsp;</div>
                  </div>
                  <div style={{fontSize:20,color:"#fff"}}>›</div>
                </div>
              )}
              {canClaimPerfect && (
                <div onClick={claimPerfectDay} style={{
                  background:"linear-gradient(135deg,#f59e0b,#fcd34d)",borderRadius:20,padding:"14px 16px",marginBottom:11,
                  cursor:"pointer",display:"flex",alignItems:"center",gap:12,boxShadow:"0 8px 26px rgba(245,158,11,0.5)",
                  animation:"glowPulse 1.4s ease-in-out infinite"}}>
                  <div style={{fontSize:30}}>🏆</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:15,fontWeight:900,color:"#3a2200"}}>PERFECT DAY!</div>
                    <div style={{fontSize:10.5,fontWeight:800,color:"#5a3600"}}>Claim your +{xpInt(PERFECT_DAY_XP)} XP bonus</div>
                  </div>
                  <div style={{fontSize:20,color:"#3a2200"}}>›</div>
                </div>
              )}
              {allDone && (
                <div style={{...C.glass,textAlign:"center",border:`1.5px solid ${GOOD}66`}}>
                  <div style={{fontSize:15,fontWeight:900,color:GOOD}}>✦ SUMMIT REACHED ✦</div>
                  <div style={{fontSize:11.5,color:DIM,marginTop:4,fontWeight:600}}>Every mission complete. The realm rests easy tonight.</div>
                </div>
              )}
              {todayTasks.length===0 && (
                <div style={{...C.glass,textAlign:"center",color:DIM,fontSize:13,fontWeight:600}}>No missions scheduled today.</div>
              )}
              {/* THE VILLAGE. Every mission is a building; its level is the streak
                  and its condition is how lately you kept it up. Tapping one
                  completes that mission, so this is a way to log, not a trophy
                  cabinet you visit. */}
              {["scrolls","path","focus"].includes(S.questLayout) ? (()=>{
                const { shown, ids, prio, open, isDone } = homeList;
                if (!shown.length) return null;
                const tint = (t)=> t.color || (data.categories.find(c=>c.id===t.catId)||{}).color || T.accent;
                const fire = (t)=>(x,y)=>{ addRep(t.id, today);
                  celebrate(x, y, tint(t), S.showXP ? `+${xpInt(taskGainOn(t, today)/(t.targetReps||1))}` : "\u2726 NICE", t.id); };

                // ── SCROLLS ─────────────────────────────────────────────────
                // A sealed mission scroll. The wax seal carries the rank, big,
                // at the top — so the thing that decides what a mission is
                // worth is the first thing on it rather than a 10px chip in a
                // corner. The paper is notched top and bottom so it reads as a
                // scroll rather than another rounded rectangle.
                if (S.questLayout === "scrolls") return (
                  <div style={{padding:"2px 0 10px"}}>
                    {shown.map(t=>{
                      const cat = data.categories.find(c=>c.id===t.catId);
                      const W = rankWeight(t);
                      const done = isDone(t);
                      const must = prio.has(t.id);
                      const reps = getReps(t, today), target = t.targetReps||1;
                      return (
                        <div key={t.id} data-qrow="1"
                          onClick={()=>{ setDetailTaskId(t.id); setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                          style={{position:"relative",marginBottom:13,cursor:"pointer",
                            opacity: done ? 0.55 : 1, transition:"opacity .25s"}}>
                          {/* the paper */}
                          <div style={{
                            background:`linear-gradient(176deg,#efe2c4 0%,#e3d2ad 42%,#d4bf93 100%)`,
                            clipPath:"polygon(0 6px, 3% 0, 7% 6px, 11% 0, 15% 6px, 19% 0, 23% 6px, 27% 0, 31% 6px, 35% 0, 39% 6px, 43% 0, 47% 6px, 51% 0, 55% 6px, 59% 0, 63% 6px, 67% 0, 71% 6px, 75% 0, 79% 6px, 83% 0, 87% 6px, 91% 0, 95% 6px, 100% 0, 100% calc(100% - 6px), 95% 100%, 91% calc(100% - 6px), 87% 100%, 83% calc(100% - 6px), 79% 100%, 75% calc(100% - 6px), 71% 100%, 67% calc(100% - 6px), 63% 100%, 59% calc(100% - 6px), 55% 100%, 51% calc(100% - 6px), 47% 100%, 43% calc(100% - 6px), 39% 100%, 35% calc(100% - 6px), 31% 100%, 27% calc(100% - 6px), 23% 100%, 19% calc(100% - 6px), 15% 100%, 11% calc(100% - 6px), 7% 100%, 3% calc(100% - 6px), 0 100%)",
                            padding:`${W.pad+7}px 14px ${W.pad+7}px 14px`,
                            boxShadow: done ? "none"
                              : `0 ${3+Math.round(W.t*5)}px ${14+Math.round(W.t*14)}px rgba(0,0,0,0.45)${W.glow>0.02?`, 0 0 ${Math.round(W.glow*26)}px ${W.hue}55`:""}`,
                          }}>
                            <div style={{display:"flex",alignItems:"center",gap:12}}>
                              {isScheduledOn(t, today) || done ? (
                                <HoldRing color={W.hue} checkColor="#fff"
                                  trackColor="rgba(60,40,10,0.22)" size={W.ring}
                                  reps={reps} target={target} icon={iconFor(t, cat)}
                                  signs={signsForRank(t.importance, S.handSigns)} taskId={t.id}
                                  onComplete={fire(t)}
                                  onShortTap={()=>toast$("HOLD TO COMPLETE")}/>
                              ) : (
                                <div style={{width:W.ring,textAlign:"center",fontSize:8.5,
                                  color:"rgba(60,40,10,0.55)",fontWeight:900,lineHeight:1.5,
                                  flexShrink:0}}>REST<br/>DAY</div>
                              )}
                              <div style={{flex:1,minWidth:0}}>
                                <div style={{fontSize:W.title,fontWeight:900,color:"#2c1d08",
                                  textDecoration:done?"line-through":"none",
                                  whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                                  {t.name}
                                </div>
                                <div style={{fontSize:9.5,color:"rgba(50,34,10,0.72)",fontWeight:800,marginTop:3}}>
                                  {S.showXP
                                    ? `+${xpInt(taskGainOn(t, today))} / \u2212${xpInt(taskDecayOn(t, today))} XP`
                                    : diffLabel(t.importance??5)}
                                  {must && <span style={{color:"#9a4a00"}}> · ⚑ MUST</span>}
                                  {target>1 && ` \u00b7 ${reps}/${target}`}
                                </div>
                              </div>
                            </div>
                          </div>
                          {/* the wax seal — the rank, as the biggest thing on it */}
                          <div style={{position:"absolute",top:-5,right:9,width:40,height:40,
                            borderRadius:"50%",display:"flex",alignItems:"center",
                            justifyContent:"center",pointerEvents:"none",
                            background:`radial-gradient(circle at 34% 30%, ${W.hue}, ${shade(W.hue,-52)} 78%)`,
                            border:`2px solid ${shade(W.hue,-68)}`,
                            boxShadow: done ? "none" : `0 2px 9px rgba(0,0,0,0.55), 0 0 ${Math.round(10+W.glow*18)}px ${W.hue}66`}}>
                            <span style={{fontSize: W.t>0.75 ? 13 : 12, fontWeight:900,
                              color:"#fff", letterSpacing:-0.3,
                              textShadow:"0 1px 2px rgba(0,0,0,0.6)"}}>
                              {diffShort(t.importance)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );

                // ── PATH ────────────────────────────────────────────────────
                // The missions ARE the trail, and the character stands on it at
                // the point you have actually reached. Clearing one moves him
                // down a stop; clearing the lot gets him to the gate. This is
                // the layout that puts the thing you like on the same screen as
                // the thing you were bored of doing.
                if (S.questLayout === "path") {
                  // A path keeps cleared stops BEHIND you. Every other layout
                  // sinks finished missions to the bottom, which here would put
                  // the ground you have covered ahead of you and mark the wrong
                  // stop as the one you are standing on. So the path reads pure
                  // order — the one layout where the sequence is the point.
                  const stops = homeList.byOrder;
                  const doneCount = stops.filter(isDone).length;
                  const hereIdx = stops.findIndex(x=>!isDone(x));
                  const atGate = hereIdx === -1;
                  return (
                    <div style={{position:"relative",padding:"6px 0 4px"}}>
                      {/* the trail itself, behind the stops */}
                      <div style={{position:"absolute",left:33,top:16,bottom:34,width:3,
                        borderRadius:2,background:`linear-gradient(180deg,${T.accent}cc 0%,${T.accent}66 ${
                          Math.round((atGate ? 1 : hereIdx / Math.max(1, stops.length)) * 100)}%,rgba(255,255,255,0.10) ${
                          Math.round((atGate ? 1 : hereIdx / Math.max(1, stops.length)) * 100)}%,rgba(255,255,255,0.10) 100%)`}}/>
                      {stops.map((t,i)=>{
                        const cat = data.categories.find(c=>c.id===t.catId);
                        const Wt = rankWeight(t);
                        const done = isDone(t);
                        const here = i === hereIdx;   // the first stop not yet cleared
                        const reps = getReps(t, today), target = t.targetReps||1;
                        return (
                          <div key={t.id} data-qrow="1" style={{position:"relative",
                            display:"flex",alignItems:"center",gap:12,marginBottom:12,
                            paddingLeft:2}}>
                            {/* the stop */}
                            <div style={{position:"relative",flexShrink:0,zIndex:2}}>
                              {isScheduledOn(t, today) || done ? (
                                <HoldRing color={here ? ORDER_FIRST : Wt.hue} checkColor="#fff"
                                  trackColor="rgba(255,255,255,0.18)"
                                  size={here ? 62 : 50}
                                  reps={reps} target={target} icon={iconFor(t, cat)}
                                  signs={signsForRank(t.importance, S.handSigns)} taskId={t.id}
                                  onComplete={fire(t)}
                                  onShortTap={()=>toast$("HOLD TO COMPLETE")}/>
                              ) : (
                                <div style={{width:50,height:50,borderRadius:"50%",
                                  border:`2px dashed rgba(255,255,255,0.18)`,display:"flex",
                                  alignItems:"center",justifyContent:"center",fontSize:8,
                                  color:FAINT,fontWeight:900,textAlign:"center",lineHeight:1.2}}>
                                  REST<br/>DAY</div>
                              )}
                            </div>
                            <div onClick={()=>{ setDetailTaskId(t.id); setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                              style={{flex:1,minWidth:0,cursor:"pointer",
                                background: here ? `${ORDER_FIRST}12` : "rgba(255,255,255,0.03)",
                                border:`1px solid ${here ? `${ORDER_FIRST}66` : done ? LINE : `${Wt.hue}44`}`,
                                borderRadius:BLOCK?0:13, padding:"9px 12px",
                                opacity: done ? 0.5 : 1, transition:"all .25s"}}>
                              <div style={{display:"flex",alignItems:"center",gap:6}}>
                                <span style={{flex:1,minWidth:0,fontSize: here ? 15 : 13.5,
                                  fontWeight: here ? 900 : 800, color:"#fff",
                                  textDecoration: done ? "line-through" : "none",
                                  whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                                  {t.name}
                                </span>
                                <span style={{flexShrink:0,fontSize:9,fontWeight:900,
                                  color:Wt.hue}}>{diffShort(t.importance)}</span>
                              </div>
                              <div style={{display:"flex",alignItems:"center",gap:5,marginTop:2}}>
                                {/* He stands IN the row he has reached. An
                                    absolutely-positioned sprite floated up into
                                    the row above and looked like it marked the
                                    wrong mission. */}
                                {here && (
                                  <span style={{flexShrink:0,display:"block",lineHeight:0,
                                    filter:"drop-shadow(0 2px 5px rgba(0,0,0,0.6))"}}>
                                    <PixelCharacter level={wornLvl} character={cz} scale={1.5}
                                      idle cosmetics={cosmetics} pet={null}/>
                                  </span>
                                )}
                                <span style={{fontSize:9,color:here?ORDER_FIRST:DIM,fontWeight:800}}>
                                  {done ? "cleared"
                                    : here ? "YOU ARE HERE"
                                    : `stop ${i+1} of ${stops.length}`}
                                  {target>1 && !done && ` \u00b7 ${reps}/${target}`}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {/* the gate at the end of the trail */}
                      <div style={{display:"flex",alignItems:"center",gap:12,paddingLeft:2,marginTop:-2}}>
                        <div style={{width:50,textAlign:"center",fontSize:26,flexShrink:0,
                          filter: atGate ? `drop-shadow(0 0 10px ${GOOD})` : "grayscale(1)",
                          opacity: atGate ? 1 : 0.35,zIndex:2}}>{"\u26E9"}</div>
                        <div style={{flex:1,fontSize:10,fontWeight:900,letterSpacing:0.6,
                          color: atGate ? GOOD : FAINT}}>
                          {atGate ? "YOU REACHED THE GATE"
                                  : `${stops.length - doneCount} STOP${stops.length-doneCount===1?"":"S"} TO THE GATE`}
                        </div>
                      </div>
                      {atGate && (
                        <div style={{position:"absolute",left:17,bottom:2,pointerEvents:"none",
                          filter:"drop-shadow(0 3px 7px rgba(0,0,0,0.6))"}}>
                          <PixelCharacter level={wornLvl} character={cz} scale={1.5}
                            idle cosmetics={cosmetics} pet={null}/>
                        </div>
                      )}
                    </div>
                  );
                }

                // ── FOCUS ───────────────────────────────────────────────────
                // One mission, full size, and nothing else. The queue is the
                // dots underneath. Swipe or tap the arrows to move along it.
                const queue = open.length ? open : shown;
                const idx = Math.max(0, Math.min(queue.length-1, focusIdx));
                const t = queue[idx];
                if (!t) return null;
                const cat = data.categories.find(c=>c.id===t.catId);
                const Wf = rankWeight(t);
                const done = isDone(t);
                const reps = getReps(t, today), target = t.targetReps||1;
                const step = (d)=>{ if (queue.length<2) return;
                  setFocusIdx(((idx + d) % queue.length + queue.length) % queue.length);
                  try { navigator.vibrate && navigator.vibrate(10); } catch {} };
                return (
                  <div data-qrow="1"
                    onPointerDown={e=>{ focusSwipe.current = { x:e.clientX, y:e.clientY }; }}
                    onPointerUp={e=>{
                      const st = focusSwipe.current; focusSwipe.current = null;
                      if (!st) return;
                      const dx = e.clientX - st.x, dy = e.clientY - st.y;
                      // Horizontal and decisive, or it was a scroll, not a swipe.
                      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.6) step(dx < 0 ? 1 : -1);
                    }}
                    style={{marginBottom:12,padding:"20px 16px 16px",touchAction:"pan-y",
                      borderRadius:BLOCK?0:22,
                      background:`linear-gradient(160deg,${Wf.hue}1f 0%,${GLASS} 62%)`,
                      border:`1.5px solid ${Wf.hue}66`,
                      boxShadow:`0 8px 30px rgba(0,0,0,0.45), 0 0 ${Math.round(14+Wf.glow*24)}px ${Wf.hue}33`}}>
                    <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:14}}>
                      <button onClick={()=>step(-1)} disabled={queue.length<2}
                        style={{background:"rgba(255,255,255,0.06)",border:"none",borderRadius:11,
                          color: queue.length<2 ? "rgba(255,255,255,0.2)" : "#fff",
                          fontSize:15,fontWeight:900,padding:"5px 11px",cursor:"pointer",lineHeight:1}}>{"\u2039"}</button>
                      <div style={{flex:1,textAlign:"center",fontSize:8.5,fontWeight:900,
                        letterSpacing:1.2,color:FAINT}}>
                        {done ? "CLEARED" : `${idx+1} OF ${queue.length}`} · SWIPE
                      </div>
                      <button onClick={()=>step(1)} disabled={queue.length<2}
                        style={{background:"rgba(255,255,255,0.06)",border:"none",borderRadius:11,
                          color: queue.length<2 ? "rgba(255,255,255,0.2)" : "#fff",
                          fontSize:15,fontWeight:900,padding:"5px 11px",cursor:"pointer",lineHeight:1}}>{"\u203A"}</button>
                    </div>
                    <div style={{display:"flex",justifyContent:"center",marginBottom:15}}>
                      {isScheduledOn(t, today) || done ? (
                        <HoldRing color={Wf.hue} checkColor="#fff"
                          trackColor="rgba(255,255,255,0.2)" size={128}
                          reps={reps} target={target} icon={iconFor(t, cat)}
                          signs={signsForRank(t.importance, S.handSigns)} taskId={t.id}
                          onComplete={fire(t)}
                          onShortTap={()=>toast$("HOLD TO COMPLETE")}/>
                      ) : (
                        <div style={{width:128,height:128,borderRadius:"50%",display:"flex",
                          alignItems:"center",justifyContent:"center",fontSize:12,color:FAINT,
                          fontWeight:900,border:"2px dashed rgba(255,255,255,0.16)"}}>REST DAY</div>
                      )}
                    </div>
                    <div onClick={()=>{ setDetailTaskId(t.id); setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                      style={{textAlign:"center",cursor:"pointer"}}>
                      <div style={{fontSize:21,fontWeight:900,color:"#fff",lineHeight:1.2,
                        textDecoration:done?"line-through":"none"}}>{t.name}</div>
                      <div style={{fontSize:11,color:DIM,fontWeight:800,marginTop:6}}>
                        <span style={{color:Wf.hue}}>{diffShort(t.importance)} RANK</span>
                        {prio.has(t.id) && <span style={{color:PRI}}> · ⚑ MUST</span>}
                        {S.showXP && ` \u00b7 +${xpInt(taskGainOn(t, today))} / \u2212${xpInt(taskDecayOn(t, today))} XP`}
                        {target>1 && ` \u00b7 ${reps}/${target}`}
                      </div>
                      <div style={{marginTop:10,display:"flex",justifyContent:"center"}}>
                        <MissionBadges task={t} streak={getStreak(t)} align="center"/>
                      </div>
                    </div>
                    {/* the queue, as dots */}
                    <div style={{display:"flex",justifyContent:"center",gap:6,marginTop:16}}>
                      {queue.map((q,i)=>(
                        <div key={q.id} onClick={()=>setFocusIdx(i)}
                          style={{width:i===idx?18:7,height:7,borderRadius:4,cursor:"pointer",
                            background: i===idx ? Wf.hue : "rgba(255,255,255,0.22)",
                            transition:"width .2s, background .2s"}}/>
                      ))}
                    </div>
                    {open.length === 0 && (
                      <div style={{textAlign:"center",fontSize:10.5,color:GOOD,fontWeight:900,
                        marginTop:13,letterSpacing:0.6}}>✦ EVERY MISSION CLEARED</div>
                    )}
                  </div>
                );
              })() : S.questLayout==="circles" ? (()=>{
                // Essentials only: the ordering bar is for the work that counts.
                // Taken from homeList rather than worked out again here — this
                // was a third copy of the same sort, and three copies of one
                // rule is three chances for it to diverge.
                const { byOrder, prio } = homeList;
                const n = byOrder.length;
                if (!n) return null;
                // Must-dos lead, then whatever's still open, then the finished ones.
                const shown = [...byOrder].sort((x,y)=>{
                  const px = prio.has(x.id)?0:1, py = prio.has(y.id)?0:1;
                  if (px!==py) return px-py;
                  const xd = isCompletedOn(x,today)?1:0, yd = isCompletedOn(y,today)?1:0;
                  if (xd!==yd) return xd-yd;
                  return (x.order??0)-(y.order??0);
                });
                // Circles stay as large as the count allows — no paging, nothing hidden.
                const cols = n<=6 ? 2 : n<=12 ? 3 : n<=20 ? 4 : 5;
                const gap  = cols<=2 ? 20 : cols===3 ? 15 : 11;
                const cell = Math.floor((Math.min(vw,430) - 32 - gap*(cols-1)) / cols);
                const ring = Math.max(46, Math.min(118, cell - (cols<=2 ? 20 : 8)));
                const fs   = cols<=2 ? 12.5 : cols===3 ? 10.5 : 9.2;
                return (
                  <div style={{display:"grid",gridTemplateColumns:`repeat(${cols},1fr)`,
                    gap:`${gap+16}px ${gap}px`,justifyItems:"center",padding:"4px 0 14px"}}>
                    {shown.map(t=>{
                      const cat    = data.categories.find(c=>c.id===t.catId);
                      const color  = t.color || cat?.color || "#8b8b96";
                      const reps   = getReps(t,today);
                      const target = t.targetReps||1;
                      const must   = prio.has(t.id);
                      const done   = reps >= target;
                      return (
                        <div key={t.id} style={{display:"flex",flexDirection:"column",alignItems:"center",
                          gap:8,width:"100%"}}>
                          <div style={{position:"relative"}}>
                            <HoldRing color={color} checkColor="#fff" trackColor="rgba(255,255,255,0.22)"
                              reps={reps} target={target} size={ring} icon={iconFor(t,cat)}
                              signs={signsForRank(t.importance, S.handSigns)} taskId={t.id}
                              onComplete={(bx,by)=>{ addRep(t.id, today);
                                celebrate(bx, by, color, S.showXP?`+${xpInt(taskGainOn(t, today)/target)}`:"✦ NICE", t.id); }}
                              onShortTap={()=>{ setDetailTaskId(t.id);
                                setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}/>
                            {/* The must-do flag stays on the ring — it marks
                                today's order, not a reward. */}
                            {must && (
                              <div style={{position:"absolute",top:-3,left:-3,background:PRI,color:"#2a1a00",
                                fontSize:10,fontWeight:900,padding:"1px 5px",borderRadius:8,
                                boxShadow:`0 0 8px ${PRI}99`,pointerEvents:"none"}}>⚑</div>
                            )}
                          </div>
                          <div style={{marginTop:-3,pointerEvents:"none"}}>
                            <MissionBadges task={t} align="center"/>
                          </div>
                          <div style={{fontSize:fs,fontWeight:800,color:"#fff",textAlign:"center",
                            lineHeight:1.2,width:"100%",wordBreak:"break-word",opacity:done?0.5:1,
                            marginTop:-3,textDecoration:done?"line-through":"none"}}>{t.name}</div>
                        </div>
                      );
                    })}
                  </div>
                );
              })() : (()=>{
                // True running order — independent of what's checked off, so the bar
                // can't drift. Essentials only: the ordering bar is for the work that
                // counts. All of it comes from homeList, which is the one place that
                // decides what the day holds and in what order.
                const { byOrder, ids, prio, mustN: n, settle } = homeList;
                // While dragging, hold pure order so nothing shuffles under your thumb.
                const above = barDrag ? byOrder.slice(0,n) : settle(byOrder.slice(0,n));
                const below = barDrag ? byOrder.slice(n)   : settle(byOrder.slice(n));
                const row = (t)=>(
                  <div key={t.id} data-qrow="1">
                    <QuestCard task={t} showReorder siblingIds={ids} priority={prio.has(t.id)}/>
                  </div>
                );
                return (<>
                  {above.map(row)}
                  {byOrder.length>0 && (
                    <div key="pribar" style={{position:"relative",height:38,marginBottom:11,marginTop:1}}>
                      <div style={{position:"absolute",left:0,right:0,top:18,height:3,borderRadius:2,
                        background:`linear-gradient(90deg,${PRI}00 0%,${PRI} 9%,${PRI} 91%,${PRI}00 100%)`,
                        boxShadow:`0 0 14px ${PRI}88`}}/>
                      <div style={{position:"absolute",left:8,top:6,background:"#180f04",
                        border:`1.5px solid ${PRI}66`,borderRadius:11,padding:"4px 10px",
                        fontSize:8.5,fontWeight:900,color:PRI,letterSpacing:1,whiteSpace:"nowrap",pointerEvents:"none"}}>
                        {n>0 ? `⚑ ${n} MUST-DO BY TONIGHT` : "⚑ DRAG THE KNOB DOWN"}
                      </div>
                      <div
                        onPointerDown={e=>{
                          e.stopPropagation(); e.preventDefault();
                          try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                          barDragRef.current = true; setBarDrag(true);
                          barPreviewRef.current = priBarPos; setBarPreview(priBarPos);
                          try { navigator.vibrate && navigator.vibrate(14); } catch {}
                        }}
                        onPointerMove={e=>{
                          if (!barDragRef.current) return;
                          e.preventDefault(); e.stopPropagation();
                          const rows = Array.from(document.querySelectorAll('[data-qrow="1"]'));
                          let idx = 0;
                          for (const r of rows) { const b2 = r.getBoundingClientRect(); if (b2.top + b2.height/2 < e.clientY) idx++; }
                          idx = Math.max(0, Math.min(rows.length, idx));
                          if (idx !== barPreviewRef.current) {
                            barPreviewRef.current = idx; setBarPreview(idx);
                            try { navigator.vibrate && navigator.vibrate(7); } catch {}
                          }
                        }}
                        onPointerUp={e=>{
                          if (!barDragRef.current) return;
                          e.preventDefault(); e.stopPropagation();
                          try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                          const finalIdx = barPreviewRef.current ?? priBarPos;
                          barDragRef.current = false; setBarDrag(false);
                          barPreviewRef.current = null; setBarPreview(null);
                          setPriBar(finalIdx, true);
                          try { navigator.vibrate && navigator.vibrate([10,25,10]); } catch {}
                        }}
                        onPointerCancel={()=>{
                          const finalIdx = barPreviewRef.current ?? priBarPos;
                          barDragRef.current = false; setBarDrag(false);
                          barPreviewRef.current = null; setBarPreview(null);
                          setPriBar(finalIdx, true);
                        }}
                        style={{position:"absolute",right:-17,top:-4,width:46,height:46,
                          display:"flex",alignItems:"center",justifyContent:"center",
                          cursor:"grab",touchAction:"none",userSelect:"none",WebkitUserSelect:"none",
                          WebkitTapHighlightColor:"transparent",zIndex:6}}>
                        <div style={{width:32,height:32,borderRadius:16,
                          background:`linear-gradient(160deg,#ffd27a 0%,${PRI} 45%,#c96a06 100%)`,
                          border:"2px solid #1a1004",pointerEvents:"none",
                          boxShadow:barDrag?`0 0 24px ${PRI}, 0 4px 12px rgba(0,0,0,0.6)`:`0 0 12px ${PRI}66, 0 3px 9px rgba(0,0,0,0.5)`,
                          display:"flex",alignItems:"center",justifyContent:"center",
                          transform:barDrag?"scale(1.2)":"scale(1)",transition:"transform .12s, box-shadow .12s"}}>
                          <div style={{fontSize:14,fontWeight:900,color:"#1a1004",lineHeight:1}}>⇕</div>
                        </div>
                      </div>
                    </div>
                  )}
                  {below.map(row)}
                </>);
              })()}

              {/* THE RUNNING ORDER — the point of the numbers is seeing them in
                  sequence, which a numbered badge scattered down a list does not
                  give you. Clearing one drops it off here and everything below
                  moves up. */}
              {(()=>{
                const planning = orderDay !== today;
                // Everything scheduled for the day being looked at, filtered
                // exactly as the home page filters today.
                const dayMissions = data.tasks.filter(t=>t.catId
                  && data.categories.find(c=>c.id===t.catId)
                  && !isWeekly(t) && !t.vice && isScheduledOn(t, orderDay));
                const ids = dayOrderIds(data, orderDay);
                // On today the cleared ones drop off, which is what makes
                // clearing #1 slide #2 up. A future day has nothing cleared.
                const listed = ids.map(id=>dayMissions.find(t=>t.id===id))
                  .filter(t=>t && (planning || !isCompletedOn(t, today)));
                const rest = dayMissions.filter(t=>!ids.includes(t.id)
                  && (planning || !isCompletedOn(t, today)));
                const full = listed.length >= ORDER_MAX;
                const open = !((S.collapsed||{}).order);
                return (
                <div style={{...C.glass,padding:"11px 13px",marginBottom:11,
                  border:`1px solid ${planning ? "#7fd4ff55" : PRI+"44"}`}}>
                  {/* The whole panel folds away, the same way DOWNTIME does. It
                      is the tallest thing on the home page once a week has been
                      planned, and some days you just want to see the missions. */}
                  <div onClick={()=>{ const n={...(S.collapsed||{})};
                      if (open) n.order = true; else delete n.order;
                      setSetting("collapsed", n); }}
                    style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer",
                      marginBottom: open ? 8 : 0}}>
                    <div style={{...C.label,flex:1,marginBottom:0,
                      color: planning ? "#7fd4ff" : PRI}}>
                      {planning ? "PLANNING AHEAD" : "TODAY\u2019S ORDER"}
                    </div>
                    {/* Folded up, the header still says what is next. */}
                    {!open && (listed.length > 0
                      ? <span style={{fontSize:10.5,fontWeight:900,color:DIM,maxWidth:150,
                          whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                          #1 {listed[0].name}
                        </span>
                      : <span style={{fontSize:9.5,fontWeight:900,color:FAINT}}>NOTHING ORDERED</span>)}
                    {open && listed.length>0 && (
                      <button onClick={e=>{ e.stopPropagation(); clearDayOrder(orderDay); }}
                        style={{background:"none",border:"none",color:FAINT,fontSize:8.5,fontWeight:900,
                          cursor:"pointer",padding:0,fontFamily:FONT,letterSpacing:0.8}}>CLEAR ALL</button>
                    )}
                    <span style={{fontSize:13,color:FAINT,fontWeight:900}}>{open?"\u25b4":"\u25be"}</span>
                  </div>
                  {open && (<>
                  {/* THE DAY STRIP — today plus the next seven. Ordering a day
                      before it arrives is the whole point: the list is stored
                      against the date, so when that date turns over at 3am the
                      order is simply already there. */}
                  <div style={{display:"flex",gap:4,marginBottom:9,overflowX:"auto",
                    WebkitOverflowScrolling:"touch",paddingBottom:2}}>
                    {orderPlannerDays().map(dk=>{
                      const on = dk === orderDay;
                      const isToday = dk === today;
                      // Count what the day will actually SHOW, not what is
                      // stored: today hides the ones already cleared, so a
                      // raw count would read 4 above a list of 3.
                      const n = dayOrderIds(data, dk).filter(id=>{
                        if (dk !== today) return true;
                        const t = data.tasks.find(x=>x.id===id);
                        return t && !isCompletedOn(t, today);
                      }).length;
                      const d = new Date(dk+"T00:00:00");
                      return (
                        <button key={dk} onClick={()=>setOrderDay(dk)}
                          style={{flexShrink:0,minWidth:38,padding:"5px 7px",borderRadius:BLOCK?0:9,
                            fontFamily:FONT,cursor:"pointer",lineHeight:1.15,
                            border:`1px solid ${on ? (isToday?PRI:"#7fd4ff") : LINE}`,
                            background: on ? (isToday?`${PRI}26`:"rgba(127,212,255,0.16)") : "rgba(0,0,0,0.25)",
                            color: on ? (isToday?PRI:"#7fd4ff") : DIM}}>
                          <span style={{display:"block",fontSize:8,fontWeight:900,letterSpacing:0.4}}>
                            {isToday ? "TODAY" : DAYS[d.getDay()].slice(0,3).toUpperCase()}
                          </span>
                          <span style={{display:"block",fontSize:11,fontWeight:900,marginTop:1}}>
                            {n > 0 ? n : "\u2013"}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* THE ORDER ITSELF */}
                  {listed.map((t,i)=>{
                    const oc = data.categories.find(c=>c.id===t.catId);
                    return (
                      <div key={t.id} data-ord={i+1}
                        style={{display:"flex",alignItems:"center",gap:8,padding:"4px 0"}}>
                        <span style={{width:20,height:20,borderRadius:BLOCK?0:7,flexShrink:0,
                          background: i===0 ? ORDER_FIRST : `${PRI}2e`,
                          color: i===0 ? ORDER_FIRST_INK : PRI,
                          boxShadow: i===0 ? `0 0 10px ${ORDER_FIRST}77` : "none",
                          fontSize:10,fontWeight:900,fontFamily:FONT,
                          display:"flex",alignItems:"center",justifyContent:"center"}}>{i+1}</span>
                        <span onClick={()=>{ if (!planning) { setDetailTaskId(t.id);
                            setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); } }}
                          style={{flex:1,minWidth:0,fontSize:12.5,fontWeight:800,
                            color: i===0 ? "#fff" : DIM,whiteSpace:"nowrap",overflow:"hidden",
                            textOverflow:"ellipsis",cursor: planning ? "default" : "pointer"}}>{t.name}</span>
                        <span style={{fontSize:12,flexShrink:0}}>{iconFor(t,oc)}</span>
                        {/* Nudging beats re-picking a number when you just want
                            one thing to go first. */}
                        <button onClick={()=>nudgeOrder(t.id,-1,orderDay)} disabled={i===0}
                          style={{...C.ordBtn, opacity:i===0?0.25:1,
                            cursor:i===0?"default":"pointer"}}>▲</button>
                        <button onClick={()=>nudgeOrder(t.id,1,orderDay)} disabled={i===listed.length-1}
                          style={{...C.ordBtn, opacity:i===listed.length-1?0.25:1,
                            cursor:i===listed.length-1?"default":"pointer"}}>▼</button>
                        <button onClick={()=>setOrderSlot(t.id,0,orderDay)}
                          style={{...C.ordBtn, color:"#ffc46b"}}>✕</button>
                      </div>
                    );
                  })}

                  {/* WHAT IS LEFT TO PLACE */}
                  {rest.length>0 && (
                    <>
                      <div style={{fontSize:8.5,color:FAINT,fontWeight:900,letterSpacing:0.6,
                        marginTop:listed.length?9:0,marginBottom:5,
                        borderTop:listed.length?`1px solid ${LINE}`:"none",
                        paddingTop:listed.length?8:0}}>
                        {full ? `ORDER IS FULL \u00b7 ${ORDER_MAX} MAX` : "TAP TO ADD"}
                      </div>
                      <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
                        {rest.map(t=>{
                          const oc = data.categories.find(c=>c.id===t.catId);
                          return (
                            <button key={t.id} disabled={full}
                              onClick={()=>addToOrder(t.id, orderDay)}
                              style={{display:"flex",alignItems:"center",gap:5,maxWidth:"100%",
                                padding:"6px 9px",borderRadius:BLOCK?0:9,fontFamily:FONT,
                                border:`1px solid ${LINE}`,background:"rgba(0,0,0,0.25)",
                                color: full ? FAINT : "#fff",fontSize:11,fontWeight:800,
                                cursor: full ? "default" : "pointer", opacity: full ? 0.45 : 1}}>
                              <span style={{fontSize:12}}>{iconFor(t,oc)}</span>
                              <span style={{minWidth:0,whiteSpace:"nowrap",overflow:"hidden",
                                textOverflow:"ellipsis"}}>{t.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {dayMissions.length===0 && (
                    <div style={{fontSize:10,color:FAINT,fontWeight:700,textAlign:"center",
                      padding:"10px 0",lineHeight:1.5}}>
                      Nothing is scheduled for this day.
                    </div>
                  )}

                  <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:9,lineHeight:1.5}}>
                    {planning
                      ? `Set now, waiting for you when ${prettyDay(orderDay)} opens at 3am.`
                      : listed.length
                        ? "Today only. Clear one and the rest move up a place."
                        : "Put the day in the order you mean to do it. Scroll ahead to plan a day before it arrives."}
                  </div>
                  </>)}
                </div>
                );
              })()}
              {/* DOWNTIME — placed here, right under the day's missions, because
                  this is where you are standing when you decide to open one of
                  these instead. Nothing here can block an app: the friction is
                  that the app is deleted. What this does is say whether the
                  session was earned, run the clock, and bill it. */}
              {S.downtimeEnabled!==false && (()=>{
                const left = passesLeft(data, today);
                const unlocked = passesUnlocked(data, today);
                const open = !((S.collapsed||{}).downtime);
                return (
                  <div style={{...C.glass,padding:"11px 13px",marginBottom:11,
                    border:`1px solid ${left > 0 ? GOOD+"44" : LINE}`}}>
                    <div onClick={()=>{ const n={...(S.collapsed||{})};
                        if (open) n.downtime = true; else delete n.downtime;
                        setSetting("collapsed", n); }}
                      style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer"}}>
                      <div style={{...C.label,marginBottom:0,flex:1,
                        color: left > 0 ? GOOD : DIM}}>DOWNTIME</div>
                      <span style={{fontSize:11,fontWeight:900,
                        color: left > 0 ? GOOD : FAINT}}>
                        {left > 0 ? `${left} PASS${left>1?"ES":""}` : "NO PASS"}
                      </span>
                      <span style={{fontSize:13,color:FAINT,fontWeight:900}}>{open?"▴":"▾"}</span>
                    </div>
                    {open && (
                      <>
                        <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:3,
                          marginBottom:8,lineHeight:1.5}}>
                          {left > 0
                            ? "Spend one for a timed, free session."
                            : unlocked > 0
                              ? "Every pass you have earned is spent."
                              : `Clear ${TASKS_PER_PASS} missions to earn one. Go in without a pass and it costs ${DRAIN_XP_PER_MIN} XP a minute.`}
                        </div>
                        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                          {TIME_SINKS.map(k=>{
                            const mins = sinkMins(data, k.id);
                            return (
                              <div key={k.id} style={{borderRadius:BLOCK?0:10,
                                border:`1px solid ${LINE}`,background:"rgba(0,0,0,0.25)",
                                padding:"7px 8px"}}>
                                <div style={{display:"flex",alignItems:"center",gap:5,
                                  marginBottom:5,minWidth:0}}>
                                  <span style={{color:k.color,fontSize:11,flexShrink:0}}>{k.icon}</span>
                                  <span style={{flex:1,minWidth:0,fontSize:10.5,fontWeight:900,
                                    color:"#fff",whiteSpace:"nowrap",overflow:"hidden",
                                    textOverflow:"ellipsis"}}>{k.name}</span>
                                  <span style={{fontSize:8.5,fontWeight:900,color:FAINT,
                                    flexShrink:0}}>{mins}m</span>
                                </div>
                                <div style={{display:"flex",gap:4}}>
                                  <button onClick={()=>startSession(k.id, true)}
                                    disabled={left<=0}
                                    style={{flex:1,padding:"5px 0",borderRadius:BLOCK?0:7,
                                      fontFamily:FONT,fontSize:9,fontWeight:900,
                                      border:`1px solid ${left>0?GOOD+"88":LINE}`,
                                      background: left>0 ? `${GOOD}22` : "rgba(0,0,0,0.2)",
                                      color: left>0 ? GOOD : FAINT,
                                      cursor: left>0 ? "pointer" : "default"}}>PASS</button>
                                  <button onClick={()=>startSession(k.id, false)}
                                    style={{flex:1,padding:"5px 0",borderRadius:BLOCK?0:7,
                                      fontFamily:FONT,fontSize:9,fontWeight:900,
                                      border:`1px solid ${BAD}55`,background:"rgba(0,0,0,0.2)",
                                      color:BAD,cursor:"pointer"}}>ANYWAY</button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                );
              })()}

              {/* THIS WEEK — frequency-based habits (do X times, any days) */}
              {weeklyHabits.length>0 && S.weeklyOnHome!==false && (
                <>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",margin:"18px 2px 11px"}}>
                    <div style={C.sectionTitle}>This Week</div>
                    <div style={{fontSize:11,color:DIM,fontWeight:800}}>
                      {weeklyHabits.filter(t=>weeklyMet(t,today)).length} of {weeklyHabits.length} done
                    </div>
                  </div>
                  {(()=>{ const ws=weeklyHabits.sort((a,b)=>(a.order??0)-(b.order??0)); const ids=ws.map(t=>t.id); return ws.map(task=><WeeklyCard key={task.id} task={task} showReorder siblingIds={ids}/>); })()}
                  <div style={{fontSize:9,color:FAINT,textAlign:"center",fontWeight:700,marginTop:-2,marginBottom:4}}>
                    TAP THE RING TO LOG ONE · DO THESE ANY DAYS YOU LIKE
                  </div>
                </>
              )}
              {/* STAT DISPLAY */}
              {/* The chart needs three categories to BE a chart. Below that it
                  was a screen-height of "Add 3+ categories" sitting between the
                  character and the missions, which is a lot of page to spend on
                  an instruction. */}
              {S.statStyle === "radar" && data.categories.length >= 3 && (
                <div style={C.glass}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div style={{...C.label,marginBottom:0}}>STAT CHART</div>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <div style={{display:"flex",alignItems:"center",gap:4}}><div style={{width:16,height:2,background:"#fff",borderRadius:1}}/><div style={{fontSize:8.5,color:DIM,fontWeight:800}}>NOW</div></div>
                      <div style={{display:"flex",alignItems:"center",gap:4}}><div style={{width:16,height:0,borderTop:`2px dashed ${GOOD}`}}/><div style={{fontSize:8.5,color:GOOD,fontWeight:800}}>POTENTIAL</div></div>
                    </div>
                  </div>
                  <div style={{display:"flex",justifyContent:"center"}}>
                    <RadarChart categories={data.categories} ghostCategories={ghostCategories} accent={T.accent}/>
                  </div>
                </div>
              )}
              {S.statStyle === "bars" && (
                <div style={C.glass}>
                  <div style={C.label}>ATTRIBUTES</div>
                  {data.categories.map(c=>{
                    const pct = (c.value/c.maxValue)*100;
                    const ghost = ghostCategories.find(g=>g.id===c.id);
                    const gpct = ghost ? (ghost.value/c.maxValue)*100 : pct;
                    return (
                      <div key={c.id} style={{marginBottom:12}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:5}}>
                          <span style={{fontSize:13,fontWeight:800,color:"#fff"}}>{c.icon} {c.name}</span>
                          <span style={{fontSize:12,fontWeight:900,color:"#fff"}}>{S.showXP ? xpInt(c.value) : `${Math.round(pct)}%`}</span>
                        </div>
                        <div style={{height:11,background:"rgba(0,0,0,0.3)",borderRadius:6,overflow:"hidden",position:"relative"}}>
                          {gpct > pct && <div style={{position:"absolute",inset:0,width:`${gpct}%`,background:`${c.color}44`,borderRadius:6}}/>}
                          <div style={{position:"absolute",inset:0,width:`${pct}%`,background:c.color,borderRadius:6,boxShadow:`0 0 10px ${c.color}88`,transition:"width .6s ease"}}/>
                        </div>
                      </div>
                    );
                  })}
                  <div style={{fontSize:8.5,color:FAINT,textAlign:"center",fontWeight:800,marginTop:4}}>LIGHTER ZONE = TODAY'S POTENTIAL</div>
                </div>
              )}

            </div>
          </div>
        )}

        {/* The sheet a building opens. Clash tells you what a thing is, what
            level it is and what the next level costs; this does the same,
            except the cost is days. */}
        {/* The sheet a building opens.
            The first version crowded its text into a column and explained
            nothing: it told you the level but not what the level meant,
            not what the next one would look like, and not what it would
            take to get there. This one answers those in order — what you
            are looking at, what it does, what it is worth, what the next
            level changes, and exactly what it costs in days. */}
        {villageOpen && S.questLayout === "village" && (()=>{
          const b = villagePlan.buildings.find(x=>x.id===villageOpen);
          if (!b) return null;
          // A building with nothing in it is the NORMAL state right after you place
          // one. The old sheet bailed out here and the tap appeared to do nothing.
          if (b.empty) {
            const ety = villageType(b.type);
            const eart = buildingPortrait(ety.id, 1, 1);
            return (
              <div onClick={()=>setVillageOpen(null)} style={modalBox}>
                <div onClick={e=>e.stopPropagation()} style={C.sheet}>
                  <div style={{fontSize:19,fontWeight:900,color:"#fff"}}>{ety.label}</div>
                  <div style={{fontSize:11,fontWeight:900,color:ety.accent,letterSpacing:0.8,
                    marginTop:4,marginBottom:13}}>EMPTY · NO MISSION ASSIGNED</div>
                  <div style={{background:"rgba(0,0,0,0.26)",borderRadius:14,
                    border:`1px solid ${LINE}`,overflow:"hidden",marginBottom:13}}>
                    <svg viewBox={eart.box} width="100%" height="110"
                      preserveAspectRatio="xMidYMid meet" style={{display:"block"}}
                      dangerouslySetInnerHTML={{ __html: eart.svg }}/>
                  </div>
                  <div style={{fontSize:11,color:DIM,fontWeight:700,lineHeight:1.6,
                    marginBottom:15}}>
                    {ety.blurb} Nothing lives here yet, so it will not level up and it
                    cannot fall into disrepair. Assign a mission and it starts growing.
                  </div>
                  <button onClick={()=>{ setVillageOpen(null); setVillageAssign(b.id); }}
                    style={{...C.btn,width:"100%",textAlign:"center",marginBottom:8}}>
                    ASSIGN A MISSION
                  </button>
                  <div style={{display:"flex",gap:8}}>
                    <button onClick={()=>{ setVillageOpen(null); setVillageMove(b.id); }}
                      style={{...C.btnSm,flex:1,textAlign:"center"}}>MOVE</button>
                    <button onClick={()=>{
                        setData(cur=>{ const n = { ...cur,
                          village: removeBuilding(cur.village, b.id) };
                          persistRaw(n); return n; });
                        setVillageOpen(null);
                        toast$("DEMOLISHED", "#ffc46b");
                      }}
                      style={{...C.btnSm,flex:1,textAlign:"center"}}>DEMOLISH</button>
                  </div>
                </div>
              </div>
            );
          }
          if (!b.task) return null;
          const ty = villageType(b.type);
          const t = b.task;
          // Everything about the climb comes out of the XP band, so the bar,
          // the number of XP to go and the level on the badge can never
          // disagree about where this building stands.
          const maxed = b.lv >= 5;
          const band = b.band;
          const bandPct = band.pct;
          // xpInt rounds to a whole number, which is right for a rank in the
          // thirties and wrong here: a D-rank mission is worth half an XP and
          // rounded to "0" it reads as worthless beside a 15 XP threshold.
          // Under ten, one decimal; at ten and above, the usual whole number.
          const xpShow = (v) => { const n = (Number(v) || 0) * 10;
            return n >= 10 || n === 0 ? String(Math.round(n))
                                      : (Math.round(n * 10) / 10).toFixed(1); };
          const toGo = xpShow(band.need);
          const haveXp = xpShow(b.xp);
          const nextXp = band.to == null ? null : xpInt(band.to);
          // What a day of this building's work is worth, so "how long" has an
          // answer rather than just a number of XP. A building with nothing
          // scheduled today earns nothing, which is honest rather than a zero.
          const perDay = b.housed
            .filter(x=>isScheduledOn(x, today))
            .reduce((s,x)=> s + taskGainOn(x, today), 0);
          const daysLeft = perDay > 0 && band.need > 0
            ? Math.ceil(band.need / perDay) : null;
          // Everything this building and its next level are worth, so the
          // two can be shown side by side rather than described.
          const unit = b.weekly ? "week" : "day";
          // What is actually assigned to THIS building — not every building of
          // the same type, which is what the old line counted.
          const housed = b.housed;

          const Row = ({label, value, hint}) => (
            <div style={{display:"flex",alignItems:"baseline",gap:10,
              padding:"9px 0",borderBottom:`1px solid ${LINE}`}}>
              <span style={{fontSize:10.5,fontWeight:800,color:DIM,flexShrink:0,
                minWidth:116}}>{label}</span>
              <span style={{flex:1,minWidth:0,textAlign:"right"}}>
                <span style={{fontSize:12.5,fontWeight:900,color:"#fff"}}>{value}</span>
                {hint && <div style={{fontSize:9.5,color:FAINT,fontWeight:700,
                  marginTop:2,lineHeight:1.4}}>{hint}</div>}
              </span>
            </div>
          );

          return (
            <div onClick={()=>setVillageOpen(null)} style={modalBox}>
              <div onClick={e=>e.stopPropagation()} style={C.sheet}>

                {/* ── TITLE ───────────────────────────────────────── */}
                <div style={{display:"flex",alignItems:"flex-start",gap:10,
                  marginBottom:14}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:19,fontWeight:900,color:"#fff",
                      lineHeight:1.15}}>{ty.label}</div>
                    <div style={{fontSize:11,fontWeight:900,color:ty.accent,
                      letterSpacing:0.8,marginTop:4}}>
                      LEVEL {b.lv}{maxed ? " \u00b7 MAXED" : ` OF 5`}
                    </div>
                  </div>
                  <button onClick={()=>setVillageOpen(null)}
                    style={{flexShrink:0,width:32,height:32,borderRadius:10,
                      background:"rgba(255,255,255,0.07)",border:`1px solid ${LINE}`,
                      color:DIM,fontSize:15,fontWeight:900,cursor:"pointer",
                      lineHeight:1,padding:0}}>{"\u2715"}</button>
                </div>

                {/* ── ALL FIVE LEVELS, DRAWN ─────────────────────────────
                    Showing only the next one meant you could never see where
                    this was going. The whole climb is here as pictures, with
                    the one you are standing on marked and the rest shown for
                    what they are: things you have not got yet. */}
                <div style={{display:"flex",gap:5,marginBottom:6}}>
                  {[1,2,3,4,5].map(L=>{
                    const here = L === b.lv;
                    const got = L <= b.lv;
                    return (
                      <div key={L} onClick={()=>setLevelPeek({ type: ty.id, lv: L })}
                        style={{flex:1,minWidth:0,cursor:"pointer",
                        background: here ? `${ty.accent}1a` : "rgba(0,0,0,0.26)",
                        borderRadius:10,overflow:"hidden",
                        border:`1px solid ${here ? ty.accent : LINE}`,
                        opacity: got ? 1 : 0.42}}>
                        <BuildingArt typeId={ty.id} lv={L}
                          cond={here ? b.cond : 1} height={52} dim={!got}/>
                        <div style={{textAlign:"center",padding:"3px 0 4px",
                          fontSize:8,fontWeight:900,letterSpacing:0.4,
                          color: here ? ty.accent : got ? DIM : FAINT,
                          borderTop:`1px solid ${LINE}`}}>
                          {here ? "NOW" : L}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginBottom:14,
                  textAlign:"center"}}>
                  {haveXp} XP banked here · tap a level above to see it full size
                </div>

                {/* ── WHAT IT TAKES — the question that was unanswered ── */}
                <div style={{background: maxed ? "rgba(255,255,255,0.04)" : `${ty.accent}14`,
                  border:`1px solid ${maxed ? LINE : `${ty.accent}55`}`,
                  borderRadius:14,padding:"12px 13px",marginBottom:14}}>
                  <div style={{fontSize:8.5,fontWeight:900,letterSpacing:1,
                    color: maxed ? FAINT : ty.accent, marginBottom:7}}>
                    {maxed ? "FULLY UPGRADED" : `TO REACH LEVEL ${b.lv + 1}`}
                  </div>
                  {maxed ? (
                    <div style={{fontSize:11.5,color:DIM,fontWeight:700,lineHeight:1.5}}>
                      {haveXp} XP banked. There is no level above this one. The XP
                      still goes in, and a long enough run of missed days can
                      still take it back below the line.
                    </div>
                  ) : (
                    <>
                      <div style={{fontSize:14.5,fontWeight:900,color:"#fff",
                        lineHeight:1.3}}>
                        {toGo} more XP
                      </div>
                      <div style={{height:7,background:"rgba(0,0,0,0.4)",
                        borderRadius:4,overflow:"hidden",margin:"9px 0 6px"}}>
                        <div style={{height:"100%",width:`${bandPct}%`,
                          background:`linear-gradient(90deg,${ty.accent},${isoShade(ty.accent,40)})`,
                          borderRadius:4,transition:"width .45s"}}/>
                      </div>
                      <div style={{fontSize:10,color:DIM,fontWeight:700}}>
                        {haveXp} of {nextXp} XP
                        {daysLeft != null
                          ? ` · about ${daysLeft} ${unit}${daysLeft===1?"":"s"} at this rate`
                          : ""}
                      </div>
                    </>
                  )}
                </div>

                {/* ── THE WHOLE LADDER ──────────────────────────────
                    Showing only the next rung meant you never knew how far this
                    could go or what the top asked for. All five are here, with
                    the one you are standing on marked. */}
                <div style={{...C.label}}>THE LADDER · MAX LEVEL 5</div>
                <div style={{marginBottom:7}}>
                  {[1,2,3,4,5].map(L=>{
                    const need = xpInt(VILLAGE_XP[L-1] || 0);
                    const here = L === b.lv;
                    const got = L <= b.lv;
                    return (
                      <div key={L} style={{display:"flex",alignItems:"center",gap:9,
                        padding:"7px 10px",marginBottom:4,borderRadius:10,
                        background: here ? `${ty.accent}1c` : "rgba(255,255,255,0.03)",
                        border:`1px solid ${here ? `${ty.accent}66` : LINE}`}}>
                        <span style={{width:20,height:20,borderRadius:"50%",flexShrink:0,
                          display:"flex",alignItems:"center",justifyContent:"center",
                          fontSize:9.5,fontWeight:900,
                          background: got ? ty.accent : "rgba(255,255,255,0.08)",
                          color: got ? "#0b0d12" : FAINT}}>{L}</span>
                        <span style={{flex:1,minWidth:0,fontSize:10.5,fontWeight:800,
                          color: got ? "#fff" : DIM}}>
                          {need === 0
                            ? "From the day you build it"
                            : `${need} XP banked here`}
                        </span>
                        <span style={{flexShrink:0,fontSize:9,fontWeight:900,
                          letterSpacing:0.5,
                          color: here ? ty.accent : got ? GOOD : FAINT}}>
                          {here ? "YOU ARE HERE" : got ? "DONE" : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginBottom:16,
                  lineHeight:1.55}}>
                  Max level is {xpInt(VILLAGE_XP[4])} XP. A building banks the same
                  XP its missions pay you, so an S-rank raises one far faster than
                  a D-rank, and several missions in one place all build it. Miss
                  them and it loses XP the same way your rank does.
                </div>

                {/* ── LOG IT FROM HERE ──────────────────────────────
                    Every mission in the building, not just the first one. With
                    three assigned to a hub the sheet showed one ring and
                    silently hid the other two. */}
                {housed.length > 1 && (
                  <div style={{...C.label}}>{housed.length} MISSIONS HERE</div>
                )}
                {housed.map(ht=>{
                  const hcat = data.categories.find(c=>c.id===ht.catId);
                  const hreps = getReps(ht, today), htarget = ht.targetReps||1;
                  const hsched = isScheduledOn(ht, today);
                  const hdone = ht.vice ? getReps(ht, today) === 0
                                        : isCompletedOn(ht, today);
                  return (
                    <div key={ht.id} style={{display:"flex",alignItems:"center",gap:13,
                      background:"rgba(255,255,255,0.03)",border:`1px solid ${LINE}`,
                      borderRadius:14,padding:"12px 13px",marginBottom:8}}>
                      {hsched ? (
                        <HoldRing color={ty.accent} checkColor="#fff"
                          trackColor="rgba(255,255,255,0.2)" size={62}
                          reps={hreps} target={htarget} icon={iconFor(ht, hcat)}
                          signs={signsForRank(ht.importance, S.handSigns)} taskId={ht.id}
                          onComplete={(x,y)=>{ addRep(ht.id, today);
                            celebrate(x, y, ty.accent, S.showXP
                              ? `+${xpInt(taskGainOn(ht, today)/htarget)}` : "✦ NICE", ht.id); }}
                          onShortTap={()=>toast$("HOLD TO COMPLETE")}/>
                      ) : (
                        <div style={{width:62,textAlign:"center",fontSize:9,color:FAINT,
                          fontWeight:900,lineHeight:1.4}}>REST<br/>DAY</div>
                      )}
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:14,fontWeight:900,color:"#fff",
                          lineHeight:1.25}}>{ht.name}</div>
                        <div style={{fontSize:10,color: hdone ? GOOD : "#ff6b4a",
                          fontWeight:800,marginTop:3}}>
                          {!hsched ? "Not due today"
                            : hdone ? (ht.vice ? "Held today" : "Done today")
                            : (ht.vice ? "Slipped today" : "Not done today")}
                        </div>
                        <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginTop:2}}>
                          {diffShort(ht.importance)}{" · +"}{xpShow(taskGainOn(ht, today))}
                          {" XP into this building"}
                          {htarget > 1 ? ` · ${hreps} of ${htarget} today` : ""}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div style={{height:6}}/>

                {/* ── THE FACTS, as a table ───────────────────────── */}
                <div style={{marginBottom:14}}>
                  <Row label="What it is"
                    value={housed.length > 1 ? `Hub · ${housed.length} missions`
                                             : ty.label}
                    hint={ty.blurb}/>
                  <Row label="Missions assigned"
                    value={housed.length}
                    hint={housed.map(x=>x.name).filter(Boolean).join(", ") || "none"}/>
                  <Row label="XP banked here"
                    value={`${haveXp} XP`}
                    hint={maxed ? "Maxed" : `${toGo} more to level ${b.lv + 1}`}/>
                  <Row label="Earns a day"
                    value={perDay > 0 ? `+${xpShow(perDay)} XP` : "nothing due today"}
                    hint={housed.length > 1
                      ? "Every mission in here builds the same building"
                      : null}/>
                  <Row label="Best run"
                    value={`${b.streak} ${unit}${b.streak===1?"":"s"}`}
                    hint="The run no longer sets the level — it is the XP that does"/>
                  <Row label="Repair"
                    value={b.cond >= 0.95 ? "Good"
                      : b.cond > 0.66 ? "Worn"
                      : b.cond > 0.3 ? "Falling apart" : "Derelict"}
                    hint={b.cond > 0.66
                      ? "Log it and it stays in good order"
                      : "Weeds and loose boards. One log clears all of it."}/>
                  <Row label={housed.length > 1 ? "Ranks in here" : "Rank"}
                    value={housed.map(x=>diffShort(x.importance)).join(" · ")}
                    hint={housed.length > 1
                      ? "A higher rank is worth more XP, so it builds this faster"
                      : `Risks −${xpInt(taskDecayOn(t, today))} XP on a day it is missed`}/>
                </div>

                <div style={{display:"flex",gap:8,marginBottom:8}}>
                  <button onClick={()=>{ setVillageOpen(null); setVillageAssign(b.id); }}
                    style={{...C.btnSm,flex:1,textAlign:"center"}}>MISSIONS</button>
                  <button onClick={()=>{ setVillageOpen(null); setVillageMove(b.id); }}
                    style={{...C.btnSm,flex:1,textAlign:"center"}}>MOVE</button>
                  <button onClick={()=>{
                      // Demolishing turns its missions loose rather than
                      // deleting them — a building is a place, not the mission.
                      setData(cur=>{
                        const tasks = cur.tasks.map(z=>z.buildingId===b.id
                          ? { ...z, buildingId:null } : z);
                        const n = { ...cur, tasks,
                          village: removeBuilding(cur.village, b.id) };
                        persistRaw(n); return n;
                      });
                      setVillageOpen(null);
                      toast$("DEMOLISHED \u00b7 MISSIONS KEPT", "#ffc46b");
                    }}
                    style={{...C.btnSm,flex:1,textAlign:"center"}}>DEMOLISH</button>
                </div>
                <button onClick={()=>{ setVillageOpen(null); setDetailTaskId(t.id);
                  setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                  style={{...C.btn,width:"100%",textAlign:"center"}}>
                  FULL MISSION DETAILS
                </button>
              </div>
            </div>
          );
        })()}

        {/* ══ ONE LEVEL, FULL SIZE ══
            A level you have not reached is a 52px grey thumbnail in the ladder,
            which is enough to say "it gets bigger" and not enough to want it.
            Tapping one opens it here, big, with what it costs to get there. */}
        {levelPeek && (()=>{
          const ty = villageType(levelPeek.type);
          const L = Math.max(1, Math.min(5, levelPeek.lv));
          const need = xpInt(VILLAGE_XP[L-1] || 0);
          return (
            <div onClick={()=>setLevelPeek(null)}
              style={{position:"fixed",inset:0,zIndex:1400,
                background:"rgba(6,8,14,0.9)", backdropFilter:"blur(10px)",
                WebkitBackdropFilter:"blur(10px)",
                display:"flex",alignItems:"center",justifyContent:"center",
                padding:20, cursor:"pointer"}}>
              <div onClick={(e)=>e.stopPropagation()}
                style={{width:"100%",maxWidth:380,background:GLASS_HEAVY,
                  border:`1px solid ${LINE}`,borderRadius:20,overflow:"hidden",
                  cursor:"default"}}>
                <div style={{padding:"16px 18px 10px",textAlign:"center"}}>
                  <div style={{fontSize:19,fontWeight:900,color:"#fff"}}>
                    {ty.label}
                  </div>
                  <div style={{fontSize:11,fontWeight:900,letterSpacing:1.1,
                    color:ty.accent,marginTop:3}}>
                    LEVEL {L}{L === 5 ? " \u00b7 MAX" : ""}
                  </div>
                </div>
                <div style={{background:"rgba(0,0,0,0.3)",
                  borderTop:`1px solid ${LINE}`,borderBottom:`1px solid ${LINE}`}}>
                  <BuildingArt typeId={ty.id} lv={L} cond={1} height={260}/>
                </div>
                <div style={{padding:"13px 18px 16px",textAlign:"center"}}>
                  <div style={{fontSize:12.5,color:DIM,fontWeight:800,lineHeight:1.5}}>
                    {need === 0
                      ? "What it looks like the day you build it."
                      : `Reached at ${need} XP banked into this building.`}
                  </div>
                  <button onClick={()=>setLevelPeek(null)}
                    style={{...C.btn,width:"100%",textAlign:"center",marginTop:13}}>
                    CLOSE
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* ══ THE BUILD CATALOGUE ══
            Every type, drawn rather than listed, with what it is for and how
            big a plot it needs. Picking one arms the field as a plot picker. */}
        {villageShop && S.questLayout === "village" && (
          <div onClick={()=>setVillageShop(false)} style={modalBox}>
            <div onClick={e=>e.stopPropagation()} style={C.sheet}>
              <div style={{fontSize:19,fontWeight:900,color:"#fff",marginBottom:3}}>Build</div>
              <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginBottom:15,
                lineHeight:1.55}}>
                Put up what you want, where you want it. Then assign the missions
                that belong in it — a hub takes several, the rest take one.
              </div>
              {VILLAGE_TYPES.filter(t=>!t.fixed).map(t=>{
                const art = buildingPortrait(t.id, 3, 1);
                const room = firstFreeSpot(data.village, t.id);
                return (
                  <button key={t.id} disabled={!room}
                    onClick={()=>{ setVillageShop(false); setVillageBuild(t.id);
                      setVillagePan(null); }}
                    style={{width:"100%",display:"flex",alignItems:"center",gap:12,
                      textAlign:"left",marginBottom:8,padding:"9px 11px",
                      background: room ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.015)",
                      border:`1px solid ${room ? LINE : "rgba(255,255,255,0.06)"}`,
                      borderRadius:14,cursor: room ? "pointer" : "not-allowed",
                      opacity: room ? 1 : 0.45,font:"inherit",color:"inherit"}}>
                    <svg viewBox={art.box} width="62" height="48"
                      preserveAspectRatio="xMidYMid meet"
                      style={{display:"block",flexShrink:0,borderRadius:9,
                        background:"rgba(0,0,0,0.3)"}}
                      dangerouslySetInnerHTML={{ __html: art.svg }}/>
                    <span style={{flex:1,minWidth:0}}>
                      <span style={{display:"block",fontSize:13,fontWeight:900,
                        color:"#fff"}}>{t.label}</span>
                      <span style={{display:"block",fontSize:9.5,color:DIM,
                        fontWeight:700,marginTop:2,lineHeight:1.45}}>{t.blurb}</span>
                      <span style={{display:"block",fontSize:9,color:FAINT,
                        fontWeight:800,marginTop:3,letterSpacing:0.4}}>
                        {t.w}×{t.d} PLOT{t.hub ? " · HUB" : ""}
                        {!room ? " · NO ROOM LEFT" : ""}
                      </span>
                    </span>
                  </button>
                );
              })}
              <button onClick={()=>setVillageShop(false)}
                style={{...C.btnSm,width:"100%",textAlign:"center",marginTop:6}}>CLOSE</button>
            </div>
          </div>
        )}

        {/* ══ ASSIGN MISSIONS TO A BUILDING ══ */}
        {villageAssign && S.questLayout === "village" && (()=>{
          const b = villagePlan.placed.find(x=>x.id===villageAssign);
          if (!b) return null;
          const ty = villageType(b.type);
          const mine = data.tasks.filter(t => t.buildingId === b.id);
          const free = data.tasks.filter(t => t.buildingId !== b.id
            && data.categories.find(c=>c.id===t.catId));
          const setHome = (tid, to) => {
            setData(cur=>{
              const tasks = cur.tasks.map(z=>z.id===tid ? { ...z, buildingId: to } : z);
              const n = { ...cur, tasks }; persistRaw(n); return n;
            });
            try { navigator.vibrate && navigator.vibrate(10); } catch {}
          };
          const RowM = ({t, inHere}) => {
            const where = inHere ? null
              : villagePlan.placed.find(x=>x.id===t.buildingId);
            return (
              <button onClick={()=>setHome(t.id, inHere ? null : b.id)}
                style={{width:"100%",display:"flex",alignItems:"center",gap:10,
                  textAlign:"left",marginBottom:6,padding:"9px 11px",font:"inherit",
                  background: inHere ? `${ty.accent}16` : "rgba(255,255,255,0.03)",
                  border:`1px solid ${inHere ? `${ty.accent}66` : LINE}`,
                  borderRadius:12,cursor:"pointer",color:"inherit"}}>
                <span style={{width:20,height:20,borderRadius:6,flexShrink:0,
                  display:"flex",alignItems:"center",justifyContent:"center",
                  fontSize:12,fontWeight:900,
                  background: inHere ? ty.accent : "rgba(255,255,255,0.08)",
                  color: inHere ? "#0b0d12" : FAINT}}>{inHere ? "\u2713" : "+"}</span>
                <span style={{flex:1,minWidth:0}}>
                  <span style={{display:"block",fontSize:12.5,fontWeight:800,color:"#fff",
                    whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                    {t.name}
                  </span>
                  {where && (
                    <span style={{display:"block",fontSize:9,color:FAINT,fontWeight:700,
                      marginTop:1.5}}>currently in the {villageType(where.type).label}</span>
                  )}
                </span>
                <span style={{flexShrink:0,fontSize:9,fontWeight:900,color:FAINT}}>
                  {diffShort(t.importance)}
                </span>
              </button>
            );
          };
          return (
            <div onClick={()=>setVillageAssign(null)} style={modalBox}>
              <div onClick={e=>e.stopPropagation()} style={C.sheet}>
                <div style={{fontSize:19,fontWeight:900,color:"#fff"}}>{ty.label}</div>
                <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginTop:3,
                  marginBottom:15,lineHeight:1.55}}>
                  {ty.hub
                    ? "A hub — put as many missions in here as you like."
                    : "Takes one mission. Assigning another moves the first out."}
                </div>
                {mine.length > 0 && (<>
                  <div style={C.label}>IN THIS BUILDING</div>
                  {mine.map(t=><RowM key={t.id} t={t} inHere={true}/>)}
                  <div style={{height:10}}/>
                </>)}
                <div style={C.label}>{mine.length ? "ADD ANOTHER" : "ASSIGN A MISSION"}</div>
                {free.length === 0 && (
                  <div style={{fontSize:10.5,color:FAINT,fontWeight:700,lineHeight:1.5,
                    marginBottom:10}}>
                    Every mission already has a home. Take one out of its building
                    first, or make a new mission.
                  </div>
                )}
                {free.map(t=><RowM key={t.id} t={t} inHere={false}/>)}
                <button onClick={()=>setVillageAssign(null)}
                  style={{...C.btn,width:"100%",textAlign:"center",marginTop:10}}>DONE</button>
              </div>
            </div>
          );
        })()}

        {/* ══ THE VILLAGE — the whole screen ══ */}
        {view==="dashboard" && S.questLayout === "village" && (()=>{
          const { buildings, tier, placed } = villagePlan;
          const { svg } = villageSvg(buildings, tier);
          // The field is the viewport, less the hotbar. dvh rather than vh so
          // the mobile browser's collapsing address bar does not leave a strip
          // of page showing under the village.
          const home = centre(VILLAGE_CENTRE.c, VILLAGE_CENTRE.r, 2, 2);
          const rawPan = villagePan || { x: home[0], y: home[1] };
          // The window on the world, in SVG units. Wider than it is tall reads
          // as a landscape; the exact numbers only set how much you can see.
          // With preserveAspectRatio "slice" the TALLER of the two ratios wins,
          // so on a phone it is VHIGH that decides how much world you see. At
          // 460 that was fourteen rows of tiles and a village of seven
          // buildings sat in a field of grass. 350 is about ten rows.
          const VWIDE = 320 * villageZoom, VHIGH = 400 * villageZoom;
          // The viewBox is drawn with "slice", which scales by whichever axis
          // needs MORE and crops the other. So the world actually on screen is
          // narrower than VWIDE asks for, and treating the viewBox as if it
          // filled the box put tap targets out by a third of a screen near the
          // edges. These are the real visible dimensions, in world units.
          const bw = villageBox.w || 390, bh = villageBox.h || 640;
          const vScale = Math.max(bw / VWIDE, bh / VHIGH);
          const SEEN_W = bw / vScale, SEEN_H = bh / vScale;
          // The map has edges. Scrolling past them forever meant the village
          // could be lost entirely and only the recentre button could find it
          // again. This stops the WINDOW at the ground's bounds, with a tile of
          // slack so the far corners are still reachable.
          const SLACK = TW;
          const gx0 = sx(0, VILLAGE_ROWS - 1), gx1 = sx(VILLAGE_COLS - 1, 0) + TW;
          const gy0 = 0, gy1 = sy(VILLAGE_COLS - 1, VILLAGE_ROWS - 1) + TH;
          const clamp = (v, lo, hi) => lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
          const pan = {
            x: clamp(rawPan.x, gx0 - SLACK + SEEN_W/2, gx1 + SLACK - SEEN_W/2),
            y: clamp(rawPan.y, gy0 - SLACK + SEEN_H*0.58, gy1 + SLACK - SEEN_H*0.42),
          };
          // The viewBox is centred on the same point either way; only the
          // cropping differs, so the window's own top-left is what everything
          // else measures from.
          const winX = pan.x - SEEN_W/2, winY = pan.y - SEEN_H*0.58;
          const vb = `${pan.x - VWIDE/2} ${pan.y - VHIGH*0.58} ${VWIDE} ${VHIGH}`;
          const kept = placed.filter(b=>b.cond > 0.66).length;
          const due = placed.filter(b=>b.due).length;

          // Two fingers down is a pinch, not a drag. Tracked by pointer id so a
          // second finger landing mid-drag takes over cleanly instead of
          // yanking the village sideways.
          const onDown = (e) => {
            const pts = pinchRef.current;
            pts.set(e.pointerId, { x:e.clientX, y:e.clientY });
            if (pts.size === 2) {
              const [a, b2] = [...pts.values()];
              panRef.current = null;
              pinchStart.current = {
                dist: Math.hypot(a.x - b2.x, a.y - b2.y) || 1, zoom: villageZoom };
              return;
            }
            panRef.current = { x:e.clientX, y:e.clientY, from:{...pan}, moved:false };
          };
          const onMove = (e) => {
            const pts = pinchRef.current;
            if (pts.has(e.pointerId)) pts.set(e.pointerId, { x:e.clientX, y:e.clientY });
            if (pts.size >= 2 && pinchStart.current) {
              const [a, b2] = [...pts.values()];
              const d = Math.hypot(a.x - b2.x, a.y - b2.y) || 1;
              // Fingers apart means closer in, so the zoom moves the other way.
              const z = pinchStart.current.zoom * (pinchStart.current.dist / d);
              setVillageZoom(Math.max(VZOOM_IN, Math.min(VZOOM_OUT, z)));
              return;
            }
            const st = panRef.current; if (!st) return;
            const dx = e.clientX - st.x, dy = e.clientY - st.y;
            if (!st.moved && dx*dx + dy*dy < 36) return;     // a tap, not a drag
            st.moved = true;
            setVillagePan({ x: st.from.x - dx/vScale, y: st.from.y - dy/vScale });
          };
          const onUp = (e) => {
            const pts = pinchRef.current;
            pts.delete(e.pointerId);
            if (pts.size < 2) pinchStart.current = null;
            if (pts.size > 0) { panRef.current = null; return; }  // a finger is still down
            const st = panRef.current; panRef.current = null;
            if (st && st.moved) return;              // that was a pan
            if (!villageBuild && !villageMove) return;
            // Which plot was tapped: screen point -> SVG units -> tile. Without
            // the inverse transform a tap could only ever hit something already
            // drawn, which is no use at all for putting a building on grass.
            const el = villageBoxRef.current;
            if (!el) return;
            const box = el.getBoundingClientRect();
            const X = winX + (e.clientX - box.left) / vScale;
            const Y = winY + (e.clientY - box.top) / vScale;
            const { c, r } = tileAtPoint(X, Y);
            if (villageMove) {
              const bld = (data.village||[]).find(x=>x.id===villageMove);
              if (!bld) { setVillageMove(null); return; }
              if (!canPlace(data.village, bld.type, c, r, bld.id)) {
                toast$("NO ROOM THERE", BAD); return;
              }
              setData(cur=>{ const n = { ...cur,
                village: moveBuilding(cur.village, villageMove, c, r) };
                persistRaw(n); return n; });
              setVillageMove(null);
              toast$("MOVED", GOOD);
              try { navigator.vibrate && navigator.vibrate(12); } catch {}
              return;
            }
            if (!canPlace(data.village, villageBuild, c, r)) {
              toast$("NO ROOM THERE", BAD); return;
            }
            const ty = villageType(villageBuild);
            setData(cur=>{ const n = { ...cur,
              village: placeBuilding(cur.village, villageBuild, c, r) };
              persistRaw(n); return n; });
            setVillageBuild(null);
            toast$(ty.label.toUpperCase() + " BUILT \u00b7 NOW ASSIGN A MISSION", GOOD);
            try { navigator.vibrate && navigator.vibrate([18,30,18]); } catch {}
          };

          // The character is PINNED to the screen, not to the ground. Placing him
          // on a tile meant he slid away as soon as you looked around and spent
          // most of the time off-screen — he is you, not scenery.

          return (
            <div ref={(el)=>{
                villageBoxRef.current = el;
                if (!el) return;
                const w = el.clientWidth, h = el.clientHeight;
                if (w && h && (w !== villageBox.w || h !== villageBox.h)) setVillageBox({ w, h });
              }} data-village="1"
              onPointerDown={onDown} onPointerMove={onMove}
              onPointerUp={onUp} onPointerCancel={onUp}
              style={{position:"relative", width:"100%",
                height:"calc(100dvh - env(safe-area-inset-bottom, 0px) - 86px)",
                minHeight:360, overflow:"hidden", cursor:"grab",
                touchAction:"none", userSelect:"none", WebkitUserSelect:"none",
                // Whatever shows past the edge of the ground is MORE GROUND, in the
                // same green as the mat. A sky gradient behind an isometric
                // field reads as the map floating in space.
                background: GROUND[Math.max(0, Math.min(GROUND.length-1, tier))].base}}>

              <svg viewBox={vb} width="100%" height="100%" preserveAspectRatio="xMidYMid slice"
                style={{display:"block", position:"absolute", inset:0}}
                dangerouslySetInnerHTML={{ __html: svg }}/>

              {/* The character, parked in the top-left under the rank bar.
                  He used to stand in the middle of the field, which put him
                  on top of whatever building you panned behind him — he is
                  you, not scenery, so he keeps out of the village's way. */}
              <div style={{position:"absolute", left:10, top:150,
                pointerEvents:"none", zIndex:3,
                filter:"drop-shadow(0 4px 9px rgba(0,0,0,0.55))",
                animation: charReact ? "charHit .45s ease-out" : undefined}}>
                <PixelCharacter level={wornLvl} character={cz} scale={2.2}
                  idle cosmetics={cosmetics} pet={pet}/>
              </div>

              {/* tap targets over the buildings */}
              {buildings.map(b=>{
                if (b.id === "__tower") return null;
                const hit = villageHit(b);
                const left = ((hit.cx - hit.w/2) - winX) / SEEN_W * 100;
                const top  = ((hit.cy - b.h - 6) - winY) / SEEN_H * 100;
                const wpc  = hit.w / SEEN_W * 100;
                // The box covers the BUILDING: from a little above its apex down
                // to the front of its footprint. The old figure added a flat 16
                // units per tile of footprint, which for a 2x2 hung a 215px
                // column of dead tap area below the thing and put its centre
                // somewhere over the hotbar.
                const hpc  = (b.h + 6 + (b.w + b.d) * (TH/2) / 2) / SEEN_H * 100;
                if (left < -40 || left > 140 || top < -40 || top > 140) return null;
                return (
                  <div key={b.id}
                    onPointerUp={(e)=>{
                      const st = panRef.current;
                      if (st && st.moved) return;              // that was a pan
                      e.stopPropagation();
                      setVillageOpen(b.id);
                    }}
                    style={{position:"absolute", left:`${left}%`, top:`${top}%`,
                      width:`${wpc}%`, height:`${hpc}%`, cursor:"pointer"}}/>
                );
              })}

              {/* ── THE HUD ──────────────────────────────────────────────────
                  Clash keeps its resources in a bar across the top and leaves
                  the rest of the screen to the village. Same here: rank, the
                  bar, and what the village needs. Nothing else. */}
              <div style={{position:"absolute", left:0, right:0,
                top:"calc(env(safe-area-inset-top, 0px) + 8px)", padding:"0 10px",
                pointerEvents:"none", display:"flex", flexDirection:"column", gap:6}}>
                <div style={{display:"flex", alignItems:"center", gap:7}}>
                  <div style={{background:GLASS_HEAVY, backdropFilter:"blur(12px)",
                    WebkitBackdropFilter:"blur(12px)", border:`1px solid ${T.accent}55`,
                    borderRadius:13, padding:"5px 10px", display:"flex",
                    alignItems:"center", gap:6, flexShrink:0}}>
                    <span style={{fontSize:11,fontWeight:900,color:T.accent}}>LV {level.lvl}</span>
                    <span style={{fontSize:10.5,fontWeight:800,color:"#fff",whiteSpace:"nowrap"}}>
                      {getTitle(data, level.lvl)}
                    </span>
                  </div>
                  <div style={{flex:1,minWidth:0}}/>
                  <button onClick={(e)=>{e.stopPropagation(); setTrialsOpen(true);}}
                    style={{pointerEvents:"auto", background:GLASS_HEAVY,
                      backdropFilter:"blur(12px)", WebkitBackdropFilter:"blur(12px)",
                      border:`1px solid ${LINE}`, borderRadius:13, padding:"5px 9px",
                      cursor:"pointer", display:"flex", alignItems:"center", gap:5,
                      flexShrink:0}}>
                    <span style={{fontSize:12,lineHeight:1}}>{"\u{1F3C5}"}</span>
                    <span style={{fontSize:9,fontWeight:900,letterSpacing:0.6,
                      color:DIM}}>BADGES</span>
                  </button>
                </div>
                {/* the rank bar, Clash-style: thin, always there */}
                <div ref={xpBarRef} style={{background:GLASS_HEAVY,
                  backdropFilter:"blur(12px)", WebkitBackdropFilter:"blur(12px)",
                  border:`1px solid ${LINE}`, borderRadius:11, padding:"6px 10px 7px",
                  animation: charReact ? "barHit .5s ease-out" : undefined}}>
                  <div style={{height:6,background:"rgba(0,0,0,0.38)",borderRadius:4,
                    overflow:"hidden"}}>
                    <div style={{height:"100%",width:`${lvlProgress}%`,
                      background: inReserve
                        ? `linear-gradient(90deg,${T.accent},#ffd873)`
                        : "linear-gradient(90deg,rgba(255,255,255,0.8),#ffffff)",
                      borderRadius:4, transition:"width .45s"}}/>
                  </div>
                  <div style={{display:"flex",alignItems:"center",gap:8,marginTop:5}}>
                    <span style={{fontSize:9,fontWeight:900,color:T.accent,
                      letterSpacing:0.5}}>
                      {GROUND[tier].name} · {kept}/{placed.length} KEPT
                    </span>
                    <span style={{flex:1}}/>
                    {due > 0 && (
                      <span style={{fontSize:9,fontWeight:900,color:"#ff6b4a",
                        letterSpacing:0.5}}>{due} NEED YOU</span>
                    )}
                    {due === 0 && placed.length > 0 && (
                      <span style={{fontSize:9,fontWeight:900,color:GOOD,
                        letterSpacing:0.5}}>ALL CLEAR</span>
                    )}
                  </div>
                </div>
              </div>

              {/* ── BUILD ─────────────────────────────────────────────────
                  The village starts empty, so this is the only way anything
                  gets into it. While a type is chosen the whole field becomes a
                  plot picker and the banner says so. */}
              {(villageBuild || villageMove) ? (
                <div style={{position:"absolute",left:10,right:10,
                  bottom:"calc(env(safe-area-inset-bottom, 0px) + 12px)",
                  background:GLASS_HEAVY,backdropFilter:"blur(14px)",
                  WebkitBackdropFilter:"blur(14px)",
                  border:`1px solid ${T.accent}77`,borderRadius:14,
                  padding:"11px 13px",display:"flex",alignItems:"center",gap:10}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:11.5,fontWeight:900,color:"#fff"}}>
                      {villageMove
                        ? "Tap a clear plot to move it"
                        : `Tap a clear plot for the ${villageType(villageBuild).label}`}
                    </div>
                    <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:2}}>
                      Drag first if you need to look around.
                    </div>
                  </div>
                  <button onClick={(e)=>{e.stopPropagation();
                    setVillageBuild(null); setVillageMove(null);}}
                    style={{flexShrink:0,background:"rgba(255,255,255,0.08)",
                      border:`1px solid ${LINE}`,borderRadius:10,color:DIM,
                      fontSize:9.5,fontWeight:900,letterSpacing:0.6,
                      padding:"8px 11px",cursor:"pointer"}}>CANCEL</button>
                </div>
              ) : (
                <div style={{position:"absolute",left:10,right:10,
                  bottom:"calc(env(safe-area-inset-bottom, 0px) + 12px)",
                  display:"flex",gap:8,alignItems:"center"}}>
                  <button onClick={(e)=>{e.stopPropagation(); setVillageShop(true);}}
                    style={{background:T.accent,border:"none",borderRadius:13,
                      color:"#0b0d12",fontSize:11,fontWeight:900,letterSpacing:0.8,
                      padding:"11px 15px",cursor:"pointer",
                      boxShadow:`0 4px 16px ${T.accent}55`}}>
                    + BUILD
                  </button>
                  {villagePlan.homeless.length > 0 && (
                    <div style={{flex:1,minWidth:0,background:GLASS_HEAVY,
                      backdropFilter:"blur(12px)",WebkitBackdropFilter:"blur(12px)",
                      border:`1px solid ${LINE}`,borderRadius:13,padding:"8px 11px"}}>
                      <div style={{fontSize:9.5,fontWeight:900,color:"#ffc46b",
                        letterSpacing:0.4}}>
                        {villagePlan.homeless.length} MISSION{villagePlan.homeless.length===1?"":"S"} WITH NO BUILDING
                      </div>
                      <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:1.5,
                        whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                        {villagePlan.homeless.map(t=>t.name).join(", ")}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* How far back you are standing. Pinch works too; these are for
                  the thumb that is already holding the phone. */}
              {!villageBuild && !villageMove && (
                <div style={{position:"absolute",right:10,
                  bottom:"calc(env(safe-area-inset-bottom, 0px) + 54px)",
                  display:"flex",flexDirection:"column",gap:6,zIndex:4}}>
                  {[["+", -1],["\u2212", 1]].map(([lab, dir])=>(
                    <button key={lab} onClick={(e)=>{ e.stopPropagation();
                        setVillageZoom(z=>Math.max(VZOOM_IN, Math.min(VZOOM_OUT,
                          +(z + dir * 0.35).toFixed(2)))); }}
                      style={{width:34,height:34,background:GLASS_HEAVY,
                        backdropFilter:"blur(12px)", WebkitBackdropFilter:"blur(12px)",
                        border:`1px solid ${LINE}`,borderRadius:11,color:DIM,
                        fontSize:17,fontWeight:900,lineHeight:1,cursor:"pointer",
                        display:"flex",alignItems:"center",justifyContent:"center"}}>
                      {lab}
                    </button>
                  ))}
                </div>
              )}

              {villagePan && !villageBuild && !villageMove && (
                <button onClick={(e)=>{e.stopPropagation(); setVillagePan(null);}}
                  style={{position:"absolute",right:10,
                    bottom:"calc(env(safe-area-inset-bottom, 0px) + 12px)",
                    background:GLASS_HEAVY, backdropFilter:"blur(12px)",
                    WebkitBackdropFilter:"blur(12px)",
                    border:`1px solid ${LINE}`,borderRadius:11,color:DIM,fontSize:9,
                    fontWeight:900,letterSpacing:0.8,padding:"6px 11px",cursor:"pointer"}}>
                  RECENTRE
                </button>
              )}

              {placed.length === 0 && !villageBuild && (
                <div style={{position:"absolute",left:20,right:20,top:"42%",
                  textAlign:"center",pointerEvents:"none"}}>
                  <div style={{fontSize:14,fontWeight:900,color:"#fff",
                    textShadow:"0 2px 10px rgba(0,0,0,0.85)"}}>
                    Empty ground
                  </div>
                  <div style={{fontSize:11,color:"rgba(255,255,255,0.88)",fontWeight:700,
                    lineHeight:1.6,marginTop:7,
                    textShadow:"0 2px 8px rgba(0,0,0,0.85)"}}>
                    Tap <span style={{color:T.accent,fontWeight:900}}>+ BUILD</span> to put
                    something up, then assign the missions that belong in it.
                    Keep them and it grows; let them slip and it falls apart.
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* ══ MISSIONS (HabitKit-style grid) ══ */}
        {view==="tasks" && (()=>{
          const wkMode = S.questWeekView==="week" ? "week" : "last7";
          const wk7 = wkMode==="week" ? weekDateKeys() : last7Keys();
          const todayK = dateKey();
          const sortedTasks = [...data.tasks]
            .filter(t=>t.catId && data.categories.find(c=>c.id===t.catId) && !isWeekly(t))
            .sort((a,b)=>(a.order??0)-(b.order??0));
          const weeklyList = data.tasks
            .filter(t=>t.catId && data.categories.find(c=>c.id===t.catId) && isWeekly(t))
            .sort((a,b)=>(a.order??0)-(b.order??0));
          return (
          <div style={{padding:"14px 16px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
              <div style={C.sectionTitle}>All Missions</div>
              <div style={{display:"flex",gap:8}}>
                <button style={{...C.btnSm,padding:"10px 14px",fontSize:11.5}} onClick={()=>{ setForecastDate(dateKey()); setView("forecast"); }}>📅 FORECAST</button>
                <button style={{...C.btn,padding:"10px 16px",fontSize:11.5}} onClick={()=>setView("addTask")}>+ NEW</button>
              </div>
            </div>
            {/* Day header (HabitKit style) */}
            <div style={{display:"flex",alignItems:"flex-end",gap:10,marginBottom:8,padding:"0 13px"}}>
              <div style={{display:"flex",background:"rgba(0,0,0,0.35)",borderRadius:12,padding:3,gap:2}}>
                {[["last7","Last 7"],["week","Mon–Sun"]].map(([v,l])=>(
                  <button key={v} onClick={()=>setSetting("questWeekView",v)}
                    style={{border:"none",cursor:"pointer",fontFamily:FONT,borderRadius:9,padding:"5px 10px",
                      fontSize:10,fontWeight:900,letterSpacing:0.3,
                      background: wkMode===v ? "rgba(255,255,255,0.9)" : "transparent",
                      color: wkMode===v ? "#111" : "rgba(255,255,255,0.6)",
                      textShadow: wkMode===v ? "none" : undefined}}>{l}</button>
                ))}
              </div>
              <div style={{flex:1}}/>
              <div style={{display:"flex",gap:4}}>
                {wk7.map(dk=>{
                  const d = new Date(dk+"T00:00:00");
                  const isT = dk===todayK;
                  return (
                    <div key={dk} style={{width:22,textAlign:"center"}}>
                      <div style={{fontSize:8.5,fontWeight:isT?900:700,color:isT?"#fff":FAINT}}>{DAYS[d.getDay()].slice(0,2)}</div>
                      <div style={{fontSize:8.5,fontWeight:isT?900:700,color:isT?"#fff":FAINT}}>{d.getDate()}</div>
                    </div>
                  );
                })}
              </div>
              <div style={{width:20}}/>
            </div>
            {sortedTasks.map((task,idx)=>{
              const cat = data.categories.find(c=>c.id===task.catId);
              const color = task.color || cat?.color || T.accent;
              const streak = getStreak(task);
              return (
                <div key={task.id}
                  onClick={()=>{ setDetailTaskId(task.id); setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                  style={{...C.glass,padding:"11px 13px",marginBottom:9,cursor:"pointer"}}>
                  {/* The name column here is only about 70px wide once the week
                      grid and the reorder arrows take their share, so the badge
                      strip gets the full width underneath instead. */}
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                  <div style={{width:38,height:38,borderRadius:12,flexShrink:0,background:`${color}33`,
                    display:"flex",alignItems:"center",justifyContent:"center",fontSize:17}}>
                    {iconFor(task,cat)}
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:13.5,fontWeight:800,color:"#fff",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",
                      display:"flex",alignItems:"center",gap:6}}>
                      <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis"}}>{task.name}</span>
                      {freezeDaysFor(task)>0 && <span style={{fontSize:11,flexShrink:0}}>❄</span>}
                    </div>
                    <div style={{fontSize:9,color:DIM,fontWeight:700,marginTop:2,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                      {!isLiveOn(task, today)
                        ? <span style={{color:T.accent,fontWeight:900}}>Starts {prettyDay(task.startDate)}</span>
                        : isWeekly(task)
                        ? <span><span style={{color,fontWeight:900}}>{weeklyDone(task,today)}/{weeklyTargetOf(task)} this week</span> · weekly</span>
                        : (scheduledDaysOn(task,today).length===7 ? "Every day" : scheduledDaysOn(task,today).map(d=>DAYS[d].slice(0,2)).join(" "))}
                      {(task.ramp||[]).length>0 && isLiveOn(task,today) && rampEntryOn(task,today) &&
                        <span style={{color:T.accent}}> · ramp wk {rampWeekIndex(task,today)+1}</span>}
                      {!isWeekly(task) && streak>=2 && <span style={{color:"#ffc46b"}}> · 🔥{streak}</span>}
                      {isWeekly(task) && weeklyStreak(task)>=1 && <span style={{color:"#ffc46b"}}> · 🔥{weeklyStreak(task)}w</span>}
                    </div>
                  </div>
                  <div style={{display:"flex",flexDirection:"column",gap:2,flexShrink:0}}>
                    <button onClick={e=>{e.stopPropagation(); moveTask(task.id,-1);}}
                      style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:6,color:idx===0?FAINT:"#fff",fontSize:9,cursor:"pointer",padding:"2px 5px",fontWeight:900}}>▲</button>
                    <button onClick={e=>{e.stopPropagation(); setEditTask({...task}); setView("editTask");}}
                      style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:6,color:DIM,fontSize:9,cursor:"pointer",padding:"2px 5px"}}>✎</button>
                    <button onClick={e=>{e.stopPropagation(); moveTask(task.id,1);}}
                      style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:6,color:idx===sortedTasks.length-1?FAINT:"#fff",fontSize:9,cursor:"pointer",padding:"2px 5px",fontWeight:900}}>▼</button>
                  </div>
                  </div>
                  <div style={{marginTop:9,display:"flex",alignItems:"center",
                    justifyContent:"space-between",gap:10}}>
                    <MissionBadges task={task} streak={isWeekly(task)?weeklyStreak(task):streak} align="start"/>
                  <div style={{display:"flex",gap:4,flexShrink:0}}>
                    {wk7.map(dk=>{
                      const wk = isWeekly(task);
                      const sched = wk ? true : isScheduledOn(task, dk);
                      const done = wk ? (getReps(task,dk)>0) : isCompletedOn(task, dk);
                      const partial = !wk && !done && getReps(task, dk) > 0;
                      const isT = dk===todayK;
                      const future = dk > todayK;
                      // Strong, legible states:
                      //  done = solid color · scheduled (not done) = bright tinted w/ outline · rest day = dim flat
                      let bg, brd;
                      if (done) { bg = color; brd = "none"; }
                      else if (partial) { bg = `${color}77`; brd = `1.5px solid ${color}`; }
                      else if (sched) { bg = `${color}3a`; brd = `1.5px solid ${color}aa`; }
                      else { bg = "rgba(255,255,255,0.05)"; brd = "1.5px solid rgba(255,255,255,0.08)"; }
                      return (
                        <button key={dk}
                          onClick={e=>{ e.stopPropagation(); if (dk<=todayK) toggleDay(task.id, dk); }}
                          style={{
                            width:22,height:22,borderRadius:7,padding:0,cursor:dk<=todayK?"pointer":"default",
                            background: bg, border: brd, boxSizing:"border-box",
                            opacity: future && !sched ? 0.5 : future ? 0.8 : 1,
                            boxShadow: done ? `0 0 8px ${color}88` : "none",
                            outline: isT ? "2px solid #ffffff" : "none", outlineOffset: isT ? "1px" : 0,
                          }}/>
                      );
                    })}
                  </div>
                  </div>
                </div>
              );
            })}
            {/* FORBIDDEN — lives down here rather than on the home page.
                It is a list of things NOT to do, so it does not belong among
                the day's missions competing for attention; it reads better as
                the last thing on the missions page, just above the weeklies. */}
            {todayVices.length>0 && (
              <div style={{...C.glass,padding:"11px 13px",marginBottom:11,
                border:`1px solid ${BAD}44`}}>
                <div style={{...C.label,color:BAD,marginBottom:3}}>⛔ FORBIDDEN</div>
                <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginBottom:9,lineHeight:1.45}}>
                  Scored like any other mission, the other way round. Leave one alone
                  and it pays tonight; give in and it takes a whole rank on the spot,
                  and the day is no longer perfect.
                </div>
                {todayVices.map(t=>{
                  const vc = data.categories.find(c=>c.id===t.catId);
                  const clean = cleanDays(t, today);
                  const slips = getReps(t, today);
                  return (
                    <div key={t.id} style={{display:"flex",alignItems:"center",gap:10,
                      padding:"7px 0",borderTop:`1px solid ${LINE}`}}>
                      <span style={{fontSize:17,flexShrink:0}}>{iconFor(t,vc)}</span>
                      <span style={{flex:1,minWidth:0}}>
                        <span style={{display:"block",fontSize:13,fontWeight:800,
                          color: slips>0 ? DIM : "#fff",
                          textDecoration: slips>0 ? "line-through" : "none",
                          whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{t.name}</span>
                        <span style={{display:"block",fontSize:9.5,fontWeight:800,marginTop:1,
                          color: slips>0 ? BAD : GOOD}}>
                          {slips>0
                            ? (((t.slipDemoted||{})[today])
                                ? "Slipped \u00b7 a rank taken \u00b7 UNDO puts it back"
                                : "Slipped \u00b7 no rank left to take")
                            : `Holding \u00b7 +${xpInt(taskGainOn(t, today)/36*100)} XP tonight`
                              + (clean>0 ? ` \u00b7 ${clean}d clean` : "")}
                        </span>
                      </span>
                      <button onClick={()=> slips>0
                          ? addRep(t.id, today)
                          : setConfirmBox({type:"vice",id:t.id,name:t.name})}
                        style={{flexShrink:0,padding:"8px 13px",borderRadius:BLOCK?0:11,
                          border:`1px solid ${slips>0?GOOD+"77":BAD+"77"}`,
                          background: slips>0 ? "rgba(52,211,153,0.14)" : "rgba(232,51,58,0.16)",
                          color: slips>0 ? GOOD : "#ff8a7a",fontFamily:FONT,fontWeight:900,
                          fontSize:10,letterSpacing:0.6,cursor:"pointer"}}>
                        {slips>0 ? "UNDO" : "I SLIPPED"}</button>
                    </div>
                  );
                })}
              </div>
            )}
            {weeklyList.length>0 && (
              <>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",margin:"20px 2px 11px"}}>
                  <div style={C.sectionTitle}>This Week</div>
                  <div style={{fontSize:11,color:DIM,fontWeight:800}}>
                    {weeklyList.filter(t=>weeklyMet(t,today)).length} of {weeklyList.length} done
                  </div>
                </div>
                {(()=>{ const ids=weeklyList.map(t=>t.id); return weeklyList.map(task=><WeeklyCard key={task.id} task={task} showReorder siblingIds={ids}/>); })()}
                <div style={{fontSize:9,color:FAINT,textAlign:"center",fontWeight:700,marginTop:-2,marginBottom:4}}>
                  TAP THE RING TO LOG ONE · DO THESE ANY DAYS YOU LIKE
                </div>
              </>
            )}
            {orphanTasks.length>0 && (
              <div style={{...C.glass,marginTop:12,border:"1.5px solid #ffc46b66"}}>
                <div style={{...C.label,color:"#ffc46b"}}>NEEDS A CATEGORY</div>
                {orphanTasks.map(t=>(
                  <div key={t.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0"}}>
                    <div style={{flex:1,fontSize:13.5,color:"#fff",fontWeight:600}}>{t.name}</div>
                    <select style={{...C.select,width:140,padding:"9px 11px",fontSize:12.5}} value=""
                      onChange={e=>{ if(e.target.value) update({...data, tasks:data.tasks.map(x=>x.id===t.id?{...x,catId:e.target.value}:x)}); }}>
                      <option value="">Assign...</option>
                      <option value="xp">🌀 XP</option>
                    </select>
                    <button onClick={()=>setConfirmBox({type:"task",id:t.id,name:t.name})}
                      style={{background:"none",border:"none",color:FAINT,fontSize:16,cursor:"pointer"}}>✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
          );
        })()}

        {/* ══ ADD / EDIT MISSION ══ */}
        {(view==="addTask"||view==="editTask") && (()=> {
          const isEdit = view==="editTask";
          const t = isEdit ? editTask : newTask;
          const set = isEdit ? (u)=>setEditTask({...editTask,...u}) : (u)=>setNewTask({...newTask,...u});
          if (!t) return null;
          return (
            <div style={{padding:"14px 16px"}}>
              <div style={{...C.sectionTitle,marginBottom:12}}>{isEdit?"Edit Mission":"New Mission"}</div>
              <div style={C.glass}>
                <div style={C.label}>MISSION NAME</div>
                <input style={C.input} value={t.name} placeholder="e.g. Morning run"
                  onChange={e=>set({name:e.target.value})}/>
                <div style={{...C.label,marginTop:16}}>ICON <span style={{color:FAINT}}>· shown inside the hold circle</span></div>
                <div style={{display:"flex",flexWrap:"wrap",gap:6,maxHeight:132,overflowY:"auto",
                  background:"rgba(0,0,0,0.2)",padding:8,borderRadius:BLOCK?0:14}}>
                  <input value={t.icon||""} onChange={e=>set({icon:e.target.value.slice(0,4)})}
                    placeholder="type any emoji"
                    style={{...C.input,width:140,padding:"7px 10px",fontSize:15,marginRight:4}}/>
                  <button onClick={()=>set({icon:""})}
                    style={{height:34,padding:"0 10px",borderRadius:BLOCK?0:10,cursor:"pointer",fontFamily:FONT,
                      fontSize:9.5,fontWeight:900,color:"#fff",background:"rgba(255,255,255,0.08)",
                      border:!t.icon?"2px solid #fff":"1px solid rgba(255,255,255,0.2)"}}>AUTO</button>
                  {QUEST_ICONS.map(ic=>(
                    <button key={ic} onClick={()=>set({icon:ic})}
                      style={{width:34,height:34,borderRadius:BLOCK?0:10,cursor:"pointer",fontSize:17,padding:0,
                        background:"rgba(255,255,255,0.08)",lineHeight:1,
                        border:t.icon===ic?"2px solid #fff":"1px solid rgba(255,255,255,0.2)"}}>{ic}</button>
                  ))}
                </div>
                <div style={{fontSize:9.5,color:FAINT,marginTop:6,fontWeight:700}}>Tap the box and use your keyboard's emoji key for anything not listed</div>
                {/* ── GOALS: hold a streak, awaken an eye. Six per mission, so three
                       dojutsu can be earned one pupil at a time. ── */}
                <div style={{...C.label,marginTop:16}}>GOALS <span style={{color:FAINT}}>· optional</span></div>
                {(t.goals||[]).map((g,gi)=>{
                  const e = eyeById(g.eye);
                  const side = goalSide(g);
                  // Awakened only once it is in every eye this goal covers.
                  const have = sideSlots(side).every(lr=>eyeOwnedOn(data.wallet, g.eye, lr));
                  const cur = t.id ? getStreak(t) : 0;
                  const setGoal = (patch) => set({goals:(t.goals||[]).map((x,i)=>i===gi?{...x,...patch}:x)});
                  let q2 = 0;
                  return (
                    <div key={gi} style={{background:"rgba(0,0,0,0.2)",padding:11,borderRadius:BLOCK?0:14,marginBottom:8}}>
                      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}>
                        <div style={{fontSize:9,fontWeight:900,letterSpacing:1,color:FAINT}}>
                          GOAL {gi+1} <span style={{color:T.accent}}>· {SIDE_LABEL[side]}</span>
                        </div>
                        <div style={{flex:1}}/>
                        <button onClick={()=>set({goals:(t.goals||[]).filter((_,i)=>i!==gi)})}
                          style={{...C.btnSm,padding:"5px 10px",fontSize:10,color:BAD}}>REMOVE</button>
                      </div>
                      <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                        {EYES.map(ey=>{
                          const on = g.eye===ey.id;
                          const ownedEye = eyeOwnedAny(data.wallet, ey.id);
                          let q1 = 0;
                          return (
                            <button key={ey.id} onClick={()=>setGoal({eye:ey.id})}
                              style={{width:38,height:38,padding:0,borderRadius:BLOCK?0:10,cursor:"pointer",
                                background:"rgba(255,255,255,0.08)",position:"relative",
                                border:on?"2px solid #fff":"1px solid rgba(255,255,255,0.2)"}}>
                              <svg width="28" height="28" viewBox="0 0 28 28" style={{display:"block",margin:"0 auto"}}>
                                {drawEye([], ey.id, 14, 14, 12, ()=>q1++)}
                              </svg>
                              {ownedEye && <span style={{position:"absolute",top:-6,right:-4,fontSize:10}}>✓</span>}
                            </button>
                          );
                        })}
                      </div>
                      <div style={{display:"flex",alignItems:"center",gap:12,marginTop:12}}>
                        <svg width="42" height="42" viewBox="0 0 42 42" style={{flexShrink:0}}>
                          {drawEye([], g.eye, 21, 21, 18, ()=>q2++)}
                        </svg>
                        <div style={{width:92,height:72,overflow:"hidden",position:"relative",flexShrink:0,
                          borderRadius:BLOCK?0:12,background:"rgba(0,0,0,0.3)",border:`1px solid ${LINE}`}}>
                          <div style={{position:"absolute",left:-64,top:-18}}>
                            <PixelCharacter level={wornLvl===3 ? 2 : wornLvl} character={cz} scale={9}
                              cosmetics={{...cosmetics,
                                eyeL: side==="right" ? null : g.eye,
                                eyeR: side==="left"  ? null : g.eye}}/>
                          </div>
                        </div>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:13,fontWeight:900,color:"#fff"}}>{e ? e.name : ""}</div>
                          <div style={{fontSize:9.5,color:have?GOOD:FAINT,fontWeight:800,marginTop:3}}>
                            {have ? "✓ awakened"
                                  : t.id ? `${cur} / ${g.days} days` : "starts once saved"}
                          </div>
                        </div>
                      </div>
                      <div style={{...C.label,marginTop:12,marginBottom:6}}>WHICH EYE</div>
                      <div style={{display:"flex",gap:6}}>
                        {["left","both","right"].map(sd=>(
                          <button key={sd} onClick={()=>setGoal({side:sd})}
                            style={{flex:1,padding:"10px 0",borderRadius:BLOCK?0:12,cursor:"pointer",
                              fontFamily:FONT,fontWeight:900,fontSize:10.5,letterSpacing:0.5,
                              border: side===sd ? "2px solid #fff" : `1px solid ${LINE}`,
                              background: side===sd ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.25)",
                              color: side===sd ? "#fff" : DIM}}>{SIDE_LABEL[sd]}</button>
                        ))}
                      </div>
                      <div style={{fontSize:9.5,color:FAINT,marginTop:6,fontWeight:700,lineHeight:1.45}}>
                        As you look at him. Two goals can fill one eye each, so you end up
                        with a different dojutsu on either side.
                      </div>
                      <div style={{...C.label,marginTop:12,marginBottom:6}}>
                        HOLD A STREAK OF <span style={{color:"#fff"}}>{g.days}</span> {g.days===1?"DAY":"DAYS"}
                      </div>
                      <input type="range" min="1" max="30" step="1" value={g.days}
                        onChange={ev=>setGoal({days:parseInt(ev.target.value)})}
                        style={{width:"100%",accentColor:T.accent}}/>
                      {/* UPKEEP — one line when it is off, so six goals stacked
                          up do not turn into a wall of sliders. */}
                      {(()=>{
                        const lossOn = goalLossOn(g), lossD = goalLossDays(g);
                        const missed = t.id ? missedStreak(t, today) : 0;
                        return (
                          <div style={{marginTop:12,borderRadius:BLOCK?0:12,padding:"10px 11px",
                            background: lossOn ? "rgba(232,51,58,0.14)" : "rgba(0,0,0,0.26)",
                            border:`1px solid ${lossOn ? BAD+"77" : LINE}`}}>
                            <div onClick={()=>setGoal({lossOn:!lossOn})}
                              style={{display:"flex",alignItems:"center",gap:10,cursor:"pointer"}}>
                              <span style={{flex:1,minWidth:0}}>
                                <span style={{display:"block",fontSize:11,fontWeight:900,
                                  letterSpacing:0.6,color: lossOn ? BAD : "#fff"}}>
                                  THIS EYE CAN BE LOST
                                </span>
                                <span style={{display:"block",fontSize:9.5,color:DIM,fontWeight:700,
                                  marginTop:2,lineHeight:1.4}}>
                                  {lossOn
                                    ? `Miss ${lossD} day${lossD>1?"s":""} in a row and it is taken back.`
                                    : "Off \u2014 once awakened, it is yours for good."}
                                </span>
                              </span>
                              <span style={{width:42,height:24,borderRadius:12,flexShrink:0,position:"relative",
                                background: lossOn ? BAD : "rgba(255,255,255,0.16)",transition:"background .2s"}}>
                                <span style={{position:"absolute",top:3,left: lossOn ? 21 : 3,width:18,height:18,
                                  borderRadius:"50%",background:"#fff",transition:"left .2s",
                                  boxShadow:"0 2px 6px rgba(0,0,0,0.4)"}}/>
                              </span>
                            </div>
                            {lossOn && (
                              <>
                                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4,marginTop:10}}>
                                  {Array.from({length:GOAL_LOSS_MAX},(_,i)=>i+1).map(n=>(
                                    <button key={n} onClick={()=>setGoal({lossDays:n})}
                                      style={{height:26,borderRadius:7,padding:0,fontFamily:FONT,
                                        fontWeight:900,fontSize:10,cursor:"pointer",
                                        border: lossD===n ? `2px solid ${BAD}` : `1px solid ${LINE}`,
                                        background: lossD===n ? BAD+"33" : "rgba(0,0,0,0.3)",
                                        color: lossD===n ? "#ff8a7a" : "#fff"}}>{n}</button>
                                  ))}
                                </div>
                                <div style={{fontSize:9.5,fontWeight:800,marginTop:8,
                                  color: missed>=lossD ? BAD : missed>0 ? "#ffc46b" : FAINT}}>
                                  {missed>0
                                    ? `\u26a0 ${missed} missed in a row \u00b7 ${Math.max(0, lossD-missed)} to go`
                                    : "On track \u2014 nothing missed."}
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })}
                {(t.goals||[]).length < MAX_GOALS && (
                  <button onClick={()=>{
                      const gs = t.goals||[];
                      const last = gs[gs.length-1];
                      const lastSide = last ? goalSide(last) : null;
                      // Finishing a pair is the common next move, so after a
                      // one-eyed goal the new one defaults to the same dojutsu
                      // in the other eye.
                      const next = (lastSide === "left" || lastSide === "right")
                        ? { eye:last.eye, days:last.days, side: lastSide === "left" ? "right" : "left" }
                        : { eye:EYES[Math.min(EYES.length-1, gs.length)].id,
                            days: gs.length ? 15 : 3, side:"both" };
                      set({goals:[...gs, next]});
                    }}
                    style={{...C.btnSm,width:"100%",padding:"12px"}}>
                    ＋ {(t.goals||[]).length ? "ADD ANOTHER GOAL" : "ADD A GOAL"}
                  </button>
                )}

                <div style={{...C.label,marginTop:16}}>MISSION COLOR</div>
                <div style={{display:"flex",gap:7,flexWrap:"wrap",alignItems:"center"}}>
                  <button onClick={()=>set({color:null})}
                    style={{height:30,padding:"0 12px",borderRadius:15,border:!t.color?"2.5px solid #fff":"2px solid rgba(255,255,255,0.2)",
                      background:"rgba(0,0,0,0.25)",color:"#fff",fontSize:10,fontWeight:900,cursor:"pointer",fontFamily:FONT}}>AUTO</button>
                  {CAT_COLORS.map(col=>(
                    <button key={col} onClick={()=>set({color:col})}
                      style={{width:30,height:30,borderRadius:"50%",background:col,cursor:"pointer",
                        border:t.color===col?"3px solid #fff":"2px solid rgba(255,255,255,0.2)",padding:0}}/>
                  ))}
                </div>
                <div style={{fontSize:9.5,color:FAINT,marginTop:6,fontWeight:700}}>AUTO uses the category's color</div>
                <div style={{marginTop:16}}>
                  <ImportanceBlock value={t.importance??5} onChange={v=>set({importance:v})} cursed={!!t.curse}/>
                  <CurseBlock on={!!t.curse} onChange={v=>set({curse:v})}/>
                  <ViceBlock on={!!t.vice} onChange={v=>set({vice:v})}/>
                </div>
                <div style={{...C.label,marginTop:16}}>FREQUENCY</div>
                <div style={{display:"flex",gap:8,marginBottom:4}}>
                  <button style={C.chip((t.freq||"daily")==="daily")} onClick={()=>set({freq:"daily"})}>SCHEDULED DAYS</button>
                  <button style={C.chip(t.freq==="weekly")} onClick={()=>set({freq:"weekly"})}>X PER WEEK</button>
                </div>
                <div style={{fontSize:9.5,color:FAINT,marginBottom:8,fontWeight:700,lineHeight:1.4}}>
                  {t.freq==="weekly"
                    ? "Do it any days you like — hit your weekly target to reach 100%."
                    : "Pick the exact days this mission is due each week."}
                </div>
                {t.freq==="weekly" ? (
                  <>
                    <div style={{...C.label,marginTop:8}}>TIMES PER WEEK: <span style={{color:"#fff"}}>{t.weeklyTarget||3}</span></div>
                    <div style={{display:"flex",gap:7,flexWrap:"wrap",alignItems:"center",marginBottom:8}}>
                      {[1,2,3,5,7,10,15,20].map(n=>(
                        <button key={n} onClick={()=>set({weeklyTarget:n})}
                          style={{height:34,minWidth:38,padding:"0 10px",borderRadius:13,cursor:"pointer",fontFamily:FONT,fontWeight:900,fontSize:12.5,
                            border:(t.weeklyTarget||3)===n?"2.5px solid #fff":"2px solid rgba(255,255,255,0.2)",
                            background:(t.weeklyTarget||3)===n?"rgba(255,255,255,0.16)":"rgba(0,0,0,0.25)",color:"#fff"}}>{n}</button>
                      ))}
                    </div>
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <span style={{fontSize:11,color:DIM,fontWeight:700}}>Custom:</span>
                      <input type="number" min="1" max="999" value={t.weeklyTarget||3}
                        onChange={e=>{ const v=parseInt(e.target.value); set({weeklyTarget: isNaN(v)?1:Math.max(1,Math.min(999,v))}); }}
                        style={{...C.input,width:90,padding:"10px 12px",textAlign:"center"}}/>
                      <span style={{fontSize:11,color:FAINT,fontWeight:700}}>per week</span>
                    </div>
                    <div style={{fontSize:9.5,color:FAINT,marginTop:8,fontWeight:700,lineHeight:1.4}}>
                      Tap to log each one as you do it — great for goals like "20 job applications a week."
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{...C.label,marginTop:8}}>TIMES PER DAY: <span style={{color:"#fff"}}>{t.targetReps||1}</span></div>
                    <input type="range" min="1" max="20" step="1" value={t.targetReps||1}
                      onChange={e=>set({targetReps:parseInt(e.target.value)})}
                      style={{width:"100%",accentColor:"#ffffff"}}/>
                    <div style={{...C.label,marginTop:16}}>SCHEDULED DAYS</div>
                    <div style={{display:"flex",gap:6,justifyContent:"space-between"}}>
                      {DAYS.map((d,i)=>(
                        <button key={d} style={C.dayBtn((t.days||[]).includes(i))}
                          onClick={()=>{
                            const days = (t.days||[]).includes(i) ? t.days.filter(x=>x!==i) : [...(t.days||[]),i];
                            set({days});
                          }}>{d.slice(0,2).toUpperCase()}</button>
                      ))}
                    </div>
                  </>
                )}
                {/* ── START DATE + RAMP — folded away until you want it ───── */}
                {(()=>{
                  const wk = t.freq === "weekly";
                  const ramp = Array.isArray(t.ramp) ? t.ramp : [];
                  const summary = (!t.startDate && !ramp.length) ? "OFF"
                    : [t.startDate ? prettyDay(t.startDate) : null,
                       ramp.length ? `${ramp.length}-WEEK RAMP` : null].filter(Boolean).join(" · ");
                  const setRamp = (i, patch) => set({ ramp: ramp.map((w,j)=> j===i ? {...w, ...patch} : w) });
                  // Each new week starts one step harder than the last, so the
                  // default behaviour of tapping ADD WEEK is an actual ramp.
                  const addWeek = () => {
                    const prev = ramp[ramp.length-1];
                    let next;
                    if (wk) {
                      const base = prev ? prev.target : Math.max(1, Math.ceil((t.weeklyTarget||3)/2));
                      next = { target: Math.min(t.weeklyTarget||999, base + (prev?1:0)) };
                    } else {
                      const all = (t.days||[]);
                      if (!prev) next = { days: all.slice(0, Math.max(1, Math.ceil(all.length/2))) };
                      else {
                        const grow = all.find(d=>!prev.days.includes(d));
                        next = { days: grow===undefined ? [...prev.days] : [...prev.days, grow].sort() };
                      }
                    }
                    // A ramp is measured from the start date, so make sure there is one.
                    set({ ramp:[...ramp, next], startDate: t.startDate || today });
                  };
                  return (
                    <div style={{marginTop:18}}>
                      <button onClick={()=>setRampOpen(o=>!o)}
                        style={{...C.btnSm,width:"100%",padding:"13px 14px",display:"flex",
                          alignItems:"center",gap:10,textAlign:"left"}}>
                        <span style={{fontSize:15}}>⏳</span>
                        <span style={{flex:1,fontSize:11.5,fontWeight:900,letterSpacing:0.4}}>START DATE &amp; RAMP</span>
                        <span style={{fontSize:9.5,fontWeight:900,
                          color: summary==="OFF" ? FAINT : T.accent}}>{summary}</span>
                        <span style={{fontSize:12,color:FAINT}}>{rampOpen?"▴":"▾"}</span>
                      </button>
                      {rampOpen && (
                        <div style={{...C.glass,marginTop:8}}>
                          <div style={C.label}>STARTS</div>
                          <div style={{display:"flex",gap:8,alignItems:"center"}}>
                            <input type="date" value={t.startDate || ""}
                              onChange={e=>set({startDate: e.target.value || null})}
                              style={{...C.input,flex:1,padding:"11px 13px",colorScheme:"dark"}}/>
                            <button onClick={()=>set({startDate:null, ramp:[]})}
                              style={{...C.btnSm,padding:"11px 14px",fontSize:10.5}}>TODAY</button>
                          </div>
                          <div style={{fontSize:9.5,color:FAINT,marginTop:7,fontWeight:700,lineHeight:1.45}}>
                            {t.startDate && t.startDate > today
                              ? "Stays off your Home page until then, and costs you nothing in the meantime."
                              : "Live right away. Pick a date to hold it back until then."}
                          </div>

                          <div style={{...C.label,marginTop:16,marginBottom:6}}>EASE IN</div>
                          <div style={{fontSize:9.5,color:FAINT,marginBottom:10,fontWeight:700,lineHeight:1.45}}>
                            {wk ? "Set a smaller target for the first weeks and build up."
                                : "Set fewer days for the first weeks and build up."}
                          </div>
                          {ramp.map((w,i)=>(
                            <div key={i} style={{background:"rgba(0,0,0,0.25)",borderRadius:14,
                              padding:"10px 12px",marginBottom:8,border:`1px solid ${LINE}`}}>
                              <div style={{display:"flex",alignItems:"center",marginBottom:8}}>
                                <span style={{flex:1,fontSize:10.5,fontWeight:900,color:T.accent,letterSpacing:0.6}}>
                                  WEEK {i+1}
                                </span>
                                <button onClick={()=>set({ramp: ramp.filter((_,j)=>j!==i)})}
                                  style={{...C.btnSm,padding:"5px 10px",fontSize:10,color:BAD}}>REMOVE</button>
                              </div>
                              {wk ? (
                                <div style={{display:"flex",alignItems:"center",gap:9}}>
                                  <button onClick={()=>setRamp(i,{target:Math.max(1,(w.target||1)-1)})}
                                    style={{...C.btnSm,padding:"9px 15px",fontSize:14,fontWeight:900}}>−</button>
                                  <div style={{flex:1,textAlign:"center"}}>
                                    <div style={{fontSize:19,fontWeight:900,color:"#fff"}}>{w.target||1}</div>
                                    <div style={{fontSize:8.5,color:FAINT,fontWeight:800}}>PER WEEK</div>
                                  </div>
                                  <button onClick={()=>setRamp(i,{target:Math.min(999,(w.target||1)+1)})}
                                    style={{...C.btnSm,padding:"9px 15px",fontSize:14,fontWeight:900}}>＋</button>
                                </div>
                              ) : (
                                <div style={{display:"flex",gap:5,justifyContent:"space-between"}}>
                                  {DAYS.map((d,di)=>{
                                    const on = (w.days||[]).includes(di);
                                    return (
                                      <button key={d} onClick={()=>setRamp(i,{days: on
                                          ? (w.days||[]).filter(x=>x!==di)
                                          : [...(w.days||[]), di]})}
                                        style={{flex:1,height:32,borderRadius:10,padding:0,cursor:"pointer",
                                          fontFamily:FONT,fontWeight:900,fontSize:9.5,
                                          border: on ? "2px solid #fff" : `1px solid ${LINE}`,
                                          background: on ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.3)",
                                          color: on ? "#fff" : DIM}}>{d.slice(0,2).toUpperCase()}</button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          ))}
                          {ramp.length < RAMP_MAX_WEEKS && (
                            <button onClick={addWeek} style={{...C.btnSm,width:"100%",padding:"12px"}}>
                              ＋ {ramp.length ? `ADD WEEK ${ramp.length+1}` : "ADD WEEK 1"}
                            </button>
                          )}
                          {/* The commonest question about a ramp is "and then
                              what?", so the steady state is spelled out with
                              its actual days rather than described. */}
                          {ramp.length ? (
                            <div style={{marginTop:12,padding:"10px 12px",borderRadius:14,
                              background:"rgba(255,255,255,0.06)",border:`1px solid ${LINE}`}}>
                              <div style={{fontSize:9.5,fontWeight:900,color:T.accent,letterSpacing:0.6}}>
                                WEEK {ramp.length+1} ONWARD — FOREVER
                              </div>
                              <div style={{fontSize:11.5,fontWeight:800,color:"#fff",marginTop:4}}>
                                {wk
                                  ? `${t.weeklyTarget||1}× per week`
                                  : ((t.days||[]).length === 7 ? "Every day"
                                     : (t.days||[]).length === 0 ? "No days picked yet"
                                     : (t.days||[]).slice().sort().map(d=>DAYS[d].slice(0,2).toUpperCase()).join(" "))}
                              </div>
                              <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginTop:3,lineHeight:1.45}}>
                                The ramp stops and it settles onto the normal schedule you set above.
                              </div>
                            </div>
                          ) : (
                            <div style={{fontSize:9.5,color:FAINT,marginTop:10,fontWeight:700,lineHeight:1.45}}>
                              Up to {RAMP_MAX_WEEKS} weeks. Leave it empty and the mission uses the {wk?"target":"days"} above from day one.
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div style={{display:"flex",gap:8,marginTop:20}}>
                  <button style={{...C.btnSm,flex:1,padding:"14px"}} onClick={()=>{isEdit?setEditTask(null):null; setView("tasks");}}>CANCEL</button>
                  {isEdit && (
                    <button style={{...C.btnSm,flex:1,padding:"14px",color:BAD}}
                      onClick={()=>setConfirmBox({type:"task",id:t.id,name:t.name})}>DELETE</button>
                  )}
                  <button style={{...C.btn,flex:1,padding:"14px"}} onClick={isEdit?saveEditTask:addTask}>
                    {isEdit?"SAVE":"CREATE"}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* ══ BOARD (Reminders hub + draggable kanban) ══ */}
        {/* ══ DOWNTIME LOG ══ */}
        {view==="downtime" && S.downtimeEnabled!==false && (()=>{
          const back = (n)=>{ const d=dayNow(); d.setDate(d.getDate()-n); return dateKey(d); };
          const ranges = [
            { k:"day",   lab:"TODAY",        from: today,     to: today },
            { k:"week",  lab:"7 DAYS",       from: back(6),   to: today },
            { k:"month", lab:"30 DAYS",      from: back(29),  to: today },
          ];
          const r = ranges.find(x=>x.k === (S.dtRange||"week")) || ranges[1];
          const { byApp, grand } = downtimeTotals(data, r.from, r.to);
          const days = Math.max(1, Math.round((new Date(r.to+"T00:00:00") - new Date(r.from+"T00:00:00"))/86400000) + 1);
          const worst = Math.max(1, ...TIME_SINKS.map(k=>byApp[k.id].total));
          // the calendar
          const cur = dtCursor || { y: dayNow().getFullYear(), m: dayNow().getMonth() };
          const byDay = downtimeByDay(data, cur.y, cur.m);
          const first = new Date(cur.y, cur.m, 1);
          const dim = new Date(cur.y, cur.m+1, 0).getDate();
          const lead = first.getDay();
          const peak = Math.max(1, ...Object.values(byDay).map(v=>v.total));
          const monthTotal = Object.values(byDay).reduce((a,v)=>a+v.total, 0);
          const monthPass  = Object.values(byDay).reduce((a,v)=>a+v.pass, 0);
          return (
            <div style={{padding:"14px 16px"}}>
              {/* WHAT IT ADDS UP TO */}
              <div style={{...C.glass,marginBottom:12}}>
                <div style={{display:"flex",gap:6,marginBottom:12}}>
                  {ranges.map(x=>(
                    <button key={x.k} onClick={()=>setSetting("dtRange", x.k)}
                      style={{flex:1,padding:"8px 0",borderRadius:BLOCK?0:9,fontFamily:FONT,
                        fontSize:9.5,fontWeight:900,letterSpacing:0.5,
                        border:`1px solid ${r.k===x.k ? T.accent : LINE}`,
                        background: r.k===x.k ? `${T.accent}22` : "rgba(0,0,0,0.25)",
                        color: r.k===x.k ? T.accent : DIM,cursor:"pointer"}}>{x.lab}</button>
                  ))}
                </div>
                <div style={{display:"flex",alignItems:"baseline",gap:8,marginBottom:2}}>
                  <span style={{fontSize:30,fontWeight:900,color:"#fff"}}>
                    {prettyMins(grand.total)}
                  </span>
                  <span style={{fontSize:10,fontWeight:800,color:FAINT,flex:1}}>
                    across {grand.n} session{grand.n===1?"":"s"}
                  </span>
                  {grand.cost > 0 && (
                    <span style={{fontSize:13,fontWeight:900,color:BAD}}>
                      −{Math.round(grand.cost / XP_MAX * 1000)} XP
                    </span>
                  )}
                </div>
                <div style={{fontSize:9,color:FAINT,fontWeight:700,marginBottom:11}}>
                  {prettyMins(grand.total/days)} a day on average ·
                  {" "}{grand.total > 0 ? Math.round(grand.pass/grand.total*100) : 0}% of it earned
                </div>
                {TIME_SINKS.map(k=>{
                  const v = byApp[k.id];
                  return (
                    <div key={k.id} style={{marginBottom:9}}>
                      <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:4}}>
                        <span style={{color:k.color,fontSize:11,flexShrink:0}}>{k.icon}</span>
                        <span style={{flex:1,minWidth:0,fontSize:11,fontWeight:900,color:"#fff",
                          whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{k.name}</span>
                        <span style={{fontSize:11,fontWeight:900,
                          color: v.total>0 ? "#fff" : FAINT}}>{prettyMins(v.total)}</span>
                      </div>
                      {/* earned time in the app's colour, unearned in red, so
                          the split reads without a legend */}
                      <div style={{display:"flex",height:8,borderRadius:4,overflow:"hidden",
                        background:"rgba(0,0,0,0.35)"}}>
                        <div style={{width:`${(v.pass/worst)*100}%`,background:k.color}}/>
                        <div style={{width:`${(v.noPass/worst)*100}%`,background:BAD}}/>
                      </div>
                      {v.total > 0 && (
                        <div style={{fontSize:8.5,color:FAINT,fontWeight:700,marginTop:3}}>
                          {prettyMins(v.pass)} on a pass · {prettyMins(v.noPass)} without
                        </div>
                      )}
                    </div>
                  );
                })}
                <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:4,lineHeight:1.5}}>
                  Coloured is time you earned. Red is time you took anyway.
                </div>
              </div>

              {/* MONTH BY MONTH */}
              <div style={{...C.glass}}>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:3}}>
                  <button onClick={()=>setDtCursor(c=>{
                      const b = c || { y: dayNow().getFullYear(), m: dayNow().getMonth() };
                      return b.m === 0 ? { y:b.y-1, m:11 } : { y:b.y, m:b.m-1 }; })}
                    style={{...C.ordBtn,width:26,height:26}}>‹</button>
                  <div style={{...C.label,marginBottom:0,flex:1,textAlign:"center"}}>
                    {MONTHS[cur.m]} {cur.y}
                  </div>
                  <button onClick={()=>setDtCursor(c=>{
                      const b = c || { y: dayNow().getFullYear(), m: dayNow().getMonth() };
                      return b.m === 11 ? { y:b.y+1, m:0 } : { y:b.y, m:b.m+1 }; })}
                    style={{...C.ordBtn,width:26,height:26}}>›</button>
                </div>
                <div style={{fontSize:9,color:FAINT,fontWeight:700,textAlign:"center",
                  marginBottom:10}}>
                  {monthTotal > 0
                    ? `${prettyMins(monthTotal)} this month · ${prettyMins(monthPass)} of it earned`
                    : "Nothing logged this month."}
                </div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3,
                  marginBottom:4}}>
                  {["S","M","T","W","T","F","S"].map((d,i)=>(
                    <div key={i} style={{fontSize:8,fontWeight:900,color:FAINT,
                      textAlign:"center"}}>{d}</div>
                  ))}
                </div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3}}>
                  {Array.from({length:lead}).map((_,i)=><div key={"e"+i}/>)}
                  {Array.from({length:dim}).map((_,i)=>{
                    const dnum = i+1;
                    const dk = `${cur.y}-${String(cur.m+1).padStart(2,"0")}-${String(dnum).padStart(2,"0")}`;
                    const v = byDay[dk];
                    const isToday = dk === today;
                    // Depth of fill is how long, hue is whether it was earned.
                    const heat = v ? Math.min(1, v.total / peak) : 0;
                    const mostlyUnearned = v && v.noPass > v.pass;
                    return (
                      <div key={dk} style={{aspectRatio:"1",borderRadius:BLOCK?0:6,
                        display:"flex",flexDirection:"column",alignItems:"center",
                        justifyContent:"center",
                        background: v
                          ? (mostlyUnearned ? `rgba(255,123,123,${0.18+heat*0.6})`
                                            : `rgba(110,231,183,${0.14+heat*0.5})`)
                          : "rgba(255,255,255,0.04)",
                        border: isToday ? `1px solid ${T.accent}` : "1px solid transparent"}}>
                        <span style={{fontSize:9,fontWeight:900,
                          color: v ? "#fff" : FAINT}}>{dnum}</span>
                        {v && (
                          <span style={{fontSize:7,fontWeight:800,
                            color:"rgba(255,255,255,0.8)"}}>{Math.round(v.total)}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:10,lineHeight:1.5}}>
                  Green days were mostly earned, red days mostly taken. The darker
                  the square, the longer you were in there.
                </div>
              </div>
              <div style={{height:8}}/>
            </div>
          );
        })()}

        {view==="board" && S.kanbanEnabled && (
          <div style={{padding:"14px 16px"}}>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:14}}>
              {/* One tile per column, in the same order as the grid below, so the
                  counts read top-left to bottom-right exactly as the board does. */}
              {BOARD_COLS.map(c=>({ label:c.short, count:(data.kanban[c.col]||[]).length,
                                    color:c.color, icon:c.icon })).map(tile=>(
                <div key={tile.label} style={{
                  background:`linear-gradient(150deg,${tile.color},${shade(tile.color,-55)})`,
                  borderRadius:20,padding:"13px 15px",boxShadow:`0 8px 22px ${tile.color}44`,
                }}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                    <div style={{width:30,height:30,borderRadius:"50%",background:"rgba(255,255,255,0.25)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,color:"#fff"}}>{tile.icon}</div>
                    <div style={{fontSize:27,fontWeight:900,color:"#fff",lineHeight:1}}>{tile.count}</div>
                  </div>
                  <div style={{fontSize:13,fontWeight:800,color:"#fff",marginTop:9}}>{tile.label}</div>
                </div>
              ))}
            </div>

            <div style={{display:"flex",gap:8,marginBottom:14}}>
              <input style={{...C.input,flex:1}} value={boardInput} placeholder="Add a task or reminder..."
                onChange={e=>setBoardInput(e.target.value)}
                onKeyDown={e=>{if(e.key==="Enter")boardAdd();}}/>
              <button style={{...C.btn,padding:"0 19px",fontSize:20}} onClick={boardAdd}>+</button>
            </div>

            {/* Two across, two down. Four columns across a phone would leave each
                one too narrow to read a card in. */}
            <div ref={boardRef} style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:7,alignItems:"start"}}>
              {BOARD_COLS.map(({col,label,color})=>(
                <div key={col} data-col={col} style={{
                  background: dragOverCol===col&&drag ? "rgba(255,255,255,0.16)" : GLASS,
                  backdropFilter:"blur(14px)",WebkitBackdropFilter:"blur(14px)",
                  border: dragOverCol===col&&drag ? `1.5px solid ${color}` : `1px solid ${LINE}`,
                  borderRadius:18,padding:"9px 6px",minHeight:132,transition:"all .15s",
                }}>
                  <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:5,marginBottom:8}}>
                    <div style={{width:8,height:8,borderRadius:"50%",background:color}}/>
                    <div style={{fontSize:8.5,fontWeight:900,color:"#fff"}}>{label}</div>
                    <div style={{fontSize:8.5,fontWeight:900,color:FAINT}}>{data.kanban[col].length}</div>
                  </div>
                  {data.kanban[col].map(card=>(
                    <div key={card.id}
                      onPointerDown={e=>dragStart(e, col, card)}
                      style={{
                        background:`linear-gradient(150deg,${color}55,rgba(0,0,0,0.3))`,
                        borderRadius:13,padding:"10px 9px",marginBottom:6,
                        fontSize:12,lineHeight:1.35,fontWeight:600,color:col==="done"?DIM:"#fff",
                        textDecoration:col==="done"?"line-through":"none",
                        touchAction:"pan-y",cursor:"grab",position:"relative",
                        opacity:drag?.id===card.id?0.35:1,
                        WebkitUserSelect:"none",userSelect:"none",
                        boxShadow:"0 3px 10px rgba(0,0,0,0.3)",
                      }}>
                      {card.text}
                    </div>
                  ))}
                  {data.kanban[col].length===0 && (
                    <div style={{fontSize:9.5,color:FAINT,textAlign:"center",padding:"24px 4px",fontWeight:800}}>
                      {drag ? "DROP HERE" : "EMPTY"}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div style={{fontSize:9,color:DIM,textAlign:"center",marginTop:10,fontWeight:800}}>
              TAP A CARD FOR OPTIONS · HOLD TO MOVE IT FORWARD · DRAG IT TO ANY COLUMN
            </div>
            {data.kanban.done.length>0 && (
              <button style={{...C.btnSm,width:"100%",marginTop:12,padding:"12px"}} onClick={boardClearDone}>
                CLEAR COMPLETED ({data.kanban.done.length})
              </button>
            )}

            {/* ── MY LISTS (Reminders-style; send any bullet to the board) ── */}
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",margin:"24px 2px 10px"}}>
              <div style={C.sectionTitle}>My Lists</div>
              {openListId && <button onClick={()=>setOpenListId(null)} style={{...C.btnSm,padding:"8px 14px"}}>‹ ALL LISTS</button>}
            </div>
            {!openListId ? (
              <div style={C.glass}>
                {data.lists.length===0 && (
                  <div style={{fontSize:12,color:DIM,fontWeight:600,textAlign:"center",padding:"4px 0 14px",lineHeight:1.5}}>
                    Make lists like the iPhone Reminders app.<br/>Open one to add bullets and sub-bullets, then send any of them straight to the board.
                  </div>
                )}
                {data.lists.map(l=>{
                  const count = l.items.reduce((s,it)=>s+1+(it.children||[]).length,0);
                  return (
                    <div key={l.id} onClick={()=>setOpenListId(l.id)}
                      style={{display:"flex",alignItems:"center",gap:12,padding:"11px 2px",borderBottom:`1px solid ${LINE}`,cursor:"pointer"}}>
                      <div style={{width:30,height:30,borderRadius:"50%",background:l.color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:900,color:"#fff",flexShrink:0}}>{l.name.slice(0,1).toUpperCase()}</div>
                      <div style={{flex:1,fontSize:14.5,fontWeight:800,color:"#fff",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{l.name}</div>
                      <div style={{fontSize:13,color:FAINT,fontWeight:800}}>{count}</div>
                      <div style={{fontSize:15,color:FAINT}}>›</div>
                    </div>
                  );
                })}
                <div style={{display:"flex",gap:8,marginTop:12}}>
                  <input style={{...C.input,flex:1}} value={listInput} placeholder="New list..."
                    onChange={e=>setListInput(e.target.value)}
                    onKeyDown={e=>{if(e.key==="Enter")addList();}}/>
                  <button style={{...C.btn,padding:"0 18px",fontSize:18}} onClick={addList}>+</button>
                </div>
              </div>
            ) : (()=>{
              const l = data.lists.find(x=>x.id===openListId);
              if (!l) return null;
              return (
                <div style={C.glass}>
                  <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
                    <div style={{width:30,height:30,borderRadius:"50%",background:l.color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:900,color:"#fff"}}>{l.name.slice(0,1).toUpperCase()}</div>
                    {editingList(l.id) ? (
                      <input autoFocus style={{...C.input,flex:1,padding:"9px 12px",fontSize:16,fontWeight:900}}
                        value={listEdit.text}
                        onChange={e=>setListEdit({...listEdit, text:e.target.value})}
                        onBlur={commitListEdit}
                        onKeyDown={e=>{ if(e.key==="Enter") commitListEdit(); if(e.key==="Escape") setListEdit(null); }}/>
                    ) : (
                      <div onClick={()=>setListEdit({kind:"list", listId:l.id, text:l.name})}
                        style={{flex:1,fontSize:17,fontWeight:900,color:"#fff",cursor:"text"}}>{l.name} <span style={{fontSize:11,color:FAINT}}>✎</span></div>
                    )}
                    <button onClick={()=>setConfirmBox({type:"list",id:l.id,name:l.name})}
                      style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:10,color:BAD,fontSize:12,cursor:"pointer",padding:"7px 10px",fontWeight:800}}>DELETE</button>
                  </div>
                  <div style={{display:"flex",gap:8,marginBottom:8}}>
                    <input style={{...C.input,flex:1}} value={itemInput} placeholder="Add a bullet..."
                      onChange={e=>setItemInput(e.target.value)}
                      onKeyDown={e=>{if(e.key==="Enter")addListItem(l.id,null);}}/>
                    <button style={{...C.btn,padding:"0 16px",fontSize:17}} onClick={()=>addListItem(l.id,null)}>+</button>
                  </div>
                  <div style={{fontSize:8.5,color:FAINT,fontWeight:800,marginBottom:6,textAlign:"center"}}>TAP TEXT TO FIX A TYPO · ▼ FOLDS SUB-BULLETS AWAY · ➜ SENDS TO BOARD · ⊕ ADDS A SUB-BULLET</div>
                  {l.items.map(it=>(
                    <div key={it.id}>
                      <div style={{display:"flex",alignItems:"center",gap:9,padding:"7px 0"}}>
                        {(it.children||[]).length>0 ? (
                          <button onClick={()=>toggleCollapse(l.id,it.id)}
                            style={{width:20,height:24,background:"none",border:"none",flexShrink:0,padding:0,
                              cursor:"pointer",color:l.color,fontSize:11,fontWeight:900,lineHeight:1,
                              display:"flex",alignItems:"center",justifyContent:"center"}}>
                            {it.collapsed ? "▶" : "▼"}
                          </button>
                        ) : <div style={{width:20,flexShrink:0}}/>}
                        <button onClick={()=>toggleListItem(l.id,it.id,null)}
                          style={{width:21,height:21,borderRadius:"50%",border:`2px solid ${l.color}`,flexShrink:0,
                            background:it.done?l.color:"transparent",cursor:"pointer",padding:0}}/>
                        {editingItem(l.id,it.id,null) ? (
                          <input autoFocus style={{...C.input,flex:1,padding:"8px 11px",fontSize:13.5}}
                            value={listEdit.text}
                            onChange={e=>setListEdit({...listEdit, text:e.target.value})}
                            onBlur={commitListEdit}
                            onKeyDown={e=>{ if(e.key==="Enter") commitListEdit(); if(e.key==="Escape") setListEdit(null); }}/>
                        ) : (
                          <div onClick={()=>setListEdit({kind:"item", listId:l.id, itemId:it.id, parentId:null, text:it.text})}
                            style={{flex:1,fontSize:13.5,fontWeight:600,color:it.done?FAINT:"#fff",cursor:"text",
                              textDecoration:it.done?"line-through":"none",wordBreak:"break-word"}}>{it.text}</div>
                        )}
                        {it.collapsed && (it.children||[]).length>0 && (
                          <span onClick={()=>toggleCollapse(l.id,it.id)}
                            style={{flexShrink:0,fontSize:9,fontWeight:900,color:"#fff",cursor:"pointer",
                              background:`${l.color}55`,borderRadius:9,padding:"2px 7px"}}>
                            +{(it.children||[]).length}
                          </span>
                        )}
                        <button onClick={()=>sendToBoard(l.id,it.id,null)} title="Send to board"
                          style={{background:`${l.color}33`,border:"none",borderRadius:8,color:"#fff",fontSize:12,cursor:"pointer",padding:"5px 9px",fontWeight:900,flexShrink:0}}>➜</button>
                        <button onClick={()=>{setSubFor(subFor===it.id?null:it.id); setSubInput("");}}
                          style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:8,color:DIM,fontSize:12,cursor:"pointer",padding:"5px 8px",flexShrink:0}}>⊕</button>
                        <button onClick={()=>deleteListItem(l.id,it.id,null)}
                          style={{background:"none",border:"none",color:FAINT,fontSize:13,cursor:"pointer",padding:"4px 2px",flexShrink:0}}>✕</button>
                      </div>
                      {!it.collapsed && (it.children||[]).map(c=>(
                        <div key={c.id} style={{display:"flex",alignItems:"center",gap:9,padding:"5px 0 5px 30px"}}>
                          <button onClick={()=>toggleListItem(l.id,c.id,it.id)}
                            style={{width:17,height:17,borderRadius:"50%",border:`2px solid ${l.color}aa`,flexShrink:0,
                              background:c.done?`${l.color}aa`:"transparent",cursor:"pointer",padding:0}}/>
                          {editingItem(l.id,c.id,it.id) ? (
                            <input autoFocus style={{...C.input,flex:1,padding:"7px 10px",fontSize:12.5}}
                              value={listEdit.text}
                              onChange={e=>setListEdit({...listEdit, text:e.target.value})}
                              onBlur={commitListEdit}
                              onKeyDown={e=>{ if(e.key==="Enter") commitListEdit(); if(e.key==="Escape") setListEdit(null); }}/>
                          ) : (
                            <div onClick={()=>setListEdit({kind:"item", listId:l.id, itemId:c.id, parentId:it.id, text:c.text})}
                              style={{flex:1,fontSize:12.5,fontWeight:600,color:c.done?FAINT:DIM,cursor:"text",
                                textDecoration:c.done?"line-through":"none",wordBreak:"break-word"}}>{c.text}</div>
                          )}
                          <button onClick={()=>sendToBoard(l.id,c.id,it.id)}
                            style={{background:`${l.color}26`,border:"none",borderRadius:8,color:"#fff",fontSize:11,cursor:"pointer",padding:"4px 8px",fontWeight:900,flexShrink:0}}>➜</button>
                          <button onClick={()=>deleteListItem(l.id,c.id,it.id)}
                            style={{background:"none",border:"none",color:FAINT,fontSize:12,cursor:"pointer",padding:"3px 2px",flexShrink:0}}>✕</button>
                        </div>
                      ))}
                      {subFor===it.id && (
                        <div style={{display:"flex",gap:8,padding:"4px 0 8px 30px"}}>
                          <input autoFocus style={{...C.input,flex:1,padding:"9px 12px",fontSize:13}} value={subInput} placeholder="Sub-bullet..."
                            onChange={e=>setSubInput(e.target.value)}
                            onKeyDown={e=>{if(e.key==="Enter")addListItem(l.id,it.id);}}/>
                          <button style={{...C.btnSm,padding:"0 14px"}} onClick={()=>addListItem(l.id,it.id)}>✓</button>
                        </div>
                      )}
                    </div>
                  ))}
                  {l.items.length===0 && <div style={{fontSize:12,color:FAINT,textAlign:"center",padding:"10px 0",fontWeight:600}}>No bullets yet.</div>}
                </div>
              );
            })()}
          </div>
        )}

        {/* ══ FOCUS (Pomodoro) ══ */}
        {view==="focus" && S.pomodoroEnabled && (
          <div style={{padding:"14px 16px"}}>
            <div style={{...C.glass,textAlign:"center",padding:"26px 18px"}}>
              <div style={{fontSize:13,fontWeight:900,color:pomoPhase==="work"?"#fff":GOOD}}>
                {pomoPhase==="work"?"⚔ FOCUS BATTLE":"🛡 RESTING AT CAMP"}
              </div>
              <div style={{position:"relative",width:218,height:218,margin:"20px auto"}}>
                <svg width="218" height="218">
                  <circle cx="109" cy="109" r="97" fill="rgba(0,0,0,0.2)" stroke="rgba(255,255,255,0.18)" strokeWidth="10"/>
                  <circle cx="109" cy="109" r="97" fill="none"
                    stroke={pomoPhase==="work"?"#ffffff":GOOD} strokeWidth="10" strokeLinecap="round"
                    strokeDasharray={2*Math.PI*97}
                    strokeDashoffset={2*Math.PI*97*(1-(pomoTotal?pomoLeft/pomoTotal:0))}
                    transform="rotate(-90 109 109)"
                    style={{transition:"stroke-dashoffset 1s linear",filter:"drop-shadow(0 0 8px rgba(255,255,255,0.5))"}}/>
                </svg>
                <div style={{position:"absolute",inset:0,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center"}}>
                  <div style={{fontSize:52,fontWeight:900,color:"#fff",letterSpacing:1}}>
                    {String(Math.floor(pomoLeft/60)).padStart(2,"0")}:{String(pomoLeft%60).padStart(2,"0")}
                  </div>
                  <div style={{fontSize:10,color:DIM,fontWeight:800,marginTop:2}}>
                    {pomoPhase==="work"?`${data.pomodoro.workMin} MIN FOCUS`:`${data.pomodoro.breakMin} MIN BREAK`}
                  </div>
                </div>
              </div>
              <div style={{display:"flex",gap:10,justifyContent:"center"}}>
                <button style={{...C.btn,padding:"14px 36px",fontSize:14}}
                  onClick={()=>setPomoRunning(!pomoRunning)}>
                  {pomoRunning?"PAUSE":"START"}
                </button>
                <button style={{...C.btnSm,padding:"14px 24px"}} onClick={pomoReset}>RESET</button>
              </div>
              <div style={{marginTop:18,display:"inline-flex",alignItems:"center",gap:8,background:"rgba(0,0,0,0.25)",borderRadius:20,padding:"8px 17px"}}>
                <span style={{fontSize:14}}>🏆</span>
                <span style={{fontSize:12,fontWeight:900,color:"#fff"}}>{pomoToday} BATTLE{pomoToday===1?"":"S"} WON TODAY</span>
              </div>
            </div>
            <div style={C.glass}>
              <div style={C.label}>FOCUS LENGTH: <span style={{color:"#fff"}}>{data.pomodoro.workMin} MIN</span></div>
              <input type="range" min="5" max="60" step="5" value={data.pomodoro.workMin}
                onChange={e=>setPomoDur("workMin",parseInt(e.target.value))}
                style={{width:"100%",accentColor:"#ffffff"}}/>
              <div style={{...C.label,marginTop:14}}>BREAK LENGTH: <span style={{color:GOOD}}>{data.pomodoro.breakMin} MIN</span></div>
              <input type="range" min="1" max="30" step="1" value={data.pomodoro.breakMin}
                onChange={e=>setPomoDur("breakMin",parseInt(e.target.value))}
                style={{width:"100%",accentColor:GOOD}}/>
            </div>
          </div>
        )}

        {/* ══ STATS ══ */}
        {/* ══ DAILY RECORD — a grid of every day's badge ══ */}
        {view==="record" && (()=>{
          const { y, m } = recCursor;
          const todayK  = dateKey();
          const first   = new Date(y, m, 1);
          const lead    = first.getDay();
          const nDays   = new Date(y, m+1, 0).getDate();
          const cells   = [];
          for (let i=0;i<lead;i++) cells.push(null);
          for (let d=1;d<=nDays;d++) cells.push(d);
          while (cells.length % 7 !== 0) cells.push(null);
          const k = (d)=>`${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
          // Month tally
          const tally = [0,0,0,0,0]; let rated=0, pctSum=0;
          for (let d=1;d<=nDays;d++) {
            const dk = k(d); if (dk > todayK) continue;
            const r = dayPct(dk); if (r.pct==null) continue;
            tally[badgeTierFor(r.pct)]++; rated++; pctSum += r.pct;
          }
          const avg = rated ? Math.round(pctSum/rated) : 0;
          const shift = (delta)=>{ const d=new Date(y, m+delta, 1); setRecCursor({y:d.getFullYear(), m:d.getMonth()}); };
          const atNow = (y===dayNow().getFullYear() && m===dayNow().getMonth());
          return (
          <div style={{padding:"14px 16px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
              <div style={C.sectionTitle}>Daily Record</div>
              <button style={{...C.btnSm,padding:"9px 14px",fontSize:11.5}} onClick={()=>setView("dashboard")}>‹ HOME</button>
            </div>

            {/* MONTH NAV */}
            <div style={{...C.glass,padding:"11px 13px",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
              <button onClick={()=>shift(-1)}
                style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:11,color:"#fff",
                  fontSize:16,cursor:"pointer",padding:"5px 13px",fontWeight:900}}>‹</button>
              <div style={{textAlign:"center"}}>
                <div style={{fontSize:14.5,fontWeight:900,color:"#fff"}}>{MONTHS[m]} {y}</div>
                <div style={{fontSize:9,color:DIM,fontWeight:800,letterSpacing:0.6,marginTop:1}}>
                  {rated>0 ? `${avg}% AVERAGE · ${rated} ACTIVE DAYS` : "NO ACTIVE DAYS"}
                </div>
              </div>
              <button onClick={()=>shift(1)} disabled={atNow}
                style={{background:"rgba(255,255,255,0.1)",border:"none",borderRadius:11,
                  color:atNow?FAINT:"#fff",fontSize:16,cursor:atNow?"default":"pointer",padding:"5px 13px",fontWeight:900}}>›</button>
            </div>

            {/* THE GRID */}
            <div style={{...C.glass,padding:"12px 10px"}}>
              <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2,marginBottom:6}}>
                {DAYS.map(d=>(
                  <div key={d} style={{textAlign:"center",fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.5}}>
                    {d.slice(0,1).toUpperCase()}
                  </div>
                ))}
              </div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:3}}>
                {cells.map((d,i)=>{
                  if (d==null) return <div key={`b${i}`} style={{height:50}}/>;
                  const dk = k(d);
                  const future = dk > todayK;
                  const isT = dk === todayK;
                  const r = future ? {pct:null} : dayPct(dk);
                  const tier = badgeTierFor(r.pct);
                  const bt = tier>0 ? BADGE_TIERS[tier-1] : null;
                  return (
                    <div key={dk} style={{height:50,borderRadius:11,display:"flex",flexDirection:"column",
                      alignItems:"center",justifyContent:"center",gap:1,
                      ...(BLOCK ? {
                        ...(future
                          ? {background:"transparent",border:`2px solid ${BLK.slotD}`}
                          : plate(!!bt, bt?bt.light:null)),
                        ...(isT ? {outline:`2px solid ${bt?bt.light:"#ffffff"}`,outlineOffset:"-2px"} : {}),
                      } : {
                        background: bt ? `${bt.base}1f` : future ? "transparent" : "rgba(255,255,255,0.035)",
                        border: isT ? `1.5px solid ${bt?bt.light:"rgba(255,255,255,0.55)"}`
                              : bt ? `1px solid ${bt.base}55`
                              : future ? "1px dashed rgba(255,255,255,0.09)" : "1px solid rgba(255,255,255,0.05)",
                      })}}>
                      <div style={{fontSize:8,fontWeight:900,lineHeight:1,
                        color: isT ? "#fff" : bt ? bt.light : FAINT}}>{d}</div>
                      {bt ? <DayBadge tier={tier} size={26}/>
                        : future ? <div style={{width:5,height:5,borderRadius:3,background:"rgba(255,255,255,0.13)"}}/>
                        : r.pct==null
                          ? <div style={{fontSize:7.5,fontWeight:800,color:"rgba(255,255,255,0.22)"}}>rest</div>
                          : <div style={{fontSize:8.5,fontWeight:900,color:"rgba(255,255,255,0.35)"}}>{r.pct}%</div>}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* MONTH HAUL */}
            <div style={{...C.glass,padding:"13px 14px"}}>
              <div style={{...C.label,marginBottom:10}}>THIS MONTH'S HAUL</div>
              <div style={{display:"flex",gap:7}}>
                {BADGE_TIERS.map(bt=>(
                  <div key={bt.t} style={{flex:1,borderRadius:14,padding:"10px 4px",
                    display:"flex",flexDirection:"column",alignItems:"center",gap:4,
                    ...(BLOCK ? plate(tally[bt.t]>0, bt.light)
                              : {background:`${bt.base}14`,border:`1px solid ${bt.base}44`})}}>
                    <DayBadge tier={bt.t} size={30} earned={tally[bt.t]>0}/>
                    <div style={{fontSize:16,fontWeight:900,color:tally[bt.t]>0?bt.light:FAINT,lineHeight:1}}>{tally[bt.t]}</div>
                    <div style={{fontSize:7.5,fontWeight:900,color:FAINT,letterSpacing:0.4}}>{bt.need}%</div>
                  </div>
                ))}
              </div>
              {tally[0]>0 && (
                <div style={{fontSize:9.5,color:FAINT,fontWeight:700,textAlign:"center",marginTop:9}}>
                  {tally[0]} day{tally[0]===1?"":"s"} under 25% — no badge earned
                </div>
              )}
            </div>

            {/* LEGEND */}
            <div style={{...C.glass,padding:"13px 14px"}}>
              <div style={{...C.label,marginBottom:9}}>THE RANKS</div>
              {BADGE_TIERS.map(bt=>(
                <div key={bt.t} style={{display:"flex",alignItems:"center",gap:11,
                  padding:"7px 0",borderBottom:bt.t<4?`1px solid ${LINE}`:"none"}}>
                  {BLOCK
                    ? <div style={{width:44,height:44,flexShrink:0,display:"flex",alignItems:"center",
                        justifyContent:"center",...plate(true, bt.light)}}><DayBadge tier={bt.t} size={34}/></div>
                    : <DayBadge tier={bt.t} size={34}/>}
                  <div style={{flex:1}}>
                    <div style={{fontSize:12.5,fontWeight:900,color:bt.light,letterSpacing:0.6}}>{bt.name}</div>
                    <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:1}}>{bt.lore}</div>
                  </div>
                  <div style={{fontSize:13,fontWeight:900,color:bt.base}}>{bt.need}%</div>
                </div>
              ))}
              <div style={{fontSize:9,color:FAINT,fontWeight:700,textAlign:"center",marginTop:10,lineHeight:1.5}}>
                Based on the daily missions scheduled for that day. Days with nothing scheduled read as REST and don't count against you.
              </div>
            </div>
          </div>
          );
        })()}

        {/* ══ TRAINING GROUNDS — exactly what today is worth, and what it costs ══ */}
        {view==="training" && (()=>{
          const L = dayLedger(data, today);
          // Work in the same units as the XP number on the Home bar, so these
          // figures reconcile against the one he actually watches.
          const SCALE = 1000 / (data.categories[0]?.maxValue || XP_MAX);
          const px = (raw) => raw * SCALE;
          const fmt = (v) => (Math.round(v*10)/10).toFixed(1);
          const nowXp   = px(data.categories[0]?.value || 0);
          const stopXp  = Math.max(0, nowXp - px(L.atRisk));
          const finishXp = Math.min(1000, nowXp + px(L.remaining));
          const swing   = px(L.remaining) + px(L.atRisk);
          const allDone = L.rows.length > 0 && L.rows.every(r=>r.done || r.frozen);
          return (
            <div style={{padding:"14px 16px"}}>
              <div style={{...C.sectionTitle,marginBottom:12}}>Training Grounds</div>

              {/* LAST NIGHT — worked out fresh every render.
                  It used to be a snapshot written when the night ran, so going
                  back to log a missed day left it quoting the old charge and
                  still naming a mission you had since cleared — and it
                  disagreed with the seven-day panel below, which was computing
                  live. Only the DAYS come from the stored receipt now; every
                  figure is read from the same ledger the night bills from. */}
              {(()=>{
                const n = (data.flags||{}).lastNight;
                if (!n) return null;
                const settled = (n.days && n.days.length)
                  ? n.days
                  : [...new Set((n.rows||[]).flatMap(r=>r.days||[]))].sort();
                if (!settled.length) return null;
                // Every mission on those days, gathered across them.
                const byId = {};
                let earned = 0, charged = 0;
                settled.forEach(dk=>{
                  const D = dayLedger(data, dk);
                  earned += D.banked; charged += D.atRisk;
                  D.rows.forEach(r=>{
                    const e = byId[r.id] || (byId[r.id] =
                      { id:r.id, name:r.name, got:0, risk:0, days:0, cleared:0, frozen:0 });
                    e.got += r.got; e.risk += r.risk; e.days++;
                    if (r.done) e.cleared++;
                    if (r.frozen) e.frozen++;
                  });
                });
                earned += (n.gained||0);
                const net = earned - charged;
                const list = Object.values(byId)
                  .filter(r=>r.got > 0.0001 || r.risk > 0.0001 || r.frozen)
                  .sort((x,y)=> (y.risk - x.risk) || (y.got - x.got));
                const openKey = "lastNightRows";
                const open = !((S.collapsed||{})[openKey]);
                return (
                  <div style={{...C.glass,padding:"12px 14px",
                    border:`1px solid ${net < 0 ? BAD+"55" : GOOD+"44"}`}}>
                    <div style={{display:"flex",alignItems:"baseline",gap:8,marginBottom:3}}>
                      <div style={{...C.label,marginBottom:0,flex:1}}>LAST NIGHT</div>
                      <div style={{fontSize:15,fontWeight:900,color: net < 0 ? BAD : GOOD}}>
                        {net >= 0 ? "+" : "−"}{fmt(Math.abs(px(net)))} XP
                      </div>
                    </div>
                    <div style={{fontSize:9,color:FAINT,fontWeight:700,marginBottom:9}}>
                      {settled.length === 1
                        ? prettyDay(settled[0])
                        : `${prettyDay(settled[0])} – ${prettyDay(settled[settled.length-1])}`}
                      {" · earned through the day, charged at the 3am rollover"}
                    </div>
                    <div style={{display:"flex",gap:8,marginBottom:9}}>
                      <div style={{flex:1,borderRadius:BLOCK?0:10,padding:"7px 9px",
                        background:`${GOOD}14`,border:`1px solid ${GOOD}33`}}>
                        <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>EARNED</div>
                        <div style={{fontSize:14,fontWeight:900,color:GOOD,marginTop:1}}>
                          +{fmt(px(earned))}
                        </div>
                      </div>
                      <div style={{flex:1,borderRadius:BLOCK?0:10,padding:"7px 9px",
                        background:`${BAD}14`,border:`1px solid ${BAD}33`}}>
                        <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>CHARGED</div>
                        <div style={{fontSize:14,fontWeight:900,color:BAD,marginTop:1}}>
                          −{fmt(px(charged))}
                        </div>
                      </div>
                      <div style={{flex:1,borderRadius:BLOCK?0:10,padding:"7px 9px",
                        background:"rgba(255,255,255,0.05)",border:`1px solid ${LINE}`}}>
                        <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>NET</div>
                        <div style={{fontSize:14,fontWeight:900,marginTop:1,
                          color: net < 0 ? BAD : GOOD}}>
                          {net >= 0 ? "+" : "−"}{fmt(Math.abs(px(net)))}
                        </div>
                      </div>
                    </div>
                    <div onClick={()=>{
                        const next = {...(S.collapsed||{})};
                        if (open) next[openKey] = true; else delete next[openKey];
                        setSetting("collapsed", next);
                      }}
                      style={{display:"flex",alignItems:"center",gap:8,cursor:"pointer",
                        paddingTop:3}}>
                      <span style={{flex:1,fontSize:9.5,fontWeight:900,color:DIM,letterSpacing:0.6}}>
                        MISSION BY MISSION · {list.length}
                      </span>
                      <span style={{fontSize:13,color:FAINT,fontWeight:900}}>{open ? "▴" : "▾"}</span>
                    </div>
                    {open && list.map((r,i)=>{
                      const t = data.tasks.find(x=>x.id===r.id);
                      const cat = t && data.categories.find(c=>c.id===t.catId);
                      const won = r.risk <= 0.0001;
                      return (
                        <div key={r.id} onClick={()=>{ if (!t) return;
                            setDetailTaskId(r.id);
                            setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                          style={{display:"flex",alignItems:"center",gap:9,padding:"6px 0",
                            borderTop:`1px solid ${LINE}`,cursor: t ? "pointer" : "default",
                            marginTop: i===0 ? 7 : 0}}>
                          <span style={{fontSize:14,flexShrink:0}}>{t ? iconFor(t,cat) : "•"}</span>
                          <span style={{flex:1,minWidth:0,fontSize:11.5,fontWeight:800,
                            color: won ? "#fff" : DIM,whiteSpace:"nowrap",overflow:"hidden",
                            textOverflow:"ellipsis"}}>{r.name}</span>
                          <span style={{fontSize:8.5,color:FAINT,fontWeight:800,flexShrink:0}}>
                            {r.frozen ? "frozen" : won ? "cleared" : "missed"}
                          </span>
                          <span style={{fontSize:12,fontWeight:900,flexShrink:0,minWidth:46,
                            textAlign:"right",color: won ? GOOD : BAD}}>
                            {won ? `+${fmt(px(r.got))}` : `−${fmt(px(r.risk))}`}
                          </span>
                        </div>
                      );
                    })}
                    <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:9,lineHeight:1.5}}>
                      Log a missed day from its mission calendar and every figure
                      here moves with it.
                    </div>
                  </div>
                );
              })()}

              {/* The champion, and where he stands right now */}
              <div style={{...C.glass,display:"flex",alignItems:"center",gap:14}}>
                <div style={{width:92,height:96,overflow:"hidden",position:"relative",flexShrink:0}}>
                  <div style={{position:"absolute",left:-14,top:-6}}>
                    {/* No beast here — this page is about the numbers, and a
                        tailed beast standing in the frame just crowds them. */}
                    <PixelCharacter level={wornLvl} character={cz} scale={5.2} idle
                      cosmetics={cosmetics} pet={null}/>
                  </div>
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:10,fontWeight:900,color:T.accent,letterSpacing:1}}>
                    LV {level.lvl} · {getTitle(data, level.lvl)}
                  </div>
                  <div style={{fontSize:30,fontWeight:900,color:"#fff",lineHeight:1.1,marginTop:2}}>
                    {fmt(nowXp)} <span style={{fontSize:13,color:DIM}}>XP</span>
                  </div>
                  <div style={{fontSize:10,color:DIM,fontWeight:700,marginTop:3,lineHeight:1.45}}>
                    {L.rows.length === 0
                      ? "Nothing scheduled today — nothing can be lost."
                      : allDone
                        ? "Everything today is clear. The 3am rollover costs you nothing."
                        : `${L.rows.filter(r=>!r.done && !r.frozen).length} still open · the day closes in ${Math.max(1, Math.round(msToRollover()/3600000))}h`}
                  </div>
                </div>
              </div>

              {/* TODAY'S FORECAST — one panel. "Where you land" and the
                  three running totals were the same three numbers twice over,
                  which is most of why this page was hard to read. */}
              {(()=>{
                const earnable = L.banked + L.remaining;
                const pctEarned = earnable > 0.0001
                  ? Math.round((L.banked / earnable) * 100) : null;
                // Each outcome is drawn against its OWN rank's span now, inside
                // the card, so the shared sliding window the old bar needed is
                // gone with it.
                const rankAt = (xp) => getLevel(xp / 10);
                const stopR = rankAt(stopXp), finR = rankAt(finishXp);
                const nameOf = (R) => R.reserve ? "the Reserve" : getTitle(data, R.lvl);
                const drops = stopR.lvl < level.lvl;
                const climbs = finR.lvl > level.lvl;
                return (
                  <div style={{...C.glass}}>
                    <div style={{display:"flex",alignItems:"baseline",gap:8}}>
                      <div style={{...C.label,marginBottom:0,flex:1}}>TODAY SO FAR</div>
                      {pctEarned != null && (
                        <div style={{fontSize:17,fontWeight:900,
                          color: pctEarned >= 100 ? GOOD : pctEarned >= 50 ? "#fff" : "#ffc46b"}}>
                          {pctEarned}%
                        </div>
                      )}
                    </div>
                    <div style={{fontSize:10,color:DIM,fontWeight:700,marginTop:2}}>
                      {pctEarned == null
                        ? "Nothing scheduled today."
                        : `${fmt(px(L.banked))} of ${fmt(px(earnable))} XP earned`}
                    </div>
                    {pctEarned != null && (
                      <div style={{height:7,borderRadius:4,background:"rgba(0,0,0,0.35)",
                        overflow:"hidden",marginTop:7}}>
                        <div style={{height:"100%",width:`${pctEarned}%`,background:GOOD,
                          borderRadius:4,transition:"width .4s ease"}}/>
                      </div>
                    )}

                    {swing > 0.05 && (
                      <>
                        {/* The two totals, said outright. Having to read them
                            off a bar was most of the confusion. */}
                        <div style={{display:"flex",gap:8,margin:"16px 0 12px"}}>
                          <div style={{flex:1,borderRadius:BLOCK?0:12,padding:"9px 11px",
                            background:`${BAD}14`,border:`1px solid ${BAD}44`}}>
                            <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>
                              AT RISK TONIGHT
                            </div>
                            <div style={{fontSize:19,fontWeight:900,color:BAD,marginTop:1}}>
                              −{fmt(px(L.atRisk))}
                            </div>
                          </div>
                          <div style={{flex:1,borderRadius:BLOCK?0:12,padding:"9px 11px",
                            background:`${GOOD}14`,border:`1px solid ${GOOD}44`}}>
                            <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>
                              STILL TO EARN
                            </div>
                            <div style={{fontSize:19,fontWeight:900,color:GOOD,marginTop:1}}>
                              +{fmt(px(L.remaining))}
                            </div>
                          </div>
                        </div>

                        {/* The rollover forecast — two of him, side by
                            side. Three rows of numbers against a band table was
                            four ways of saying the same thing and none of them
                            quick to read. A rank is a picture in this app: the
                            fit changes with it. So each outcome is drawn as the
                            champion you would be, with the home page's own XP
                            bar under him. Everything here comes from L, which is
                            recomputed every render, so both sides move as
                            missions are cleared.

                            The fit is taken from the PROJECTED rank, not from
                            wornLvl — a wardrobe pin would otherwise dress both
                            sides identically and there would be nothing to
                            compare. */}
                        <div style={{...C.label,marginBottom:7}}>WHERE THE ROLLOVER LEAVES YOU</div>
                        <div style={{display:"flex",gap:8,marginBottom:4}}>
                          {[
                            { k:"fin",  lab:"IF YOU FINISH",  xp:finishXp, R:finR,
                              delta: px(L.remaining),  tone:GOOD },
                            { k:"stop", lab:"IF YOU STOP NOW", xp:stopXp,  R:stopR,
                              delta: -px(L.atRisk),    tone:BAD  },
                          ].map(o=>{
                            // Progress inside the rank it lands in, measured
                            // against that rank's own span — the reserve band is
                            // wider than a normal rung, so a flat divisor would
                            // read wrong exactly where it matters most.
                            const floor = o.R.ratingFloor * 10;
                            const ceil  = o.R.ratingForNext * 10;
                            const span  = Math.max(1, ceil - floor);
                            const pct   = Math.max(0, Math.min(100, ((o.xp - floor) / span) * 100));
                            const moved = o.R.lvl === level.lvl ? 0 : (o.R.lvl > level.lvl ? 1 : -1);
                            const edge  = moved > 0 ? GOOD : moved < 0 ? BAD : LINE;
                            return (
                              <div key={o.k} data-fc={o.k} style={{flex:1,minWidth:0,
                                borderRadius:BLOCK?0:12,padding:"8px 8px 9px",
                                background: moved ? `${edge}12` : "rgba(0,0,0,0.25)",
                                border:`1px solid ${moved ? edge+"66" : LINE}`}}>
                                <div style={{fontSize:8,fontWeight:900,color:FAINT,
                                  letterSpacing:0.5,textAlign:"center",lineHeight:1.2,
                                  height:19,display:"flex",alignItems:"center",
                                  justifyContent:"center"}}>{o.lab}</div>
                                {/* A fixed frame, so the two portraits line up
                                    whatever fit each one is wearing. */}
                                <div style={{height:92,display:"flex",alignItems:"flex-end",
                                  justifyContent:"center",overflow:"hidden",marginBottom:5}}>
                                  <PixelCharacter level={o.R.lvl} character={cz} scale={3.5}
                                    idle cosmetics={cosmetics} pet={null}/>
                                </div>
                                <div style={{height:6,background:"rgba(0,0,0,0.35)",borderRadius:4,
                                  overflow:"hidden"}}>
                                  <div style={{height:"100%",width:`${pct}%`,borderRadius:4,
                                    background: o.R.reserve
                                      ? `linear-gradient(90deg,${T.accent},#ffd873)`
                                      : `linear-gradient(90deg,rgba(255,255,255,0.7),#ffffff)`,
                                    boxShadow:`0 0 8px ${o.R.reserve?T.accent:"rgba(255,255,255,0.5)"}`,
                                    transition:"width .5s ease"}}/>
                                </div>
                                <div style={{display:"flex",alignItems:"baseline",gap:4,marginTop:5}}>
                                  <span style={{fontSize:15,fontWeight:900,color:"#fff"}}>
                                    {fmt(o.xp)}
                                  </span>
                                  <span style={{fontSize:8,fontWeight:900,color:FAINT}}>XP</span>
                                  {o.delta !== 0 && (
                                    <span style={{marginLeft:"auto",fontSize:9,fontWeight:900,
                                      color:o.tone}}>
                                      {o.delta > 0 ? "+" : "−"}{fmt(Math.abs(o.delta))}
                                    </span>
                                  )}
                                </div>
                                <div style={{fontSize:9.5,fontWeight:900,marginTop:2,
                                  whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",
                                  color: moved > 0 ? GOOD : moved < 0 ? BAD : DIM}}>
                                  {moved > 0 ? "▲ " : moved < 0 ? "▼ " : ""}
                                  {nameOf(o.R)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div style={{fontSize:9,color:FAINT,fontWeight:700,marginBottom:2,
                          lineHeight:1.5}}>
                          You are on {fmt(nowXp)} XP right now, holding {nameOf(level)}.
                        </div>
                      </>
                    )}

                    {/* The answer to the question actually being asked */}
                    <div style={{marginTop:14,borderRadius:BLOCK?0:12,padding:"10px 12px",
                      background: drops ? `${BAD}18` : "rgba(255,255,255,0.04)",
                      border:`1px solid ${drops ? BAD+"55" : LINE}`}}>
                      <div style={{fontSize:11.5,fontWeight:900,color: drops ? BAD : GOOD}}>
                        {drops
                          ? `Stop now and you drop to ${nameOf(stopR)}`
                          : L.atRisk > 0
                            ? `Stop now and you hold ${nameOf(level)}`
                            : `Nothing is at risk tonight`}
                      </div>
                      <div style={{fontSize:10.5,fontWeight:800,color: climbs ? GOOD : DIM,marginTop:4}}>
                        {climbs
                          ? `Finish everything and you reach ${nameOf(finR)}`
                          : L.remaining > 0
                            ? `Finish everything and you hold ${nameOf(level)}, ${fmt(px(L.remaining))} XP better off`
                            : `Everything today is already earned`}
                      </div>
                      {L.atRiskCursed > 0 && (
                        <div style={{fontSize:9.5,fontWeight:800,color:CURSE_COLOR,marginTop:5}}>
                          {fmt(px(L.atRiskCursed))} of what is at risk comes from{" "}
                          {L.cursedCount} curse mark{L.cursedCount>1?"s":""}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* THE LAST SEVEN DAYS — "how much did I actually lose" deserves
                  a number, not a feeling. Both columns come from dayLedger,
                  the same ledger the night bills from, so the history and the
                  bill can never tell different stories. The charge is worked
                  out from how the missions stand today, so editing a mission's
                  difficulty later moves its past figures with it. */}
              {(()=>{
                const days = [];
                for (let i = 7; i >= 1; i--) {
                  const d2 = dayNow(); d2.setDate(d2.getDate() - i);
                  const dk = dateKey(d2);
                  const D = dayLedger(data, dk);
                  if (!D.rows.length) continue;
                  days.push({ dk, earned: D.banked, charged: D.atRisk,
                              net: D.banked - D.atRisk });
                }
                if (!days.length) return null;
                const worst = Math.max(...days.map(x=>Math.max(px(x.earned), px(x.charged))), 1);
                const total = days.reduce((a,x)=>a + x.net, 0);
                return (
                  <div style={{...C.glass}}>
                    <div style={{display:"flex",alignItems:"baseline",gap:8}}>
                      <div style={{...C.label,marginBottom:0,flex:1}}>THE LAST SEVEN DAYS</div>
                      <div style={{fontSize:15,fontWeight:900,color: total < 0 ? BAD : GOOD}}>
                        {total >= 0 ? "+" : "−"}{fmt(Math.abs(px(total)))}
                      </div>
                    </div>
                    <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:2,marginBottom:9}}>
                      earned against charged, day by day
                    </div>
                    {days.map(x=>(
                      <div key={x.dk} style={{display:"flex",alignItems:"center",gap:8,
                        padding:"5px 0",borderTop:`1px solid ${LINE}`}}>
                        <span style={{width:46,flexShrink:0,fontSize:9,fontWeight:800,
                          color: x.net < 0 ? "#ff8a7a" : DIM}}>{prettyDay(x.dk)}</span>
                        <span style={{flex:1,minWidth:0,display:"flex",alignItems:"center",gap:3}}>
                          <span style={{flex:1,display:"flex",justifyContent:"flex-end"}}>
                            <span style={{height:9,borderRadius:3,background:BAD,
                              width:`${Math.min(100,(px(x.charged)/worst)*100)}%`}}/>
                          </span>
                          <span style={{width:1,height:13,background:"rgba(255,255,255,0.3)",flexShrink:0}}/>
                          <span style={{flex:1}}>
                            <span style={{display:"block",height:9,borderRadius:3,background:GOOD,
                              width:`${Math.min(100,(px(x.earned)/worst)*100)}%`}}/>
                          </span>
                        </span>
                        <span style={{width:52,flexShrink:0,textAlign:"right",fontSize:10.5,
                          fontWeight:900,color: x.net < 0 ? BAD : GOOD}}>
                          {x.net >= 0 ? "+" : "−"}{fmt(Math.abs(px(x.net)))}
                        </span>
                      </div>
                    ))}
                    <div style={{fontSize:9,color:FAINT,fontWeight:700,marginTop:9,lineHeight:1.5}}>
                      Red is what the night charged, green is what the day earned.
                    </div>
                  </div>
                );
              })()}

              {/* Mission by mission, worst bleed first */}
              <div style={{...C.sectionTitle,margin:"18px 2px 10px"}}>Mission by mission</div>
              {L.rows.length === 0 && (
                <div style={{...C.glass,fontSize:12,color:DIM,fontWeight:700,textAlign:"center",padding:"20px 16px"}}>
                  Nothing is scheduled for today.
                </div>
              )}
              {L.rows.map(r=>{
                const t = data.tasks.find(x=>x.id===r.id);
                const cat = data.categories.find(c=>c.id===t.catId);
                const color = t.color || cat?.color || T.accent;
                const pct = Math.min(100, (r.reps / r.target) * 100);
                return (
                  <div key={r.id}
                    onClick={()=>{ setDetailTaskId(r.id);
                      setCalCursor({y:dayNow().getFullYear(), m:dayNow().getMonth()}); }}
                    style={{...C.glass,padding:"11px 13px",marginBottom:9,cursor:"pointer",
                      border:`1px solid ${r.risk > 0 ? BAD+"44" : r.done ? GOOD+"33" : LINE}`}}>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <div style={{width:32,height:32,borderRadius:11,flexShrink:0,background:`${color}33`,
                        display:"flex",alignItems:"center",justifyContent:"center",fontSize:16}}>
                        {iconFor(t,cat)}
                      </div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:13,fontWeight:800,color:"#fff",display:"flex",
                          alignItems:"center",gap:6,whiteSpace:"nowrap",overflow:"hidden"}}>
                          <span style={{minWidth:0,overflow:"hidden",textOverflow:"ellipsis"}}>{r.name}</span>
                          {r.cursed && (
                            <svg width="12" height="12" viewBox="0 0 13 13" style={{flexShrink:0}}>
                              {curseMarkEls(6.5,6.5,6,1)}</svg>
                          )}
                          {r.frozen && <span style={{fontSize:11,flexShrink:0}}>❄</span>}
                        </div>
                        <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:2}}>
                          {r.reps}/{r.target} · {diffShort(r.importance)} RANK
                        </div>
                      </div>
                      <div style={{textAlign:"right",flexShrink:0}}>
                        {r.done ? (
                          <div style={{fontSize:12,fontWeight:900,color:GOOD}}>+{fmt(px(r.got))}</div>
                        ) : r.frozen ? (
                          <div style={{fontSize:10,fontWeight:900,color:"#7fd4ff"}}>FROZEN</div>
                        ) : (
                          <div style={{fontSize:13,fontWeight:900,color:BAD}}>−{fmt(px(r.risk))}</div>
                        )}
                        <div style={{fontSize:9,color:FAINT,fontWeight:800,marginTop:1}}>
                          {r.done ? "banked" : r.frozen ? "costs nothing" : `+${fmt(px(r.left))} if you finish`}
                        </div>
                      </div>
                    </div>
                    <div style={{height:5,borderRadius:3,background:"rgba(0,0,0,0.3)",marginTop:9,overflow:"hidden"}}>
                      <div style={{height:"100%",width:`${pct}%`,borderRadius:3,
                        background: r.done ? GOOD : color, transition:"width .4s ease"}}/>
                    </div>
                    {!r.done && !r.frozen && r.reps > 0 && (
                      <div style={{fontSize:9,color:"#ffc46b",fontWeight:800,marginTop:6,lineHeight:1.45}}>
                        Part-done still loses the whole {fmt(px(r.risk))} — only the full {r.target} clears it.
                      </div>
                    )}
                  </div>
                );
              })}

              {/* The rule that catches people out */}
              <div style={{...C.glass,marginTop:4}}>
                <div style={C.label}>HOW THE NIGHT CHARGES YOU</div>
                <div style={{fontSize:11,color:DIM,fontWeight:700,lineHeight:1.6}}>
                  XP you earn is pro-rata — two of three reps pays two thirds. The
                  penalty is not: anything short of the full target loses the whole
                  amount. A curse mark multiplies only that penalty ({CURSE_MULT}&times;),
                  never the reward.
                  <br/><br/>
                  Nothing is final. Log a missed day later from its mission calendar
                  and the full penalty is handed straight back, curse mark included.
                  {weeklyHabits.length > 0 && (
                    <><br/><br/>Your {weeklyHabits.length} weekly habit{weeklyHabits.length>1?"s":""} can
                    only ever add XP — they are never charged at the rollover.</>
                  )}
                </div>
              </div>
              <div style={{height:8}}/>
            </div>
          );
        })()}

        {view==="stats" && (
          <div style={{padding:"14px 16px"}}>
            <div onClick={()=>setView("record")}
              style={{...C.glass,marginBottom:14,padding:"12px 14px",cursor:"pointer",
                display:"flex",alignItems:"center",gap:11}}>
              <div style={{display:"flex",gap:BLOCK?3:2,flexShrink:0}}>
                {BADGE_TIERS.map(bt=>{
                  const got = todayPct!=null && todayPct>=bt.need;
                  const art = <DayBadge tier={bt.t} size={25} earned={got}/>;
                  if (!BLOCK) return <div key={bt.t}>{art}</div>;
                  return <div key={bt.t} style={{width:33,height:33,display:"flex",alignItems:"center",
                    justifyContent:"center",...plate(got, bt.light)}}>{art}</div>;
                })}
              </div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:13,fontWeight:900,color:"#fff"}}>Daily Record</div>
                <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:1}}>
                  Every day's badge, month by month
                </div>
              </div>
              <div style={{fontSize:18,color:FAINT}}>›</div>
            </div>
            <div style={{...C.sectionTitle,margin:"18px 2px 4px"}}>The Path of Ascension</div>
            <div style={{fontSize:11,color:DIM,margin:"0 2px 12px",fontWeight:700}}>Tap ✎ to rename a rank.</div>
            {LEVELS.filter(L=>!L.reserve).map(L=>{
              const achieved = level.lvl >= L.lvl;
              const isNext = level.lvl + 1 === L.lvl;
              const isCurrent = level.lvl === L.lvl;
              return (
                <div key={L.lvl} style={{
                  display:"flex",alignItems:"center",gap:12,
                  background: isNext ? "rgba(255,255,255,0.14)" : GLASS,
                  backdropFilter:"blur(14px)",WebkitBackdropFilter:"blur(14px)",
                  border: isNext ? `2px solid ${T.accent}` : isCurrent ? `1.5px solid rgba(255,255,255,0.5)` : `1px solid ${LINE}`,
                  borderRadius:20,padding:"11px 13px",marginBottom:9,
                  boxShadow: isNext ? `0 0 24px ${T.accent}55` : "0 4px 16px rgba(0,0,0,0.25)",
                }}>
                  <div style={{flexShrink:0,width:68,display:"flex",justifyContent:"center"}}>
                    <PixelCharacter level={L.lvl} character={cz} scale={2.7} previewAllGear/>
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
                      <span style={{fontSize:9.5,fontWeight:900,color:"#fff",background:"rgba(0,0,0,0.3)",borderRadius:8,padding:"2.5px 8px"}}>LV {L.lvl}</span>
                      {editingTitleLvl===L.lvl ? (
                        <input autoFocus style={{...C.input,padding:"6px 10px",fontSize:13.5,width:130}}
                          value={titleDraft} onChange={e=>setTitleDraft(e.target.value)}
                          onKeyDown={e=>{if(e.key==="Enter")saveTitle(L.lvl);}}/>
                      ) : (
                        <span style={{fontSize:15,fontWeight:900,color:"#fff"}}>
                          {getTitle(data, L.lvl)}
                        </span>
                      )}
                      {isNext && <span style={{fontSize:9,fontWeight:900,color:"#2a1600",background:T.accent,borderRadius:8,padding:"2.5px 8px"}}>NEXT</span>}
                      {isCurrent && <span style={{fontSize:9,fontWeight:900,color:T.accent}}>◄ YOU</span>}
                      {achieved && !isCurrent && <span style={{fontSize:12,color:GOOD}}>✓</span>}
                      {!achieved && !isNext && <span style={{fontSize:11,color:FAINT}}>🔒</span>}
                    </div>
                    <div style={{fontSize:11.5,color:isNext?"#fff":DIM,marginTop:4,fontWeight:isNext?800:600}}>
                      {achieved ? "Earned"
                        : `${Math.max(0, xpInt(L.lvl*4.2 - xpNow))} XP to go`}
                    </div>
                  </div>
                  {editingTitleLvl===L.lvl ? (
                    <button onClick={()=>saveTitle(L.lvl)} style={{background:"none",border:"none",color:GOOD,fontSize:17,cursor:"pointer",padding:4}}>✓</button>
                  ) : (
                    <button onClick={()=>{setEditingTitleLvl(L.lvl); setTitleDraft(getTitle(data,L.lvl));}}
                      style={{background:"rgba(0,0,0,0.25)",border:"none",borderRadius:10,color:DIM,fontSize:13,cursor:"pointer",padding:"6px 8px"}}>✎</button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* ══ DESIGN ══ */}
        {view==="design" && (
          <div style={{padding:"14px 16px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
              <div style={C.sectionTitle}>Design</div>
              <button style={{...C.btnSm,padding:"9px 14px",fontSize:11.5}} onClick={()=>setView("settings")}>‹ SETTINGS</button>
            </div>
            {/* SKY THEME */}
            <div style={C.glass}>
              <div style={C.label}>SKY</div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:9}}>
                {[LIVE_THEME, ...THEME_KEYS].map(key=>{
                  // The live tile previews the sky you would get RIGHT NOW, so
                  // it is honest about what picking it does at this hour.
                  const live = key === LIVE_THEME;
                  const th = live ? resolveTheme(LIVE_THEME, new Date().getHours(), atRisk) : THEMES[key];
                  const on = S.theme===key;
                  return (
                    <button key={key} onClick={()=>setSetting("theme",key)}
                      style={{
                        background:`linear-gradient(180deg,${th.sky[0]},${th.sky[1]} 55%,${th.sky[2]})`,
                        border:on?"2.5px solid #ffffff":"1.5px solid rgba(255,255,255,0.18)",
                        borderRadius:16,padding:0,cursor:"pointer",height:74,position:"relative",overflow:"hidden",
                        boxShadow:on?"0 0 18px rgba(255,255,255,0.45)":"0 4px 12px rgba(0,0,0,0.3)",
                      }}>
                      <svg width="100%" height="100%" viewBox="0 0 100 74" preserveAspectRatio="none" style={{position:"absolute",inset:0}}>
                        <circle cx="74" cy="18" r="9" fill={th.sun} opacity="0.95"/>
                        <polygon fill={th.m2} points="0,74 0,52 26,34 50,52 74,32 100,50 100,74"/>
                        <polygon fill={th.m3} points="0,74 0,64 34,46 66,64 100,52 100,74"/>
                      </svg>
                      {live && (
                        <div style={{position:"absolute",top:5,left:0,right:0,fontSize:7.5,
                          fontWeight:900,letterSpacing:0.6,color:"rgba(255,255,255,0.85)",
                          textShadow:"0 1px 4px rgba(0,0,0,0.7)"}}>NOW: {th.name.toUpperCase()}</div>
                      )}
                      <div style={{position:"absolute",bottom:5,left:0,right:0,fontSize:9,fontWeight:900,color:"#fff",textShadow:"0 1px 4px rgba(0,0,0,0.6)"}}>{live ? "FOLLOW THE DAY" : th.name.toUpperCase()}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* DISPLAY */}
            <div style={C.glass}>
              <div style={C.label}>STAT DISPLAY</div>
              <div style={{display:"flex",gap:8,marginBottom:16}}>
                {[["radar","RADAR"],["bars","BARS"],["none","HIDDEN"]].map(([v,l])=>(
                  <button key={v} style={C.chip(S.statStyle===v)} onClick={()=>setSetting("statStyle",v)}>{l}</button>
                ))}
              </div>
              <div style={C.label}>HOME MISSION LAYOUT</div>
              <div style={{display:"flex",gap:8,marginBottom:8,flexWrap:"wrap"}}>
                {QUEST_LAYOUTS.map(({id,label})=>(
                  <button key={id} style={C.chip(S.questLayout===id)}
                    onClick={()=>{ setSetting("questLayout",id); setFocusIdx(0); }}>{label}</button>
                ))}
              </div>
              {/* The blurb belongs to the layout, so it cannot fall out of step
                  with what is actually selected. */}
              <div style={{fontSize:10,color:FAINT,fontWeight:700,marginBottom:16,lineHeight:1.5}}>
                {(QUEST_LAYOUTS.find(l=>l.id===S.questLayout)||QUEST_LAYOUTS[0]).blurb}
              </div>

              {/* HAND SIGNS */}
              <div style={C.label}>HAND SIGNS</div>
              <div style={{display:"flex",gap:8,marginBottom:8}}>
                {[[false,"OFF"],[true,"ON"]].map(([v,l])=>(
                  <button key={l} style={C.chip(!!S.handSigns===v)}
                    onClick={()=>setSetting("handSigns",v)}>{l}</button>
                ))}
              </div>
              <div style={{fontSize:10,color:FAINT,fontWeight:700,marginBottom:16,lineHeight:1.5}}>
                Makes the hardest missions cost more than a flick of the thumb. An
                S-rank asks for three seals, an A-rank two, and the ring runs them
                one at a time as you hold — same gesture, longer, with the seal
                named as it locks in. Everything B-rank and under is the ordinary
                hold. Each mission always asks for the same seals.
              </div>
              <div style={C.label}>MISSION CARD STYLE</div>
              <div style={{display:"flex",gap:8,marginBottom:16}}>
                {[["vivid","VIVID"],["tinted","TINTED"]].map(([v,l])=>(
                  <button key={v} style={C.chip(S.cardStyle===v)} onClick={()=>setSetting("cardStyle",v)}>{l}</button>
                ))}
              </div>
              <div style={{fontSize:10,color:FAINT,fontWeight:700,marginTop:-8,marginBottom:16}}>Vivid = full color cards · Tinted = subtle glass with a touch of color</div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginTop:16}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>"This Week" on home</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Off = weekly habits show on the Missions page instead</div>
                </div>
                <Switch on={S.weeklyOnHome!==false} onToggle={()=>setSetting("weeklyOnHome",!(S.weeklyOnHome!==false))}/>
              </div>
            </div>

            {/* CHARACTER */}
            <div style={C.glass}>
              <div style={C.label}>YOUR CHAMPION</div>
              <div style={{display:"flex",justifyContent:"center",marginBottom:14}}>
                <PixelCharacter level={wornLvl} character={cz} scale={6.5} idle cosmetics={cosmetics} pet={null}/>
              </div>
              <div style={{...C.label,marginBottom:6}}>OUTFIT</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:6}}>
                {LEVELS.filter(L=>L.lvl<=level.lvl).map(L=>{
                  const on = wornLvl === L.lvl;
                  return (
                    <button key={L.lvl} onClick={()=>setChar("appearLevel", L.lvl===level.lvl ? null : L.lvl)}
                      style={{padding:"8px 11px",borderRadius:12,cursor:"pointer",fontFamily:FONT,
                        fontSize:10.5,fontWeight:900,letterSpacing:0.3,
                        border: on ? `2px solid ${T.accent}` : `1px solid ${LINE}`,
                        background: on ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.05)",
                        color: on ? "#fff" : DIM}}>
                      {getTitle(data, L.lvl)}
                    </button>
                  );
                })}
              </div>
              <div style={{fontSize:10,color:FAINT,fontWeight:700,marginBottom:14,lineHeight:1.5}}>
                Wear any rank you have already earned. Your actual rank never changes.
              </div>
              <div style={{...C.label,marginBottom:6}}>BODY</div>
              <div style={{display:"flex",gap:8,marginBottom:14}}>
                {BODIES.map(([v,l])=>(
                  <button key={v} style={C.chip(cz.body===v)} onClick={()=>setChar("body",v)}>{l.toUpperCase()}</button>
                ))}
              </div>
              <div style={{...C.label,marginBottom:6}}>HAIRSTYLE</div>
              <div style={{display:"flex",gap:7,flexWrap:"wrap",marginBottom:14}}>
                {HAIRSTYLES.map(([v,l])=>(
                  <button key={v} style={{...C.chip(cz.hairstyle===v),flex:"0 0 auto",padding:"10px 15px"}} onClick={()=>setChar("hairstyle",v)}>{l.toUpperCase()}</button>
                ))}
              </div>
              {[["skin","SKIN",SKINS],["hair","HAIR",HAIRS],["shirt","SHIRT",SHIRTS],["pants","PANTS",PANTS]].map(([key,lab,opts])=>(
                <div key={key} style={{marginBottom:12}}>
                  <div style={{...C.label,marginBottom:6}}>{lab}</div>
                  <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                    {opts.map(col=>(
                      <button key={col} onClick={()=>setChar(key,col)}
                        style={{width:32,height:32,borderRadius:"50%",background:col,cursor:"pointer",
                          border:cz[key]===col?"3px solid #ffffff":"2px solid rgba(255,255,255,0.2)",padding:0,
                          boxShadow:cz[key]===col?"0 0 12px rgba(255,255,255,0.5)":"none"}}/>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* WARDROBE */}
            <div style={C.glass}>
              <div style={C.label}>WARDROBE</div>
              <div style={{fontSize:11,color:DIM,marginBottom:12,fontWeight:600}}>Unlocked gear can be worn or stored.</div>
              {GEAR.map(g=>{
                const unlocked = level.lvl >= g.lvl;
                const worn = cz.equipped[g.slot] !== false;
                return (
                  <div key={g.slot} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"9px 0",borderBottom:`1px solid ${LINE}`,opacity:unlocked?1:0.5}}>
                    <div>
                      <div style={{fontSize:13.5,fontWeight:800,color:"#fff"}}>{g.name}</div>
                      <div style={{fontSize:10,color:unlocked?GOOD:FAINT,fontWeight:800,marginTop:1}}>
                        {unlocked?"UNLOCKED":`UNLOCKS AT LV ${g.lvl}`}
                      </div>
                    </div>
                    {unlocked
                      ? <Switch on={worn} onToggle={()=>toggleGear(g.slot)}/>
                      : <span style={{fontSize:14,color:FAINT}}>🔒</span>}
                  </div>
                );
              })}
            </div>

            {/* DOJUTSU — each eye is set on its own */}
            <div style={C.glass}>
              <div style={C.label}>DOJUTSU</div>
              <div style={{fontSize:10.5,color:FAINT,fontWeight:700,marginTop:-6,marginBottom:11,lineHeight:1.45}}>
                Awakened by holding a streak on a mission. Set the goal in the mission itself.
                Left and right are as you look at him. Hidden under the ANBU mask.
              </div>
              {[["eyeL","l","LEFT EYE"],["eyeR","r","RIGHT EYE"]].map(([slot,lr,label])=>(
                <div key={slot} style={{marginBottom:14}}>
                  <div style={{...C.label,marginBottom:7}}>{label}</div>
                  <div style={{display:"flex",flexWrap:"wrap",gap:9}}>
                    <button onClick={()=>setCos(slot, null)}
                      style={{height:48,padding:"0 13px",borderRadius:14,cursor:"pointer",fontFamily:FONT,
                        fontSize:10,fontWeight:900,color:"#fff",background:"rgba(255,255,255,0.06)",
                        border:!cosmetics[slot]?`2px solid ${T.accent}`:`1px solid ${LINE}`}}>NONE</button>
                    {EYES.map(e=>{
                      const have = eyeOwnedOn(data.wallet, e.id, lr);
                      const on = cosmetics[slot]===e.id;
                      let q = 0;
                      return (
                        <button key={e.id} onClick={()=>have && setCos(slot, on?null:e.id)}
                          title={e.name}
                          style={{width:48,height:48,padding:0,borderRadius:14,position:"relative",
                            cursor:have?"pointer":"default",background:"rgba(255,255,255,0.06)",
                            border:on?`2px solid ${T.accent}`:`1px solid ${LINE}`,
                            filter:have?"none":"grayscale(1) brightness(0.45)"}}>
                          <svg width="35" height="35" viewBox="0 0 40 40" style={{display:"block",margin:"0 auto"}}>
                            {drawEye([], e.id, 20, 20, 17, ()=>q++)}
                          </svg>
                          {!have && <span style={{position:"absolute",top:2,right:3,fontSize:10}}>🔒</span>}
                          {have && !on && !Object.values(cosmetics).includes(e.id) && (
                            <span style={{position:"absolute",top:-5,right:-4,fontSize:7.5,
                              fontWeight:900,letterSpacing:0.3,color:"#2a1a00",background:"#ffb020",
                              borderRadius:BLOCK?0:7,padding:"1px 4px",
                              boxShadow:"0 0 8px rgba(255,176,32,0.6)"}}>NEW</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{fontSize:10,color:DIM,fontWeight:800,marginTop:8}}>
                    {cosmetics[slot] ? (eyeById(cosmetics[slot])||{}).name : "Nothing in this eye"}
                  </div>
                </div>
              ))}
              {/* One tap when you want the pair to match rather than clash. */}
              <div style={{display:"flex",gap:8}}>
                <button style={{...C.btnSm,flex:1,padding:"11px",fontSize:10.5}}
                  onClick={()=>{ const v = cosmetics.eyeL;
                    if (v && !eyeOwnedOn(data.wallet, v, "r")) { toast$("NOT AWAKENED IN THE RIGHT EYE YET","#ffc46b"); return; }
                    setCos("eyeR", v || null); }}>MATCH LEFT →</button>
                <button style={{...C.btnSm,flex:1,padding:"11px",fontSize:10.5}}
                  onClick={()=>{ const v = cosmetics.eyeR;
                    if (v && !eyeOwnedOn(data.wallet, v, "l")) { toast$("NOT AWAKENED IN THE LEFT EYE YET","#ffc46b"); return; }
                    setCos("eyeL", v || null); }}>← MATCH RIGHT</button>
              </div>
            </div>

            {/* RESETS — each one stands alone */}
            <div style={{...C.glass,border:`1.5px solid ${BAD}44`}}>
              <div style={{...C.label,color:BAD}}>RESET</div>
              <div style={{fontSize:10.5,color:FAINT,fontWeight:700,marginTop:-6,marginBottom:12,lineHeight:1.45}}>
                Each of these is independent.
              </div>
              <button style={{...C.btnSm,width:"100%",padding:"13px",marginBottom:8}}
                onClick={()=>setConfirmBox({type:"resetDojutsu"})}>
                👁 RESET DOJUTSU <span style={{color:FAINT,fontWeight:700}}>· eyes only</span>
              </button>
              <button style={{...C.btnSm,width:"100%",padding:"13px"}}
                onClick={()=>setConfirmBox({type:"resetSummons"})}>
                🦊 RESET SUMMONS <span style={{color:FAINT,fontWeight:700}}>· beasts only</span>
              </button>
              <div style={{height:1,background:LINE,margin:"16px 0 14px"}}/>
              <div style={{fontSize:10,color:BAD,fontWeight:900,letterSpacing:1,marginBottom:7}}>
                ⚠ THIS ONE ERASES PROGRESS
              </div>
              <button style={{...C.btnSm,width:"100%",padding:"15px",color:"#fff",
                  background:`${BAD}33`,border:`1.5px solid ${BAD}`}}
                onClick={()=>setConfirmBox({type:"resetWardrobe"})}>
                ↺ RESET WARDROBE
                <div style={{fontSize:9.5,color:"#ffb3b3",fontWeight:700,marginTop:3}}>
                  wipes every mission&rsquo;s history and your rank
                </div>
              </button>
            </div>

            {/* MY COSMETICS (shop items, managed here on the character page) */}
            <div style={C.glass}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div style={{...C.label,marginBottom:0}}>MY SUMMONS</div>
                <button style={{...C.btnSm,padding:"7px 12px"}} onClick={()=>setView("shop")}>SUMMONS →</button>
              </div>
              {(() => {
                const owned = SHOP.filter(it=>(data.wallet.owned||[]).includes(it.id));
                if (owned.length===0 && !data.wallet.pet) {
                  return <div style={{fontSize:11.5,color:DIM,fontWeight:600,marginTop:10,lineHeight:1.5}}>
                    Nothing yet. Hold a perfect-day streak and the tailed beasts answer one by one — they&rsquo;ll appear here to equip.
                  </div>;
                }
                const groups = [["pet","TAILED BEASTS"]];
                return groups.map(([type,label])=>{
                  const items = owned.filter(it=>it.type===type);
                  if (!items.length) return null;
                  return (
                    <div key={type} style={{marginTop:12}}>
                      <div style={{fontSize:9,fontWeight:800,color:FAINT,letterSpacing:1,marginBottom:7}}>{label}</div>
                      <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
                        {items.map(it=>{
                          const equipped = type==="pet" ? !!petSlotOf(data.wallet, it.id) : cosmetics[type]===it.id;
                          return (
                            <button key={it.id} onClick={()=>setBeastId(it.id)} style={{
                              display:"flex",flexDirection:"column",alignItems:"center",gap:4,
                              background:equipped?"rgba(255,255,255,0.16)":"rgba(255,255,255,0.06)",
                              border:equipped?`2px solid ${RARITY[it.rarity].color}`:`1px solid ${LINE}`,
                              borderRadius:14,padding:"9px 8px",cursor:"pointer",minWidth:62}}>
                              <div style={{height:30,display:"flex",alignItems:"center"}}>
                                <ShopPreview item={it}/>
                              </div>
                              <div style={{fontSize:8.5,fontWeight:800,color:equipped?"#fff":DIM,textAlign:"center",lineHeight:1.1}}>{it.name}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        )}

        {/* ══ SETTINGS ══ */}
        {/* ══ THE RIVAL ══ */}
        {view==="boss" && (()=>{
          // You can call him out from behind now. Being ahead is no longer the
          // price of entry, it is just better odds.
          const odds = duelOdds(playerPow, rivalPow);
          const bankroll = duelBankroll();
          const foughtToday = duelFoughtToday();
          const canFight = bankroll >= 1 && !foughtToday;
          const pct = rivalPow > 0 ? Math.max(0, Math.min(100, (playerPow/rivalPow)*100)) : 100;
          const aura = ["#7a3fd6","#9a3fd6","#c23fa8","#e0432f","#ffb020"][stage];
          // He only speaks when the standings change enough to be worth a word.
          const line = canFight
            ? "You caught me. Pick up a blade."
            : gap > (R.rate||28) * 6
              ? "You stopped. I didn't."
              : gap > (R.rate||28) * 2
                ? "Still ahead. Comfortably."
                : "Don't. You're close.";
          const daysBehind = Math.max(1, Math.ceil(gap / Math.max(1, R.rate||28)));
          return (
          <div style={{padding:"14px 16px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
              <div style={C.sectionTitle}>The Rival</div>
              <div style={{fontSize:10,fontWeight:900,color:FAINT,letterSpacing:1}}>ARC {R.arc||1}</div>
            </div>

            {/* THE GAP — the only number that matters */}
            <div style={{...C.glass,padding:"16px 16px 14px",textAlign:"center",
              border:canFight?`2px solid ${T.accent}`:undefined}}>
              <div style={{fontSize:9.5,fontWeight:900,letterSpacing:1.6,color:FAINT}}>
                {canFight ? "YOU HAVE CAUGHT HIM" : "HE IS AHEAD BY"}
              </div>
              <div style={{fontSize:52,fontWeight:900,lineHeight:1.05,marginTop:2,
                color: canFight ? T.accent : aura,
                textShadow:`0 0 26px ${canFight?T.accent:aura}77`}}>
                {canFight ? "—" : gap.toLocaleString()}
              </div>
              {!canFight && (
                <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginTop:2}}>
                  about {daysBehind} {daysBehind===1?"day":"days"} of training
                </div>
              )}
              <div style={{height:12,background:"rgba(0,0,0,0.35)",borderRadius:7,overflow:"hidden",marginTop:13,
                border:`1px solid ${LINE}`}}>
                <div style={{width:`${pct}%`,height:"100%",
                  background:`linear-gradient(90deg,${T.accent},${aura})`,
                  boxShadow:`0 0 14px ${aura}`,transition:"width .5s"}}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",marginTop:7}}>
                <div style={{textAlign:"left"}}>
                  <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:1}}>YOU</div>
                  <div style={{fontSize:17,fontWeight:900,color:"#fff"}}>{playerPow.toLocaleString()}</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:1}}>{RIVAL_NAME}</div>
                  <div style={{fontSize:17,fontWeight:900,color:aura}}>{rivalPow.toLocaleString()}</div>
                </div>
              </div>
            </div>

            {/* HIM */}
            <div style={{...C.glass,padding:0,overflow:"hidden"}}>
              <div style={{position:"relative",background:`radial-gradient(circle at 50% 55%, ${aura}22, rgba(0,0,0,0.45) 70%)`}}>
                <KaedoArt stage={stage} style={{width:"100%",height:250,display:"block"}}/>
                <div style={{position:"absolute",left:0,right:0,bottom:0,padding:"22px 14px 11px",
                  background:"linear-gradient(180deg,rgba(0,0,0,0) 0%,rgba(0,0,0,0.82) 62%)"}}>
                  <div style={{fontSize:19,fontWeight:900,color:"#fff",letterSpacing:1}}>
                    {RIVAL_NAME} <span style={{fontSize:12,fontWeight:800,color:aura}}>{arcTitle(R.arc)}</span>
                  </div>
                  <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:1}}>
                    trains {Math.round(R.rate||28)} power a day · beaten {R.wins||0}×
                  </div>
                </div>
              </div>
              <div style={{padding:"13px 15px",borderTop:`1px solid ${LINE}`}}>
                <div style={{fontSize:13.5,fontWeight:700,color:"#fff",fontStyle:"italic",lineHeight:1.45}}>
                  “{line}”
                </div>
              </div>
            </div>

            {canFight ? (
              <>
                {/* The odds, said plainly before you commit. Calling him out
                    from behind is allowed and pays accordingly. */}
                <div style={{...C.glass,padding:"12px 14px",marginBottom:10,
                  display:"flex",alignItems:"center",gap:12}}>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>
                      YOUR ODDS
                    </div>
                    <div style={{fontSize:20,fontWeight:900,marginTop:1,
                      color: odds >= 0.6 ? GOOD : odds >= 0.35 ? "#ffc46b" : BAD}}>
                      {Math.round(odds*100)}%
                    </div>
                  </div>
                  <div style={{textAlign:"right"}}>
                    <div style={{fontSize:8.5,fontWeight:900,color:FAINT,letterSpacing:0.6}}>
                      A WIN PAYS
                    </div>
                    <div style={{fontSize:20,fontWeight:900,color:T.accent,marginTop:1}}>
                      {duelPayout(odds).toFixed(1)}&times;
                    </div>
                  </div>
                </div>
                <button onClick={()=>setDuel({stage:"fight"})}
                  style={{...C.btn,width:"100%",padding:"17px",fontSize:14.5,letterSpacing:1.4,
                    background:`linear-gradient(135deg,${T.accent},${aura})`,
                    boxShadow:`0 0 26px ${aura}88`,animation:"glowPulse 1.5s ease-in-out infinite"}}>
                  ⚔ CHALLENGE HIM
                </button>
                <div style={{fontSize:9,color:FAINT,fontWeight:700,textAlign:"center",
                  marginTop:7,lineHeight:1.5}}>
                  You can stake up to {bankroll} XP — everything above your rank floor.
                  Losing costs the stake and never a rank.
                </div>
              </>
            ) : (
              <div style={{...C.glass,textAlign:"center",padding:"14px"}}>
                <div style={{fontSize:11.5,color:DIM,fontWeight:700,lineHeight:1.5}}>
                  {foughtToday
                    ? <>You have already faced him today.<br/>He will be here tomorrow.</>
                    : <>Nothing to stake yet.<br/>Earn some room above your rank floor first.</>}
                </div>
              </div>
            )}

            {/* YOUR FORM */}
            <div style={{...C.glass,padding:"14px 15px"}}>
              <div style={{...C.label,marginBottom:10}}>YOUR FORM</div>
              <div style={{display:"flex",alignItems:"center",gap:13}}>
                <div style={{width:58,height:58,borderRadius:"50%",flexShrink:0,
                  display:"flex",alignItems:"center",justifyContent:"center",
                  background: myForm.aura ? `radial-gradient(circle, ${myForm.aura}66, transparent 72%)` : "rgba(255,255,255,0.05)",
                  boxShadow: myForm.aura ? `0 0 22px ${myForm.aura}88` : "none"}}>
                  <div style={{fontSize:25}}>{myForm.n>=5?"✷":myForm.n>=3?"✦":myForm.n>=1?"✧":"·"}</div>
                </div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:16,fontWeight:900,letterSpacing:1.2,
                    color: myForm.aura || "#fff"}}>{myForm.name}</div>
                  <div style={{fontSize:10,color:DIM,fontWeight:700,fontStyle:"italic",marginTop:1}}>{myForm.line}</div>
                  {upNextForm && (
                    <div style={{fontSize:9.5,color:FAINT,fontWeight:800,marginTop:4}}>
                      {(upNextForm.at - playerPow).toLocaleString()} to {upNextForm.name}
                    </div>
                  )}
                </div>
              </div>
              <div style={{display:"flex",gap:4,marginTop:12}}>
                {FORMS.slice(1).map(f=>(
                  <div key={f.n} style={{flex:1,height:5,borderRadius:3,
                    background: playerPow>=f.at ? (f.aura||"#fff") : "rgba(255,255,255,0.1)",
                    boxShadow: playerPow>=f.at ? `0 0 8px ${f.aura}` : "none"}}/>
                ))}
              </div>
            </div>

            {/* THE ARC */}
            <div style={{...C.glass,padding:"14px 15px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:4}}>
                <div style={C.label}>THE ARC</div>
                <div style={{fontSize:9.5,fontWeight:900,color:FAINT}}>
                  {Math.min(STORY.length,(data.story||{}).unlocked||0)}/{STORY.length}
                </div>
              </div>
              <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginBottom:11,lineHeight:1.5}}>
                One chapter opens each day you finish everything you scheduled.
              </div>
              {STORY.map((ch,i)=>{
                const open = i < ((data.story||{}).unlocked||0);
                return (
                  <div key={i} onClick={()=>open && setStoryOpen(i)}
                    style={{display:"flex",alignItems:"center",gap:10,padding:"9px 0",
                      borderBottom: i<STORY.length-1?`1px solid ${LINE}`:"none",
                      cursor: open?"pointer":"default", opacity: open?1:0.35}}>
                    <div style={{width:24,height:24,flexShrink:0,borderRadius:"50%",
                      background: open?`${aura}33`:"rgba(255,255,255,0.05)",
                      border:`1px solid ${open?aura:"rgba(255,255,255,0.1)"}`,
                      display:"flex",alignItems:"center",justifyContent:"center",
                      fontSize:9.5,fontWeight:900,color:open?"#fff":FAINT}}>{open?i+1:"🔒"}</div>
                    <div style={{flex:1,fontSize:12.5,fontWeight:800,color:open?"#fff":FAINT}}>
                      {open ? ch.t : "————"}
                    </div>
                    {open && <div style={{fontSize:13,color:FAINT}}>›</div>}
                  </div>
                );
              })}
              {((data.story||{}).unlocked||0) >= STORY.length && (
                <div style={{fontSize:10,color:DIM,fontWeight:700,textAlign:"center",marginTop:10}}>
                  The arc is finished. He isn't.
                </div>
              )}
            </div>
          </div>
          );
        })()}

        {/* CHAPTER READER */}
        {storyOpen !== null && STORY[storyOpen] && (
          <div style={C.modal} onClick={()=>setStoryOpen(null)}>
            <div style={C.sheet} onClick={e=>e.stopPropagation()}>
              <div style={{fontSize:9.5,fontWeight:900,letterSpacing:1.6,color:FAINT}}>CHAPTER {storyOpen+1}</div>
              <div style={{fontSize:21,fontWeight:900,color:"#fff",marginTop:3,marginBottom:14}}>{STORY[storyOpen].t}</div>
              <div style={{fontSize:14,lineHeight:1.72,color:"rgba(255,255,255,0.9)",fontWeight:500,whiteSpace:"pre-wrap"}}>
                {STORY[storyOpen].b}
              </div>
              <button style={{...C.btn,width:"100%",marginTop:20,padding:"14px"}} onClick={()=>setStoryOpen(null)}>CLOSE</button>
            </div>
          </div>
        )}

        {/* TRIALS — every standing way to earn XP */}
        {trialsOpen && (
          <div style={C.modal} onClick={()=>setTrialsOpen(false)}>
            <div style={C.sheet} onClick={e=>e.stopPropagation()}>
              <div style={{fontSize:20,fontWeight:900,color:"#fff"}}>Trials</div>
              <div style={{fontSize:11,color:DIM,fontWeight:700,marginTop:0,marginBottom:14,lineHeight:1.5}}>
                Three a day, fresh each morning. Some are racing a clock.
              </div>
              {dailyTrialsFor(data, today).map(t=>{
                const prog = trialProgress(t), done = trialClaimed(t);
                const met = prog >= t.need, live = trialOpen(t);
                const expired = !live && !done;
                return (
                  <div key={t.id} style={{...C.glass,padding:"12px 14px",
                    border:`1px solid ${done?GOOD+"55":expired?LINE:T.accent+"55"}`,opacity:expired?0.5:1}}>
                    <div style={{display:"flex",alignItems:"center",gap:11}}>
                      <div style={{fontSize:18}}>{done?"🏅":expired?"⌛":t.by?"⏰":"🎯"}</div>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{fontSize:12.5,fontWeight:800,color:"#fff"}}>{t.label}</div>
                        <div style={{height:5,borderRadius:3,background:"rgba(0,0,0,0.3)",marginTop:6,overflow:"hidden"}}>
                          <div style={{height:"100%",width:`${Math.min(100,(prog/t.need)*100)}%`,
                            borderRadius:3,background:done?GOOD:T.accent}}/>
                        </div>
                      </div>
                      {done ? <div style={{fontSize:10,fontWeight:900,color:GOOD}}>DONE ✓</div>
                        : expired ? <div style={{fontSize:9.5,fontWeight:900,color:FAINT}}>MISSED</div>
                        : met ? <button onClick={()=>claimTrial(t)}
                            style={{...C.btn,padding:"9px 12px",fontSize:10.5,whiteSpace:"nowrap",
                              animation:"glowPulse 1.6s ease-in-out infinite"}}>+{xpInt(t.xp)} XP</button>
                        : <div style={{textAlign:"center",whiteSpace:"nowrap"}}>
                            <div style={{fontSize:13,fontWeight:900,color:"#fff"}}>{Math.min(prog,t.need)}/{t.need}</div>
                            <div style={{fontSize:8,fontWeight:800,color:DIM}}>+{xpInt(t.xp)} XP</div>
                          </div>}
                    </div>
                  </div>
                );
              })}
              <div style={{...C.label,marginTop:16,marginBottom:8}}>LIFETIME</div>
            <div style={{...C.sectionTitle, margin:"18px 2px 12px"}}>Trophies</div>
            <div style={C.glass}>
              {TROPHIES.map((t,i)=>{
                const claimedOn = (data.trophies||{})[t.id];
                const unlocked = claimedOn || t.check(data);
                return (
                  <div key={t.id} style={{display:"flex",alignItems:"center",gap:12,padding:"10px 2px",
                    borderBottom: i<TROPHIES.length-1 ? `1px solid ${LINE}` : "none", opacity: unlocked?1:0.45}}>
                    <div style={{fontSize:22,width:32,textAlign:"center",filter:unlocked?"none":"grayscale(1)"}}>{t.icon}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:800,color:"#fff"}}>{t.name}</div>
                      <div style={{fontSize:10,color:DIM,fontWeight:700,marginTop:1}}>{t.desc}</div>
                    </div>
                    {claimedOn ? (
                      <div style={{fontSize:12,fontWeight:900,color:GOOD}}>✓</div>
                    ) : unlocked ? (
                      <button onClick={()=>claimTrophy(t)} style={{...C.btn,padding:"9px 12px",fontSize:10.5,animation:"glowPulse 1.6s ease-in-out infinite"}}>CLAIM XP</button>
                    ) : (
                      <div style={{fontSize:10,fontWeight:800,color:FAINT}}>+XP</div>
                    )}
                  </div>
                );
              })}
            </div>
              <button style={{...C.btn,width:"100%",marginTop:14,padding:"15px"}}
                onClick={()=>setTrialsOpen(false)}>CLOSE</button>
            </div>
          </div>
        )}

        {/* RESTORE A BACKUP */}
        {restoreOpen && (()=>{
          let snaps = [];
          try { snaps = JSON.parse(localStorage.getItem(SNAP_KEY) || "[]").filter(x=>x && x.data); } catch {}
          snaps = snaps.slice().reverse();
          const countDone = (d) => {
            let n = 0;
            (d.tasks||[]).forEach(t=>{ n += Object.keys(t.completions||{}).length; });
            return n;
          };
          return (
            <div style={C.modal} onClick={()=>setRestoreOpen(false)}>
              <div style={C.sheet} onClick={e=>e.stopPropagation()}>
                <div style={{fontSize:19,fontWeight:900,color:"#fff",marginBottom:4}}>Restore a backup</div>
                <div style={{fontSize:11,color:DIM,fontWeight:700,lineHeight:1.5,marginBottom:14}}>
                  Snapshots saved on this device. Restoring replaces everything currently
                  on the server with that snapshot.
                </div>
                {snaps.length===0 && (
                  <div style={{...C.glass,textAlign:"center",color:DIM,fontSize:12.5,fontWeight:600}}>
                    No backups on this device yet. One is written each day you use the app.
                  </div>
                )}
                {snaps.map(sn=>(
                  <div key={sn.day} style={{...C.glass,display:"flex",alignItems:"center",gap:11,padding:"12px 14px"}}>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13.5,fontWeight:900,color:"#fff"}}>{sn.day}</div>
                      <div style={{fontSize:9.5,color:FAINT,fontWeight:700,marginTop:1}}>
                        {countDone(sn.data)} completions · {(sn.data.tasks||[]).length} missions
                      </div>
                    </div>
                    <button style={{...C.btnSm,padding:"9px 13px"}}
                      onClick={()=>{
                        const restored = migrate(sn.data);
                        restored.rev = (revRef.current || 0) + 1;
                        revRef.current = restored.rev;
                        setData(restored);
                        fetch("/api/storage",{method:"POST",headers:{"Content-Type":"application/json"},
                          body:JSON.stringify(restored)}).catch(()=>{});
                        setRestoreOpen(false);
                        toast$(`RESTORED ${sn.day}`, "#fb923c");
                      }}>RESTORE</button>
                  </div>
                ))}
                <button style={{...C.btn,width:"100%",marginTop:8,padding:"14px"}}
                  onClick={()=>setRestoreOpen(false)}>CLOSE</button>
              </div>
            </div>
          );
        })()}

        {/* TRANSFORMATION */}
        {formUp && (
          <div onClick={()=>setFormUp(null)}
            style={{position:"fixed",inset:0,zIndex:950,display:"flex",alignItems:"center",justifyContent:"center",
              background:`radial-gradient(circle at 50% 50%, ${formUp.aura}44 0%, rgba(0,0,0,0.94) 62%)`,
              cursor:"pointer",animation:"popIn .45s ease-out"}}>
            <div style={{textAlign:"center",padding:"0 24px"}}>
              <div style={{width:150,height:150,margin:"0 auto 18px",borderRadius:"50%",
                background:`radial-gradient(circle, #ffffff 0%, ${formUp.aura} 34%, transparent 72%)`,
                boxShadow:`0 0 90px ${formUp.aura}`,
                animation:"glowPulse 1.1s ease-in-out infinite",
                display:"flex",alignItems:"center",justifyContent:"center",fontSize:60}}>
                {formUp.n>=5?"✷":formUp.n>=3?"✦":"✧"}
              </div>
              <div style={{fontSize:10,fontWeight:900,letterSpacing:3,color:FAINT}}>A NEW FORM</div>
              <div style={{fontSize:36,fontWeight:900,letterSpacing:3,color:formUp.aura,marginTop:4,
                textShadow:`0 0 40px ${formUp.aura}`}}>{formUp.name}</div>
              <div style={{fontSize:14,fontWeight:700,fontStyle:"italic",color:"#fff",marginTop:12,lineHeight:1.5}}>
                {formUp.line}
              </div>
              <div style={{fontSize:11.5,color:DIM,fontWeight:800,marginTop:16}}>
                +{25 + formUp.n*15} 💎
              </div>
              <div style={{fontSize:10,color:FAINT,fontWeight:700,marginTop:22}}>tap anywhere</div>
            </div>
          </div>
        )}

        {/* THE DUEL */}
        {duel && (
          <div style={{...C.modal, alignItems:"center", justifyContent:"flex-start",
              overflowY:"auto", WebkitOverflowScrolling:"touch",
              paddingBottom:"calc(env(safe-area-inset-bottom, 0px) + 34px)",
              // Opaque, not 0.9. The sheet grew a stake picker and the page
              // behind it read straight through the gaps, putting "CHALLENGE
              // HIM" underneath the very buttons that replace it.
              background:"rgba(3,3,6,0.985)",
              backdropFilter:"blur(6px)", WebkitBackdropFilter:"blur(6px)"}}
            onClick={()=>{ if (duel.stage==="won" || duel.stage==="lost") setDuel(null); }}>
            {/* `margin:auto 0` centres this while it fits and lets it scroll
                once it does not — flex centring alone would crop the top. */}
            <div style={{width:"100%",maxWidth:430,padding:"0 18px",textAlign:"center",
              margin:"auto 0"}}>
              {duel.stage==="fight" ? (()=>{
                const bank = duelBankroll();
                const p = duelOdds(playerPowerOf(data), ((data.rival||{}).power)||0);
                const mult = duelPayout(p);
                const stake = Math.max(1, Math.min(bank, duel.stake || Math.ceil(bank/4)));
                return (
                <>
                  <KaedoArt stage={stage} style={{width:"100%",height:250,display:"block"}}/>
                  <div style={{fontSize:14,fontWeight:700,color:"#fff",fontStyle:"italic",lineHeight:1.5,margin:"12px 0 20px"}}>
                    “I did not train to beat you.<br/>I trained so that beating me would be worth something.”
                  </div>
                  {/* Pick the stake. A quarter is the default because the
                      interesting decision is whether to push past it. */}
                  <div style={{display:"flex",gap:6,marginBottom:10}}>
                    {[["¼",Math.ceil(bank/4)],["½",Math.ceil(bank/2)],
                      ["ALL IN",bank]].map(([lab,v])=>{
                      const on = stake === Math.max(1, Math.min(bank, v));
                      return (
                        <button key={lab} onClick={()=>setDuel({...duel, stake:v})}
                          style={{flex:1,padding:"11px 0",borderRadius:BLOCK?0:11,
                            fontFamily:FONT,fontSize:12,fontWeight:900,
                            border:`1.5px solid ${on ? T.accent : LINE}`,
                            background: on ? `${T.accent}22` : "rgba(0,0,0,0.25)",
                            color: on ? T.accent : DIM,cursor:"pointer"}}>{lab}</button>
                      );
                    })}
                  </div>
                  <div style={{...C.glass,padding:"11px 13px",marginBottom:14,
                    display:"flex",alignItems:"center",gap:10}}>
                    <span style={{flex:1,textAlign:"left"}}>
                      <span style={{display:"block",fontSize:8.5,fontWeight:900,
                        color:FAINT,letterSpacing:0.6}}>YOU STAKE</span>
                      <span style={{display:"block",fontSize:18,fontWeight:900,
                        color:BAD,marginTop:1}}>{stake} XP</span>
                    </span>
                    <span style={{textAlign:"right"}}>
                      <span style={{display:"block",fontSize:8.5,fontWeight:900,
                        color:FAINT,letterSpacing:0.6}}>TO WIN</span>
                      <span style={{display:"block",fontSize:18,fontWeight:900,
                        color:GOOD,marginTop:1}}>+{Math.round(stake*mult)} XP</span>
                    </span>
                  </div>
                  <button onClick={()=>resolveDuel(stake)}
                    style={{...C.btn,width:"100%",padding:"18px",fontSize:16,letterSpacing:2,
                      background:`linear-gradient(135deg,${T.accent},${["#7a3fd6","#9a3fd6","#c23fa8","#e0432f","#ffb020"][stage]})`,
                      boxShadow:"0 0 34px rgba(255,255,255,0.35)"}}>
                    ⚔ STRIKE · {Math.round(p*100)}%
                  </button>
                  <button onClick={()=>setDuel(null)}
                    style={{...C.btnSm,width:"100%",padding:"13px",marginTop:10}}>NOT YET</button>
                </>
                );
              })() : duel.stage==="lost" ? (
                <>
                  <div style={{fontSize:64,marginBottom:6,opacity:0.8}}>☠</div>
                  <div style={{fontSize:30,fontWeight:900,color:BAD,letterSpacing:3,
                    textShadow:`0 0 30px ${BAD}`}}>BEATEN</div>
                  <div style={{fontSize:14,fontWeight:700,color:"#fff",fontStyle:"italic",
                    lineHeight:1.6,margin:"16px 0"}}>
                    &ldquo;Not today,&rdquo; he said.<br/>&ldquo;Come back when it means more.&rdquo;
                  </div>
                  <div style={{fontSize:13,color:BAD,fontWeight:900,marginBottom:6}}>
                    −{duel.stake} XP
                  </div>
                  <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginBottom:20,
                    lineHeight:1.5}}>
                    You kept your rank. That was never on the table.
                  </div>
                  <button onClick={()=>setDuel(null)} style={{...C.btn,width:"100%",padding:"16px"}}>
                    CONTINUE
                  </button>
                </>
              ) : (
                <>
                  <div style={{fontSize:64,marginBottom:6}}>⚔</div>
                  <div style={{fontSize:32,fontWeight:900,color:T.accent,letterSpacing:3,
                    textShadow:`0 0 30px ${T.accent}`}}>VICTORY</div>
                  <div style={{fontSize:14,fontWeight:700,color:"#fff",fontStyle:"italic",lineHeight:1.6,margin:"16px 0"}}>
                    “Right,” he said. “Again, then.<br/>From higher up.”
                  </div>
                  <div style={{fontSize:15,color:GOOD,fontWeight:900,marginBottom:6}}>
                    +{duel.delta} XP
                  </div>
                  <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginBottom:20,
                    lineHeight:1.5}}>
                    You took him at {Math.round((duel.odds||0)*100)}%. He comes back stronger.
                  </div>
                  <button onClick={()=>setDuel(null)} style={{...C.btn,width:"100%",padding:"16px"}}>CONTINUE</button>
                </>
              )}
            </div>
          </div>
        )}

        {view==="plan" && (()=>{
          const todayK = dateKey();
          // ---------- MONTH MODE ----------
          if (planMode === "month") {
            const { y, m } = planMonth;
            const first = new Date(y, m, 1);
            const startDow = first.getDay();
            const daysInMonth = new Date(y, m+1, 0).getDate();
            const cells = [];
            for (let i=0;i<startDow;i++) cells.push(null);
            for (let d=1; d<=daysInMonth; d++) cells.push(`${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`);
            const shiftMonth = (n)=> setPlanMonth(c=>{ let mm=c.m+n, yy=c.y; if(mm<0){mm=11;yy--;} if(mm>11){mm=0;yy++;} return {y:yy,m:mm}; });
            return (
              <div style={{padding:"14px 16px"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                  <div style={C.sectionTitle}>Plan</div>
                  <button style={{...C.btn,padding:"9px 14px",fontSize:11.5}}
                    onClick={()=>{ setScheduleSheet({title:"",color:T.accent,source:"custom",refId:null,start:9*60,dur:30,dk:todayK}); }}>+ TIME BLOCK</button>
                </div>
                <div style={C.glass}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                    <button onClick={()=>shiftMonth(-1)} style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:12,color:"#fff",padding:"7px 16px",cursor:"pointer",fontSize:16,fontWeight:800}}>‹</button>
                    <div style={{fontSize:15,fontWeight:900,color:"#fff"}}>{MONTHS[m]} {y}</div>
                    <button onClick={()=>shiftMonth(1)} style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:12,color:"#fff",padding:"7px 16px",cursor:"pointer",fontSize:16,fontWeight:800}}>›</button>
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4,marginBottom:6}}>
                    {DAYS.map(d=><div key={d} style={{textAlign:"center",fontSize:9,color:FAINT,fontWeight:800}}>{d.slice(0,1)}</div>)}
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4}}>
                    {cells.map((dk,i)=>{
                      if (!dk) return <div key={`e${i}`}/>;
                      const n = blocksForDay(dk).length;
                      const isT = dk===todayK;
                      const dayNum = parseInt(dk.split("-")[2],10);
                      return (
                        <button key={dk} onClick={()=>{ setPlanDate(dk); setPlanMode("day"); }}
                          style={{aspectRatio:"1",borderRadius:13,border:isT?"2px solid #fff":`1px solid ${LINE}`,
                            background: n>0 ? `linear-gradient(150deg,${T.accent}44,rgba(0,0,0,0.2))` : "rgba(255,255,255,0.05)",
                            color:"#fff",cursor:"pointer",position:"relative",display:"flex",flexDirection:"column",
                            alignItems:"center",justifyContent:"center",gap:2,padding:0}}>
                          <span style={{fontSize:13,fontWeight: isT?900:700}}>{dayNum}</span>
                          {n>0 && <div style={{display:"flex",gap:2}}>
                            {Array.from({length:Math.min(3,n)}).map((_,j)=>(
                              <div key={j} style={{width:4,height:4,borderRadius:"50%",background:T.accent}}/>
                            ))}
                          </div>}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div style={{fontSize:10.5,color:DIM,textAlign:"center",fontWeight:700,marginTop:4}}>
                  Tap a day to open its hour-by-hour schedule · dots mark days with time blocks
                </div>
              </div>
            );
          }
          // ---------- DAY MODE (full 24h scroll) ----------
          const dk = planDate;
          const selD = new Date(dk+"T00:00:00");
          const HOUR_PX = 58, START_H = 0, END_H = 24;          // FULL 24 hours
          const totalH = (END_H-START_H)*HOUR_PX;
          const yFor = (min)=> Math.max(0,(min-START_H*60)/60*HOUR_PX);
          const blocks = blocksForDay(dk);
          const nowMins = (()=>{ const n=new Date(); return n.getHours()*60+n.getMinutes(); })();
          const isToday = dk===todayK;
          const placedRefIds = new Set(blocks.filter(b=>b.refId).map(b=>b.refId));
          const dayTasks = data.tasks.filter(t=>t.catId && data.categories.find(c=>c.id===t.catId)
            && (isWeekly(t) || isScheduledOn(t,dk)) && !placedRefIds.has(t.id));
          const shiftDay = (n)=>{ const d=new Date(dk+"T00:00:00"); d.setDate(d.getDate()+n); setPlanDate(dateKey(d)); };
          const headLabel = `${DAYS[selD.getDay()]}, ${MONTHS[selD.getMonth()]} ${selD.getDate()}`;
          const openNew = (task)=> setScheduleSheet({
            title: task?task.name:"", color: task?(task.color||data.categories.find(c=>c.id===task.catId)?.color||T.accent):T.accent,
            source: task?"task":"custom", refId: task?task.id:null, start: 9*60, dur: 30, dk,
          });
          return (
            <div style={{paddingBottom:20}}>
              <div style={{padding:"14px 16px 6px"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <button style={{...C.btnSm,padding:"9px 13px"}} onClick={()=>setPlanMode("month")}>‹ MONTH</button>
                  <div style={{fontSize:14,fontWeight:900,color:"#fff"}}>{headLabel}{isToday?" · Today":""}</div>
                  <button style={{...C.btnSm,padding:"9px 13px"}} onClick={()=>openNew(null)}>＋</button>
                </div>
                <div style={{display:"flex",gap:8,marginBottom:4}}>
                  <button style={{...C.btnSm,flex:1,padding:"9px 0"}} onClick={()=>shiftDay(-1)}>‹ PREV</button>
                  <button style={{...C.btnSm,flex:1,padding:"9px 0"}} onClick={()=>{ setPlanDate(todayK); }}>TODAY</button>
                  <button style={{...C.btnSm,flex:1,padding:"9px 0"}} onClick={()=>shiftDay(1)}>NEXT ›</button>
                </div>
              </div>

              <div style={{padding:"0 16px"}}>
                {/* SCROLLABLE 24H TIMELINE */}
                <div ref={(el)=>{ if(el && el.dataset.scrolled!=="1"){ el.dataset.scrolled="1";
                    const earliest = blocks.length ? Math.min(...blocks.map(b=>b.start)) : (isToday? nowMins : 7*60);
                    el.scrollTop = Math.max(0, (Math.max(0,earliest-30)/60)*HOUR_PX); } }}
                  style={{height:"58vh",overflowY:"auto",WebkitOverflowScrolling:"touch",
                  background:GLASS,backdropFilter:"blur(14px)",WebkitBackdropFilter:"blur(14px)",
                  border:`1px solid ${LINE}`,borderRadius:22}}>
                  <div style={{position:"relative",height:totalH}}>
                    {Array.from({length:END_H-START_H+1},(_,i)=>{
                      const h=START_H+i; const yy=yFor(h*60);
                      const lab=h===24?"12 AM":h===0?"12 AM":h===12?"12 PM":h>12?`${h-12} PM`:`${h} AM`;
                      return (
                        <div key={h}>
                          <div style={{position:"absolute",left:0,right:0,top:yy,height:1,background:"rgba(255,255,255,0.10)"}}/>
                          <div style={{position:"absolute",left:8,top:yy+3,fontSize:9.5,fontWeight:700,color:FAINT}}>{lab}</div>
                          {h<END_H && <div style={{position:"absolute",left:52,right:0,top:yy+HOUR_PX/2,height:1,background:"rgba(255,255,255,0.045)"}}/>}
                        </div>
                      );
                    })}
                    <div onClick={(e)=>{
                      const rect=e.currentTarget.getBoundingClientRect();
                      const rel=e.clientY-rect.top;
                      let mins=Math.round((START_H*60 + rel/HOUR_PX*60)/15)*15;
                      mins=Math.max(0,Math.min(END_H*60-15,mins));
                      setScheduleSheet({title:"",color:T.accent,source:"custom",refId:null,start:mins,dur:30,dk});
                    }} style={{position:"absolute",left:52,right:0,top:0,bottom:0,cursor:"copy"}}/>
                    {blocks.map(b=>{
                      const yy=yFor(b.start), h=Math.max(20, b.dur/60*HOUR_PX-3);
                      return (
                        <div key={b.id} onClick={(e)=>{ e.stopPropagation(); setScheduleSheet({...b, dk}); }}
                          style={{position:"absolute",left:56,right:8,top:yy+1,height:h,
                            background:`linear-gradient(135deg,${b.color},${shade(b.color,-40)})`,
                            borderRadius:12,padding:"5px 10px",cursor:"pointer",overflow:"hidden",
                            boxShadow:`0 3px 12px ${b.color}55`,borderLeft:`4px solid ${shade(b.color,45)}`}}>
                          <div style={{fontSize:12,fontWeight:800,color:"#fff",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",lineHeight:1.2}}>{b.title}</div>
                          {h>32 && <div style={{fontSize:9.5,fontWeight:700,color:"rgba(255,255,255,0.9)",marginTop:1}}>{fmtTime(b.start)} – {fmtTime(Math.min(1439,b.start+b.dur))}</div>}
                        </div>
                      );
                    })}
                    {isToday && (
                      <div style={{position:"absolute",left:52,right:0,top:yFor(nowMins),height:2,background:"#ff5a5a",zIndex:5}}>
                        <div style={{position:"absolute",left:-4,top:-3,width:8,height:8,borderRadius:"50%",background:"#ff5a5a"}}/>
                      </div>
                    )}
                  </div>
                </div>

                <div style={{margin:"14px 2px 10px"}}>
                  <div style={{...C.sectionTitle,fontSize:14}}>Tasks for this day</div>
                  <div style={{fontSize:10,color:DIM,fontWeight:700,marginTop:3}}>Tap one to drop it on the calendar with a time.</div>
                </div>
                {dayTasks.length===0 && (
                  <div style={{...C.glass,textAlign:"center",color:DIM,fontSize:12.5,fontWeight:600}}>
                    All scheduled tasks are on the calendar. Use the ＋ button for anything else.
                  </div>
                )}
                <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
                  {dayTasks.map(task=>{
                    const cat=data.categories.find(c=>c.id===task.catId);
                    const color=task.color||cat?.color||T.accent;
                    return (
                      <button key={task.id} onClick={()=>openNew(task)} style={{
                        display:"flex",alignItems:"center",gap:8,background:`linear-gradient(135deg,${color}cc,${shade(color,-45)})`,
                        border:"none",borderRadius:14,padding:"10px 13px",cursor:"pointer",fontFamily:FONT,
                        boxShadow:`0 4px 14px ${color}44`}}>
                        <span style={{fontSize:14}}>{iconFor(task,cat)}</span>
                        <span style={{fontSize:12.5,fontWeight:800,color:"#fff"}}>{task.name}</span>
                        <span style={{fontSize:14,color:"rgba(255,255,255,0.85)",fontWeight:900}}>＋</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {view==="forecast" && (()=>{
          const sel = forecastDate || dateKey();
          const todayK = dateKey();
          // week strip around selected date (Mon→Sun)
          const strip = weekKeysFor(sel);
          const selD = new Date(sel+"T00:00:00");
          const isPast = sel < todayK, isToday = sel===todayK;
          // daily tasks scheduled on the selected day
          const dueDaily = data.tasks
            .filter(t=>t.catId && data.categories.find(c=>c.id===t.catId) && !isWeekly(t) && isScheduledOn(t,sel))
            .sort((a,b)=>(a.order??0)-(b.order??0));
          const weeklies = data.tasks.filter(t=>t.catId && data.categories.find(c=>c.id===t.catId) && isWeekly(t));
          const shiftWeek = (n)=>{ const d=new Date(sel+"T00:00:00"); d.setDate(d.getDate()+n*7); setForecastDate(dateKey(d)); };
          const monthLabel = `${MONTHS[selD.getMonth()]} ${selD.getDate()}, ${selD.getFullYear()}`;
          return (
            <div style={{padding:"14px 16px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                <div style={C.sectionTitle}>Forecast</div>
                <button style={{...C.btnSm,padding:"10px 14px"}} onClick={()=>setView("tasks")}>‹ MISSIONS</button>
              </div>

              {/* Week strip */}
              <div style={{...C.glass,padding:"14px 12px"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <button onClick={()=>shiftWeek(-1)} style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:12,color:"#fff",padding:"6px 14px",cursor:"pointer",fontSize:15,fontWeight:800}}>‹</button>
                  <div style={{fontSize:12.5,fontWeight:800,color:"#fff"}}>{monthLabel}</div>
                  <button onClick={()=>shiftWeek(1)} style={{background:"rgba(255,255,255,0.12)",border:"none",borderRadius:12,color:"#fff",padding:"6px 14px",cursor:"pointer",fontSize:15,fontWeight:800}}>›</button>
                </div>
                <div style={{display:"flex",gap:5}}>
                  {strip.map(dk=>{
                    const d=new Date(dk+"T00:00:00");
                    const on = dk===sel, isT = dk===todayK;
                    const count = data.tasks.filter(t=>t.catId && !isWeekly(t) && isScheduledOn(t,dk)).length;
                    return (
                      <button key={dk} onClick={()=>setForecastDate(dk)} style={{
                        flex:1,borderRadius:14,border:on?"2px solid #fff":isT?"1.5px solid rgba(255,255,255,0.5)":`1px solid ${LINE}`,
                        background:on?"rgba(255,255,255,0.18)":"rgba(0,0,0,0.2)",cursor:"pointer",padding:"8px 0",
                        display:"flex",flexDirection:"column",alignItems:"center",gap:3}}>
                        <div style={{fontSize:8.5,fontWeight:800,color:on?"#fff":DIM}}>{DAYS[d.getDay()].slice(0,2).toUpperCase()}</div>
                        <div style={{fontSize:15,fontWeight:900,color:on?"#fff":"#fff"}}>{d.getDate()}</div>
                        <div style={{height:5,width:5,borderRadius:"50%",background:count>0?(on?"#fff":T.accent):"transparent"}}/>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",margin:"6px 2px 11px"}}>
                <div style={C.sectionTitle}>
                  {isToday?"Today":isPast?"That day":"Coming up"} · {DAYS[selD.getDay()]}
                </div>
                <div style={{fontSize:11,color:DIM,fontWeight:800}}>{dueDaily.length} scheduled</div>
              </div>

              {dueDaily.length===0 && (
                <div style={{...C.glass,textAlign:"center",color:DIM,fontSize:13,fontWeight:600}}>Nothing scheduled this day.</div>
              )}
              {dueDaily.map(task=>{
                const cat = data.categories.find(c=>c.id===task.catId);
                const color = task.color || cat?.color || T.accent;
                const done = isCompletedOn(task, sel);
                const reps = getReps(task, sel);
                const target = task.targetReps||1;
                const canLog = sel<=todayK;
                return (
                  <div key={task.id} style={{
                    background: S.cardStyle==="tinted"
                      ? `linear-gradient(155deg,${color}24 0%,${color}0e 50%,${GLASS} 100%)`
                      : `linear-gradient(155deg,${color} 0%,${shade(color,-58)} 100%)`,
                    borderRadius:20, padding:"12px 14px", marginBottom:10,
                    opacity: done?0.7:1,
                    boxShadow: S.cardStyle==="tinted" ? "0 4px 16px rgba(0,0,0,0.3)" : `0 6px 20px ${color}40`,
                    border: S.cardStyle==="tinted" ? `1px solid ${color}33` : "none",
                    display:"flex",alignItems:"center",gap:12}}>
                    {canLog ? (
                      <HoldRing color={S.cardStyle==="tinted"?color:"#ffffff"} checkColor={S.cardStyle==="tinted"?"#fff":color}
                        trackColor="rgba(255,255,255,0.3)" reps={reps} target={target} icon={iconFor(task, cat)}
                        signs={signsForRank(task.importance, S.handSigns)} taskId={task.id}
                        onComplete={()=>addRep(task.id, sel)} onShortTap={()=>toast$("HOLD TO COMPLETE")} size={46}/>
                    ) : (
                      <div style={{width:46,height:46,borderRadius:"50%",flexShrink:0,border:"2px dashed rgba(255,255,255,0.4)",
                        display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,color:"rgba(255,255,255,0.6)"}}>🔮</div>
                    )}
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:14.5,fontWeight:800,color:"#fff",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",
                        textDecoration:done?"line-through":"none"}}>{task.name}</div>
                      <div style={{fontSize:10,color:"rgba(255,255,255,0.85)",fontWeight:800,marginTop:3}}>
                        {iconFor(task,cat)} {cat?.name} {target>1?`· ${reps}/${target}`:""} {!canLog?"· upcoming":""}
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Weekly habits reminder for the selected week */}
              {weeklies.length>0 && (
                <>
                  <div style={{...C.sectionTitle,margin:"16px 2px 10px",fontSize:13}}>That week's habits</div>
                  {weeklies.map(task=>{
                    const cat = data.categories.find(c=>c.id===task.catId);
                    const color = task.color || cat?.color || T.accent;
                    const wt = weeklyTargetOf(task);
                    const done = weeklyDone(task, sel);
                    return (
                      <div key={task.id} style={{...C.glass,padding:"10px 13px",marginBottom:8,display:"flex",alignItems:"center",gap:11}}>
                        <div style={{width:34,height:34,borderRadius:11,flexShrink:0,background:`${color}33`,
                          display:"flex",alignItems:"center",justifyContent:"center",fontSize:15}}>{iconFor(task,cat)}</div>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:13.5,fontWeight:800,color:"#fff"}}>{task.name}</div>
                          <div style={{fontSize:9.5,color:DIM,fontWeight:700,marginTop:1}}>{done}/{wt} that week · weekly</div>
                        </div>
                        <div style={{fontSize:11,fontWeight:900,color: done>=wt?GOOD:color}}>{Math.round(Math.min(100,(done/wt)*100))}%</div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          );
        })()}

        {view==="settings" && (
          <div style={{padding:"14px 16px"}}>
            <div style={{...C.sectionTitle,marginBottom:12}}>Settings</div>

            <div onClick={()=>setView("design")}
              style={{...C.glass,padding:"13px 15px",cursor:"pointer",display:"flex",alignItems:"center",gap:12}}>
              <div style={{fontSize:22}}>🎨</div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:14,fontWeight:900,color:"#fff"}}>Design</div>
                <div style={{fontSize:11,color:DIM,fontWeight:700,marginTop:1}}>
                  Sky, your champion, wardrobe, cosmetics and stat display
                </div>
              </div>
              <div style={{fontSize:18,color:FAINT}}>›</div>
            </div>

            {/* FREEZE EVERYTHING — one switch for a holiday or a bad week */}
            <div style={{...C.glass,padding:"13px 15px",
              border:`1px solid ${freezeAllOn ? "rgba(127,212,255,0.5)" : LINE}`,
              background: freezeAllOn ? "rgba(127,212,255,0.12)" : GLASS}}>
              <div onClick={toggleFreezeAll}
                style={{display:"flex",alignItems:"center",gap:12,cursor:"pointer"}}>
                <div style={{fontSize:22}}>❄</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:14,fontWeight:900,color:freezeAllOn?"#7fd4ff":"#fff"}}>
                    {freezeAllOn ? "Everything is frozen" : "Freeze everything"}
                  </div>
                  <div style={{fontSize:11,color:DIM,fontWeight:700,marginTop:1,lineHeight:1.4}}>
                    {freezeAllOn
                      ? `Nothing has counted against you since ${prettyDay(data.freezeAll.from)}. Tap to thaw.`
                      : "No mission costs you XP until you turn this back off. You can still log them."}
                  </div>
                </div>
                <div style={{width:46,height:26,borderRadius:13,flexShrink:0,position:"relative",
                  background: freezeAllOn ? "#7fd4ff" : "rgba(255,255,255,0.16)",transition:"background .2s"}}>
                  <div style={{position:"absolute",top:3,left: freezeAllOn ? 23 : 3,width:20,height:20,
                    borderRadius:"50%",background:"#fff",transition:"left .2s",boxShadow:"0 2px 6px rgba(0,0,0,0.4)"}}/>
                </div>
              </div>
            </div>

            {/* PAGES */}
            <Fold id="pages" title="PAGES">
              <div style={{fontSize:10.5,color:FAINT,fontWeight:700,marginTop:-6,marginBottom:12,lineHeight:1.4}}>Home and Settings are always on. Toggle the rest to keep your bottom bar tidy.</div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("tasks")} Missions</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Your missions and the weekly grid</div>
                </div>
                <Switch on={S.questsEnabled!==false} onToggle={()=>setSetting("questsEnabled",!(S.questsEnabled!==false))}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("training")} Training Grounds</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Exactly what today's XP is worth, and what it costs</div>
                </div>
                <Switch on={S.trainingEnabled!==false} onToggle={()=>setSetting("trainingEnabled",!(S.trainingEnabled!==false))}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("stats")} Ascension Path</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Your attributes and the climb to Sage</div>
                </div>
                <Switch on={S.statsEnabled!==false} onToggle={()=>setSetting("statsEnabled",!(S.statsEnabled!==false))}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("boss")} Rival</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Kaedo trains every day you do not</div>
                </div>
                <Switch on={S.bossEnabled!==false} onToggle={()=>setSetting("bossEnabled",!(S.bossEnabled!==false))}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("plan")} Plan</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Time-block calendar for your day</div>
                </div>
                <Switch on={S.planEnabled!==false} onToggle={()=>setSetting("planEnabled",!(S.planEnabled!==false))}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("board")} Board</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Mission board and scroll lists</div>
                </div>
                <Switch on={S.kanbanEnabled} onToggle={()=>setSetting("kanbanEnabled",!S.kanbanEnabled)}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("downtime")} Downtime</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>Passes, timed sessions and the time log</div>
                </div>
                <Switch on={S.downtimeEnabled!==false} onToggle={()=>setSetting("downtimeEnabled",!(S.downtimeEnabled!==false))}/>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div>
                  <div style={{fontSize:14,fontWeight:800,color:"#fff"}}>{navIcon("shop")} Summons</div>
                  <div style={{fontSize:11,color:DIM,marginTop:2,fontWeight:600}}>The nine tailed beasts, earned by streak</div>
                </div>
                <Switch on={S.shopEnabled} onToggle={()=>setSetting("shopEnabled",!S.shopEnabled)}/>
              </div>
            </Fold>

            {/* TAB ICONS */}
            <Fold id="tabicons" title="TAB ICONS">
              <div style={{fontSize:10.5,color:FAINT,fontWeight:700,marginTop:-6,marginBottom:12,lineHeight:1.4}}>
                Tap a box and use your keyboard&rsquo;s emoji key. Leave it empty to go back to the default.
              </div>
              {NAV_ALL.map(v=>{
                const def = NAV_ICON_DEFAULTS[v];
                const label = v==="dashboard" ? "HOME" : v==="settings" ? "SETTINGS"
                            : (NAV_DEFS[v]||{}).label || v.toUpperCase();
                const custom = (S.navIcons||{})[v];
                return (
                  <div key={v} style={{display:"flex",alignItems:"center",gap:10,marginBottom:9}}>
                    <input value={custom || ""} placeholder={def}
                      onChange={e=>{
                        const val = e.target.value.slice(0,4);
                        const next = {...(S.navIcons||{})};
                        if (val.trim()) next[v] = val; else delete next[v];
                        setSetting("navIcons", next);
                      }}
                      style={{...C.input,width:62,padding:"9px 0",textAlign:"center",fontSize:19,flexShrink:0}}/>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:800,color:"#fff"}}>{label}</div>
                      <div style={{fontSize:10,color:FAINT,fontWeight:700,marginTop:1}}>
                        {custom ? `default ${def}` : "using the default"}
                      </div>
                    </div>
                    {custom && (
                      <button onClick={()=>{ const next={...(S.navIcons||{})}; delete next[v]; setSetting("navIcons", next); }}
                        style={{...C.btnSm,padding:"7px 11px",fontSize:10}}>RESET</button>
                    )}
                  </div>
                );
              })}
            </Fold>

            {/* BOTTOM BAR ORDER */}
            <Fold id="navorder" title="BOTTOM BAR ORDER">
              <div style={{fontSize:10.5,color:FAINT,fontWeight:700,marginTop:-6,marginBottom:12,lineHeight:1.4}}>
                Home stays first and Settings stays last. Arrange everything in between.
              </div>
              {navOrder.map((v,i)=>{
                const d = NAV_DEFS[v];
                if (!d) return null;
                return (
                  <div key={v} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",
                    borderBottom: i<navOrder.length-1?`1px solid ${LINE}`:"none", opacity:d.on?1:0.45}}>
                    <div style={{width:22,textAlign:"center",fontSize:9.5,fontWeight:900,color:FAINT}}>{i+1}</div>
                    <div style={{fontSize:17,width:24,textAlign:"center"}}>{d.icon}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:800,color:"#fff"}}>{d.label}</div>
                      {!d.on && <div style={{fontSize:9.5,color:FAINT,fontWeight:700}}>hidden — turn it on above</div>}
                    </div>
                    <button disabled={i===0} onClick={()=>moveNav(v,-1)}
                      style={{...C.btnSm,padding:"7px 11px",fontSize:12,opacity:i===0?0.3:1,
                        cursor:i===0?"default":"pointer"}}>▲</button>
                    <button disabled={i===navOrder.length-1} onClick={()=>moveNav(v,1)}
                      style={{...C.btnSm,padding:"7px 11px",fontSize:12,opacity:i===navOrder.length-1?0.3:1,
                        cursor:i===navOrder.length-1?"default":"pointer"}}>▼</button>
                  </div>
                );
              })}
              <button style={{...C.btnSm,width:"100%",padding:"11px",marginTop:10}}
                onClick={()=>setSetting("navOrder",[])}>↺ DEFAULT ORDER</button>
            </Fold>

            {/* BACKUPS */}
            <div style={C.glass}>
              <div style={C.label}>BACKUPS</div>
              <div style={{fontSize:10.5,color:DIM,fontWeight:700,lineHeight:1.5,marginBottom:11}}>
                This device keeps a snapshot of the last 5 days it saved. If a sync ever
                goes wrong, you can roll back to one of them.
              </div>
              <button style={{...C.btnSm,width:"100%",padding:"13px"}}
                onClick={()=>setRestoreOpen(true)}>💾 RESTORE A BACKUP</button>
            </div>


          </div>
        )}

        {/* ══ CASINO ══ */}
        {view==="shop" && (
          <div style={{padding:"14px 16px"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
              <div style={C.sectionTitle}>Summons</div>
              <div style={{display:"flex",alignItems:"center",gap:5,background:GLASS,border:`1px solid ${LINE}`,borderRadius:12,padding:"5px 12px"}}>
                <span style={{fontSize:13}}>🔥</span><span style={{fontSize:13,fontWeight:900,color:"#ffc46b"}}>{perfectStreak}</span>
              </div>
            </div>
            <div style={{fontSize:10.5,color:DIM,fontWeight:700,marginBottom:10}}>
              Each beast answers to a longer perfect-day streak. One tail for one day, all the way to Kurama at nine.
            </div>
            {/* Filter chips */}
            <div style={{display:"flex",gap:6,overflowX:"auto",paddingBottom:8,marginBottom:10,WebkitOverflowScrolling:"touch"}}>
              {SHOP_TYPES.map(([v,l])=>(
                <button key={v} onClick={()=>setShopFilter(v)} style={{
                  flexShrink:0,padding:"8px 14px",borderRadius:14,border:"none",cursor:"pointer",fontFamily:FONT,
                  fontSize:10.5,fontWeight:800,background:shopFilter===v?"#fff":"rgba(255,255,255,0.12)",
                  color:shopFilter===v?"#1c1430":DIM}}>{l}</button>
              ))}
            </div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
              {SHOP.filter(it=>shopFilter==="all"||it.type===shopFilter).map(item=>{
                const owned = (data.wallet.owned||[]).includes(item.id);
                const equipped = item.type==="pet" ? !!petSlotOf(data.wallet, item.id) : cosmetics[item.type]===item.id;
                const gated = item.gate?.streak && perfectStreak < item.gate.streak;
                const r = RARITY[item.rarity];
                return (
                  <div key={item.id}
                    onClick={()=> item.type==="pet" ? setBeastId(item.id)
                                : owned ? equipCosmetic(item) : buyItem(item)} style={{
                    background:`linear-gradient(160deg,${r.color}22,${GLASS})`,
                    backdropFilter:"blur(12px)",WebkitBackdropFilter:"blur(12px)",
                    border:equipped?`2px solid ${r.color}`:`1px solid ${r.color}44`,
                    borderRadius:18,padding:"13px 12px",cursor:"pointer",position:"relative",
                    opacity:1,boxShadow:owned?`0 0 16px ${r.color}33`:"none"}}>
                    <div style={{position:"absolute",top:8,left:10,fontSize:7.5,fontWeight:900,color:r.color,letterSpacing:.5}}>{r.label}</div>
                    {gated && !owned && (
                      <div style={{position:"absolute",top:6,right:7,width:20,height:20,borderRadius:"50%",
                        background:"rgba(0,0,0,0.55)",border:`1px solid ${LINE}`,display:"flex",
                        alignItems:"center",justifyContent:"center",fontSize:10}}>🔒</div>
                    )}
                    <div style={{height:46,display:"flex",alignItems:"center",justifyContent:"center",marginTop:4,marginBottom:6}}>
                      <ShopPreview item={item}/>
                    </div>
                    <div style={{fontSize:12,fontWeight:800,color:"#fff",textAlign:"center",lineHeight:1.2,minHeight:29}}>{item.name}</div>
                    <div style={{marginTop:8,textAlign:"center"}}>
                      {owned ? (
                        <div style={{fontSize:11,fontWeight:900,color:equipped?r.color:GOOD}}>
                          {equipped ? "✓ EQUIPPED" : "TAP TO EQUIP"}
                        </div>
                      ) : gated ? (
                        <div style={{fontSize:10,fontWeight:800,color:"#ffc46b"}}>{item.gate.streak}-DAY STREAK</div>
                      ) : (
                        <div style={{fontSize:11,fontWeight:900,color:GOOD}}>TAP TO SUMMON</div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{height:10}}/>
          </div>
        )}
      </div>

      {/* ══ FLOATING DOCK ══ */}
      <div style={C.nav}>
        {navItems.map(n=>(
          <button key={n.v} style={C.navBtn(isActive(n.v))} onClick={()=>setView(n.v)}>
            {/* A fixed-height box for the glyph: emoji and text symbols have very
                different intrinsic heights, which is what pushed the labels out of line. */}
            <span style={{height:19,width:"100%",display:"flex",alignItems:"center",justifyContent:"center",
              fontSize:n.fs||16,lineHeight:1}}>{n.icon}</span>
            <span style={{lineHeight:1,display:"block"}}>{n.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
