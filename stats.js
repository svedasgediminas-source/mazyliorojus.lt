/* Mažylio rojus: lankomumo skaitiklis be slapukų. MRstats.hit(t,{k,c,val}) siunčia anoniminį įvykį į {SHOP_API}/api/public/hit.
   t = pv | cat | prod | cart | checkout | order (kontraktas – mazyliorojus-admin server/stats.js). Jokių slapukų ir asmens duomenų.
   localhost siunčia tik su ?stats=1. Savininko įrenginys: ?stats=off – nebeskaičiuojamas, ?stats=on – vėl skaičiuojamas. */
(function(){
"use strict";
const LOCAL=/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
const API=String(window.SHOP_API||"").replace(/\/+$/,"");
const QS=new URLSearchParams(location.search),SQ=QS.getAll("stats");
const NOKEY="mr_nostats";
let off=false;
try{if(SQ.includes("off"))localStorage.setItem(NOKEY,"1");else if(SQ.includes("on"))localStorage.removeItem(NOKEY);off=localStorage.getItem(NOKEY)==="1"}catch(e){}
const SEND=!!API&&/^https?:$/.test(location.protocol)&&(!LOCAL||SQ.includes("1"))&&!off;
const cut=(s,n)=>String(s==null?"":s).slice(0,n);
const host=h=>String(h||"").toLowerCase().replace(/^www\./,"");
function device(){
  const ua=navigator.userAgent||"";
  if((window.innerWidth||1024)<768||/iPhone|iPod|Android.+Mobile|Mobi/i.test(ua))return"m";
  if(/iPad|Tablet|Silk|Kindle|Android/i.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1))return"t";
  return"d";
}
/* nukreipęs puslapis; ta pati svetainė ir grįžimas iš mokėjimo puslapio – ne lankytojų šaltinis */
let ref="",internal=false;
try{if(document.referrer){const h=host(new URL(document.referrer).hostname);internal=h===host(location.hostname);
  if(h&&!internal&&!/(^|\.)(stripe|paysera)\.(com|lt)$/.test(h))ref=cut(h,100)}}catch(e){}
function hit(t,d){
  if(!SEND)return;
  try{
    d=d||{};
    const b={t,k:cut(d.k,64).toLowerCase(),c:cut(d.c,40),ref:"",us:"",um:"",uc:"",fb:0,l:"lt",m:"lt",d:device(),val:Number.isFinite(+d.val)?Math.max(0,Math.round(+d.val)):0};
    if(t==="pv"){b.ref=ref;if(!internal){b.us=cut(QS.get("utm_source"),60);b.um=cut(QS.get("utm_medium"),60);b.uc=cut(QS.get("utm_campaign"),60);b.fb=QS.has("fbclid")?1:0}}
    const url=API+"/api/public/hit",data=JSON.stringify(b);
    if(navigator.sendBeacon&&navigator.sendBeacon(url,new Blob([data],{type:"text/plain"})))return;
    fetch(url,{method:"POST",body:data,keepalive:true,mode:"no-cors",credentials:"omit",headers:{"content-type":"text/plain"}}).catch(()=>{});
  }catch(e){}
}
const slug=s=>String(s||"").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,40);
window.MRstats={hit,slug};
hit("pv");
})();
