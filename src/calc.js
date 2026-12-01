// Löneberäkning för ett pass. Ren logik utan DOM, så den kan testas i Node (npm test).
// Laddas före app.js och delar global räckvidd med den i webbvyn.

const BONUS_DEFS = [
  { id:"bonus1", label:"Bonus 1" },
  { id:"bonus2", label:"Bonus 2" },
  { id:"bonus3", label:"Bonus 3" },
  { id:"bonus4", label:"Bonus 4" },
  { id:"bonus5", label:"Bonus 5" },
];

const toMin = t => {
  if(!t || !t.includes(":")) return null;
  const [h,m] = t.split(":").map(Number);
  return (isNaN(h)||isNaN(m)) ? null : h*60+m;
};
function obWindow(dow, schema){
  const key = dow===0 ? "sondag" : dow===6 ? "lordag" : "vardag";
  const w = schema[key]||{};
  const s = toMin(w.start), e0 = toMin(w.end);
  if(s===null||e0===null) return null;
  return [s, e0<=s ? e0+1440 : e0];
}

// OB-minuter i passet [s,e] (minuter från passdagens 00:00). Fönster från föregående,
// aktuell och nästa dygn tas med. Varje minut räknas högst en gång även om fönstren överlappar.
function obMinutes(s, e, dstr, schema){
  const [Y,M,D] = dstr.split("-").map(Number);
  const spans = [];
  for(const offset of [-1,0,1]){
    const w = obWindow(new Date(Y,M-1,D+offset).getDay(), schema);
    if(!w) continue;
    const from = Math.max(s, w[0]+offset*1440), to = Math.min(e, w[1]+offset*1440);
    if(to > from) spans.push([from,to]);
  }
  spans.sort((a,b) => a[0]-b[0]);
  let total = 0, reach = -Infinity;
  for(const [from,to] of spans){
    total += Math.max(0, to - Math.max(from, reach));
    reach = Math.max(reach, to);
  }
  return total;
}

function calcDay(entry, settings, dstr){
  const empty = {workMin:0,obMin:0,basePay:0,obPay:0,bonusPay:0,total:0};
  if(!entry) return empty;
  const s = toMin(entry.start), eRaw = toMin(entry.end);
  let workMin=0, obMin=0;
  if(s!==null && eRaw!==null){
    let e = eRaw; if(e<=s) e+=1440;
    const shiftLen = e-s;
    const rast = Math.min(Number(entry.rast)||0, shiftLen);
    let obRaw = 0;
    const obOn = entry.obOn===true;
    if(obOn && entry.obFull){ obRaw = shiftLen; }
    else if(obOn && dstr){
      obRaw = obMinutes(s, e, dstr, settings.obSchema);
    }
    const nonOb = shiftLen-obRaw;
    const leftoverRast = Math.max(0, rast-nonOb);
    obMin = Math.max(0, obRaw-leftoverRast);
    workMin = shiftLen-rast;
  }
  let bonusPay = 0;
  for(const b of BONUS_DEFS){
    const n = Number(entry.bonuses?.[b.id])||0;
    bonusPay += n*(Number(settings.bonus[b.id])||0);
  }
  const basePay = (workMin/60)*(Number(settings.timlon)||0);
  const obPay = (obMin/60)*(Number(settings.obTillagg)||0);
  return {workMin,obMin,basePay,obPay,bonusPay,total:basePay+obPay+bonusPay};
}

if(typeof module !== "undefined") module.exports = { BONUS_DEFS, toMin, obWindow, calcDay };
