// Mallrendering och importvalidering för app.js.

// ---------- Säker mallrendering ----------
// Endast mallens fasta textdelar tolkas som HTML. Insatta värden läggs in efteråt
// som textnoder eller attributvärden, så data (även importerad) blir aldrig markup.
function html(strings, ...values){
  let markup = strings[0];
  values.forEach((_, i) => {
    const inTag = markup.lastIndexOf("<") > markup.lastIndexOf(">");
    markup += (inTag ? `__v${i}__` : `<!--v${i}-->`) + strings[i+1];
  });
  const template = document.createElement("template");
  template.innerHTML = markup; // enbart fasta mallsträngar och platshållare

  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT);
  const nodes = [];
  while(walker.nextNode()) nodes.push(walker.currentNode);
  for(const node of nodes){
    if(node.nodeType === Node.COMMENT_NODE){
      const match = node.data.match(/^v(\d+)$/);
      if(match) node.replaceWith(...toNodes(values[match[1]]));
      continue;
    }
    for(const attr of [...node.attributes]){
      if(attr.value.includes("__v")) node.setAttribute(attr.name, attr.value.replace(/__v(\d+)__/g, (_, i) => values[i]));
    }
  }
  return template.content;
}
function toNodes(value){
  if(Array.isArray(value)) return value.flatMap(toNodes);
  if(value instanceof Node) return [value];
  if(value === null || value === undefined || value === false || value === "") return [];
  return [document.createTextNode(String(value))];
}

// ---------- Validering av importfil ----------
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function reject(path, reason){ throw new Error(`${path}: ${reason}`); }
const isPlainObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

// Varje kontroll tar (värde, sökväg) och returnerar värdet eller kastar ett fel.
const checkBool = (v, path) => typeof v === "boolean" ? v : reject(path, "måste vara true eller false");
const checkText = max => (v, path) =>
  typeof v === "string" && v.length <= max ? v : reject(path, `måste vara text med högst ${max} tecken`);
// Appen sparar tal både som tal och som text från inmatningsfält. Tom text betyder "inte ifyllt".
const checkNumber = (v, path) => {
  if(v === "") return v;
  const isNumeric = typeof v === "number" || (typeof v === "string" && /^-?(\d+|\d*\.\d+)([eE][-+]?\d+)?$/.test(v));
  return isNumeric && Math.abs(Number(v)) <= 1e9 ? v : reject(path, "måste vara ett tal");
};
const checkTime = (v, path) =>
  v === "" || (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) ? v : reject(path, "måste vara en tid (HH:MM)");

// Objekt med kända fält. Okända fält avvisas.
const checkShape = shape => (v, path) => {
  if(!isPlainObject(v)) reject(path, "måste vara ett objekt");
  const out = {};
  for(const key of Object.keys(v)){
    if(!Object.hasOwn(shape, key)) reject(path, `okänt fält "${key.slice(0, 40)}"`);
    out[key] = shape[key](v[key], `${path}.${key}`);
  }
  return out;
};
// Objekt där nycklarna är datum eller månader.
const checkRecord = (isKey, check) => (v, path) => {
  if(!isPlainObject(v)) reject(path, "måste vara ett objekt");
  const out = {};
  for(const key of Object.keys(v)){
    if(!isKey(key)) reject(path, `ogiltig nyckel "${key.slice(0, 40)}"`);
    out[key] = check(v[key], `${path}.${key}`);
  }
  return out;
};
const isDateKey = key => {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const date = new Date(`${key}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(key);
};
const isMonthKey = key => /^\d{4}-(0[1-9]|1[0-2])$/.test(key);

// Tolkar och validerar en exportfil. Returnerar en ny kopia med enbart kända fält.
function parseImport(text, bonusIds){
  let raw;
  try{ raw = JSON.parse(text); }catch(e){ throw new Error("filen är inte giltig JSON"); }

  const bonusCounts = checkShape(Object.fromEntries(bonusIds.map(id => [id, checkNumber])));
  const window_ = checkShape({ start:checkTime, end:checkTime });
  const line = checkText(500), block = checkText(5000);
  const check = checkShape({
    entries: checkRecord(isDateKey, checkShape({
      start:checkTime, end:checkTime, rast:checkNumber, obOn:checkBool, obFull:checkBool, bonuses:bonusCounts,
    })),
    history: checkRecord(isMonthKey, checkShape({ manual:checkNumber })),
    settings: checkShape({
      timlon:checkNumber, obTillagg:checkNumber, semester:checkNumber, aga:checkNumber, moms:checkNumber,
      obSchema: checkShape({ vardag:window_, lordag:window_, sondag:window_ }),
      bonus: bonusCounts,
      faktura: checkShape({
        nr:line, datum:line, forfall:line, avsandare:block, mottagare:block, beskrivning:line,
        enhet:line, pris:checkNumber, fskatt:line, foretag:block, betalning:block,
      }),
    }),
  });

  const data = check(raw, "fil");
  if(!data.entries || !data.history) reject("fil", "entries och history måste finnas");
  return data;
}

async function readImport(file, bonusIds){
  if(file.size > MAX_IMPORT_BYTES) throw new Error("filen är större än 5 MB");
  return parseImport(await file.text(), bonusIds);
}
