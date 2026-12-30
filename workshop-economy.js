(function () {
'use strict';
const DAY = 86400000;
const validSku=sku=>typeof sku==='string'&&/^[1-9]\d{3,15}$/.test(sku);
function range(days,today) {
  const to = Date.parse(today+'T00:00:00Z');
  return [new Date(to-(days-1)*DAY).toISOString().slice(0,10),today];
}
function isLegacyReport(report,configuredUrl) {
  let url;
  try {url=new URL(configuredUrl);} catch (_) {return false;}
  return report?.ok===true&&url.origin==='https://script.google.com'&&/^\/macros\/s\/[A-Za-z0-9_-]+\/exec\/?$/.test(url.pathname)&&
    !url.search&&!url.hash&&!url.username&&!url.password&&report?.currency===undefined&&
    Number.isSafeInteger(report.finDays)&&report.finDays>=0&&Array.isArray(report.estDays)&&
    Array.isArray(report.days)&&report.total&&report.status&&typeof report.status==='object';
}
const observed=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const observedCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function legacyRow(item,status) {
  const fbo=observedCount(item.fbo), fbs=observedCount(item.fbs);
  const stock=Date.parse(status.stockAt);
  return {sku:String(item.nm),legacy:{log:observed(item.log),profit:observed(item.profit),
    deliveries:observedCount(item.dlv),refusals:observedCount(item.back),
    stock:!status.errStock&&Number.isFinite(stock)&&fbo!==null&&fbs!==null&&fbo+fbs>0?fbo+fbs:null}};
}
function source(report,economy,days,today,currentItems,configuredUrl) {
  const [from,to] = range(days,today);
  const legacy=days!==60&&isLegacyReport(report,configuredUrl);
  const covered = report?.ok === true && (report.currency === 'RUB'||legacy) && report.from === from &&
    report.to === to && Array.isArray(report.items) && (days!==60 || report.kind==='fbs');
  const items = covered ? report.items : [];
  const plans = new Map((economy?.rows || []).map(row=>[row.sku,row]));
  const catalog = new Map();
  for (const item of [...currentItems,...items]) {
    const sku = String(item?.nm ?? '');
    if (validSku(sku)) catalog.set(sku,{sku,title:item.title || sku,channel:'wb',
      printing:(plans.get(sku)?.hoursPerUnit ?? 0)>0});
  }
  return {schema:'wb-risk-report/v1',catalog:[...catalog.values()],economy,
    periods:covered ? [{days,from,to,kind:days===60?'fbs':'finance',currency:legacy?null:report.currency,legacy,receivedAt:today,
      financeThrough:report.status?.finLast,deliveryThrough:report.status?.deliveryThrough,
      rows:items.filter(item=>item&&validSku(String(item.nm))).map(item=>legacy?legacyRow(item,report.status):({...item,sku:String(item.nm),financeThrough:item.financeComplete===true?to:report.status?.finLast,
        log:item.financeComplete===true?item.financeLog:null,
        logComparable:item.financeComplete===true && Number.isFinite(item.financeLog)}))}] : []};
}
const api = {range,source};
if (typeof module!=='undefined' && module.exports) module.exports=api; else window.WorkshopEconomy=api;
})();
