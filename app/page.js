"use client";
import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";

// ═══════════════════════════════════════════════════════════════════════════
//  A VILLAGE YOU KEEP
//
//  Rebuilt from the ground up. The old app grew ten tabs, five ways to draw
//  the same list, two classes of mission and a currency measured in tenths.
//  None of that was wrong exactly; it was just more than anyone could hold.
//
//  This one has four places to be, one number that means something, and a
//  village that is the whole point rather than one view among many.
// ═══════════════════════════════════════════════════════════════════════════

// ── THE LOOK ───────────────────────────────────────────────────────────────
// Ink, paper, lacquer and gold. The old app was dark glass and neon, which
// fought the pixel art the moment the art arrived; these are the colours that
// are already in the buildings.
const INK      = "#13161d";   // the deepest ground
const INK_SOFT = "#1b1f28";   // a panel sitting on it
const PAPER    = "#f3ece0";   // text, and anything meant to read as washi
const PAPER_D  = "rgba(243,236,224,0.72)";
const PAPER_F  = "rgba(243,236,224,0.42)";
const LACQUER  = "#d4453a";   // the red on the roofs
const GOLD     = "#e8b54d";   // rank, XP, anything earned
const JADE     = "#5fbf84";   // done, kept, safe
const EMBER    = "#ff7a4d";   // needs you today
const LINE     = "rgba(243,236,224,0.14)";
const GLASS    = "rgba(19,22,29,0.72)";

// Panels, buttons and labels, named once so a screen cannot invent its own.
const S = {
  panel: { background: INK_SOFT, border: `1px solid ${LINE}`, borderRadius: 16 },
  glass: { background: GLASS, border: `1px solid ${LINE}`, borderRadius: 14,
           backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)" },
  label: { fontSize: 10, fontWeight: 900, letterSpacing: 1.3, color: PAPER_F,
           textTransform: "uppercase" },
  title: { fontSize: 20, fontWeight: 900, color: PAPER, letterSpacing: -0.2 },
  body:  { fontSize: 13, fontWeight: 600, color: PAPER_D, lineHeight: 1.5 },
  btn:   { background: LACQUER, color: "#fff", border: "none", borderRadius: 13,
           padding: "13px 18px", fontSize: 13.5, fontWeight: 900, letterSpacing: 0.4,
           cursor: "pointer" },
  ghost: { background: "transparent", color: PAPER_D, border: `1px solid ${LINE}`,
           borderRadius: 13, padding: "12px 18px", fontSize: 13, fontWeight: 800,
           cursor: "pointer" },
};

// ── WHERE YOU CAN BE ───────────────────────────────────────────────────────
// Four. The old app had ten, and eight of them were places to look at the same
// missions a different way.
const TABS = [
  { id: "village",  label: "Village",  glyph: "⛩" },
  { id: "missions", label: "Missions", glyph: "⚔" },
  { id: "training", label: "Training", glyph: "▲" },
  { id: "you",      label: "You",      glyph: "✦" },
];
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

function isScheduledOn(task, dateStr) {
  if (!task) return false;
  if (!isLiveOn(task, dateStr)) return false;
  return scheduledDaysOn(task, dateStr).includes(getDayOfWeek(dateStr));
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

const isWeekly = (task) => task && task.freq === "weekly";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

const DAY_ROLLOVER_HOUR = 3;
// Has this mission gone live yet? No start date means it has always been live.
function isLiveOn(task, dateStr) {
  const st = task && task.startDate;
  return !st || dateStr >= st;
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

const eyeById = (id) => EYES.find(e=>e.id===id) || null;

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

function getDayOfWeek(dateStr) {
  const [y,m,d] = dateStr.split("-").map(Number);
  return new Date(y, m-1, d).getDay();
}

function scheduledDaysOn(task, dateStr) {
  const e = rampEntryOn(task, dateStr);
  if (e && Array.isArray(e.days)) return e.days;
  return task.days || [];
}

const weeklyMet = (task, dateStr) => weeklyDone(task, dateStr) >= weeklyTargetOf(task, dateStr);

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
function rampEntryOn(task, dateStr) {
  const r = task && task.ramp;
  if (!Array.isArray(r) || !r.length) return null;
  const i = rampWeekIndex(task, dateStr);
  if (i < 0 || i >= r.length) return null;
  return r[i] || null;
}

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
// Which ramp week a date falls in, counting from the week the mission starts.
function rampWeekIndex(task, dateStr) {
  if (!task || !task.startDate) return -1;
  const diff = mondayOf(dateStr).getTime() - mondayOf(task.startDate).getTime();
  return Math.round(diff / 604800000);          // DST-safe: weeks are never off by more than an hour
}

// Mon→Sun date keys for the week containing a given date
function weekKeysFor(dateStr) {
  const d = dateStr ? new Date(dateStr+"T00:00:00") : dayNow();
  const dow = (d.getDay() + 6) % 7;
  const mon = new Date(d); mon.setDate(d.getDate() - dow);
  return Array.from({length:7}, (_,i)=>{ const x=new Date(mon); x.setDate(mon.getDate()+i); return dateKey(x); });
}

const SHOP = [
  ...PETS.map(p=>({ id:p.id, type:"pet", name:p.name, rarity:p.rarity, gems:p.gems, gate:p.gate, art:p.art, color:p.color })),
];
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
// ── THE ECONOMY ────────────────────────────────────────────────────────────
// Rebuilt from zero, with one rule above all the others: every number a person
// sees is a whole number they can hold in their head.
//
// The old economy was arithmetically fine and unreadable. A mission paid
// 0.3 x 1.5 = 0.45 XP, which was shown as "+0.8 XP" because the display
// multiplied by ten and rounded. A D-rank came out as "+0", which told you the
// mission did not matter when in fact it did. Buildings needed "15" of a unit
// that nothing else in the app used. Nobody could answer "how long until this
// levels up?" by looking at it, which is the only question that matters.
//
// So: a mission is worth its grade, and nothing else.
//
//   D = 1     C = 2     B = 4     A = 8     S = 16
//
// Doubling each grade is what makes the choice real. An S-rank is worth
// sixteen D-ranks, so putting one on your list is a decision rather than a
// shrug, and a building fed by an S-rank visibly outgrows one fed by chores.

// Grades, from the 1-10 importance a mission is still edited with. The letters
// are what the app shows; the number behind them is what it pays.
const GRADES = [
  { key:"D", from:1,  to:2,  xp:1,  color:"#7f8ea3", name:"D" },
  { key:"C", from:3,  to:4,  xp:2,  color:"#4aa3df", name:"C" },
  { key:"B", from:5,  to:6,  xp:4,  color:"#4ade80", name:"B" },
  { key:"A", from:7,  to:8,  xp:8,  color:"#f0a830", name:"A" },
  { key:"S", from:9,  to:10, xp:16, color:"#ff5c5c", name:"S" },
];
function gradeOf(importance) {
  const i = Math.max(1, Math.min(10, Math.round(Number(importance)) || 1));
  return GRADES.find(g => i >= g.from && i <= g.to) || GRADES[0];
}
// What a mission pays when you clear it. The same number it costs when you
// don't — a day skipped undoes a day done, which is the whole point of a
// habit tracker and was never true before.
function missionXp(task) {
  return gradeOf(task && task.importance).xp;
}
// A cursed mission is one you have told the app matters more than it looks.
// It pays the same and costs double; the asymmetry is the mark's meaning.
const CURSE_COST = 2;
function missionCost(task) {
  return missionXp(task) * (task && task.curse ? CURSE_COST : 1);
}

// ── YOUR OWN STANDING ──────────────────────────────────────────────────────
// A pool, not a total: it goes up when you do the work and down when you
// don't, so your rank is where you ARE rather than where you once were.
//
// The gaps widen by 100 each rank. Regular enough to see coming, steep enough
// that the top is a year of real work rather than a fortnight of enthusiasm.
const RANKS = [
  { at:    0, name:"Initiate",     blurb:"You have started. That is the hard part." },
  { at:  200, name:"Adept",        blurb:"The routine is holding." },
  { at:  500, name:"Veteran",      blurb:"You do this whether you feel like it or not." },
  { at:  900, name:"Shadow Guard", blurb:"Quiet, consistent, unbothered." },
  { at: 1400, name:"Exile",        blurb:"You answer to your own standard now." },
  { at: 2000, name:"Sage",         blurb:"You have been at this long enough to teach it." },
  { at: 2700, name:"Grandmaster",  blurb:"Few people ever get here." },
  { at: 3500, name:"Immortal",     blurb:"The work is simply who you are." },
];
const XP_CEILING = 4200;   // room to keep climbing past the last rank

function rankIndexFor(xp) {
  const v = Math.max(0, Number(xp) || 0);
  let i = 0;
  for (let k = 0; k < RANKS.length; k++) if (v >= RANKS[k].at) i = k;
  return i;
}
// Everything a bar needs, worked out in one place so the bar, the caption and
// the badge can never disagree about where you stand.
function standing(xp) {
  const v = Math.max(0, Math.min(XP_CEILING, Number(xp) || 0));
  const i = rankIndexFor(v);
  const from = RANKS[i].at;
  const to = i + 1 < RANKS.length ? RANKS[i + 1].at : null;
  const need = to == null ? 0 : to - v;
  const pct = to == null ? 100
    : Math.max(0, Math.min(100, ((v - from) / (to - from)) * 100));
  return { xp: v, idx: i, rank: RANKS[i], next: to == null ? null : RANKS[i + 1],
           from, to, need, pct };
}

// ── A BUILDING'S STANDING ──────────────────────────────────────────────────
// The same XP, banked a second time where you earned it. A mission pays you
// and pays its building the identical number, so "what is this building worth
// to me" has the same answer as "what is this habit worth to me".
const BUILD_XP = [0, 50, 150, 400, 1000];

function buildLevel(xp) {
  const v = Math.max(0, Number(xp) || 0);
  let lv = 1;
  for (let i = 0; i < BUILD_XP.length; i++) if (v >= BUILD_XP[i]) lv = i + 1;
  return Math.min(5, lv);
}
function buildBand(xp) {
  const v = Math.max(0, Number(xp) || 0);
  const lv = buildLevel(v);
  const from = BUILD_XP[lv - 1];
  const to = lv < 5 ? BUILD_XP[lv] : null;
  const need = to == null ? 0 : to - v;
  const pct = to == null ? 100
    : Math.max(0, Math.min(100, ((v - from) / (to - from)) * 100));
  return { lv, xp: v, from, to, need, pct };
}
// Every move of a building's XP goes through here, so the tap, the nightly
// charge and an undo cannot disagree about rounding or about the floor.
function addBuildXp(village, buildingId, amount) {
  if (!buildingId || !Array.isArray(village)) return village;
  if (!Number.isFinite(amount) || amount === 0) return village;
  let hit = false;
  const out = village.map(b => b.id !== buildingId ? b
    : (hit = true, { ...b, xp: Math.max(0, Math.round((Number(b.xp) || 0) + amount)) }));
  return hit ? out : village;
}
// ── CARRYING A SAVE ACROSS ─────────────────────────────────────────────────
// The app is new. The history is not, and it is the only thing here that
// cannot be rebuilt. Every rule below exists to make sure a save written by
// the old app comes through with everything a person would notice still in it.
//
// What survives, in order of how much it would hurt to lose:
//   1. Missions and every day you ever logged against them.  Untouched.
//   2. Standing — rank and XP, carried proportionally onto the new scale, so
//      the save arrives where the person left off rather than at zero.
//   3. The village — which buildings, where, and how far along each one is.
//   4. Badges, titles, character looks, and the day's running order.
//
// What is deliberately dropped: the settings for screens that no longer
// exist, the two retired per-mission point fields (they are derived from the
// grade now), and the boards and lists the rebuild cut.

const SAVE_REV = 15;

// The old pool ran 0..36 in fractions. The new one runs 0..4200 in whole
// numbers. Carrying across proportionally keeps the person exactly where they
// stood: someone three-quarters of the way up arrives three-quarters of the
// way up, under a ladder with different names on it.
const OLD_XP_MAX = 36;
function carryStanding(oldValue) {
  const v = Number(oldValue);
  if (!Number.isFinite(v) || v <= 0) return 0;
  const frac = Math.max(0, Math.min(1, v / OLD_XP_MAX));
  return Math.round(frac * 3500);          // the top rank's threshold
}
// Buildings banked XP on a 0..20 scale. Same idea, onto 0..1000.
const OLD_BUILD_MAX = 20;
function carryBuildXp(oldXp) {
  const v = Number(oldXp);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(Math.max(0, Math.min(1, v / OLD_BUILD_MAX)) * 1000);
}

// A mission, cleaned but never thinned. Anything the new app reads is
// validated; anything it does not understand is left alone rather than
// deleted, because an unknown field is far more likely to be history than
// junk.
function carryMission(t, i) {
  if (!t || typeof t !== "object") return null;
  const id = typeof t.id === "string" && t.id ? t.id : `m${i}-${Date.now()}`;
  const comps = {};
  const src = (t.completions && typeof t.completions === "object") ? t.completions : {};
  // Completions are the ground truth of the whole app: every streak, every
  // chart and every rank is derived from them. They are copied key by key,
  // keeping only what is shaped like a day and a count.
  Object.keys(src).forEach(k => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;
    const v = src[k] === true ? 1 : Number(src[k]);
    if (Number.isFinite(v) && v > 0) comps[k] = v;
  });
  const frozen = {};
  const fs = (t.frozen && typeof t.frozen === "object") ? t.frozen : {};
  Object.keys(fs).forEach(k => { if (/^\d{4}-\d{2}-\d{2}$/.test(k) && fs[k]) frozen[k] = true; });

  const days = Array.isArray(t.days)
    ? t.days.map(Number).filter(d => d >= 0 && d <= 6).filter((d,j,a)=>a.indexOf(d)===j)
    : [0,1,2,3,4,5,6];

  return {
    id,
    name: typeof t.name === "string" && t.name.trim() ? t.name.trim() : "Mission",
    icon: typeof t.icon === "string" ? t.icon : "",
    importance: Math.max(1, Math.min(10, Math.round(Number(t.importance)) || 5)),
    targetReps: Math.max(1, Math.min(99, Math.round(Number(t.targetReps)) || 1)),
    days: days.length ? days : [0,1,2,3,4,5,6],
    freq: t.freq === "weekly" ? "weekly" : "daily",
    weeklyTarget: Math.max(1, Math.min(7, Math.round(Number(t.weeklyTarget)) || 1)),
    createdAt: typeof t.createdAt === "string" ? t.createdAt : "",
    completions: comps,
    frozen,
    vice: !!t.vice,
    curse: !!t.curse,
    order: Number.isFinite(Number(t.order)) ? Number(t.order) : i,
    buildingId: typeof t.buildingId === "string" ? t.buildingId : null,
    // points and decayRate are gone: what a mission is worth is its grade, and
    // storing it twice is how the two drifted apart in the first place.
  };
}

// The whole save. Called on every load, including on saves this version wrote,
// so it has to be safe to run over its own output — anything here that is not
// idempotent will corrupt a save on the second load rather than the first.
function carrySave(raw, buildTypeIds) {
  const d = (raw && typeof raw === "object") ? raw : {};
  const already = Number(d.rev) === SAVE_REV;

  const tasks = (Array.isArray(d.tasks) ? d.tasks : [])
    .map(carryMission).filter(Boolean);

  // Standing. On a save this version wrote it is already on the new scale and
  // must not be converted twice; on an older one it is a fraction of 36.
  let xp;
  if (already && Number.isFinite(Number(d.xp))) {
    xp = Math.max(0, Math.min(4200, Math.round(Number(d.xp))));
  } else {
    const cat = Array.isArray(d.categories) ? d.categories[0] : null;
    xp = carryStanding(cat ? cat.value : 0);
  }

  // The village. A building whose type the new app no longer has is dropped
  // rather than drawn as a hole in the ground, and its missions are released
  // instead of pointing at nothing.
  const kept = new Set();
  const village = (Array.isArray(d.village) ? d.village : []).map(b => {
    if (!b || typeof b !== "object") return null;
    if (!buildTypeIds.includes(b.type)) return null;
    const c = Math.round(Number(b.c)), r = Math.round(Number(b.r));
    if (!Number.isFinite(c) || !Number.isFinite(r)) return null;
    if (typeof b.id !== "string" || !b.id || kept.has(b.id)) return null;
    kept.add(b.id);
    const bxp = already ? Math.max(0, Math.round(Number(b.xp) || 0))
                        : carryBuildXp(b.xp);
    return { id: b.id, type: b.type, c, r, xp: bxp };
  }).filter(Boolean);

  // A mission pointing at a building that did not survive is not an error and
  // must not be dropped — it simply has no home yet.
  const homes = new Set(village.map(b => b.id));
  tasks.forEach(t => { if (t.buildingId && !homes.has(t.buildingId)) t.buildingId = null; });

  return {
    rev: SAVE_REV,
    xp,
    tasks,
    village,
    // Kept wholesale: these are things the person earned or chose, and none of
    // them are worth re-validating field by field.
    character: (d.character && typeof d.character === "object") ? d.character : {},
    trophies: (d.trophies && typeof d.trophies === "object") ? d.trophies : {},
    customTitles: (d.customTitles && typeof d.customTitles === "object") ? d.customTitles : {},
    dayOrder: (d.dayOrder && typeof d.dayOrder === "object") ? d.dayOrder : {},
    flags: (d.flags && typeof d.flags === "object") ? d.flags : {},
    lastDecayDate: typeof d.lastDecayDate === "string" ? d.lastDecayDate : null,
    settings: (d.settings && typeof d.settings === "object") ? d.settings : {},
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

const sx = (c, r) => (c - r) * (TW / 2);

const sy = (c, r) => (c + r) * (TH / 2);

// The screen centre of a w x d footprint. Anchoring an overlay to the tile's
// corner instead put every label off to one side and made it look like it
// belonged to the building next door.
function centre(c, r, w = 1, d = 1) {
  const nx = sx(c, r) + TW/2, ny = sy(c, r) + TH/2;
  return [ nx + (TW/2) * (w - d) / 2, ny + (TH/2) * (w + d) / 2 ];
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

// ── GROUND ─────────────────────────────────────────────────────────────────
// Environment tiers: the ground itself improves as the village is kept up.
const GROUND = [
  { name:"DUST",   base:"#6e6150", alt:"#655a4b" },
  { name:"SCRUB",  base:"#5f6b4a", alt:"#586343" },
  { name:"GRASS",  base:"#4f7a45", alt:"#487040" },
  { name:"GARDEN", base:"#47854a", alt:"#3f7b44" },
  { name:"STONE",  base:"#5c7f52", alt:"#6d7a63" },
];

const VB = {};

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

const villageType = (id) => VILLAGE_TYPES.find(t=>t.id===id) || VILLAGE_TYPES[1];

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

// ── THE GROUND PLAN ────────────────────────────────────────────────────────
// Buildings claim the cells under them, so two can never share ground. Plots
// are handed out in rings from the tower outward: the first missions land in
// the middle, so a village with four buildings looks like a village rather
// than four sheds scattered over a field.
const VILLAGE_COLS = 17, VILLAGE_ROWS = 17;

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

// 1.0 the day you log, falling away over a week of silence. Weekly missions are
// judged on their own clock, or every one of them would look derelict by Friday.
function villageCondition(daysSince, graceDays) {
  const g = Math.max(1, Number(graceDays) || 1);
  const d = Math.max(0, Number(daysSince) || 0);
  if (d <= g) return 1;
  return Math.max(0, 1 - (d - g) / 6);
}

function guessVillageType(task) {
  if (!task) return "spring";
  if (task.vice) return "memorial";          // the forbidden get the stone
  const name = String(task.name || "");
  for (const [re, id] of VILLAGE_GUESS) if (re.test(name)) return id;
  return "spring";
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

const DEFAULT_EQUIPPED = {
  headband:true, vest:true, gloves:true, anbu:true,
  cloak:true, sagemode:true, hat:true, sage:true,
};

const DEFAULT_CHARACTER = {
  skin:"#9c6b3c", hair:"#1a0e08", shirt:"#a16207", pants:"#1f2937",
  body:"m", hairstyle:"classic",
  equipped: { ...DEFAULT_EQUIPPED },
};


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
// ── KEEPING THE SAVE ───────────────────────────────────────────────────────
// One key in Redis, read once on wake and written back after every change,
// with the revision number guarding against two devices clobbering each other.
// This is deliberately dull: it is the part that must never be clever.
const STORE_KEY = "life-rpg-data";

function useSave() {
  const [data, setData] = useState(null);     // null means "still reading"
  const [err, setErr] = useState(null);
  const writing = useRef(false);
  const queued = useRef(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/storage?key=" + STORE_KEY, { cache: "no-store" });
        const body = res.ok ? await res.json() : null;
        if (!alive) return;
        setData(carrySave(body && body.value ? body.value : body, VILLAGE_TYPE_IDS));
      } catch (e) {
        // A save that cannot be read is not a save that should be overwritten.
        // The app comes up empty and refuses to write until the person says so.
        if (alive) { setErr(String(e && e.message || e)); setData(null); }
      }
    })();
    return () => { alive = false; };
  }, []);

  // Writes are serialised. Two in flight at once is how a save loses a day.
  const flush = useCallback(async () => {
    if (writing.current || queued.current == null) return;
    writing.current = true;
    const payload = queued.current; queued.current = null;
    try {
      await fetch("/api/storage", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: STORE_KEY, value: payload }),
      });
    } catch { /* the next change will try again; nothing is lost in memory */ }
    writing.current = false;
    if (queued.current != null) flush();
  }, []);

  const update = useCallback((next) => {
    setData(prev => {
      const merged = typeof next === "function" ? next(prev) : next;
      if (!merged) return prev;
      queued.current = merged;
      setTimeout(flush, 0);
      return merged;
    });
  }, [flush]);

  return { data, update, err };
}

// ── SETTLING UP THE NIGHT ──────────────────────────────────────────────────
// Everything you did not do yesterday, charged once. The guard that matters is
// lastDecayDate: run twice on the same day and a person is charged twice for
// one night, which is the single most unfair thing this app could do.
function settleNights(data, today) {
  if (!data) return null;
  const last = data.lastDecayDate;
  if (!last || last === today) {
    return last === today ? null : { ...data, lastDecayDate: today };
  }
  let xp = data.xp;
  let village = data.village;
  let lost = 0, gained = 0;
  const notes = [];

  // Every day strictly between the last settle and today, oldest first. Capped,
  // because someone returning after a year should not be charged for a year.
  const MAX_NIGHTS = 30;
  const days = [];
  for (let d = addDays(last, 1); d !== today && days.length < MAX_NIGHTS; d = addDays(d, 1)) {
    days.push(d);
  }

  for (const dk of days) {
    for (const t of data.tasks) {
      if (!isScheduledOn(t, dk)) continue;
      if ((t.frozen || {})[dk]) continue;            // a shield spends itself
      if (t.vice) {
        // A forbidden mission pays for a day you left it alone, and costs for
        // a day you did not. Same shape as everything else.
        const slipped = getReps(t, dk) > 0;
        const amt = slipped ? -missionCost(t) : missionXp(t);
        xp += amt;
        village = addBuildXp(village, t.buildingId, amt);
        if (amt < 0) lost -= amt; else gained += amt;
        notes.push({ id: t.id, dk, amt });
      } else if (!isCompletedOn(t, dk)) {
        const amt = -missionCost(t);
        xp += amt;
        village = addBuildXp(village, t.buildingId, amt);
        lost -= amt;
        notes.push({ id: t.id, dk, amt });
      }
    }
  }
  xp = Math.max(0, Math.min(XP_CEILING, Math.round(xp)));
  return { data: { ...data, xp, village, lastDecayDate: today },
           lost, gained, nights: days.length, notes };
}

// ── LOGGING ONE ────────────────────────────────────────────────────────────
// The single place a mission is marked done. Everything — the ring on a
// building, the list, the training page — comes through here, so the XP, the
// building and the save can never tell different stories.
function logMission(data, taskId, dk, delta) {
  const i = data.tasks.findIndex(t => t.id === taskId);
  if (i < 0) return data;
  const t = data.tasks[i];
  const target = t.targetReps || 1;
  const before = getReps(t, dk);
  const after = Math.max(0, Math.min(target, before + delta));
  if (after === before) return data;

  const comps = { ...t.completions };
  if (after === 0) delete comps[dk]; else comps[dk] = after;
  const tasks = [...data.tasks];
  tasks[i] = { ...t, completions: comps };

  // XP moves only as the mission crosses the finish line, not per rep, so a
  // mission with ten reps is worth the same as one with one.
  const wasDone = before >= target, nowDone = after >= target;
  let xp = data.xp, village = data.village;
  if (!wasDone && nowDone)      { xp += missionXp(t); village = addBuildXp(village, t.buildingId, missionXp(t)); }
  else if (wasDone && !nowDone) { xp -= missionXp(t); village = addBuildXp(village, t.buildingId, -missionXp(t)); }

  return { ...data, tasks, village,
           xp: Math.max(0, Math.min(XP_CEILING, Math.round(xp))) };
}

// A forbidden mission is the other way round: logging one is admitting a slip.
function logSlip(data, taskId, dk) {
  const i = data.tasks.findIndex(t => t.id === taskId);
  if (i < 0) return data;
  const t = data.tasks[i];
  if (!t.vice) return data;
  const already = getReps(t, dk) > 0;
  const comps = { ...t.completions };
  if (already) delete comps[dk]; else comps[dk] = 1;
  const tasks = [...data.tasks];
  tasks[i] = { ...t, completions: comps };
  // Taking a slip back returns exactly what admitting it cost.
  const amt = already ? missionCost(t) : -missionCost(t);
  return { ...data, tasks,
           village: addBuildXp(data.village, t.buildingId, amt),
           xp: Math.max(0, Math.min(XP_CEILING, Math.round(data.xp + amt))) };
}

// ── THE DAY ────────────────────────────────────────────────────────────────
// What is on today, in the order you put it in. One answer, read by every
// screen, because the last app grew three copies of this and they drifted.
function dayView(data, dk) {
  const ranks = (data.dayOrder && data.dayOrder[dk]) || [];
  const rank = (t) => { const i = ranks.indexOf(t.id); return i < 0 ? 999 : i; };
  const on = data.tasks.filter(t => isScheduledOn(t, dk));
  const sorted = [...on].sort((a, b) =>
    (rank(a) - rank(b)) || ((a.order ?? 0) - (b.order ?? 0)));
  const done = sorted.filter(t => t.vice ? getReps(t, dk) === 0 : isCompletedOn(t, dk));
  const open = sorted.filter(t => !done.includes(t));
  const owed = open.reduce((s, t) => s + missionXp(t), 0);
  return { all: sorted, done, open, owed,
           pct: sorted.length ? Math.round((done.length / sorted.length) * 100) : 0 };
}
// ── ONE BUILDING, OPENED ───────────────────────────────────────────────────
// Tapping a building has to answer four questions without being asked:
// what is this, what is in it, how far along is it, and what do I do now.
// The old sheet answered the first and buried the rest.

function Sheet({ children, onClose, title, sub }) {
  return (
    <div onClick={onClose}
      style={{ position:"fixed", inset:0, zIndex:60, background:"rgba(6,8,12,0.72)",
        backdropFilter:"blur(6px)", WebkitBackdropFilter:"blur(6px)",
        display:"flex", alignItems:"flex-end" }}>
      <div onClick={(e)=>e.stopPropagation()}
        style={{ width:"100%", maxHeight:"88%", overflowY:"auto",
          background:INK_SOFT, borderTopLeftRadius:22, borderTopRightRadius:22,
          borderTop:`1px solid ${LINE}`, paddingBottom:"env(safe-area-inset-bottom, 0px)" }}>
        {/* the grab handle, so it reads as something you can pull down */}
        <div style={{ display:"flex", justifyContent:"center", padding:"9px 0 3px" }}>
          <div style={{ width:38, height:4, borderRadius:2,
            background:"rgba(243,236,224,0.25)" }}/>
        </div>
        <div style={{ padding:"6px 18px 18px" }}>
          {title && (
            <div style={{ marginBottom:4 }}>
              <div style={S.title}>{title}</div>
              {sub && <div style={{ ...S.label, marginTop:4 }}>{sub}</div>}
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

// The ladder of five, with the one you are on marked and the rest shown for
// what they are. Tapping any of them opens it full size, including the ones
// you have not reached — you cannot want something you have never seen.
function LevelLadder({ typeId, lv, cond, onPeek }) {
  return (
    <div style={{ display:"flex", gap:5, marginBottom:10 }}>
      {[1,2,3,4,5].map(L => {
        const here = L === lv, got = L <= lv;
        return (
          <div key={L} onClick={()=>onPeek(L)}
            style={{ flex:1, minWidth:0, cursor:"pointer", borderRadius:11,
              overflow:"hidden", opacity: got ? 1 : 0.4,
              background: here ? "rgba(232,181,77,0.12)" : "rgba(0,0,0,0.3)",
              border:`1px solid ${here ? GOLD : LINE}` }}>
            <BuildingArt typeId={typeId} lv={L} cond={here ? cond : 1}
              height={50} dim={!got}/>
            <div style={{ textAlign:"center", padding:"3px 0 4px", fontSize:8,
              fontWeight:900, letterSpacing:0.5, borderTop:`1px solid ${LINE}`,
              color: here ? GOLD : got ? PAPER_D : PAPER_F }}>
              {here ? "NOW" : L}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BuildingSheet({ data, update, dk, buildingId, onClose, onMove, onAssign }) {
  const [peek, setPeek] = useState(null);
  const plan = useMemo(()=>planVillage(data, dk), [data, dk]);
  const b = plan.placed.find(x => x.id === buildingId);
  if (!b) return null;
  const ty = b.ty;
  const band = b.band;
  const maxed = band.lv >= 5;
  // What a full day in this building is worth, which is what turns "400 XP"
  // into "about three weeks".
  const perDay = b.earns;
  const daysLeft = perDay > 0 && band.need > 0 ? Math.ceil(band.need / perDay) : null;

  return (
    <>
      <Sheet onClose={onClose} title={ty.label}
        sub={`Level ${band.lv} of 5 · ${band.xp} XP banked`}>

        <LevelLadder typeId={ty.id} lv={band.lv} cond={b.cond} onPeek={setPeek}/>

        {/* WHAT IT TAKES — stated the way Deepstash states it: the gap, in the
            unit you actually earn, not a percentage. */}
        <div style={{ ...S.panel, padding:"13px 15px", marginBottom:12,
          borderColor: maxed ? LINE : "rgba(232,181,77,0.4)",
          background: maxed ? "rgba(255,255,255,0.03)" : "rgba(232,181,77,0.08)" }}>
          {maxed ? (
            <div style={S.body}>
              Nothing above this. The XP still goes in, and a long run of missed
              days can still bring it back down.
            </div>
          ) : (
            <>
              <div style={{ ...S.label, marginBottom:5 }}>To reach level {band.lv + 1}</div>
              <div style={{ fontSize:22, fontWeight:900, color:PAPER, lineHeight:1 }}>
                {band.need} <span style={{ fontSize:13, color:GOLD }}>more XP</span>
              </div>
              <div style={{ height:7, background:"rgba(0,0,0,0.45)", borderRadius:4,
                overflow:"hidden", margin:"10px 0 6px" }}>
                <div style={{ height:"100%", width:`${band.pct}%`, borderRadius:4,
                  background:`linear-gradient(90deg,${LACQUER},${GOLD})`,
                  transition:"width .5s" }}/>
              </div>
              <div style={{ fontSize:10.5, fontWeight:800, color:PAPER_F }}>
                {band.xp} of {band.to} XP
                {daysLeft != null ? ` · about ${daysLeft} day${daysLeft===1?"":"s"} at this rate`
                  : perDay === 0 ? " · nothing due here today" : ""}
              </div>
            </>
          )}
        </div>

        {/* WHAT IS IN IT — every mission, each with its own way to log it. */}
        <div style={{ ...S.label, marginBottom:7 }}>
          {b.housed.length === 0 ? "Nothing assigned yet"
            : `${b.housed.length} mission${b.housed.length===1?"":"s"} here`}
        </div>
        {b.housed.map(t => (
          <MissionRow key={t.id} task={t} data={data} update={update} dk={dk}
            accent={ty.accent}/>
        ))}
        {b.housed.length === 0 && (
          <div style={{ ...S.panel, padding:"15px 16px", marginBottom:10 }}>
            <div style={S.body}>
              An empty building does not grow. Put a mission in it and the XP
              you earn starts banking here.
            </div>
          </div>
        )}

        <div style={{ display:"flex", gap:8, marginTop:14 }}>
          <button onClick={()=>onAssign(b.id)} style={{ ...S.btn, flex:1 }}>
            ASSIGN MISSIONS
          </button>
          <button onClick={()=>onMove(b.id)} style={{ ...S.ghost, flexShrink:0 }}>
            MOVE
          </button>
        </div>
        <button
          onClick={()=>{ if (confirm("Take this building down? The missions in it stay.")) {
            update({ ...data, village: removeBuilding(data.village, b.id),
              tasks: data.tasks.map(t => t.buildingId === b.id ? { ...t, buildingId:null } : t) });
            onClose();
          } }}
          style={{ ...S.ghost, width:"100%", marginTop:8, color:PAPER_F,
            fontSize:11.5 }}>
          TAKE IT DOWN
        </button>
      </Sheet>

      {peek != null && (
        <LevelPeek typeId={ty.id} lv={peek} label={ty.label} onClose={()=>setPeek(null)}/>
      )}
    </>
  );
}

// One level, full size. A greyed 50px thumbnail is enough to say "it gets
// bigger" and nowhere near enough to make anyone want it.
function LevelPeek({ typeId, lv, label, onClose }) {
  const need = BUILD_XP[Math.max(1, Math.min(5, lv)) - 1];
  return (
    <div onClick={onClose}
      style={{ position:"fixed", inset:0, zIndex:80, background:"rgba(6,8,12,0.92)",
        backdropFilter:"blur(10px)", WebkitBackdropFilter:"blur(10px)",
        display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}>
      <div onClick={(e)=>e.stopPropagation()}
        style={{ ...S.panel, width:"100%", maxWidth:380, overflow:"hidden" }}>
        <div style={{ padding:"16px 18px 10px", textAlign:"center" }}>
          <div style={{ fontSize:19, fontWeight:900, color:PAPER }}>{label}</div>
          <div style={{ fontSize:11, fontWeight:900, letterSpacing:1.1, color:GOLD,
            marginTop:3 }}>LEVEL {lv}{lv === 5 ? " · MAX" : ""}</div>
        </div>
        <div style={{ background:"rgba(0,0,0,0.3)", borderTop:`1px solid ${LINE}`,
          borderBottom:`1px solid ${LINE}` }}>
          <BuildingArt typeId={typeId} lv={lv} cond={1} height={250}/>
        </div>
        <div style={{ padding:"13px 18px 16px", textAlign:"center" }}>
          <div style={{ ...S.body }}>
            {need === 0 ? "What it looks like the day you build it."
              : `Reached at ${need} XP banked into this building.`}
          </div>
          <button onClick={onClose} style={{ ...S.ghost, width:"100%", marginTop:12 }}>
            CLOSE
          </button>
        </div>
      </div>
    </div>
  );
}

// A mission, anywhere it appears. One component, so a mission logged from a
// building and the same mission logged from the list cannot behave differently.
function MissionRow({ task, data, update, dk, accent }) {
  const g = gradeOf(task.importance);
  const reps = getReps(task, dk), target = task.targetReps || 1;
  const sched = isScheduledOn(task, dk);
  const won = task.vice ? reps === 0 : reps >= target;
  return (
    <div style={{ ...S.panel, padding:"11px 12px", marginBottom:8,
      display:"flex", alignItems:"center", gap:12,
      borderColor: won ? "rgba(95,191,132,0.35)" : LINE }}>
      {sched ? (
        task.vice ? (
          <button onClick={()=>update(logSlip(data, task.id, dk))}
            style={{ width:54, height:54, flexShrink:0, borderRadius:27,
              border:`2px solid ${won ? JADE : EMBER}`, cursor:"pointer",
              background: won ? "rgba(95,191,132,0.12)" : "rgba(255,122,77,0.14)",
              color: won ? JADE : EMBER, fontSize:10, fontWeight:900,
              lineHeight:1.15 }}>
            {won ? "HELD" : "SLIPPED"}
          </button>
        ) : (
          <HoldRing color={accent || GOLD} checkColor="#fff"
            trackColor="rgba(243,236,224,0.18)" size={54}
            reps={reps} target={target} icon={task.icon || null}
            signs={0} taskId={task.id}
            onComplete={()=>update(logMission(data, task.id, dk, 1))}
            onShortTap={()=>{}}/>
        )
      ) : (
        <div style={{ width:54, textAlign:"center", fontSize:9, fontWeight:900,
          color:PAPER_F, lineHeight:1.3 }}>REST<br/>DAY</div>
      )}
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:14, fontWeight:900, color:PAPER, lineHeight:1.25 }}>
          {task.name}
        </div>
        <div style={{ fontSize:10, fontWeight:800, marginTop:3,
          color: !sched ? PAPER_F : won ? JADE : EMBER }}>
          {!sched ? "Not due today"
            : won ? (task.vice ? "Held today" : "Done today")
            : (task.vice ? "Slipped today" : "Not done today")}
        </div>
        <div style={{ fontSize:9.5, fontWeight:800, color:PAPER_F, marginTop:2 }}>
          <span style={{ color:g.color }}>{g.key}</span>
          {" · "}{g.xp} XP{target > 1 ? ` · ${reps} of ${target}` : ""}
        </div>
      </div>
    </div>
  );
}
// ── PUTTING SOMETHING UP ───────────────────────────────────────────────────
// Pick a building, then tap the ground. Two steps, and the second one shows
// you where it will land before you commit, because the old version made you
// guess and then told you no.

function BuildShop({ data, onPick, onClose }) {
  return (
    <Sheet onClose={onClose} title="Build" sub="Pick one, then tap the ground">
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:9 }}>
        {VILLAGE_TYPES.map(ty => (
          <div key={ty.id} onClick={()=>onPick(ty.id)}
            style={{ ...S.panel, overflow:"hidden", cursor:"pointer" }}>
            <div style={{ background:"rgba(0,0,0,0.26)" }}>
              <BuildingArt typeId={ty.id} lv={1} cond={1} height={86}/>
            </div>
            <div style={{ padding:"9px 11px 11px", borderTop:`1px solid ${LINE}` }}>
              <div style={{ fontSize:13, fontWeight:900, color:PAPER }}>{ty.label}</div>
              <div style={{ fontSize:9.5, fontWeight:700, color:PAPER_F,
                marginTop:3, lineHeight:1.4 }}>{ty.blurb}</div>
              <div style={{ ...S.label, marginTop:6, color:PAPER_F }}>
                {ty.w}×{ty.d} plot
              </div>
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

// Which missions live in a building. A mission can only be in one place, so
// picking it here takes it out of wherever it was.
function AssignSheet({ data, update, buildingId, onClose }) {
  const b = (data.village || []).find(x => x.id === buildingId);
  if (!b) return null;
  const ty = villageType(b.type);
  const toggle = (t) => {
    update({ ...data, tasks: data.tasks.map(x => x.id !== t.id ? x
      : { ...x, buildingId: x.buildingId === buildingId ? null : buildingId }) });
  };
  const homeOf = (t) => {
    if (!t.buildingId) return null;
    const h = (data.village || []).find(v => v.id === t.buildingId);
    return h ? villageType(h.type).label : null;
  };
  return (
    <Sheet onClose={onClose} title={`Missions in the ${ty.label}`}
      sub="A mission lives in one building at a time">
      {data.tasks.length === 0 && (
        <div style={{ ...S.panel, padding:"15px 16px" }}>
          <div style={S.body}>No missions yet. Add some on the Missions tab.</div>
        </div>
      )}
      {data.tasks.map(t => {
        const here = t.buildingId === buildingId;
        const elsewhere = !here && homeOf(t);
        const g = gradeOf(t.importance);
        return (
          <div key={t.id} onClick={()=>toggle(t)}
            style={{ ...S.panel, padding:"11px 13px", marginBottom:7, cursor:"pointer",
              display:"flex", alignItems:"center", gap:11,
              borderColor: here ? GOLD : LINE,
              background: here ? "rgba(232,181,77,0.09)" : INK_SOFT }}>
            <div style={{ width:22, height:22, borderRadius:11, flexShrink:0,
              border:`2px solid ${here ? GOLD : LINE}`,
              background: here ? GOLD : "transparent",
              display:"flex", alignItems:"center", justifyContent:"center",
              color:INK, fontSize:13, fontWeight:900 }}>
              {here ? "✓" : ""}
            </div>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:13.5, fontWeight:900, color:PAPER }}>{t.name}</div>
              <div style={{ fontSize:9.5, fontWeight:800, marginTop:2, color:PAPER_F }}>
                <span style={{ color:g.color }}>{g.key}</span>
                {" · "}{g.xp} XP
                {elsewhere ? ` · currently in the ${elsewhere}` : ""}
              </div>
            </div>
          </div>
        );
      })}
      <button onClick={onClose} style={{ ...S.btn, width:"100%", marginTop:10 }}>
        DONE
      </button>
    </Sheet>
  );
}

// The banner that sits over the field while you are placing or moving. It
// says what you are doing and gives you a way out, which the old one did not.
function PlacingBar({ label, ok, onCancel }) {
  return (
    <div style={{ position:"absolute", left:10, right:10, top:84, zIndex:6,
      ...S.glass, padding:"11px 13px", display:"flex", alignItems:"center", gap:10,
      borderColor: ok ? "rgba(95,191,132,0.5)" : "rgba(255,122,77,0.5)" }}>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ fontSize:12.5, fontWeight:900, color: ok ? JADE : EMBER }}>
          {label}
        </div>
        <div style={{ fontSize:10, fontWeight:700, color:PAPER_F, marginTop:2 }}>
          Tap the ground to place it
        </div>
      </div>
      <button onClick={onCancel} style={{ ...S.ghost, padding:"8px 13px",
        fontSize:11 }}>CANCEL</button>
    </div>
  );
}
// ── MISSIONS ───────────────────────────────────────────────────────────────
// Not the daily log — that is the village. This is the list of what you
// track: what it is worth, where it lives, and whether you have been doing it.
// The week strip under each one comes from timespent's habit cards: seven
// days at a glance says more than a streak number ever did.

function WeekStrip({ task, dk }) {
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDays(dk, -i));
  const letters = ["S","M","T","W","T","F","S"];
  return (
    <div style={{ display:"flex", gap:4, marginTop:8 }}>
      {days.map(d => {
        const sched = isScheduledOn(task, d);
        const won = task.vice ? getReps(task, d) === 0 : isCompletedOn(task, d);
        const future = d > dk;
        const dow = new Date(d + "T00:00:00").getDay();
        return (
          <div key={d} style={{ flex:1, textAlign:"center" }}>
            <div style={{ height:22, borderRadius:6,
              border:`1px solid ${!sched ? "rgba(243,236,224,0.10)"
                : won ? JADE : "rgba(243,236,224,0.2)"}`,
              background: !sched ? "transparent"
                : won ? "rgba(95,191,132,0.22)" : "transparent",
              display:"flex", alignItems:"center", justifyContent:"center",
              fontSize:10, fontWeight:900,
              color: won ? JADE : PAPER_F, opacity: future ? 0.35 : 1 }}>
              {!sched ? "·" : won ? "✓" : ""}
            </div>
            <div style={{ fontSize:8, fontWeight:900, color:PAPER_F, marginTop:3 }}>
              {letters[dow]}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MissionsScreen({ data, update, dk, onEdit, onNew }) {
  const day = dayView(data, dk);
  const homes = {};
  (data.village || []).forEach(b => { homes[b.id] = villageType(b.type).label; });

  return (
    <div style={{ position:"absolute", inset:0, overflowY:"auto",
      padding:"16px 14px 20px" }}>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between",
        marginBottom:4 }}>
        <div style={S.title}>Missions</div>
        <button onClick={onNew} style={{ ...S.btn, padding:"10px 15px" }}>+ NEW</button>
      </div>
      <div style={{ ...S.body, marginBottom:14 }}>
        {data.tasks.length} tracked · {day.all.length} on today
      </div>

      {/* Today's progress, read the way Linktree reads a checklist: a bar and
          a plain count, not a percentage nobody asked for. */}
      {day.all.length > 0 && (
        <div style={{ ...S.panel, padding:"13px 15px", marginBottom:14 }}>
          <div style={{ display:"flex", justifyContent:"space-between",
            alignItems:"baseline", marginBottom:8 }}>
            <div style={{ ...S.label }}>Today</div>
            <div style={{ fontSize:12, fontWeight:900, color: day.open.length ? PAPER : JADE }}>
              {day.done.length}/{day.all.length}
            </div>
          </div>
          <div style={{ height:7, background:"rgba(0,0,0,0.45)", borderRadius:4,
            overflow:"hidden" }}>
            <div style={{ height:"100%", width:`${day.pct}%`, borderRadius:4,
              background: day.open.length
                ? `linear-gradient(90deg,${LACQUER},${GOLD})` : JADE,
              transition:"width .5s" }}/>
          </div>
        </div>
      )}

      {data.tasks.length === 0 && (
        <div style={{ ...S.panel, padding:"20px 18px", textAlign:"center" }}>
          <div style={{ ...S.title, fontSize:16, marginBottom:6 }}>Nothing yet</div>
          <div style={S.body}>
            Add the first thing you want to keep doing. It becomes a building.
          </div>
        </div>
      )}

      {data.tasks.map(t => {
        const g = gradeOf(t.importance);
        const home = t.buildingId ? homes[t.buildingId] : null;
        const streak = isWeekly(t) ? weeklyStreak(t) : getStreak(t);
        return (
          <div key={t.id} onClick={()=>onEdit(t.id)}
            style={{ ...S.panel, padding:"13px 14px", marginBottom:9, cursor:"pointer" }}>
            <div style={{ display:"flex", alignItems:"flex-start", gap:10 }}>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:14.5, fontWeight:900, color:PAPER }}>
                  {t.icon ? t.icon + " " : ""}{t.name}
                </div>
                <div style={{ fontSize:10, fontWeight:800, color:PAPER_F, marginTop:3 }}>
                  {home ? home : "No building"}
                  {t.vice ? " · forbidden" : ""}
                  {t.curse ? " · marked" : ""}
                </div>
              </div>
              <div style={{ textAlign:"right", flexShrink:0 }}>
                <div style={{ fontSize:15, fontWeight:900, color:g.color }}>{g.key}</div>
                <div style={{ fontSize:9.5, fontWeight:900, color:GOLD }}>{g.xp} XP</div>
              </div>
            </div>
            <WeekStrip task={t} dk={dk}/>
            {streak > 0 && (
              <div style={{ fontSize:9.5, fontWeight:800, color:PAPER_F, marginTop:6 }}>
                {streak} {isWeekly(t) ? "week" : "day"}{streak===1?"":"s"} running
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── EDITING ONE ────────────────────────────────────────────────────────────
// Deliberately short. Every control the old editor had that nobody touched is
// gone; what is left is what changes the answer.
function MissionEditor({ data, update, taskId, onClose }) {
  const existing = taskId ? data.tasks.find(t => t.id === taskId) : null;
  const [draft, setDraft] = useState(() => existing ? { ...existing } : {
    id: "t" + Date.now().toString(36),
    name: "", icon: "", importance: 5, targetReps: 1,
    days: [0,1,2,3,4,5,6], freq: "daily", weeklyTarget: 3,
    createdAt: dateKey(), completions: {}, frozen: {},
    vice: false, curse: false, order: data.tasks.length, buildingId: null,
  });
  const set = (k, v) => setDraft(d => ({ ...d, [k]: v }));
  const g = gradeOf(draft.importance);
  const DOW = ["S","M","T","W","T","F","S"];

  const save = () => {
    if (!draft.name.trim()) return;
    const clean = { ...draft, name: draft.name.trim() };
    const tasks = existing
      ? data.tasks.map(t => t.id === clean.id ? clean : t)
      : [...data.tasks, clean];
    update({ ...data, tasks });
    onClose();
  };

  return (
    <Sheet onClose={onClose} title={existing ? "Edit mission" : "New mission"}>
      <input value={draft.name} onChange={(e)=>set("name", e.target.value)}
        placeholder="What are you doing?" autoFocus={!existing}
        style={{ width:"100%", boxSizing:"border-box", background:"rgba(0,0,0,0.3)",
          border:`1px solid ${LINE}`, borderRadius:12, padding:"13px 14px",
          color:PAPER, fontSize:15, fontWeight:800, outline:"none",
          marginBottom:14 }}/>

      {/* GRADE — the one number that matters, chosen as a letter rather than
          as a 1-10 slider nobody could map onto anything. */}
      <div style={{ ...S.label, marginBottom:7 }}>How much is it worth?</div>
      <div style={{ display:"flex", gap:6, marginBottom:6 }}>
        {GRADES.map(gr => {
          const on = gr.key === g.key;
          return (
            <button key={gr.key} onClick={()=>set("importance", gr.from)}
              style={{ flex:1, padding:"11px 0", borderRadius:11, cursor:"pointer",
                border:`1px solid ${on ? gr.color : LINE}`,
                background: on ? gr.color + "22" : "transparent",
                color: on ? gr.color : PAPER_F, fontSize:15, fontWeight:900 }}>
              {gr.key}
            </button>
          );
        })}
      </div>
      <div style={{ fontSize:10.5, fontWeight:800, color:PAPER_F, marginBottom:14 }}>
        Pays {g.xp} XP when you do it, costs {g.xp} when you miss it.
      </div>

      {/* WHICH DAYS */}
      <div style={{ ...S.label, marginBottom:7 }}>Which days?</div>
      <div style={{ display:"flex", gap:5, marginBottom:14 }}>
        {DOW.map((lab, i) => {
          const on = (draft.days || []).includes(i);
          return (
            <button key={i} onClick={()=>set("days", on
                ? draft.days.filter(d => d !== i) : [...(draft.days||[]), i])}
              style={{ flex:1, padding:"11px 0", borderRadius:10, cursor:"pointer",
                border:`1px solid ${on ? GOLD : LINE}`,
                background: on ? "rgba(232,181,77,0.15)" : "transparent",
                color: on ? GOLD : PAPER_F, fontSize:12, fontWeight:900 }}>
              {lab}
            </button>
          );
        })}
      </div>

      {/* THE TWO SWITCHES WORTH KEEPING */}
      {[["vice", "Forbidden", "Something you are trying NOT to do. Holding out pays; slipping costs."],
        ["curse", "Marked", "Costs double when missed. For the one you keep letting slide."]
      ].map(([k, label, why]) => (
        <div key={k} onClick={()=>set(k, !draft[k])}
          style={{ ...S.panel, padding:"12px 13px", marginBottom:8, cursor:"pointer",
            display:"flex", gap:11, alignItems:"flex-start",
            borderColor: draft[k] ? LACQUER : LINE }}>
          <div style={{ width:20, height:20, borderRadius:6, flexShrink:0, marginTop:1,
            border:`2px solid ${draft[k] ? LACQUER : LINE}`,
            background: draft[k] ? LACQUER : "transparent", color:"#fff",
            display:"flex", alignItems:"center", justifyContent:"center",
            fontSize:12, fontWeight:900 }}>{draft[k] ? "✓" : ""}</div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:13, fontWeight:900, color:PAPER }}>{label}</div>
            <div style={{ fontSize:10, fontWeight:700, color:PAPER_F,
              marginTop:2, lineHeight:1.45 }}>{why}</div>
          </div>
        </div>
      ))}

      <button onClick={save} disabled={!draft.name.trim()}
        style={{ ...S.btn, width:"100%", marginTop:10,
          opacity: draft.name.trim() ? 1 : 0.4 }}>
        {existing ? "SAVE" : "ADD IT"}
      </button>
      {existing && (
        <button onClick={()=>{
            if (!confirm("Delete this mission and everything logged against it?")) return;
            update({ ...data, tasks: data.tasks.filter(t => t.id !== existing.id) });
            onClose();
          }}
          style={{ ...S.ghost, width:"100%", marginTop:8, color:PAPER_F, fontSize:11.5 }}>
          DELETE
        </button>
      )}
    </Sheet>
  );
}
// ── TRAINING ───────────────────────────────────────────────────────────────
// A timer, and one idea taken from Atoms: pick the mission before you start,
// and finishing the session logs it. That turns a timer from a thing beside
// the app into the fastest way to use it.
const SESSIONS = [10, 25, 45, 60];

function TrainingScreen({ data, update, dk }) {
  const [mins, setMins] = useState(25);
  const [pick, setPick] = useState(null);
  const [left, setLeft] = useState(0);
  const [running, setRunning] = useState(false);
  const endRef = useRef(0);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      const ms = Math.max(0, endRef.current - Date.now());
      setLeft(Math.ceil(ms / 1000));
      if (ms <= 0) {
        setRunning(false);
        // The session paying out is the whole point; a timer that ends with a
        // chime and nothing else is a timer, not training.
        if (pick) update(logMission(data, pick, dk, 1));
      }
    }, 250);
    return () => clearInterval(t);
  }, [running, pick, data, dk, update]);

  const start = () => { endRef.current = Date.now() + mins * 60000;
    setLeft(mins * 60); setRunning(true); };
  const stop = () => { setRunning(false); setLeft(0); };

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  const open = data.tasks.filter(t => isScheduledOn(t, dk) && !t.vice
    && !isCompletedOn(t, dk));
  const picked = pick ? data.tasks.find(t => t.id === pick) : null;

  return (
    <div style={{ position:"absolute", inset:0, overflowY:"auto",
      padding:"16px 14px 20px", display:"flex", flexDirection:"column" }}>
      <div style={{ ...S.title, marginBottom:3 }}>Training</div>
      <div style={{ ...S.body, marginBottom:20 }}>
        Sit down for a stretch. Finish it and the mission logs itself.
      </div>

      {/* THE CLOCK */}
      <div style={{ ...S.panel, padding:"30px 18px", textAlign:"center",
        marginBottom:14, borderColor: running ? GOLD : LINE }}>
        <div style={{ fontSize:58, fontWeight:900, color: running ? GOLD : PAPER,
          letterSpacing:-2, lineHeight:1, fontVariantNumeric:"tabular-nums" }}>
          {running ? `${mm}:${ss}` : `${mins}:00`}
        </div>
        <div style={{ ...S.label, marginTop:10 }}>
          {running ? (picked ? `Working on ${picked.name}` : "In session")
            : "Ready"}
        </div>
        {running && (
          <div style={{ height:6, background:"rgba(0,0,0,0.45)", borderRadius:3,
            overflow:"hidden", marginTop:16 }}>
            <div style={{ height:"100%", borderRadius:3, background:GOLD,
              width:`${100 - (left / (mins * 60)) * 100}%`, transition:"width 1s linear" }}/>
          </div>
        )}
      </div>

      {!running && (
        <>
          <div style={{ ...S.label, marginBottom:7 }}>How long?</div>
          <div style={{ display:"flex", gap:7, marginBottom:16 }}>
            {SESSIONS.map(m => (
              <button key={m} onClick={()=>setMins(m)}
                style={{ flex:1, padding:"13px 0", borderRadius:12, cursor:"pointer",
                  border:`1px solid ${m === mins ? GOLD : LINE}`,
                  background: m === mins ? "rgba(232,181,77,0.14)" : "transparent",
                  color: m === mins ? GOLD : PAPER_F, fontSize:14, fontWeight:900 }}>
                {m}
              </button>
            ))}
          </div>

          <div style={{ ...S.label, marginBottom:7 }}>Working on what?</div>
          {open.length === 0 && (
            <div style={{ ...S.panel, padding:"14px 15px", marginBottom:10 }}>
              <div style={S.body}>Nothing left open today. Train anyway if you like.</div>
            </div>
          )}
          {open.map(t => {
            const g = gradeOf(t.importance);
            const on = pick === t.id;
            return (
              <div key={t.id} onClick={()=>setPick(on ? null : t.id)}
                style={{ ...S.panel, padding:"12px 13px", marginBottom:7, cursor:"pointer",
                  display:"flex", alignItems:"center", gap:11,
                  borderColor: on ? GOLD : LINE,
                  background: on ? "rgba(232,181,77,0.09)" : INK_SOFT }}>
                <div style={{ width:20, height:20, borderRadius:10, flexShrink:0,
                  border:`2px solid ${on ? GOLD : LINE}`,
                  background: on ? GOLD : "transparent", color:INK,
                  display:"flex", alignItems:"center", justifyContent:"center",
                  fontSize:12, fontWeight:900 }}>{on ? "✓" : ""}</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:13.5, fontWeight:900, color:PAPER }}>{t.name}</div>
                  <div style={{ fontSize:9.5, fontWeight:800, color:PAPER_F, marginTop:2 }}>
                    <span style={{ color:g.color }}>{g.key}</span>{" · "}{g.xp} XP
                  </div>
                </div>
              </div>
            );
          })}
          <button onClick={start} style={{ ...S.btn, width:"100%", marginTop:12,
            padding:"16px 18px", fontSize:15 }}>START</button>
        </>
      )}
      {running && (
        <button onClick={stop} style={{ ...S.ghost, width:"100%", padding:"16px 18px" }}>
          GIVE UP
        </button>
      )}
    </div>
  );
}

// ── YOU ────────────────────────────────────────────────────────────────────
// Rank, the character, and what you have earned. Three stat columns under the
// figure the way Opal does it, then badges with the locked ones shown rather
// than hidden — a badge you cannot see is a badge you cannot want.
function YouScreen({ data, dk }) {
  const st = standing(data.xp);
  const day = dayView(data, dk);
  const best = data.tasks.reduce((m, t) =>
    Math.max(m, isWeekly(t) ? weeklyStreak(t) : getStreak(t)), 0);
  const banked = (data.village || []).reduce((s, b) => s + (b.xp || 0), 0);

  return (
    <div style={{ position:"absolute", inset:0, overflowY:"auto",
      padding:"16px 14px 20px" }}>
      {/* THE FIGURE */}
      <div style={{ ...S.panel, padding:"22px 18px 18px", marginBottom:12,
        textAlign:"center" }}>
        <div style={{ display:"flex", justifyContent:"center", marginBottom:12,
          filter:"drop-shadow(0 6px 16px rgba(0,0,0,0.6))" }}>
          <PixelCharacter level={st.idx} character={data.character} scale={4} idle/>
        </div>
        <div style={{ fontSize:24, fontWeight:900, color:PAPER, letterSpacing:-0.4 }}>
          {st.rank.name}
        </div>
        <div style={{ ...S.body, marginTop:5, maxWidth:300, marginLeft:"auto",
          marginRight:"auto" }}>{st.rank.blurb}</div>

        <div style={{ height:8, background:"rgba(0,0,0,0.45)", borderRadius:4,
          overflow:"hidden", margin:"16px 0 7px" }}>
          <div style={{ height:"100%", width:`${st.pct}%`, borderRadius:4,
            background:`linear-gradient(90deg,${LACQUER},${GOLD})`,
            transition:"width .6s" }}/>
        </div>
        <div style={{ fontSize:11, fontWeight:900, color:GOLD }}>
          {st.xp} XP{st.next ? ` · ${st.need} to ${st.next.name}` : " · nothing above this"}
        </div>
      </div>

      {/* THREE NUMBERS */}
      <div style={{ display:"flex", gap:9, marginBottom:14 }}>
        {[[day.done.length + "/" + day.all.length, "Today"],
          [best, "Best run"],
          [banked, "Banked in the village"]].map(([v, lab]) => (
          <div key={lab} style={{ ...S.panel, flex:1, padding:"14px 8px",
            textAlign:"center" }}>
            <div style={{ fontSize:20, fontWeight:900, color:PAPER }}>{v}</div>
            <div style={{ fontSize:8.5, fontWeight:900, letterSpacing:0.6,
              color:PAPER_F, marginTop:4, textTransform:"uppercase" }}>{lab}</div>
          </div>
        ))}
      </div>

      {/* THE LADDER, WHOLE — including the ranks above you */}
      <div style={{ ...S.label, marginBottom:8 }}>The ladder</div>
      {RANKS.map((r, i) => {
        const got = i <= st.idx, here = i === st.idx;
        return (
          <div key={r.name} style={{ ...S.panel, padding:"12px 14px", marginBottom:7,
            display:"flex", alignItems:"center", gap:12, opacity: got ? 1 : 0.55,
            borderColor: here ? GOLD : LINE,
            background: here ? "rgba(232,181,77,0.08)" : INK_SOFT }}>
            <div style={{ width:30, height:30, borderRadius:15, flexShrink:0,
              border:`2px solid ${here ? GOLD : got ? JADE : LINE}`,
              display:"flex", alignItems:"center", justifyContent:"center",
              fontSize:12, fontWeight:900,
              color: here ? GOLD : got ? JADE : PAPER_F }}>
              {got && !here ? "✓" : i + 1}
            </div>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:13.5, fontWeight:900, color:PAPER }}>{r.name}</div>
              <div style={{ fontSize:10, fontWeight:700, color:PAPER_F, marginTop:2 }}>
                {r.at === 0 ? "Where everyone starts" : `${r.at} XP`}
              </div>
            </div>
            {here && (
              <div style={{ fontSize:9, fontWeight:900, letterSpacing:0.8,
                color:GOLD }}>YOU ARE HERE</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
// ── THE VILLAGE ────────────────────────────────────────────────────────────
// The home screen, and very nearly the whole app. Your missions are buildings;
// clearing one feeds the building it lives in; neglect lets it fall apart.
// Everything the old dashboard did is here, on the ground, instead of in a
// list above a picture of a village.

// What a building knows about itself, worked out once per render. Nothing here
// is stored: the level comes from the XP banked in it, the state of repair
// from how long since anything in it was logged.
function planVillage(data, dk) {
  const byId = {};
  data.tasks.forEach(t => {
    if (!t.buildingId) return;
    (byId[t.buildingId] = byId[t.buildingId] || []).push(t);
  });
  const lastLogged = (t) => {
    for (let i = 0; i < 14; i++) if (isCompletedOn(t, addDays(dk, -i))) return i;
    return 99;
  };
  const placed = (data.village || []).map(b => {
    const ty = villageType(b.type);
    const housed = byId[b.id] || [];
    const band = buildBand(b.xp);
    const due = housed.some(t => isScheduledOn(t, dk)
      && (t.vice ? getReps(t, dk) > 0 : !isCompletedOn(t, dk)));
    const worst = housed.length ? Math.max(...housed.map(lastLogged)) : 0;
    return {
      ...b, ty, housed, band, due,
      lv: band.lv,
      w: ty.w, d: ty.d,
      h: typeof ty.h === "function" ? ty.h(band.lv) : (ty.h || 24),
      cond: housed.length ? villageCondition(worst, 1) : 1,
      earns: housed.filter(t => isScheduledOn(t, dk))
                   .reduce((s, t) => s + missionXp(t), 0),
    };
  });
  const homeless = data.tasks.filter(t =>
    isScheduledOn(t, dk) && !(t.buildingId && placed.some(b => b.id === t.buildingId)));
  return { placed, homeless };
}

function VillageScreen({ data, update, dk, onOpenBuilding, onBuild,
                         placing, moving, onGround }) {
  const [pan, setPan] = useState(null);           // null means "centred"
  const [zoom, setZoom] = useState(1.7);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [tick, setTick] = useState(0);
  const boxRef = useRef(null);
  const dragRef = useRef(null);
  const pinch = useRef(new Map());
  const pinchFrom = useRef(null);

  // Sprites load once and measure themselves; the field redraws as each lands.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const bump = () => setTick(x => x + 1);
    loadSprite(GROUND_SPRITE, bump);
    Object.keys(SPRITE_ART).forEach(t =>
      SPRITE_ART[t].forEach(l => loadSprite(spriteUrl(t, l), bump)));
  }, []);
  void tick;

  const plan = useMemo(() => planVillage(data, dk), [data, dk]);
  const standingNow = standing(data.xp);

  // The window onto the world. The viewBox is drawn with "slice", which scales
  // by whichever axis needs more and crops the other — so the world actually
  // on screen is narrower than the viewBox asks for, and anything positioned
  // in viewBox units lands in the wrong place.
  const VW = 320 * zoom, VH = 400 * zoom;
  const bw = box.w || 390, bh = box.h || 620;
  const scale = Math.max(bw / VW, bh / VH);
  const seenW = bw / scale, seenH = bh / scale;

  const home = centre(VILLAGE_CENTRE.c, VILLAGE_CENTRE.r, 1, 1);
  const raw = pan || { x: home[0], y: home[1] };
  // A wall roughly one tile past the edge of the ground, so you can see the
  // island end without being able to wander into nothing.
  const SLACK = TW;
  const gx0 = sx(0, VILLAGE_ROWS - 1), gx1 = sx(VILLAGE_COLS - 1, 0) + TW;
  const gy0 = 0, gy1 = sy(VILLAGE_COLS - 1, VILLAGE_ROWS - 1) + TH;
  const clamp = (v, lo, hi) => lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
  const at = {
    x: clamp(raw.x, gx0 - SLACK + seenW / 2, gx1 + SLACK - seenW / 2),
    y: clamp(raw.y, gy0 - SLACK + seenH * 0.58, gy1 + SLACK - seenH * 0.42),
  };
  const winX = at.x - seenW / 2, winY = at.y - seenH * 0.58;

  const { svg } = villageSvg(plan.placed, standingNow.idx, { today: dk });

  const onDown = (e) => {
    const pts = pinch.current;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      dragRef.current = null;
      pinchFrom.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: zoom };
      return;
    }
    dragRef.current = { x: e.clientX, y: e.clientY, from: { ...at }, moved: false };
  };
  const onMove = (e) => {
    const pts = pinch.current;
    if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size >= 2 && pinchFrom.current) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      setZoom(Math.max(0.8, Math.min(3.2, pinchFrom.current.z * (pinchFrom.current.d / d))));
      return;
    }
    const st = dragRef.current; if (!st) return;
    const ddx = e.clientX - st.x, ddy = e.clientY - st.y;
    if (!st.moved && ddx * ddx + ddy * ddy < 36) return;    // still a tap
    st.moved = true;
    setPan({ x: st.from.x - ddx / scale, y: st.from.y - ddy / scale });
  };
  const onUp = (e) => {
    const pts = pinch.current;
    const wasDrag = dragRef.current && dragRef.current.moved;
    pts.clear(); pinchFrom.current = null;
    dragRef.current = null;
    // A tap on bare ground is only ever an answer to a question the app has
    // already asked: where should this go. Otherwise it does nothing, so a
    // stray tap cannot build anything by accident.
    if (wasDrag || !(placing || moving)) return;
    const el = boxRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const X = winX + (e.clientX - r.left) / scale;
    const Y = winY + (e.clientY - r.top) / scale;
    const { c, r: row } = tileAtPoint(X, Y);
    onGround(c, row);
  };

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {/* THE FIELD ─────────────────────────────────────────────────────── */}
      <div
        ref={(el) => {
          boxRef.current = el;
          if (!el) return;
          const w = el.clientWidth, h = el.clientHeight;
          if (w && h && (w !== box.w || h !== box.h)) setBox({ w, h });
        }}
        onPointerDown={onDown} onPointerMove={onMove}
        onPointerUp={onUp} onPointerCancel={onUp}
        style={{ position: "absolute", inset: 0, touchAction: "none",
                 // Past the edge of the ground it is more ground, not sky.
                 background: GROUND[Math.max(0, Math.min(GROUND.length - 1,
                   standingNow.idx))].base }}>
        <svg viewBox={`${at.x - VW / 2} ${at.y - VH * 0.58} ${VW} ${VH}`}
          width="100%" height="100%" preserveAspectRatio="xMidYMid slice"
          style={{ display: "block" }}
          dangerouslySetInnerHTML={{ __html: svg }} />
      </div>

      {/* WHERE IT WOULD LAND ──────────────────────────────────────────── */}
      {(placing || moving) && (
        <div style={{ position:"absolute", inset:0, pointerEvents:"none", zIndex:2 }}>
          <div style={{ position:"absolute", inset:0,
            background:"rgba(232,181,77,0.06)" }}/>
        </div>
      )}

      {/* A TAP TARGET OVER EACH BUILDING ───────────────────────────────── */}
      {plan.placed.map(b => {
        const [cx, cy] = centre(b.c, b.r, b.w, b.d);
        const wide = (b.w + b.d) * (TW / 2);
        const left = ((cx - wide / 2) - winX) / seenW * 100;
        const top = ((cy - b.h - 6) - winY) / seenH * 100;
        const wpc = wide / seenW * 100;
        const hpc = (b.h + 6 + (b.w + b.d) * (TH / 2) / 2) / seenH * 100;
        if (left > 104 || left + wpc < -4 || top > 104 || top + hpc < -4) return null;
        return (
          <div key={b.id}
            onClick={() => { if (!dragRef.current || !dragRef.current.moved) onOpenBuilding(b.id); }}
            style={{ position: "absolute", left: `${left}%`, top: `${top}%`,
              width: `${wpc}%`, height: `${hpc}%`, cursor: "pointer" }}>
            {b.due && (
              <div style={{ position: "absolute", top: -4, left: "50%",
                transform: "translateX(-50%)", width: 22, height: 22,
                borderRadius: 11, background: EMBER, color: "#fff",
                fontSize: 13, fontWeight: 900, display: "flex",
                alignItems: "center", justifyContent: "center",
                boxShadow: "0 3px 9px rgba(0,0,0,0.5)" }}>!</div>
            )}
          </div>
        );
      })}

      {/* THE RANK BAR ─────────────────────────────────────────────────── */}
      <div style={{ position: "absolute", top: 10, left: 10, right: 10, zIndex: 4,
        ...S.glass, padding: "9px 12px", display: "flex", alignItems: "center", gap: 11 }}>
        <div style={{ flexShrink: 0, filter: "drop-shadow(0 3px 7px rgba(0,0,0,0.5))" }}>
          <PixelCharacter level={standingNow.idx} character={data.character}
            scale={1.5} idle />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 7 }}>
            <div style={{ fontSize: 15, fontWeight: 900, color: PAPER }}>
              {standingNow.rank.name}
            </div>
            <div style={{ fontSize: 11, fontWeight: 900, color: GOLD }}>
              {standingNow.xp} XP
            </div>
          </div>
          <div style={{ height: 6, background: "rgba(0,0,0,0.45)", borderRadius: 3,
            overflow: "hidden", margin: "5px 0 3px" }}>
            <div style={{ height: "100%", width: `${standingNow.pct}%`,
              background: `linear-gradient(90deg,${LACQUER},${GOLD})`,
              borderRadius: 3, transition: "width .5s" }} />
          </div>
          <div style={{ fontSize: 9.5, fontWeight: 800, color: PAPER_F }}>
            {standingNow.next
              ? `${standingNow.need} to ${standingNow.next.name}`
              : "Nothing above this"}
          </div>
        </div>
      </div>

      {/* HOW FAR BACK YOU ARE STANDING ─────────────────────────────────── */}
      <div style={{ position: "absolute", right: 10, bottom: 92, zIndex: 4,
        display: "flex", flexDirection: "column", gap: 6 }}>
        {[["+", -0.35], ["−", 0.35]].map(([lab, step]) => (
          <button key={lab} onClick={() => setZoom(z =>
              Math.max(0.8, Math.min(3.2, +(z + step).toFixed(2))))}
            style={{ ...S.glass, width: 34, height: 34, color: PAPER_D,
              fontSize: 17, fontWeight: 900, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center" }}>
            {lab}
          </button>
        ))}
        {pan && (
          <button onClick={() => setPan(null)}
            style={{ ...S.glass, width: 34, height: 34, color: PAPER_D,
              fontSize: 13, fontWeight: 900, cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center" }}>
            {"◎"}
          </button>
        )}
      </div>

      {/* WHAT THE DAY WANTS ───────────────────────────────────────────── */}
      <DayStrip data={data} dk={dk} homeless={plan.homeless} onBuild={onBuild} />
    </div>
  );
}

// The one line at the bottom that says whether you are done. It replaces the
// old dashboard's list entirely: the list is the village now.
function DayStrip({ data, dk, homeless, onBuild }) {
  const day = dayView(data, dk);
  const left = day.open.length;
  return (
    <div style={{ position: "absolute", left: 10, right: 10, bottom: 10, zIndex: 4,
      display: "flex", gap: 8, alignItems: "stretch" }}>
      <button onClick={onBuild} style={{ ...S.btn, flexShrink: 0, padding: "0 16px" }}>
        + BUILD
      </button>
      <div style={{ ...S.glass, flex: 1, minWidth: 0, padding: "9px 13px",
        display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <div style={{ fontSize: 13, fontWeight: 900,
          color: left === 0 ? JADE : PAPER }}>
          {left === 0
            ? (day.all.length ? "Everything done today" : "Nothing scheduled today")
            : `${left} of ${day.all.length} still want you`}
        </div>
        <div style={{ fontSize: 10, fontWeight: 800, color: PAPER_F, marginTop: 2 }}>
          {homeless.length > 0
            ? `${homeless.length} mission${homeless.length === 1 ? "" : "s"} with no building`
            : left === 0 ? "The village is fed" : `${day.owed} XP on the table`}
        </div>
      </div>
    </div>
  );
}
// ── THE APP ────────────────────────────────────────────────────────────────
export default function App() {
  const { data, update, err } = useSave();
  const [tab, setTab] = useState("village");
  const [dk, setDk] = useState(() => dateKey());

  // What is open on top of whatever screen you are on.
  const [openId, setOpenId] = useState(null);     // a building's sheet
  const [shop, setShop] = useState(false);        // the build catalogue
  const [placing, setPlacing] = useState(null);   // a type id waiting for ground
  const [moving, setMoving] = useState(null);     // a building id waiting for ground
  const [assign, setAssign] = useState(null);     // which building to fill
  const [editing, setEditing] = useState(undefined); // null = new, id = edit

  // The day turns at 3am, because the day a person means when they say
  // "today" does not end when the clock says it does.
  useEffect(() => {
    const t = setInterval(() => setDk(dateKey()), 60000);
    return () => clearInterval(t);
  }, []);

  // Settle any nights that passed while the app was shut, exactly once.
  const settled = useRef(false);
  useEffect(() => {
    if (!data || settled.current) return;
    settled.current = true;
    const res = settleNights(data, dk);
    if (!res) return;
    update(res.data ? res.data : res);
  }, [data, dk, update]);

  const onGround = useCallback((c, r) => {
    if (placing) {
      if (!canPlace(data.village, placing, c, r)) return false;
      const v = placeBuilding(data.village, placing, c, r);
      update({ ...data, village: v });
      setPlacing(null);
      // Open the new building straight away: an empty plot with nothing in it
      // is the moment to say what goes in it.
      const made = v[v.length - 1];
      if (made) { setOpenId(made.id); setAssign(made.id); }
      return true;
    }
    if (moving) {
      if (!canPlace(data.village, (data.village.find(b=>b.id===moving)||{}).type, c, r, moving))
        return false;
      update({ ...data, village: moveBuilding(data.village, moving, c, r) });
      setMoving(null);
      return true;
    }
    return false;
  }, [placing, moving, data, update]);

  if (err) return (
    <div style={{ minHeight:"100vh", background:INK, color:PAPER, display:"flex",
      alignItems:"center", justifyContent:"center", padding:28 }}>
      <div style={{ ...S.panel, padding:22, maxWidth:420 }}>
        <div style={{ ...S.title, marginBottom:8 }}>Could not read your save</div>
        <div style={S.body}>
          Nothing has been written, so nothing is lost. Close the app and open
          it again in a moment.
        </div>
      </div>
    </div>
  );
  if (!data) return (
    <div style={{ minHeight:"100vh", background:INK, color:PAPER_F, display:"flex",
      alignItems:"center", justifyContent:"center", fontSize:11, fontWeight:900,
      letterSpacing:2.5 }}>OPENING THE GATES</div>
  );

  const busy = placing || moving;

  return (
    <div style={{ position:"fixed", inset:0, background:INK, color:PAPER,
      fontFamily:"ui-sans-serif, -apple-system, BlinkMacSystemFont, system-ui, sans-serif",
      overflow:"hidden", display:"flex", flexDirection:"column" }}>
      <div style={{ position:"relative", flex:1, minHeight:0 }}>
        {tab === "village" && (
          <VillageScreen data={data} update={update} dk={dk}
            onOpenBuilding={(id)=>{ if (!busy) setOpenId(id); }}
            onBuild={()=>setShop(true)}
            placing={placing} moving={moving} onGround={onGround}/>
        )}
        {tab === "missions" && (
          <MissionsScreen data={data} update={update} dk={dk}
            onEdit={(id)=>setEditing(id)} onNew={()=>setEditing(null)}/>
        )}
        {tab === "training" && (
          <TrainingScreen data={data} update={update} dk={dk}/>
        )}
        {tab === "you" && <YouScreen data={data} dk={dk}/>}

        {busy && (
          <PlacingBar
            label={placing
              ? `Placing the ${villageType(placing).label}`
              : "Moving a building"}
            ok={true}
            onCancel={()=>{ setPlacing(null); setMoving(null); }}/>
        )}
      </div>

      {/* WHERE YOU CAN BE ──────────────────────────────────────────────── */}
      <div style={{ flexShrink:0, display:"flex", borderTop:`1px solid ${LINE}`,
        background:INK_SOFT, paddingBottom:"env(safe-area-inset-bottom, 0px)" }}>
        {TABS.map(t => {
          const on = tab === t.id;
          return (
            <button key={t.id} onClick={()=>{ setTab(t.id); setPlacing(null); setMoving(null); }}
              style={{ flex:1, background:"transparent", border:"none",
                padding:"9px 0 10px", cursor:"pointer", marginTop:-1,
                borderTop:`2px solid ${on ? LACQUER : "transparent"}` }}>
              <div style={{ fontSize:17, lineHeight:1, opacity: on ? 1 : 0.45 }}>
                {t.glyph}
              </div>
              <div style={{ fontSize:9, fontWeight:900, letterSpacing:0.7, marginTop:4,
                color: on ? PAPER : PAPER_F, textTransform:"uppercase" }}>
                {t.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* EVERYTHING THAT OPENS ON TOP ─────────────────────────────────── */}
      {openId && !assign && (
        <BuildingSheet data={data} update={update} dk={dk} buildingId={openId}
          onClose={()=>setOpenId(null)}
          onMove={(id)=>{ setOpenId(null); setMoving(id); setTab("village"); }}
          onAssign={(id)=>setAssign(id)}/>
      )}
      {assign && (
        <AssignSheet data={data} update={update} buildingId={assign}
          onClose={()=>setAssign(null)}/>
      )}
      {shop && (
        <BuildShop data={data}
          onPick={(id)=>{ setShop(false); setPlacing(id); setTab("village"); }}
          onClose={()=>setShop(false)}/>
      )}
      {editing !== undefined && (
        <MissionEditor data={data} update={update} taskId={editing}
          onClose={()=>setEditing(undefined)}/>
      )}
    </div>
  );
}
