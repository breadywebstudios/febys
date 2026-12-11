if (document.body.classList.contains("admin-page")) {
/* ============================================================
   CONNECTION — same Supabase project as the customer site.
   The publishable key is safe in the browser; row-level security
   only lets emails on the febys.admins list change anything.
   ============================================================ */
const { SUPABASE_URL, SUPABASE_KEY } = window.FEBYS_SITE;
const BUCKET = "febys-menu";

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { db: { schema: "febys" } });

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = n => "AED " + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
let toastT;
function toast(t, err){ const el=$("#toast"); el.textContent=t; el.classList.toggle("err",!!err); el.classList.add("show"); clearTimeout(toastT); toastT=setTimeout(()=>el.classList.remove("show"), err?4200:2200); }
function fail(e, what){
  console.error(e);
  const message=e?.message || "Something went wrong";
  const detail=/failed to fetch|networkerror/i.test(message)
    ? "Network request failed. Check your connection and admin sign-in, then reload and retry."
    : message;
  toast((what?what+": ":"") + detail, true);
}
const ICON = {
  up:'<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down:'<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  edit:'<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
  del:'<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  x:'<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

/* ---------- state ---------- */
const S = { user:null, cats:[], items:[], settings:null, admins:[], cat:null, tab:"orders", orders:[], ofilter:"all", oq:"" };

/* ============================================================
   AUTH
   ============================================================ */
let loginMode = "signin"; // signin | signup | reset
function setLoginMode(m){
  loginMode = m;
  $("#pwWrap").classList.toggle("hidden", m==="reset");
  $("#pwWrap input").required = m!=="reset";
  $("#pwWrap input").autocomplete = m==="signup" ? "new-password" : "current-password";
  $("#loginBtn").textContent = {signin:"Sign in", signup:"Create account", reset:"Send reset link"}[m];
  $("#loginSub").textContent = {signin:"Sign in to manage the Febys menu.", signup:"Use the email an admin added, then choose a password.", reset:"We'll email you a link to set a new password."}[m];
  $("#modeBack").classList.toggle("hidden", m==="signin");
  $("#modeReset").classList.toggle("hidden", m!=="signin");
  $("#loginMsg").innerHTML = "";
}
$("#modeBack").onclick = () => setLoginMode("signin");
$("#modeReset").onclick = () => setLoginMode("reset");

$("#loginForm").onsubmit = async e => {
  e.preventDefault();
  const fd = new FormData(e.target), email = fd.get("email").trim().toLowerCase(), password = fd.get("password");
  const btn = $("#loginBtn"); btn.disabled = true; $("#loginMsg").innerHTML = "";
  const show = (t, ok) => $("#loginMsg").innerHTML = `<div class="msg ${ok?"ok":"err"}">${esc(t)}</div>`;
  try{
    if(loginMode==="signin"){
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if(error) throw error;
    } else if(loginMode==="signup"){
      const { data, error } = await sb.auth.signUp({ email, password, options:{ data:{ app:"febys" }, emailRedirectTo: location.href.split("#")[0] } });
      if(error) throw error;
      if(!data.session) show("Check your email to confirm your account, then come back and sign in.", true);
    } else {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0] });
      if(error) throw error;
      show("If that email has an account, a reset link is on its way.", true);
    }
  }catch(err){ show(err.message === "Invalid login credentials" ? "Wrong email or password." : err.message); }
  btn.disabled = false;
};

let routedFor; // avoid reloading on token refreshes / tab refocus
sb.auth.onAuthStateChange((event, session) => {
  // defer: calling Supabase inside this callback can stall the client
  setTimeout(() => {
    if(event === "PASSWORD_RECOVERY") return askNewPassword();
    const uid = session?.user?.id || null;
    if(!["INITIAL_SESSION","SIGNED_IN","SIGNED_OUT"].includes(event) || (uid && uid === routedFor)) return;
    routedFor = uid;
    route(session);
  }, 0);
});
async function route(session){
  S.user = session?.user || null;
  ["#loginView","#deniedView","#appView"].forEach(v=>$(v).classList.add("hidden"));
  if(!S.user){ $("#loginView").classList.remove("hidden"); return; }
  const { data, error } = await sb.rpc("is_admin");
  if(error){ $("#loginView").classList.remove("hidden"); $("#loginMsg").innerHTML = `<div class="msg err">${esc(error.message)}</div>`; return; }
  if(!data){ $("#deniedEmail").textContent = S.user.email; $("#deniedView").classList.remove("hidden"); return; }
  $("#who").textContent = S.user.email;
  $("#appView").classList.remove("hidden");
  await loadAll();
}
$("#signOut").onclick = $("#deniedOut").onclick = () => sb.auth.signOut();

function askNewPassword(){
  modal(`<div class="mh"><h3>Set a new password</h3></div>
    <div class="mb"><label class="f">New password<input type="password" id="np" minlength="6" autocomplete="new-password"></label></div>
    <div class="mf"><button class="btn" id="npSave">Save password</button></div>`);
  $("#npSave").onclick = async () => {
    const { error } = await sb.auth.updateUser({ password: $("#np").value });
    if(error) return fail(error);
    closeModal(); toast("Password updated");
  };
}

/* ============================================================
   DATA
   ============================================================ */
async function loadAll(){
  $("#tab-menu").innerHTML = `<div class="loading">Loading menu…</div>`;
  const [c, i, s] = await Promise.all([
    sb.from("categories").select("*").order("sort").order("id"),
    sb.from("menu_items").select("*").order("sort").order("id"),
    sb.from("settings").select("*").eq("id",1).single()
  ]);
  if(c.error || i.error || s.error){ fail(c.error||i.error||s.error, "Couldn't load"); $("#tab-menu").innerHTML = `<div class="empty">Couldn't load the menu. ${esc((c.error||i.error||s.error).message)}</div>`; return; }
  S.cats = c.data; S.items = i.data; S.settings = s.data;
  if(!S.cat || !S.cats.find(x=>x.id===S.cat)) S.cat = S.cats[0]?.id ?? null;
  await loadOrders(true);
  renderTab();
  startOrderPolling();
}
const itemsOf = cid => S.items.filter(i=>i.category_id===cid).sort((a,b)=>a.sort-b.sort||a.id-b.id);
function priceText(it){
  if(it.variants?.length){
    const p = it.variants.map(v=>Number(v.price)).filter(n=>!isNaN(n));
    return p.length ? `${it.variants.length} sizes · from ${money(Math.min(...p))}` : `${it.variants.length} sizes`;
  }
  return it.price==null ? "Price on request" : money(it.price);
}

/* ============================================================
   TABS
   ============================================================ */
document.querySelectorAll("nav.tabs button").forEach(b => b.onclick = () => {
  S.tab = b.dataset.tab === "orders" && S.tab === "orders" ? null : b.dataset.tab;
  document.querySelectorAll("nav.tabs button").forEach(x=>x.classList.toggle("on", x.dataset.tab===S.tab));
  renderTab();
});
function renderTab(){
  ["orders","menu","reviews","gallery","settings","admins"].forEach(t => $("#tab-"+t).classList.toggle("hidden", t!==S.tab));
  if(S.tab==="gallery") renderGalleryTab();
  if(S.tab==="reviews") renderReviewsTab();
  if(S.tab==="orders") renderOrders();
  if(S.tab==="menu") renderMenu();
  if(S.tab==="settings") renderSettings();
  if(S.tab==="admins") renderAdmins();
}

/* ============================================================
   MENU TAB
   ============================================================ */
function renderMenu(){
  const cat = S.cats.find(c=>c.id===S.cat);
  const items = cat ? itemsOf(cat.id) : [];
  const shown = S.items.filter(i=>i.active).length;
  $("#tab-menu").innerHTML = `
    <div class="head">
      <div><h2>Menu</h2><p>${S.items.length} items · ${shown} showing on the site. Changes go live as soon as you save.</p></div>
      ${cat ? `<button class="btn" id="addItem">+ Add item</button>` : ""}
    </div>
    <div class="layout">
      <aside class="panel cats">
        <h3>Categories</h3>
        ${S.cats.map(c=>`<div class="cat ${c.id===S.cat?"on":""} ${c.active?"":"off"}" data-cat="${c.id}"><span class="name">${esc(c.name)}</span><span class="n">${itemsOf(c.id).length}</span></div>`).join("")}
        <div class="foot"><button class="btn ghost sm" id="addCat">+ New category</button></div>
      </aside>
      <section>
        ${cat ? `
        <div class="panel cat-info">
          <div class="t"><h3>${esc(cat.name)} ${cat.active?"":`<span class="pill hid">Hidden</span>`}</h3><p>${esc(cat.note||"No subtitle")}</p></div>
          <div class="acts">
            <button class="icon" title="Move up" data-catmove="-1" ${S.cats[0]?.id===cat.id?"disabled":""}>${ICON.up}</button>
            <button class="icon" title="Move down" data-catmove="1" ${S.cats.at(-1)?.id===cat.id?"disabled":""}>${ICON.down}</button>
            <button class="btn ghost sm" id="editCat">Edit category</button>
          </div>
        </div>
        <div class="items">
          ${items.length ? items.map((it,ix)=>`
            <div class="row ${it.active?"":"off"}" data-id="${it.id}">
              <div class="thumb ${it.tone}">${it.photo_url?`<img src="${esc(it.photo_url)}" alt="">`:esc(it.name.split(" ")[0])}</div>
              <div>
                <div class="nm">${esc(it.name)} ${it.badge?`<span class="pill">${esc(it.badge)}</span>`:""} ${it.active?"":`<span class="pill hid">Hidden</span>`}</div>
                <div class="meta">${esc(priceText(it))}${it.pax?` · ${esc(it.pax)}`:""}${it.includes?.length?` · ${it.includes.length} inclusions`:""}</div>
              </div>
              <div class="acts">
                <label class="switch" title="${it.active?"Showing on site":"Hidden from site"}"><input type="checkbox" data-toggle="${it.id}" ${it.active?"checked":""}><span></span></label>
                <button class="icon" title="Move up" data-move="${it.id}" data-dir="-1" ${ix===0?"disabled":""}>${ICON.up}</button>
                <button class="icon" title="Move down" data-move="${it.id}" data-dir="1" ${ix===items.length-1?"disabled":""}>${ICON.down}</button>
                <button class="icon" title="Edit" data-edit="${it.id}">${ICON.edit}</button>
                <button class="icon" title="Delete" data-del="${it.id}">${ICON.del}</button>
              </div>
            </div>`).join("") : `<div class="empty">No items in this category yet.<br><br><button class="btn" id="addItem2">+ Add the first item</button></div>`}
        </div>` : `<div class="empty">No categories yet. Create one to start adding items.</div>`}
      </section>
    </div>`;
  const tm = $("#tab-menu");
  tm.querySelectorAll("[data-cat]").forEach(el=>el.onclick=()=>{ S.cat=+el.dataset.cat; renderMenu(); });
  $("#addCat").onclick = () => editCategory(null);
  if(cat){
    $("#editCat").onclick = () => editCategory(cat);
    ($("#addItem")||{}).onclick = () => editItem(null);
    if($("#addItem2")) $("#addItem2").onclick = () => editItem(null);
    tm.querySelectorAll("[data-catmove]").forEach(b=>b.onclick=()=>moveCategory(cat, +b.dataset.catmove));
    tm.querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>editItem(S.items.find(i=>i.id===+b.dataset.edit)));
    tm.querySelectorAll("[data-del]").forEach(b=>b.onclick=()=>deleteItem(S.items.find(i=>i.id===+b.dataset.del)));
    tm.querySelectorAll("[data-move]").forEach(b=>b.onclick=()=>moveItem(+b.dataset.move, +b.dataset.dir));
    tm.querySelectorAll("[data-toggle]").forEach(b=>b.onchange=()=>toggleItem(+b.dataset.toggle, b.checked));
  }
}

async function toggleItem(id, on){
  const { error } = await sb.from("menu_items").update({ active:on }).eq("id", id);
  if(error){ fail(error,"Couldn't update"); return renderMenu(); }
  S.items.find(i=>i.id===id).active = on;
  renderMenu(); toast(on ? "Now showing on the site" : "Hidden from the site");
}

async function persistOrder(table, rows){
  // write sort = position for every row in the group
  const results = await Promise.all(rows.map((r,ix)=> r.sort===ix ? null : sb.from(table).update({ sort:ix }).eq("id", r.id)));
  const err = results.find(r=>r?.error)?.error;
  if(err) throw err;
  rows.forEach((r,ix)=>r.sort=ix);
}
async function moveItem(id, dir){
  const it = S.items.find(i=>i.id===id), list = itemsOf(it.category_id);
  const ix = list.indexOf(it), j = ix+dir; if(j<0||j>=list.length) return;
  [list[ix], list[j]] = [list[j], list[ix]];
  try{ await persistOrder("menu_items", list); renderMenu(); }catch(e){ fail(e,"Couldn't reorder"); loadAll(); }
}
async function moveCategory(cat, dir){
  const list = [...S.cats], ix = list.indexOf(cat), j = ix+dir; if(j<0||j>=list.length) return;
  [list[ix], list[j]] = [list[j], list[ix]];
  try{ await persistOrder("categories", list); S.cats = list; renderMenu(); }catch(e){ fail(e,"Couldn't reorder"); loadAll(); }
}
async function deleteItem(it){
  confirmBox(`Delete “${it.name}”?`, "This removes it from the menu for good. To take it off the site for now, use the switch to hide it instead.", "Delete item", async () => {
    const { error } = await sb.from("menu_items").delete().eq("id", it.id);
    if(error) return fail(error,"Couldn't delete");
    if(it.photo_url) removePhotoFile(it.photo_url);
    S.items = S.items.filter(i=>i.id!==it.id); renderMenu(); toast("Item deleted");
  });
}

/* ---------- category editor ---------- */
function editCategory(cat){
  const isNew = !cat; cat = cat || { name:"", note:"", active:true };
  const count = cat.id ? itemsOf(cat.id).length : 0;
  modal(`
    <div class="mh"><h3>${isNew?"New category":"Edit category"}</h3><button class="x" data-close>×</button></div>
    <div class="mb">
      <label class="f">Name<input type="text" id="cName" value="${esc(cat.name)}" placeholder="e.g. Desserts"></label>
      <label class="f">Subtitle <small>Short line shown next to the category name</small><input type="text" id="cNote" value="${esc(cat.note)}" placeholder="e.g. Sweet endings"></label>
      <label class="check"><span class="switch"><input type="checkbox" id="cActive" ${cat.active?"checked":""}><span></span></span> Show this category on the site</label>
    </div>
    <div class="mf">
      ${!isNew ? `<button class="btn danger sm" id="cDel" ${count?`disabled title="Move or delete its ${count} items first"`:""}>Delete category</button>` : ""}
      <div class="grow"></div>
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn" id="cSave">${isNew?"Create":"Save"}</button>
    </div>`);
  $("#cName").focus();
  $("#cSave").onclick = async () => {
    const name = $("#cName").value.trim(); if(!name) return toast("Give the category a name", true);
    const row = { name, note: $("#cNote").value.trim() || null, active: $("#cActive").checked };
    let res;
    if(isNew){
      row.slug = name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"") + "-" + Date.now().toString(36).slice(-4);
      row.sort = S.cats.length ? Math.max(...S.cats.map(c=>c.sort))+1 : 0;
      res = await sb.from("categories").insert(row).select().single();
    } else res = await sb.from("categories").update(row).eq("id", cat.id).select().single();
    if(res.error) return fail(res.error, "Couldn't save");
    if(isNew){ S.cats.push(res.data); S.cat = res.data.id; } else Object.assign(cat, res.data);
    closeModal(); renderMenu(); toast(isNew ? "Category created" : "Category saved");
  };
  if($("#cDel")) $("#cDel").onclick = async () => {
    const { error } = await sb.from("categories").delete().eq("id", cat.id);
    if(error) return fail(error, "Couldn't delete");
    S.cats = S.cats.filter(c=>c.id!==cat.id); S.cat = S.cats[0]?.id ?? null;
    closeModal(); renderMenu(); toast("Category deleted");
  };
}

/* ---------- item editor ---------- */
function editItem(it){
  const isNew = !it;
  const d = it ? structuredClone(it) : { category_id:S.cat, name:"", pax:"", description:"", includes:[], price:null, variants:[], badge:"", tone:(S.items.find(i=>i.category_id===S.cat)?.tone)||"g1", photo_url:null, active:true };
  let mode = d.variants?.length ? "sizes" : d.price==null && !isNew ? "ask" : "fixed";
  let photoFile = null, removePhoto = false, photoSource = null, photoLook = null;

  modal(`
    <div class="mh"><h3>${isNew?"Add item":"Edit item"}</h3><button class="x" data-close>×</button></div>
    <div class="mb">
      <div class="two">
        <label class="f">Name<input type="text" id="iName" value="${esc(d.name)}" placeholder="e.g. Combo 7"></label>
        <label class="f">Category<select id="iCat">${S.cats.map(c=>`<option value="${c.id}" ${c.id===d.category_id?"selected":""}>${esc(c.name)}</option>`).join("")}</select></label>
      </div>
      <div class="f" style="display:grid;gap:6px;font-size:13px;font-weight:500;color:var(--ink-2)">Price
        <div class="seg" id="iMode">
          <button type="button" data-m="fixed">Fixed price</button>
          <button type="button" data-m="sizes">Sizes / options</button>
          <button type="button" data-m="ask">Price on request</button>
        </div>
      </div>
      <div id="pFixed"><label class="f">Price (AED)<input type="number" id="iPrice" min="0" step="0.5" value="${d.price??""}" placeholder="e.g. 450"></label></div>
      <div id="pSizes" style="display:grid;gap:8px">
        <div class="vrow vhead"><span>Option</span><span>Price (AED)</span><span class="rng">Show as range <small>(optional)</small></span><span></span></div>
        <div id="vList" style="display:grid;gap:8px"></div>
        <div><button type="button" class="btn ghost sm" id="vAdd">+ Add option</button></div>
      </div>
      <div id="pAsk" class="msg ok">Customers can add it to an inquiry, and you confirm the price on WhatsApp.</div>

      <div class="two">
        <label class="f">Serves <small>Optional, e.g. 10–12 pax</small><input type="text" id="iPax" value="${esc(d.pax)}"></label>
        <label class="f">Badge <small>Optional, e.g. Popular</small><input type="text" id="iBadge" value="${esc(d.badge)}"></label>
      </div>
      <label class="f">Description <small>Optional short line</small><textarea id="iDesc" rows="2">${esc(d.description)}</textarea></label>
      <label class="f">What's included <small>One per line, shown as a list</small><textarea id="iInc" rows="5" placeholder="1 kilo Lechon Roll&#10;Feby's Fried Chicken">${esc((d.includes||[]).join("\n"))}</textarea></label>

      <div class="f" style="display:grid;gap:8px;font-size:13px;font-weight:500;color:var(--ink-2)">Photo
        <div class="photo">
          <div class="pv ${d.tone}" id="pv"></div>
          <div style="display:grid;gap:8px">
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <label class="btn ghost sm" style="cursor:pointer">Upload photo<input type="file" id="iFile" accept="image/jpeg,image/png,image/webp" hidden></label>
              <button type="button" class="btn ghost sm" id="iAdjust">Adjust photo</button>
              <button type="button" class="btn ghost sm" id="iNoPhoto">Remove photo</button>
            </div>
            <div style="font-weight:400;color:var(--muted)" id="iPhotoNote">Each photo opens in the editor: crop, recentre, zoom and a warm food look.</div>
            <div style="font-weight:400;color:var(--muted)">No photo? The card uses this colour instead:</div>
            <div class="tones" id="iTone">${["g1","g2","g3","g4"].map(t=>`<button type="button" class="${t} ${t===d.tone?"on":""}" data-t="${t}" title="${t}"></button>`).join("")}</div>
          </div>
        </div>
      </div>
      <label class="check"><span class="switch"><input type="checkbox" id="iActive" ${d.active?"checked":""}><span></span></span> Show on the site</label>
    </div>
    <div class="mf">
      <div class="grow"></div>
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn" id="iSave">${isNew?"Add item":"Save changes"}</button>
    </div>`);

  const paintMode = () => {
    $("#iMode").querySelectorAll("button").forEach(b=>b.classList.toggle("on", b.dataset.m===mode));
    $("#pFixed").classList.toggle("hidden", mode!=="fixed");
    $("#pSizes").classList.toggle("hidden", mode!=="sizes");
    $("#pAsk").classList.toggle("hidden", mode!=="ask");
    if(mode==="sizes" && !d.variants.length){ d.variants.push({label:"",price:""}); paintVariants(); }
  };
  const paintVariants = () => {
    $("#vList").innerHTML = d.variants.map((v,i)=>`
      <div class="vrow" data-v="${i}">
        <input type="text" data-k="label" value="${esc(v.label)}" placeholder="e.g. 8 kilos">
        <input type="number" data-k="price" min="0" step="0.5" value="${v.price??""}" placeholder="900">
        <input type="text" class="rng" data-k="range" value="${esc(v.range||"")}" placeholder="e.g. 150–200">
        <button type="button" class="icon" data-vdel="${i}" title="Remove">${ICON.x}</button>
      </div>`).join("");
    $("#vList").querySelectorAll("input").forEach(inp=>inp.oninput=()=>{ d.variants[+inp.closest(".vrow").dataset.v][inp.dataset.k] = inp.value; });
    $("#vList").querySelectorAll("[data-vdel]").forEach(b=>b.onclick=()=>{ d.variants.splice(+b.dataset.vdel,1); paintVariants(); });
  };
  const paintPhoto = () => {
    const src = photoFile ? URL.createObjectURL(photoFile) : (!removePhoto && d.photo_url);
    $("#pv").className = "pv " + d.tone;
    $("#pv").innerHTML = src ? `<img src="${esc(src)}" alt="">` : esc((($("#iName")?.value)||"Febys").split(" ")[0]);
    $("#iNoPhoto").classList.toggle("hidden", !src);
    $("#iAdjust").classList.toggle("hidden", !src);
  };
  // source = the original file (kept so re-adjusting never re-crops an already cropped photo)
  const editPhoto = async (source, look) => {
    const r = await photoEditor(source, { kind:"item", aspect:1, lockAspect:"Square — exactly how it appears on the menu card", title:$("#iName").value.trim(), look });
    if(!r) return;
    photoSource = source; photoLook = r.look; photoFile = r.blob; removePhoto = false;
    paintPhoto(); $("#iPhotoNote").textContent = photoReadyNote(r.blob) + " — saved when you save the item.";
  };
  $("#iMode").querySelectorAll("button").forEach(b=>b.onclick=()=>{ mode=b.dataset.m; paintMode(); });
  $("#vAdd").onclick = () => { d.variants.push({label:"",price:""}); paintVariants(); };
  $("#iTone").querySelectorAll("button").forEach(b=>b.onclick=()=>{ d.tone=b.dataset.t; $("#iTone").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); paintPhoto(); });
  $("#iFile").onchange = e => { const f=e.target.files[0]; e.target.value=""; if(f) editPhoto(f); };
  $("#iAdjust").onclick = async () => {
    if(photoSource) return editPhoto(photoSource, photoLook);
    // photos uploaded through this editor already have the look baked in, so start those neutral
    const graded = /\/object\/public\//.test(d.photo_url);
    try{ editPhoto(await fetchPhoto(d.photo_url), graded ? { warmth:0, bright:0, vibrance:0 } : undefined); }
    catch(e){ fail(e, "Couldn't open the photo"); }
  };
  $("#iNoPhoto").onclick = () => { photoFile=null; photoSource=null; removePhoto=true; $("#iFile").value=""; paintPhoto(); };
  $("#iName").oninput = paintPhoto;
  paintVariants(); paintMode(); paintPhoto(); $("#iName").focus();

  $("#iSave").onclick = async () => {
    const btn = $("#iSave");
    const name = $("#iName").value.trim(); if(!name) return toast("Give the item a name", true);
    const row = {
      category_id: +$("#iCat").value, name,
      pax: $("#iPax").value.trim() || null,
      badge: $("#iBadge").value.trim() || null,
      description: $("#iDesc").value.trim() || null,
      includes: $("#iInc").value.split("\n").map(s=>s.trim()).filter(Boolean),
      tone: d.tone, active: $("#iActive").checked,
      price: null, variants: []
    };
    if(mode==="fixed"){
      const p = parseFloat($("#iPrice").value);
      if(isNaN(p) || p<0) return toast("Enter a price, or choose “Price on request”", true);
      row.price = p;
    } else if(mode==="sizes"){
      const vs = d.variants.map(v=>({ label:String(v.label||"").trim(), price:parseFloat(v.price), range:String(v.range||"").trim() }))
                           .filter(v=>v.label || !isNaN(v.price));
      if(!vs.length) return toast("Add at least one option with a price", true);
      if(vs.some(v=>!v.label || isNaN(v.price) || v.price<0)) return toast("Each option needs a name and a price", true);
      row.variants = vs.map(v=> v.range ? v : { label:v.label, price:v.price });
    }
    btn.disabled = true; btn.textContent = "Saving…";
    try{
      const oldPhoto = d.photo_url;
      if(photoFile){ row.photo_url = await uploadPhoto(photoFile); }
      else if(removePhoto){ row.photo_url = null; }
      let res;
      if(isNew){
        const sibs = itemsOf(row.category_id);
        row.sort = sibs.length ? Math.max(...sibs.map(s=>s.sort))+1 : 0;
        res = await sb.from("menu_items").insert(row).select().single();
      } else {
        if(row.category_id !== it.category_id){ const sibs = itemsOf(row.category_id); row.sort = sibs.length ? Math.max(...sibs.map(s=>s.sort))+1 : 0; }
        res = await sb.from("menu_items").update(row).eq("id", it.id).select().single();
      }
      if(res.error) throw res.error;
      if(oldPhoto && (photoFile || removePhoto) && oldPhoto !== res.data.photo_url) removePhotoFile(oldPhoto);
      if(isNew) S.items.push(res.data); else Object.assign(S.items.find(i=>i.id===it.id), res.data);
      S.cat = res.data.category_id;
      closeModal(); renderMenu(); toast(isNew ? "Item added" : "Changes saved");
    }catch(e){ fail(e, "Couldn't save"); btn.disabled=false; btn.textContent = isNew?"Add item":"Save changes"; }
  };
}

/* ============================================================
   PHOTOS — editor (crop / recentre / zoom), warm "food look",
   and size optimisation before anything is stored.
   ============================================================ */
// Longest side in px and the file-size budget per kind of photo.
const PHOTO_OUT = {
  item:    { max:1400, target:350*1024 },   // menu cards + full-size view
  review:  { max:1200, target:300*1024 },
  gallery: { max:1800, target:550*1024 }
};
const LOOK_DEFAULT = { warmth:55, bright:6, vibrance:35 };   // warm, appetising starting point
const MAX_SOURCE_BYTES = 30*1024*1024;

let webpOK = null;
async function canWebp(){
  if(webpOK === null){
    const c = document.createElement("canvas"); c.width = c.height = 2;
    const b = await new Promise(r => c.toBlob(r, "image/webp", .8));
    webpOK = b?.type === "image/webp";
  }
  return webpOK;
}
const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const toBlob = (c, type, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Couldn't compress this photo")), type, q));

// High-quality downscale: halve step by step, then a final high-quality draw.
function drawScaled(src, sx, sy, sw, sh, ow, oh){
  let cur = src, cx = sx, cy = sy, cw = sw, ch = sh;
  while(cw > ow*2 && ch > oh*2){
    const c = newCanvas(cw/2, ch/2), g = c.getContext("2d");
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(cur, cx, cy, cw, ch, 0, 0, c.width, c.height);
    cur = c; cx = cy = 0; cw = c.width; ch = c.height;
  }
  const out = newCanvas(ow, oh), g = out.getContext("2d", { willReadFrequently:true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  g.drawImage(cur, cx, cy, cw, ch, 0, 0, out.width, out.height);
  return out;
}

// Soft background for a zoomed-out photo: the photo itself, cover-fitted and heavily blurred, slightly dimmed.
function blurFill(ctx, src, w, h){
  const sw = src.width, sh = src.height, sc = Math.max(w/sw, h/sh), cw = w/sc, ch = h/sc;
  const m = Math.max(w, h), tiny = drawScaled(src, (sw - cw)/2, (sh - ch)/2, cw, ch, Math.max(2, w/m*28), Math.max(2, h/m*28));
  const mid = newCanvas(tiny.width*4, tiny.height*4), mg = mid.getContext("2d");
  mg.imageSmoothingEnabled = true; mg.imageSmoothingQuality = "high"; mg.drawImage(tiny, 0, 0, mid.width, mid.height);
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(mid, 0, 0, w, h);
  ctx.fillStyle = "rgba(0,0,0,.1)"; ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Food look: warmer whites and highlights, gentle lift, richer (not garish) colour.
function applyLook(ctx, w, h, look){
  const wa = look.warmth/100, br = look.bright/100, vi = look.vibrance/100;
  if(!wa && !br && !vi) return;
  const im = ctx.getImageData(0, 0, w, h), d = im.data;
  const con = 1 + .08*vi + .03*wa;
  const lut = mul => { const t = new Uint8ClampedArray(256);
    for(let v = 0; v < 256; v++){ let x = br >= 0 ? v + (255-v)*br*.55 : v*(1 + br*.55); x = ((x*mul) - 128)*con + 128; t[v] = x; }
    return t; };
  const lr = lut(1 + .075*wa), lg = lut(1 + .02*wa), lb = lut(1 - .10*wa);
  const vs = vi*.7;
  for(let i = 0; i < d.length; i += 4){
    let r = d[i], g = d[i+1], b = d[i+2];
    if(vs){
      const mx = r>g ? (r>b?r:b) : (g>b?g:b), mn = r<g ? (r<b?r:b) : (g<b?g:b);
      const avg = (r+g+b)/3, k = vs*(1 - (mx-mn)/255);   // boosts muted colours more than vivid ones
      r += (r-avg)*k; g += (g-avg)*k; b += (b-avg)*k;
      r = r<0?0:r>255?255:r|0; g = g<0?0:g>255?255:g|0; b = b<0?0:b>255?255:b|0;
    }
    d[i] = lr[r]; d[i+1] = lg[g]; d[i+2] = lb[b];
  }
  ctx.putImageData(im, 0, 0);
}

// Light sharpening to restore crispness lost in resizing.
function sharpen(ctx, w, h, amount){
  if(w < 3 || h < 3 || !amount) return;
  const im = ctx.getImageData(0, 0, w, h), s = im.data, o = new Uint8ClampedArray(s), row = w*4;
  for(let y = 1; y < h-1; y++) for(let x = 1; x < w-1; x++){
    const i = y*row + x*4;
    for(let c = 0; c < 3; c++){ const k = i+c; o[k] = s[k] + (4*s[k] - s[k-4] - s[k+4] - s[k-row] - s[k+row])*amount*.25; }
  }
  im.data.set(o); ctx.putImageData(im, 0, 0);
}

// Crop → resize → look → sharpen → WebP (JPEG fallback), best quality that fits the budget.
async function renderPhoto(bm, crop, look, out){
  const sc = Math.min(1, out.max/Math.max(crop.sw, crop.sh));
  const c = drawScaled(bm, crop.sx, crop.sy, crop.sw, crop.sh, crop.sw*sc, crop.sh*sc);
  const g = c.getContext("2d", { willReadFrequently:true });
  applyLook(g, c.width, c.height, look);
  sharpen(g, c.width, c.height, sc < .75 ? .4 : .2);
  const type = (await canWebp()) ? "image/webp" : "image/jpeg";
  let blob;
  for(const q of [.9, .86, .82, .77, .72, .66, .6]){ blob = await toBlob(c, type, q); if(blob.size <= out.target) break; }
  if(blob.size > 5*1024*1024) throw new Error("Couldn't make this photo small enough to store");
  blob.ready = true; blob.w = c.width; blob.h = c.height;
  return blob;
}
async function openBitmap(file){
  const bm = await createImageBitmap(file);
  if(bm.width*bm.height > 80e6){ bm.close(); throw new Error("This photo is too large to process"); }
  return bm;
}
// No editing: whole photo, given look (used for "upload the rest as they are").
async function autoProcess(file, look, kind){
  const bm = await openBitmap(file);
  try{ return await renderPhoto(bm, { sx:0, sy:0, sw:bm.width, sh:bm.height }, look, PHOTO_OUT[kind]); }
  finally{ bm.close(); }
}
const photoReadyNote = b => `Photo ready · ${b.w}×${b.h} px · ${Math.max(1, Math.round(b.size/1024))} KB`;

/* Opens the editor. Resolves { blob, look, rest } or null if cancelled.
   opts: kind ("item" | "review" | "gallery"), aspect (1 | 4/3 | 3/4 | "orig"), title, count, allowRest */
async function photoEditor(file, opts = {}){
  const kind = opts.kind || "item", out = PHOTO_OUT[kind];
  if(file.size > MAX_SOURCE_BYTES){ toast("That photo is too large (max 30 MB)", true); return null; }
  let bm;
  try{ bm = await openBitmap(file); }catch(e){ toast(e.message || "Couldn't open that photo", true); return null; }
  const W0 = bm.width, H0 = bm.height;
  const pk = Math.min(1, 1100/Math.max(W0, H0));                 // on-screen preview resolution
  const small = drawScaled(bm, 0, 0, W0, H0, W0*pk, H0*pk);
  // Rotation: quarter turns + fine "straighten" tilt. The working image (iw × ih) is the rotated photo
  // trimmed to the largest upright rectangle inside it, so no empty corners ever appear.
  let quarter = 0, tilt = 0, iw = W0, ih = H0, base = small, view = null, vctx = null;
  const rotAngle = () => quarter*Math.PI/2 + tilt*Math.PI/180;
  const rotated = () => quarter || tilt;
  const fitRotation = () => {
    const sw = quarter % 2 ? H0 : W0, sh = quarter % 2 ? W0 : H0, a = sw/sh, t = Math.abs(tilt)*Math.PI/180, c = Math.cos(t), s = Math.sin(t);
    iw = Math.min(sw/(c + s/a), sh/(s + c/a)); ih = iw/a;
  };
  const drawRotated = (src, k) => {
    const c = newCanvas(iw*k, ih*k), g = c.getContext("2d");
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.translate(c.width/2, c.height/2); g.rotate(rotAngle());
    g.drawImage(src, -W0*k/2, -H0*k/2, W0*k, H0*k);
    return c;
  };
  let look = { ...(opts.look || LOOK_DEFAULT) }, aspect = opts.aspect ?? 1, z = 1, cx = iw/2, cy = ih/2, fw = 0, fh = 0;
  // opts.lockAspect: the shape is fixed (e.g. square menu thumbnails), so the crop you see is exactly what shows on the site
  const ASPECTS = [["Square", 1], ["4:3", 4/3], ["3:4", 3/4], ["Original", "orig"]];
  const SLIDERS = [["warmth", "Warmth", 0, 100], ["bright", "Brightness", -40, 40], ["vibrance", "Vibrance", 0, 100]];

  const root = document.createElement("div");
  root.className = "pe-root";
  root.innerHTML = `<div class="overlay"><div class="modal pe" role="dialog" aria-modal="true" aria-label="Edit photo">
    <div class="mh"><h3>Edit photo${opts.count ? ` <small>${esc(opts.count)}</small>` : ""}</h3><button class="x" data-pe="cancel" aria-label="Close">×</button></div>
    <div class="mb">
      ${opts.title ? `<div class="pe-for">${esc(opts.title)}</div>` : ""}
      ${opts.lockAspect ? `<div class="pe-lock">${esc(opts.lockAspect)}</div>` : `<div class="seg" id="peAspect">${ASPECTS.map(([l, a]) => `<button type="button" data-a="${a}">${l}</button>`).join("")}</div>`}
      <div class="pe-stage" id="peStage"><div class="pe-frame" id="peFrame"><div class="pe-grid"></div></div></div>
      <div class="pe-hint">Drag the photo to recentre · scroll or pinch to zoom (below 1× fits the whole photo on a soft background) · use Straighten to fix a tilted angle</div>
      <div class="pe-row"><span>Zoom</span><input type="range" id="peZoom" min="0.5" max="5" step="0.01" value="1" aria-label="Zoom"><output id="peZoomOut">1.0×</output></div>
      <div class="pe-row"><span>Straighten</span><input type="range" id="peTilt" min="-20" max="20" step="0.1" value="0" aria-label="Straighten angle"><output id="peTiltOut">0°</output></div>
      <div class="pe-rot">
        <button type="button" class="btn ghost sm" id="peRotL" title="Rotate 90° left">⟲ Rotate left</button>
        <button type="button" class="btn ghost sm" id="peRotR" title="Rotate 90° right">Rotate right ⟳</button>
        <button type="button" class="btn ghost sm" id="peLevel" title="Undo the straighten angle">Level</button>
      </div>
      <div class="pe-look">
        <div class="pe-look-head"><b>Food look</b>
          <div class="pe-look-btns"><button type="button" class="btn ghost sm" id="peCompare">Hold to see original</button><button type="button" class="btn ghost sm" id="peReset">Reset</button></div></div>
        ${SLIDERS.map(([k, l, mn, mx]) => `<div class="pe-row"><span>${l}</span><input type="range" data-look="${k}" min="${mn}" max="${mx}" step="1" value="${look[k]}" aria-label="${l}"><output data-out="${k}">${look[k]}</output></div>`).join("")}
      </div>
      <div class="pe-info" id="peInfo"></div>
    </div>
    <div class="mf">
      ${opts.allowRest ? `<button type="button" class="btn ghost sm" data-pe="rest" title="Save this one, then upload the remaining photos uncropped with this look">Save &amp; upload the rest as they are</button>` : ""}
      <div class="grow"></div>
      <button type="button" class="btn ghost" data-pe="cancel">${opts.allowRest ? "Skip this photo" : "Cancel"}</button>
      <button type="button" class="btn" data-pe="save">Use photo</button>
    </div></div></div>`;
  document.body.appendChild(root);
  const $$ = s => root.querySelector(s), frame = $$("#peFrame"), stage = $$("#peStage"), zoom = $$("#peZoom");
  // rebuild the preview after a rotation change (keeps the same spot in the middle for tilt changes)
  const rebuild = (keepCentre = true) => {
    const fx = cx/iw, fy = cy/ih;
    fitRotation();
    base = rotated() ? drawRotated(small, pk) : small;
    if(!view || view.width !== base.width || view.height !== base.height){
      const nv = newCanvas(base.width, base.height);
      if(view) view.replaceWith(nv); else frame.prepend(nv);
      view = nv; vctx = nv.getContext("2d", { willReadFrequently:true });
    }
    cx = keepCentre ? fx*iw : iw/2; cy = keepCentre ? fy*ih : ih/2;
  };
  rebuild(false);
  // background shown around the photo when zoomed out below 1×
  const bg = newCanvas(2, 2), bgctx = bg.getContext("2d");
  bg.style.width = "100%"; bg.style.height = "100%"; bg.style.visibility = "hidden";
  frame.prepend(bg);

  const ar = () => aspect === "orig" ? iw/ih : aspect;
  const crop = () => {
    const A = ar(); let bw = iw, bh = ih;
    if(iw/ih > A) bw = ih*A; else bh = iw/A;
    const cw = bw/z, ch = bh/z;
    // zoomed in: the frame stays inside the photo; zoomed out: the photo stays inside the frame
    const clampC = (c, half, size) => Math.min(Math.max(c, Math.min(half, size - half)), Math.max(half, size - half));
    cx = clampC(cx, cw/2, iw); cy = clampC(cy, ch/2, ih);
    return { sx:cx - cw/2, sy:cy - ch/2, sw:cw, sh:ch };
  };
  const layout = () => {
    const A = ar(), maxW = Math.max(200, stage.clientWidth - 28), maxH = Math.min(440, Math.max(220, innerHeight*.42));
    fw = maxW; fh = fw/A; if(fh > maxH){ fh = maxH; fw = fh*A; }
    frame.style.width = fw + "px"; frame.style.height = fh + "px";
    if(bg.width !== Math.round(fw) || bg.height !== Math.round(fh)){ bg.width = Math.round(fw); bg.height = Math.round(fh); paint(); }
    root.querySelectorAll("#peAspect button").forEach(b => b.classList.toggle("on", String(aspect) === b.dataset.a));
    place();
  };
  const place = () => {
    const c = crop(), s = fw/c.sw;
    view.style.width = iw*s + "px"; view.style.height = ih*s + "px";
    view.style.transform = `translate(${-c.sx*s}px, ${-c.sy*s}px)`;
    zoom.value = z; $("#peZoomOut").textContent = z.toFixed(1) + "×";
    bg.style.visibility = z < 1 ? "visible" : "hidden";
    const k = Math.min(1, out.max/Math.max(c.sw, c.sh)), rw = Math.round(c.sw*k), rh = Math.round(c.sh*k), soft = Math.max(rw, rh) < 700;
    const info = $$("#peInfo");
    info.textContent = `Saved as ${rw}×${rh} px, compressed to about ${Math.round(out.target/1024)} KB or less.` + (soft ? " Zoomed in a lot — the photo may look soft." : "");
    info.classList.toggle("warn", soft);
  };
  let raf = 0;
  const paint = (original = false) => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { vctx.drawImage(base, 0, 0); if(!original) applyLook(vctx, view.width, view.height, look); blurFill(bgctx, view, bg.width, bg.height); });
  };
  const setZoom = (v, fx = fw/2, fy = fh/2) => {          // zoom towards the point under the finger / cursor
    const before = crop(), s0 = fw/before.sw, px = before.sx + fx/s0, py = before.sy + fy/s0;
    z = Math.min(5, Math.max(.5, v));
    const after = crop(), s1 = fw/after.sw;
    cx += px - (after.sx + fx/s1); cy += py - (after.sy + fy/s1);
    place();
  };

  // drag / pinch
  const pts = new Map(); let pinch = 0;
  frame.addEventListener("pointerdown", e => { frame.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x:e.clientX, y:e.clientY }); pinch = 0; });
  frame.addEventListener("pointermove", e => {
    const p = pts.get(e.pointerId); if(!p) return;
    if(pts.size === 1){ const s = fw/crop().sw; cx -= (e.clientX - p.x)/s; cy -= (e.clientY - p.y)/s; place(); }
    p.x = e.clientX; p.y = e.clientY;
    if(pts.size === 2){
      const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = frame.getBoundingClientRect();
      if(pinch) setZoom(z*d/pinch, (a.x + b.x)/2 - r.left, (a.y + b.y)/2 - r.top);
      pinch = d;
    }
  });
  const up = e => { pts.delete(e.pointerId); pinch = 0; };
  frame.addEventListener("pointerup", up); frame.addEventListener("pointercancel", up);
  frame.addEventListener("wheel", e => { e.preventDefault(); const r = frame.getBoundingClientRect(); setZoom(z*Math.exp(-e.deltaY*.0015), e.clientX - r.left, e.clientY - r.top); }, { passive:false });
  zoom.oninput = () => setZoom(+zoom.value);
  root.querySelectorAll("#peAspect button").forEach(b => b.onclick = () => { aspect = b.dataset.a === "orig" ? "orig" : +b.dataset.a; layout(); });

  // rotate / straighten
  const tiltIn = $$("#peTilt");
  const setTilt = v => {
    tilt = Math.round(Math.min(20, Math.max(-20, v))*10)/10;
    tiltIn.value = tilt; $$("#peTiltOut").textContent = (tilt > 0 ? "+" : "") + tilt + "°";
    rebuild(); layout(); paint();
  };
  tiltIn.oninput = () => { frame.classList.add("fine"); setTilt(+tiltIn.value); };
  tiltIn.onchange = () => frame.classList.remove("fine");
  ["pointerup", "blur"].forEach(n => tiltIn.addEventListener(n, () => frame.classList.remove("fine")));
  const turn = d => { quarter = (quarter + d + 4) % 4; rebuild(false); layout(); paint(); };
  $$("#peRotL").onclick = () => turn(-1);
  $$("#peRotR").onclick = () => turn(1);
  $$("#peLevel").onclick = () => setTilt(0);

  // look
  const syncSliders = () => SLIDERS.forEach(([k]) => { $$(`[data-look="${k}"]`).value = look[k]; $$(`[data-out="${k}"]`).textContent = look[k]; });
  root.querySelectorAll("[data-look]").forEach(inp => inp.oninput = () => { look[inp.dataset.look] = +inp.value; $$(`[data-out="${inp.dataset.look}"]`).textContent = inp.value; paint(); });
  $$("#peReset").onclick = () => { look = { ...LOOK_DEFAULT }; syncSliders(); paint(); };
  const cmp = $$("#peCompare");
  cmp.addEventListener("pointerdown", () => paint(true));
  ["pointerup", "pointerleave", "pointercancel"].forEach(n => cmp.addEventListener(n, () => paint()));

  const onResize = () => layout();
  addEventListener("resize", onResize);

  return new Promise(resolve => {
    const finish = v => { removeEventListener("resize", onResize); removeEventListener("keydown", onKey, true); bm.close(); root.remove(); resolve(v); };
    const onKey = e => { if(e.key === "Escape"){ e.stopImmediatePropagation(); finish(null); } };
    addEventListener("keydown", onKey, true);   // runs before the page's own Escape handler, so only the editor closes
    root.querySelectorAll('[data-pe="cancel"]').forEach(b => b.onclick = () => finish(null));
    root.querySelectorAll('[data-pe="save"],[data-pe="rest"]').forEach(b => b.onclick = async () => {
      root.querySelectorAll("[data-pe]").forEach(x => x.disabled = true);
      const label = b.textContent; b.textContent = "Optimising…";
      try{ let src = rotated() ? drawRotated(bm, 1) : bm, c = crop();
        if(z < 1){   // zoomed out: place the photo on its blurred background at the output size
          const k = Math.min(1, out.max/Math.max(c.sw, c.sh)), comp = newCanvas(c.sw*k, c.sh*k), g = comp.getContext("2d");
          blurFill(g, src, comp.width, comp.height);
          g.drawImage(drawScaled(src, 0, 0, iw, ih, iw*k, ih*k), -c.sx*k, -c.sy*k);
          src = comp; c = { sx:0, sy:0, sw:comp.width, sh:comp.height };
        }
        const blob = await renderPhoto(src, c, look, out); finish({ blob, look:{ ...look }, rest:b.dataset.pe === "rest" }); }
      catch(e){ toast(e.message || "Couldn't process this photo", true); b.textContent = label; root.querySelectorAll("[data-pe]").forEach(x => x.disabled = false); }
    });
    layout(); paint();
  });
}
// Re-open an already uploaded photo in the editor.
async function fetchPhoto(url){
  const r = await fetch(url, { cache:"no-store" });
  if(!r.ok) throw new Error("Couldn't load the current photo");
  return await r.blob();
}

async function uploadPhoto(blob, kind = "item"){
  if(!blob.ready) blob = await autoProcess(blob, { warmth:0, bright:0, vibrance:0 }, kind);   // safety: never store an unoptimised original
  const ext = blob.type === "image/webp" ? "webp" : "jpg";
  const path = `${kind === "review" ? "reviews" : "items"}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType:blob.type, cacheControl:"31536000" });
  if(error) throw error;
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
function removePhotoFile(url){
  const marker = `/object/public/${BUCKET}/`;
  const ix = url.indexOf(marker); if(ix<0) return;
  sb.storage.from(BUCKET).remove([decodeURIComponent(url.slice(ix+marker.length))]).catch(()=>{});
}

/* ============================================================
   REVIEWS TAB
   ============================================================ */
S.reviews = [];
const imgSrc = u => !u ? "" : /^https?:\/\//.test(u) ? u : encodeURI(u);
async function renderReviewsTab(){
  $("#tab-reviews").innerHTML = `<div class="loading">Loading reviews…</div>`;
  const { data, error } = await sb.from("reviews").select("*").order("sort").order("id");
  if(error){ $("#tab-reviews").innerHTML = `<div class="empty">Couldn't load reviews. ${esc(error.message)}</div>`; return; }
  S.reviews = data; drawReviews();
}
function drawReviews(){
  const list = S.reviews, shown = list.filter(r=>r.active).length, samples = list.filter(r=>r.is_sample).length;
  $("#tab-reviews").innerHTML = `
    <div class="head">
      <div><h2>Reviews</h2><p>${list.length} reviews · ${shown} showing in the website carousel${samples?` · ${samples} marked as samples`:""}. Only add real reviews with the customer's OK.</p></div>
      <button class="btn" id="rvAdd">+ Add review</button>
    </div>
    <div class="items">
      ${list.length ? list.map((r,ix)=>`
        <div class="row rv-row ${r.active?"":"off"}">
          <div class="thumb">${r.photo_url?`<img src="${esc(imgSrc(r.photo_url))}" alt="">`:""}</div>
          <div>
            <div class="nm">${esc(r.reviewer)}${r.dish?` <span class="pill">${esc(r.dish)}</span>`:""}${r.is_sample?` <span class="pill sample">Sample</span>`:""}${r.active?"":` <span class="pill hid">Hidden</span>`}</div>
            <div class="stars">${"★".repeat(r.rating)}${"☆".repeat(5-r.rating)}</div>
            <div class="txt">${esc(r.body)}</div>
          </div>
          <div class="acts">
            <label class="switch" title="${r.active?"Showing on site":"Hidden from site"}"><input type="checkbox" data-rvtoggle="${r.id}" ${r.active?"checked":""}><span></span></label>
            <button class="icon" title="Move up" data-rvmove="${r.id}" data-dir="-1" ${ix===0?"disabled":""}>${ICON.up}</button>
            <button class="icon" title="Move down" data-rvmove="${r.id}" data-dir="1" ${ix===list.length-1?"disabled":""}>${ICON.down}</button>
            <button class="icon" title="Edit" data-rvedit="${r.id}">${ICON.edit}</button>
            <button class="icon" title="Delete" data-rvdel="${r.id}">${ICON.del}</button>
          </div>
        </div>`).join("") : `<div class="empty">No reviews yet. The carousel stays hidden on the website until you add one.</div>`}
    </div>`;
  const t = $("#tab-reviews");
  $("#rvAdd").onclick = () => editReview(null);
  t.querySelectorAll("[data-rvedit]").forEach(b=>b.onclick=()=>editReview(S.reviews.find(r=>r.id===+b.dataset.rvedit)));
  t.querySelectorAll("[data-rvtoggle]").forEach(c=>c.onchange=async()=>{
    const id=+c.dataset.rvtoggle; const { error } = await sb.from("reviews").update({ active:c.checked }).eq("id", id);
    if(error){ fail(error,"Couldn't update"); return drawReviews(); }
    S.reviews.find(r=>r.id===id).active=c.checked; drawReviews(); toast(c.checked?"Showing on the site":"Hidden from the site");
  });
  t.querySelectorAll("[data-rvmove]").forEach(b=>b.onclick=async()=>{
    const list=[...S.reviews], i=list.findIndex(r=>r.id===+b.dataset.rvmove), j=i+(+b.dataset.dir);
    if(j<0||j>=list.length) return; [list[i],list[j]]=[list[j],list[i]];
    try{ await persistOrder("reviews", list); S.reviews=list; drawReviews(); }catch(e){ fail(e,"Couldn't reorder"); renderReviewsTab(); }
  });
  t.querySelectorAll("[data-rvdel]").forEach(b=>b.onclick=()=>{
    const r=S.reviews.find(x=>x.id===+b.dataset.rvdel);
    confirmBox("Delete this review?", "It will be removed from the website for good. To take it off for now, use the switch to hide it.", "Delete review", async()=>{
      const { error } = await sb.from("reviews").delete().eq("id", r.id);
      if(error) return fail(error,"Couldn't delete");
      if(r.photo_url) removePhotoFile(r.photo_url);
      S.reviews=S.reviews.filter(x=>x.id!==r.id); drawReviews(); toast("Review deleted");
    });
  });
}
function editReview(r){
  const isNew=!r; const d = r ? {...r} : { reviewer:"", dish:"", body:"", rating:5, photo_url:null, is_sample:false, active:true };
  let photoFile=null, removePhoto=false;
  const dishes=[...new Set(S.items.map(i=>i.name))];
  modal(`
    <div class="mh"><h3>${isNew?"Add review":"Edit review"}</h3><button class="x" data-close>×</button></div>
    <div class="mb">
      <div class="two">
        <label class="f">Customer name <small>As they agreed to be shown, e.g. “Maria S.”</small><input type="text" id="rName" maxlength="80" value="${esc(d.reviewer)}"></label>
        <label class="f">Dish ordered<input type="text" id="rDish" maxlength="120" list="rDishes" value="${esc(d.dish||"")}"><datalist id="rDishes">${dishes.map(n=>`<option value="${esc(n)}">`).join("")}</datalist></label>
      </div>
      <label class="f">Review<textarea id="rBody" rows="4" maxlength="600">${esc(d.body)}</textarea></label>
      <label class="f">Rating<select id="rRating">${[5,4,3,2,1].map(n=>`<option value="${n}" ${n===d.rating?"selected":""}>${"★".repeat(n)} ${n}</option>`).join("")}</select></label>
      <div class="f" style="display:grid;gap:8px;font-size:13px;font-weight:500;color:var(--ink-2)">Photo of the dish
        <div class="photo">
          <div class="pv g1" id="rPv"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <label class="btn ghost sm" style="cursor:pointer">Upload photo<input type="file" id="rFile" accept="image/jpeg,image/png,image/webp" hidden></label>
            <button type="button" class="btn ghost sm" id="rNoPhoto">Remove photo</button>
          </div>
        </div>
      </div>
      <label class="check"><input type="checkbox" id="rSample" ${d.is_sample?"checked":""}> Mark as <b>sample review</b> (shows a “Sample review” tag on the website)</label>
      <label class="check"><span class="switch"><input type="checkbox" id="rActive" ${d.active?"checked":""}><span></span></span> Show in the website carousel</label>
    </div>
    <div class="mf"><div class="grow"></div><button class="btn ghost" data-close>Cancel</button><button class="btn" id="rSave">${isNew?"Add review":"Save changes"}</button></div>`);
  const paint=()=>{ const src = photoFile ? URL.createObjectURL(photoFile) : (!removePhoto && imgSrc(d.photo_url));
    $("#rPv").innerHTML = src ? `<img src="${esc(src)}" alt="">` : "No photo"; $("#rNoPhoto").classList.toggle("hidden", !src); };
  $("#rFile").onchange=async e=>{ const f=e.target.files[0]; e.target.value=""; if(!f) return;
    const r=await photoEditor(f,{ kind:"review", aspect:1, title:$("#rDish").value.trim() });
    if(!r) return; photoFile=r.blob; removePhoto=false; paint(); toast(photoReadyNote(r.blob)); };
  $("#rNoPhoto").onclick=()=>{ photoFile=null; removePhoto=true; $("#rFile").value=""; paint(); };
  paint();
  $("#rSave").onclick=async()=>{
    const body=$("#rBody").value.trim(); if(!body) return toast("Write the review text", true);
    if(!$("#rName").value.trim()) return toast("Add the customer's name as it appears on the original review", true);
    const row={ reviewer:$("#rName").value.trim(), dish:$("#rDish").value.trim()||null, body, rating:+$("#rRating").value,
                is_sample:$("#rSample").checked, active:$("#rActive").checked };
    const btn=$("#rSave"); btn.disabled=true; btn.textContent="Saving…";
    try{
      const old=d.photo_url;
      if(photoFile) row.photo_url = await uploadPhoto(photoFile, "review"); else if(removePhoto) row.photo_url=null;
      let res;
      if(isNew){ row.sort = S.reviews.length ? Math.max(...S.reviews.map(x=>x.sort))+1 : 0; res = await sb.from("reviews").insert(row).select().single(); }
      else res = await sb.from("reviews").update(row).eq("id", r.id).select().single();
      if(res.error) throw res.error;
      if(old && (photoFile||removePhoto) && old!==res.data.photo_url) removePhotoFile(old);
      if(isNew) S.reviews.push(res.data); else Object.assign(S.reviews.find(x=>x.id===r.id), res.data);
      closeModal(); drawReviews(); toast(isNew?"Review added":"Review saved");
    }catch(e){ fail(e,"Couldn't save"); btn.disabled=false; btn.textContent=isNew?"Add review":"Save changes"; }
  };
}

/* ============================================================
   GALLERY TAB
   ============================================================ */
S.gallery = []; S.galleryFiles = [];
const ICON_LEFT = '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>', ICON_RIGHT = '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
const safePath = p => typeof p==="string" && p.length>0 && p.length<=300 && !/^[a-z]+:/i.test(p) && !p.includes("..") && /\.(jpe?g|png|webp)$/i.test(p);
const GALLERY_CATEGORIES = [{id:"food",label:"Food"},{id:"events",label:"Events"},{id:"catering",label:"Catering"}];
const galleryCategory = photo => {
  if(GALLERY_CATEGORIES.some(c=>c.id===photo.category)) return photo.category;
  const details = `${photo.caption||""} ${photo.path||""}`.toLowerCase();
  if(/\b(event|wedding|birthday|celebration|party|function|grazing)\b/.test(details)) return "events";
  if(/\b(catering|buffet|chafing|tray|combo|package|corporate)\b/.test(details)) return "catering";
  return "food";
};
const gallerySrc = path => path.startsWith("storage/")
  ? `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path.slice(8).split("/").map(encodeURIComponent).join("/")}`
  : encodeURI(path);
const galleryCategoryOptions = selected => GALLERY_CATEGORIES.map(c=>`<option value="${c.id}" ${selected===c.id?"selected":""}>${c.label}</option>`).join("");
async function renderGalleryTab(){
  $("#tab-gallery").innerHTML = `<div class="loading">Loading gallery…</div>`;
  const [g, files] = await Promise.all([
    sb.from("gallery").select("*").order("sort").order("id"),
    fetch("images.json", { cache:"no-store" }).then(r=>r.ok?r.json():{images:[],failed:true}).catch(()=>({images:[],failed:true}))
  ]);
  if(g.error){ $("#tab-gallery").innerHTML = `<div class="empty">Couldn't load the gallery. ${esc(g.error.message)}</div>`; return; }
  S.gallery = g.data; S.galleryFiles = (files.images||[]).filter(safePath); S.galleryListFailed = !!files.failed; drawGallery();
}
function drawGallery(){
  const used = new Set(S.gallery.map(x=>x.path)), avail = S.galleryFiles.filter(p=>!used.has(p)), shown = S.gallery.filter(x=>x.active).length;
  $("#tab-gallery").innerHTML = `
    <div class="head"><div><h2>Gallery</h2><p>${shown} photo${shown===1?"":"s"} showing under “From our kitchen” on the website. The first photo is shown large.</p></div></div>
    <div class="gal-upload" id="galleryDrop">
      <div><b>Upload gallery photos</b><div class="gal-upload-hint">Drop image files here, or choose them from your device. Each photo opens in the editor to crop, recentre, zoom and warm it up, then it's saved at up to 1800 px and about 550 KB. Choose a category before uploading.</div></div>
      <div class="gal-upload-row">
        <input id="galleryFiles" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden>
        <button class="btn" id="galleryChoose" type="button">Choose photos</button>
      </div>
      <div class="gal-upload-row"><select id="galleryUploadCategory" aria-label="Category for uploaded photos">${galleryCategoryOptions("food")}</select></div>
      <div class="gal-upload-status" id="galleryUploadStatus" aria-live="polite"></div>
    </div>
    ${GALLERY_CATEGORIES.map(category=>{
      const photos = S.gallery.map((x,index)=>({x,index})).filter(({x})=>galleryCategory(x)===category.id);
      return `<div class="gal-sec">${category.label} · ${photos.length}</div>
        ${photos.length ? `<div class="gal-grid">${photos.map(({x,index})=>`
          <div class="gal-card ${x.active?"":"off"}">
            <div class="ph"><img src="${esc(gallerySrc(x.path))}" alt="" loading="lazy"><span class="num">${index+1}</span></div>
            <div class="bd">
              <input type="text" maxlength="120" placeholder="Caption (optional)" value="${esc(x.caption||"")}" data-gcap="${x.id}">
              <select aria-label="Category for ${esc(x.caption||x.path)}" data-gcategory="${x.id}">${galleryCategoryOptions(galleryCategory(x))}</select>
              <div class="path">${esc(x.path)}</div>
              <div class="ctl">
                <label class="switch" title="${x.active?"Showing":"Hidden"}"><input type="checkbox" data-gtog="${x.id}" ${x.active?"checked":""}><span></span></label>
                <div class="grow"></div>
                <button class="icon" title="Adjust photo — crop, recentre, zoom, warm look" data-gedit="${x.id}">${ICON.edit}</button>
                <button class="icon" title="Move earlier" data-gmove="${x.id}" data-dir="-1" ${index===0?"disabled":""}>${ICON_LEFT}</button>
                <button class="icon" title="Move later" data-gmove="${x.id}" data-dir="1" ${index===S.gallery.length-1?"disabled":""}>${ICON_RIGHT}</button>
                <button class="icon" title="Remove from gallery (file is kept)" data-gdel="${x.id}">${ICON.del}</button>
              </div>
            </div>
          </div>`).join("")}</div>` : `<div class="empty">No ${category.label.toLowerCase()} photos yet.</div>`}`;
    }).join("")}
    <div class="gal-sec">Available photos · ${avail.length}</div>
    ${avail.length ? `<div class="gal-grid gal-avail">${avail.map(p=>`
      <div class="gal-card">
        <div class="ph" data-gadd="${esc(p)}" title="Add to gallery"><img src="${esc(gallerySrc(p))}" alt="" loading="lazy"></div>
        <div class="bd"><div class="path">${esc(p)}</div><button class="btn ghost sm" data-gadd="${esc(p)}">+ Add to gallery</button></div>
      </div>`).join("")}</div>` : `<div class="empty">${S.galleryListFailed ? "The photo list can only be read on the live site (febys.vercel.app/admin.html). You can still add a photo by its path below." : "Every photo in your folder is already in the gallery."}</div>`}
    `;
  const t = $("#tab-gallery");
  const fileInput = $("#galleryFiles"), drop = $("#galleryDrop"), choose = $("#galleryChoose");
  choose.onclick = () => fileInput.click();
  fileInput.onchange = () => { if(fileInput.files.length) uploadGalleryFiles([...fileInput.files]); fileInput.value=""; };
  ["dragenter","dragover"].forEach(name=>drop.addEventListener(name,e=>{e.preventDefault();drop.classList.add("drag");}));
  ["dragleave","drop"].forEach(name=>drop.addEventListener(name,e=>{e.preventDefault();drop.classList.remove("drag");}));
  drop.addEventListener("drop",e=>{const files=[...e.dataTransfer.files]; if(files.length) uploadGalleryFiles(files);});
  async function uploadGalleryFiles(files){
    const category=$("#galleryUploadCategory").value, status=$("#galleryUploadStatus");
    const accepted=files.filter(f=>["image/jpeg","image/png","image/webp"].includes(f.type));
    const rejected=files.length-accepted.length;
    if(!accepted.length){ status.textContent="Choose JPG, PNG or WEBP image files."; return; }
    choose.disabled=true; status.textContent=`Preparing ${accepted.length} photo${accepted.length===1?"":"s"}…`;
    let added=0, skipped=0, restLook=null; const errors=[];
    for(const [i,file] of accepted.entries()){
      let path;
      try{
        let blob;
        if(restLook) blob=await autoProcess(file,restLook,"gallery");
        else{
          const r=await photoEditor(file,{ kind:"gallery", aspect:"orig", title:file.name,
            count:accepted.length>1?`${i+1} of ${accepted.length}`:"", allowRest:accepted.length>1 && i<accepted.length-1 });
          if(!r){ skipped++; continue; }
          blob=r.blob; if(r.rest) restLook=r.look;
        }
        status.textContent=`Uploading ${i+1} of ${accepted.length}…`;
        const extension=blob.type==="image/webp"?"webp":"jpg";
        path=`gallery/${crypto.randomUUID()}.${extension}`;
        const {error:uploadError}=await sb.storage.from(BUCKET).upload(path,blob,{contentType:blob.type,cacheControl:"31536000"});
        if(uploadError) throw uploadError;
        const sort=S.gallery.length?Math.max(...S.gallery.map(x=>x.sort))+1:0;
        const caption=file.name.replace(/\.[^.]+$/,"").replace(/[_-]+/g," ").trim();
        const {data,error}=await sb.from("gallery").insert({path:`storage/${path}`,caption,category,sort}).select().single();
        if(error){await sb.storage.from(BUCKET).remove([path]);throw error;}
        S.gallery.push(data); added++;
      }catch(e){errors.push(`${file.name}: ${e.message||"upload failed"}`);}
    }
    choose.disabled=false;
    drawGallery();
    const statusAfter=$("#galleryUploadStatus");
    statusAfter.textContent=[`${added} photo${added===1?"":"s"} uploaded to ${GALLERY_CATEGORIES.find(c=>c.id===category).label}.`,skipped?`${skipped} skipped.`:"",rejected?`${rejected} unsupported file${rejected===1?"":"s"} skipped.`:"",...errors].filter(Boolean).join(" ");
    if(errors.length||rejected) toast(`${added} uploaded; ${errors.length+rejected} failed or skipped. Check the gallery status.`,true);
    else toast(`${added} photo${added===1?"":"s"} uploaded.`);
  }
  t.querySelectorAll("[data-gcap]").forEach(inp=>inp.onchange=async()=>{
    const id=+inp.dataset.gcap, caption=inp.value.trim()||null;
    const { error } = await sb.from("gallery").update({ caption }).eq("id", id);
    if(error) return fail(error,"Couldn't save caption");
    S.gallery.find(x=>x.id===id).caption=caption; toast("Caption saved");
  });
  t.querySelectorAll("[data-gcategory]").forEach(select=>select.onchange=async()=>{
    const id=+select.dataset.gcategory, category=select.value;
    const {error}=await sb.from("gallery").update({category}).eq("id",id);
    if(error){fail(error,"Couldn't change category");return renderGalleryTab();}
    S.gallery.find(x=>x.id===id).category=category; drawGallery(); toast("Category updated");
  });
  t.querySelectorAll("[data-gtog]").forEach(c=>c.onchange=async()=>{
    const id=+c.dataset.gtog; const { error } = await sb.from("gallery").update({ active:c.checked }).eq("id", id);
    if(error){ fail(error,"Couldn't update"); return drawGallery(); }
    S.gallery.find(x=>x.id===id).active=c.checked; drawGallery(); toast(c.checked?"Showing on the website":"Hidden from the website");
  });
  t.querySelectorAll("[data-gmove]").forEach(b=>b.onclick=async()=>{
    const list=[...S.gallery], i=list.findIndex(x=>x.id===+b.dataset.gmove), j=i+(+b.dataset.dir);
    if(j<0||j>=list.length) return; [list[i],list[j]]=[list[j],list[i]];
    try{ await persistOrder("gallery", list); S.gallery=list; drawGallery(); }catch(e){ fail(e,"Couldn't reorder"); renderGalleryTab(); }
  });
  // re-edit a photo already in the gallery: saves a new optimised copy and points the gallery entry at it
  t.querySelectorAll("[data-gedit]").forEach(b=>b.onclick=async()=>{
    const x=S.gallery.find(g=>g.id===+b.dataset.gedit); if(!x) return;
    b.disabled=true;
    let source;
    try{ source=await fetchPhoto(gallerySrc(x.path)); }
    catch(e){ b.disabled=false; return fail(e,"Couldn't open the photo"); }
    b.disabled=false;
    // photos uploaded through the editor already have the warm look baked in, so start those neutral
    const graded=x.path.startsWith("storage/gallery/");
    const r=await photoEditor(source,{ kind:"gallery", aspect:"orig", title:x.caption||x.path.split("/").pop(),
      look: graded ? { warmth:0, bright:0, vibrance:0 } : undefined });
    if(!r) return;
    const extension=r.blob.type==="image/webp"?"webp":"jpg", path=`gallery/${crypto.randomUUID()}.${extension}`;
    toast("Saving photo…");
    const {error:uploadError}=await sb.storage.from(BUCKET).upload(path,r.blob,{contentType:r.blob.type,cacheControl:"31536000"});
    if(uploadError) return fail(uploadError,"Couldn't upload the photo");
    const {error}=await sb.from("gallery").update({path:`storage/${path}`}).eq("id",x.id);
    if(error){ await sb.storage.from(BUCKET).remove([path]); return fail(error,"Couldn't save the photo"); }
    // tidy up the previous copy if it was one we uploaded (files in the site's media folder are kept)
    if(graded && !S.gallery.some(g=>g.id!==x.id && g.path===x.path)) sb.storage.from(BUCKET).remove([x.path.slice(8)]).catch(()=>{});
    x.path=`storage/${path}`; drawGallery(); toast("Photo updated");
  });
  t.querySelectorAll("[data-gdel]").forEach(b=>b.onclick=async()=>{
    const id=+b.dataset.gdel; const { error } = await sb.from("gallery").delete().eq("id", id);
    if(error) return fail(error,"Couldn't remove");
    S.gallery=S.gallery.filter(x=>x.id!==id); drawGallery(); toast("Removed from gallery (the file is kept)");
  });
  t.querySelectorAll("[data-gadd]").forEach(el=>el.onclick=async()=>{
    const path=el.dataset.gadd;
    if(S.gallery.some(x=>x.path===path)) return toast("That photo is already in the gallery",true);
    const sort=S.gallery.length?Math.max(...S.gallery.map(x=>x.sort))+1:0;
    const caption=path.split("/").pop().replace(/\.[^.]+$/,"").replace(/[_-]+/g," ").trim();
    const category=galleryCategory({path});
    const {data,error}=await sb.from("gallery").insert({path,caption,category,sort}).select().single();
    if(error) return fail(error,"Couldn't add");
    S.gallery.push(data); drawGallery(); toast("Added to the gallery");
  });
}

/* ============================================================
   SETTINGS TAB
   ============================================================ */
function renderSettings(){
  const s = S.settings;
  $("#tab-settings").innerHTML = `
    <div class="head"><div><h2>WhatsApp &amp; settings</h2><p>Where orders and inquiries are sent, the announcement banner and the menu footnote.</p></div></div>
    <div class="card wa-card">
      <h3 style="padding:0">WhatsApp numbers</h3>
      <p class="hint">Type the number with the country code, e.g. <b>971 56 123 4567</b>. UAE numbers like <b>056 123 4567</b> also work. Spaces, + and dashes are fine. Use <b>Test</b> to check it opens the right chat.</p>
      <div class="two">
        <label class="f">Orders <small>"Send order on WhatsApp" from the menu goes here</small>
          <div class="wa-row"><input type="tel" id="sWa" value="${esc(s.whatsapp||"")}" placeholder="971 56 123 4567" autocomplete="off"><button type="button" class="btn ghost" data-watest="#sWa">Test</button></div>
          <small class="wa-show" id="sWaShow"></small></label>
        <label class="f">Catering inquiries <small>The "Send inquiry on WhatsApp" form. Leave blank to use the orders number.</small>
          <div class="wa-row"><input type="tel" id="sWa2" value="${esc(s.inquiry_whatsapp||"")}" placeholder="Same as orders" autocomplete="off"><button type="button" class="btn ghost" data-watest="#sWa2">Test</button></div>
          <small class="wa-show" id="sWa2Show"></small></label>
      </div>
      <div class="wa-save"><button class="btn" id="sWaSave">Save WhatsApp numbers</button><span class="wa-state" id="sWaState"></span></div>
    </div>
    <div class="card">
      <h3 style="padding:0">Announcement banner</h3>
      <label class="check"><span class="switch"><input type="checkbox" id="sOn" ${s.notice_on?"checked":""}><span></span></span> Show the banner at the top of the site</label>
      <div class="two">
        <label class="f">Headline <small>Shown in the highlighted tag</small><input type="text" id="sTitle" value="${esc(s.notice_title)}"></label>
        <label class="f">Message<input type="text" id="sText" value="${esc(s.notice_text)}"></label>
      </div>
      <div class="banner-preview" id="sPrev"></div>
      <h3 style="padding:8px 0 0">Menu</h3>
      <label class="f">Menu footnote <small>Small print under the menu</small><textarea id="sFoot" rows="2">${esc(s.footnote)}</textarea></label>
      <div><button class="btn" id="sSave">Save settings</button></div>
    </div>`;
  const prev = () => { $("#sPrev").innerHTML = `<b>${esc($("#sTitle").value)}</b>${esc($("#sText").value)}`; $("#sPrev").style.opacity = $("#sOn").checked ? 1 : .35; };
  ["#sTitle","#sText"].forEach(k=>$(k).oninput=prev); $("#sOn").onchange=prev; prev();
  // digits only; "00" prefix dropped; a local UAE number starting with 0 (e.g. 056…) gets 971 in front
  const digits = v => { let d = String(v||"").replace(/\D/g,"").replace(/^00/,""); if(/^0\d{8,9}$/.test(d)) d = "971" + d.slice(1); return d; };
  const pretty = d => d ? "+" + d.replace(/^(\d{3})(\d{2})(\d{3})(\d+)$/, "$1 $2 $3 $4") : "";
  const show = () => {
    const a = digits($("#sWa").value), b = digits($("#sWa2").value);
    $("#sWaShow").textContent = a ? (a.length>=9 && a.length<=15 ? "Will receive orders: " + pretty(a) : "Number looks too short or too long") : "Required";
    $("#sWa2Show").textContent = b ? (b.length>=9 && b.length<=15 ? "Will receive inquiries: " + pretty(b) : "Number looks too short or too long") : (a ? "Using the orders number: " + pretty(a) : "");
  };
  const dirty = () => {
    const changed = digits($("#sWa").value) !== (s.whatsapp||"") || (digits($("#sWa2").value)||null) !== (s.inquiry_whatsapp||null);
    $("#sWaSave").classList.toggle("pulse", changed);
    $("#sWaState").textContent = changed ? "Not saved yet — click Save WhatsApp numbers" : "Saved";
    $("#sWaState").classList.toggle("warn", changed);
    return changed;
  };
  ["#sWa","#sWa2"].forEach(k => $(k).oninput = () => { show(); dirty(); }); show(); dirty();
  document.querySelectorAll("[data-watest]").forEach(b => b.onclick = () => {
    const d = digits($(b.dataset.watest).value) || digits($("#sWa").value);
    if(d.length < 9) return toast("Enter the number first", true);
    window.open(`https://api.whatsapp.com/send?phone=${d}&text=${encodeURIComponent("Test message from the Feby's admin")}`, "_blank", "noopener");
  });
  $("#sWaSave").onclick = async () => {
    const wa = digits($("#sWa").value), wa2 = digits($("#sWa2").value);
    if(wa.length < 9 || wa.length > 15) return toast("Check the orders number — include the country code", true);
    if(wa2 && (wa2.length < 9 || wa2.length > 15)) return toast("Check the inquiries number — include the country code", true);
    $("#sWaSave").disabled = true; $("#sWaState").textContent = "Saving…";
    const { data, error } = await sb.from("settings").update({ whatsapp:wa, inquiry_whatsapp: wa2 || null }).eq("id",1).select().single();
    $("#sWaSave").disabled = false;
    if(error){ $("#sWaState").textContent = "Not saved — " + (error.message||"please try again"); return fail(error, "Couldn't save the WhatsApp numbers"); }
    if(!data || data.whatsapp !== wa){ $("#sWaState").textContent = "Not saved — please sign out, sign in again and retry"; return toast("The number wasn't saved — please sign in again", true); }
    S.settings = data; renderSettings(); toast("WhatsApp numbers saved — the website uses them right away");
  };
  $("#sSave").onclick = async () => {
    const row = { notice_on:$("#sOn").checked, notice_title:$("#sTitle").value.trim(), notice_text:$("#sText").value.trim(), footnote:$("#sFoot").value.trim() };
    if(dirty()){   // also save edited WhatsApp numbers, so a change is never lost
      const wa = digits($("#sWa").value), wa2 = digits($("#sWa2").value);
      if(wa.length < 9 || wa.length > 15) return toast("Check the orders number — include the country code", true);
      if(wa2 && (wa2.length < 9 || wa2.length > 15)) return toast("Check the inquiries number — include the country code", true);
      row.whatsapp = wa; row.inquiry_whatsapp = wa2 || null;
    }
    const { data, error } = await sb.from("settings").update(row).eq("id",1).select().single();
    if(error) return fail(error, "Couldn't save");
    S.settings = data; renderSettings(); toast("Settings saved");
  };
}

/* ============================================================
   ADMINS TAB
   ============================================================ */
async function renderAdmins(){
  $("#tab-admins").innerHTML = `<div class="loading">Loading…</div>`;
  const { data, error } = await sb.from("admins").select("*").order("created_at");
  if(error) return fail(error, "Couldn't load admins");
  S.admins = data;
  const me = S.user.email.toLowerCase();
  $("#tab-admins").innerHTML = `
    <div class="head"><div><h2>Admins</h2><p>People who can sign in here and change the menu.</p></div></div>
    <div class="card">
      <div class="alist">${S.admins.map(a=>`
        <div class="arow"><div class="e">${esc(a.name||a.email)}<br><small>${esc(a.email)}</small></div>
        ${a.email===me ? `<span class="pill">You</span>` : `<button class="btn danger sm" data-rm="${esc(a.email)}">Remove</button>`}</div>`).join("")}</div>
      <h3 style="padding:8px 0 0">Add an admin</h3>
      <div class="two">
        <label class="f">Name<input type="text" id="aName" placeholder="e.g. Feby"></label>
        <label class="f">Email<input type="email" id="aEmail" placeholder="name@example.com" autocomplete="off"></label>
      </div>
      <label class="f">Password <small>At least 6 characters. Share it with them — they sign in right away.</small>
        <input type="text" id="aPass" minlength="6" autocomplete="new-password" placeholder="Choose a password for them"></label>
      <div><button class="btn" id="aAdd">Add admin</button></div>
      <div id="aMsg"></div>
    </div>`;
  $("#aAdd").onclick = async () => {
    const btn = $("#aAdd"), msg = t => $("#aMsg").innerHTML = `<div class="msg ok">${t}</div>`;
    const email = $("#aEmail").value.trim().toLowerCase(), password = $("#aPass").value, name = $("#aName").value.trim() || null;
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast("Enter a valid email", true);
    if(password.length < 6) return toast("Password needs at least 6 characters", true);
    btn.disabled = true; btn.textContent = "Adding…";
    try{
      // 1) put them on the admin list (fine if they're already on it)
      const { error } = await sb.from("admins").insert({ email, name });
      if(error && error.code !== "23505") throw error;
      // 2) create their login with a separate client, so you stay signed in
      const tmp = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth:{ persistSession:false, autoRefreshToken:false, storageKey:"febys-tmp" } });
      const { data, error: e2 } = await tmp.auth.signUp({ email, password, options:{ data:{ app:"febys", name } } });
      if(e2 && !/already registered/i.test(e2.message)) throw e2;
      const existed = !!e2 || (data?.user && data.user.identities?.length === 0);
      msg(existed
        ? `<b>${esc(email)}</b> is an admin. They already had a login, so they use their existing password.`
        : `<b>${esc(email)}</b> can sign in now with the password you set.`);
      toast("Admin added"); setTimeout(renderAdmins, 2500);
    }catch(err){ fail(err, "Couldn't add admin"); }
    btn.disabled = false; btn.textContent = "Add admin";
  };
  $("#tab-admins").querySelectorAll("[data-rm]").forEach(b=>b.onclick=()=>confirmBox(`Remove ${b.dataset.rm}?`, "They won't be able to change the menu any more.", "Remove", async ()=>{
    const { error } = await sb.from("admins").delete().eq("email", b.dataset.rm);
    if(error) return fail(error);
    toast("Admin removed"); renderAdmins();
  }));
}

/* ============================================================
   ORDERS TAB
   ============================================================ */
const STATUS = { new:"New", confirmed:"Confirmed", completed:"Completed", cancelled:"Cancelled" };
let pollT, lastLoaded = null;
const expandedOrders = new Set();
async function loadOrders(silent){
  const { data, error } = await sb.from("orders").select("*").order("created_at", { ascending:false }).limit(300);
  if(error){ if(!silent) fail(error, "Couldn't load orders"); return false; }
  const before = new Set(S.orders.map(o=>o.id));
  const fresh = lastLoaded ? data.filter(o=>!before.has(o.id) && o.status==="new").length : 0;
  S.orders = data; lastLoaded = new Date();
  updateBadge();
  if(fresh) toast(`${fresh} new order${fresh>1?"s":""} received`);
  return true;
}
function updateBadge(){
  const n = S.orders.filter(o=>o.status==="new").length;
  $("#newBadge").textContent = n; $("#newBadge").classList.toggle("hidden", !n);
  document.title = (n ? `(${n}) ` : "") + "Febys Admin";
}
function startOrderPolling(){
  clearInterval(pollT);
  pollT = setInterval(async () => {
    if(document.hidden || !S.user) return;
    const typing = document.activeElement && document.activeElement.closest && document.activeElement.closest("#tab-orders textarea, #tab-orders input");
    if(await loadOrders(true) && S.tab==="orders" && !typing && !$("#modalRoot").innerHTML) renderOrders();
  }, 30000);
}
function waLink(phone){
  let d = String(phone||"").replace(/\D/g,"");
  if(d.startsWith("00")) d = d.slice(2);
  if(d.startsWith("0")) d = "971" + d.slice(1);
  else if(d.length === 9 && d.startsWith("5")) d = "971" + d;
  return `https://api.whatsapp.com/send?phone=${d}`;
}
function placedAt(ts){
  const d = new Date(ts), now = new Date();
  const t = d.toLocaleTimeString("en-US", { hour:"numeric", minute:"2-digit" });
  const day = new Date(now); day.setHours(0,0,0,0);
  const diff = Math.round((day - new Date(d).setHours(0,0,0,0)) / 864e5);
  if(diff === 0) return `Today, ${t}`;
  if(diff === 1) return `Yesterday, ${t}`;
  return d.toLocaleDateString("en-GB", { day:"numeric", month:"short" }) + `, ${t}`;
}
function forDate(o){
  if(!o.order_date) return "—";
  const d = new Date(o.order_date + "T" + (o.order_time || "12:00"));
  return d.toLocaleDateString("en-GB", { weekday:"short", day:"numeric", month:"short", year:"numeric" })
       + (o.order_time ? ", " + d.toLocaleTimeString("en-US", { hour:"numeric", minute:"2-digit" }) : "");
}
function whatsappOrderDate(date, time){
  if(!date) return "Not specified";
  const d = new Date(date + "T" + (time || "12:00"));
  return `${d.toLocaleDateString("en-GB", { weekday:"short", day:"numeric", month:"short", year:"numeric" })}, ${d.toLocaleTimeString("en-US", { hour:"numeric", minute:"2-digit" })}`;
}
function itemPrice(i){
  if(i.price == null) return `<i style="color:var(--muted)">on request</i>`;
  if(i.range) return `AED ${esc(i.range)}${i.qty>1?` ×${i.qty}`:""}`;
  return money(Number(i.price) * (i.qty||1));
}
function orderCard(o){
  const items = Array.isArray(o.items) ? o.items : [];
  const expanded = expandedOrders.has(o.id);
  const acts = {
    new:       [["confirmed","Confirm","btn sm"],["cancelled","Cancel","btn danger sm"]],
    confirmed: [["completed","Mark completed","btn sm"],["new","Back to new","btn ghost sm"],["cancelled","Cancel","btn danger sm"]],
    completed: [["confirmed","Reopen","btn ghost sm"]],
    cancelled: [["new","Restore","btn ghost sm"]]
  }[o.status] || [];
  return `
  <article class="order st-${o.status}" data-oid="${o.id}">
    <div class="ohead">
      <button class="osummary" data-otoggle="${o.id}" aria-expanded="${expanded}" aria-controls="order-details-${o.id}">
        <span class="ref">${esc(o.ref)}</span>
        <span class="spill ${o.status}">${STATUS[o.status]}</span>
        <span class="customer">${esc(o.customer_name)}</span>
        <span class="when">Placed ${esc(placedAt(o.created_at))}</span>
        <span class="tot"><small>${o.has_estimates?"est.":""}</small>${money(o.subtotal)}</span>
        <span class="toggle-hint">${expanded?"Hide details":"View details"}</span>
      </button>
      <button class="btn ghost sm oedit" data-oedit="${o.id}">${ICON.edit} Edit</button>
    </div>
    <div class="odetails ${expanded?"":"hidden"}" id="order-details-${o.id}">
    <div class="obody">
      <div>
        <div class="olabel">Customer</div>
        <div class="okv">
          <b>${esc(o.customer_name)}</b>
          <span>${esc(o.phone)} · <a href="${waLink(o.phone)}" target="_blank" rel="noopener">WhatsApp</a> · <a href="tel:${esc(String(o.phone).replace(/[^\d+]/g,""))}">Call</a></span>
        </div>
        <div class="olabel">${esc(o.mode)}</div>
        <div class="okv">
          <span>${esc(forDate(o))}</span>
          <span>${o.mode==="Delivery" ? esc(o.address||"No address given") : "Pickup at Febys"}</span>
          ${o.chafing ? `<span>Chafing dish rental: <b>Yes</b></span>` : ""}
        </div>
        ${o.notes ? `<div class="olabel">Customer notes</div><div class="onote">${esc(o.notes)}</div>` : ""}
      </div>
      <div>
        <div class="olabel">Items · ${items.reduce((n,i)=>n+(i.qty||1),0)}</div>
        ${items.map(i=>`
          <div class="oitem">
            <div class="r"><span class="q">${i.qty||1}×</span><span><b>${esc(i.name)}</b>${i.variant?` (${esc(i.variant)})`:""}</span><span>${itemPrice(i)}</span></div>
            ${i.pax ? `<div class="sub">Good for ${esc(i.pax)}</div>` : ""}
            ${(i.includes||[]).length ? `<ul>${i.includes.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>` : ""}
          </div>`).join("")}
        <div class="osum">
          <div><span>${o.has_estimates?"Estimated subtotal":"Subtotal"}</span><b>${money(o.subtotal)}</b></div>
          <div style="color:var(--muted)"><span>Delivery fee</span><span>to confirm</span></div>
        </div>
      </div>
    </div>
    <div class="ofoot">
      <textarea data-onote="${o.id}" placeholder="Private note (e.g. paid, rider name)…">${esc(o.admin_note||"")}</textarea>
      ${acts.map(([st,label,cls])=>`<button class="${cls}" data-ost="${st}" data-oid="${o.id}">${label}</button>`).join("")}
      <button class="icon" title="Delete order" data-odel="${o.id}">${ICON.del}</button>
    </div>
    </div>
  </article>`;
}
function renderOrders(){
  const counts = { all:S.orders.length };
  Object.keys(STATUS).forEach(k=>counts[k]=S.orders.filter(o=>o.status===k).length);
  const q = S.oq.trim().toLowerCase();
  const list = S.orders.filter(o => (S.ofilter==="all" || o.status===S.ofilter) &&
    (!q || [o.ref,o.customer_name,o.phone,o.address].join(" ").toLowerCase().includes(q)));
  $("#tab-orders").innerHTML = `
    <div class="head"><div><h2>Orders</h2><p>Every order sent from the website's “Send order on WhatsApp” button. Checks for new ones every 30 seconds.</p></div>
      <button class="btn ghost" id="oRefresh">Refresh</button></div>
    <div class="otools">
      <div class="ofilters">
        ${[["all","All"],["new","New"],["confirmed","Confirmed"],["completed","Completed"],["cancelled","Cancelled"]].map(([k,l])=>`<button data-of="${k}" class="${S.ofilter===k?"on":""}">${l}<span class="c">${counts[k]}</span></button>`).join("")}
      </div>
      <input type="text" id="oSearch" placeholder="Search name, phone, ref, address" value="${esc(S.oq)}">
      <span class="upd">${lastLoaded ? "Updated " + lastLoaded.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"}) : ""}</span>
    </div>
    <div class="olist">${list.length ? list.map(orderCard).join("") :
      `<div class="empty">${S.orders.length ? "No orders match this view." : "No orders yet. They'll appear here as soon as a customer sends one."}</div>`}</div>`;
  const t = $("#tab-orders");
  t.querySelectorAll("[data-of]").forEach(b=>b.onclick=()=>{ S.ofilter=b.dataset.of; renderOrders(); });
  $("#oSearch").oninput = e => { S.oq = e.target.value; const pos = e.target.selectionStart; renderOrders(); const i=$("#oSearch"); i.focus(); i.setSelectionRange(pos,pos); };
  $("#oRefresh").onclick = async () => { if(await loadOrders()) { renderOrders(); toast("Orders up to date"); } };
  t.querySelectorAll("[data-otoggle]").forEach(b=>b.onclick=()=>{
    const id = +b.dataset.otoggle;
    if(expandedOrders.has(id)) expandedOrders.delete(id); else expandedOrders.add(id);
    renderOrders();
  });
  t.querySelectorAll("[data-oedit]").forEach(b=>b.onclick=()=>editOrder(+b.dataset.oedit));
  t.querySelectorAll("[data-ost]").forEach(b=>b.onclick=()=>setOrderStatus(+b.dataset.oid, b.dataset.ost));
  t.querySelectorAll("[data-onote]").forEach(a=>a.onchange=()=>saveOrderNote(+a.dataset.onote, a.value));
  t.querySelectorAll("[data-odel]").forEach(b=>b.onclick=()=>{
    const o = S.orders.find(x=>x.id===+b.dataset.odel);
    confirmBox(`Delete order ${o.ref}?`, "This removes it for good. To keep a record, mark it Cancelled instead.", "Delete order", async ()=>{
      const { error } = await sb.from("orders").delete().eq("id", o.id);
      if(error) return fail(error, "Couldn't delete");
      S.orders = S.orders.filter(x=>x.id!==o.id); updateBadge(); renderOrders(); toast("Order deleted");
    });
  });
}
function orderItemEditor(item={}, index=0){
  const categoryName = id=>S.cats.find(c=>c.id===id)?.name || "Uncategorized";
  const selected = S.items.find(it=>it.name===item.name && (!item.category || categoryName(it.category_id)===item.category));
  const custom = !selected;
  const categories = S.cats.map(category=>({
    name:category.name,
    items:S.items.filter(it=>it.category_id===category.id)
  })).filter(group=>group.items.length);
  const uncategorized = S.items.filter(it=>!S.cats.some(category=>category.id===it.category_id));
  if(uncategorized.length) categories.push({name:"Uncategorized",items:uncategorized});
  return `<div class="edit-item" data-edit-item="${index}">
    <label class="f f-name">Item name<select data-item-name>
      <option value="custom"${custom?" selected":""}>Custom item</option>
      ${categories.map(group=>`<optgroup label="${esc(group.name)}">${group.items.map(it=>`<option value="${it.id}"${selected?.id===it.id?" selected":""}>${esc(it.name)}${it.active?"":" (hidden)"}</option>`).join("")}</optgroup>`).join("")}
    </select></label>
    <label class="f f-custom-name ${custom?"":"hidden"}">Custom item name<input type="text" data-item-field="custom-name" maxlength="200" value="${custom?esc(item.name||""):""}"${custom?" required":""}></label>
    <label class="f">Variant<input type="text" data-item-field="variant" value="${esc(item.variant||"")}"></label>
    <label class="f">Quantity<input type="number" data-item-field="qty" min="1" step="1" value="${esc(item.qty||1)}" required></label>
    <label class="f">Unit price<input type="number" data-item-field="price" min="0" step="0.01" value="${item.price==null?"":esc(item.price)}" placeholder="On request"></label>
    <label class="f">Price range<input type="text" data-item-field="range" value="${esc(item.range||"")}" placeholder="Optional"></label>
    <button type="button" class="icon remove-item" title="Remove item" data-item-remove="${index}">${ICON.del}</button>
    <label class="f">Good for<input type="text" data-item-field="pax" value="${esc(item.pax||"")}"></label>
    <label class="f">Category<input type="text" data-item-field="category" value="${esc(item.category||"")}"></label>
    <label class="f f-includes">Includes <small>One entry per line</small><textarea data-item-field="includes">${esc(Array.isArray(item.includes)?item.includes.join("\n"):"")}</textarea></label>
  </div>`;
}
function editOrder(id){
  const o = S.orders.find(x=>x.id===id);
  if(!o) return;
  const items = Array.isArray(o.items) ? o.items : [];
  modal(`<div class="mh"><h3>Edit order ${esc(o.ref)}</h3><button class="x" data-close>×</button></div>
    <div class="mb" id="editOrderForm">
      <div class="two">
        <label class="f">Customer name<input type="text" id="editCustomer" maxlength="120" required value="${esc(o.customer_name)}"></label>
        <label class="f">Phone<input type="tel" id="editPhone" maxlength="40" required value="${esc(o.phone)}"></label>
      </div>
      <div class="two">
        <label class="f">Order type<select id="editMode"><option${o.mode==="Delivery"?" selected":""}>Delivery</option><option${o.mode==="Pickup"?" selected":""}>Pickup</option></select></label>
        <label class="f">Order date<input type="date" id="editDate" value="${esc(o.order_date||"")}"></label>
      </div>
      <div class="two">
        <label class="f">Address<input type="text" id="editAddress" maxlength="500" value="${esc(o.address||"")}"></label>
        <label class="f">Order time<input type="time" id="editTime" value="${esc((o.order_time||"").slice(0,5))}"></label>
      </div>
      <label class="f">Customer notes<textarea id="editNotes" maxlength="1000">${esc(o.notes||"")}</textarea></label>
      <div class="edit-order-checks">
        <label><input type="checkbox" id="editChafing"${o.chafing?" checked":""}> Chafing dish rental</label>
        <label><input type="checkbox" id="editEstimates"${o.has_estimates?" checked":""} disabled> Subtotal is estimated</label>
      </div>
      <label class="f">Items</label>
      <div class="edit-items" id="editItems">${items.map(orderItemEditor).join("")}</div>
      <button type="button" class="btn ghost sm" id="addOrderItem">Add item</button>
      <label class="f">Subtotal (AED) · <span id="editSubtotalLabel">${o.has_estimates?"Estimated subtotal":"Subtotal"}</span><input type="number" id="editSubtotal" min="0" step="0.01" readonly value="${esc(o.subtotal)}"></label>
    </div>
    <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn ghost" id="editOrderWhatsApp">WhatsApp updated details</button><button class="btn" id="saveOrderEdit">Save changes</button></div>`);
  const renderItems = rows => {
    $("#editItems").innerHTML = rows.map(orderItemEditor).join("");
    $("#editItems").querySelectorAll("[data-item-name]").forEach(select=>select.onchange=()=>{
      const row=select.closest(".edit-item");
      const customName=row.querySelector(".f-custom-name");
      const custom=select.value==="custom";
      customName.classList.toggle("hidden",!custom);
      customName.querySelector("input").required=custom;
      if(custom) return;
      const it=S.items.find(x=>x.id===Number(select.value));
      if(!it) return;
      const variant=it.variants?.[0];
      row.querySelector('[data-item-field="custom-name"]').value="";
      row.querySelector('[data-item-field="variant"]').value=variant?.label||"";
      row.querySelector('[data-item-field="price"]').value=variant?.price??it.price??"";
      row.querySelector('[data-item-field="range"]').value=variant?.range||"";
      row.querySelector('[data-item-field="pax"]').value=it.pax||"";
      row.querySelector('[data-item-field="category"]').value=S.cats.find(c=>c.id===it.category_id)?.name||"";
      row.querySelector('[data-item-field="includes"]').value=Array.isArray(it.includes)?it.includes.join("\n"):"";
    });
    $("#editItems").querySelectorAll("[data-item-remove]").forEach(b=>b.onclick=()=>{
      const current = readItems();
      current.splice(+b.dataset.itemRemove,1);
      renderItems(current);
      updateEstimatedSubtotal();
    });
  };
  const readItems = () => [...$("#editItems").querySelectorAll(".edit-item")].map(row=>{
    const value=field=>row.querySelector(`[data-item-field="${field}"]`).value.trim();
    const rawPrice=value("price");
    const selection=row.querySelector("[data-item-name]").value;
    return {
      name:selection==="custom"?value("custom-name"):S.items.find(it=>it.id===Number(selection))?.name||"",
      variant:value("variant"),qty:Number(value("qty")),
      price:rawPrice===""?null:Number(rawPrice),range:value("range"),
      pax:value("pax"),category:value("category"),
      includes:value("includes").split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
    };
  });
  const updateEstimatedSubtotal = () => {
    const current=readItems();
    const subtotal=current.reduce((sum,item)=>sum+
      (Number.isFinite(item.price)?item.price:0)*(Number.isFinite(item.qty)?item.qty:0),0);
    const estimated=current.some(item=>item.price==null||item.range);
    $("#editSubtotal").value=subtotal.toFixed(2);
    $("#editEstimates").checked=estimated;
    $("#editSubtotalLabel").textContent=estimated?"Estimated subtotal":"Subtotal";
  };
  $("#editItems").addEventListener("input",updateEstimatedSubtotal);
  $("#editItems").addEventListener("change",updateEstimatedSubtotal);
  renderItems(items);
  updateEstimatedSubtotal();
  $("#addOrderItem").onclick=()=>{
    const current=readItems();
    current.push({name:"",variant:"",qty:1,price:null,range:"",pax:"",category:"",includes:[]});
    renderItems(current);
    updateEstimatedSubtotal();
  };
  $("#editOrderWhatsApp").onclick=()=>{
    const recipient=S.settings?.whatsapp;
    if(!recipient){ toast("Set the business WhatsApp number in Settings first",true); return; }
    const customer=$("#editCustomer").value.trim();
    const phone=$("#editPhone").value.trim();
    const mode=$("#editMode").value;
    const address=$("#editAddress").value.trim();
    const date=$("#editDate").value;
    const time=$("#editTime").value;
    const notes=$("#editNotes").value.trim();
    const current=readItems();
    if(!customer||phone.length<5||current.some(item=>!item.name||!Number.isInteger(item.qty)||item.qty<1)){
      toast("Complete the customer details and valid order items first",true); return;
    }
    if(mode==="Delivery"&&!address){ toast("Add a delivery address first",true); return; }
    const subtotal=current.reduce((sum,item)=>sum+
      (Number.isFinite(item.price)?item.price:0)*(Number.isFinite(item.qty)?item.qty:0),0);
    const estimated=current.some(item=>item.price==null||item.range);
    const line="━━━━━━━━━━━━━━━";
    const count=current.reduce((sum,item)=>sum+item.qty,0);
    const itemLines=current.flatMap(item=>{
      const price=item.price==null?"_price on request_":item.range?`AED ${item.range}`:money(item.price*item.qty);
      const head=`*${item.name}*${item.variant?` (${item.variant})`:""}  ×${item.qty}\n     Price: ${price}${item.qty>1&&item.price!=null&&!item.range?` _(${money(item.price)} each)_`:""}`;
      return [head,...(item.pax?[`     Good for ${item.pax}`]:[]),...(item.includes||[]).map(include=>`     - ${include}`),""];
    });
    const deliveryDate=whatsappOrderDate(date,time);
    const message=[
      `*UPDATED ORDER · FEBYS*`,
      `Ref: *${o.ref}*`,
      line,
      `*MY ORDER* (${count} item${count===1?"":"s"})`,
      "",
      ...itemLines,
      line,
      `*${estimated?"Estimated subtotal":"Subtotal"}: ${money(subtotal)}*`,
      $("#editChafing").checked?"Chafing dish rental: *Yes please*":"",
      `_Delivery fee & final total to be confirmed_`,
      line,
      `*CUSTOMER*`,
      `     ${customer}`,
      `     Mobile: ${phone}`,
      "",
      mode==="Delivery"?"*DELIVERY*":"*PICKUP*",
      `     Date: ${deliveryDate}`,
      mode==="Delivery"?`     Address: ${address}`:"     Pickup at: Feby's, Al Rigga, Corniche Deira",
      notes?`\n*NOTES*\n     ${notes}`:"",
      line,
      `Salamat po! Looking forward to it.`
    ].filter((value,index,all)=>!(value===""&&all[index-1]==="")).join("\n");
    window.open(`${waLink(recipient)}&text=${encodeURIComponent(message)}`,"_blank","noopener");
  };
  $("#saveOrderEdit").onclick=async()=>{
    const name=$("#editCustomer").value.trim(), phone=$("#editPhone").value.trim();
    const subtotal=Number($("#editSubtotal").value);
    const updatedItems=readItems();
    if(!name||name.length>120||phone.length<5||phone.length>40){
      toast("Enter a customer name and a valid phone number",true); return;
    }
    if(!updatedItems.length||updatedItems.some(i=>!i.name||!Number.isInteger(i.qty)||i.qty<1||
      (i.price!==null&&(!Number.isFinite(i.price)||i.price<0)))){
      toast("Add at least one valid item with a name and quantity",true); return;
    }
    if(!Number.isFinite(subtotal)||subtotal<0){
      toast("Enter a valid non-negative subtotal",true); return;
    }
    const mode=$("#editMode").value;
    const address=$("#editAddress").value.trim();
    if(address.length>500||$("#editNotes").value.length>1000){
      toast("Address or customer notes are too long",true); return;
    }
    if(mode==="Delivery"&&!address){
      toast("Add a delivery address",true); return;
    }
    const changes={
      customer_name:name,phone,mode,address:address||null,
      order_date:$("#editDate").value||null,order_time:$("#editTime").value||null,
      chafing:$("#editChafing").checked,notes:$("#editNotes").value.trim()||null,
      items:updatedItems,subtotal,has_estimates:$("#editEstimates").checked
    };
    const button=$("#saveOrderEdit"); button.disabled=true;
    const { data,error }=await sb.from("orders").update(changes).eq("id",id).select().single();
    if(error){ button.disabled=false; return fail(error,"Couldn't update order"); }
    Object.assign(o,data); expandedOrders.add(id); closeModal(); renderOrders(); toast("Order updated");
  };
}
async function setOrderStatus(id, status){
  const { data, error } = await sb.from("orders").update({ status }).eq("id", id).select().single();
  if(error) return fail(error, "Couldn't update");
  Object.assign(S.orders.find(o=>o.id===id), data); updateBadge(); renderOrders();
  toast({ confirmed:"Order confirmed", completed:"Marked completed", cancelled:"Order cancelled", new:"Moved back to New" }[status]);
}
async function saveOrderNote(id, note){
  const { error } = await sb.from("orders").update({ admin_note: note.trim() || null }).eq("id", id);
  if(error) return fail(error, "Couldn't save note");
  S.orders.find(o=>o.id===id).admin_note = note.trim() || null; toast("Note saved");
}

/* ============================================================
   MODAL HELPERS
   ============================================================ */
function modal(html){
  $("#modalRoot").innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  $("#modalRoot").querySelectorAll("[data-close]").forEach(b=>b.onclick=closeModal);
  $("#modalRoot .overlay").addEventListener("mousedown", e=>{ if(e.target.classList.contains("overlay")) closeModal(); });
}
function closeModal(){ $("#modalRoot").innerHTML = ""; }
document.addEventListener("keydown", e=>{ if(e.key==="Escape") closeModal(); });
function confirmBox(title, text, okLabel, onOk){
  modal(`<div class="mh"><h3>${esc(title)}</h3><button class="x" data-close>×</button></div>
    <div class="mb"><p>${esc(text)}</p></div>
    <div class="mf"><button class="btn ghost" data-close>Cancel</button><button class="btn danger" id="okBtn">${esc(okLabel)}</button></div>`);
  $("#okBtn").onclick = async () => { $("#okBtn").disabled = true; closeModal(); await onOk(); };
}

/* ---------- start ---------- */
setLoginMode("signin");
} else {
/* ============================================================
   MENU DATA — managed in admin.html (stored in Supabase).
   The list below is only a fallback, shown if the live menu
   can't be loaded (e.g. no internet).
   ============================================================ */
const { SUPABASE_URL, SUPABASE_KEY } = window.FEBYS_SITE;
let WHATSAPP = window.FEBYS_SITE.WHATSAPP;
let INQUIRY_WA = WHATSAPP;   // catering inquiries (admin → WhatsApp & settings); falls back to the orders number
let MENU = [
  { id:"combos", name:"Holiday Combos", note:"Bundles for gatherings", items:[
    { id:"c1", name:"Combo 1", price:180, tone:"g2", list:["1 kilo Lechon Kawali / Crispy Pata","Feby's Fried Chicken","Shanghai (30 pcs)"] },
    { id:"c2", name:"Combo 2", price:250, tone:"g2", list:["1 kilo Lechon Roll","1 kilo Lechon Kawali / Crispy Pata","Feby's Fried Chicken","Shanghai (30 pcs)"] },
    { id:"c3", name:"Combo 3", price:360, tone:"g2", list:["1 kilo Lechon Roll","1 Half Tray Kaldereta / Kare-Kare","1 Half Tray Sisig","Feby's Fried Chicken","Shanghai (30 pcs)"] },
  ]},
  { id:"packages", name:"Party Packages", note:"Complete spreads by guest count", items:[
    { id:"pa", name:"Package A", pax:"4–6 pax", price:450, tone:"g1", list:["1 Half Tray Pasta / Noodles","1 Tray Rice","1 kilo Lechon Belly Roll","2 Half Tray Main Course","1 Half Tray Kakanin"] },
    { id:"pb", name:"Package B", pax:"10–12 pax", price:800, tone:"g1", list:["1 Big Tray Pasta / Noodles","1 Big Tray Rice","2 kilos Lechon Belly Roll","2 Big Tray Main Course","1 Half Tray Kakanin"] },
  ]},
  { id:"specials", name:"Specials", note:"Lechon & cochinillo", items:[
    { id:"coch", name:"Cochinillo", tone:"g3", badge:"Whole roast pig", desc:"Whole roasted suckling pig with crackling skin. Choose the size.",
      variants:[{label:"8 kilos",price:900},{label:"9 kilos",price:1000},{label:"10 kilos",price:1100},{label:"11 kilos",price:1200}] },
    { id:"ulo", name:"Lechon Ulo", tone:"g3", desc:"Roasted lechon head. Final price depends on size; we'll confirm it on WhatsApp.",
      variants:[{label:"Half",price:150,range:"150–200"},{label:"Whole",price:300,range:"300–350"}] },
  ]},
  { id:"trays", name:"Food Trays", note:"Ask us for today's prices", items:[
    { id:"t1", name:"Lechon Kawali / Crispy Pata", tone:"g4", price:null, desc:"Deep-fried pork belly or pork knuckle, served with sauce." },
    { id:"t2", name:"Lechon Belly Roll", tone:"g4", price:null, desc:"Herb-stuffed rolled pork belly, roasted until crisp." },
    { id:"t3", name:"Kare-Kare", tone:"g4", price:null, desc:"Oxtail and vegetables in rich peanut sauce with bagoong." },
  ]},
];

/* ---------- state ---------- */
let cart = [];
try { cart = JSON.parse(localStorage.getItem("febys_cart")||"[]"); } catch(e){ cart=[]; }
// drop anything malformed left over from an older version of the site
if(!Array.isArray(cart)) cart = [];
cart = cart.filter(l => l && typeof l.name === "string" && Number.isFinite(l.qty) && l.qty > 0);
// tomorrow's date in the visitor's own time zone (toISOString alone is UTC, which is "today" in Dubai after 8pm)
const tomorrowISO = () => { const d = new Date(Date.now() + 86400000); return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
// trim text fields, mark empty/invalid required ones, focus the first; returns true when all good
function checkFields(form){
  let first = null;
  form.querySelectorAll("input:not([type=radio]):not([type=checkbox]):not([type=date]):not([type=time]),textarea").forEach(el => { el.value = el.value.trim(); });
  form.querySelectorAll("[required]").forEach(el => {
    const bad = !el.value || !el.checkValidity();
    el.classList.toggle("bad", bad); el.setAttribute("aria-invalid", bad);
    if(bad && !first) first = el;
  });
  if(first){ first.focus(); return false; }
  return true;
}
// clear a field's error mark as soon as it's fixed (inquiry form and checkout)
document.addEventListener("input", e => {
  const el = e.target;
  if(el.classList && el.classList.contains("bad") && el.value.trim() && el.checkValidity()){ el.classList.remove("bad"); el.setAttribute("aria-invalid", false); }
});
const save = () => { try{ localStorage.setItem("febys_cart", JSON.stringify(cart)); }catch(e){} };
const chosen = {}; // selected variant per item
const fmt = n => "AED " + n.toLocaleString("en-US");
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ---------- render menu ----------
   menu.html (body.menu-page) shows the full ordering page; the home page shows
   every category as a printed-menu board that links into it. Both share one cart. */
const MENU_PAGE = document.body.classList.contains("menu-page");
function renderMenu(){
  if(MENU_PAGE) return renderOrderPage();
  $("#tabs").classList.add("hidden");   // the whole board fits on one sheet; no jump links needed
  // box at most two specials on the whole sheet, in categories that aren't next to each other
  boardHot = new Set(); let lastHot = -2;
  MENU.forEach((c, i) => { const it = c.items.slice(0, 6).find(x => x.badge); if(it && boardHot.size < 2 && i - lastHot > 1){ boardHot.add(it.id); lastHot = i; } });
  $("#menuRoot").innerHTML = `<div class="clipboard"><span class="clip" aria-hidden="true"></span>
    <div class="board-mast"><img src="media/logo_trns.png" width="1468" height="779" alt="Feby's"><span>Menu</span></div>
    <div class="board">${MENU.map(boardPanel).join("")}</div></div>`;
  boardPanels = [...document.querySelectorAll("#menuRoot .bp")];
  boardCols = 0; layoutBoard();
}
/* Lay the panels into columns (each into the shortest so far), then fill the space left
   at the foot of the shorter columns with real dish photos, so the sheet ends level. */
let boardPanels = [], boardCols = 0, boardWidth = 0, boardHot = new Set();
const BOARD_FALLBACK_PHOTOS = [["media/spread.jpg","A table of Feby's dishes"],["media/Lechon Roll.jpg","Lechon Belly Roll"],["media/grazing.jpg","Grazing table"],
  ["media/halo-halo.jpg","Halo-Halo"],["media/lasagna.jpg","Lasagna"],["media/cakes.jpg","Moist chocolate cake"],["media/chafing.jpg","Buffet catering"],["media/yakitori.jpg","Grilled skewers"]];
function boardPhotos(){
  const live = [];
  MENU.forEach(c => c.items.forEach(it => {
    if(it.photo && !/^combo 2$/i.test(it.name.trim())) live.push({ src: it.photo, name: it.name, price: itemPriceText(it) });   // owner asked: not the Combo 2 photo
  }));
  if(live.length >= 4){
    const picked = []; for(let i = 0; i < live.length; i += 3) picked.push(live[i]);
    const order = picked.concat(live.filter((_, i) => i % 3));
    // owner's picks lead: Kare-Kare first, then Lechon Roll
    const lead = [/kare-kare/i, /lechon roll/i].map(rx => order.find(p => rx.test(p.name))).filter(Boolean);
    return lead.concat(order.filter(p => !lead.includes(p)));
  }
  return BOARD_FALLBACK_PHOTOS.map(([src, name]) => ({ src, name, price: "" }));
}
function layoutBoard(){
  const board = $("#menuRoot .board"); if(!board || !boardPanels.length) return;
  const w = board.clientWidth, n = w >= 900 ? 4 : w >= 620 ? 3 : w >= 300 ? 2 : 1;
  if(n === boardCols && Math.abs(w - boardWidth) < 2) return;
  boardCols = n; boardWidth = w;
  board.classList.add("laid"); board.classList.remove("filled");
  board.innerHTML = "";
  const cols = Array.from({ length: n }, () => { const c = document.createElement("div"); c.className = "bcol"; board.appendChild(c); return c; });
  boardPanels.forEach(p => cols.reduce((a, b) => b.offsetHeight < a.offsetHeight ? b : a).appendChild(p));
  const tallest = Math.max(...cols.map(c => c.offsetHeight)), GAP = 14, photos = boardPhotos();
  let k = 0;
  cols.forEach(col => {
    let room = tallest - col.offsetHeight - GAP;
    while(room >= 110 && k < photos.length){
      const h = room > 460 ? Math.round(room / 2 - GAP / 2) : room;
      const ph = photos[k++];
      col.insertAdjacentHTML("beforeend", `<figure class="bph" style="height:${h}px"><img src="${esc(ph.src)}" alt="${esc(ph.name)}" loading="lazy"><figcaption>${esc(ph.name)}${ph.price?` <b>${esc(ph.price)}</b>`:""}</figcaption></figure>`);
      room -= h + GAP;
    }
  });
  board.classList.add("filled");   // any gap too small for a photo is taken up by the column's last item
}
if(!MENU_PAGE){
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(layoutBoard, 150); });
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(() => { boardCols = 0; layoutBoard(); });
}
const num = n => Number(n).toLocaleString("en-US");
// panels cycle through the palette: white, soft rose, white, solid rust
function boardPanel(c, i){
  const tone = ["light","tint","light","dark"][i % 4];
  return `<section class="bp bp-${tone}" id="board-${esc(c.id)}" aria-labelledby="bh-${esc(c.id)}">
    <h3 id="bh-${esc(c.id)}">${esc(c.name)}</h3>
    ${c.note?`<p class="bp-note">${esc(c.note)}</p>`:""}
    <ul>${c.items.slice(0, 6).map(boardRow).join("")}</ul>
    <a class="bp-link" href="menu.html#cat-${esc(c.id)}">${c.items.length > 6 ? `See all ${c.items.length} ${esc(c.name)}` : `Order ${esc(c.name)}`} <span aria-hidden="true">→</span></a>
  </section>`;
}
function boardRow(it){
  const vs = it.variants || [];
  const price = vs.length > 1 ? `from ${num(Math.min(...vs.map(v => v.price)))}`
              : vs.length === 1 ? (vs[0].range || num(vs[0].price))
              : it.price == null ? "Ask us" : num(it.price);
  const portion = vs.length === 1 ? vs[0].label : it.pax ? `Good for ${it.pax}` : "";
  const sub = it.list ? it.list.join(" · ") : "";   // the board stays compact: bundles list contents, dish descriptions live on the full menu
  const opts = vs.length > 1 ? vs.map(v => `${v.label} ${v.range || num(v.price)}`).join(" · ") : "";
  return `<li class="br${boardHot.has(it.id)?" hot":""}${it.list?" bundle":""}">
    <div class="br-top"><span class="br-name">${esc(it.name)}</span><span class="br-dots" aria-hidden="true"></span><span class="br-price">${esc(price)}</span></div>
    ${portion||it.badge?`<div class="br-tags">${portion?`<span class="br-portion">${esc(portion)}</span>`:""}${it.badge?`<span class="br-badge">${esc(it.badge)}</span>`:""}</div>`:""}
    ${sub?`<p class="br-sub">${esc(sub)}</p>`:""}
    ${opts?`<p class="br-sub br-opts">${esc(opts)}</p>`:""}
  </li>`;
}
function findItem(id){ for(const c of MENU) for(const it of c.items) if(it.id===id) return it; }

/* ---------- cart ---------- */
function addToCart(id, qty = 1){
  const it = findItem(id);
  if(it.variants && chosen[id]==null) chosen[id] = 0;
  const v = it.variants ? it.variants[chosen[id]] : null;
  const key = id + (v?"|"+v.label:"");
  const ex = cart.find(l=>l.key===key);
  if(ex) ex.qty += qty;
  else cart.push({ key, name:it.name, variant:v?v.label:"", price:v?v.price:it.price, range:v&&v.range?v.range:"", qty,
                   list: it.list || [], pax: it.pax || "", cat: (MENU.find(c=>c.items.includes(it))||{}).name || "",
                   photo: it.photo || "", tone: it.tone || "g1" });
  save(); updateCount(); toast(`${qty>1?qty+" × ":""}${it.name}${v?" · "+v.label:""} added`);
}
function updateCount(){ $("#cartCount").textContent = cart.reduce((s,l)=>s+l.qty,0); syncSide(); }
function total(){ return cart.reduce((s,l)=>s+(l.price||0)*l.qty,0); }
const hasEstimates = () => cart.some(l=>l.price==null || l.range);

// keep Tab / Shift+Tab inside an open dialog or drawer
function trapTab(root, e){
  const f = [...root.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')]
    .filter(el => el.offsetParent !== null);
  if(!f.length) return;
  const first = f[0], last = f[f.length-1];
  if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
  else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
}
let cartReturn = null;
function openCart(){
  cartReturn = document.activeElement;
  $("#overlay").classList.add("show"); const d = $("#drawer"); d.classList.add("show"); d.inert = false;
  renderCart(); $("#closeCart").focus();
}
function closeCart(){
  $("#overlay").classList.remove("show"); const d = $("#drawer"); d.classList.remove("show"); d.inert = true;
  if(cartReturn && document.contains(cartReturn)) cartReturn.focus(); cartReturn = null;
}
$("#openCart").onclick = openCart; $("#closeCart").onclick = closeCart; $("#overlay").onclick = closeCart;
document.addEventListener("keydown", e => {
  const d = $("#drawer");
  if(!d.classList.contains("show") || !$("#lightbox").classList.contains("hidden")) return;
  if(e.key === "Escape") closeCart(); else if(e.key === "Tab") trapTab(d, e);
});

function renderCart(){
  $("#dTitle").textContent = "Your order";
  if(!cart.length){
    $("#dBody").innerHTML = `<div class="empty"><img class="mark" src="media/logo.jpg" alt=""><p>Your order is empty.<br>Add something delicious from the menu.</p></div>`;
    $("#dFoot").innerHTML = `<button class="btn btn-dark full" id="browseMenu">Browse the menu</button>`;
    $("#browseMenu").onclick = () => {
      closeCart();
      if(MENU_PAGE) $("#opSearch").focus(); else location.href = "menu.html";
    };
    return;
  }
  const count = cart.reduce((n,l)=>n+l.qty,0);
  const onRequest = cart.filter(l=>l.price==null).length;
  $("#dBody").innerHTML = `<div class="cart-head"><span>${count} item${count>1?"s":""}</span><span>${cart.length} dish${cart.length>1?"es":""}</span></div>`
  + cart.map((l,i)=>{
    const each = l.price==null ? "" : l.range ? `AED ${esc(l.range)} each` : `${fmt(l.price)} each`;
    const lineTotal = l.price==null ? `<small>Price</small>on request`
                    : l.range ? `<small>approx.</small>AED ${esc(l.range)}${l.qty>1?` ×${l.qty}`:""}`
                    : fmt(l.price*l.qty);
    const list = l.list || [];
    return `
    <div class="line">
      <div class="line-top">
        <div class="lthumb ${esc(l.tone||"g1")}">${l.photo?`<img src="${esc(l.photo)}" alt="">`:esc(l.name.trim().charAt(0))}</div>
        <div>
          <b>${esc(l.name)}</b>
          ${(l.variant||l.pax||l.cat) ? `<div class="chips">
            ${l.variant?`<span class="chip">${esc(l.variant)}</span>`:""}
            ${l.pax?`<span class="chip">Good for ${esc(l.pax)}</span>`:""}
            ${l.cat?`<span class="chip alt">${esc(l.cat)}</span>`:""}
          </div>`:""}
          ${each?`<div class="each">${each}</div>`:""}
        </div>
      </div>
      ${list.length ? `<details class="incl" ${list.length<=6?"open":""}>
        <summary>What's included · ${list.length}</summary>
        <ul>${list.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>
      </details>` : ""}
      <div class="line-bot">
        <div class="qty"><button data-q="${i}" data-d="-1" aria-label="Less">−</button><span>${l.qty}</span><button data-q="${i}" data-d="1" aria-label="More">+</button></div>
        <button class="rm" data-rm="${i}">Remove</button>
        <div class="lp">${lineTotal}</div>
      </div>
    </div>`;}).join("")
  + `<div class="sum">
      <div><span>Items</span><span>${count}</span></div>
      ${onRequest?`<div class="muted"><span>${onRequest} dish${onRequest>1?"es":""} priced on request</span><span>confirmed on WhatsApp</span></div>`:""}
    </div>`;
  $("#dFoot").innerHTML = `
    <div class="tot"><span>${hasEstimates()?"Estimated subtotal":"Subtotal"}</span><b>${fmt(total())}</b></div>
    <div class="note">Excludes delivery${hasEstimates()?"; final prices for some items confirmed on WhatsApp":""}. Advance booking required.</div>
    <button class="btn btn-dark full" id="toCheckout">Continue to details</button>`;
  $("#toCheckout").onclick = renderCheckout;
}
$("#dBody").addEventListener("click", e=>{
  const rm = e.target.closest("[data-rm]");
  if(rm){ cart.splice(+rm.dataset.rm,1); save(); updateCount(); return renderCart(); }
  const b = e.target.closest("[data-q]"); if(!b) return;
  const l = cart[+b.dataset.q]; l.qty += +b.dataset.d;
  if(l.qty<=0) cart.splice(+b.dataset.q,1);
  save(); updateCount(); renderCart();
});

function renderCheckout(){
  $("#dTitle").textContent = "Your details";
  const min = tomorrowISO();
  const pickup = orderMode() === "Pickup";
  $("#dBody").innerHTML = `
    <button class="back" id="back">← Back to order</button>
    <form class="co" id="co">
      <label>Full name<input name="name" required autocomplete="name"></label>
      <label>Mobile / WhatsApp<input name="phone" required type="tel" inputmode="tel" pattern="\\+?[\\d \\(\\)\\-]{9,20}" title="A mobile number, for example 050 123 4567" placeholder="05X XXX XXXX" autocomplete="tel"></label>
      <div class="seg">
        <input type="radio" name="mode" id="m1" value="Delivery" ${pickup?"":"checked"}><label for="m1">Delivery</label>
        <input type="radio" name="mode" id="m2" value="Pickup" ${pickup?"checked":""}><label for="m2">Pickup</label>
      </div>
      <label id="addrWrap"${pickup?' style="display:none"':""}>Delivery address<textarea name="address" rows="2" ${pickup?"":"required"} placeholder="Building, street, area"></textarea></label>
      <div class="row2">
        <label>Date<input name="date" type="date" required min="${min}" value="${min}"></label>
        <label>Time<input name="time" type="time" required value="12:00"></label>
      </div>
      <label class="check"><input type="checkbox" name="chafing"> Add chafing dish rental (extra charge)</label>
      <label>Notes<textarea name="notes" rows="2" placeholder="Occasion, allergies, special requests"></textarea></label>
    </form>`;
  $("#dFoot").innerHTML = `
    <div class="tot"><span>${hasEstimates()?"Estimated subtotal":"Subtotal"}</span><b>${fmt(total())}</b></div>
    <div class="note">We'll confirm availability, delivery fee and final total on WhatsApp.</div>
    <button class="btn btn-dark full" id="send">Send order on WhatsApp</button>`;
  $("#back").onclick = renderCart;
  document.querySelectorAll('input[name=mode]').forEach(r=>r.onchange=()=>{
    const delivery = $("#m1").checked;
    setOrderMode(delivery ? "Delivery" : "Pickup");
    $("#addrWrap").style.display = delivery ? "" : "none";
    const addr = $("#co [name=address]");
    addr.required = delivery;
    if(!delivery){ addr.classList.remove("bad"); addr.setAttribute("aria-invalid", false); }
  });
  $("#send").onclick = sendOrder;
}

/* ---------- WhatsApp order message ---------- */
/* Opens WhatsApp to the number currently saved in admin → WhatsApp & settings.
   The tab opens straight away (so pop-up blockers allow it), then goes to the latest
   saved number; if that check is slow it uses the number loaded with the page. */
async function latestNumbers(){
  try{
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch(`${SUPABASE_URL}/rest/v1/settings?select=whatsapp,inquiry_whatsapp&id=eq.1`, { headers:{ apikey:SUPABASE_KEY, "Accept-Profile":"febys" }, cache:"no-store", signal:ctl.signal });
    clearTimeout(t);
    const st = r.ok ? (await r.json())[0] : null;
    if(st && st.whatsapp){ WHATSAPP = st.whatsapp; INQUIRY_WA = st.inquiry_whatsapp || st.whatsapp; }
  }catch(e){ /* keep the numbers we already have */ }
}
function openWhatsApp(kind, msg){
  const win = window.open("", "_blank");
  if(win){ try{ win.document.title = "Opening WhatsApp…"; win.document.body.innerHTML = '<p style="font:16px sans-serif;padding:24px">Opening WhatsApp…</p>'; }catch(e){} }
  latestNumbers().then(() => {
    const phone = kind === "inquiry" ? (INQUIRY_WA || WHATSAPP) : WHATSAPP;
    const url = `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(msg)}`;
    // pop-up blocked: go to WhatsApp in this tab rather than losing the message
    if(win && !win.closed) win.location.href = url; else location.href = url;
  });
}
function prettyDate(iso, time){
  try{
    const d = new Date(iso + "T" + (time||"12:00"));
    const day = d.toLocaleDateString("en-GB", { weekday:"short", day:"numeric", month:"short", year:"numeric" });
    const hr = d.toLocaleTimeString("en-US", { hour:"numeric", minute:"2-digit" });
    return `${day}, ${hr}`;
  }catch(e){ return `${iso}, ${time}`; }
}
function saveOrder(order){
  try{
    fetch(`${SUPABASE_URL}/rest/v1/rpc/place_order`, {
      method:"POST", keepalive:true,
      headers:{ apikey:SUPABASE_KEY, "Content-Type":"application/json", "Content-Profile":"febys" },
      body: JSON.stringify({ p: order })
    }).then(r=>{ if(!r.ok) r.text().then(t=>console.warn("Order not saved:", t)); })
      .catch(e=>console.warn("Order not saved:", e));
  }catch(e){ console.warn("Order not saved:", e); }
}
function sendOrder(){
  const f = $("#co");
  if(!checkFields(f)){ f.reportValidity(); return; }
  if(!cart.length){ renderCart(); return; }
  const d = Object.fromEntries(new FormData(f));

  const ref = "FB-" + new Date().toISOString().slice(5,10).replace("-","") + "-" + Math.floor(1000 + Math.random()*9000);
  const line = "━━━━━━━━━━━━━━━";
  const count = cart.reduce((s,l)=>s+l.qty,0);
  const items = cart.flatMap((l,i)=>{
    const price = l.price==null ? "_price on request_" : l.range ? `AED ${l.range}` : fmt(l.price*l.qty);
    const head = `*${l.name}*${l.variant?` (${l.variant})`:""}  ×${l.qty}\n     Price: ${price}${l.qty>1 && l.price!=null && !l.range ? ` _(${fmt(l.price)} each)_` : ""}`;
    const extra = [];
    if(l.pax) extra.push(`     Good for ${l.pax}`);
    (l.list||[]).forEach(x=>extra.push(`     - ${x}`));
    return [head, ...extra, ""];
  });

  const msg = [
    `*NEW ORDER · FEBYS*`,
    `Ref: *${ref}*`,
    line,
    `*MY ORDER* (${count} item${count>1?"s":""})`,
    "",
    ...items,
    line,
    `*${hasEstimates()?"Estimated subtotal":"Subtotal"}: ${fmt(total())}*`,
    d.chafing ? `Chafing dish rental: *Yes please*` : "",
    `_Delivery fee & final total to be confirmed_`,
    line,
    `*CUSTOMER*`,
    `     ${d.name}`,
    `     Mobile: ${d.phone}`,
    "",
    d.mode==="Delivery" ? `*DELIVERY*` : `*PICKUP*`,
    `     Date: ${prettyDate(d.date, d.time)}`,
    d.mode==="Delivery" ? `     Address: ${d.address.trim()}` : `     Pickup at: Feby's, Al Rigga, Corniche Deira`,
    d.notes.trim() ? `\n*NOTES*\n     ${d.notes.trim()}` : "",
    line,
    `Salamat po! Looking forward to it.`
  ].filter((x,i,a)=>!(x==="" && a[i-1]==="")).join("\n");

  // save a copy for the admin Orders page (runs in the background; WhatsApp opens regardless)
  saveOrder({
    ref, name: d.name.trim(), phone: d.phone.trim(), mode: d.mode,
    address: d.mode==="Delivery" ? d.address.trim() : "", date: d.date, time: d.time,
    chafing: !!d.chafing, notes: (d.notes||"").trim(),
    subtotal: total(), has_estimates: hasEstimates(),
    items: cart.map(l=>({ name:l.name, variant:l.variant||"", qty:l.qty, price:l.price, range:l.range||"", pax:l.pax||"", category:l.cat||"", includes:l.list||[] }))
  });

  openWhatsApp("whatsapp", msg);
  cart = []; save(); updateCount(); closeCart(); toast("Opening WhatsApp…");
}

let tt; function toast(t){ const el=$("#toast"); el.textContent=t; el.classList.add("show"); clearTimeout(tt); tt=setTimeout(()=>el.classList.remove("show"),1800); }

/* ============================================================
   ORDER PAGE (menu.html) — categories + search bar, dish cards,
   dish dialog, order panel beside the menu, phone order bar.
   ============================================================ */
const MODE_KEY = "febys_mode";
function orderMode(){ try{ return localStorage.getItem(MODE_KEY) === "Pickup" ? "Pickup" : "Delivery"; }catch(e){ return "Delivery"; } }
function setOrderMode(m){
  try{ localStorage.setItem(MODE_KEY, m); }catch(e){}
  const r = document.querySelector(`input[name=opMode][value="${m}"]`); if(r) r.checked = true;
}
let opQuery = "", dishId = null, dishQty = 1, catSpy = null;
const ICON_PLUS = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`;
const ICON_MINUS = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>`;

/* category strip: arrow buttons for mouse users when the chips overflow */
function updCatArrows(){
  const bar = $("#opCats"), wrap = bar.parentElement;
  const over = bar.scrollWidth > bar.clientWidth + 2;
  wrap.classList.toggle("overflow", over);
  wrap.classList.toggle("at-start", bar.scrollLeft <= 2);
  wrap.classList.toggle("at-end", bar.scrollLeft + bar.clientWidth >= bar.scrollWidth - 2);
}

function itemPriceText(it){
  const vs = it.variants || [];
  if(vs.length === 1) return vs[0].range ? `AED ${vs[0].range}` : fmt(vs[0].price);
  if(vs.length > 1) return `From ${fmt(Math.min(...vs.map(v => v.price)))}`;
  return it.price == null ? "Price on request" : fmt(it.price);
}
function opCard(it){
  const portion = it.variants && it.variants.length === 1 ? it.variants[0].label : it.pax ? `Good for ${it.pax}` : "";
  const summary = it.list ? it.list.join(" · ") : (it.desc || "");
  const price = itemPriceText(it);
  return `<button type="button" class="op-item${it.photo?" has-pic":""}" data-open="${esc(it.id)}" aria-label="${esc(it.name)}, ${esc(price)}. See details">
    <span class="op-item-text">
      <span class="op-item-name">${esc(it.name)}</span>
      ${portion||it.badge?`<span class="op-tags">${portion?`<span class="pax">${esc(portion)}</span>`:""}${it.badge?`<span class="badge">${esc(it.badge)}</span>`:""}</span>`:""}
      ${summary?`<span class="op-item-desc">${esc(summary)}</span>`:""}
      <span class="op-item-price${it.price==null && !it.variants ? " ask" : ""}">${esc(price)}</span>
    </span>
    ${it.photo?`<span class="op-item-pic"><img src="${esc(it.photo)}" alt="" loading="lazy"></span>`:""}
    <span class="op-plus" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>
  </button>`;
}
function renderOrderPage(){
  $("#opCats").innerHTML = MENU.map(c => `<a class="op-chip" href="#cat-${esc(c.id)}" data-cat="${esc(c.id)}">${esc(c.name)}</a>`).join("");
  $("#opMenu").innerHTML = MENU.map(c => `
    <section class="op-cat" id="cat-${esc(c.id)}" aria-labelledby="h-${esc(c.id)}">
      <div class="op-cat-head"><h2 id="h-${esc(c.id)}">${esc(c.name)}</h2>${c.note?`<p>${esc(c.note)}</p>`:""}</div>
      <div class="op-grid">${c.items.map(opCard).join("")}</div>
    </section>`).join("");
  applySearch(); watchCats(); syncSide(); updCatArrows();
  // arriving from a home-page category link (menu.html#cat-…)
  if(location.hash.startsWith("#cat-") && !renderOrderPage.jumped){
    const t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if(t){ renderOrderPage.jumped = true; requestAnimationFrame(() => t.scrollIntoView()); }
  }
}

/* search */
function applySearch(){
  const q = opQuery.trim().toLowerCase();
  let shown = 0;
  MENU.forEach(c => {
    const sec = document.getElementById("cat-" + c.id); if(!sec) return;
    let n = 0;
    sec.querySelectorAll(".op-item").forEach(el => {
      const it = findItem(el.dataset.open);
      const hay = [it.name, it.desc, it.badge, it.pax, c.name, ...(it.list||[]), ...(it.variants||[]).map(v => v.label)].join(" ").toLowerCase();
      const ok = !q || hay.includes(q);
      el.hidden = !ok; if(ok) n++;
    });
    sec.hidden = !n;
    const chip = document.querySelector(`.op-chip[data-cat="${CSS.escape(c.id)}"]`); if(chip) chip.hidden = !n;
    shown += n;
  });
  $("#opEmpty").classList.toggle("hidden", shown > 0);
  $("#opEmptyQ").textContent = opQuery.trim();
  $("#opStatus").textContent = q ? `${shown} ${shown === 1 ? "dish" : "dishes"} found` : "";
  $("#opClear").hidden = !q;
  updCatArrows();
}
function clearSearch(){ $("#opSearch").value = ""; opQuery = ""; applySearch(); $("#opSearch").focus(); }

/* highlight the category being read, and keep its chip in view */
function setActiveChip(id){
  document.querySelectorAll(".op-chip").forEach(ch => {
    const on = ch.dataset.cat === id;
    ch.classList.toggle("on", on);
    if(on){
      ch.setAttribute("aria-current", "true");
      // keep the active chip clear of the edge fade and the arrow buttons
      const bar = $("#opCats"), l = ch.offsetLeft - bar.offsetLeft, r = l + ch.offsetWidth, pad = 56;
      if(l < bar.scrollLeft + pad || r > bar.scrollLeft + bar.clientWidth - pad) bar.scrollTo({ left: Math.max(0, l - pad), behavior: "smooth" });
    } else ch.removeAttribute("aria-current");
  });
}
function watchCats(){
  if(catSpy) catSpy.disconnect();
  if(!("IntersectionObserver" in window)) return;
  catSpy = new IntersectionObserver(es => {
    const vis = es.filter(e => e.isIntersecting).sort((a,b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if(vis) setActiveChip(vis.target.id.slice(4));
  }, { rootMargin: "-170px 0px -55% 0px" });
  document.querySelectorAll(".op-cat").forEach(s => catSpy.observe(s));
}

/* dish dialog */
function openDish(id){
  const it = findItem(id); if(!it) return;
  dishId = id; dishQty = 1;
  if(it.variants && chosen[id] == null) chosen[id] = 0;
  const one = it.variants && it.variants.length === 1 ? it.variants[0] : null;
  const many = it.variants && it.variants.length > 1;
  $("#dish").classList.toggle("no-pic", !it.photo);
  const tags = [one ? `<span class="pax">${esc(one.label)}</span>` : "", it.pax ? `<span class="pax">Good for ${esc(it.pax)}</span>` : "",
                it.badge ? `<span class="badge">${esc(it.badge)}</span>` : ""].join("");
  $("#dishBody").innerHTML = `
    ${it.photo ? `<div class="dish-pic"><img src="${esc(it.photo)}" alt="${esc(it.name)}"></div>` : ""}
    <div class="dish-info">
      <h2 id="dishTitle">${esc(it.name)}</h2>
      ${tags ? `<div class="op-tags">${tags}</div>` : ""}
      ${it.desc?`<p class="dish-desc">${esc(it.desc)}</p>`:""}
      ${it.list?`<div class="dish-incl"><h3>What's included</h3><ul>${it.list.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></div>`:""}
      ${many?`<fieldset class="dish-opts"><legend>Choose one</legend>${it.variants.map((x,i)=>`
        <label class="dish-opt"><input type="radio" name="dishVar" value="${i}" ${i===chosen[id]?"checked":""}>
          <span>${esc(x.label)}</span><b>${x.range?`AED ${esc(x.range)}`:fmt(x.price)}</b></label>`).join("")}</fieldset>`:""}
      <p class="dish-note" id="dishNote"></p>
    </div>`;
  drawDishFoot();
  const d = $("#dish");
  if(typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", "");
  $("#dishBody").scrollTop = 0;
}
function drawDishFoot(){
  const it = findItem(dishId), v = it.variants ? it.variants[chosen[dishId]] : null;
  const unit = v ? v.price : it.price;
  $("#dishQty").textContent = dishQty;
  $("#dishMinus").disabled = dishQty <= 1;
  $("#dishAdd").textContent = unit == null ? "Add to inquiry"
    : v && v.range ? `Add to order · approx. AED ${v.range}${dishQty>1?" ×"+dishQty:""}`
    : `Add to order · ${fmt(unit * dishQty)}`;
  $("#dishNote").textContent = unit == null ? "Price on request. We'll confirm it on WhatsApp."
    : v && v.range ? "Final price depends on size. We'll confirm it on WhatsApp." : "";
}
function closeDish(){ const d = $("#dish"); if(d.open){ if(typeof d.close === "function") d.close(); else d.removeAttribute("open"); } }

/* order panel beside the menu, and the phone bar */
function cartLinePrice(l){
  return l.price == null ? "On request" : l.range ? `approx. AED ${l.range}${l.qty>1?" ×"+l.qty:""}` : fmt(l.price * l.qty);
}
function syncSide(){
  if(!MENU_PAGE) return;
  const n = cart.reduce((s,l) => s + l.qty, 0);
  $("#opCartBody").innerHTML = cart.length ? cart.map((l,i) => `
    <div class="op-line">
      <div class="op-line-name"><b>${esc(l.name)}</b>${l.variant?`<span>${esc(l.variant)}</span>`:""}</div>
      <div class="op-line-price">${esc(cartLinePrice(l))}</div>
      <div class="op-line-ctl">
        <div class="qty"><button type="button" data-q="${i}" data-d="-1" aria-label="One less ${esc(l.name)}">${ICON_MINUS}</button><span>${l.qty}</span><button type="button" data-q="${i}" data-d="1" aria-label="One more ${esc(l.name)}">${ICON_PLUS}</button></div>
        <button type="button" class="rm" data-rm="${i}">Remove</button>
      </div>
    </div>`).join("")
    : `<div class="op-cart-empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12l-1 13H7L6 7Z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg><p>Your order is empty.</p><p>Choose a dish to add it here.</p></div>`;
  $("#opCartCount").textContent = n ? `${n} item${n>1?"s":""}` : "";
  $("#opSubLabel").textContent = hasEstimates() ? "Estimated subtotal" : "Subtotal";
  $("#opSubtotal").textContent = fmt(total());
  $("#opCheckout").disabled = !cart.length;
  $("#opMbar").classList.toggle("show", cart.length > 0);
  $("#opMbarCount").textContent = n;
  $("#opMbarTotal").textContent = fmt(total());
}

if(MENU_PAGE){
  setOrderMode(orderMode());
  document.querySelectorAll("input[name=opMode]").forEach(r => r.addEventListener("change", () => setOrderMode(r.value)));
  $("#opSearch").addEventListener("input", e => { opQuery = e.target.value; applySearch(); });
  $("#opSearch").addEventListener("keydown", e => { if(e.key === "Escape" && opQuery){ e.preventDefault(); clearSearch(); } });
  $("#opClear").onclick = clearSearch;
  $("#opEmptyClear").onclick = clearSearch;
  $("#opCats").addEventListener("click", e => { const ch = e.target.closest(".op-chip"); if(ch) setActiveChip(ch.dataset.cat); });
  $("#opCats").addEventListener("scroll", updCatArrows, { passive: true });
  addEventListener("resize", updCatArrows);
  document.querySelectorAll("[data-cats-scroll]").forEach(b => b.onclick = () => {
    const bar = $("#opCats"); bar.scrollBy({ left: +b.dataset.catsScroll * bar.clientWidth * 0.7, behavior: "smooth" });
  });
  $("#opMenu").addEventListener("click", e => { const b = e.target.closest("[data-open]"); if(b) openDish(b.dataset.open); });
  $("#dishBody").addEventListener("change", e => { if(e.target.name === "dishVar"){ chosen[dishId] = +e.target.value; drawDishFoot(); } });
  $("#dishMinus").onclick = () => { if(dishQty > 1){ dishQty--; drawDishFoot(); } };
  $("#dishPlus").onclick = () => { if(dishQty < 99){ dishQty++; drawDishFoot(); } };
  $("#dishAdd").onclick = () => { addToCart(dishId, dishQty); closeDish(); };
  $("#dishClose").onclick = closeDish;
  $("#dish").addEventListener("click", e => { if(e.target === e.currentTarget) closeDish(); });   // tap outside the card
  $("#opCartBody").addEventListener("click", e => {
    const rm = e.target.closest("[data-rm]"), b = e.target.closest("[data-q]");
    if(rm) cart.splice(+rm.dataset.rm, 1);
    else if(b){ const l = cart[+b.dataset.q]; l.qty += +b.dataset.d; if(l.qty <= 0) cart.splice(+b.dataset.q, 1); }
    else return;
    save(); updateCount();
  });
  $("#opCheckout").onclick = () => { openCart(); renderCheckout(); };
  $("#opMbarBtn").onclick = openCart;
}


$("#yr").textContent = new Date().getFullYear();
document.querySelectorAll(".yrs-craft").forEach(el => el.textContent = new Date().getFullYear() - 2011);
renderMenu(); updateCount();

/* ---------- live menu from the admin ---------- */
async function loadLiveMenu(){
  const get = path => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers:{ apikey:SUPABASE_KEY, "Accept-Profile":"febys" } })
                        .then(r => r.ok ? r.json() : Promise.reject(new Error(r.status)));
  try{
    const [cats, items, settings] = await Promise.all([
      get("categories?select=id,name,note,sort&active=eq.true&order=sort,id"),
      get("menu_items?select=*&active=eq.true&order=sort,id"),
      get("settings?select=*&id=eq.1")
    ]);
    const live = cats.map(c => ({
      id: "c" + c.id, name: c.name, note: c.note || "",
      items: items.filter(i => i.category_id === c.id).map(i => ({
        id: "i" + i.id, name: i.name, pax: i.pax, badge: i.badge, tone: i.tone,
        desc: i.description, photo: i.photo_url,
        list: i.includes && i.includes.length ? i.includes : null,
        price: i.price == null ? null : Number(i.price),
        variants: i.variants && i.variants.length ? i.variants.map(v => ({ ...v, price: Number(v.price) })) : null
      }))
    })).filter(c => c.items.length);
    if(live.length){ MENU = live; renderMenu(); }
    const st = settings[0];
    if(st){
      $("#notice").style.display = st.notice_on ? "" : "none";
      $("#noticeTitle").textContent = st.notice_title;
      $("#noticeText").textContent = st.notice_text;
      $("#footnote").textContent = st.footnote;
      const fmtWa = d => { const l = d.replace(/^971/, "0"); return /^0\d{9}$/.test(l) ? `${l.slice(0,3)} ${l.slice(3,6)} ${l.slice(6)}` : "+" + d; };
      if(st.whatsapp){
        WHATSAPP = st.whatsapp;
        document.querySelectorAll('a[href*="wa.me/"]').forEach(a => a.href = a.href.replace(/wa\.me\/\d+/, "wa.me/" + st.whatsapp));
        if($("#waLink")) $("#waLink").textContent = fmtWa(st.whatsapp);
      }
      INQUIRY_WA = st.inquiry_whatsapp || WHATSAPP;
      if(st.inquiry_whatsapp && $("#cateringLink")){
        $("#cateringLink").href = "https://wa.me/" + st.inquiry_whatsapp;
        $("#cateringLink").target = "_blank"; $("#cateringLink").rel = "noopener";
        $("#cateringLink").textContent = fmtWa(st.inquiry_whatsapp);
      }
    }
  }catch(e){ console.warn("Live menu unavailable, showing built-in menu.", e); }
}
loadLiveMenu();

/* ---------- reviews (managed in admin → Reviews) ----------
   Fallback = customer messages from the Feby's Company Profile 2026. */
const PROFILE_REVIEWS = [
  "Thank you po sa pag-accept sa same day order… sa uulitin po. Totoo ang tsismis, sobrang sarap po ng mga luto n'yo!",
  "Can't wait! Thank you for my super yummy comfort food!",
  "SARAAAP!!!",
  "You just won a repeat customer!",
  "Cravings satisfied!",
  "Salamat din po, nasarapan po sila sa pang-world class na suka!",
  "Mam grabe ang sarap! Maraming salamat po! Sa uulitin po!"
].map(body => ({ body, reviewer:"Facebook review", dish:"", is_sample:false }));

function renderReviews(list){
  if(!list.length){ $("#reviews").classList.add("hidden"); return; }
  const bubble = r => `
    <figure class="bubble">
      <p>${esc(r.body.replace(/^Sample review:\s*/i,""))}</p>
      ${(r.reviewer||r.dish)?`<small>${esc(r.reviewer||"")}${r.reviewer&&r.dish?" · ":""}${esc(r.dish||"")}</small>`:""}
      ${r.is_sample?`<span class="tag">Sample</span>`:""}
    </figure>`;
  const half = Math.ceil(list.length/2);
  const rows = list.length > 3 ? [list.slice(0,half), list.slice(half)] : [list, list.slice().reverse()];
  [["#rvTrack",rows[0]],["#rvTrack2",rows[1]]].forEach(([sel,row])=>{
    let r = row.slice(); while(r.length < 8) r = r.concat(row);   // fill wide screens
    const html = r.map(bubble).join("");
    $(sel).innerHTML = html + html;                                 // doubled for a seamless loop
  });
  $("#rvNote").classList.toggle("hidden", !list.some(r=>r.is_sample));
  $("#reviews").classList.remove("hidden");
}
if($("#reviews")) (async function loadReviews(){
  try{
    const r = await fetch(`${SUPABASE_URL}/rest/v1/reviews?select=reviewer,dish,body,is_sample&active=eq.true&is_sample=eq.false&order=sort,id`,
                          { headers:{ apikey:SUPABASE_KEY, "Accept-Profile":"febys" } });
    if(!r.ok) throw new Error(r.status);
    const rows = await r.json();
    renderReviews(rows.length ? rows : PROFILE_REVIEWS);
  }catch(e){ renderReviews(PROFILE_REVIEWS); }
})();
/* ---------- photo gallery (choose photos in admin → Gallery) ---------- */
const GALLERY_FALLBACK = [
  ["media/grazing.jpg","Event grazing table"],["media/halo-halo.jpg","Halo-Halo"],
  ["media/Lechon Roll.jpg","Lechon Belly Roll"],["media/yema-cake.jpg","Yema Cheezycake"],["media/chafing.jpg","Buffet catering"],
  ["media/HalfTray_Karekare.jpg","Kare-Kare"],["media/lasagna.jpg","Lasagna"],["media/cheese-bread.jpg","Cheese garlic bread"],
  ["media/Crispy Pata.jpg","Crispy Pata"],["media/milk-tea.jpg","Milk tea"],["media/Sisig.jpg","Sisig"]
].map(([path,caption])=>({path,caption}));
let galleryList = [], lbIndex = 0;
const GALLERY_CATEGORIES = [
  {id:"food", label:"Food", grid:"#gGridFood"},
  {id:"events", label:"Events", grid:"#gGridEvents"},
  {id:"catering", label:"Catering", grid:"#gGridCatering"}
];
function galleryCategory(g){
  if(GALLERY_CATEGORIES.some(category => category.id === g.category)) return g.category;
  const details = `${g.caption||""} ${g.path||""}`.toLowerCase();
  if(/\b(event|wedding|birthday|celebration|party|function|grazing)\b/.test(details)) return "events";
  if(/\b(catering|buffet|chafing|tray|combo|package|corporate)\b/.test(details)) return "catering";
  return "food";
}
function gallerySrc(path){
  if(path.startsWith("storage/")){
    const key = path.slice(8).split("/").map(encodeURIComponent).join("/");
    return `${SUPABASE_URL}/storage/v1/object/public/febys-menu/${key}`;
  }
  return encodeURI(path);
}
let galleryAll = [], galleryFilter = "all", galleryExpanded = false;
const gPhone = window.matchMedia("(max-width:860px)");
const galleryPage = () => gPhone.matches ? 6 : 8;
// tile sizes that always fill the grid with no gaps: b = big, w = wide, f = full width, s = small
function gallerySizes(n){
  const phone = gPhone.matches, out = [];
  const block = phone ? ["b","s","s","w","s","s"] : ["b","s","s","s","s","w","s","s"];
  const rest = phone ? {1:["w"],2:["s","s"],3:["w","s","s"],4:["w","s","s","w"],5:["b","s","s","s","s"]}
                     : {1:["f"],2:["w","w"],3:["w","s","s"],4:["s","s","s","s"],5:["b","s","s","s","s"],6:["w","w","s","s","s","s"],7:["w","s","s","s","s","s","s"]};
  let k = 0;
  while(n - out.length >= block.length){ out.push(...block.map((c,i)=> i===0 && !phone && k%2 ? "b r" : c)); k++; }
  const r = n - out.length; if(r) out.push(...rest[r]);
  return out;
}
function renderGallery(list){
  galleryAll = list.filter(g => g.path && !/^[a-z]+:/i.test(g.path) && !g.path.includes(".."))
                   .map(g => ({ ...g, cat: galleryCategory(g) }));
  if(!galleryAll.length){ $("#gallery").classList.add("hidden"); return; }
  $("#gallery").classList.remove("hidden");
  const count = id => id==="all" ? galleryAll.length : galleryAll.filter(g => g.cat===id).length;
  const chips = [{id:"all",label:"All"}, ...GALLERY_CATEGORIES].filter(c => c.id==="all" || count(c.id));
  $("#gFilters").innerHTML = chips.map(c =>
    `<button type="button" class="g-chip${c.id===galleryFilter?" on":""}" aria-pressed="${c.id===galleryFilter}" data-f="${c.id}">${esc(c.label)} <span>${count(c.id)}</span></button>`).join("");
  drawGalleryGrid();
}
function drawGalleryGrid(){
  galleryList = galleryFilter==="all" ? galleryAll : galleryAll.filter(g => g.cat===galleryFilter);
  const shown = galleryExpanded ? galleryList : galleryList.slice(0, galleryPage());
  const sizes = gallerySizes(shown.length);
  const label = id => (GALLERY_CATEGORIES.find(c => c.id===id)||{}).label || "";
  $("#gGrid").innerHTML = shown.length ? shown.map((g,i)=>`
    <button class="g-item ${sizes[i]}" data-g="${i}" aria-label="View ${esc(g.caption||"photo")}">
      <img src="${esc(gallerySrc(g.path))}" alt="${esc(g.caption||"Feby's food")}" loading="lazy">
      <span class="g-tag">${esc(label(g.cat))}</span>
      <span class="g-zoom" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8v6M8 11h6"/></svg></span>
      ${g.caption?`<figcaption>${esc(g.caption)}<small>${esc(label(g.cat))}</small></figcaption>`:""}
    </button>`).join("") : `<p class="g-empty">More photos coming soon.</p>`;
  const more = $("#gMore"), hidden = galleryList.length - shown.length;
  more.classList.toggle("hidden", galleryExpanded ? galleryList.length <= galleryPage() : hidden <= 0);
  more.textContent = galleryExpanded ? "Show fewer" : `View all ${galleryList.length} photos`;
  const items = $("#gGrid").querySelectorAll(".g-item");
  if("IntersectionObserver" in window){
    const io = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ const k = +e.target.dataset.g; setTimeout(()=>e.target.classList.add("in"), (k % galleryPage())*70); io.unobserve(e.target); } }), { rootMargin:"0px 0px -30px 0px" });
    items.forEach(el => io.observe(el));
  } else items.forEach(el => el.classList.add("in"));
  items.forEach(el => el.onclick = () => openLightbox(+el.dataset.g));
}
if($("#gFilters")) $("#gFilters").addEventListener("click", e => {
  const b = e.target.closest("[data-f]"); if(!b || b.dataset.f===galleryFilter) return;
  galleryFilter = b.dataset.f; galleryExpanded = false;
  document.querySelectorAll(".g-chip").forEach(c => { const on = c===b; c.classList.toggle("on", on); c.setAttribute("aria-pressed", on); });
  drawGalleryGrid();
});
if(gPhone.addEventListener) gPhone.addEventListener("change", () => { if(galleryAll.length) drawGalleryGrid(); });
if($("#gMore")) $("#gMore").onclick = () => {
  galleryExpanded = !galleryExpanded; drawGalleryGrid();
  if(!galleryExpanded) $("#gallery").scrollIntoView({behavior:"smooth"});
};
function showLb(){
  const g = galleryList[lbIndex], img = $("#lbImg");
  img.classList.add("swap");
  setTimeout(() => { img.src = gallerySrc(g.path); img.alt = g.caption||"Feby's food"; img.onload = () => img.classList.remove("swap"); }, 120);
  $("#lbCap").textContent = g.caption||"";
  $("#lbCount").textContent = `${lbIndex+1} / ${galleryList.length}`;
}
if($("#rvToggle")) $("#rvToggle").onclick = function(){
  const paused = $("#reviews").classList.toggle("paused");
  this.querySelector("span").textContent = paused ? "Play reviews" : "Pause reviews";
};
let lbReturn = null;
function openLightbox(i){ lbReturn = document.activeElement; lbIndex = i; showLb(); $("#lightbox").classList.remove("hidden"); document.body.style.overflow="hidden"; $("#lbClose").focus(); }
function closeLightbox(){
  $("#lightbox").classList.add("hidden"); $("#lightbox").classList.remove("single"); document.body.style.overflow="";
  if(lbReturn && document.contains(lbReturn)) lbReturn.focus(); lbReturn = null;
}
// one photo (e.g. a menu dish) in the same viewer — no arrows or counter
function openPhoto(src, caption){
  const lb = $("#lightbox"), img = $("#lbImg");
  lbReturn = document.activeElement;
  img.classList.remove("swap"); img.src = src; img.alt = caption || "";
  $("#lbCap").textContent = caption || "";
  lb.classList.add("single"); lb.classList.remove("hidden");
  document.body.style.overflow = "hidden"; $("#lbClose").focus();
}
function stepLb(d){ if($("#lightbox").classList.contains("single")) return; lbIndex = (lbIndex + d + galleryList.length) % galleryList.length; showLb(); }
$("#lbClose").onclick = closeLightbox;
$("#lbPrev").onclick = () => stepLb(-1);
$("#lbNext").onclick = () => stepLb(1);
$("#lightbox").addEventListener("click", e => { if(e.target.id==="lightbox") closeLightbox(); });
document.addEventListener("keydown", e => {
  if($("#lightbox").classList.contains("hidden")) return;
  if(e.key==="Escape") closeLightbox(); if(e.key==="ArrowRight") stepLb(1); if(e.key==="ArrowLeft") stepLb(-1);
  if(e.key==="Tab") trapTab($("#lightbox"), e);
});
let lbX = null;
$("#lightbox").addEventListener("touchstart", e => { lbX = e.touches[0].clientX; }, { passive:true });
$("#lightbox").addEventListener("touchend", e => { if(lbX==null) return; const dx = e.changedTouches[0].clientX - lbX; if(Math.abs(dx)>40) stepLb(dx<0?1:-1); lbX=null; });
if($("#gallery")) (async function loadGallery(){
  try{
    const r = await fetch(`${SUPABASE_URL}/rest/v1/gallery?select=path,caption,category&active=eq.true&order=sort,id`, { headers:{ apikey:SUPABASE_KEY, "Accept-Profile":"febys" } });
    if(!r.ok) throw new Error(r.status);
    renderGallery(await r.json());
  }catch(e){ renderGallery(GALLERY_FALLBACK); }
})();

/* ---------- navigation: mobile menu, active section ---------- */
const burger = $("#burger"), navLinks = $("#navLinks");
burger.onclick = () => { const open = !navLinks.classList.contains("open"); navLinks.classList.toggle("open", open); burger.setAttribute("aria-expanded", open); };
navLinks.addEventListener("click", e => { if(e.target.closest("a")){ navLinks.classList.remove("open"); burger.setAttribute("aria-expanded", false); } });
document.addEventListener("keydown", e => {
  if(e.key === "Escape" && navLinks.classList.contains("open")){ navLinks.classList.remove("open"); burger.setAttribute("aria-expanded", false); burger.focus(); }
});
if("IntersectionObserver" in window){
  const links = [...navLinks.querySelectorAll("a")];
  const ids = ["home","order","services","gallery","reviews","contact","about"], seen = new Set();
  const spy = new IntersectionObserver(es => {
    es.forEach(e => e.isIntersecting ? seen.add(e.target.id) : seen.delete(e.target.id));
    // listed in page order; if two overlap the band, the later one wins
    const cur = ids.filter(id => seen.has(id)).pop();
    if(cur) links.forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + cur));
  }, { rootMargin:"-45% 0px -50% 0px" });
  ids.forEach(id => { const el = document.getElementById(id); if(el) spy.observe(el); });
}

/* ---------- gentle reveal on scroll ---------- */
(function(){
  const els = document.querySelectorAll(".reveal");
  if(!("IntersectionObserver" in window)) return;
  document.documentElement.classList.add("js");
  const io = new IntersectionObserver(es => es.forEach(e => { if(e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin:"0px 0px -60px 0px" });
  els.forEach(el => io.observe(el));
})();

/* ---------- catering inquiry → WhatsApp ---------- */
(function(){
  const f = $("#planForm"); if(!f) return;
  $("#planDate").min = tomorrowISO();
  let sending = false;
  f.addEventListener("submit", e => {
    e.preventDefault();
    if(sending) return;
    if(!checkFields(f)){ toast("Please complete the highlighted fields"); return; }
    sending = true; setTimeout(() => sending = false, 3000);   // stop double taps opening two WhatsApp tabs
    const d = Object.fromEntries(new FormData(f));
    const msg = [
      `*CATERING INQUIRY · FEBY'S*`,
      `━━━━━━━━━━━━━━━`,
      `*Name:* ${d.name.trim()}`,
      d.company.trim() ? `*Company:* ${d.company.trim()}` : "",
      `*Event:* ${d.type}`,
      `*Guests:* ${d.guests}`,
      `*Date:* ${prettyDate(d.date, "12:00").split(" · ")[0]}`,
      `*Service:* ${d.service}`,
      d.notes.trim() ? `*Notes:* ${d.notes.trim()}` : "",
      `━━━━━━━━━━━━━━━`,
      `Looking forward to your proposal. Salamat po!`
    ].filter(Boolean).join("\n");
    openWhatsApp("inquiry", msg);
    toast("Opening WhatsApp…");
  });
})();

}
