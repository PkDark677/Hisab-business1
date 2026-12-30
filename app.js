const $ = id => document.getElementById(id);
let state = null, editing = false;
const accountNames = {cash_syp:"النقدية ل.س",cash_usd:"النقدية $",sham_syp:"شام كاش ل.س",sham_usd:"شام كاش $",receivable_syp:"دين لنا ل.س",receivable_usd:"دين لنا $",payable_syp:"دين علينا ل.س",payable_usd:"دين علينا $"};
const kindNames = {accessories:"إكسسوارات",sham:"شام كاش",loan:"دين",balance:"رصيد تطبيقات / سيريتل",printing:"طباعة",repair:"صيانة موبايلات",endelus:"حوالة أندلس",other:"عملية أخرى",exchange:"صرف عملات"};
const fmt = n => new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(Number(n||0));
async function api(url, options={}) {
  const r = await fetch(url,{...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});
  let data={}; try{data=await r.json()}catch{}
  if(!r.ok) throw new Error(data.error||"تعذر تنفيذ الطلب");
  return data;
}
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2600)}
function showPage(name){document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id===name));document.querySelectorAll(".tab").forEach(t=>t.classList.toggle("active",t.dataset.page===name));if(name==="history")renderHistory()}
function renderBalances(){
  const b=state.balances;
  $("cashSyp").textContent=fmt(b.cash_syp);$("cashUsd").textContent=fmt(b.cash_usd);
  $("shamSyp").textContent=fmt(b.sham_syp);$("shamUsd").textContent=fmt(b.sham_usd);
  $("receivable").textContent=`${fmt(b.receivable_syp)} ل.س  ·  ${fmt(b.receivable_usd)} $`;
  $("payable").textContent=`${fmt(b.payable_syp)} ل.س  ·  ${fmt(b.payable_usd)} $`;
  $("rate").value=state.settings.usd_syp_rate||"";
}
function txAmount(tx){
  const cash=tx.postings.filter(p=>p.account.startsWith("cash_")||p.account.startsWith("sham_"));
  return cash.map(p=>`${p.amount>0?"+":"−"}${fmt(Math.abs(p.amount))} ${p.account.endsWith("usd")?"$":"ل.س"}`).join(" / ");
}
function txHtml(tx){
  const d=new Date(tx.created_at).toLocaleString("ar",{dateStyle:"medium",timeStyle:"short"});
  return `<article class="tx"><div class="tx-main"><div class="tx-title">${esc(tx.title)}</div><div class="tx-meta">${kindNames[tx.kind]||esc(tx.kind)} · ${d}${tx.note?` · ${esc(tx.note)}`:""}</div><div class="tx-actions"><button class="small-btn" data-edit="${tx.id}">تعديل</button><button class="small-btn" data-delete="${tx.id}">حذف</button></div></div><div class="tx-amount">${txAmount(tx)}</div></article>`;
}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function renderLists(){
  const html=state.transactions.slice(0,5).map(txHtml).join("")||'<div class="empty">لا توجد عمليات بعد</div>';
  $("recent").innerHTML=html;renderHistory();
}
function renderHistory(){
  if(!state)return;
  const q=($("search").value||"").toLowerCase();
  const rows=state.transactions.filter(t=>(t.title+" "+t.note).toLowerCase().includes(q));
  $("allTransactions").innerHTML=rows.map(txHtml).join("")||'<div class="empty">لا توجد نتائج</div>';
}
async function load(){
  state=await api("/api/bootstrap");renderBalances();renderLists();
  if(!state.hasSetup)$("setupDialog").showModal();
}
const directions={
 accessories:[["in","بيع"],["out","شراء"]],
 balance:[["in","بيع رصيد للزبون"],["out","شراء رصيد من المزوّد"]],
 printing:[["in","دخل طباعة"]],
 repair:[["in","قبض أجرة تصليح"],["out","شراء قطع أو أدوات"]],
 endelus:[["in","الزبون أرسل حوالة"],["out","استلام حوالة للزبون"]],
 other:[["in","دخل آخر"],["out","خرج آخر"]],
 sham:[["customer_buys","الزبون يشتري شام كاش"],["shop_buys","المحل يشتري شام كاش"]],
 loan:[["lend","دين لنا (أقرضنا شخصاً)"],["collect","استرداد دين لنا"],["borrow","دين علينا (استلفنا)"],["repay","سداد دين علينا"]]
};
function updateDirections(){
 const kind=$("kind").value, opts=directions[kind]||directions.other;
 $("direction").innerHTML=opts.map(([v,l])=>`<option value="${v}">${l}</option>`).join("");
 $("wallet").disabled=kind==="sham"||kind==="loan";
 $("normalFields").style.display=kind==="sham"||kind==="loan"?"grid":"grid";
}
function openNew(){
 editing=false;$("transactionForm").reset();$("editId").value="";$("transactionHeading").textContent="عملية جديدة";
 $("kind").value="accessories";updateDirections();$("transactionDialog").showModal();
}
function openEdit(id){
 const tx=state.transactions.find(t=>t.id===id);if(!tx)return;
 // Editing an existing ledger movement is supported for standard single-account operations.
 // For complex paired postings, load the recorded movement values conservatively.
 editing=true;$("transactionForm").reset();$("editId").value=id;$("transactionHeading").textContent="تعديل العملية";
 $("kind").value=tx.kind;updateDirections();$("title").value=tx.title;$("note").value=tx.note||"";
 const p=tx.postings.find(x=>x.account.startsWith("cash_")||x.account.startsWith("sham_"));
 if(tx.kind==="sham"){$("direction").value=(p&&p.amount>0)?"customer_buys":"shop_buys";$("currency").value=p?.account.endsWith("usd")?"usd":"syp";$("amount").value=Math.abs(p?.amount||0)}
 else if(tx.kind==="loan"){
   const rec=tx.postings.find(x=>x.account.startsWith("receivable_")), pay=tx.postings.find(x=>x.account.startsWith("payable_"));
   $("direction").value=rec?(rec.amount>0?"lend":"collect"):(pay?(pay.amount>0?"borrow":"repay"):"lend");
   const cur=(rec||pay||p)?.account.endsWith("usd")?"usd":"syp";$("currency").value=cur;$("amount").value=Math.abs((rec||pay)?.amount||0);
 } else if(tx.kind==="exchange"){
   const from=tx.postings.find(x=>x.amount<0),to=tx.postings.find(x=>x.amount>0);
   $("fromWallet").value=from?.account.startsWith("sham")?"sham":"cash";$("fromCurrency").value=from?.account.endsWith("usd")?"usd":"syp";
   $("fromAmount").value=Math.abs(from?.amount||0);$("toWallet").value=to?.account.startsWith("sham")?"sham":"cash";$("toCurrency").value=to?.account.endsWith("usd")?"usd":"syp";$("toAmount").value=to?.amount||0;
 }
 else { $("direction").value=p?.amount>0?"in":"out";$("currency").value=p?.account.endsWith("usd")?"usd":"syp";$("wallet").value=p?.account.startsWith("sham")?"sham":"cash";$("amount").value=Math.abs(p?.amount||0)}
 $("transactionDialog").showModal();
}
async function saveTransaction(e){
 e.preventDefault();
 const kind=$("kind").value;
 const b={kind,title:$("title").value,note:$("note").value,direction:$("direction").value,amount:Number($("amount").value),currency:$("currency").value,wallet:$("wallet").value};
 if(kind==="exchange")Object.assign(b,{fromWallet:$("fromWallet").value,fromCurrency:$("fromCurrency").value,fromAmount:Number($("fromAmount").value),toWallet:$("toWallet").value,toCurrency:$("toCurrency").value,toAmount:Number($("toAmount").value)});
 try{
   const id=$("editId").value;
   await api(id?`/api/transactions/${id}`:"/api/transactions",{method:id?"PUT":"POST",body:JSON.stringify(b)});
   $("transactionDialog").close();await load();toast(id?"تم تعديل العملية":"تم حفظ العملية");
 }catch(err){toast(err.message)}
}
async function deleteTx(id){
 if(!confirm("هل تريد حذف هذه العملية؟ سيتم تحديث الأرصدة تلقائياً."))return;
 try{await api(`/api/transactions/${id}`,{method:"DELETE"});await load();toast("تم حذف العملية")}catch(e){toast(e.message)}
}
document.addEventListener("click",e=>{
 const tab=e.target.closest("[data-page]");if(tab)showPage(tab.dataset.page);
 const go=e.target.closest("[data-goto]");if(go)showPage(go.dataset.goto);
 const ed=e.target.closest("[data-edit]");if(ed)openEdit(Number(ed.dataset.edit));
 const del=e.target.closest("[data-delete]");if(del)deleteTx(Number(del.dataset.delete));
});
$("addBtn").onclick=openNew;$("kind").onchange=updateDirections;$("closeDialog").onclick=()=>$("transactionDialog").close();
$("transactionForm").onsubmit=saveTransaction;$("search").oninput=renderHistory;$("refresh").onclick=()=>load().catch(e=>toast(e.message));
$("saveRate").onclick=async()=>{try{await api("/api/settings/rate",{method:"PUT",body:JSON.stringify({rate:Number($("rate").value)})});state=await api("/api/bootstrap");toast("تم حفظ سعر الصرف")}catch(e){toast(e.message)}};
$("doExchange").onclick=async()=>{
 const b={kind:"exchange",title:"صرف عملات",note:$("exchangeNote").value,fromWallet:$("fromWallet").value,fromCurrency:$("fromCurrency").value,fromAmount:Number($("fromAmount").value),toWallet:$("toWallet").value,toCurrency:$("toCurrency").value,toAmount:Number($("toAmount").value)};
 try{await api("/api/transactions",{method:"POST",body:JSON.stringify(b)});$("exchangeNote").value="";$("fromAmount").value="";$("toAmount").value="";await load();toast("تم تسجيل عملية الصرف")}catch(e){toast(e.message)}
};
$("setupForm").onsubmit=async e=>{
 e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());
 try{await api("/api/setup",{method:"POST",body:JSON.stringify(data)});$("setupDialog").close();await load();toast("تم حفظ الأرصدة الافتتاحية")}catch(err){toast(err.message)}
};
load().catch(e=>toast(e.message));
