import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
const OUT = 'data/latest.json';
const taipeiNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
async function getJson(url){const r=await fetch(url,{headers:{'user-agent':'taiwan-dashboard-updater/1.0'}});if(!r.ok)throw new Error('HTTP '+r.status);return r.json();}
async function getText(url){const r=await fetch(url,{headers:{'user-agent':'Mozilla/5.0'}});if(!r.ok)throw new Error('HTTP '+r.status);return r.text();}
async function fetchTaiex(){
  const n=taipeiNow(),date=`${n.getFullYear()}${String(n.getMonth()+1).padStart(2,'0')}01`;
  const j=await getJson(`https://www.twse.com.tw/exchangeReport/FMTQIK?response=json&date=${date}`);
  const rows=j.data||[];if(!rows.length)throw new Error('TWSE empty');
  const p=(r)=>({date:r[0],close:Number(String(r[4]).replace(/,/g,'')),change:Number(String(r[5]).replace(/,/g,'')),amountYi:Math.round(Number(String(r[2]).replace(/,/g,''))/1e8)});
  const latest=p(rows[rows.length-1]),prev=rows.length>1?p(rows[rows.length-2]):null;
  latest.changePct=prev&&prev.close?+(((latest.close-prev.close)/prev.close)*100).toFixed(2):null;
  return{latest,prevClose:prev?prev.close:null,source:'TWSE FMTQIK'};
}
async function fetchPutCall(){
  const end=taipeiNow(),start=new Date(end);start.setDate(start.getDate()-10);
  const f=(d)=>`${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
  const text=await getText('https://www.taifex.com.tw/cht/3/dlPcRatioDown?queryStartDate='+encodeURIComponent(f(start))+'&queryEndDate='+encodeURIComponent(f(end)));
  const data=text.trim().split(/\r?\n/).slice(1).map(l=>l.split(',').map(s=>s.trim())).filter(c=>c.length>=7&&/\d/.test(c[0]));
  if(!data.length)throw new Error('TAIFEX empty');
  const rows=data.map(c=>{const putOI=Number(c[4].replace(/,/g,'')),callOI=Number(c[5].replace(/,/g,'')),rawPct=callOI?+((putOI/callOI)*100).toFixed(2):null;
    return{date:c[0],putOI,callOI,rawPct,officialOIRatioPct:Number(c[6].replace(/,/g,'')),macroMicro:rawPct==null?null:+(rawPct-100).toFixed(2),putVolume:Number(c[1].replace(/,/g,'')),callVolume:Number(c[2].replace(/,/g,'')),volumeRatioPct:Number(c[3].replace(/,/g,''))};})
    .sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  return{latest:rows[rows.length-1],prev:rows.length>1?rows[rows.length-2]:null,source:'TAIFEX pcRatio'};
}
const GLOBAL=[['usVix','美國 VIX','%5EVIX'],['gold','黃金','GC%3DF'],['oil','原油','CL%3DF'],['copper','銅','HG%3DF'],['btc','比特幣','BTC-USD'],['dxy','美元指數','DX-Y.NYB'],['twd','新台幣','TWD%3DX'],['us2y','美債2年期殖利率','%5EIRX']];
async function fetchGlobal(){
  const out={};
  for(const[key,name,sym]of GLOBAL){
    try{const j=await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?range=5d&interval=1d`);
      const closes=(j.chart?.result?.[0]?.indicators?.quote?.[0]?.close||[]).filter(v=>v!=null);
      if(!closes.length)throw new Error('no closes');
      const last=closes[closes.length-1],prev=closes.length>1?closes[closes.length-2]:null;
      out[key]={name,close:+last.toFixed(4),changePct:prev?+(((last-prev)/prev)*100).toFixed(2):null};
    }catch(e){out[key]={name,error:String(e.message||e)};}
  }
  return out;
}
async function fetchFilings(){
  const sources=[['listed','https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ci'],['otc','https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_ci']];
  const companies=[];let year=null,q=null;const errs=[];
  for(const[market,url]of sources){
    try{const rows=await getJson(url);
      for(const r of rows){const y=Number(r['年度']),qq=Number(r['季別']);
        if(!year||y>year||(y===year&&qq>q)){year=y;q=qq;companies.length=0;}
        if(y===year&&qq===q)companies.push({stockId:r['公司代號'],name:r['公司名稱'],market,reportDate:r['出表日期']});}
    }catch(e){errs.push(market+': '+(e.message||e));}
  }
  if(!companies.length)throw new Error('filings empty '+errs.join('; '));
  return{quarter:q+'Q'+String(year+1911).slice(2),count:companies.length,companies:companies.slice(0,2500),errors:errs.length?errs:undefined,source:'TWSE/TPEx open data t187ap06'};
}
async function main(){
  let prev={};try{prev=JSON.parse(await readFile(OUT,'utf8'));}catch{}
  const sections={},errors={};
  for(const[key,fn]of[['taiex',fetchTaiex],['putCall',fetchPutCall],['global',fetchGlobal],['filings',fetchFilings]]){
    try{sections[key]=await fn();}catch(e){errors[key]=String(e.message||e);if(prev[key])sections[key]=prev[key];}
  }
  const payload={version:1,updatedAt:new Date().toISOString(),updatedDateTaipei:ymd(taipeiNow()),errors:Object.keys(errors).length?errors:undefined,...sections};
  await mkdir(dirname(OUT),{recursive:true});
  await writeFile(OUT,JSON.stringify(payload,null,2)+'\n');
  console.log('wrote '+OUT,JSON.stringify(errors));
}
main().catch(e=>{console.error(e);process.exit(1);});
