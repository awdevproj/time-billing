const invoke = window.__TAURI__.core.invoke;

// ---------- Konstanter ----------
const pad = n => String(n).padStart(2, "0");
const MONTHS = ["Januari","Februari","Mars","April","Maj","Juni","Juli","Augusti","September","Oktober","November","December"];
const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","Maj","Jun","Jul","Aug","Sep","Okt","Nov","Dec"];
const WDAYS = ["Mån","Tis","Ons","Tor","Fre","Lör","Sön"];
const WDAYS_FULL = ["Söndag","Måndag","Tisdag","Onsdag","Torsdag","Fredag","Lördag"];
const DEFAULT_SETTINGS = {
  timlon:0, obTillagg:0,
  obSchema:{ vardag:{start:"",end:""}, lordag:{start:"",end:""}, sondag:{start:"",end:""} },
  semester:0, aga:1, moms:0,
  bonus:{ bonus1:0, bonus2:0, bonus3:0, bonus4:0, bonus5:0 },
  faktura:{
    nr:"", datum:"", forfall:"",
    avsandare:"",
    mottagare:"",
    beskrivning:"", enhet:"", pris:"",
    fskatt:"",
    foretag:"",
    betalning:"",
  },
};

// ---------- State ----------
const now = new Date();
let S = {
  view:"kalender",
  ym:{y:now.getFullYear(), m:now.getMonth()},
  histYear:now.getFullYear(), statYear:now.getFullYear(), statMode:"dag",
  periodFrom:`${now.getFullYear()}-01`, periodTo:`${now.getFullYear()}-${pad(now.getMonth()+1)}`,
  selected:null, entries:{}, history:{}, settings:JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
  loaded:false, savedAt:null,
};

// ---------- Format ----------
const fmtKr = v => new Intl.NumberFormat("sv-SE",{maximumFractionDigits:0}).format(Math.round(v)) + " kr";
const fmtKr2 = v => new Intl.NumberFormat("sv-SE",{minimumFractionDigits:2,maximumFractionDigits:2}).format(v) + " kr";
const fmtH = min => { const h=Math.floor(min/60), m=Math.round(min%60); return m?`${h}h ${m}m`:`${h}h`; };
const fmtHdec = min => (min/60).toLocaleString("sv-SE",{minimumFractionDigits:2,maximumFractionDigits:2});
const fmtKrH = (total,workMin) => workMin>0 ? new Intl.NumberFormat("sv-SE",{maximumFractionDigits:0}).format(Math.round(total/(workMin/60)))+" kr/h" : "–";

// ---------- Beräkningar ----------
function bonusText(entry, settings){
  const parts = [];
  for(const b of BONUS_DEFS){
    const n = Number(entry?.bonuses?.[b.id])||0;
    if(n>0) parts.push(`${n}× ${b.label}`);
  }
  return parts.join(", ");
}
function monthTotalsFor(y,m){
  const prefix = `${y}-${pad(m+1)}-`;
  const t = {workMin:0,obMin:0,basePay:0,obPay:0,bonusPay:0,total:0,days:0};
  for(const [k,v] of Object.entries(S.entries)){
    if(!k.startsWith(prefix)) continue;
    const c = calcDay(v, S.settings, k);
    if(c.workMin<=0 && c.total<=0) continue;
    t.days++; t.workMin+=c.workMin; t.obMin+=c.obMin;
    t.basePay+=c.basePay; t.obPay+=c.obPay; t.bonusPay+=c.bonusPay; t.total+=c.total;
  }
  return t;
}
function invoiceFrom(base){
  const st = S.settings;
  const semKr = base*(Number(st.semester)||0)/100;
  const inklSem = base+semKr;
  const exMoms = inklSem*(Number(st.aga)||1);
  const momsKr = exMoms*(Number(st.moms)||0)/100;
  return {semKr,inklSem,agaKr:exMoms-inklSem,exMoms,momsKr,inklMoms:exMoms+momsKr};
}
function isoWeek(Y,M,D){
  const d = new Date(Date.UTC(Y,M-1,D));
  const day = d.getUTCDay()||7;
  d.setUTCDate(d.getUTCDate()+4-day);
  const ys = new Date(Date.UTC(d.getUTCFullYear(),0,1));
  return {week:Math.ceil(((d-ys)/86400000+1)/7), isoYear:d.getUTCFullYear()};
}
function monthData(y,m){
  const key = `${y}-${pad(m+1)}`;
  const t = monthTotalsFor(y,m);
  const manual = S.history[key]?.manual ?? "";
  const hasManual = manual!=="" && !isNaN(Number(manual));
  const exMoms = hasManual ? Number(manual) : (t.total>0 ? invoiceFrom(t.total).exMoms : 0);
  const inklMoms = exMoms*(1+(Number(S.settings.moms)||0)/100);
  return {y,m,key,t,manual,hasManual,exMoms,inklMoms,source:hasManual?"Manuell":t.days>0?"Kalender":""};
}

// ---------- Lagring (lokal SQLite via Tauri) ----------
const withDefaults = s => ({...DEFAULT_SETTINGS, ...s,
  obSchema:{...DEFAULT_SETTINGS.obSchema, ...(s.obSchema||{})},
  bonus:{...DEFAULT_SETTINGS.bonus, ...(s.bonus||{})},
  faktura:{...DEFAULT_SETTINGS.faktura, ...(s.faktura||{})}});
async function loadAll(){
  const j = await invoke("load_all");
  const d = JSON.parse(j);
  S.entries = d.entries||{};
  S.history = d.history||{};
  if(d.settings) S.settings = withDefaults(d.settings);
  S.loaded = true;
}
const timers = {};
function debounce(key, fn, ms=400){
  clearTimeout(timers[key]);
  timers[key] = setTimeout(async () => {
    try{ await fn(); S.savedAt = new Date(); renderSaved(); }
    catch(e){ console.error("Sparfel:", e); banner("Kunde inte spara: " + e); }
  }, ms);
}
function saveDay(datum){
  const data = S.entries[datum];
  debounce("day:"+datum, () => invoke("save_day", {datum, data: data ? JSON.stringify(data) : null}));
}
function saveSettings(){
  debounce("settings", () => invoke("save_settings", {data: JSON.stringify(S.settings)}));
}
function saveHistory(key){
  const data = S.history[key];
  const keep = data && data.manual!=="" && data.manual!=null;
  debounce("hist:"+key, () => invoke("save_history", {manad: key, data: keep ? JSON.stringify(data) : null}));
}

// ---------- UI-hjälp ----------
const app = document.getElementById("app");
function banner(msg){
  const el = document.getElementById("banner");
  if(el){ el.textContent = msg; el.classList.add("show"); setTimeout(()=>el.classList.remove("show"), 5000); }
}
function renderSaved(){
  const el = document.getElementById("saved");
  if(el && S.savedAt) el.textContent = `Sparat ${pad(S.savedAt.getHours())}:${pad(S.savedAt.getMinutes())}`;
}

// ---------- Render ----------
function render(){
  const tabs = [["kalender","Kalender"],["underlag","Underlag & faktura"],["historik","Historik"],["statistik","Statistik"],["installningar","Inställningar"]];
  app.replaceChildren(html`
    <div class="head no-print">
      <div class="title">Time<span>Billing</span></div>
      <div class="saved" id="saved">${S.loaded ? (S.savedAt?`Sparat ${pad(S.savedAt.getHours())}:${pad(S.savedAt.getMinutes())}`:"Synkad") : "Laddar…"}</div>
    </div>
    <div id="banner" class="banner no-print"></div>
    <div class="tabs no-print">
      ${tabs.map(([id,l]) => html`<button class="tab ${S.view===id?"on":""}" data-view="${id}">${l}</button>`)}
    </div>
    <div id="viewroot"></div>`);
  app.querySelectorAll(".tab").forEach(b => b.onclick = () => {
    if(S.view==="kalender" && !confirmLeave()) return;
    if(S.view==="kalender"){ draftKey = null; }
    S.view = b.dataset.view; render();
  });
  const root = document.getElementById("viewroot");
  if(S.view==="kalender") renderKalender(root);
  else if(S.view==="underlag") renderUnderlag(root);
  else if(S.view==="historik") renderHistorik(root);
  else if(S.view==="statistik") renderStatistik(root);
  else renderInstallningar(root);
}

// ---------- Kalender ----------
function renderKalender(root){
  const {y,m} = S.ym;
  const first = new Date(y,m,1);
  const startDow = (first.getDay()+6)%7;
  const dim = new Date(y,m+1,0).getDate();
  const cells = [];
  for(let i=0;i<startDow;i++) cells.push(null);
  for(let d=1;d<=dim;d++) cells.push(d);
  while(cells.length%7!==0) cells.push(null);
  const mc = monthTotalsFor(y,m);

  root.replaceChildren(html`
    <div class="monthbar">
      <button class="nav" id="prev">‹</button>
      <div class="monthname">${MONTHS[m]} ${y}</div>
      <button class="nav" id="next">›</button>
    </div>
    <div class="grid">
      ${WDAYS.map(d=>html`<div class="dow">${d}</div>`)}
      ${cells.map((d,i)=>{
        if(!d) return html`<div class="cell empty"></div>`;
        const k = `${y}-${pad(m+1)}-${pad(d)}`;
        const c = calcDay(S.entries[k], S.settings, k);
        const has = S.entries[k] && (c.total>0||c.workMin>0);
        const today = y===now.getFullYear()&&m===now.getMonth()&&d===now.getDate();
        return html`<button class="cell ${S.selected===k?"sel":""} ${today?"today":""}" data-day="${k}">
          <span class="dnum">${d}</span>
          ${has?html`<span><span class="dsum mono">${fmtKr(c.total)}</span><br><span class="dhrs mono">${fmtH(c.workMin)}${c.obMin>0?" · OB":""}</span></span>`:""}
        </button>`;
      })}
    </div>
    <div id="editor"></div>
    <div class="card">
      <h3>Delsumma · ${MONTHS[m]} (${mc.days} pass)</h3>
      <div class="sumline"><span>Arbetad tid</span><span class="mono">${fmtH(mc.workMin)}</span></div>
      <div class="sumline"><span>Grundlön (${S.settings.timlon} kr/h)</span><span class="mono">${fmtKr(mc.basePay)}</span></div>
      <div class="sumline"><span>OB (${fmtH(mc.obMin)} à ${S.settings.obTillagg} kr/h)</span><span class="mono">${fmtKr(mc.obPay)}</span></div>
      <div class="sumline"><span>Bonusar</span><span class="mono">${fmtKr(mc.bonusPay)}</span></div>
      <div class="sumline total"><span>Totalt ${MONTHS[m]}</span><span class="kr mono">${fmtKr(mc.total)}</span></div>
    </div>`);
  document.getElementById("prev").onclick = () => { if(!confirmLeave()) return; draftKey=null; S.selected=null; S.ym = m===0?{y:y-1,m:11}:{y,m:m-1}; render(); };
  document.getElementById("next").onclick = () => { if(!confirmLeave()) return; draftKey=null; S.selected=null; S.ym = m===11?{y:y+1,m:0}:{y,m:m+1}; render(); };
  root.querySelectorAll("[data-day]").forEach(b => b.onclick = () => {
    if(S.selected !== b.dataset.day){
      if(!confirmLeave()) return;
      draftKey = null;
    }
    S.selected = b.dataset.day; render();
  });
  if(S.selected) renderEditor(document.getElementById("editor"));
}

// ---------- Dagredigering (utkast + spara-knapp) ----------
let draft = null, draftKey = null;
const emptyEntry = () => ({start:"",end:"",rast:0,obOn:true,obFull:false,bonuses:{}});
function draftDirty(){
  if(draftKey===null || draft===null) return false;
  const saved = S.entries[draftKey] ? JSON.stringify(S.entries[draftKey]) : JSON.stringify(emptyEntry());
  return JSON.stringify(draft) !== saved;
}
function confirmLeave(){
  return !draftDirty() || confirm("Du har osparade ändringar på dagen. Fortsätta utan att spara?");
}
function sumsHtml(c){
  return html`
    <div class="sumline"><span>Arbetad tid</span><span class="mono">${fmtH(c.workMin)}</span></div>
    <div class="sumline"><span>Grundlön</span><span class="mono">${fmtKr(c.basePay)}</span></div>
    <div class="sumline"><span>OB (${fmtH(c.obMin)})</span><span class="mono">${fmtKr(c.obPay)}</span></div>
    <div class="sumline"><span>Bonus</span><span class="mono">${fmtKr(c.bonusPay)}</span></div>
    <div class="sumline total"><span>Dagens summa</span><span class="kr mono">${fmtKr(c.total)}</span></div>`;
}
function renderEditor(el){
  const k = S.selected;
  if(draftKey !== k){
    draft = S.entries[k] ? JSON.parse(JSON.stringify(S.entries[k])) : emptyEntry();
    if(!draft.bonuses) draft.bonuses = {};
    draftKey = k;
  }
  const [Y,M,D] = k.split("-").map(Number);
  const dow = new Date(Y,M-1,D).getDay();
  const w = obWindow(dow, S.settings.obSchema);
  const f = min => `${pad(Math.floor((min%1440)/60))}:${pad(min%60)}`;
  const winTxt = w ? `${f(w[0])}–${w[1]===1440?"24:00":f(w[1])}` : "–";
  const obOn = draft.obOn===true;
  const exists = !!S.entries[k];

  el.replaceChildren(html`
    <div class="card">
      <h3>Redigera · ${WDAYS_FULL[dow]} ${k}</h3>
      <div class="row">
        <div class="field"><label>Start</label><input type="time" id="d-start" value="${draft.start||""}"></div>
        <div class="field"><label>Slut</label><input type="time" id="d-end" value="${draft.end||""}"></div>
        <div class="field"><label>Rast (min)</label><input type="number" min="0" step="5" id="d-rast" value="${draft.rast??0}"></div>
      </div>
      <label class="check"><input type="checkbox" id="d-obon"> Räkna OB för passet</label>
      ${obOn?html`
        <div class="obhint">OB-tid denna dag: ${winTxt} (ändras under Inställningar)</div>
        <label class="check"><input type="checkbox" id="d-obfull"> Hela passet räknas som OB (undantag)</label>`:""}
      <div class="mt14">
        <label class="sublabel">Bonusar</label>
        ${BONUS_DEFS.map(b=>{
          const n = Number(draft.bonuses?.[b.id])||0;
          return html`<div class="bonusrow">
            <span class="bname">${b.label}<span class="bkr mono">${fmtKr(S.settings.bonus[b.id])}/st</span></span>
            <span class="count">
              <button data-bminus="${b.id}">−</button><span class="mono" id="bcount-${b.id}">${n}</span><button data-bplus="${b.id}">+</button>
            </span></div>`;
        })}
      </div>
      <div class="mt14" id="d-sums">${sumsHtml(calcDay(draft, S.settings, k))}</div>
      <div class="row mt14">
        <button class="btn" id="d-save">Spara dagen</button>
        <button class="btn2" id="d-cancel">Avbryt</button>
        <button class="btn2" id="d-reset">Nollställ</button>
        ${exists?html`<button class="del flush" id="d-del">Rensa dagen</button>`:""}
      </div>
      <p class="hint" id="d-status"></p>
    </div>`);

  document.getElementById("d-obon").checked = obOn;
  if(obOn) document.getElementById("d-obfull").checked = !!draft.obFull;

  const refresh = () => {
    document.getElementById("d-sums").replaceChildren(sumsHtml(calcDay(draft, S.settings, k)));
    document.getElementById("d-status").textContent = draftDirty() ? "Osparade ändringar — glöm inte Spara dagen." : "";
  };
  document.getElementById("d-start").oninput = e => { draft.start = e.target.value; refresh(); };
  document.getElementById("d-end").oninput = e => { draft.end = e.target.value; refresh(); };
  document.getElementById("d-rast").oninput = e => { draft.rast = e.target.value; refresh(); };
  document.getElementById("d-obon").onchange = e => { draft.obOn = e.target.checked; renderEditor(el); };
  const of = document.getElementById("d-obfull");
  if(of) of.onchange = e => { draft.obFull = e.target.checked; renderEditor(el); };
  el.querySelectorAll("[data-bplus]").forEach(b => b.onclick = () => {
    const id = b.dataset.bplus;
    draft.bonuses[id] = (Number(draft.bonuses[id])||0)+1;
    document.getElementById("bcount-"+id).textContent = draft.bonuses[id];
    refresh();
  });
  el.querySelectorAll("[data-bminus]").forEach(b => b.onclick = () => {
    const id = b.dataset.bminus;
    draft.bonuses[id] = Math.max(0,(Number(draft.bonuses[id])||0)-1);
    document.getElementById("bcount-"+id).textContent = draft.bonuses[id];
    refresh();
  });
  document.getElementById("d-save").onclick = (ev) => {
    ev.target.disabled = true;
    S.entries[k] = JSON.parse(JSON.stringify(draft));
    saveDay(k); draftKey = null; render();
  };
  document.getElementById("d-cancel").onclick = () => { draftKey = null; S.selected = null; render(); };
  document.getElementById("d-reset").onclick = () => {
    draft.start=""; draft.end=""; draft.rast=0; draft.bonuses={}; draft.obFull=false; renderEditor(el);
    document.getElementById("d-status").textContent = "Dagen nollställd (tider och bonusar) — Spara dagen för att behålla.";
  };
  const del = document.getElementById("d-del");
  if(del) del.onclick = () => {
    if(!confirm("Ta bort hela dagens registrering?")) return;
    delete S.entries[k]; saveDay(k); draftKey = null; S.selected = null; render();
  };
  refresh();
}

// ---------- Underlag ----------
function renderUnderlag(root){
  const {y,m} = S.ym;
  const prefix = `${y}-${pad(m+1)}-`;
  const rows = Object.entries(S.entries)
    .filter(([k]) => k.startsWith(prefix))
    .map(([k,v]) => {
      const c = calcDay(v, S.settings, k);
      const [Y,M,D] = k.split("-").map(Number);
      return {key:k, dow:new Date(Y,M-1,D).getDay(), entry:v, calc:c};
    })
    .filter(r => r.calc.workMin>0 || r.calc.total>0)
    .sort((a,b) => a.key.localeCompare(b.key));
  const mc = monthTotalsFor(y,m);
  const inv = invoiceFrom(mc.total);
  const st = S.settings;

  root.replaceChildren(html`
    <div class="monthbar no-print">
      <button class="nav" id="prev">‹</button>
      <div class="monthname">${MONTHS[m]} ${y}</div>
      <button class="nav" id="next">›</button>
    </div>
    <div class="card">
      <div class="uhead">
        <div><div class="co">My Company</div><div class="per">Konsultunderlag · ${MONTHS[m]} ${y}</div></div>
        <button class="btn no-print" id="print">Spara som PDF / Skriv ut</button>
      </div>
      ${rows.length===0 ? html`<p class="hint">Inga pass registrerade denna månad.</p>` : html`
      <div class="scroll"><table class="t mono">
        <thead><tr><th>Datum</th><th>Dag</th><th>Tid</th><th class="num">Timmar</th><th class="num">Lön</th><th class="num">OB</th><th class="num">Bonus</th><th class="num">Summa</th></tr></thead>
        <tbody>${rows.map(r=>html`<tr>
          <td>${r.key.slice(8)}/${Number(r.key.slice(5,7))}</td>
          <td>${WDAYS_FULL[r.dow].slice(0,3)}</td>
          <td>${r.entry.start||"–"}–${r.entry.end||"–"}${Number(r.entry.rast)>0?` (rast ${r.entry.rast}m)`:""}</td>
          <td class="num">${fmtHdec(r.calc.workMin)}</td>
          <td class="num">${fmtKr(r.calc.basePay)}</td>
          <td class="num">${r.calc.obMin>0?fmtKr(r.calc.obPay):"–"}</td>
          <td class="num">${r.calc.bonusPay>0?fmtKr(r.calc.bonusPay):"–"}</td>
          <td class="num"><strong>${fmtKr(r.calc.total)}</strong></td></tr>`)}
        </tbody>
        <tfoot><tr>
          <td colspan="3">Totalt · ${mc.days} pass</td>
          <td class="num">${fmtHdec(mc.workMin)}</td>
          <td class="num">${fmtKr(mc.basePay)}</td>
          <td class="num">${fmtKr(mc.obPay)}</td>
          <td class="num">${fmtKr(mc.bonusPay)}</td>
          <td class="num accent">${fmtKr(mc.total)}</td></tr></tfoot>
      </table></div>`}
      ${rows.some(r=>bonusText(r.entry,st)) ? html`
        <div class="mt12">
          <label class="sublabel">Bonusspecifikation</label>
          ${rows.filter(r=>bonusText(r.entry,st)).map(r=>html`
            <div class="sumline"><span>${r.key.slice(8)}/${Number(r.key.slice(5,7))} · ${bonusText(r.entry,st)}</span><span class="mono">${fmtKr(r.calc.bonusPay)}</span></div>`)}
        </div>`:""}
      <div class="mt16">
        <h3>Fakturaberäkning</h3>
        <div class="sumline"><span>Underlag (${fmtHdec(mc.workMin)} h · lön + OB + bonus)</span><span class="mono">${fmtKr2(mc.total)}</span></div>
        <div class="sumline"><span>Semesterersättning (${st.semester} %)</span><span class="mono">${fmtKr2(inv.semKr)}</span></div>
        <div class="sumline"><span>Summa inkl. semesterersättning</span><span class="mono">${fmtKr2(inv.inklSem)}</span></div>
        <div class="sumline"><span>Arbetsgivaravgift (faktor ${st.aga})</span><span class="mono">${fmtKr2(inv.agaKr)}</span></div>
        <div class="sumline total"><span>Att fakturera exkl. moms</span><span class="mono">${fmtKr2(inv.exMoms)}</span></div>
        <div class="sumline"><span>Moms (${st.moms} %)</span><span class="mono">${fmtKr2(inv.momsKr)}</span></div>
        <div class="sumline total"><span>Totalt inkl. moms</span><span class="kr mono">${fmtKr2(inv.inklMoms)}</span></div>
      </div>
    </div>
    <p class="hint no-print">Välj "Spara som PDF" som skrivare i utskriftsdialogen.</p>
    <div class="card no-print">
      <div class="uhead">
        <h3 class="flush">Faktura · ${MONTHS[m]} ${y}</h3>
        <button class="btn" id="fprint">Skriv ut faktura (PDF)</button>
      </div>
      <div class="row">
        <div class="field"><label>Fakturanummer</label><input id="f-nr" value="${S.settings.faktura.nr}"></div>
        <div class="field"><label>Fakturadatum</label><input id="f-datum" placeholder="${new Date().getFullYear()}.${pad(new Date().getMonth()+1)}.${pad(new Date().getDate())}" value="${S.settings.faktura.datum}"></div>
        <div class="field"><label>Förfallodatum</label><input id="f-forfall" value="${S.settings.faktura.forfall}"></div>
      </div>
      <div class="row mt10">
        <div class="field"><label>Avsändare</label><textarea id="f-avs" rows="4"></textarea></div>
        <div class="field"><label>Mottagare</label><textarea id="f-mot" rows="4"></textarea></div>
      </div>
      <div class="row mt10">
        <div class="field"><label>Beskrivning</label><input id="f-besk" value="${S.settings.faktura.beskrivning}"></div>
        <div class="field narrow"><label>Enhet</label><input id="f-enhet" value="${S.settings.faktura.enhet}"></div>
        <div class="field"><label>Pris exkl. moms (kr)</label><input id="f-pris" type="number" step="0.01" placeholder="${inv.exMoms.toFixed(2)} (från underlaget)" value="${S.settings.faktura.pris}"></div>
      </div>
      <div class="row mt10">
        <div class="field"><label>Företagsinfo (sidfot)</label><textarea id="f-foretag" rows="6"></textarea></div>
        <div class="field"><label>Betalningsuppgifter</label><textarea id="f-betal" rows="6"></textarea></div>
      </div>
      <div class="row mt10">
        <div class="field"><label>Textrad (t.ex. F-skatt)</label><input id="f-fskatt" value="${S.settings.faktura.fskatt}"></div>
      </div>
      <p class="hint" id="f-preview"></p>
      <p class="hint">Pris hämtas från underlaget (${fmtKr2(inv.exMoms)}) om fältet lämnas tomt. Alla fält sparas automatiskt.</p>
    </div>
    <div id="fakturaprint"></div>`);
  document.getElementById("prev").onclick = () => { S.ym = m===0?{y:y-1,m:11}:{y,m:m-1}; render(); };
  document.getElementById("next").onclick = () => { S.ym = m===11?{y:y+1,m:0}:{y,m:m+1}; render(); };
  document.getElementById("print").onclick = () => window.print();

  const fk = S.settings.faktura;
  for(const [id,key] of [["f-avs","avsandare"],["f-mot","mottagare"],["f-foretag","foretag"],["f-betal","betalning"]])
    document.getElementById(id).value = fk[key];
  const bind = (id, key) => {
    const elm = document.getElementById(id);
    elm.oninput = () => { fk[key] = elm.value; saveSettings(); fpreview(); };
  };
  bind("f-nr","nr"); bind("f-datum","datum"); bind("f-forfall","forfall");
  bind("f-avs","avsandare"); bind("f-mot","mottagare");
  bind("f-besk","beskrivning"); bind("f-enhet","enhet"); bind("f-pris","pris");
  bind("f-foretag","foretag"); bind("f-betal","betalning"); bind("f-fskatt","fskatt");

  const fAmounts = () => {
    const pris = (fk.pris!=="" && !isNaN(Number(fk.pris))) ? Number(fk.pris) : inv.exMoms;
    const momsP = Number(S.settings.moms)||0;
    const momsKr = pris*momsP/100;
    return {pris, momsP, momsKr, tot: pris+momsKr};
  };
  const fpreview = () => {
    const a = fAmounts();
    document.getElementById("f-preview").textContent =
      `Fakturan: ${fmtKr2(a.pris)} exkl. moms · moms ${fmtKr2(a.momsKr)} · att betala ${fmtKr2(a.tot)}`;
  };
  fpreview();

  document.getElementById("fprint").onclick = () => {
    const a = fAmounts();
    document.getElementById("fakturaprint").replaceChildren(html`
      <div class="fp">
        <h1>Faktura</h1>
        <div class="fp-rule"></div>
        <div class="fp-cols">
          <div><div class="fp-lbl">Avsändare:</div><div class="fp-block">${fk.avsandare}</div></div>
          <div><div class="fp-lbl">Mottagare:</div><div class="fp-block">${fk.mottagare}</div></div>
        </div>
        <table>
          <thead><tr><th>Beskrivning</th><th>Enhet</th><th class="r">Pris</th><th class="r">Moms %</th><th class="r">Moms kr</th><th class="r">Belopp</th></tr></thead>
          <tbody><tr>
            <td>${fk.beskrivning}</td><td>${fk.enhet}</td>
            <td class="r">${fmtKr2(a.pris).replace(" kr","")}</td>
            <td class="r">${a.momsP} %</td>
            <td class="r">${fmtKr2(a.momsKr)}</td>
            <td class="r">${fmtKr2(a.tot)}</td>
          </tr></tbody>
        </table>
        <div class="fp-meta">
          <div><div class="fp-lbl"><b>Fakturanummer:</b></div><div>${fk.nr}</div></div>
          <div><div class="fp-lbl"><b>Fakturadatum:</b></div><div>${fk.datum}</div></div>
          <div><div class="fp-lbl"><b>Förfallodatum:</b></div><div>${fk.forfall}</div></div>
        </div>
        <div class="fp-tot">
          <div><span><b>Belopp utan moms</b></span><b>${fmtKr2(a.pris)}</b></div>
          <div><span><b>Total moms</b></span><b>${fmtKr2(a.momsKr)}</b></div>
          <div class="fp-due"><span>Summa att betala</span><b>${fmtKr2(a.tot)}</b></div>
        </div>
        <div class="fp-fskatt">${fk.fskatt}</div>
        <div class="fp-footer">
          <div class="fp-block">${fk.foretag}</div>
          <div><div class="fp-lbl"><b>Betalningsuppgifter</b></div><div class="fp-block">${fk.betalning}</div></div>
        </div>
      </div>`);
    document.body.classList.add("print-invoice");
    setTimeout(() => { window.print(); setTimeout(()=>document.body.classList.remove("print-invoice"),300); }, 60);
  };
}

// ---------- Historik ----------
function renderHistorik(root){
  const rows = MONTHS.map((_,m) => monthData(S.histYear, m));
  const tot = {workMin:0,obPay:0,bonusPay:0,exMoms:0,inklMoms:0};
  for(const r of rows){
    if(!r.hasManual){ tot.workMin+=r.t.workMin; tot.obPay+=r.t.obPay; tot.bonusPay+=r.t.bonusPay; }
    tot.exMoms+=r.exMoms; tot.inklMoms+=r.inklMoms;
  }
  const max = Math.max(1, ...rows.map(r=>r.exMoms));

  // period
  const [fy,fm] = S.periodFrom.split("-").map(Number);
  const [ty,tm] = S.periodTo.split("-").map(Number);
  const prows = [];
  if(fy&&fm&&ty&&tm){
    let yy=fy, mm=fm-1, guard=0;
    while((yy<ty || (yy===ty && mm<=tm-1)) && guard++<120){
      prows.push(monthData(yy,mm));
      mm++; if(mm>11){mm=0;yy++;}
    }
  }
  const ptot = {workMin:0,obPay:0,bonusPay:0,exMoms:0,inklMoms:0};
  for(const r of prows){
    if(!r.hasManual){ ptot.workMin+=r.t.workMin; ptot.obPay+=r.t.obPay; ptot.bonusPay+=r.t.bonusPay; }
    ptot.exMoms+=r.exMoms; ptot.inklMoms+=r.inklMoms;
  }
  const st = S.settings;

  root.replaceChildren(html`
    <div class="monthbar no-print">
      <button class="nav" id="hprev">‹</button>
      <div class="monthname">${S.histYear}</div>
      <button class="nav" id="hnext">›</button>
    </div>
    <div class="card">
      <h3>Fakturerat per månad · ${S.histYear}</h3>
      <div class="scroll"><table class="t mono">
        <thead><tr><th>Månad</th><th class="num">Tim</th><th class="num">OB</th><th class="num">Bonus</th><th class="num">Underlag*</th><th class="num">Exkl. moms</th><th class="num">Inkl. moms</th><th class="num">Manuellt</th></tr></thead>
        <tbody>${rows.map(r=>html`<tr>
          <td>${MONTHS_SHORT[r.m]} <span class="src">${r.source}</span><div class="bar"><i data-w="${(r.exMoms/max)*100}"></i></div></td>
          <td class="num">${!r.hasManual&&r.t.workMin>0?fmtHdec(r.t.workMin):"–"}</td>
          <td class="num">${!r.hasManual&&r.t.obPay>0?fmtKr(r.t.obPay):"–"}</td>
          <td class="num">${!r.hasManual&&r.t.bonusPay>0?fmtKr(r.t.bonusPay):"–"}</td>
          <td class="num">${!r.hasManual&&r.t.total>0?fmtKr(invoiceFrom(r.t.total).exMoms):"–"}</td>
          <td class="num">${r.exMoms>0?fmtKr(r.exMoms):"–"}</td>
          <td class="num">${r.exMoms>0?fmtKr(r.inklMoms):"–"}</td>
          <td class="num"><input class="hman" type="number" min="0" placeholder="—" value="${r.manual}" data-hman="${r.key}"></td>
        </tr>`)}</tbody>
        <tfoot><tr>
          <td>Totalt ${S.histYear}</td>
          <td class="num">${tot.workMin>0?fmtHdec(tot.workMin):"–"}</td>
          <td class="num">${tot.obPay>0?fmtKr(tot.obPay):"–"}</td>
          <td class="num">${tot.bonusPay>0?fmtKr(tot.bonusPay):"–"}</td>
          <td class="num"></td>
          <td class="num accent">${fmtKr(tot.exMoms)}</td>
          <td class="num">${fmtKr(tot.inklMoms)}</td>
          <td class="num"></td></tr></tfoot>
      </table></div>
      <p class="hint">*Underlag = lön + OB + bonus inkl. semesterersättning (${st.semester} %) och arbetsgivaravgift (faktor ${st.aga}). Manuella belopp anges exkl. moms och ersätter kalenderberäkningen för månaden. PDF per månad tas ut via Underlag & faktura.</p>
    </div>
    <div class="card period-card">
      <div class="uhead">
        <div><div class="co">My Company</div><div class="per">Periodrapport · ${S.periodFrom} till ${S.periodTo}</div></div>
        <button class="btn no-print" id="pprint">Spara som PDF / Skriv ut</button>
      </div>
      <div class="row no-print mb10">
        <div class="field"><label>Från månad</label><input type="month" id="pfrom" value="${S.periodFrom}"></div>
        <div class="field"><label>Till månad</label><input type="month" id="pto" value="${S.periodTo}"></div>
      </div>
      ${prows.length===0 ? html`<p class="hint">Ogiltig period.</p>` : html`
      <div class="scroll"><table class="t mono">
        <thead><tr><th>Månad</th><th class="num">Tim</th><th class="num">OB</th><th class="num">Bonus</th><th class="num">Exkl. moms</th><th class="num">Inkl. moms</th></tr></thead>
        <tbody>${prows.map(r=>html`<tr>
          <td>${MONTHS_SHORT[r.m]} ${r.y} <span class="src">${r.source}</span></td>
          <td class="num">${!r.hasManual&&r.t.workMin>0?fmtHdec(r.t.workMin):"–"}</td>
          <td class="num">${!r.hasManual&&r.t.obPay>0?fmtKr(r.t.obPay):"–"}</td>
          <td class="num">${!r.hasManual&&r.t.bonusPay>0?fmtKr(r.t.bonusPay):"–"}</td>
          <td class="num">${r.exMoms>0?fmtKr(r.exMoms):"–"}</td>
          <td class="num">${r.exMoms>0?fmtKr(r.inklMoms):"–"}</td></tr>`)}</tbody>
        <tfoot><tr>
          <td>Totalt period</td>
          <td class="num">${ptot.workMin>0?fmtHdec(ptot.workMin):"–"}</td>
          <td class="num">${ptot.obPay>0?fmtKr(ptot.obPay):"–"}</td>
          <td class="num">${ptot.bonusPay>0?fmtKr(ptot.bonusPay):"–"}</td>
          <td class="num accent">${fmtKr(ptot.exMoms)}</td>
          <td class="num">${fmtKr(ptot.inklMoms)}</td></tr></tfoot>
      </table></div>`}
    </div>`);
  root.querySelectorAll("[data-w]").forEach(i => i.style.width = i.dataset.w + "%");
  document.getElementById("hprev").onclick = () => { S.histYear--; render(); };
  document.getElementById("hnext").onclick = () => { S.histYear++; render(); };
  root.querySelectorAll("[data-hman]").forEach(inp => inp.onchange = () => {
    const key = inp.dataset.hman;
    S.history[key] = {...(S.history[key]||{}), manual: inp.value};
    saveHistory(key); render();
  });
  document.getElementById("pfrom").onchange = e => { S.periodFrom = e.target.value; render(); };
  document.getElementById("pto").onchange = e => { S.periodTo = e.target.value; render(); };
  document.getElementById("pprint").onclick = () => {
    document.body.classList.add("print-period");
    setTimeout(() => { window.print(); setTimeout(()=>document.body.classList.remove("print-period"),300); }, 60);
  };
}

// ---------- Statistik ----------
function renderStatistik(root){
  const all = [];
  for(const [k,v] of Object.entries(S.entries)){
    const c = calcDay(v, S.settings, k);
    if(c.workMin<=0) continue;
    const [Y,M,D] = k.split("-").map(Number);
    all.push({key:k,Y,M,D,dow:new Date(Y,M-1,D).getDay(),calc:c});
  }
  const allTime = all.reduce((t,r)=>({workMin:t.workMin+r.calc.workMin,total:t.total+r.calc.total,days:t.days+1}),{workMin:0,total:0,days:0});

  const sum = calcs => calcs.reduce((t,c)=>({workMin:t.workMin+c.workMin,basePay:t.basePay+c.basePay,obPay:t.obPay+c.obPay,bonusPay:t.bonusPay+c.bonusPay,total:t.total+c.total}),{workMin:0,basePay:0,obPay:0,bonusPay:0,total:0});
  let rows = [];
  if(S.statMode==="dag"){
    rows = all.filter(r=>r.Y===S.statYear).sort((a,b)=>b.key.localeCompare(a.key))
      .map(r=>({label:`${WDAYS_FULL[r.dow].slice(0,3)} ${r.D}/${r.M}`, sub:"", ...sum([r.calc])}));
  } else if(S.statMode==="vecka"){
    const g = {};
    for(const r of all){
      const {week,isoYear} = isoWeek(r.Y,r.M,r.D);
      if(isoYear!==S.statYear) continue;
      const gk = `${isoYear}-v${pad(week)}`;
      (g[gk]=g[gk]||{label:`v. ${week}`,sub:`${isoYear}`,calcs:[]}).calcs.push(r.calc);
    }
    rows = Object.entries(g).sort((a,b)=>b[0].localeCompare(a[0])).map(([,v])=>({label:v.label,sub:v.sub,...sum(v.calcs)}));
  } else {
    const g = {};
    for(const r of all){
      if(r.Y!==S.statYear) continue;
      const gk = `${r.Y}-${pad(r.M)}`;
      (g[gk]=g[gk]||{label:MONTHS[r.M-1],sub:`${r.Y}`,calcs:[]}).calcs.push(r.calc);
    }
    rows = Object.entries(g).sort((a,b)=>b[0].localeCompare(a[0])).map(([,v])=>({label:v.label,sub:v.sub,...sum(v.calcs)}));
  }

  root.replaceChildren(html`
    <div class="monthbar">
      <button class="nav" id="sprev">‹</button>
      <div class="monthname">${S.statYear}</div>
      <button class="nav" id="snext">›</button>
    </div>
    <div class="card">
      <div class="statbig">
        <div><div class="v mono">${fmtKrH(allTime.total,allTime.workMin)}</div><div class="l">Snitt effektiv timlön (all tid)</div></div>
        <div><div class="v mono">${fmtHdec(allTime.workMin)} h</div><div class="l">Totalt arbetade timmar</div></div>
        <div><div class="v mono">${fmtKr(allTime.total)}</div><div class="l">Totalt intjänat (lön+OB+bonus)</div></div>
      </div>
    </div>
    <div class="card">
      <div class="uhead">
        <h3 class="flush">Effektiv timlön · ${S.statYear}</h3>
        <div class="seg">
          ${[["dag","Dag"],["vecka","Vecka"],["manad","Månad"]].map(([id,l])=>html`<button class="${S.statMode===id?"on":""}" data-seg="${id}">${l}</button>`)}
        </div>
      </div>
      ${rows.length===0 ? html`<p class="hint">Inga pass registrerade ${S.statYear}.</p>` : html`
      <div class="scroll"><table class="t mono">
        <thead><tr><th>${S.statMode==="dag"?"Dag":S.statMode==="vecka"?"Vecka":"Månad"}</th><th class="num">Timmar</th><th class="num">Lön</th><th class="num">OB</th><th class="num">Bonus</th><th class="num">Totalt</th><th class="num">Effektiv timlön</th></tr></thead>
        <tbody>${rows.map(r=>html`<tr>
          <td>${r.label} <span class="src">${r.sub}</span></td>
          <td class="num">${fmtHdec(r.workMin)}</td>
          <td class="num">${fmtKr(r.basePay)}</td>
          <td class="num">${r.obPay>0?fmtKr(r.obPay):"–"}</td>
          <td class="num">${r.bonusPay>0?fmtKr(r.bonusPay):"–"}</td>
          <td class="num">${fmtKr(r.total)}</td>
          <td class="num accent strong">${fmtKrH(r.total,r.workMin)}</td></tr>`)}</tbody>
      </table></div>`}
      <p class="hint">Effektiv timlön = (grundlön + OB + bonus) ÷ arbetade timmar.</p>
    </div>`);
  document.getElementById("sprev").onclick = () => { S.statYear--; render(); };
  document.getElementById("snext").onclick = () => { S.statYear++; render(); };
  root.querySelectorAll("[data-seg]").forEach(b => b.onclick = () => { S.statMode = b.dataset.seg; render(); });
}

// ---------- Inställningar ----------
function renderInstallningar(root){
  const st = S.settings;
  root.replaceChildren(html`
    <div class="card">
      <h3>Lön & OB</h3>
      <div class="row">
        <div class="field"><label>Timlön (kr/h)</label><input type="number" min="0" id="s-timlon" value="${st.timlon}"></div>
        <div class="field"><label>OB-tillägg (kr/h)</label><input type="number" min="0" id="s-ob" value="${st.obTillagg}"></div>
      </div>
      <div class="mt14">
        <label class="sublabel">OB-tider per dag (start / slut)</label>
        ${[["vardag","Vardagar (mån–fre)"],["lordag","Lördagar"],["sondag","Söndagar"]].map(([key,label])=>html`
          <div class="obrow"><span class="lbl">${label}</span>
            <input type="time" data-obs="${key}" value="${st.obSchema[key]?.start||""}">
            <input type="time" data-obe="${key}" value="${st.obSchema[key]?.end||""}">
          </div>`)}
        <p class="hint">OB räknas bara inom intervallet, och bara om "Räkna OB" är ikryssat på passet. Sluttid 00:00 = midnatt. Pass över midnatt delas upp per dag. Rast dras i första hand från tid utan OB.</p>
      </div>
    </div>
    <div class="card">
      <h3>Bonusbelopp (kr/st)</h3>
      ${BONUS_DEFS.map(b=>html`<div class="bonusrow"><span class="bname">${b.label}</span>
        <input type="number" min="0" class="bonusin" data-bonus="${b.id}" value="${st.bonus[b.id]}"></div>`)}
    </div>
    <div class="card">
      <h3>Fakturaberäkning</h3>
      <div class="row">
        <div class="field"><label>Semesterersättning (%)</label><input type="number" min="0" step="0.1" id="s-sem" value="${st.semester}"></div>
        <div class="field"><label>Arbetsgivaravgift (faktor)</label><input type="number" min="1" step="0.0001" id="s-aga" value="${st.aga}"></div>
        <div class="field"><label>Moms (%)</label><input type="number" min="0" step="1" id="s-moms" value="${st.moms}"></div>
      </div>
    </div>
    <div class="card">
      <h3>Data</h3>
      <div class="row">
        <button class="btn2" id="export">Exportera data (JSON)</button>
        <button class="btn2" id="import">Importera data (JSON)</button>
      </div>
      <input type="file" id="importfile" accept=".json" hidden>
      <p class="hint">Exporten innehåller alla pass, historik och inställningar — spara som backup. Import skriver över befintlig data. Databasen ligger lokalt på din dator.</p>
    </div>`);

  const set = (patch) => { Object.assign(S.settings, patch); saveSettings(); render(); };
  document.getElementById("s-timlon").onchange = e => set({timlon:e.target.value});
  document.getElementById("s-ob").onchange = e => set({obTillagg:e.target.value});
  document.getElementById("s-sem").onchange = e => set({semester:e.target.value});
  document.getElementById("s-aga").onchange = e => set({aga:e.target.value});
  document.getElementById("s-moms").onchange = e => set({moms:e.target.value});
  root.querySelectorAll("[data-obs]").forEach(i => i.onchange = () => {
    S.settings.obSchema[i.dataset.obs] = {...S.settings.obSchema[i.dataset.obs], start:i.value};
    saveSettings(); render();
  });
  root.querySelectorAll("[data-obe]").forEach(i => i.onchange = () => {
    S.settings.obSchema[i.dataset.obe] = {...S.settings.obSchema[i.dataset.obe], end:i.value};
    saveSettings(); render();
  });
  root.querySelectorAll("[data-bonus]").forEach(i => i.onchange = () => {
    S.settings.bonus[i.dataset.bonus] = i.value;
    saveSettings(); render();
  });

  document.getElementById("export").onclick = () => {
    const blob = new Blob([JSON.stringify({entries:S.entries,history:S.history,settings:S.settings},null,2)],{type:"application/json"});
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `timebilling-backup-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
  };
  document.getElementById("import").onclick = () => document.getElementById("importfile").click();
  document.getElementById("importfile").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if(!file) return;
    try{
      const d = await readImport(file, BONUS_DEFS.map(b=>b.id));
      if(!confirm("Importen skriver över all befintlig data. Fortsätt?")) return;
      const next = {entries:d.entries, history:d.history, settings:d.settings ? withDefaults(d.settings) : S.settings};
      await invoke("import_all", {data: JSON.stringify(next)});
      Object.assign(S, next);
      S.savedAt = new Date(); render();
    }catch(err){ alert("Kunde inte importera: " + (err.message || err)); }
  };
}

// ---------- Start ----------
render();
(async () => {
  try{ await loadAll(); }catch(e){ console.error(e); banner("Kunde inte läsa databasen: " + e); }
  render();
})();
