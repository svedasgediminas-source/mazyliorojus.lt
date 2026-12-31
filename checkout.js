/* Mažylio rojus – užsakymo forma (tik LT rinka, tik lietuvių kalba).
   Užsakymų programa: window.SHOP_API (https://admin.mazyliorojus.lt; vietoje http://localhost:3101).
   GET  /api/public/config    -> {open, stripe, paysera, ...}   (nepasiekiama -> tik pavedimas, forma vis tiek rodoma)
   GET  /api/public/shipping  -> {methods:[{id,price_cents}], lockers:{omniva:true,...}, bulky:[keys]}  (nepasiekiama -> numatytosios kainos)
   GET  /api/public/lockers?carrier=&q=  -> [{id,name,address,city}]
   POST /api/public/orders    {market:"LT", name, email, phone, delivery, carrier, locker_id?, locker_name?, address, city, postcode, country:"LT",
                               comment, accept:true, website, items:[{sku,qty}], pay:"stripe"|"paysera"|"transfer", lang:"lt"}
        -> {number, total_cents, pay:{receiver,iban,bank,purpose}, url?}   (kainos ir pristatymo kaina skaičiuojamos serveryje)
   POST /api/public/promo/check {code, items:[{sku,qty}], email, market:"LT"} -> {valid:true, code, discount_cents} | {valid:false, reason, min_cents}
        užsakyme siunčiamas promo_code; nuolaidą galutinai skaičiuoja serveris
   POST /api/public/orders/status | /api/public/orders/pay-cancel {number,email}  – grįžus iš Stripe ar Paysera (?order=…&paid=1|0)
   Jei užsakymų programa nepasiekiama – rodoma žinutė „Užsakymai bus priimami netrukus – parašykite info@mazyliorojus.lt“. */
(function(){
"use strict";
const MR=window.MR;if(!MR)return;
const API=String(window.SHOP_API||"").replace(/\/+$/,"");
const esc=MR.esc,eur=MR.eur,$=s=>document.querySelector(s);
const MAIL="info@mazyliorojus.lt";
const SOON=MR.SOON||("Užsakymai bus priimami netrukus – parašykite "+MAIL);
/* nuolaidos kodų klaidos (reason iš /api/public/promo/check) */
const PE={unknown:"Tokio nuolaidos kodo nėra. Patikrinkite kodą.",inactive:"Šis nuolaidos kodas nebegalioja.",not_started:"Šis nuolaidos kodas dar negalioja.",
  expired:"Šio nuolaidos kodo galiojimas baigėsi.",used_up:"Šis nuolaidos kodas jau išnaudotas.",used_by_you:"Šį nuolaidos kodą jau panaudojote.",
  min:"Nuolaidos kodas taikomas, kai prekių suma ne mažesnė nei {m}.",none:"Šioms prekėms nuolaidos kodas netaikomas.",
  net:"Nepavyko patikrinti kodo. Bandykite dar kartą.",rate:"Per daug bandymų. Pabandykite vėliau.",empty:"Įveskite nuolaidos kodą."};
const PROMO_ERR={promo_invalid:"unknown",promo_expired:"expired",promo_used:"used_by_you",promo_min:"min",promo_none:"none",promo_not_started:"not_started",promo_inactive:"inactive",promo_used_up:"used_up"};
/* numatytieji pristatymo būdai (kai /api/public/shipping nepasiekiamas); kainas galutinai skaičiuoja serveris */
const DEF_SHIP=[{id:"omniva",price_cents:349},{id:"dpd",price_cents:349},{id:"venipak",price_cents:349},{id:"lpexpress",price_cents:349},{id:"courier",price_cents:599}];
const SHIP_IDS=["omniva","dpd","venipak","lpexpress","courier"];
const SHIP_NAME={omniva:"Omniva paštomatas",dpd:"DPD paštomatas",venipak:"Venipak paštomatas",lpexpress:"Unisend (buv. LP Express) paštomatas",courier:"Kurjeris į namus"};
const isLocker=id=>id!=="courier";
const ZIP=/^(LT-?)?\d{5}$/i,EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E={contact:"Nurodykite vardą ir pavardę, el. paštą ir telefoną.",email:"Neteisingas el. pašto adresas.",address:"Nurodykite pristatymo adresą, miestą ir pašto kodą.",postcode:"Pašto kodas turi būti LT-12345 formato.",
  locker:"Pasirinkite paštomatą.",terms:"Pažymėkite, kad sutinkate su pirkimo–pardavimo taisyklėmis.",closed:"Šiuo metu užsakymų nepriimame. Parašykite mums – padėsime.",
  unavailable:"Kai kurių prekių nebėra arba pasikeitė kaina. Atnaujinkite puslapį ir patikrinkite krepšelį.",rate:"Per daug bandymų. Pabandykite vėliau.",
  delivery:"Šis pristatymo būdas negalimas. Pasirinkite kitą.",bulky:"Krepšelyje yra didelė prekė – ją galime pristatyti tik kurjeriu.",
  payoff:"Šis mokėjimo būdas šiuo metu neprieinamas. Pasirinkite kitą.",
  net:"Nepavyko susisiekti su parduotuve. Patikrinkite ryšį ir bandykite dar kartą arba parašykite "+MAIL+".",any:"Užsakymo pateikti nepavyko. Bandykite dar kartą arba parašykite mums."};

let cfg=null,ship=null,api=null/* null = dar nežinoma, true/false */,busy=false;
const d={delivery:"",pay:"",locker:null,lres:null,lq:"",promo:null,pcode:"",pErr:"",pBusy:false};
const cartSig=ls=>ls.map(l=>l.sku+":"+l.qty).sort().join(",");

const dl=document.createElement("dialog");
dl.className="narrow";dl.setAttribute("aria-labelledby","coT");
dl.innerHTML=`<div class="dh"><h2 id="coT">Užsakymas</h2><button class="x" type="button" data-co-close aria-label="Uždaryti"><svg width="20" height="20"><use href="#i-x"/></svg></button></div><div class="db" id="coB"></div>`;
document.body.appendChild(dl);
const style=document.createElement("style");
style.textContent=`#coB fieldset{border:0;padding:0;margin:0 0 14px}#coB legend{font-weight:800;font-size:16px;margin-bottom:6px}
#coB label.f{display:block;margin:8px 0;font-weight:700;font-size:14.5px}#coB label.f input,#coB label.f textarea{display:block;width:100%;margin-top:4px;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;background:#fff;font-weight:400}
#coB .opt{display:flex;gap:10px;align-items:center;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;margin:6px 0;cursor:pointer}#coB .opt input{accent-color:var(--mint)}
#coB .opt span{flex:1}#coB .opt.dis{opacity:.5;cursor:not-allowed}#coB .err{color:var(--err);font-weight:700}#coB .tot{display:flex;justify-content:space-between;margin:4px 0}#coB .tot.b{font-weight:800;font-size:18px;border-top:1px solid var(--line);padding-top:8px}
#coB .lk{list-style:none;padding:0;margin:6px 0;max-height:220px;overflow:auto;border:1.5px solid var(--line);border-radius:12px}#coB .lk li button{all:unset;display:block;cursor:pointer;padding:8px 12px;border-bottom:1px solid var(--line);font-size:14px;width:calc(100% - 24px)}#coB .lk li button:hover{background:var(--cream)}#coB .lk li button:focus-visible{outline:3px solid var(--sky);outline-offset:-3px}
#coB .chk{display:flex;gap:10px;align-items:flex-start;margin:10px 0;font-size:14.5px}#coB .hp{position:absolute;left:-9999px}#coB .nr{font-family:"Baloo 2",sans-serif;font-size:28px;font-weight:800;margin:4px 0}
#coB .promo{display:flex;gap:8px;margin:6px 0}#coB .promo input{flex:1;min-width:0;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;background:#fff;text-transform:uppercase}#coB .promo button{border:0;background:var(--mint);color:#fff;font-weight:800;border-radius:12px;padding:10px 14px}#coB .promo button[disabled]{background:#C9D1DC}#coB .pok{display:flex;justify-content:space-between;gap:10px;align-items:center;background:var(--mint-xl);border-radius:12px;padding:10px 12px;font-weight:700}#coB .soon{background:var(--sun-l);border-radius:14px;padding:14px 16px;font-weight:700}
#coB dl.pay{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;background:var(--cream);border-radius:12px;padding:12px}#coB dl.pay dt{font-weight:800}#coB dl.pay dd{margin:0;word-break:break-word}#coB .lkb{border:0;background:none;padding:0;color:var(--mint-d);text-decoration:underline;font:inherit}`;
document.head.appendChild(style);
dl.addEventListener("click",e=>{if(e.target===dl||e.target.closest("[data-co-close]"))MR.closeDlg(dl)});

/* laiko riba: jei API pakimba, fetch nutraukiamas ir veikia esamos klaidų šakos (api=false / E.net) */
const tmo=ms=>(typeof AbortSignal!=="undefined"&&AbortSignal.timeout)?AbortSignal.timeout(ms):undefined;
function get(path){return fetch(API+path,{cache:"no-store",signal:tmo(8000)}).then(r=>r.ok?r.json():Promise.reject(r.status))}
function post(path,body){return fetch(API+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),signal:tmo(20000)})}
function cleanShip(x){
  if(!x||!Array.isArray(x.methods))return null;
  const ms=x.methods.filter(m=>m&&SHIP_IDS.includes(m.id)&&Number.isInteger(m.price_cents)&&m.price_cents>=0).map(m=>({id:m.id,price_cents:m.price_cents}));
  if(!ms.length)return null;
  const l=x.lockers&&typeof x.lockers==="object"?x.lockers:{};
  return{methods:ms,lockers:{omniva:l.omniva===true,dpd:l.dpd===true,venipak:l.venipak===true,lpexpress:l.lpexpress===true},
    bulky:new Set(Array.isArray(x.bulky)?x.bulky.filter(k=>typeof k==="string"):[]),bulkyC:Number.isInteger(x.bulky_cents)?x.bulky_cents:null};
}
function load(){
  if(!API){api=false;return Promise.resolve()}
  return Promise.all([get("/api/public/config").then(c=>{cfg=c;api=true}).catch(()=>{api=api||false}),get("/api/public/shipping").then(s=>{ship=cleanShip(s)}).catch(()=>{ship=null})]);
}
const methods=()=>(ship?ship.methods:DEF_SHIP);
const bulky=()=>MR.lines().some(l=>l.p.b||(ship&&ship.bulky.has(l.p.k)));
/* kiekvienas sandėlis – atskira siunta (index.html shipFor = admin orderShipCents) */
const isBig=p=>!!(p.b||(ship&&ship.bulky.has(p.k)));
const parcels=(id=d.delivery)=>{const m=methods().find(x=>x.id===id);return m?MR.shipFor(MR.lines(),m.price_cents,ship&&ship.bulkyC!=null?ship.bulkyC:null,isBig):[]};
function shipCents(id){return parcels(id).reduce((s,x)=>s+x.c,0)}
const online=()=>!!(cfg&&cfg.stripe);
const bank=()=>!!(cfg&&cfg.paysera); /* Paysera: mokėjimas per elektroninę bankininkystę */
const transfer=()=>!cfg||cfg.transfer!==false; /* IBAN neįrašytas (config.transfer=false) – pavedimo nesiūlome */
const payWays=()=>[online()&&"stripe",bank()&&"paysera",transfer()&&"transfer"].filter(Boolean);
const payOnline=p=>p==="stripe"||p==="paysera";
const lockerList=id=>!!(ship&&ship.lockers[id]&&!d.lfail);
const lkLabel=x=>[x.name,x.address,x.city].filter(Boolean).join(", ");

function keep(){const f=$("#coF");if(!f)return;["name","email","phone","address","city","postcode","lname","comment","pcode"].forEach(k=>{if(f.elements[k])d[k]=f.elements[k].value});const a=f.elements.accept;if(a)d.accept=a.checked}
function renderForm(err){
  const ls=MR.lines();
  if(!ls.length){$("#coB").innerHTML=`<p>Krepšelis tuščias.</p>`;return}
  const big=bulky();
  if(!d.delivery||(big&&isLocker(d.delivery)))d.delivery=big?"courier":(methods().find(m=>isLocker(m.id))||methods()[0]).id;
  if(!d.pay||!payWays().includes(d.pay))d.pay=payWays()[0];
  if(api===false){
    $("#coB").innerHTML=`<p class="soon" role="status">Užsakymai bus priimami netrukus – parašykite <a href="mailto:${MAIL}">${MAIL}</a></p>
    <p class="note">Jūsų krepšelis išsaugotas šioje naršyklėje.</p>
    <a class="cta" href="mailto:${MAIL}?subject=${encodeURIComponent("Užsakymas")}">Parašyti el. paštu</a>
    <button class="cta ghost" type="button" id="coBack">Atgal į krepšelį</button>`;
    return;
  }
  if(d.promo&&d.promo.sig!==cartSig(ls)){d.pcode=d.promo.code;d.promo=null;d.pErr="Krepšelis pasikeitė – pritaikykite nuolaidos kodą dar kartą."}
  const items=ls.reduce((s,l)=>s+l.cents*l.qty,0),sc=shipCents(),disc=d.promo?Math.min(d.promo.cents,items):0;
  const closed=cfg&&cfg.open===false;
  $("#coB").innerHTML=`<form id="coF" novalidate>
  ${closed?`<p class="err" role="alert">${esc(E.closed)} <a href="mailto:${MAIL}">${MAIL}</a></p>`:""}
  <fieldset><legend>Kontaktai</legend>
   <label class="f">Vardas ir pavardė<input name="name" autocomplete="name" required maxlength="120" value="${esc(d.name||"")}"></label>
   <label class="f">El. paštas<input name="email" type="email" autocomplete="email" required maxlength="160" value="${esc(d.email||"")}"></label>
   <label class="f">Telefonas<input name="phone" type="tel" autocomplete="tel" required maxlength="40" placeholder="+370 6xx xxxxx" value="${esc(d.phone||"")}"></label>
  </fieldset>
  <fieldset><legend>Pristatymas</legend>
   ${methods().map(m=>{const dis=big&&isLocker(m.id);return `<label class="opt${dis?" dis":""}"><input type="radio" name="delivery" value="${m.id}"${d.delivery===m.id?" checked":""}${dis?" disabled":""}><span>${esc(SHIP_NAME[m.id])}</span><b>${eur(dis?m.price_cents:shipCents(m.id))}</b></label>`}).join("")}
   ${big?`<p class="note">${esc(E.bulky)}</p>`:""}
   <div id="coAddr">${addrHTML()}</div>
  </fieldset>
  <fieldset><legend>Apmokėjimas</legend>
   ${online()?`<label class="opt"><input type="radio" name="pay" value="stripe"${d.pay==="stripe"?" checked":""}><span>Kortele, Apple Pay, Google Pay arba Revolut Pay</span></label>`:""}
   ${bank()?`<label class="opt"><input type="radio" name="pay" value="paysera"${d.pay==="paysera"?" checked":""}><span>Per elektroninę bankininkystę (Swedbank, SEB, Luminor, Revolut ir kt.)</span></label>`:""}
   ${transfer()?`<label class="opt"><input type="radio" name="pay" value="transfer"${d.pay==="transfer"?" checked":""}><span>Bankiniu pavedimu (mokėjimo duomenis parodysime pateikus užsakymą)</span></label>`:""}
   ${online()?`<p class="note">Mokėjimus apdoroja Stripe. Kortelės duomenis įvesite saugiame Stripe puslapyje – mes jų negauname.</p>`:""}
   ${bank()?`<p class="note">Mokėjimus per banką apdoroja UAB „Paysera LT“. Banką pasirinksite Paysera puslapyje, prisijungsite savo banke – banko prisijungimo duomenų mes negauname.</p>`:""}
  </fieldset>
  <fieldset><legend>Nuolaidos kodas</legend>
   ${d.promo?`<div class="pok"><span>Pritaikytas kodas ${esc(d.promo.code)}: −${eur(disc)}</span><button type="button" class="lkb" id="coPoff">Pašalinti</button></div>`
    :`<div class="promo"><label class="sr" for="coPc">Nuolaidos kodas</label><input id="coPc" name="pcode" autocomplete="off" maxlength="40" placeholder="Turite nuolaidos kodą?" value="${esc(d.pcode||"")}"><button type="button" id="coPapply"${d.pBusy?" disabled":""}>${d.pBusy?"Tikrinama…":"Pritaikyti"}</button></div>`}
   <div id="coPerr">${d.pErr?`<p class="err" role="alert">${esc(d.pErr)}</p>`:""}</div>
  </fieldset>
  <label class="f">Pastaba (neprivaloma)<textarea name="comment" rows="2" maxlength="500">${esc(d.comment||"")}</textarea></label>
  <div class="tot"><span>Prekės</span><span>${eur(items)}</span></div>
  ${disc?`<div class="tot"><span>Nuolaida (${esc(d.promo.code)})</span><span>−${eur(disc)}</span></div>`:""}
  <div class="tot"><span>Pristatymas (${esc(SHIP_NAME[d.delivery]||"")}${parcels().length>1?`, ${parcels().length} siuntos`:""})</span><span>${eur(sc)}</span></div>
  ${parcels().length>1?`<p class="note">${parcels().map(x=>`${esc(x.n.charAt(0).toUpperCase()+x.n.slice(1))}: ${eur(x.c)}`).join(" · ")}</p>`:""}
  <div class="tot b"><span>Iš viso</span><span>${eur(items-disc+sc)}</span></div>
  <p class="note">Kainos su 21 % PVM. Galutinę sumą patvirtins parduotuvė pateikus užsakymą.${parcels().length>1?" Prekės siunčiamos iš kelių sandėlių atskiromis siuntomis – pristatymas skaičiuojamas už kiekvieną siuntą.":""}</p>
  <label class="chk"><input type="checkbox" name="accept" required${d.accept?" checked":""}><span>Susipažinau ir sutinku su <button type="button" class="lkb" data-info-co="taisykles">pirkimo–pardavimo taisyklėmis</button> ir <button type="button" class="lkb" data-info-co="privatumas">privatumo politika</button>.</span></label>
  <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
  <div id="coErr">${err?`<p class="err" role="alert">${esc(err)}</p>`:""}</div>
  <button class="cta" type="submit" id="coGo"${closed?" disabled":""}>${payOnline(d.pay)?"Pateikti ir apmokėti":"Pateikti užsakymą"}</button>
  <button class="cta ghost" type="button" id="coBack">Atgal į krepšelį</button>
  </form>`;
}
function addrHTML(){
  const id=d.delivery;
  if(!isLocker(id))return `<label class="f">Adresas (gatvė, namo ir buto nr.)<input name="address" autocomplete="street-address" required maxlength="200" value="${esc(d.address||"")}"></label>
   <label class="f">Miestas<input name="city" autocomplete="address-level2" required maxlength="80" value="${esc(d.city||"")}"></label>
   <label class="f">Pašto kodas<input name="postcode" autocomplete="postal-code" required maxlength="10" placeholder="LT-12345" value="${esc(d.postcode||"")}"></label>`;
  if(lockerList(id)){
    return `<label class="f">Paštomato paieška (miestas, gatvė ar pavadinimas)<input name="lq" autocomplete="off" value="${esc(d.lq||"")}"></label>
    ${d.locker?`<p class="note"><b>Pasirinktas:</b> ${esc(lkLabel(d.locker))}</p>`:""}
    <div id="coLk">${lkListHTML()}</div>`;
  }
  return `<label class="f">Paštomatas (miestas ir paštomato adresas ar pavadinimas)<input name="lname" required maxlength="200" value="${esc(d.lname||"")}"></label>`;
}
function lkListHTML(){
  if(d.lbusy)return `<p class="note">Ieškoma…</p>`;
  if(!d.lres)return "";
  if(!d.lres.length)return `<p class="note">Nieko nerasta. Pabandykite kitą žodį.</p>`;
  return `<ul class="lk">${d.lres.map((x,i)=>`<li><button type="button" data-lk="${i}">${esc(lkLabel(x))}</button></li>`).join("")}</ul>`;
}
let lkT=0,lkSeq=0;
function lockerSearch(car,q){
  const seq=++lkSeq;d.lbusy=true;const b=$("#coLk");if(b)b.innerHTML=lkListHTML();
  get("/api/public/lockers?carrier="+encodeURIComponent(car)+"&q="+encodeURIComponent(q)).then(a=>{
    if(seq!==lkSeq)return;
    d.lres=(Array.isArray(a)?a:[]).slice(0,50).filter(x=>x&&(typeof x.id==="string"||typeof x.id==="number")&&typeof x.name==="string")
      .map(x=>({id:String(x.id).slice(0,60),name:x.name.slice(0,120),address:typeof x.address==="string"?x.address.slice(0,160):"",city:typeof x.city==="string"?x.city.slice(0,80):""}));
    d.lbusy=false;const b2=$("#coLk");if(b2)b2.innerHTML=lkListHTML();
  }).catch(()=>{if(seq!==lkSeq)return;d.lbusy=false;d.lfail=true;keep();const a=$("#coAddr");if(a)a.innerHTML=addrHTML()});
}
dl.addEventListener("input",e=>{
  if(e.target.name!=="lq")return;
  d.lq=e.target.value;const q=d.lq.trim();clearTimeout(lkT);
  if(q.length<2){d.lres=null;const b=$("#coLk");if(b)b.innerHTML="";return}
  lkT=setTimeout(()=>lockerSearch(d.delivery,q),300);
});
dl.addEventListener("change",e=>{
  const n=e.target.name;
  if(n==="delivery"){keep();d.delivery=e.target.value;d.locker=null;d.lres=null;d.lq="";renderForm()}
  else if(n==="pay"){keep();d.pay=e.target.value;renderForm()}
});
let pSeq=0;
async function promoApply(){
  keep();const code=(d.pcode||"").trim().toUpperCase();
  if(!code){d.pErr=PE.empty;renderForm();return}
  const ls=MR.lines();if(!ls.length)return;
  d.pBusy=true;d.pErr="";renderForm();const seq=++pSeq;
  let r=null,x={};
  try{r=await post("/api/public/promo/check",{code,items:ls.map(l=>({sku:l.sku,qty:l.qty})),email:(d.email||"").trim(),market:"LT"});x=await r.json().catch(()=>({}))}catch(e){r=null}
  if(seq!==pSeq||!dl.open||!$("#coF"))return;
  keep();d.pBusy=false;
  if(!r)d.pErr=PE.net;
  else if(r.status===429)d.pErr=PE.rate;
  else if(r.ok&&x&&x.valid===true&&Number.isInteger(x.discount_cents)&&x.discount_cents>0){
    d.promo={code:typeof x.code==="string"&&x.code?x.code.toUpperCase().slice(0,40):code,cents:x.discount_cents,sig:cartSig(ls)};d.pcode="";d.pErr=""}
  else if(r.ok&&x&&x.valid===false)d.pErr=(PE[x.reason]||PE.unknown).replace("{m}",Number.isInteger(x.min_cents)?eur(x.min_cents):"nurodytą sumą");
  else d.pErr=PE.unknown;
  renderForm();
}
dl.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.name==="pcode"){e.preventDefault();promoApply()}});
dl.addEventListener("click",e=>{
  if(e.target.id==="coPapply"){promoApply();return}
  if(e.target.id==="coPoff"){keep();d.pcode=d.promo?d.promo.code:"";d.promo=null;d.pErr="";renderForm();return}
  const l=e.target.closest("[data-lk]");if(l&&d.lres){keep();d.locker=d.lres[+l.dataset.lk];d.lres=null;d.lq="";const a=$("#coAddr");if(a)a.innerHTML=addrHTML();return}
  const i=e.target.closest("[data-info-co]");if(i){keep();MR.closeDlg(dl,true);MR.openInfo(i.dataset.infoCo);infoBack=true;return}
  if(e.target.id==="coBack"){keep();MR.closeDlg(dl,true);MR.openCart();return}
  if(e.target.id==="coDone"){MR.closeDlg(dl)}
});
dl.addEventListener("submit",async e=>{
  e.preventDefault();if(busy)return;keep();
  const err=m=>{const x=$("#coErr");if(x)x.innerHTML=`<p class="err" role="alert">${esc(m)}</p>`};
  if(!(d.name||"").trim()||!(d.email||"").trim()||!(d.phone||"").trim())return err(E.contact);
  if(!EMAIL.test(d.email.trim()))return err(E.email);
  const loc=isLocker(d.delivery);
  if(loc&&bulky())return err(E.bulky);
  if(!loc){if(!(d.address||"").trim()||!(d.city||"").trim())return err(E.address);if(!ZIP.test((d.postcode||"").trim()))return err(E.postcode)}
  if(loc&&lockerList(d.delivery)&&!d.locker)return err(E.locker);
  if(loc&&!lockerList(d.delivery)&&!(d.lname||"").trim())return err(E.locker);
  if(!d.accept)return err(E.terms);
  const ls=MR.lines();if(!ls.length)return;
  const f=$("#coF");
  const body={market:"LT",lang:"lt",name:d.name.trim(),email:d.email.trim(),phone:d.phone.trim(),
    delivery:loc?"pastomatas":"kurjeris",carrier:d.delivery,country:"LT",
    address:loc?"":d.address.trim(),city:loc?"":d.city.trim(),postcode:loc?"":d.postcode.trim().toUpperCase(),
    comment:(d.comment||"").trim(),accept:true,website:f.elements.website.value,
    items:ls.map(l=>({sku:l.sku,qty:l.qty})),pay:payWays().includes(d.pay)?d.pay:"transfer"};
  if(d.promo)body.promo_code=d.promo.code;
  if(loc&&d.locker){body.locker_id=d.locker.id;body.locker_name=d.locker.name;body.address=lkLabel(d.locker).slice(0,240)}
  else if(loc){body.locker_name=d.lname.trim();body.address=body.locker_name}
  busy=true;const go=$("#coGo");go.disabled=true;go.textContent="Siunčiama…";
  let r,data={};
  try{r=await post("/api/public/orders",body);data=await r.json().catch(()=>({}))}
  catch(x){busy=false;renderForm(E.net);return}
  busy=false;
  if(data.number&&(r.ok||r.status===502)&&window.MRstats)window.MRstats.hit("order",{val:data.total_cents});
  if(r.ok&&data.number){
    Array.from(MR.cart().keys()).forEach(k=>MR.setQty(k,0));d.promo=null;d.pcode="";d.pErr="";
    if(payOnline(body.pay)&&typeof data.url==="string"&&/^https:\/\//.test(data.url)){
      try{sessionStorage.setItem("mrOrder",JSON.stringify({n:data.number,e:body.email}))}catch(x){}
      $("#coB").innerHTML=`<div class="ok redir" role="status" data-nr="${esc(data.number)}"><p>${body.pay==="paysera"?"Nukreipiame į Paysera – ten pasirinksite savo banką…":"Nukreipiame į saugų Stripe mokėjimo puslapį…"}</p></div>`;
      location.href=data.url;return;
    }
    renderOk(data,r.status===502?"Mokėjimo internetu pradėti nepavyko, bet užsakymas išsaugotas – galite apmokėti pavedimu.":"");return;
  }
  if(r.status===502&&(data.error==="stripe_failed"||data.error==="paysera_failed")&&data.number&&data.pay_method==="transfer"){Array.from(MR.cart().keys()).forEach(k=>MR.setQty(k,0));renderOk(data,"Mokėjimo internetu pradėti nepavyko, bet užsakymas išsaugotas – galite apmokėti pavedimu.");return}
  const code=r.status===429?"rate":data.error;
  if(typeof code==="string"&&code.indexOf("promo_")===0){
    d.pcode=body.promo_code||"";d.promo=null;
    d.pErr=(typeof data.message==="string"&&data.message.slice(0,200))||(PE[PROMO_ERR[code]]||PE.unknown).replace("{m}",Number.isInteger(data.min_cents)?eur(data.min_cents):"nurodytą sumą");
    renderForm();const pe=$("#coPerr");if(pe)pe.scrollIntoView({block:"center"});return;
  }
  if(code==="closed"&&cfg)cfg.open=false;
  if(code==="stripe_off"&&cfg){cfg.stripe=false;d.pay=""}
  if(code==="paysera_off"&&cfg){cfg.paysera=false;d.pay=""}
  if(code==="transfer_off"&&cfg){cfg.transfer=false;d.pay=""}
  if(code==="locker_unknown"){d.locker=null;d.lres=null}
  if(code==="carrier"||code==="carrier_off"||code==="bulky_locker")load().then(()=>renderForm(code==="bulky_locker"?E.bulky:E.delivery));
  else renderForm(E[code==="locker_required"||code==="locker_unknown"?"locker":code]||(code==="stripe_off"||code==="paysera_off"||code==="transfer_off"?E.payoff:(code==="stripe_failed"||code==="paysera_failed"||code==="stock"||code==="unavailable"||code==="unknown_item")&&typeof data.message==="string"?data.message.slice(0,300)+(code==="stock"?"":" Pašalinkite ją iš krepšelio."):E.any));
});
function bankHTML(pay,total){
  return pay&&pay.iban?`<h3>Mokėjimo duomenys</h3><dl class="pay"><dt>Gavėjas</dt><dd>${esc(pay.receiver||"MB „Baltgate“")}</dd><dt>IBAN</dt><dd>${esc(pay.iban)}</dd>${pay.bank?`<dt>Bankas</dt><dd>${esc(pay.bank)}</dd>`:""}<dt>Paskirtis</dt><dd>${esc(pay.purpose||"")}</dd>${Number.isInteger(total)?`<dt>Suma</dt><dd>${eur(total)}</dd>`:""}</dl>`:"";
}
function renderOk(r,warn){
  $("#coT").textContent="Užsakymas pateiktas";
  $("#coB").innerHTML=`<div class="ok" role="status"><h3>Ačiū! Užsakymą gavome.</h3><p class="note">Užsakymo numeris</p><p class="nr">${esc(r.number)}</p>
   ${warn?`<p class="err" role="alert">${esc(warn)}</p>`:""}
   <p>Patvirtinimą atsiuntėme el. paštu. ${r.pay&&r.pay.iban?"Prekes išsiųsime gavę apmokėjimą.":""}</p>${Number.isInteger(r.promo_cents)&&r.promo_cents>0?`<p class="note">Pritaikyta nuolaida: ${eur(r.promo_cents)}.</p>`:""}${bankHTML(r.pay,r.total_cents)}
   <button class="cta" type="button" id="coDone">Gerai</button></div>`;
}

/* ---------- grįžimas iš Stripe ar Paysera: ?order=XX-2026-001&paid=1|0 ---------- */
async function showReturn(nr,flag){
  let email="";try{const o=JSON.parse(sessionStorage.getItem("mrOrder")||"null");if(o&&o.n===nr)email=o.e}catch(x){}
  const ask=async()=>{if(!email||!API)return null;try{const r=await post(flag==="0"?"/api/public/orders/pay-cancel":"/api/public/orders/status",{number:nr,email});return r.ok?r.json():null}catch(x){return null}};
  let st=await ask();
  const paint=()=>{
    const ok=st&&st.found!==false&&st.paid;
    if(ok||flag==="1"||(st&&st.pending&&st.method==="paysera")){ /* Paysera: bankas priėmė, pinigai dar tvirtinami */$("#coT").textContent=ok?"Apmokėta":"Mokėjimas tikrinamas";
      $("#coB").innerHTML=`<div class="ok" role="status"><h3>${ok?"Ačiū! Mokėjimą gavome.":"Ačiū! Tikriname mokėjimą."}</h3><p class="note">Užsakymo numeris</p><p class="nr">${esc(nr)}</p><p>${ok?"Patvirtinimą atsiuntėme el. paštu. Prekes išsiųsime artimiausiu metu.":"Kai mokėjimas bus patvirtintas, atsiųsime patvirtinimą el. paštu."}</p><button class="cta" type="button" id="coDone">Gerai</button></div>`}
    else{$("#coT").textContent="Mokėjimas nebaigtas";
      $("#coB").innerHTML=`<div class="ok" role="status"><h3>Mokėjimas nebuvo užbaigtas</h3><p class="note">Užsakymo numeris</p><p class="nr">${esc(nr)}</p><p>${st&&st.pay&&st.pay.iban?"Užsakymą galite apmokėti bankiniu pavedimu:":"Jei norite užsakymą apmokėti pavedimu ar turite klausimų, parašykite "+MAIL+"."}</p>${st?bankHTML(st.pay,st.total_cents):""}${st&&typeof st.pay_url==="string"&&/^https:\/\//.test(st.pay_url)?`<a class="cta" href="${esc(st.pay_url)}">Bandyti apmokėti dar kartą</a>`:""}<button class="cta${st&&st.pay_url?" ghost":""}" type="button" id="coDone">Gerai</button></div>`}
  };
  paint();MR.openDlg(dl);
  if(flag==="1"&&email&&!(st&&st.paid))for(let i=0;i<8;i++){await new Promise(r=>setTimeout(r,4000));if(!dl.open)return;const s2=await ask();if(s2&&s2.paid){st=s2;paint();return}}
}
addEventListener("pageshow",e=>{const r=e.persisted&&$("#coB .redir");if(r)showReturn(r.dataset.nr,"0")});

/* uždarius taisykles / privatumo politiką, atidarytas iš užsakymo formos – grįžtama į formą (duomenys išlieka d) */
let infoBack=false;
{const info=document.getElementById("infoDlg");if(info)info.addEventListener("close",()=>{if(!infoBack||info.open)return;infoBack=false;if(!dl.open&&MR.lines().length)window.MRcheckout.open()})}
window.MRcheckout={open(){
  if(window.MRstats)window.MRstats.hit("checkout");
  $("#coT").textContent="Užsakymas";
  $("#coB").innerHTML=`<p class="note">Įkeliama…</p>`;MR.openDlg(dl);
  (api!==true?load():Promise.resolve()).then(()=>{if(dl.open)renderForm()});
}};
try{
  const u=new URLSearchParams(location.search),nr=(u.get("order")||"").toUpperCase(),flag=u.get("paid");
  if(/^[A-Z]{2,4}-\d{4}-\d{3,}$/.test(nr)&&(flag==="0"||flag==="1")){
    ["order","paid","data","ss1","ss2","ss3"].forEach(k=>u.delete(k));const q=u.toString(); /* Paysera prie grįžimo adreso prideda data, ss1, ss2 */
    history.replaceState(history.state,"",location.pathname+(q?"?"+q:"")+location.hash);
    load().then(()=>showReturn(nr,flag));
  }
}catch(x){}
/* ---------- elektroninė sutarties atsisakymo funkcija (CK 6.228^10, ES direktyva 2023/2673; privaloma nuo 2026-06-19) ----------
   Vieta: #wdHost skiltyje „Grąžinimas ir atsisakymo forma“ (index.html, openInfo); poraštės nuoroda „Atsisakyti sutarties“ (#atsisakyti).
   Žingsniai: mygtukas „Atsisakyti sutarties čia“ -> laukai -> mygtukas „Patvirtinti sutarties atsisakymą“ -> gavimo nr., data ir laikas ekrane.
   POST {API}/api/public/withdrawals {order_number, email, items:"all"|[{sku,qty}], note?, market:"LT"} -> 201 {ok, receipt, received_at}
   Vardas ir pavardė (direktyvos 11a str.) siunčiami lauke note – API atskiro lauko neturi.
   API nepasiekiama -> MR.WD_DOWN (atsisakyti el. paštu). */
const wcss=document.createElement("style");
wcss.textContent=`#wdHost{scroll-margin-top:12px;margin:10px 0 6px}#wdHost [hidden]{display:none!important}
#wdHost .wdf{background:var(--cream);border-radius:14px;padding:12px 14px;margin-top:10px}
#wdHost fieldset{border:0;padding:0;margin:0 0 8px;min-width:0}#wdHost legend{font-weight:800;font-size:15px;margin-bottom:4px;padding:0}
#wdHost label.f{display:block;margin:8px 0;font-weight:700;font-size:14.5px;color:var(--ink)}
#wdHost label.f input,#wdHost label.f textarea{display:block;width:100%;margin-top:4px;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;background:#fff;font:400 16px/1.3 inherit;color:var(--ink)}
#wdHost label.f textarea{min-height:76px;resize:vertical}
#wdHost .opt{display:flex;gap:10px;align-items:center;border:1.5px solid var(--line);border-radius:12px;padding:10px 12px;margin:6px 0;cursor:pointer;background:#fff;font-size:15px;color:var(--ink)}#wdHost .opt input{accent-color:var(--mint)}
#wdHost .hint{display:block;font-weight:400;font-size:13.5px;color:var(--ink-2);margin-top:4px}
#wdHost .err{color:var(--err);font-weight:700;margin:8px 0}
#wdHost .cta[disabled]{background:#C9D1DC}
#wdHost .wd-ok{background:var(--mint-xl);border-radius:14px;padding:12px 14px}#wdHost .wd-ok h3{margin:0 0 8px}
#wdHost .wd-ok dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0 0 8px}#wdHost .wd-ok dt{font-weight:800}#wdHost .wd-ok dd{margin:0;word-break:break-word}
#wdHost .wd-ok p{margin:6px 0}#wdHost .lkb{border:0;background:none;padding:0;color:var(--mint-d);text-decoration:underline;font:inherit;cursor:pointer}`;
document.head.appendChild(wcss);

const WT={open:"Atsisakyti sutarties čia",btn:"Patvirtinti sutarties atsisakymą",sending:"Siunčiama…",
  intro:"Užpildykite laukus ir paspauskite „Patvirtinti sutarties atsisakymą“. Gavimo numerį, datą ir laiką parodysime iš karto, o patvirtinimą atsiųsime Jūsų nurodytu el. paštu.",
  nameL:"Vardas ir pavardė",ordL:"Užsakymo numeris",emL:"El. paštas (tas pats, kuriuo pateikėte užsakymą)",itL:"Kurių prekių atsisakote",
  all:"Viso užsakymo",some:"Tik šių prekių",listL:"Prekių kodai ir kiekiai",listP:"Kiekviena prekė naujoje eilutėje: prekės kodas × kiekis, pvz. ZU-4410 × 2. Jei kiekio nenurodote, laikoma 1 vnt. Prekės kodą rasite užsakymo patvirtinimo laiške.",
  noteL:"Pastaba (nebūtina, priežasties nurodyti nereikia)",
  notice:"Paspaudus „Patvirtinti sutarties atsisakymą“, atsisakoma sutarties dėl nurodytų prekių.",
  okT:"Pranešimą apie sutarties atsisakymą gavome",okNr:"Gavimo numeris",okAt:"Gavimo laikas",
  okP:"Patvirtinimą atsiųsime Jūsų nurodytu el. paštu. Išsaugokite gavimo numerį. Jei laiško negausite, rašykite "+MAIL+".",
  okR:"Prekes išsiųskite per 14 dienų adresu: ",again:"Pateikti kitą atsisakymą",
  e:{name:"Įveskite vardą ir pavardę.",order:"Įveskite užsakymo numerį.",orderF:"Neteisingas užsakymo numerio formatas. Patikrinkite numerį.",email:"Įveskite teisingą el. pašto adresą.",
    items:"Įrašykite bent vieną prekę: prekės kodas × kiekis.",itemsMax:"Galima nurodyti daugiausia 100 prekių.",itemsF:"Nepavyko perskaityti eilutės „{l}“. Naudokite formą prekės kodas × kiekis (kiekis 1–999).",
    itemsS:"Patikrinkite prekių sąrašą (prekės kodas × kiekis) arba rašykite "+MAIL+".",rate:"Per daug bandymų. Pabandykite po valandos arba rašykite "+MAIL+".",
    any:"Nepavyko išsiųsti. Bandykite dar kartą arba rašykite "+MAIL+"."}};
const WD_DOWN=MR.WD_DOWN||("Šiuo metu formą pasiekti nepavyko. Atsisakymą atsiųskite el. paštu "+MAIL+" – tai galioja lygiai taip pat.");
const RET=MR.RETURN_ADDR||"MB „Baltgate“, Šilutės pl. 35G-36, LT-94105 Klaipėda, Lietuva";
let WD={name:"",order:"",email:"",mode:"all",list:"",note:""},wdOpen=false,wdDone=null,wdBusy=false,wdDown=false,wdHost=null,wdProbe=null,wdOk=false;
function wdWhen(iso){const t=new Date(iso);if(isNaN(t))return "";try{return t.toLocaleString("lt-LT",{dateStyle:"long",timeStyle:"short",timeZone:"Europe/Vilnius"})+" (Lietuvos laiku)"}catch(x){return t.toLocaleString()}}
/* viena prekė eilutėje: "kodas × kiekis" (skyrikliai × * ; arba " x "); be skyriklio – kiekis 1 */
function wdParse(txt){
  const ls=txt.split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  if(!ls.length)return{empty:true};if(ls.length>100)return{max:true};
  const items=[];
  for(const l of ls){
    const m=/^(.+?)\s*(?:×|\*|;|\sx\s)\s*(\d{1,4})$/i.exec(l);
    const sku=(m?m[1]:l).trim(),qty=m?+m[2]:1;
    if(!sku||sku.length>64||qty<1||qty>999)return{bad:l};
    items.push({sku,qty});
  }
  return{items};
}
function wdRender(err){
  if(!wdHost||!wdHost.isConnected)return;
  if(wdDone){
    const when=wdWhen(wdDone.at);
    wdHost.innerHTML=`<div class="wd-ok" role="status" tabindex="-1"><h3>${esc(WT.okT)}</h3><dl><dt>${esc(WT.okNr)}</dt><dd>${esc(wdDone.receipt)}</dd>${when?`<dt>${esc(WT.okAt)}</dt><dd>${esc(when)}</dd>`:""}</dl><p>${esc(WT.okR+RET+".")}</p><p>${esc(WT.okP)}</p><button class="lkb" type="button" data-wd-again>${esc(WT.again)}</button></div>`;
    return;
  }
  if(wdDown){wdHost.innerHTML=`<p class="note" role="alert">${esc(WD_DOWN)}</p>`;return}
  if(!wdOpen){wdHost.innerHTML=`<button class="cta" type="button" data-wd-open>${esc(WT.open)}</button>`;return}
  const w=WD,v=k=>esc(w[k]);
  wdHost.innerHTML=`<div class="wdf"><p class="note">${esc(WT.intro)}</p>
  <form novalidate>
    <label class="f">${esc(WT.nameL)}<input type="text" name="name" required maxlength="120" autocomplete="name" value="${v("name")}"></label>
    <label class="f">${esc(WT.ordL)}<input type="text" name="order" required maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${v("order")}"></label>
    <label class="f">${esc(WT.emL)}<input type="email" name="email" required maxlength="160" autocomplete="email" value="${v("email")}"></label>
    <fieldset><legend>${esc(WT.itL)}</legend>
      <label class="opt"><input type="radio" name="mode" value="all"${w.mode==="all"?" checked":""}><span>${esc(WT.all)}</span></label>
      <label class="opt"><input type="radio" name="mode" value="some"${w.mode==="some"?" checked":""}><span>${esc(WT.some)}</span></label>
      <label class="f" data-list${w.mode==="some"?"":" hidden"}>${esc(WT.listL)}<textarea name="list" maxlength="6000" spellcheck="false">${v("list")}</textarea><small class="hint">${esc(WT.listP)}</small></label>
    </fieldset>
    <label class="f">${esc(WT.noteL)}<textarea name="note" maxlength="800">${v("note")}</textarea></label>
    <p class="note">${esc(WT.notice)}</p>
    <div data-wd-err aria-live="polite">${err?`<p class="err" role="alert">${esc(err)}</p>`:""}</div>
    <button class="cta" type="submit"${wdBusy?" disabled":""}>${esc(wdBusy?WT.sending:WT.btn)}</button>
  </form></div>`;
}
/* ar užsakymų programa pasiekiama (tas pats /api/public/config, kurį naudoja užsakymo forma) */
function wdCheck(){
  if(!API){wdDown=true;wdRender();return}
  /* atskira vėliavėlė: bendro užsakymo formos `api` nekeičiame, kad MRcheckout.open() vis tiek įkeltų config ir pristatymą */
  if(api===true||wdOk||wdProbe)return;
  wdProbe=get("/api/public/config").then(()=>{wdOk=true},()=>{wdProbe=null;if(!wdDone&&!wdBusy){wdDown=true;wdRender()}});
}
async function wdSubmit(f){
  if(wdBusy)return;
  const el=f.elements,fail=(k,field,extra)=>{const box=f.querySelector("[data-wd-err]");box.innerHTML='<p class="err" role="alert"></p>';box.firstChild.textContent=(WT.e[k]||WT.e.any).replace("{l}",extra||"");if(field)field.focus()};
  const name=el.name.value.trim().replace(/\s+/g," "),order=el.order.value.trim().toUpperCase(),email=el.email.value.trim();
  if(name.length<2)return fail("name",el.name);
  if(!order)return fail("order",el.order);
  if(!/^[A-Z0-9][A-Z0-9-]{2,39}$/.test(order))return fail("orderF",el.order);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>160)return fail("email",el.email);
  let items="all";
  if(WD.mode==="some"){
    const p=wdParse(el.list.value);
    if(p.empty)return fail("items",el.list);if(p.max)return fail("itemsMax",el.list);if(p.bad)return fail("itemsF",el.list,p.bad);
    items=p.items;
  }
  const extra=el.note.value.trim();
  const body={order_number:order,email,items,market:"LT",note:("Vardas, pavardė: "+name+(extra?"\n"+extra:"")).slice(0,1000)};
  wdBusy=true;wdRender();
  let r,data={};
  if(!API){wdBusy=false;wdDown=true;wdRender();return}
  try{r=await post("/api/public/withdrawals",body);data=await r.json().catch(()=>({}))}
  catch(x){wdBusy=false;wdDown=true;wdRender();return}
  wdBusy=false;
  if(r.status===201&&data&&data.ok&&data.receipt){
    wdDone={receipt:String(data.receipt),at:data.received_at};
    WD={name:"",order:"",email:"",mode:"all",list:"",note:""};wdOpen=false;
    wdRender();
    const ok=wdHost&&wdHost.querySelector(".wd-ok");if(ok)ok.focus({preventScroll:true});
    return;
  }
  /* 404/5xx be JSON – programa dar neįdiegta arba neveikia */
  if(r.status===404||r.status>=500&&!(data&&data.error)){wdDown=true;wdRender();return}
  const code=r.status===429?"rate":data&&data.error;
  const k=code==="rate"?"rate":code==="order_number"?"orderF":code==="email"?"email":code==="items"?"itemsS":"any";
  wdRender(WT.e[k]);
}
MR.mountWithdraw=function(host){
  if(!host)return;
  wdHost=host;wdDown=false;wdRender();
  if(host._wd)return;host._wd=true;
  host.addEventListener("click",e=>{if(e.target.closest("[data-wd-again]")){wdDone=null;wdRender();return}if(e.target.closest("[data-wd-open]")){wdOpen=true;wdRender();wdCheck();const i=host.querySelector("input[name=name]");if(i)i.focus()}});
  host.addEventListener("input",e=>{const n=e.target.name;if(n==="name"||n==="order"||n==="email"||n==="list"||n==="note")WD[n]=e.target.value});
  host.addEventListener("change",e=>{if(e.target.name==="mode"){WD.mode=e.target.value;const l=host.querySelector("[data-list]");if(l)l.hidden=WD.mode!=="some"}});
  host.addEventListener("submit",e=>{e.preventDefault();wdSubmit(e.target)});
};
/* skiltis jau atidaryta prieš įkeliant šį failą (pvz. adresas su #atsisakyti) */
{const h=document.getElementById("wdHost");if(h)MR.mountWithdraw(h)}
})();
