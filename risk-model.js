(function(){
'use strict';
const DAY=86400000;
const STATUS={green:'Цель достигнута',yellow:'Требует внимания',red:'Риск',gray:'Нет оценки'};
const FIELDS={
  profitTarget:{label:'Цель прибыли на продажу, ₽',min:0,positive:true},
  weekTarget:{label:'Цель за неделю, ₽',min:0,positive:true},
  weekDrop:{label:'Допустимое снижение за неделю, %',min:0,max:100,scale:100},
  buyTarget:{label:'Целевой выкуп, %',min:0,max:100,scale:100},
  buyFloor:{label:'Минимальный выкуп, %',min:0,max:100,scale:100},
  logTolerance:{label:'Допустимое превышение логистики, %',min:0,max:100,scale:100},
  leadDays:{label:'Срок пополнения, дней',min:0,max:365,optional:true},
  stockBuffer:{label:'Дополнительный запас, дней',min:0,max:365},
  hourTarget:{label:'Цель прибыли за час, ₽',min:0,positive:true}
};
const DEFAULTS={profitTarget:100,weekTarget:1000,weekDrop:.15,buyTarget:.8,buyFloor:.65,logTolerance:.15,stockBuffer:3,hourTarget:70};
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const nonneg=n=>finite(n)&&n>=0;
const rate=n=>nonneg(n)&&n<=1;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const sku=v=>String(v??'').trim();
const validSku=v=>/^[1-9]\d{3,15}$/.test(sku(v));
const date=v=>{
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return NaN;
  const t=Date.parse(v+'T00:00:00Z');
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===v?t/DAY:NaN;
};
const iso=n=>new Date(n*DAY).toISOString().slice(0,10);
const onDay=(v,t)=>date(v)===t;
const result=(key,name,color,reason,action,formula,extra={})=>({key,name,color,label:STATUS[color],reason,action,formula,...extra});
const metas={
  drr:['ДРР реализации','проверить расходы кампаний','Реклама ÷ финансовая реализация за тот же период'],
  unit:['Прибыль на продажу','проверить цену и состав расходов','Прибыль периода ÷ (финансовые продажи − возвраты)'],
  week:['Недельная прибыль','разобрать изменение объёма и маржи','Суммы прибыли за две соседние полные недели, понедельник–воскресенье'],
  buy:['Выкуп','проверить причины отказов','(Доставки − отказы) ÷ доставки одной выборки'],
  log:['Логистика','проверить тариф и упаковку','Фактические расходы ÷ финансовые продажи до возвратов. План = база ÷ плановый выкуп'],
  stock:['Запас в днях','проверить остаток и очередь пополнения','Доступный остаток ÷ средний подтверждённый спрос в день'],
  hour:['Прибыль на час принтера','проверить длительность печати и прибыль на продажу','Прибыль на продажу ÷ время печати одной годной штуки']
};
function indicator(key,color,reason,extra){
  const [name,action,formula]=metas[key];
  return result(key,name,color,reason,color==='green'?'Продолжать наблюдение':action,formula,extra);
}
function gray(key,reason,extra){return indicator(key,'gray',reason,extra)}
function thresholds(entries){
  const p={...DEFAULTS};
  for(const [key,field] of Object.entries(FIELDS)){
    if(!Object.hasOwn(entries,key))continue;
    const raw=entries[key];
    if(field.optional&&raw==='')continue;
    const n=typeof raw==='number'?raw:typeof raw==='string'&&raw.trim()!==''?Number(raw):NaN;
    if(!finite(n)||n<field.min||(field.positive&&n===0)||(field.max!=null&&n>field.max)){
      return {error:'Проверьте поле «'+field.label+'»'};
    }
    p[key]=n/(field.scale||1);
  }
  if(p.buyFloor>p.buyTarget)return {error:'Минимальный выкуп должен быть не выше целевого'};
  return {values:p};
}
function ageReason(value,today,freshDays=7){
  const day=date(value);
  if(!finite(day))return 'Нет подтверждённой даты источника';
  if(day>today)return 'Дата источника позже даты проверки';
  return today-day>freshDays?'Данные источника старше '+freshDays+' дней':'';
}
function periodOf(snapshot,days,today){
  const from=date(snapshot?.from),to=date(snapshot?.to);
  if(!Number.isSafeInteger(days)||days<1||snapshot?.days!==days||to-from+1!==days||to>today||
    !['finance','fbs'].includes(snapshot.kind)||(snapshot.currency!=='RUB'&&!(snapshot.kind==='finance'&&snapshot.legacy===true&&snapshot.currency===null))||!Array.isArray(snapshot.rows))return null;
  return {...snapshot,fromDay:from,toDay:to,today};
}
function phase(rows,key){
  const indexed=new Map(),duplicates=new Set();
  for(const row of rows||[]){
    const id=sku(row?.[key]);if(!validSku(id))continue;
    if(indexed.has(id))duplicates.add(id);else indexed.set(id,row);
  }
  return {indexed,duplicates};
}
function financeReason(row,period,today){
  if(period.kind==='fbs')return '60 дней FBS содержит операционные данные';
  const dateIssue=ageReason(row.financeThrough??period.financeThrough,today);
  if(dateIssue)return dateIssue;
  if(row.financeComplete!==true||date(row.financeThrough??period.financeThrough)<period.toDay)return 'Финансовый период покрыт не полностью';
  return '';
}
function adsReason(row,period){
  const through=date(row.adsCoveredThrough);
  return row.adsComplete===true&&through>=period.toDay&&through<=period.today&&nonneg(row.adSum)?'':'Расходы на рекламу за весь период не подтверждены';
}
function profitReason(row,period){
  if(!finite(row.profit)||row.profitComplete!==true||row.historicalCostComplete!==true)return 'Нет подтверждённой прибыли и себестоимости за период';
  return adsReason(row,period);
}
function gradeProfit(value,target){
  return value<=0?'red':value>=target?'green':'yellow';
}
function economics(row,today){
  if(!row)return {error:'В снимке Мастерской нет экономики по артикулу'};
  const issue=ageReason(row.asOf,today);
  return issue?{error:issue}:row.coverage==='complete'?{row}:{error:'Снимок экономики покрыт не полностью'};
}
function plan(row){
  if(row.localCalculation===true)return {planLog:nonneg(row.planLog)?row.planLog:null,
    beforeAds:finite(row.beforeAds)?row.beforeAds:null};
  const planLog=nonneg(row.baseLog)&&rate(row.buy)&&row.buy>0?row.baseLog/row.buy:null;
  const a=row.acceptance;
  const acceptance=nonneg(a?.amount)?(a.unit==='sale'?a.amount:a.unit==='accepted'&&row.buy>0?a.amount/row.buy:null):null;
  if(!(row.price>0&&finite(row.price))||!nonneg(row.cost)||![row.commissionRate,row.acqRate,row.taxRate].every(rate)||
    !nonneg(row.otherPerSale)||planLog==null||acceptance==null)return {planLog};
  const beforeAds=row.price*(1-row.commissionRate-row.acqRate-row.taxRate)-row.cost-planLog-acceptance-row.otherPerSale;
  return {planLog,beforeAds};
}
function buyRisk(row,period,today,p){
  const reason=ageReason(row.deliveryThrough??period.deliveryThrough,today);
  if(reason)return gray('buy',reason);
  if(row.deliveryComplete!==true||date(row.deliveryThrough??period.deliveryThrough)<period.toDay||
    row.deliveryComparable!==true||!count(row.dlv)||!count(row.back)||row.back>row.dlv)
    return gray('buy','Доставки и отказы не подтверждены как одна полная выборка');
  if(row.dlv<10)return gray('buy',row.dlv<5?'Меньше 5 доставок':'5–9 доставок, малая выборка',{meta:row.dlv+' доставок'});
  const value=(row.dlv-row.back)/row.dlv;
  return indicator('buy',value>=p.buyTarget?'green':value>=p.buyFloor?'yellow':'red',
    'Цель '+percent(p.buyTarget)+', минимум '+percent(p.buyFloor),{value,unit:'percent',meta:row.dlv+' доставок, '+row.back+' отказов'});
}
function drrRisk(row,period,financial,econ,calculation,p){
  if(financial||adsReason(row,period))return gray('drr',financial||adsReason(row,period));
  if(!finite(row.revenue)||row.revenue<=0)return gray('drr','Финансовая реализация должна быть больше нуля');
  const value=row.adSum/row.revenue,extra={value,unit:'percent'};
  if(econ.error||calculation.beforeAds==null)return gray('drr',econ.error||'Неполная плановая экономика SKU',extra);
  if(row.drrComparable!==true||!row.basis||row.basis!==econ.row.basis)return gray('drr','Базы факта и плановой экономики несопоставимы',extra);
  const limit=calculation.beforeAds/econ.row.price;
  const target=(calculation.beforeAds-p.profitTarget)/econ.row.price;
  const color=value>=limit-1e-12?'red':target>=0&&value<=target+1e-12?'green':'yellow';
  return indicator('drr',color,limit<0?'Убыток даже без рекламы':
    (target<0?'Целевая прибыль недостижима даже без рекламы':'Цель до '+percent(target))+' · безубыточность '+percent(limit),
    {...extra,target,limit});
}
function unitRisk(row,period,financial,p){
  if(financial||profitReason(row,period))return gray('unit',financial||profitReason(row,period));
  const n=count(row.finSaleQ)&&count(row.finRetQ)?row.finSaleQ-row.finRetQ:NaN;
  if(!(n>0))return gray('unit','Нет положительного количества чистых реализаций',{meta:'Прибыль периода '+money(row.profit)});
  const value=row.profit/n;
  return indicator('unit',gradeProfit(value,p.profitTarget),'Цель '+money(p.profitTarget),
    {value,unit:'money',meta:row.finSaleQ+' продаж, '+row.finRetQ+' возвратов'});
}
function weekRisk(row,period,financial,p){
  if(financial)return gray('week',financial);
  const offset=new Date(period.toDay*DAY).getUTCDay(),end=period.toDay-offset,start=end-13;
  if(start<period.fromDay)return gray('week','Период не содержит две полные соседние недели');
  const checks=Array.isArray(row.weeks)?row.weeks.filter(w=>onDay(w?.to,end)||onDay(w?.to,end-7)):[];
  const a=checks.find(w=>onDay(w.to,end)),b=checks.find(w=>onDay(w.to,end-7));
  const valid=(w,endDay)=>w&&onDay(w.from,endDay-6)&&w.financeComplete===true&&
    !profitReason(w,{toDay:endDay,today:period.today});
  if(checks.length!==2||!valid(a,end)||!valid(b,end-7))return gray('week','Обе недели должны иметь полные данные о прибыли');
  const value=a.profit,drop=b.profit>0?Math.max(0,1-value/b.profit):null;
  const color=value<=0?'red':value>=p.weekTarget&&(drop==null||drop<=p.weekDrop)?'green':'yellow';
  return indicator('week',color,'Цель '+money(p.weekTarget)+(drop!=null?', допустимое снижение '+percent(p.weekDrop):''),
    {value,unit:'money',meta:iso(end-6)+' — '+iso(end)+' · прошлая неделя '+money(b.profit)});
}
function logRisk(row,financial,econ,calculation,p){
  if(financial||!count(row.finSaleQ)||row.finSaleQ===0||!nonneg(row.log)||row.logComparable!==true)
    return gray('log',financial||'Нет сопоставимой логистики или положительного числа финансовых продаж');
  const value=row.log/row.finSaleQ,extra={value,unit:'money',meta:row.finSaleQ+' финансовых продаж'};
  if(econ.error||calculation.planLog==null)return gray('log',econ.error||'Плановый выкуп или база логистики недоступны',extra);
  const limit=calculation.planLog*(1+p.logTolerance);
  return indicator('log',value<=calculation.planLog?'green':value<=limit?'yellow':'red',
    'План '+money(calculation.planLog)+' за продажу, допуск '+percent(p.logTolerance),extra);
}
function stockRisk(row,period,today,econ,p){
  const s=row.stock;
  const age=s?ageReason(s.asOf,today):'Нет сведений по остатку';
  if(age)return gray('stock',age);
  if(s.complete!==true||!nonneg(s.available)||!finite(s.dailyDemand)||s.dailyDemand<=0||
    !onDay(s.demandFrom,period.fromDay)||!onDay(s.demandTo,period.toDay))
    return gray('stock','Нет подтверждённого остатка и спроса за выбранный период');
  const value=s.available/s.dailyDemand,extra={value,unit:'days'};
  const lead=p.leadDays??econ.row?.leadDays;
  if(!nonneg(lead))return gray('stock','Срок пополнения неизвестен',extra);
  return indicator('stock',value===0||value<lead?'red':value<lead+p.stockBuffer?'yellow':'green',
    'Пополнение '+lead+' дн., дополнительный запас '+p.stockBuffer+' дн.',extra);
}
function hourRisk(product,econ,unit,p){
  if(product.printing!==true)return gray('hour','Изделие без печати',{applicable:false});
  if(econ.error)return gray('hour',econ.error);
  const e=econ.row;
  const h=e.batchHours!=null||e.batchGood!=null?
    (e.batchHours>0&&finite(e.batchHours)&&count(e.batchGood)&&e.batchGood>0?e.batchHours/e.batchGood:NaN):e.hoursPerUnit;
  if(!(finite(h)&&h>0))return gray('hour','Нет положительного времени печати годной штуки');
  if(unit.color==='gray')return gray('hour','Нет подтверждённой прибыли на продажу');
  const value=unit.value/h;
  return indicator('hour',gradeProfit(value,p.hourTarget),'Цель '+money(p.hourTarget),{value,unit:'money',meta:format(h)+' ч на годную штуку'});
}
function legacyIndicators(row,product,p,econ){
  const observations=row.legacy;
  const logistics=observations.log===null?'':'В отчёте за период '+money(observations.log);
  const profit=observations.profit===null?'':'Расчёт отчёта за период '+money(observations.profit);
  const stock=observations.stock===null?'':'На остатках по сводке '+format(observations.stock,0)+' шт.';
  const a=observations, dlv=a.deliveries, back=a.refusals;
  const buy=(!a.salesReady||!count(dlv)||dlv<10||!count(back)||back>dlv)
    ?gray('buy',!a.salesReady?'Нет свежей статистики доставок':count(dlv)&&dlv<10?'Меньше 10 доставок':'Некорректное число доставок или отказов')
    :indicator('buy',(dlv-back)/dlv>=p.buyTarget?'green':(dlv-back)/dlv>=p.buyFloor?'yellow':'red',
      'Цель '+percent(p.buyTarget)+', минимум '+percent(p.buyFloor),{preliminary:true,value:(dlv-back)/dlv,
        unit:'percent',meta:dlv+' доставок, '+back+' отказов по статистике WB. Полнота выборки не подтверждена'});
  const value=a.profit/a.netQ;
  const unit=a.salesReady&&a.costsReady&&a.netQ>0&&a.cost>0&&a.adSum>0&&finite(value)&&a.profit!==null
    ?indicator('unit',gradeProfit(value,p.profitTarget),'Цель '+money(p.profitTarget),{
      name:'Прибыль на единицу по сводке',preliminary:true,value,unit:'money',
      formula:'Расчётная прибыль WB ÷ чистое количество по сводке (netQ)',
      meta:a.netQ+' шт. по сводке. Использован текущий «Закуп» '+money(a.cost)+'. Полнота рекламы не подтверждена'})
    :gray('unit','Нужны свежие источники, положительное количество, закуп и зарегистрированный расход на рекламу',{meta:profit});
  const hour=hourRisk(product,econ,unit,p);
  return [
    gray('drr','Отчёт не подтверждает полноту расходов на рекламу за период'),
    unit,
    gray('week','Нет двух недель с подтверждённой прибылью'),
    buy,
    gray('log','Нет подтверждённого числа финансовых продаж до возвратов',{meta:logistics}),
    gray('stock','Нет подтверждённого спроса за выбранный период и срока пополнения',{meta:stock}),
    hour.color==='gray'?hour:{...hour,preliminary:true,formula:'Прибыль на единицу по сводке ÷ время печати годной штуки'}
  ];
}

function build(fixture,days,now,overrides=new Map()){
  const today=date(now);
  if(!finite(today)||fixture?.schema!=='wb-risk-report/v1'||!Array.isArray(fixture.catalog))return {rows:[],period:null};
  const snapshots=Array.isArray(fixture.periods)?fixture.periods.filter(x=>x?.days===days):[];
  const period=snapshots.length===1?periodOf(snapshots[0],days,today):null;
  const observations=phase(period?.rows,'sku');
  const bridge=fixture.economy?.schema==='workshop-economy/v1'&&Array.isArray(fixture.economy.rows)?fixture.economy.rows:[];
  const plans=phase(bridge,'sku'),catalog=phase(fixture.catalog.filter(x=>x?.channel==='wb'),'sku');
  const rows=fixture.catalog.filter(p=>p&&['wb','wholesale'].includes(p.channel)).map(p=>{
    const id=sku(p.sku),settings=overrides.get(id)||DEFAULTS;
    const status=p.channel!=='wb'?'Оптовая позиция вне WB':!validSku(id)?'Некорректный артикул WB':
      catalog.duplicates.has(id)||observations.duplicates.has(id)?'Артикул повторяется, сопоставление недоступно':
      !period?(fixture.reportReason||'Период отчёта не подтверждён'):period.sourceError?'Источник WB вернул ошибку':
      !observations.indexed.has(id)?'Нет строки SKU за выбранный период':'';
    const evaluation=key=>{
      const applicable=p.channel==='wb'&&(key!=='hour'||p.printing===true)&&(period?.kind!=='fbs'||key==='buy');
      return gray(key,!applicable&&key==='hour'&&p.channel==='wb'?'Изделие без печати':status,{applicable});
    };
    if(status)return {id,p,settings,indicators:Object.keys(metas).map(evaluation)};
    const row=observations.indexed.get(id);
    const financial=financeReason(row,period,today),buy=buyRisk(row,period,today,settings);
    if(period.kind==='fbs')return {id,p,settings,indicators:Object.keys(metas).map(key=>key==='buy'?buy:gray(key,financial,{applicable:false}))};
    const econ=plans.duplicates.has(id)?{error:'Несколько снимков экономики с тем же SKU'}:economics(plans.indexed.get(id),today);
    if(!econ.row && fixture.economy?.error)econ.error=fixture.economy.error;
    if(period.legacy)return {id,p,settings,indicators:legacyIndicators(row,p,settings,econ)};
    const calc=econ.row?plan(econ.row):{};
    const unit=unitRisk(row,period,financial,settings);
    return {id,p,settings,indicators:[drrRisk(row,period,financial,econ,calc,settings),unit,
      weekRisk(row,period,financial,settings),buy,logRisk(row,financial,econ,calc,settings),
      stockRisk(row,period,today,econ,settings),hourRisk(p,econ,unit,settings)]};
  });
  return {rows,period};
}
function summarize(rows,onlyProblems){
  const wb=rows.filter(row=>row.p.channel==='wb');
  const isProblem=r=>r.indicators.some(m=>m.applicable!==false&&['red','yellow'].includes(m.color));
  const needsData=r=>r.indicators.some(m=>m.applicable!==false&&m.color==='gray');
  return {wb:wb.length,wholesale:rows.length-wb.length,problems:wb.filter(isProblem).length,preliminary:wb.filter(r=>r.indicators.some(m=>m.preliminary)).length,unrated:wb.filter(needsData).length,
    visible:onlyProblems?wb.filter(r=>isProblem(r)||needsData(r)):rows};
}
const format=(v,d=2)=>Number(v).toLocaleString('ru-RU',{maximumFractionDigits:d});
const percent=v=>format(v*100)+'%';
const money=v=>format(v)+' ₽';
function forecast(row,today){
  const economy=economics(row,date(today));
  if(economy.error)return economy;
  const values=plan(row);
  if(!finite(values.beforeAds))return {error:'Неполная плановая экономика SKU'};
  return {cost:row.cost,planLog:values.planLog,beforeAds:values.beforeAds,breakEven:values.beforeAds/row.price,
    adsRate:rate(row.adsRate)?row.adsRate:null,
    profit:rate(row.adsRate)?values.beforeAds-row.adsRate*row.price:null};
}
const api={build,summarize,thresholds,forecast,FIELDS,DEFAULTS};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else window.WbRisk=api;
})();
