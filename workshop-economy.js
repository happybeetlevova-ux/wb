(function () {
'use strict';
const DAY = 86400000;
const validSku=sku=>typeof sku==='string'&&/^[1-9]\d{3,15}$/.test(sku);
const STALE=86400000;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?Date.parse(value+'T00:00:00Z'):NaN;
function current(report,from,to,now=Date.now()){
  if(!report)return {reason:'Отчёт ещё не загружен'};
  if(report.from!==from||report.to!==to)return {reason:'Сохранён отчёт за другой период. Обновите выбранный период'};
  if(report.ok!==true||!Array.isArray(report.items)||!Number.isFinite(date(from))||!Number.isFinite(date(to))||date(to)<date(from))
    return {reason:'В отчёте WB нет списка товаров или корректных дат'};
  if(report.currency!==undefined&&report.currency!=='RUB')
    return {reason:'Валюта отчёта WB не поддерживается'};
  if(!Number.isSafeInteger(report.at)||report.at<1||report.at>now)
    return {reason:'Нет подтверждённого времени загрузки отчёта WB'};
  if(now-report.at>=STALE)return {reason:'Сохранённый отчёт WB загружен больше 24 часов назад'};
  return {report};
}
const observed=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const observedCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function legacyRow(item,status,receivedAt) {
  const fbo=observedCount(item.fbo), fbs=observedCount(item.fbs);
  const stock=Date.parse(status.stockAt);
  const fresh=value=>{
    const time=Date.parse(value);
    return Number.isFinite(time)&&time<=receivedAt&&receivedAt-time<STALE;
  };
  return {sku:String(item.nm),legacy:{
    salesReady:!status.errStat&&fresh(status.statAt),
    costsReady:!status.errFin&&fresh(status.finAt)&&!status.errAds&&fresh(status.adsAt),
    netQ:observedCount(item.netQ),cost:observed(item.cost),adSum:observed(item.adSum),
    log:observed(item.log),profit:observed(item.profit),
    deliveries:observedCount(item.dlv),refusals:observedCount(item.back),
    stock:!status.errStock&&Number.isFinite(stock)&&fbo!==null&&fbs!==null&&fbo+fbs>0?fbo+fbs:null}};
}
function source(result,economy,from,to,currentItems) {
  const {report,reason}=result;
  const days=(date(to)-date(from))/DAY+1;
  const legacy=!!report&&report.currency===undefined;
  const items=report?.items||[];
  const plans = new Map((economy?.rows || []).map(row=>[row.sku,row]));
  const catalog = new Map();
  for (const item of [...currentItems,...items]) {
    const sku = String(item?.nm ?? '');
    if (validSku(sku)) catalog.set(sku,{sku,title:item.title || sku,art:typeof item.art==='string'?item.art:'',channel:'wb',
      printing:(plans.get(sku)?.hoursPerUnit ?? 0)>0});
  }
  return {schema:'wb-risk-report/v1',catalog:[...catalog.values()],economy,days,reportReason:reason,
    periods:report ? [{days,from,to,kind:'finance',currency:legacy?null:report.currency,legacy,receivedAt:report.at,
      financeThrough:report.status?.finLast,deliveryThrough:report.status?.deliveryThrough,
      rows:items.filter(item=>item&&validSku(String(item.nm))).map(item=>legacy?legacyRow(item,report.status||{},report.at):
        {...item,sku:String(item.nm),financeThrough:item.financeComplete===true?to:report.status?.finLast,
          log:item.financeComplete===true?item.financeLog:null,
          logComparable:item.financeComplete===true && Number.isFinite(item.financeLog)})}] : []};
}
const api = {current,source};
if (typeof module!=='undefined' && module.exports) module.exports=api; else window.WorkshopEconomy=api;
})();
