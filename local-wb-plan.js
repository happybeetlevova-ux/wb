(function () {
'use strict';
const KEY='master3d_wb_local_plan_v1';
const SCHEMA='master3d-local-wb-plan/v1';
const MAX_AGE=86400000;
const MAX_ROWS=5000;
const validSku=sku=>typeof sku==='string'&&/^[1-9]\d{3,15}$/.test(sku);
const nonnegative=n=>Number.isFinite(n)&&n>=0;
const positive=n=>Number.isFinite(n)&&n>0;
const finite=n=>Number.isFinite(n);
const fields={cost:nonnegative,price:positive,profit:finite,perHour:finite,margin:finite,
  planLog:nonnegative,beforeAds:finite,hoursPerUnit:positive};
const keys=['sku',...Object.keys(fields)];
const select=(value,check)=>check(value)?value:null;
const date=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'
});
function build(state,calc){
  const products=state.products.filter(p=>p.wb&&!p.wb.off&&validSku(String(p.sku??'').trim()));
  const counts=new Map();
  for(const p of products){
    const sku=String(p.sku).trim();
    counts.set(sku,(counts.get(sku)||0)+1);
  }
  const materialIds=new Set(state.plastics.map(m=>m.id));
  const partIds=new Set(state.parts.map(m=>m.id));
  const rows=[];
  for(const p of products){
    const sku=String(p.sku).trim();
    if(counts.get(sku)!==1)continue;
    const result=calc(p), w=result.w;
    const complete=p.rec.pl.every(r=>!(r.q>0)||materialIds.has(r.id))&&
      p.rec.pt.every(r=>!(r.q>0)||partIds.has(r.id))&&
      !result.c.lines.some(line=>line.miss);
    const cost=complete?select(result.c.total,nonnegative):null;
    rows.push({sku,cost,price:select(w?.G,positive),profit:cost===null?null:select(w?.Q,finite),
      perHour:cost===null?null:select(w?.perH,finite),margin:cost===null?null:select(w?.margin,finite),
      planLog:select(w?.L,nonnegative),beforeAds:cost===null?null:select(w?.Q+w?.ads,finite),
      hoursPerUnit:result.hasPrintData?select(p.h,positive):null});
  }
  return rows.sort((a,b)=>a.sku.localeCompare(b.sku));
}
function read(storage,now=Date.now()){
  try{
    const raw=storage.getItem(KEY);
    if(!raw)return {error:'Откройте «Мастерскую» в этом профиле браузера'};
    if(raw.length>1500000)throw Error();
    const p=JSON.parse(raw);
    if(p?.schema!==SCHEMA||p.currency!=='RUB'||Object.keys(p).length!==4||!Number.isSafeInteger(p.at)||
      p.at<1||p.at>now||!Array.isArray(p.rows)||p.rows.length>MAX_ROWS)throw Error();
    const seen=new Set();
    for(const row of p.rows){
      if(!row||Object.keys(row).length!==keys.length||keys.some(k=>!Object.hasOwn(row,k))||
        !validSku(row.sku)||seen.has(row.sku)||
        Object.entries(fields).some(([k,check])=>row[k]!==null&&!check(row[k])))throw Error();
      seen.add(row.sku);
    }
    if(now-p.at>=MAX_AGE)return {...p,error:'Локальный расчёт старше 24 часов. Откройте «Мастерскую»'};
    return p;
  }catch(_){return {error:'Локальный план «Мастерской» недоступен или повреждён'};}
}
function publish(storage,state,calc,force=false,now=Date.now()){
  try{
    const rows=build(state,calc);
    if(rows.length>MAX_ROWS)throw Error();
    const previous=read(storage,now);
    if(!force&&previous.rows&&JSON.stringify(previous.rows)===JSON.stringify(rows))return;
    storage.setItem(KEY,JSON.stringify({schema:SCHEMA,currency:'RUB',at:now,rows}));
  }catch(_){invalidate(storage);}
}
function invalidate(storage){
  try{storage.removeItem(KEY)}catch(_){}
}
function forRisks(packet){
  if(packet.error)return {error:packet.error};
  return {schema:'workshop-economy/v1',rows:packet.rows.map(row=>({...row,asOf:date.format(packet.at),
    basis:'seller-after-discount-rub',coverage:row.cost===null?'partial':'complete',localCalculation:true}))};
}
const api={KEY,MAX_AGE,build,read,publish,invalidate,forRisks};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else window.LocalWbPlan=api;
})();
