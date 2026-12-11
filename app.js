"use strict";
/* 院内資料・参考書 検索 (iPad版)  索引はGoogle Driveから取り込み、iPad内で検索する */
const $ = id => document.getElementById(id);
const CUR_YEAR = new Date().getFullYear();
const SCOPE = "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file";   // 読み取り＋このアプリが作ったファイル（マイフォルダの共有用）
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
const PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
const fmtSize = n => !n ? "" : (n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : n >= 1e6 ? (n / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB") + "（" + n.toLocaleString("ja-JP") + " バイト）";
const SRC_HOSP = "院内資料", SRC_BOOK = "参考書", GRP_RN = "雑誌", SRC_NOTE = "ノート";
const isMag = f => f.src === SRC_BOOK && (f.top1 === "雑誌" || f.top1 === "レジデントノート");
const grpOf = (f) => isMag(f) ? GRP_RN : f.src;   // 区分: 院内資料 / レジデントノート / 参考書

/* ---------- 資料を追加（iPhone/iPad → Drive「院内検索_追加待ち/<区分>/」→ Macが取り込む） ---------- */
const ADD_BASE = "院内検索_追加待ち", ADD_STATE = "院内検索_追加状態.json"; let ADD_CAT = "参考書", ADD_FILES = [], ADD_BUSY = false, ADD_SENT = [], ADD_TM = 0;
const fmtSz = n => n >= 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB";
async function ensureFolder(parent, name) {
  const f = await findChild(parent, name, true); if (f) return f.id;
  const r = await fetch("https://www.googleapis.com/drive/v3/files?fields=id", { method: "POST", headers: { Authorization: "Bearer " + getToken(), "Content-Type": "application/json" }, body: JSON.stringify({ name, parents: [parent], mimeType: "application/vnd.google-apps.folder" }) });
  if (!r.ok) throw new Error("フォルダを作れません " + r.status); return (await r.json()).id;
}
async function uploadFile(parent, file) {
  const t = getToken();
  const s = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(file.size) }, body: JSON.stringify({ name: file.name, parents: [parent] }) });
  if (!s.ok) throw new Error("送信を始められません " + s.status);
  const r = await fetch(s.headers.get("Location"), { method: "PUT", body: file });
  if (!r.ok) throw new Error("送信に失敗 " + r.status);
  try { return (await r.json()).id; } catch (e) { return ""; }
}
function renderAddSel() {
  const tot = ADD_FILES.reduce((a, f) => a + f.size, 0);
  $("addsel").innerHTML = ADD_FILES.length ? ADD_FILES.map(f => "<div style='padding:4px 0;border-bottom:1px solid var(--bd)'>" + f.name.replace(/[<&]/g, "") + " <span style='color:var(--mu)'>" + fmtSz(f.size) + "</span></div>").join("") + "<div style='margin-top:6px'>合計 " + ADD_FILES.length + "件・" + fmtSz(tot) + (tot > 100 * 1048576 ? "（大きめです。Wi-Fiをおすすめします）" : "") + "</div>" : "";
  $("addgo").style.display = ADD_FILES.length ? "" : "none"; $("addgo").textContent = ADD_CAT + "として送る（" + fmtSz(tot) + "）";
}
async function addSend() {
  if (ADD_BUSY || !ADD_FILES.length) return;
  if (ADD_CAT !== "院内資料" && ADD_FILES.some(f => !/\.pdf$/i.test(f.name))) { $("addmsg").textContent = "参考書と雑誌にはPDFだけ送れます。PDF以外は「院内資料」を選んでください（または、よく使う欄に直接入れられます）"; return; }
  if (!getToken() || !tokHasWrite()) { login({}); return; }
  const tot = ADD_FILES.reduce((a, f) => a + f.size, 0);
  if (tot > 100 * 1048576 && !confirm("合計 " + fmtSz(tot) + " を送ります。モバイル回線だと通信量がかかります。送りますか？")) return;
  ADD_BUSY = true; $("addgo").disabled = true; const m = $("addmsg");
  try {
    const base = await ensureFolder("root", ADD_BASE), cf = await ensureFolder(base, ADD_CAT); let n = 0;
    for (const f of ADD_FILES) { m.textContent = "送信中 " + (n + 1) + "/" + ADD_FILES.length + "：" + f.name; await uploadFile(cf, f); ADD_SENT.push({ name: f.name, cat: ADD_CAT, t: Date.now() }); n++; }
    m.textContent = n + "件をDriveへ送りました。Macが見つけて取り込みます（数十秒〜）"; ADD_FILES = []; renderAddSel(); showAddState();
  } catch (e) { m.textContent = "送れませんでした: " + e.message; } finally { ADD_BUSY = false; $("addgo").disabled = false; }
}
async function showAddState() {
  const box = $("addst"), w = $("addstw"); const now = Date.now(); ADD_SENT = ADD_SENT.filter(x => now - x.t < 1800000);
  let items = [];
  if (getToken()) { try { const f = await findChild("root", ADD_STATE); if (f) items = (JSON.parse(new TextDecoder().decode(await downloadBuf(f.id))).items || []).filter(i => i.from === "iPhone"); } catch (e) {} }
  const names = new Set(items.map(i => i.name)); ADD_SENT = ADD_SENT.filter(x => !names.has(x.name));
  const rows = [...ADD_SENT.map(x => ({ name: x.name, cat: x.cat, dir: "", state: "Macが受け取るのを待っています", pct: 0 })), ...items.filter(i => i.state === "待機中" || i.state === "処理中" || ((i.state === "失敗" || i.state === "対象外") && now / 1000 - i.t < 3600))];
  w.style.display = rows.length ? "" : "none";
  box.innerHTML = rows.map(i => "<div style='padding:8px 0;border-top:1px solid var(--bd)'><div style='display:flex'><span style='flex:1;font-weight:500'>" + i.name.replace(/[<&]/g, "") + "</span><span style='color:" + (i.state === "失敗" ? "#d1332a" : "var(--mu)") + "'>" + i.state + "</span></div><div style='color:var(--mu)'>" + i.cat + (i.dir ? " / " + i.dir.replace(/[<&]/g, "").split("/").join(" / ") : "") + (i.sub && i.state !== "処理中" ? "（" + i.sub.replace(/[<&]/g, "") + "）" : "") + "</div>" + (i.state === "処理中" || i.state === "待機中" ? "<div style='height:3px;background:var(--seg);border-radius:2px;margin-top:6px'><div style='width:" + (i.pct || 0) + "%;height:3px;background:#22a06b;border-radius:2px'></div></div>" : "") + "</div>").join("");
  clearTimeout(ADD_TM); if ($("addp").style.display !== "none" && rows.length) ADD_TM = setTimeout(showAddState, 8000);
}
function openAdd(on) { $("addp").style.display = on ? "flex" : "none"; if (on) { slideIn($("addp")); openDrawer(false); renderAddSel(); showAddState(); } }

/* ---------- 設定 ---------- */
const DEF = { clientId: "728337361784-l408enh4jdvp889ino0ig58u0e6ls1ks.apps.googleusercontent.com",   // Client IDは公開してよい値（秘密ではない）
   geminiKey: "", indexFolder: "院内検索_iPad索引", rootHosp: "St Lukes", rootBook: "参考書", fake: false, loginHint: "", folderKey: "" };
let CFG = Object.assign({}, DEF);
try { Object.assign(CFG, JSON.parse(localStorage.getItem("hs_cfg") || "{}")); } catch (e) {}
if (!CFG.clientId) CFG.clientId = DEF.clientId;
function saveCfg() { try { localStorage.setItem("hs_cfg", JSON.stringify(CFG)); } catch (e) {} }

/* ---------- IndexedDB ---------- */
let _db = null;
function idb() {
  if (_db) return _db;
  _db = new Promise((res, rej) => {
    const r = indexedDB.open("hsearch", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("blobs"); r.result.createObjectStore("kv"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return _db;
}
async function idbOp(store, mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction(store, mode); const s = t.objectStore(store); const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
}
const idbGet = (s, k) => idbOp(s, "readonly", st => st.get(k));
const idbPut = (s, k, v) => idbOp(s, "readwrite", st => st.put(v, k));
const idbDel = (s, k) => idbOp(s, "readwrite", st => st.delete(k));
const idbKeys = s => idbOp(s, "readonly", st => st.getAllKeys());

/* ---------- テキスト処理（Mac側 hs_common.py と同一） ---------- */
const PUNCT = /[、。，．・\(\)（）「」『』\[\]【】:：;；!！?？/／\\|｜"“”'’‘…→←↑↓■□●○◆◇▲▽※＊\*#,\.]/g;
const norm = s => s.normalize("NFKC").toLowerCase();
function grams(s) {
  s = norm(s).replace(PUNCT, " "); const out = []; const re = /[a-z0-9][a-z0-9\-\+]*|[^\sa-z0-9]+/g; let m;
  while ((m = re.exec(s))) {
    const w = m[0];
    if (w.charCodeAt(0) < 128) out.push(w);
    else { const cp = Array.from(w); if (cp.length === 1) out.push(w); else for (let i = 0; i < cp.length - 1; i++) out.push(cp[i] + cp[i + 1]); }
  }
  return out;
}
let _crc = null;
function crc32(str) {
  if (!_crc) { _crc = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; _crc[n] = c >>> 0; } }
  let c = 0xFFFFFFFF; const b = new TextEncoder().encode(str);
  for (let i = 0; i < b.length; i++) c = _crc[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function fakeEmbed(q, dim) {
  const v = new Float32Array(dim); for (const g of grams(q)) v[crc32(g) % dim] += 1;
  let n = 0; for (let i = 0; i < dim; i++) n += v[i] * v[i]; n = Math.sqrt(n) || 1; for (let i = 0; i < dim; i++) v[i] /= n; return v;
}
function locLabel(k, n) {
  if (k === "p") return "p." + n; if (k === "s") return "slide " + n; if (k === "c") return "§" + n;
  if (k.startsWith("sh:")) return "シート「" + k.slice(3) + "」"; return k + " " + n;
}

/* ---------- 認証（画面移動方式。ホーム画面アプリでも動く） ---------- */
function redirectUri() { return location.origin + location.pathname; }
function getToken() {
  try { const t = JSON.parse(localStorage.getItem("hs_tok") || "null"); if (t && t.exp > Date.now() + 60000) return t.t; } catch (e) {}
  return null;
}
function handleAuthReturn() {
  if (!location.hash || location.hash.length < 3) return null;
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get("access_token")) {
    try { localStorage.setItem("hs_tok", JSON.stringify({ t: p.get("access_token"), exp: Date.now() + (+p.get("expires_in") || 3600) * 1000, sc: p.get("scope") || "" })); } catch (e) {}
    history.replaceState(null, "", location.pathname + location.search); return "ok";
  }
  if (p.get("error")) { history.replaceState(null, "", location.pathname + location.search); return p.get("error"); }
  return null;
}
function login(resume, silent) {
  if (!CFG.clientId) { openSettings(); setStat("先に設定で「Client ID」を入力してください"); return; }
  try { sessionStorage.setItem("hs_resume", JSON.stringify(resume || {})); } catch (e) {}
  const q = new URLSearchParams({ client_id: CFG.clientId, redirect_uri: redirectUri(), response_type: "token", scope: SCOPE, include_granted_scopes: "true" });
  if (CFG.loginHint) q.set("login_hint", CFG.loginHint);   // ログインに使うGoogleアカウント（他のアカウントで自動ログインされるのを防ぐ）
  q.set("prompt", silent ? "none" : "select_account");      // 通常はアカウント選択画面を必ず出す
  location.href = "https://accounts.google.com/o/oauth2/v2/auth?" + q;
}
async function needToken(resume) {
  const t = getToken(); if (t) return t;
  login(resume, !!localStorage.getItem("hs_tried")); try { localStorage.setItem("hs_tried", "1"); } catch (e) {}
  return await new Promise(() => {});
}

/* ---------- Drive API ---------- */
const API = "https://www.googleapis.com/drive/v3/";
async function driveJSON(path, params) {
  const t = await needToken(); const u = API + path + "?" + new URLSearchParams(params || {});
  const r = await fetch(u, { headers: { Authorization: "Bearer " + t } });
  if (r.status === 401) { try { localStorage.removeItem("hs_tok"); } catch (e) {} await needToken(); }
  if (!r.ok) throw new Error("Drive " + r.status + ": " + (await r.text()).slice(0, 150));
  return r.json();
}
const esc1 = s => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
async function findChild(parent, name, folderOnly) {
  const tries = [name.normalize("NFC"), name.normalize("NFD")];
  for (const nm of [...new Set(tries)]) {
    let q = "name='" + esc1(nm) + "' and '" + parent + "' in parents and trashed=false"; if (folderOnly) q += " and mimeType='application/vnd.google-apps.folder'";
    const d = await driveJSON("files", { q, fields: "files(id,name,mimeType)", pageSize: 5, spaces: "drive" });
    if (d.files && d.files.length) return d.files[0];
  }
  if (parent === "root" && folderOnly) {   // 友達などから共有されたフォルダ（「共有アイテム」）も探す
    for (const nm of [...new Set(tries)]) {
      const q = "name='" + esc1(nm) + "' and sharedWithMe=true and trashed=false and mimeType='application/vnd.google-apps.folder'";
      const d = await driveJSON("files", { q, fields: "files(id,name,mimeType)", pageSize: 5, spaces: "drive" });
      if (d.files && d.files.length) return d.files[0];
    }
  }
  return null;
}
async function listChildren(parent) {
  let out = [], tok = "";
  do {
    const d = await driveJSON("files", { q: "'" + parent + "' in parents and trashed=false", fields: "nextPageToken,files(id,name,md5Checksum,size)", pageSize: "1000", pageToken: tok });
    out = out.concat(d.files || []); tok = d.nextPageToken || "";
  } while (tok);
  return out;
}
async function downloadBuf(id, onProg) {
  const t = await needToken();
  const r = await fetch(API + "files/" + id + "?alt=media", { headers: { Authorization: "Bearer " + t }, signal });
  if (!r.ok) throw new Error("ダウンロード失敗 " + r.status);
  const total = +r.headers.get("content-length") || 0; const rd = r.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (onProg) onProg(got, total); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}
async function downloadBlob(id, onProg, signal) {   // 大きいPDF用: 連結せずBlobのまま保持（メモリを節約）
  const t = await needToken();
  const r = await fetch(API + "files/" + id + "?alt=media", { headers: { Authorization: "Bearer " + t } });
  if (!r.ok) throw new Error("ダウンロード失敗 " + r.status);
  const total = +r.headers.get("content-length") || 0; const rd = r.body.getReader(); const parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (onProg) onProg(got, total); }
  return new Blob(parts, { type: "application/pdf" });
}
/* ---------- 最近開いた本の自動キャッシュ（一度開いたら、しばらくは端末から即開く。上限を超えたら古い順に削除） ---------- */
const RC_MAX = 1.2e9, RC_DAYS = 7, RC_ONE = 300e6, RCING = new Set();
async function rcDel(rel) { await idbDel("kv", "rcd:" + rel); await idbDel("kv", "rcm:" + rel); }
async function rcList() { const out = []; for (const k of await idbKeys("kv")) if (typeof k === "string" && k.startsWith("rcm:")) { const m = await idbGet("kv", k); if (m) out.push(m); } return out; }
async function rcPrune() {
  try { const L = (await rcList()).sort((a, b) => b.t - a.t); const now = Date.now(); let tot = 0;
    for (const m of L) { if (now - m.t > RC_DAYS * 864e5 || tot + m.size > RC_MAX) await rcDel(m.rel); else tot += m.size; } } catch (e) {}
}
async function rcStore(f, id, blob) {
  try { await idbPut("kv", "rcd:" + f.rel, blob); await idbPut("kv", "rcm:" + f.rel, { rel: f.rel, id, name: f.name, size: blob.size, t: Date.now() }); await rcPrune(); }
  catch (e) { try { await rcDel(f.rel); } catch (e2) {} }
}
async function rcFetch(f, id, signal) {    // 開いている間に、裏で全体を取り込む（次回から即開く）
  if (f.ext !== "pdf" || SAVED.has(f.rel) || RCING.has(f.rel) || (f.size && f.size > RC_ONE)) return;
  RCING.add(f.rel);
  try { if (await idbGet("kv", "rcm:" + f.rel)) return; const blob = await downloadBlob(id, null, signal); if (signal && signal.aborted) return; if (blob.size <= RC_ONE) await rcStore(f, id, blob); } catch (e) {}
  finally { RCING.delete(f.rel); }
}
/* ---------- オフライン保存（よく使う本をこの端末に保存して、Driveを使わず即開く） ---------- */
const SAVED = new Map();
async function loadSaved() { SAVED.clear(); try { for (const k of await idbKeys("kv")) if (typeof k === "string" && k.startsWith("offm:")) { const m = await idbGet("kv", k); if (m) SAVED.set(m.rel, m); } } catch (e) {} }
async function savePdf(f, onProg) {
  const id = await resolveDriveId(f); const blob = await downloadBlob(id, onProg);
  if (navigator.storage && navigator.storage.persist) { try { await navigator.storage.persist(); } catch (e) {} }
  await idbPut("kv", "offd:" + f.rel, blob);
  const m = { rel: f.rel, id, name: f.name, size: blob.size, t: Date.now() }; await idbPut("kv", "offm:" + f.rel, m); SAVED.set(f.rel, m);
}
async function unsavePdf(rel) { await idbDel("kv", "offd:" + rel); await idbDel("kv", "offm:" + rel); SAVED.delete(rel); }
const saveLabel = f => SAVED.has(f.rel) ? "✅ 済み" : "📥 保存";
async function toggleSave(f, btn) {
  if (SAVED.has(f.rel)) { if (!confirm("この端末に保存した「" + f.name + "」を削除しますか？（Driveの元ファイルは消えません）")) return; await unsavePdf(f.rel); btn.textContent = saveLabel(f); return; }
  btn.disabled = true;
  try { await savePdf(f, (g, t) => { btn.textContent = "保存中 " + Math.round(g / 1e6) + (t ? "/" + Math.round(t / 1e6) : "") + "MB"; }); setStat("保存しました: " + f.name); }
  catch (e) { setStat("保存できません: " + (e && e.name === "QuotaExceededError" ? "端末の空き容量が足りません" : (e && e.message) || e)); }
  btn.disabled = false; btn.textContent = saveLabel(f);
}
async function renderRc() {
  const box = $("s_rc"); if (!box) return; box.innerHTML = "";
  try {
    const R = await rcList(), tot = R.reduce((a, m) => a + m.size, 0); let est = "";
    try { const e = await navigator.storage.estimate(); est = "　端末の使用量 " + Math.round(e.usage / 1e6) + "MB"; } catch (e) {}
    const sp = document.createElement("span"); sp.style.cssText = "flex:1;font-size:13px"; sp.textContent = "自動保存 " + R.length + "冊・" + Math.round(tot / 1e6) + "MB（上限1.2GB・7日で自動削除）" + est;
    const b = document.createElement("button"); b.className = "sub"; b.textContent = "全部消す"; b.onclick = async () => { if (!R.length || !confirm("最近開いた本の自動保存（" + R.length + "冊）をすべて消しますか？（Driveの元ファイルや、📥保存した本は消えません）")) return; for (const m of R) await rcDel(m.rel); renderRc(); };
    const row = document.createElement("div"); row.className = "row"; row.append(sp, b); box.appendChild(row);
  } catch (e) {}
}
const pathCache = new Map();
async function resolveDriveId(f) {
  const key = f.rel; if (pathCache.has(key)) return pathCache.get(key);
  const cached = await idbGet("kv", "id:" + key); if (cached) { pathCache.set(key, cached); return cached; }
  const rootName = f.src === SRC_BOOK ? CFG.rootBook : CFG.rootHosp;
  let cur = await findChild("root", rootName, true); if (!cur) throw new Error("Driveに「" + rootName + "」フォルダが見つかりません");
  const parts = f.path.split("/");
  for (let i = 0; i < parts.length; i++) {
    const c = await findChild(cur.id, parts[i], i < parts.length - 1);
    if (!c) throw new Error("Driveに見つかりません: " + parts.slice(0, i + 1).join("/"));
    cur = c;
  }
  pathCache.set(key, cur.id); await idbPut("kv", "id:" + key, cur.id); return cur.id;
}

/* ---------- 索引の取り込み ---------- */
/* 新しい索引がDriveにあるときだけ、右上に更新ボタンを出す（ログインが有効なときだけ確認。勝手にログイン画面には行かない） */
function setIdxNeed(on) { const b = $("syncbtn"); if (b) b.classList.toggle("need", !!on); }
async function checkIdx() {
  if (!getToken() || !navigator.onLine) return;
  try {
    const folder = await findChild("root", CFG.indexFolder, true); if (!folder) return;
    const m = (await listChildren(folder.id)).find(x => x.name === "manifest.json"); if (!m) return;
    let nm = ""; try { const nf = await findChild("root", "院内検索_ノート索引", true); if (nf) { const x = (await listChildren(nf.id)).find(y => y.name === "notes_manifest.json"); nm = x ? x.md5Checksum || "" : ""; } } catch (e) {}
    const key = (m.md5Checksum || "") + "|" + nm, have = localStorage.getItem("hs_idxmd5");
    if (have === null) { localStorage.setItem("hs_idxmd5", key); return; }   /* 初めて確認するときは、いまの状態を最新として覚える */
    setIdxNeed(have !== key);
  } catch (e) {}
}
let IDXCHK = 0;
function checkIdxSoon() { if (Date.now() - IDXCHK < 10 * 60 * 1000) return; IDXCHK = Date.now(); checkIdx(); }
async function syncIndex() {
  setStat("Driveから索引の一覧を取得中…");
  const folder = await findChild("root", CFG.indexFolder, true);
  if (!folder) { setStat("Driveに「" + CFG.indexFolder + "」フォルダがありません。Mac側で索引を書き出し、Driveに同期してください。"); return false; }
  const list = await listChildren(folder.id); const byName = new Map(list.map(x => [x.name, x]));
  const mf = byName.get("manifest.json"); if (!mf) { setStat("manifest.json がありません"); return false; }
  const man = JSON.parse(new TextDecoder().decode(await downloadBuf(mf.id)));
  const need = [], optional = new Set();
  for (const s of man.shards) need.push(s.c, s.v);
  for (const sg of segsOf(man)) { need.push(sg.bm25.terms, sg.bm25.post, sg.bm25.dl); if (sg.covers) { need.push(sg.covers); optional.add(sg.covers); } }
  if (byName.has("vocab.json.gz")) { need.push("vocab.json.gz"); optional.add("vocab.json.gz"); }   /* 入力補助の用語集 */
  let nman = null, nkeep = false, nimgmap = null;   /* UpNoteのノートだけの小さな索引。友達と共有しない別フォルダ「院内検索_ノート索引」にある（Macが自動で更新する）。無い端末（友達など）では、ノート無しで動く */
  try { const nf = await findChild("root", "院内検索_ノート索引", true);
    if (nf) { const nl = await listChildren(nf.id); nl.forEach(x => byName.set(x.name, x)); const nmf = nl.find(x => x.name === "notes_manifest.json"); nimgmap = {}; nl.forEach(x => { const q = /^nimg_(.+)\.bin$/.exec(x.name); if (q) nimgmap[q[1]] = { id: x.id, md5: x.md5Checksum }; });   /* ノート画像の一覧だけ控える（本体はノートを開いたときに取得） */
      if (nmf) { nman = JSON.parse(new TextDecoder().decode(await downloadBuf(nmf.id))); for (const s of nman.shards) need.push(s.c, s.v); for (const sg of nman.segs) need.push(sg.bm25.terms, sg.bm25.post, sg.bm25.dl); if (nman.html) { need.push(nman.html); optional.add(nman.html); } } } } catch (e) { nman = null; nkeep = true; }   /* 通信の失敗では、前に取り込んだノートを消さない */
  const have = new Set(await idbKeys("blobs")); let total = 0;
  const todo = [];
  for (const n of need) {
    const d = byName.get(n); if (!d) { if (optional.has(n)) continue; throw new Error("Driveに " + n + " がありません（同期が終わっていない可能性）"); }   // 表紙は無くても動く
    const h = have.has(n) ? await idbGet("blobs", n) : null;
    if (!h || h.md5 !== d.md5Checksum) { todo.push(d); total += +d.size || 0; }
  }
  let doneB = 0, i = 0;
  for (const d of todo) {
    i++;
    const buf = await downloadBuf(d.id, (g) => setStat("索引をダウンロード中 " + i + "/" + todo.length + "（" + Math.round((doneB + g) / 1e6) + " / " + Math.round(total / 1e6) + " MB）"));
    doneB += buf.byteLength; await idbPut("blobs", d.name, { md5: d.md5Checksum, data: buf });
  }
  for (const k of have) if (!need.includes(k)) await idbDel("blobs", k);
  await idbPut("kv", "manifest", man);
  try { const nm0 = byName.get("notes_manifest.json"); localStorage.setItem("hs_idxmd5", (mf.md5Checksum || "") + "|" + (nm0 ? nm0.md5Checksum || "" : "")); } catch (e) {}
  setIdxNeed(false);
  if (nman) { await idbPut("kv", "nmanifest", nman); await idbPut("kv", "nimgmap", nimgmap || {}); try { for (const k of await idbKeys("kv")) if (typeof k === "string" && k.startsWith("nimg:") && !(nimgmap && nimgmap[k.slice(5)])) await idbDel("kv", k); } catch (e) {} } else if (!nkeep) { await idbDel("kv", "nmanifest"); await idbDel("kv", "nimgmap"); }
  setStat(todo.length ? "索引を更新しました（" + todo.length + " ファイル）" : "索引は最新です");
  return true;
}

/* ---------- 索引の読み込み ---------- */
// 索引は「本体＋追加分(セグメント)」の集まり。旧形式(v1)は、全体を1つの本体として扱う
/* コアカンの年度: 所属フォルダ「コアカン 2024年度」やファイル名から決める（索引の年度が不正確なため） */
/* 章ごとに区切ったファイル → 本全体のファイル（フォルダ作成では本全体だけを表示し、選ぶと章別ファイルも一緒に対象にする） */
const CHAPTERS = [
  { parent: "内科レジデントの鉄則 第4版.pdf", dir: "内科レジデントの鉄則/" },
  { parent: "レジデントのための感染症診療の鉄則.pdf", dir: "感染症診療の鉄則/" },
  { parent: "1-USMLE Step 1 2023.pdf", names: ["Immunology", "biochemistry", "cardiology", "dermatology", "endocrine", "gastrointestinal", "hematology", "microbiology", "nurology", "parmacology", "pathology", "psychiatry", "public health", "renal", "reproductive", "respiratory"].map(n => n + ".pdf") },
  { parent: "Year Note 2024.pdf", dir: "Year Note 2024/", ex: "過去問/" },
  { parent: "レビューブック-内科外科.pdf", dir: "レビューブック-内科外科/" },
  { parent: "レビューブック-マイナー.pdf", dir: "レビューブック-マイナー/" },
  { parent: "レビューブック-公衆衛生.pdf", dir: "レビューブック-公衆衛生/" },
  { parent: "レビューブック-小児科.pdf", dir: "レビューブック-小児科/" },
  { parent: "レビューブック-産婦人科.pdf", dir: "レビューブック-産婦人科/" },
];
function fixChapters(files) {
  const P = "@参考書/", by = new Map(files.filter(f => !f.dead).map(f => [(f.rel || "").normalize("NFC"), f]));
  CHAPTERS.forEach(g => {
    const par = by.get(P + g.parent); if (!par) return; par.nchap = 0;
    files.forEach(f => { if (f.dead || f === par || f.src !== SRC_BOOK) return; const r = (f.rel || "").normalize("NFC");
      if ((g.dir && r.startsWith(P + g.dir) && !(g.ex && r.startsWith(P + g.dir + g.ex))) || (g.names && g.names.some(n => r === P + n))) { f.parentRel = par.rel; par.nchap++; } });
  });
}
function fixCoreYear(f) {
  const t = (f.rel || f.path || "").normalize("NFC"); if (!/コアカン/.test(t)) return;
  f.core = true;
  const m = t.match(/コアカン\s*(20\d\d)\s*年度/) || t.match(/(20\d\d)\s*年度\s*コアカン/) || t.match(/コアカンファレンス\s*(20\d\d)/) || t.match(/(20\d\d)\s*コアカン/);
  if (m) f.year = +m[1]; else if (!(f.year >= 2015)) f.year = 2020;
}
function segsOf(man) {
  if (man.segs) return man.segs;
  return [{ id: 0, start: 0, n: man.nchunks, f0: 0, nfiles: man.files.length, covers: man.covers || "", bm25: { terms: man.bm25.terms, post: man.bm25.post, dl: man.bm25.dl, sumdl: man.bm25.avg * man.nchunks } }];
}
let IX = null;
async function gunzipText(buf) {
  const ds = new DecompressionStream("gzip"); const w = ds.writable.getWriter(); w.write(new Uint8Array(buf)); w.close();
  return new Response(ds.readable).text();
}
/* ノートの索引を、本の索引の後ろにつなぐ（ファイル番号・箇所の番号をずらす） */
function mergeNotes(man, nm) {
  const nb = man.nchunks, nf = man.files.length;
  return Object.assign({}, man, { nchunks: nb + nm.nchunks, files: man.files.concat(nm.files), shards: man.shards.concat(nm.shards.map(s => Object.assign({}, s, { start: s.start + nb }))), segs: segsOf(man).concat(nm.segs.map(g => Object.assign({}, g, { start: g.start + nb, f0: g.f0 + nf }))) });
}
const tick = () => new Promise(r => setTimeout(r, 0));   /* 重い読み込みの合間に画面へ処理を返す */
let PENDQ = false;
async function loadIndex() {
  let man = await idbGet("kv", "manifest"); if (!man) return false;
  try { const nm = await idbGet("kv", "nmanifest"); if (nm && nm.files && nm.files.length && nm.dim === man.dim && nm.segs && nm.segs.length) { let ok = true; for (const x of [...nm.shards.flatMap(s => [s.c, s.v]), ...nm.segs.flatMap(g => [g.bm25.terms, g.bm25.post, g.bm25.dl])]) if (!(await idbGet("blobs", x))) ok = false; if (ok) man = mergeNotes(man, nm); } } catch (e) {}
  const dim = man.dim, N = man.nchunks;
  const Q = new Int8Array(N * dim), S = new Float32Array(N);
  for (const sh of man.shards) {
    await tick(); const b = await idbGet("blobs", sh.v); if (!b) return false;
    Q.set(new Int8Array(b.data, 0, sh.n * dim), sh.start * dim);
    S.set(new Float32Array(b.data.slice(sh.n * dim, sh.n * dim + sh.n * 4)), sh.start);
  }
  const fid = new Int32Array(N); let p = 0;
  man.files.forEach((f, i) => { fid.fill(i, p, p + f.n); p += f.n; f.ptxt = norm(f.path.replace(/\.[^./]+$/, "")); f.grp = grpOf(f); fixCoreYear(f); });
  fixChapters(man.files);
  const segs = []; let sumdl = 0; const covs = {};
  for (const sg of segsOf(man)) {
    await tick(); const tb = await idbGet("blobs", sg.bm25.terms), pb = await idbGet("blobs", sg.bm25.post), db = await idbGet("blobs", sg.bm25.dl);
    if (!tb || !pb || !db) return false;
    const terms = JSON.parse(await gunzipText(tb.data)); Object.setPrototypeOf(terms, null);
    segs.push({ start: sg.start, n: sg.n, terms, post: new Uint8Array(pb.data), dl: new Uint16Array(db.data) }); sumdl += sg.bm25.sumdl;
    if (sg.covers) { const cb = await idbGet("blobs", sg.covers); if (cb) covs[sg.covers] = cb.data; }
  }
  IX = { covs, covUrl: new Map(), man, dim, N, Q, S, fid, files: man.files, segs, avg: sumdl / Math.max(1, N), lru: new Map() };
  return true;
}
async function shardChunks(si) {
  if (IX.lru.has(si)) { const v = IX.lru.get(si); IX.lru.delete(si); IX.lru.set(si, v); return v; }
  const b = await idbGet("blobs", IX.man.shards[si].c); const arr = JSON.parse(await gunzipText(b.data));
  IX.lru.set(si, arr); if (IX.lru.size > 16) IX.lru.delete(IX.lru.keys().next().value); return arr;
}
function shardOf(i) { const sh = IX.man.shards; let lo = 0, hi = sh.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (sh[m].start <= i) lo = m; else hi = m - 1; } return lo; }
async function chunkAt(i) { const si = shardOf(i); const arr = await shardChunks(si); return arr[i - IX.man.shards[si].start]; }

/* ---------- 検索 ---------- */
function bm25(q, mask) {
  const N = IX.N, sb = new Float32Array(N), k1 = 1.2, b = 0.75, avg = IX.avg;
  for (const g of new Set(grams(q))) {
    let df = 0; const es = [];
    for (const sg of IX.segs) { const e = sg.terms[g]; if (e) { df += e[2]; es.push([sg, e]); } }
    if (!df) continue;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    for (const [sg, e] of es) {
      const post = sg.post; let ptr = e[0]; const end = ptr + e[1]; let doc = 0;
      while (ptr < end) {
        let d = 0, sh = 0, by; do { by = post[ptr++]; d |= (by & 127) << sh; sh += 7; } while (by & 128);
        doc += d; const tf = post[ptr++]; const gd = sg.start + doc;
        if (mask[gd]) sb[gd] += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * sg.dl[doc] / avg));
      }
    }
  }
  return sb;
}
function topK(scores, k, valid) {
  const idx = []; for (let i = 0; i < scores.length; i++) if (valid(i, scores[i])) idx.push(i);
  if (idx.length > k) { idx.sort((a, b) => scores[b] - scores[a]); idx.length = k; } else idx.sort((a, b) => scores[b] - scores[a]);
  return idx;
}
const EMBC = new Map();
function embedQuery(q) {   /* 同じ検索語は1回だけ送る（弱い電波で遅れたとき、あとから結果を足す際にも使い回す） */
  if (EMBC.has(q)) return EMBC.get(q);
  const p = embedQuery0(q); EMBC.set(q, p); p.catch(() => EMBC.delete(q)); if (EMBC.size > 40) EMBC.delete(EMBC.keys().next().value); return p;
}
async function embedQuery0(q) {
  if (CFG.fake) return fakeEmbed(q, IX.dim);
  if (!CFG.geminiKey) throw new Error("Geminiキー未設定");
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": CFG.geminiKey },
    body: JSON.stringify({ model: "models/gemini-embedding-001", content: { parts: [{ text: q }] }, taskType: "RETRIEVAL_QUERY", outputDimensionality: IX.dim })
  });
  if (!r.ok) throw new Error("Gemini " + r.status);
  const v = new Float32Array((await r.json()).embedding.values); let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n; return v;
}
function snippet(text, q, w = 170) {
  const t = text.replace(/\s+/g, " "), tn = norm(t); const words = [...new Set(q.split(/[\s　]+/).filter(Boolean).map(norm))].sort((a, b) => b.length - a.length);
  let p = -1; for (const x of words) { p = tn.indexOf(x); if (p >= 0) break; }
  if (p < 0) for (const g of grams(q)) { p = tn.indexOf(g); if (p >= 0) break; }
  p = Math.max(p, 0); const s = Math.max(0, p - 40);
  return (s ? "…" : "") + t.slice(s, s + w) + (s + w < t.length ? "…" : "");
}
const XL = new Map();
async function xlate(q) {   /* Geminiで日本語⇄英語に訳す。失敗したら空（元の検索語だけで探す） */
  if (CFG.fake || !CFG.geminiKey) return "";
  if (XL.has(q)) return XL.get(q);
  const ja = /[\u3040-\u30ff\u3400-\u9fff]/.test(q); let out = "";
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent", { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": CFG.geminiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: (ja ? "次の医学の検索語を英語に訳してください。" : "次の医学の検索語を日本語に訳してください。日本の医学書・病院資料で使われる用語にしてください。") + "訳語だけを1行で出力。説明は不要。\n" + q }] }], generationConfig: { temperature: 0, maxOutputTokens: 60 } }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined });
    if (r.ok) { const j = await r.json(); out = ((j.candidates || [])[0]?.content?.parts?.[0]?.text || "").trim().split("\n")[0].slice(0, 120); if (norm(out) === norm(q)) out = ""; }
  } catch (e) {}
  XL.set(q, out); return out;
}
async function search(q, f) {
  const t0 = performance.now(); const files = IX.files, N = IX.N;
  const fm = new Uint8Array(files.length);
  files.forEach((x, i) => { fm[i] = !x.dead && inScope(x, f.src) && (!f.top1 || (x.top1 || "(直下)") === f.top1) && (!f.top2 || (x.top2 || "(直下)") === f.top2) && (!f.ext || x.ext === f.ext) && (x.src === SRC_BOOK || x.year >= (f.year || 0)) ? 1 : 0; });
  const mask = new Uint8Array(N); for (let i = 0; i < N; i++) mask[i] = fm[IX.fid[i]];
  const qn = norm(q), qg = [...new Set(grams(q))];
  const cand = new Map(); const K = 60, M = 300;
  const off = navigator.onLine === false, kw = f.mode === "kw" || off, LATE = { late: 1 }; let late = false;
  const slow = p => f.wait ? p : Promise.race([p, new Promise(r => setTimeout(() => r(LATE), 2500))]);   /* 電波が弱くて2.5秒返らなければ、先にキーワードの結果を出す */
  const pX = kw ? Promise.resolve("") : slow(xlate(q));                             /* 翻訳と、元の検索語の埋め込みを、同時に始める */
  const pQ = kw ? null : slow(embedQuery(q).catch(e => e));
  for (const qq of [q]) topK(bm25(qq, mask), M, (i, s) => s > 0).forEach((i, r) => cand.set(i, (cand.get(i) || 0) + 1 / (K + r + 1)));
  let qx = await pX; if (qx === LATE) { qx = ""; late = true; } const qs = qx ? [q, qx] : [q];
  if (qx) topK(bm25(qx, mask), M, (i, s) => s > 0).forEach((i, r) => cand.set(i, (cand.get(i) || 0) + 1 / (K + r + 1)));
  let mode = "keyword", err = "";
  try {
    if (kw) throw new Error("__kw");
    const dim = IX.dim, Q = IX.Q;
    const qvs = await Promise.all([pQ, qx ? slow(embedQuery(qx)) : null]);
    if (qvs[0] === LATE) { late = true; throw new Error("__late"); }
    if (qvs[0] instanceof Error) throw qvs[0];
    if (qvs[1] === LATE) { late = true; qvs[1] = null; }
    for (const qv of qvs) {
      if (!qv || qv instanceof Error) continue; const sd = new Float32Array(N).fill(-9);
      for (let i = 0; i < N; i++) { if (!mask[i]) continue; let s = 0, o = i * dim; for (let j = 0; j < dim; j++) s += Q[o + j] * qv[j]; sd[i] = s * IX.S[i]; }
      topK(sd, M, (i, s) => s > -5).forEach((i, r) => cand.set(i, (cand.get(i) || 0) + 1 / (K + r + 1)));
    }
    mode = "hybrid";
  } catch (e) { err = (e.message === "__kw" || e.message === "__late") ? "" : String(e.message || e); if (e.message === "__kw") mode = "kwonly"; }
  const byf = new Map();
  for (const [i, s] of cand) { const fi = IX.fid[i]; if (!byf.has(fi)) byf.set(fi, []); byf.get(fi).push([s, i]); }
  const res = [];
  for (const [fi, lst] of byf) {
    lst.sort((a, b) => b[0] - a[0]); const x = files[fi];
    let sc = lst[0][0] + (lst.length > 1 ? 0.25 * lst[1][0] : 0) + (lst.length > 2 ? 0.1 * lst[2][0] : 0);
    if (x.ptxt.includes(qn)) sc += 0.010; else if (qg.length) sc += 0.006 * qg.filter(g => x.ptxt.includes(g)).length / qg.length;
    if (f.prefNew && x.src === SRC_HOSP) sc *= Math.max(0.8, 1 - 0.02 * Math.max(0, CUR_YEAR - x.year));
    if (f.prefNew && x.core) sc *= 1 + 0.06 * Math.max(0, x.year - 2019);   // コアカンは新しい年度ほど上に出す
    if (x.rel.includes("未分類")) sc *= 0.97;
    res.push([sc, fi, lst]);
  }
  res.sort((a, b) => b[0] - a[0]); const mx = res.length ? res[0][0] : 1; const out = [];
  for (const [sc, fi, lst] of res.slice(0, 30)) {
    const x = files[fi]; const best = await chunkAt(lst[0][1]); const seen = new Set([best[1] + ":" + best[2]]); const others = [];
    for (const [, i] of lst.slice(1, 12)) { if (others.length >= 4) break; const c = await chunkAt(i); const k = c[1] + ":" + c[2]; if (!seen.has(k)) { seen.add(k); others.push({ loc: locLabel(c[1], c[2]), page: (c[1] === "p" || c[1] === "s") ? c[2] : 0 }); } }
    out.push({ file: x, score: Math.round(100 * sc / mx), loc: locLabel(best[1], best[2]), page: best[1] === "p" ? best[2] : (best[1] === "s" ? best[2] : 0), snip: snippet(best[3], qx ? q + " " + qx : q), others });
  }
  return { results: out, total: res.length, mode, err, late, offline: off, ms: Math.round(performance.now() - t0), terms: (qx ? q + " " + qx : q).split(/[\s　]+/).filter(Boolean) };
}

/* ---------- 開いている本の中だけを検索（索引を使う。キーワード＋意味検索） ---------- */
async function searchInFile(q, rel) {
  const fi = IX.files.findIndex(x => x.rel === rel && !x.dead); if (fi < 0) return { results: [], mode: "none", terms: [] };
  let s0 = -1, s1 = -1; for (let i = 0; i < IX.N; i++) if (IX.fid[i] === fi) { if (s0 < 0) s0 = i; s1 = i; }
  if (s0 < 0) return { results: [], mode: "none", terms: [] };
  const mask = new Uint8Array(IX.N); mask.fill(1, s0, s1 + 1); const cand = new Map(), K = 60;
  topK(bm25(q, mask), 200, (i, s) => s > 0).forEach((i, r) => cand.set(i, (cand.get(i) || 0) + 1 / (K + r + 1)));
  let mode = "keyword";
  try {
    const qv = await embedQuery(q), dim = IX.dim, sd = new Float32Array(IX.N).fill(-9);
    for (let i = s0; i <= s1; i++) { let s = 0, o = i * dim; for (let j = 0; j < dim; j++) s += IX.Q[o + j] * qv[j]; sd[i] = s * IX.S[i]; }
    topK(sd, 200, (i, s) => s > -5).forEach((i, r) => cand.set(i, (cand.get(i) || 0) + 1 / (K + r + 1))); mode = "hybrid";
  } catch (e) {}
  const order = [...cand.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60), out = [], seen = new Set();
  for (const [i] of order) { const c = await chunkAt(i), key = c[1] + ":" + c[2]; if (seen.has(key)) continue; seen.add(key); out.push({ page: (c[1] === "p" || c[1] === "s") ? c[2] : 0, loc: locLabel(c[1], c[2]), snip: snippet(c[3], q, 130) }); if (out.length >= 15) break; }
  return { results: out, mode, terms: q.split(/[\s　]+/).filter(Boolean) };
}
function showVsp(on) {   // 検索結果の欄（幅が広いときは左、狭いときは上）。本の幅が変わるので、広いときは描き直す
  const p = $("vsp"); if (p.classList.contains("open") === on) return; p.classList.toggle("open", on);
  if (CUR && window.innerWidth >= 700) setTimeout(() => CUR && buildPages(CUR.n), 60);
}
async function runVSearch() {
  const q = $("vq").value.trim(), box = $("vres"); if (!q || !CUR) return; box.textContent = "検索中…"; showVsp(true);
  const rel = CUR.f.rel, r = await searchInFile(q, rel); if (!CUR || CUR.f.rel !== rel) return; box.innerHTML = ""; CUR.terms = r.terms; rehighlight();
  if (!r.results.length) { box.textContent = "この本の中に、見つかりませんでした"; return; }
  const h = document.createElement("div"); h.className = "vhint"; h.textContent = r.results.length + "か所（" + (r.mode === "hybrid" ? "キーワード＋意味検索" : "キーワードのみ") + "）　タップでそのページへ"; box.appendChild(h);
  r.results.forEach(x => {
    const row = document.createElement("div"); row.className = "vrow"; const b = document.createElement("b"); b.textContent = x.loc; const sn = document.createElement("div"); hl(sn, x.snip, r.terms);
    row.append(b, sn); if (x.page > 0) row.onclick = () => { goPage(x.page); if (window.innerWidth < 700) showVsp(false); }; box.appendChild(row);
  });
}
/* ---------- 入力補助（医学用語の候補）: ひらがなや先頭の数文字から、索引に出てくる用語（漢字・カタカナ・英語）を提案する ---------- */
let VOC = null;
async function loadVocab() {
  try { const b = await idbGet("blobs", "vocab.json.gz"); if (!b) { VOC = null; return; }
    const j = JSON.parse(await gunzipText(b.data)).t; VOC = { t: j.map(x => x[0]), tl: j.map(x => x[0].toLowerCase()), r: j.map(x => x[1] || "") }; } catch (e) { VOC = null; }
}
const kata2hira = s => s.replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
function suggestFor(tok0) {
  if (!VOC) return []; const tok = kata2hira(tok0.normalize("NFKC").toLowerCase().replace(/\s+/g, " ")); if (!tok.trim()) return [];
  const kana = /^[\u3041-\u3096\u30fc]+$/.test(tok); if ((kana || /^[a-z0-9\-]+$/.test(tok)) && tok.length < 2) return [];
  const out = [], seen = new Set(), N = VOC.t.length;
  const take = i => { if (seen.has(i) || VOC.t[i] === tok0) return; seen.add(i); out.push(VOC.t[i]); };
  if (kana) {
    for (let i = 0; i < N && out.length < 10; i++) if (VOC.r[i].startsWith(tok)) take(i);
    if (out.length < 10 && tok.length >= 2) for (let i = 0; i < N && out.length < 10; i++) if (VOC.r[i].includes(tok)) take(i);
    return out;
  }
  /* 英語: 先頭が合う単語を2つ、続けて2語の連語（acu → acute pancreatitis / acute cholecystitis）、そのあと単語で埋める。「acute 」のように空白で終わると、連語の続きを出す */
  if (tok.includes(" ")) { for (let i = 0; i < N && out.length < 10; i++) if (VOC.tl[i].startsWith(tok)) take(i); return out; }
  let nw = 0; for (let i = 0; i < N && nw < 2; i++) if (!VOC.tl[i].includes(" ") && VOC.tl[i].startsWith(tok)) { take(i); nw++; }
  let np = 0; for (let i = 0; i < N && np < 6; i++) if (VOC.tl[i].includes(" ") && VOC.tl[i].startsWith(tok)) { const b = out.length; take(i); if (out.length > b) np++; }
  for (let i = 0; i < N && out.length < 10; i++) if (VOC.tl[i].startsWith(tok)) take(i);
  if (out.length < 10 && tok.length >= 2) for (let i = 0; i < N && out.length < 10; i++) if (VOC.tl[i].includes(tok)) take(i);
  return out;
}
/* 予測変換のように、キーボードが出ているときは、候補を「キーボードの真上」に出す（出ていないときは、これまで通り検索窓の下） */
function placeSugg(box) {
  const vv = window.visualViewport; if (!vv) return; const kb = window.innerHeight - vv.height - vv.offsetTop;
  if (window.innerHeight - vv.height > 120) { box.classList.add("dock"); box.style.bottom = Math.max(0, kb) + "px"; } else { box.classList.remove("dock"); box.style.bottom = ""; }
}
if (window.visualViewport) ["resize", "scroll"].forEach(ev => window.visualViewport.addEventListener(ev, () => document.querySelectorAll(".sugg").forEach(b => { if (b.childElementCount) placeSugg(b); })));
function attachSuggest(inp, box) {
  const upd = () => {
    box.innerHTML = ""; const v = inp.value; let st = Math.max(v.lastIndexOf(" "), v.lastIndexOf("　")) + 1, L = [];
    /* 英語は、直前の単語もあわせて2語の連語を探す（「acute pa」「acute 」など） */
    const m = v.match(/([A-Za-z][A-Za-z0-9\-']*) ([A-Za-z0-9\-']*)$/);
    if (m) { L = suggestFor(m[0]); if (L.length) st = m.index; }
    if (!L.length) { st = Math.max(v.lastIndexOf(" "), v.lastIndexOf("　")) + 1; L = suggestFor(v.slice(st)); }
    L.forEach(term => { const b = document.createElement("button"); b.className = "sg"; b.textContent = term; b.onpointerdown = e => e.preventDefault();
      b.onclick = () => { inp.value = v.slice(0, st) + term + " "; box.innerHTML = ""; inp.focus(); }; box.appendChild(b); });    if (L.length) placeSugg(box);
  };
  inp.addEventListener("input", upd); inp.addEventListener("focus", upd); inp.addEventListener("blur", () => setTimeout(() => { box.innerHTML = ""; }, 250));
}
/* ---------- 画面 ---------- */
function setStat(t) { $("stat").textContent = t; }
function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function hl(el, text, terms) {
  const ts = terms.filter(Boolean).map(esc); if (!ts.length) { el.textContent = text; return; }
  const re = new RegExp("(" + ts.join("|") + ")", "gi");
  text.split(re).forEach((p, i) => { if (i % 2) { const m = document.createElement("mark"); m.textContent = p; el.appendChild(m); } else el.appendChild(document.createTextNode(p)); });
}
function tree() {
  const s = $("src").value, m = {}; IX.files.forEach(f => { if (f.dead || !inScope(f, s)) return; const a = f.top1 || "(直下)", b = f.top2 || "(直下)"; m[a] = m[a] || {}; m[a][b] = (m[a][b] || 0) + 1; }); return m;
}
let T1FLAT = "";   /* 範囲に「分類」が1つしかないとき（例: コアカンのフォルダ）は、その下の年度などを、最初の選択肢に並べる */
function fillT1() {
  const t = $("t1"), tr = tree(), keys = Object.keys(tr); T1FLAT = "";
  const natc = (x, y) => x.localeCompare(y, "ja", { numeric: true });
  if (keys.length === 1 && Object.keys(tr[keys[0]]).length > 1) {
    T1FLAT = keys[0]; const m = tr[keys[0]], names = Object.keys(m).sort(natc);
    t.innerHTML = '<option value="">' + (names.every(n => /年度/.test(n)) ? "すべての年度" : "すべての分類") + '</option>';
    names.forEach(k => { const o = document.createElement("option"); o.value = k; o.textContent = k.replace(new RegExp("^" + keys[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[ 　]*"), "") + " (" + m[k] + ")"; t.appendChild(o); });
    $("t2").style.display = "none"; $("t2").innerHTML = '<option value="">すべての科/種別</option>'; return;
  }
  $("t2").style.display = "";
  t.innerHTML = '<option value="">すべての分類</option>'; keys.sort().forEach(k => { const o = document.createElement("option"); o.value = o.textContent = k; t.appendChild(o); }); $("t2").innerHTML = '<option value="">すべての科/種別</option>';
}
function updFBadge() {   // 絞り込みを閉じていても、使っている条件の数が分かるようにする
  const n = [$("t1").value, $("t2").value, $("ext").value, +$("yf").value ? 1 : 0, $("pn").checked ? 0 : 1].filter(Boolean).length;
  const open = $("filters").classList.contains("open"); const b = $("ftoggle");
  b.textContent = "絞り込み" + (n ? "（" + n + "件適用中）" : "") + (open ? " ▴" : " ▾"); b.classList.toggle("on", n > 0);
}
function filters() { return { src: $("src").value, top1: T1FLAT || $("t1").value, top2: T1FLAT ? $("t1").value : $("t2").value, ext: $("ext").value, year: +$("yf").value, prefNew: $("pn").checked, mode: curMode() }; }
let RUNSEQ = 0;
async function run(o) {
  o = o || {}; const q = $("q").value.trim(); if (!q) return; if (!IX) { PENDQ = true; setStat("準備ができたら検索します…"); return; }
  const my = o.late ? RUNSEQ : ++RUNSEQ, fl = filters(), key = q + JSON.stringify(fl); if (!o.late) setStat("検索中…");
  let r; try { r = await search(q, o.late ? Object.assign({ wait: true }, fl) : fl); } catch (e) { if (!o.late) setStat("検索エラー: " + e.message); return; }
  if (my !== RUNSEQ || (o.late && (q + JSON.stringify(filters()) !== key || document.querySelector("#res .card.sel") || $("viewer").style.display === "flex"))) return;   /* 待っている間に、検索や操作が変わっていたら、差し替えない */
  setStat(r.total + "件の資料がヒット（上位" + r.results.length + "件）　方式: " + (r.mode === "hybrid" ? "キーワード＋意味検索" : "キーワードのみ" + (r.offline ? "（オフライン）" : r.late ? "（電波が弱いため、意味検索を待っています…）" : r.err ? "（意味検索不可: " + r.err + "）" : "")) + "　" + r.ms + "ms");
  if (r.late && !o.late) setTimeout(() => { if (my === RUNSEQ) run({ late: true }); }, 0);
  const box = $("res"); box.innerHTML = ""; if (!r.results.length) { box.innerHTML = '<div class="empty">該当なし</div>'; return; }
  const wide = () => window.matchMedia("(min-width:900px)").matches;
  r.results.forEach((x, i) => {
    const c = document.createElement("div"); c.className = "card"; c.dataset.rel = x.file.rel;
    const cands = []; [{ page: x.page, loc: x.loc }, ...x.others].forEach(o => { if (o.page > 0 && !cands.some(k => k.page === o.page)) cands.push(o); });
    const open = p => { document.querySelectorAll("#res .card.sel").forEach(e => e.classList.remove("sel")); c.classList.add("sel"); openFile(x.file, p, { cands, overlay: false, terms: r.terms }); };
    const rk = document.createElement("div"); rk.className = "rk"; rk.textContent = i + 1;
    const m = document.createElement("div"); m.className = "main";
    const t = document.createElement("div"); t.className = "title"; t.textContent = x.file.src === SRC_NOTE ? x.file.name.replace(/\.note$/, "") : x.file.name; t.style.cursor = "pointer"; t.onclick = e => { e.stopPropagation(); open(x.page); };
    const me = document.createElement("div"); me.className = "meta"; const folder = x.file.path.split("/").slice(0, -1).join("/");
    me.textContent = (x.file.src === SRC_NOTE ? "📝 UpNote ・ " : "") + (x.file.src === SRC_BOOK ? (x.file.grp === GRP_RN ? "📓 " : "📚 参考書 ・ ") : "") + (folder || (x.file.src === SRC_BOOK ? "参考書" : "")) + (x.file.src === SRC_BOOK ? "" : (x.file.src === SRC_NOTE ? " ・ " + x.file.year + "年" : " ・ " + x.file.year + "年頃"));
    if (x.file.size) { const sz = document.createElement("span"); sz.className = "sz"; sz.textContent = "　" + fmtSize(x.file.size); me.appendChild(sz); }
    const sn = document.createElement("div"); sn.className = "snip"; hl(sn, x.snip, r.terms);
    const ch = document.createElement("div"); ch.className = "chips";
    if (x.file.src !== SRC_NOTE) { const b = document.createElement("span"); b.className = "chip best"; b.textContent = "最有力: " + x.loc; b.onclick = e => { e.stopPropagation(); open(x.page); }; ch.appendChild(b); }
    if (x.file.src !== SRC_NOTE) x.others.forEach(o => { const s = document.createElement("span"); s.className = "chip"; s.textContent = o.loc; s.onclick = e => { e.stopPropagation(); open(o.page); }; ch.appendChild(s); });
    m.append(t, me, sn, ch);
    if (x.file.src === SRC_NOTE) { const pp = x.file.path.split("/"), nd = document.createElement("div"); nd.className = "ndate"; nd.textContent = [pp.length > 2 ? pp[pp.length - 2] : "", x.file.year ? x.file.year + "年" : ""].filter(Boolean).join(" ・ "); m.appendChild(nd); }
    const ac = document.createElement("div"); ac.className = "act";
    const o1 = document.createElement("button"); o1.textContent = "開く"; o1.onclick = e => { e.stopPropagation(); open(x.page); };
    ac.append(o1);
    if (gnLink(x.file)) { const o2 = document.createElement("button"); o2.className = "sub"; o2.textContent = "GoodNotes（p." + (x.page || "-") + "をコピー）"; o2.onclick = e => { e.stopPropagation(); openGN(x.file, x.page); }; ac.append(o2); }
    if (x.file.src === SRC_NOTE && x.file.nid) { const o4 = document.createElement("button"); o4.className = "sub"; o4.textContent = "UpNoteで開く"; o4.onclick = e => { e.stopPropagation(); openUpNote(x.file); }; ac.append(o4); }
    { const os = document.createElement("button"); os.className = "sub"; const upd = () => { os.textContent = isFav(x.file.rel) ? "★ よく使う" : "☆ よく使う"; }; upd(); os.onclick = e => { e.stopPropagation(); toggleFav(x.file); upd(); }; ac.append(os); }
    if (x.file.ext === "pdf") { const o3 = document.createElement("button"); o3.className = "sub"; o3.textContent = saveLabel(x.file); o3.onclick = e => { e.stopPropagation(); toggleSave(x.file, o3); }; ac.append(o3); }
    c.onclick = () => open(x.page);   // カード全体をタップで最有力ページを開く（ページの札・ボタンは、それぞれの動作）
    c.append(rk, coverEl(x.file, e => { if (e) e.stopPropagation(); open(x.page); }), m, ac); box.appendChild(c);
  });
}


/* ---------- よく使う（画面の下の棚）: 検索結果・本棚の☆で追加 / ＋から直接アップロード（検索には入れない） ---------- */
let FAV = []; try { FAV = JSON.parse(localStorage.getItem("hs_fav") || "[]"); } catch (e) {}
let FIMG = {}; try { FIMG = JSON.parse(localStorage.getItem("hs_favimg") || "{}"); } catch (e) {}   /* 表紙・サムネイルを小さな画像として端末に覚えておき、起動の瞬間から出す */
const saveFimg = () => { try { localStorage.setItem("hs_favimg", JSON.stringify(FIMG)); } catch (e) {} };
async function cacheFavImg(rel, src) {
  if (FIMG[rel]) return;
  if (/^https?:/.test(src) && src.indexOf(location.origin) !== 0) { try { const b = await (await fetch(src)).blob(); src = URL.createObjectURL(b); } catch (e) { FIMG[rel] = src; saveFimg(); return; } }   /* 取り込めない画像は、アドレスだけ覚える */
  try { const b = await (await fetch(src)).blob(); const d = await new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ng; r.readAsDataURL(b); }); if (d.length < 80000) { FIMG[rel] = d; saveFimg(); } } catch (e) {}
}
const saveFav = () => { try { localStorage.setItem("hs_fav", JSON.stringify(FAV)); } catch (e) {} const keep = new Set(FAV.map(x => x.rel)); let ch = false; Object.keys(FIMG).forEach(k => { if (!keep.has(k)) { delete FIMG[k]; ch = true; } }); if (ch) saveFimg(); drawFav(); };
const isFav = rel => FAV.some(x => x.rel === rel);
function toggleFav(f) { const i = FAV.findIndex(x => x.rel === f.rel); if (i >= 0) FAV.splice(i, 1); else FAV.unshift({ k: "i", rel: f.rel, name: f.name, ext: f.ext }); saveFav(); }
function favFile(x) { if (x.k === "i") return IX && IX.files.find(f => f.rel === x.rel && !f.dead); return { rel: x.rel, name: x.name, ext: x.ext, path: x.name, src: "fav", size: x.size }; }
function openFav(x) {
  if (x.k === "u") { pathCache.set(x.rel, x.id); if (x.ext === "pdf") openFile(favFile(x), 1, { overlay: true }); else openDoc(x.id, favFile(x)); return; }
  const f = favFile(x); if (!f) { setStat("この資料は、いまの索引にありません"); return; } openFile(f, 1, { overlay: true });
}
const MIME = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12", xls: "application/vnd.ms-excel", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc: "application/msword", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ppt: "application/vnd.ms-powerpoint", rtf: "application/rtf", txt: "text/plain", md: "text/plain" };

/* ---------- Excelをアプリの中で表示（色・結合セルつき。拡大縮小できる） ---------- */
const JSZIPURL = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
const XIDX = ["000000","FFFFFF","FF0000","00FF00","0000FF","FFFF00","FF00FF","00FFFF","000000","FFFFFF","FF0000","00FF00","0000FF","FFFF00","FF00FF","00FFFF","800000","008000","000080","808000","800080","008080","C0C0C0","808080","9999FF","993366","FFFFCC","CCFFFF","660066","FF8080","0066CC","CCCCFF","000080","FF00FF","FFFF00","00FFFF","800080","800000","008080","0000FF","00CCFF","CCFFFF","CCFFCC","FFFF99","99CCFF","FF99CC","CC99FF","FFCC99","3366FF","33CCCC","99CC00","FFCC00","FF9900","FF6600","666699","969696","003366","339966","003300","333300","993300","993366","333399","333333"];
function xTint(hex, t) { if (!t) return hex; const c = [0, 2, 4].map(i => parseInt(hex.substr(i, 2), 16)); return c.map(v => { v = t < 0 ? v * (1 + t) : v + (255 - v) * t; return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"); }).join("").toUpperCase(); }
async function xlsxParse(buf) {
  const zip = await JSZip.loadAsync(buf), z = {}; for (const n of Object.keys(zip.files)) if (/^xl\/.*\.(xml|rels)$/.test(n)) z[n] = await zip.files[n].async("string");
  const P = n => z[n] ? new DOMParser().parseFromString(z[n], "text/xml") : null;
  const q = (n, t) => [...n.getElementsByTagName(t)], A = (e, k) => e && e.getAttribute(k);
  const theme = []; { const th = P("xl/theme/theme1.xml"); if (th) { const cs = th.getElementsByTagName("a:clrScheme")[0]; if (cs) { const order = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"]; order.forEach(o => { const e = cs.getElementsByTagName("a:" + o)[0]; const c = e && e.firstElementChild; theme.push(c ? (A(c, "val") === "windowText" ? "000000" : A(c, "val") === "window" ? "FFFFFF" : (A(c, "lastClr") || A(c, "val"))) : "000000"); }); } } }
  const col = e => { if (!e) return ""; const r = A(e, "rgb"), t = A(e, "theme"), i = A(e, "indexed"), tn = parseFloat(A(e, "tint") || 0); if (r) return "#" + r.slice(-6); if (t != null && theme[+t]) return "#" + xTint(theme[+t], tn); if (i != null && XIDX[+i]) return "#" + XIDX[+i]; return ""; };
  const txtOf = si => [...si.children].filter(k => k.tagName === "t" || k.tagName === "r").map(k => k.tagName === "t" ? k.textContent : [...k.children].filter(x => x.tagName === "t").map(x => x.textContent).join("")).join("");   /* ふりがな(rPh)は除く */
  const sst = []; { const s = P("xl/sharedStrings.xml"); if (s) q(s, "si").forEach(si => sst.push(txtOf(si))); }
  const st = P("xl/styles.xml"), fills = [], borders = [], fonts = [], nf = {}, xfs = [];
  if (st) {
    q(st, "fill").forEach(f => { const pf = f.getElementsByTagName("patternFill")[0]; fills.push(pf && A(pf, "patternType") === "solid" ? col(pf.getElementsByTagName("fgColor")[0]) : ""); });
    const fo = st.getElementsByTagName("fonts")[0]; if (fo) [...fo.children].forEach(f => { const c = f.getElementsByTagName("color")[0], sz = f.getElementsByTagName("sz")[0]; { const nm = f.getElementsByTagName("name")[0]; fonts.push({ b: !!f.getElementsByTagName("b")[0], c: col(c), sz: sz ? +A(sz, "val") : 0, n: nm ? A(nm, "val") : "" }); } });
    const bo = st.getElementsByTagName("borders")[0]; if (bo) [...bo.children].forEach(b => { const o = {}; ["left", "right", "top", "bottom"].forEach(sd => { const e = b.getElementsByTagName(sd)[0]; const sy = e && A(e, "style"); if (sy) { const c = col(e.getElementsByTagName("color")[0]) || "#000"; o[sd] = (/medium|double/.test(sy) ? "2px" : /thick/.test(sy) ? "3px" : "1px") + " " + (/dash|dot|hair/.test(sy) ? "dotted " : "solid ") + c; } }); borders.push(o); });
    q(st, "numFmt").forEach(n => nf[A(n, "numFmtId")] = A(n, "formatCode"));
    const cx = st.getElementsByTagName("cellXfs")[0]; if (cx) [...cx.children].forEach(x => { const al = x.getElementsByTagName("alignment")[0]; xfs.push({ bd: borders[+A(x, "borderId")] || null, fill: fills[+A(x, "fillId")] || "", font: fonts[+A(x, "fontId")] || {}, nf: A(x, "numFmtId"), h: al ? A(al, "horizontal") : "", v: al ? A(al, "vertical") : "", wrap: al ? A(al, "wrapText") === "1" : false }); });
  }
  const isDate = id => { const c = nf[id]; if (c) return /[ymd]/i.test(c.replace(/"[^"]*"/g, "")) && !/\[h\]/.test(c); return (+id >= 14 && +id <= 22) || (+id >= 45 && +id <= 47); };
  const fmtDate = (v, id) => { const d = new Date(Math.round((v - 25569) * 864e5)); const code = (nf[id] || "").replace(/"[^"]*"/g, "").toLowerCase(); const Y = d.getUTCFullYear(), M = d.getUTCMonth() + 1, D = d.getUTCDate(); const hh = d.getUTCHours(), mm = String(d.getUTCMinutes()).padStart(2, "0"); if (/h/.test(code) && !/[yd]/.test(code)) return hh + ":" + mm; if (/yy/.test(code)) return Y + "/" + M + "/" + D; return M + "/" + D; };
  const wb = P("xl/workbook.xml"), rel = P("xl/_rels/workbook.xml.rels"), rmap = {}; if (rel) q(rel, "Relationship").forEach(r => rmap[A(r, "Id")] = A(r, "Target"));
  const sheets = q(wb, "sheet").map(s => { const t = rmap[A(s, "r:id")] || ""; return { name: A(s, "name"), path: "xl/" + t.replace(/^\/?(xl\/)?/, "") }; });
  const out = sheets.map(sh => {
    const d = P(sh.path); if (!d) return { name: sh.name, html: "" };
    const cols = []; q(d, "col").forEach(c => { for (let i = +A(c, "min"); i <= Math.min(+A(c, "max"), +A(c, "min") + 200); i++) cols[i] = +A(c, "width"); });
    const merges = {}, skip = new Set(); q(d, "mergeCell").forEach(m => { const [a1, b1] = A(m, "ref").split(":"); const p = r => { const m2 = /([A-Z]+)(\d+)/.exec(r); let c = 0; for (const ch of m2[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [c, +m2[2]]; }; const [c1, r1] = p(a1), [c2, r2] = p(b1 || a1); merges[c1 + "," + r1] = [c2 - c1 + 1, r2 - r1 + 1]; for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (c !== c1 || r !== r1) skip.add(c + "," + r); });
    const rows = {}; let maxC = 0, maxR = 0; q(d, "row").forEach(r => { const rn = +A(r, "r"); rows[rn] = { ht: A(r, "ht"), cells: {} }; [...r.children].forEach(c => { const m = /([A-Z]+)(\d+)/.exec(A(c, "r")); let cn = 0; for (const ch of m[1]) cn = cn * 26 + ch.charCodeAt(0) - 64; const t = A(c, "t"), v = c.getElementsByTagName("v")[0], xf = xfs[+(A(c, "s") || 0)] || {}; let txt = ""; if (t === "s" && v) txt = sst[+v.textContent] || ""; else if (t === "inlineStr") txt = txtOf(c); else if (v) { txt = v.textContent; if (t !== "str" && t !== "b" && t !== "e" && txt !== "" && !isNaN(+txt)) txt = isDate(xf.nf) ? fmtDate(+txt, xf.nf) : String(+(+txt).toFixed(6)); } rows[rn].cells[cn] = { txt, xf }; maxC = Math.max(maxC, cn); maxR = Math.max(maxR, rn); }); });
    const esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const sv = d.getElementsByTagName("sheetView")[0], grid = !(sv && A(sv, "showGridLines") === "0"); const dcw = +(A(d.getElementsByTagName("sheetFormatPr")[0], "defaultColWidth") || 8.43); let tw = 0; for (let c = 1; c <= maxC; c++) tw += Math.round((cols[c] || dcw) * 7 + 5);
    let h = "<table style='border-collapse:collapse;table-layout:fixed;width:" + tw + "px;font-family:-apple-system,sans-serif;background:#fff'><colgroup>"; for (let c = 1; c <= maxC; c++) h += "<col style='width:" + Math.round((cols[c] || dcw) * 7 + 5) + "px'>"; h += "</colgroup>";
    for (let r = 1; r <= maxR; r++) { const row = rows[r]; h += "<tr style='height:" + (row && row.ht ? Math.round(row.ht * 1.333) : 20) + "px'>"; for (let c = 1; c <= maxC; c++) { if (skip.has(c + "," + r)) continue; const cell = row && row.cells[c], xf = cell ? cell.xf : {}, mg = merges[c + "," + r]; const bd = xf.bd || {}; let sty = "padding:1px 3px;overflow:" + (!xf.wrap && cell && cell.txt && (!xf.h || xf.h === "left" || xf.h === "general") && !mg ? "visible" : "hidden") + ";"; ["left", "right", "top", "bottom"].forEach(sd => { sty += "border-" + sd + ":" + (bd[sd] || (grid ? "1px solid #e4e4e8" : "0 none")) + ";"; }); if (xf.fill) sty += "background:" + xf.fill + ";"; if (xf.font && xf.font.c) sty += "color:" + xf.font.c + ";"; if (xf.font && xf.font.b) sty += "font-weight:600;"; if (xf.font && xf.font.sz) sty += "font-size:" + (xf.font.sz * 1.333).toFixed(1) + "px;"; if (xf.font && xf.font.n) sty += "font-family:" + (/明朝|mincho|serif/i.test(xf.font.n) ? "Hiragino Mincho ProN,serif" : "Hiragino Sans,Hiragino Kaku Gothic ProN,sans-serif") + ";"; sty += "text-align:" + (xf.h === "center" || xf.h === "centerContinuous" ? "center" : xf.h === "right" ? "right" : "left") + ";vertical-align:" + (xf.v === "top" ? "top" : xf.v === "center" ? "middle" : "bottom") + ";" + (xf.wrap ? "white-space:pre-wrap;" : "white-space:nowrap;"); h += "<td" + (mg ? " colspan=" + mg[0] + " rowspan=" + mg[1] : "") + " style='" + sty + "'>" + esc(cell ? cell.txt : "") + "</td>"; } h += "</tr>"; }
    return { name: sh.name, html: h + "</table>" };
  });
  return out;
}
async function showXlsx(buf, title) {
  if (!window.JSZip) await loadScript(JSZIPURL);
  const sheets = await xlsxParse(buf); if (!sheets.length) throw new Error("表を読めません");
  let o = document.getElementById("xv"); if (o) o.remove(); o = document.createElement("div"); o.id = "xv";
  o.style.cssText = "position:fixed;inset:0;z-index:60;background:var(--bg);display:flex;flex-direction:column";
  const bar = document.createElement("div"); bar.style.cssText = "display:flex;align-items:center;gap:6px;padding:calc(10px + env(safe-area-inset-top)) 12px 8px;border-bottom:1px solid var(--bd)";
  const cl = document.createElement("button"); cl.className = "sub"; cl.textContent = "閉じる"; cl.onclick = () => o.remove();
  const tt = document.createElement("div"); tt.style.cssText = "flex:1;font-size:13px;font-weight:500;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"; tt.textContent = title.replace(/\.[^.]+$/, "");
  const zm = document.createElement("button"); zm.className = "sub"; zm.textContent = "−"; const zp = document.createElement("button"); zp.className = "sub"; zp.textContent = "＋"; bar.append(cl, tt, zm, zp);
  const tabs = document.createElement("div"); tabs.style.cssText = "display:flex;gap:6px;padding:6px 12px;overflow-x:auto;border-bottom:1px solid var(--bd)"; tabs.style.display = sheets.length > 1 ? "flex" : "none";
  const sc = document.createElement("div"); sc.style.cssText = "flex:1;overflow:auto;-webkit-overflow-scrolling:touch;background:#f0f0f4;touch-action:pan-x pan-y"; const inner = document.createElement("div"); inner.style.cssText = "transform-origin:0 0;width:max-content"; sc.appendChild(inner);
  o.append(bar, tabs, sc); document.body.appendChild(o);
  let Z = 1; const setZ = z => { Z = Math.max(0.25, Math.min(3, z)); inner.style.zoom = Z; };
  const show = i => { inner.innerHTML = sheets[i].html; [...tabs.children].forEach((b, k) => b.classList.toggle("on", k === i)); const w = inner.firstChild ? inner.firstChild.offsetWidth : 0; setZ(w ? Math.max(0.55, Math.min(1, (sc.clientWidth - 8) / w)) : 1); sc.scrollTo(0, 0); };
  sheets.forEach((s, i) => { const b = document.createElement("button"); b.className = "sub"; b.textContent = s.name; b.style.flex = "none"; b.onclick = () => show(i); tabs.appendChild(b); });
  zm.onclick = () => setZ(Z / 1.25); zp.onclick = () => setZ(Z * 1.25); show(0);
  let d0 = 0, z0 = 1; const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  sc.addEventListener("touchstart", e => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = Z; } }, { passive: true });
  sc.addEventListener("touchmove", e => { if (e.touches.length === 2 && d0) { if (e.cancelable) e.preventDefault(); setZ(z0 * dist(e.touches) / d0); } }, { passive: false });
  sc.addEventListener("touchend", e => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
}
async function openDoc(id, f) {   /* Excel・Word・PowerPointは、端末に取り込んでダウンロードの形で渡す（iPhone標準のプレビューが開く）。2回目からは端末から即 */
  try {
    let b = await idbGet("kv", "favd:" + f.rel).catch(() => null);
    if (!b) { b = await downloadBlob(id); if (b.size < 60e6) idbPut("kv", "favd:" + f.rel, b).catch(() => {}); }
    if (f.ext === "xlsx" || f.ext === "xlsm") { try { await showXlsx(await b.arrayBuffer(), f.name); return; } catch (e) { setStat("表を表示できませんでした: " + e.message); } }
    const u = URL.createObjectURL(new Blob([b], { type: MIME[f.ext] || "application/octet-stream" })), an = document.createElement("a");
    an.href = u; an.download = f.name; an.style.display = "none"; document.body.appendChild(an); an.click(); an.remove(); setTimeout(() => URL.revokeObjectURL(u), 120000);
  } catch (e) { window.open("https://drive.google.com/file/d/" + id + "/preview", "_blank"); }
}
async function pdfThumb(doc) {   /* 先頭ページを小さな画像にする */
  const pg = await doc.getPage(1), v0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 150 / v0.width }), c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise; return c.toDataURL("image/jpeg", 0.72);
}
async function snapFav(rel, doc) {   /* 端末で作ったサムネイルを覚える（Driveの画像は取れないことがあるため） */
  try { if (/^data:/.test(FIMG[rel] || "")) return; const d = await pdfThumb(doc); if (d.length < 80000) { FIMG[rel] = d; saveFimg(); const row = $("favrow"); if (row) drawFavSoon(); } } catch (e) {}
}
let favTm = 0; function drawFavSoon() { clearTimeout(favTm); favTm = setTimeout(() => { $("favrow").dataset.pre = ""; drawFav(); }, 300); }
const FTH = new Map();   /* 先頭ページの小さな画像（Driveが作るサムネイル）。表紙のない資料のアイコンにする */
async function favThumb(x, f) {
  if (FTH.has(x.rel)) return FTH.get(x.rel);
  const bl = await idbGet("kv", "favth:" + x.rel).catch(() => null); if (bl) { const u = URL.createObjectURL(bl); FTH.set(x.rel, u); return u; }
  if (!getToken()) return "";
  const id = x.k === "u" ? x.id : await resolveDriveId(f); const d = await driveJSON("files/" + id, { fields: "thumbnailLink" });
  if (!d.thumbnailLink) return ""; const url = d.thumbnailLink.replace(/=s\d+$/, "=s240");
  try { const r = await fetch(url); if (r.ok) { const b = await r.blob(); idbPut("kv", "favth:" + x.rel, b).catch(() => {}); const u = URL.createObjectURL(b); FTH.set(x.rel, u); return u; } } catch (e) {}
  return url;
}
let FLIFT = null;
document.addEventListener("touchmove", e => { if (FLIFT && e.cancelable) e.preventDefault(); }, { passive: false });
function bindFavItem(it, x) {
  it._x = x; it.onclick = () => { if (it._lp) { it._lp = false; return; } openFav(it._x); };
  it.oncontextmenu = e => e.preventDefault();
  if (!it._pd) { it._pd = true; it.addEventListener("pointerdown", e => favPress(e, it)); }
}
function favMenu(x, anchor) {
  closePop(); const o = document.createElement("div"); o.id = "tabpop"; const bg = document.createElement("div"); bg.className = "tpbg"; bg.onclick = closePop; o.appendChild(bg);
  const card = document.createElement("div"); card.className = "tpcard"; const r = document.createElement("button"); r.className = "tprow red"; r.innerHTML = "<span>よく使うから外す</span>";
  r.onclick = () => { closePop(); FAV = FAV.filter(y => y !== x); saveFav(); }; card.appendChild(r); o.appendChild(card); document.body.appendChild(o);
  const b = anchor.getBoundingClientRect(), w = 220; card.style.width = w + "px"; card.style.left = Math.max(10, Math.min(innerWidth - w - 10, b.left)) + "px"; card.style.top = Math.max(10, b.top - 64) + "px";
}
function favPress(e, it) {   /* 長押しで持ち上げ → そのまま動かして並べ替え / 動かさず離すと「外す」メニュー */
  if (e.button > 0) return; const row = $("favrow"), pid = e.pointerId, sx = e.clientX, sy = e.clientY; let lifted = false, moved = false, tm = 0, grab = 0, last = sx;
  const place = px => { it.style.transform = ""; const cur = it.getBoundingClientRect().left; it.style.transform = "translateX(" + (px - grab - cur) + "px) scale(1.08)"; };
  const lift = () => { lifted = true; FLIFT = it; it._lp = true; grab = sx - it.getBoundingClientRect().left; it.classList.add("drag"); place(sx); try { it.setPointerCapture(pid); } catch (x) {} if (navigator.vibrate) navigator.vibrate(8); };
  tm = setTimeout(lift, 450);
  const mv = ev => {
    if (!lifted) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) { clearTimeout(tm); end(true); } return; }
    if (Math.abs(ev.clientX - sx) > 6) moved = true; last = ev.clientX; place(last);
    const kids = [...row.children].filter(k => k !== it && !k.classList.contains("fadd")), br = it.getBoundingClientRect(), bc = br.left + br.width / 2;
    const after = kids.find(k => { const r = k.getBoundingClientRect(); return bc < r.left + r.width / 2; }), nxt = after || row.querySelector(".fadd");
    if (nxt !== it.nextSibling) {
      const old = new Map(kids.map(k => [k, k.getBoundingClientRect().left])); row.insertBefore(it, nxt); place(last);
      kids.forEach(k => { const d = old.get(k) - k.getBoundingClientRect().left; if (d) { k.style.transition = "none"; k.style.transform = "translateX(" + d + "px)"; void k.offsetWidth; k.style.transition = "transform .22s cubic-bezier(.3,.9,.3,1)"; k.style.transform = ""; setTimeout(() => { k.style.transition = ""; }, 260); } });
    }
    const rr = row.getBoundingClientRect(); if (ev.clientX > rr.right - 40) row.scrollLeft += 8; else if (ev.clientX < rr.left + 40) row.scrollLeft -= 8;
  };
  function end(cancel) {
    clearTimeout(tm); it.removeEventListener("pointermove", mv); it.removeEventListener("pointerup", up); it.removeEventListener("pointercancel", up); FLIFT = null;
    if (lifted) { const cur = it.style.transform; it.classList.remove("drag"); it.style.transition = "none"; it.style.transform = cur; void it.offsetWidth; it.style.transition = "transform .22s cubic-bezier(.3,.9,.3,1)"; it.style.transform = ""; setTimeout(() => { it.style.transition = ""; }, 260); }
    if (lifted && moved) { FAV = [...row.children].filter(k => k._x).map(k => k._x); try { localStorage.setItem("hs_fav", JSON.stringify(FAV)); } catch (x) {} }
    else if (lifted && !cancel) favMenu(it._x, it);
    if (!lifted) it._lp = false;
  }
  const up = () => end(false);
  it.addEventListener("pointermove", mv); it.addEventListener("pointerup", up); it.addEventListener("pointercancel", up);
}
function drawFav() {
  const bar = $("favbar"); if (!bar) return; bar.style.visibility = "visible"; const row = $("favrow");
  if (row.dataset.pre && FAV.length && FAV.every(x => FIMG[x.rel]) && row.children.length === FAV.length + 1) {   /* 起動の最初に描いた棚が最新なら、作り直さず、操作だけ付ける（ちらつき防止） */
    FAV.forEach((x, i) => bindFavItem(row.children[i], x)); row.lastChild.onclick = () => $("favfile").click(); row.dataset.pre = ""; $("favhint").style.display = "none"; return;
  }
  row.dataset.pre = ""; row.innerHTML = "";
  FAV.forEach(x => {
    const it = document.createElement("div"); it.className = "fit"; const f = favFile(x);
    let cv; if (FIMG[x.rel]) { cv = document.createElement("img"); cv.src = FIMG[x.rel]; cv.alt = ""; if (!/^data:/.test(FIMG[x.rel])) cv.onerror = () => { delete FIMG[x.rel]; saveFimg(); drawFav(); }; } else if (f && x.k === "i") cv = coverEl(f, null); else { cv = document.createElement("div"); cv.className = "cv0"; cv.textContent = (x.ext || "").toUpperCase(); }
    cv.className = cv.tagName === "IMG" ? "fcvi" : "fcv0i"; cv.onclick = null; if (cv.tagName === "IMG" && !FIMG[x.rel]) cacheFavImg(x.rel, cv.src);
    if (cv.tagName !== "IMG") favThumb(x, f).then(u => { if (u && cv.isConnected) { cacheFavImg(x.rel, u); const im = document.createElement("img"); im.className = "fcvi"; im.src = u; im.alt = ""; im.onerror = () => im.replaceWith(cv); cv.replaceWith(im); } }).catch(() => {});
    const nm = document.createElement("div"); nm.className = "fnm"; nm.textContent = x.name.replace(/\.[^.]+$/, "");
    it.append(cv, nm); bindFavItem(it, x);
    row.appendChild(it);
  });
  const ad = document.createElement("div"); ad.className = "fit fadd"; ad.innerHTML = '<div class="fcv0i">＋</div>'; ad.onclick = () => $("favfile").click(); row.appendChild(ad);
  $("favhint").style.display = "none";
}
async function favUpload(files) {
  if (!files.length) return; if (!getToken() || !tokHasWrite()) { login({}); return; }
  const tot = files.reduce((s, f) => s + f.size, 0); if (tot > 100 * 1048576 && !confirm("合計 " + fmtSz(tot) + " を送ります。モバイル回線だと通信量がかかります。送りますか？")) return;
  const hint = $("favhint"); try {
    const dir = await ensureFolder("root", "院内検索_よく使う"); let n = 0;
    for (const f of files) { const id = await uploadFile(dir, f); if (id && /\.pdf$/i.test(f.name)) { try { if (!window.pdfjsLib) await loadScript(PDFJS); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; const dc = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; const d = await pdfThumb(dc); if (d.length < 80000) { FIMG["fav:" + id] = d; saveFimg(); } } catch (e) {} }
      if (id) FAV.unshift({ k: "u", rel: "fav:" + id, id, name: f.name, ext: (f.name.split(".").pop() || "").toLowerCase(), size: f.size }); n++; }
    saveFav(); setTimeout(drawFav, 10000);   /* サムネイルが出来るまで少し待って、もう一度 */
  } catch (e) { hint.style.display = ""; hint.textContent = "送れませんでした: " + e.message; setTimeout(() => { hint.style.display = "none"; }, 6000); }
}
function favVis() {   /* キーボード・本・ノート・メニュー・設定が出ているあいだは隠す */
  const bar = $("favbar"); if (!bar) return; const vv = window.visualViewport, kb = vv && (innerHeight - vv.height > 120);
  const busy = kb || $("shelf").style.display === "flex" || $("shelf").style.display === "block" || $("res").children.length > 0 || $("viewer").style.display === "flex" || document.body.classList.contains("npanel") || $("drawer").classList.contains("open") || $("settings").style.display === "block" || $("addp").style.display === "flex" || document.activeElement === $("q") || !!document.getElementById("xv") || document.activeElement === $("vq");
  { const ov = $("shelf").style.display === "flex" || $("viewer").style.display === "flex" && !matchMedia("(min-width:900px)").matches || $("settings").style.display === "block" || $("addp").style.display === "flex" || !!document.getElementById("xv"); document.body.classList.toggle("lock", ov); }   /* 全画面の表示中は、後ろの画面がスクロールの指を奪わないようにする */
  bar.style.display = busy ? "none" : ""; document.body.classList.toggle("hasfav", !busy);
}
function initFav() {
  $("favfile").onchange = e => { const fs = [...e.target.files]; e.target.value = ""; favUpload(fs); };
  drawFav(); setInterval(favVis, 400); favVis();
}

/* ---------- 表紙 ---------- */
/* UpNoteの公式アイコン（自分のMacのUpNoteアプリから取り出した画像。個人利用） */
const UPN_ICON = '<img src="icon-upnote.png" alt="UpNote" style="width:100%;height:100%;display:block">';
function coverEl(f, onclick) {
  let u = IX.covUrl.get(f.rel);
  const cbuf = f.cv && IX.covs[f.cvf || IX.man.covers];
  if (!u && cbuf) { u = URL.createObjectURL(new Blob([new Uint8Array(cbuf, f.cv[0], f.cv[1])], { type: "image/jpeg" })); IX.covUrl.set(f.rel, u); }
  let e;
  if (u) { e = document.createElement("img"); e.className = "cv"; e.src = u; e.alt = ""; e.loading = "lazy"; }
  else if (f.src === SRC_NOTE) { e = document.createElement("div"); e.className = "cv0 upn"; e.innerHTML = UPN_ICON; }
  else { e = document.createElement("div"); e.className = "cv0"; e.textContent = f.ext.toUpperCase(); }
  e.onclick = onclick; return e;
}

/* ---------- ファイルを開く ---------- */
/* GoodNotesで開く: 設定に「ファイル名=共有リンク」を1行ずつ書いた本だけ、GoodNotes（自分の既存の書類）で開く。リンクはこの端末にだけ保存する */
function gnLink(f) {
  let t = ""; try { t = localStorage.getItem("hs_gn") || ""; } catch (e) {}
  const nm = x => x.normalize("NFC").trim().toLowerCase().replace(/\.pdf$/, "");
  const me = nm(f.name || "");
  for (const l of t.split(/\n/)) { const i = l.indexOf("="); if (i < 1) continue; const k = nm(l.slice(0, i)), u = l.slice(i + 1).trim(); if (/^https?:\/\//.test(u) && (k === me || k === nm(f.rel || ""))) return u; }
  return null;
}
function openGN(f, page, web) {
  let u = gnLink(f); if (!u) return;
  u = u.replace("://share.goodnotes.com/", "://web.goodnotes.com/").replace(/#.*$/, "");
  if (web) { setStat("GoodNotesのWeb表示で開きます" + (page > 0 ? "（p." + page + "）" : "")); window.open(page > 0 ? u + "#page-" + page : u, "_blank"); return; }
  // アプリで開くときは、ページの指定ができない（アプリが「ページは削除されました」と出す）ため、ページ番号をコピーして、開いてから移動する
  if (page > 0) { try { navigator.clipboard.writeText(String(page)); } catch (e) {} }
  setStat("GoodNotesを開きます" + (page > 0 ? "（p." + page + " をコピーしました。開いたあと、ページ番号欄に貼り付けて移動できます）" : "")); window.open(u, "_blank");
}
function setVdrive(f) { const b = $("vdrive"); b.style.display = gnLink(f) ? "" : "none"; b.textContent = "GoodNotesで開く"; b.onclick = () => openGN(f, CUR && CUR.n); }
async function openInDrive(f) {
  try { const id = await resolveDriveId(f); window.open("https://drive.google.com/file/d/" + id + "/preview", "_blank"); } catch (e) { setStat(e.message); }
}

/* ---------- マイフォルダ（よく使う本だけを検索するための自分用フォルダ。この端末に保存） ---------- */
let FOLDERS = [], DELETED = {}, FMSG = ""; const FSET = new Map();
const inScope = (x, s) => !s || (s.startsWith("f:") ? ((FSET.get(s) || new Set()).has(x.rel) || (!!x.parentRel && (FSET.get(s) || new Set()).has(x.parentRel))) : x.grp === s);
function loadFolders() { try { FOLDERS = JSON.parse(localStorage.getItem("hs_folders") || "[]"); DELETED = JSON.parse(localStorage.getItem("hs_fdel") || "{}"); } catch (e) { FOLDERS = []; DELETED = {}; } FOLDERS.forEach(f => { if (!f.t) f.t = 1; }); rebuildFSet(); }
function rebuildFSet() { FSET.clear(); FOLDERS.forEach(f => FSET.set("f:" + f.id, new Set(f.rels))); }
function saveFolders() { try { localStorage.setItem("hs_folders", JSON.stringify(FOLDERS)); localStorage.setItem("hs_fdel", JSON.stringify(DELETED)); } catch (e) { alert("フォルダを保存できませんでした（端末の保存が使えません）"); } rebuildFSet(); }
function folderCount(f) { return IX ? IX.files.filter(x => !x.dead && !x.parentRel && inScope(x, "f:" + f.id)).length : f.rels.length; }
/* 検索方式（意味／キーワード）は、範囲（すべて・UpNote・フォルダなど）ごとに、最後に選んだほうを覚える */
function modeMap() { try { return JSON.parse(localStorage.getItem("hs_mode") || "{}"); } catch (e) { return {}; } }
function curMode() { return modeMap()[$("src").value] || "sem"; }
function markMode() { const b = $("mbtn"); if (!b) return; const kw = curMode() === "kw"; b.classList.toggle("kw", kw); b.innerHTML = (kw ? "" : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/></svg>') + (kw ? "キーワード" : "意味検索"); }
function initMode() { $("mbtn").onclick = () => { const M = modeMap(), k = $("src").value; M[k] = curMode() === "kw" ? "sem" : "kw"; try { localStorage.setItem("hs_mode", JSON.stringify(M)); } catch (e) {} markMode(); if ($("q").value) run(); }; markMode(); }
function markSeg() { markMode(); [...$("seg").children].forEach(b => b.classList.toggle("on", b.dataset.v === $("src").value)); placePill(); }
/* ---------- 区分タブ: 並べ替え・表示/非表示・長押しメニュー・起動時のタブ ---------- */
const TABK = "hs_tabs";
const tabPrefs = () => { try { return Object.assign({ order: [], hidden: [], start: SRC_BOOK }, JSON.parse(localStorage.getItem(TABK) || "{}")); } catch (e) { return { order: [], hidden: [], start: SRC_BOOK }; } };
const saveTabPrefs = p => { try { localStorage.setItem(TABK, JSON.stringify(p)); } catch (e) {} };
function tabList() {   /* いまある全部のタブ（値と名前）を、保存した順に並べて返す */
  const all = [...$("src").options].map(o => ({ v: o.value, name: o.value ? o.textContent : "すべて" })), p = tabPrefs();
  const idx = v => { const i = p.order.indexOf(v); return i < 0 ? 1e6 + all.findIndex(x => x.v === v) : i; };
  return all.sort((x, y) => idx(x.v) - idx(y.v));
}
let SEGPILL = null;
function placePill(noAnim) {   /* 選択中のタブの下で、白い丸みの板がすべるように動く */
  const p = SEGPILL, b = document.querySelector("#seg button.on"); if (!p) return; if (!b || !b.offsetWidth) { p.style.opacity = 0; return; }
  const first = p.classList.contains("np") && !p.dataset.set; if (noAnim || first) p.classList.add("np");
  p.style.opacity = 1; p.style.width = b.offsetWidth + "px"; p.style.height = b.offsetHeight + "px"; p.style.top = b.offsetTop + "px"; p.style.transform = "translateX(" + b.offsetLeft + "px)"; p.dataset.set = 1;
  if (p.classList.contains("np") && !noAnim) requestAnimationFrame(() => requestAnimationFrame(() => p.classList.remove("np")));
  if (noAnim) { void p.offsetWidth; requestAnimationFrame(() => p.classList.remove("np")); }
}
window.addEventListener("resize", () => placePill(true));
function renderSeg() {
  const sel = $("src"), seg = $("seg"); seg.innerHTML = ""; seg.classList.remove("pre"); if (!SEGPILL) { SEGPILL = document.createElement("div"); SEGPILL.className = "segpill np"; } seg.appendChild(SEGPILL);
  [...sel.options].filter(o => o.value.startsWith("f:")).forEach(o => o.remove());
  FOLDERS.forEach(f => { const o = document.createElement("option"); o.value = "f:" + f.id; o.textContent = f.name; sel.appendChild(o); });
  if (![...sel.options].some(o => o.value === sel.value)) sel.value = "";
  const p = tabPrefs(); let vis = tabList().filter(x => !p.hidden.includes(x.v)); if (!vis.length) vis = tabList().slice(0, 1);
  if (!vis.some(x => x.v === sel.value)) { sel.value = vis[0].v; }
  vis = [...vis.filter(x => !x.v.startsWith("f:")), ...vis.filter(x => x.v.startsWith("f:"))];   /* 区分のタブ | 縦線 | 自作フォルダ */
  vis.forEach((t, i) => {
    if (i > 0 && t.v.startsWith("f:") && !vis[i - 1].v.startsWith("f:")) { const d = document.createElement("span"); d.className = "segdiv"; seg.appendChild(d); }
    const b = document.createElement("button"); b.textContent = t.name; b.dataset.v = t.v; b.dataset.g = t.v.startsWith("f:") ? "f" : "b";
    b.onclick = () => { if (b._lp) { b._lp = false; return; } sel.value = t.v; markSeg(); sel.onchange(); };
    b.addEventListener("pointerdown", e => tabPress(e, b, t)); b.addEventListener("contextmenu", e => e.preventDefault());
    seg.appendChild(b);
  });
  const eb = document.createElement("button"); eb.className = "tabedit"; eb.setAttribute("aria-label", "タブの編集"); eb.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>'; eb.onclick = openTabEdit; seg.appendChild(eb);
  markSeg();
  try { localStorage.setItem("hs_seghtml", [...seg.children].filter(k => !k.classList.contains("segpill")).map(k => k.outerHTML).join("")); } catch (e) {}   /* 次の起動で、最初からタブを出すために覚える */
}
function closePop() { const o = document.getElementById("tabpop"); if (o) o.remove(); }
let LIFT = null;   /* 長押しで持ち上げたタブ */
document.addEventListener("touchmove", e => { if (LIFT && e.cancelable) e.preventDefault(); }, { passive: false });
function tabPress(e, b, t) {   /* 長押しで持ち上げ → そのまま指で動かして並べ替え / 動かさず離すと小さなメニュー */
  if (e.button > 0) return; const seg = $("seg"), pid = e.pointerId, sx = e.clientX, sy = e.clientY; let lifted = false, moved = false, tm = 0, grab = 0;
  const place = x => { b.style.transform = ""; const cur = b.getBoundingClientRect().left; b.style.transform = "translateX(" + (x - grab - cur) + "px) scale(1.06)"; };
  let last = sx;
  const lift = () => { lifted = true; LIFT = b; b._lp = true; grab = sx - b.getBoundingClientRect().left; seg.classList.add("dragging"); b.classList.add("drag"); b.style.transition = "box-shadow .15s ease"; place(sx); try { b.setPointerCapture(pid); } catch (x) {} if (navigator.vibrate) navigator.vibrate(8); };
  tm = setTimeout(lift, 450);
  const mv = ev => {
    if (!lifted) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) { clearTimeout(tm); end(true); } return; }
    if (Math.abs(ev.clientX - sx) > 6) moved = true; last = ev.clientX; place(last);
    const kids = [...seg.children].filter(k => k !== b && k.dataset.v !== undefined && k.dataset.g === b.dataset.g), br = b.getBoundingClientRect(), bc = br.left + br.width / 2;
    const after = kids.find(k => { const r = k.getBoundingClientRect(); return bc < r.left + r.width / 2; }), nxt = after || (b.dataset.g === "b" ? (seg.querySelector(".segdiv") || seg.querySelector(".tabedit")) : seg.querySelector(".tabedit"));
    if (nxt !== b.nextSibling) {
      const old = new Map(kids.map(k => [k, k.getBoundingClientRect().left])); seg.insertBefore(b, nxt); place(last);
      kids.forEach(k => { const d = old.get(k) - k.getBoundingClientRect().left; if (d) { k.style.transition = "none"; k.style.transform = "translateX(" + d + "px)"; void k.offsetWidth; k.style.transition = "transform .22s cubic-bezier(.3,.9,.3,1)"; k.style.transform = ""; setTimeout(() => { k.style.transition = ""; }, 260); } });
    }
    const sr = seg.getBoundingClientRect(); if (ev.clientX > sr.right - 40) seg.scrollLeft += 8; else if (ev.clientX < sr.left + 40) seg.scrollLeft -= 8;
  };
  function end(cancel) {
    clearTimeout(tm); b.removeEventListener("pointermove", mv); b.removeEventListener("pointerup", up); b.removeEventListener("pointercancel", up); LIFT = null;
    if (lifted) { const cur = b.style.transform; b.classList.remove("drag"); b.classList.add("settle"); b.style.transition = "none"; b.style.transform = cur; void b.offsetWidth; b.style.transition = "transform .22s cubic-bezier(.3,.9,.3,1)"; b.style.transform = ""; setTimeout(() => { b.style.transition = ""; b.classList.remove("settle"); }, 260); }
    seg.classList.remove("dragging"); placePill(true);
    if (lifted && moved) { const vis = [...seg.children].filter(k => k.dataset.v !== undefined).map(k => k.dataset.v), p = tabPrefs(), rest = tabList().map(x => x.v).filter(v => !vis.includes(v)); p.order = [...vis, ...rest]; saveTabPrefs(p); }
    else if (lifted && !cancel) tabMenu(t, b);
    if (!lifted) b._lp = false;
  }
  const up = () => end(false);
  b.addEventListener("pointermove", mv); b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up);
}
function tabMenu(t, anchor) {   /* 動かさずに離したとき: 非表示 / フォルダなら削除 */
  closePop(); const isF = t.v.startsWith("f:"), o = document.createElement("div"); o.id = "tabpop";
  const bg = document.createElement("div"); bg.className = "tpbg"; bg.onclick = closePop; o.appendChild(bg);
  const card = document.createElement("div"); card.className = "tpcard";
  const row = (label, ico, fn) => { const r = document.createElement("button"); r.className = "tprow red"; r.innerHTML = "<span>" + label + "</span>" + ico; r.onclick = () => { closePop(); fn(); }; card.appendChild(r); };
  const I = { hide: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.4 5.4A9 9 0 0112 5c5 0 8.5 4 10 7a15 15 0 01-3 3.8M6.2 6.2A15 15 0 002 12c1.5 3 5 7 10 7a9 9 0 004-.9"/></svg>', del: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>' };
  row("このタブを非表示", I.hide, () => { const p = tabPrefs(); if (!p.hidden.includes(t.v)) p.hidden.push(t.v); saveTabPrefs(p); renderSeg(); $("src").onchange(); });
  if (isF) row("フォルダを削除", I.del, () => { const id = t.v.slice(2), f = FOLDERS.find(x => x.id === id); if (!f || !confirm("フォルダ「" + f.name + "」を削除しますか？（本そのものは消えません）")) return; DELETED[id] = Date.now(); FOLDERS = FOLDERS.filter(x => x.id !== id); saveFolders(); renderSeg(); renderDrawer(); $("src").onchange(); });
  o.appendChild(card); document.body.appendChild(o);
  const r = anchor.getBoundingClientRect(), w = 230; card.style.width = w + "px"; card.style.left = Math.max(10, Math.min(innerWidth - w - 10, r.left)) + "px"; card.style.top = (r.bottom + 8) + "px";
}
function openTabEdit() {
  const ed = $("tabedit"), box = $("telist"); ed.style.display = "flex";
  const draw = () => {
    const p = tabPrefs(), L = tabList(); box.innerHTML = "";
    L.forEach((t, i) => {
      const r = document.createElement("div"); r.className = "terow";
      const up = document.createElement("button"); up.className = "mv"; up.textContent = "▲"; up.disabled = i === 0; up.onclick = () => mv(i, -1);
      const dn = document.createElement("button"); dn.className = "mv"; dn.textContent = "▼"; dn.disabled = i === L.length - 1; dn.onclick = () => mv(i, 1);
      const nm = document.createElement("span"); nm.style.flex = "1"; nm.textContent = t.name;
      const tg = document.createElement("button"); tg.className = "tgl" + (p.hidden.includes(t.v) ? "" : " on"); tg.onclick = () => { const q = tabPrefs(); q.hidden = q.hidden.includes(t.v) ? q.hidden.filter(x => x !== t.v) : [...q.hidden, t.v]; saveTabPrefs(q); draw(); renderSeg(); };
      r.append(up, dn, nm, tg); box.appendChild(r);
    });
    const ss = $("testart"); ss.innerHTML = ""; L.forEach(t => { const o = document.createElement("option"); o.value = t.v; o.textContent = t.name; ss.appendChild(o); }); ss.value = L.some(t => t.v === p.start) ? p.start : SRC_BOOK;
  };
  const mv = (i, d) => { const L = tabList().map(x => x.v), g = v => v.startsWith("f:"); let j = i + d; while (j >= 0 && j < L.length && g(L[j]) !== g(L[i])) j += d; if (j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; const p = tabPrefs(); p.order = L; saveTabPrefs(p); draw(); renderSeg(); };
  $("testart").onchange = () => { const p = tabPrefs(); p.start = $("testart").value; saveTabPrefs(p); };
  $("tedone").onclick = () => { ed.style.display = "none"; }; ed.onclick = e => { if (e.target === ed) ed.style.display = "none"; };
  $("terst").onclick = () => { saveTabPrefs({ order: [], hidden: [], start: SRC_BOOK }); draw(); renderSeg(); };
  draw();
}
function refreshBar() {   // 状態バーの色を、背景色に改めて決め直させる（メニューの幕で灰色になったまま残るのを防ぐ）
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => { const c = m.content, n = m.cloneNode(); n.content = c; m.replaceWith(n); });
}
let DRT = 0;
let RET = false;   /* メニューから開いた画面は、閉じるとメニューへ戻る */
function backMenu() { if (RET) { RET = false; setTimeout(() => openDrawer(true), 60); } }
function slideIn(el) { el.classList.remove("sin"); void el.offsetWidth; el.classList.add("sin"); }
function openDrawer(on) { const d = $("drawer"); clearTimeout(DRT); if (on) { d.classList.add("anim"); void d.offsetWidth; d.classList.add("open"); } else { d.classList.remove("open"); DRT = setTimeout(() => d.classList.remove("anim"), 300); } $("dscrim").style.display = on ? "block" : "none"; if (!on) { setTimeout(refreshBar, 50); setTimeout(refreshBar, 400); } if (on) { renderDrawer(); $("dkey").value = CFG.folderKey || ""; $("dmsg").textContent = FMSG; syncFolders(false); if (!NSYNC) showNoteStatus(); } }
function renderDrawer() {
  const box = $("dlist"); box.innerHTML = "";
  if (!FOLDERS.length) { const e = document.createElement("div"); e.className = "dempty"; e.textContent = "まだフォルダがありません。"; box.appendChild(e); }
  FOLDERS.forEach(f => {
    const r = document.createElement("div"); r.className = "drow";
    const n = document.createElement("div"); n.className = "dname"; n.innerHTML = ''; const nm = document.createElement("span"); nm.textContent = f.name; const c = document.createElement("small"); c.textContent = folderCount(f); n.appendChild(nm); n.appendChild(c);
    n.onclick = () => { openEditor(f); RET = true; };
        const de = document.createElement("button"); de.className = "sub"; de.textContent = "削除"; de.className = "sub ddel"; de.onclick = () => { if (!confirm("フォルダ「" + f.name + "」を削除しますか？（本そのものは消えません）")) return; DELETED[f.id] = Date.now(); FOLDERS = FOLDERS.filter(x => x.id !== f.id); saveFolders(); syncFolders(false); renderSeg(); renderDrawer(); $("src").onchange(); };
    r.append(n, de); box.appendChild(r);
  });
}
/* PCとの共有: Drive直下に「院内検索_マイフォルダ_<共有名>_ipad.json」を書き、PCが書く「…_mac.json」を読む（共有名が同じ端末どうしだけ共有される） */
const tokHasWrite = () => { try { const t = JSON.parse(localStorage.getItem("hs_tok") || "null"); return !!(t && /drive\.file/.test(t.sc || "")); } catch (e) { return false; } };
function mergeF(rem) {
  const fol = new Map(FOLDERS.map(f => [f.id, f])); const del = Object.assign({}, DELETED);
  (rem.folders || []).forEach(f => { const l = fol.get(f.id); if (!l || (f.t || 1) > (l.t || 1)) fol.set(f.id, f); });
  Object.entries(rem.deleted || {}).forEach(([k, t]) => { if (t > (del[k] || 0)) del[k] = t; });
  FOLDERS = [...fol.values()].filter(f => (del[f.id] || 0) < (f.t || 1)).sort((a, b) => (a.t || 1) - (b.t || 1)); DELETED = del;
  if (rem.gn) mergeGn(rem.gn);
}
async function putOwn(name, text) {
  const t = getToken(), ex = await findChild("root", name);
  if (ex) { const r = await fetch("https://www.googleapis.com/upload/drive/v3/files/" + ex.id + "?uploadType=media", { method: "PATCH", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: text }); if (!r.ok) throw new Error("保存に失敗 " + r.status); return; }
  const b = "hsb" + Date.now(), body = "--" + b + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify({ name, parents: ["root"], mimeType: "application/json" }) + "\r\n--" + b + "\r\nContent-Type: application/json\r\n\r\n" + text + "\r\n--" + b + "--";
  const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "multipart/related; boundary=" + b }, body });
  if (!r.ok) throw new Error("作成に失敗 " + r.status);
}
let FSYNCING = false;
async function syncFolders(interactive) {
  const msg = m => { FMSG = m; if ($("dmsg")) $("dmsg").textContent = m; };
  const key = (CFG.folderKey || "").trim();
  if (!key) { msg("共有はオフです（共有名を入れると、PCと共有できます）"); return; }
  if (!getToken()) { if (interactive) { login({}); return; } msg("共有するには、ログインが必要です（「保存して同期」を押してください）"); return; }
  if (interactive && !tokHasWrite()) { login({}); return; }       // 書き込み権限を足すため、もう一度ログイン
  if (FSYNCING) return; FSYNCING = true;
  try {
    const base = "院内検索_マイフォルダ_" + key; const mf = await findChild("root", base + "_mac.json");
    if (mf) mergeF(JSON.parse(new TextDecoder().decode(await downloadBuf(mf.id))));
    const own = await findChild("root", base + "_ipad.json");      // 入れ直し後に、自分が前に保存した分（フォルダ・GoodNotesのリンク）を取り戻す
    if (own) { try { mergeF(JSON.parse(new TextDecoder().decode(await downloadBuf(own.id)))); } catch (e) {} }
    saveFolders(); renderSeg(); if ($("drawer").classList.contains("open")) renderDrawer();
    if (tokHasWrite()) { await putOwn(base + "_ipad.json", JSON.stringify({ folders: FOLDERS, deleted: DELETED, gn: gnPayload() })); msg("同期しました" + (mf ? "" : "（PC側のファイルはまだありません）")); }
    else msg("PCの変更を取り込みました（iPadの変更をPCへ送るには、「保存して同期」で再ログイン）");
  } catch (e) { msg("同期できません: " + e.message); } finally { FSYNCING = false; }
}

/* ---------- 本棚（登録されている参考書の一覧。GoodNotesのリンク登録・保存・検索） ---------- */
const gnNm = x => x.normalize("NFC").trim().toLowerCase().replace(/\.pdf$/, "");
function gnEntries() { let t = ""; try { t = localStorage.getItem("hs_gn") || ""; } catch (e) {} return t.split(/\n/).map(l => { const i = l.indexOf("="); return i < 1 ? null : { k: l.slice(0, i).trim(), u: l.slice(i + 1).trim() }; }).filter(Boolean); }
function gnWrite(arr) { try { localStorage.setItem("hs_gn", arr.map(e => e.k + "=" + e.u).join("\n")); } catch (e) { alert("保存できませんでした"); } }
function gnTs() { try { return JSON.parse(localStorage.getItem("hs_gnt") || "{}"); } catch (e) { return {}; } }
function gnSet(f, url) {
  const arr = gnEntries().filter(e => gnNm(e.k) !== gnNm(f.name)); if (url) arr.push({ k: f.name, u: url }); gnWrite(arr);
  const T = gnTs(); T[gnNm(f.name)] = Date.now(); try { localStorage.setItem("hs_gnt", JSON.stringify(T)); } catch (e) {} syncFolders(false);
}
function gnPayload() {   // 同期用: 登録中のリンクと、消したリンク（墓石）を、時刻つきで
  const T = gnTs(), E = gnEntries(), out = [], seen = new Set();
  E.forEach(e => { const k = gnNm(e.k); seen.add(k); out.push({ k: e.k, u: e.u, t: T[k] || 1 }); });
  Object.entries(T).forEach(([k, t]) => { if (!seen.has(k)) out.push({ k, u: "", t }); });
  return out;
}
function mergeGn(list) {
  if (!Array.isArray(list)) return; const T = gnTs(); let E = gnEntries(), ch = false;
  list.forEach(r => { const k = gnNm(r.k || ""); if (!k || !(r.t > (T[k] || 0))) return; E = E.filter(e => gnNm(e.k) !== k); if (r.u) E.push({ k: r.k, u: r.u }); T[k] = r.t; ch = true; });
  if (ch) { gnWrite(E); try { localStorage.setItem("hs_gnt", JSON.stringify(T)); } catch (e) {} if ($("shelf") && $("shelf").style.display === "flex") buildShelf(); }
}
function openShelf(on) { document.body.classList.toggle("lock", !!on); $("shelf").style.display = on ? "flex" : "none"; if (on) { slideIn($("shelf")); openDrawer(false); buildShelf(); } }
const natCmp = (a, b) => a.name.localeCompare(b.name, "ja", { numeric: true });
const SHELF_OPEN = new Set();
async function askOpen(f) {   // 保存されていない本は、容量を見せて確認してから開く（読み込みに時間がかかるため）
  let cached = !!SAVED.get(f.rel); if (!cached && f.ext === "pdf") { try { cached = !!(await idbGet("kv", "rcm:" + f.rel)); } catch (e) {} }
  if (!cached && f.ext === "pdf" && !confirm("「" + f.name + "」を開きます。\n\n容量: " + (f.size ? fmtSize(f.size) : "不明") + "\n\nこの端末に保存されていないため、読み込みに時間がかかります。開きますか？")) return;
  openFile(f, 1, { overlay: true });
}
function shelfBooks() { return IX.files.filter(x => !x.dead && x.src === SRC_BOOK && (!isMag(x) || $("srn").checked)).sort(natCmp); }
function buildShelf() {
  const box = $("slist"); box.innerHTML = ""; if (!IX) { box.textContent = "先に索引を取り込んでください。"; return; }
  const all = shelfBooks(), kids = new Map();
  all.forEach(f => { if (f.parentRel) { if (!kids.has(f.parentRel)) kids.set(f.parentRel, []); kids.get(f.parentRel).push(f); } });
  const mk = (f, child) => {
    const r = document.createElement("div"); r.className = "srow" + (child ? " schild" : ""); r.dataset.t = norm(f.name + " " + f.path); r.dataset.rel = f.rel; if (child) r.dataset.p = f.parentRel;
    let tap = () => askOpen(f);   // 章別を持つ本は、タップで展開（開くのは右の「開く」ボタン）
    const cv = coverEl(f, () => tap()); cv.className = cv.tagName === "IMG" ? "fcv" : "fcv0"; if (cv.tagName !== "IMG") cv.textContent = "";
    const m = document.createElement("div"); m.className = "smain";
    const t = document.createElement("div"); t.className = "sname"; const nk = (kids.get(f.rel) || []).length;
    const chev = document.createElement("span"), tt = document.createElement("span"); tt.textContent = (isMag(f) ? "📓 " : "") + f.name; tt.style.cursor = "pointer"; tt.onclick = () => tap();
    const me = document.createElement("div"); me.className = "smeta"; me.textContent = (nk ? "章別 " + nk + "件（タップで展開・開くは右のボタン）　" : "") + (f.size ? fmtSize(f.size).replace(/（.*$/, "") : "");
    if (nk) {
      const tg = () => { SHELF_OPEN.has(f.rel) ? SHELF_OPEN.delete(f.rel) : SHELF_OPEN.add(f.rel); chev.textContent = SHELF_OPEN.has(f.rel) ? "▼ " : "▶ "; filterShelf(); };
      chev.textContent = SHELF_OPEN.has(f.rel) ? "▼ " : "▶ "; chev.style.cssText = "cursor:pointer;display:inline-block;padding:4px 6px 4px 0"; chev.onclick = tg; me.style.cursor = "pointer"; me.onclick = tg; tap = tg;
    }
    t.append(chev, tt);
    const gl = document.createElement("div"); gl.className = "sgn"; const ed = document.createElement("div"); ed.className = "sedit";
    const btns = document.createElement("div"); btns.className = "sbtns"; const right = document.createElement("div"); right.className = "sright";
    const b1 = document.createElement("button"); b1.className = "openbtn"; b1.textContent = "開く"; b1.onclick = () => askOpen(f);
    btns.append(b1);
    { const bs = document.createElement("button"); bs.className = "sub"; const upd = () => { bs.textContent = isFav(f.rel) ? "★" : "☆"; }; upd(); bs.onclick = () => { toggleFav(f); upd(); }; btns.append(bs); }
    if (f.ext === "pdf") { const b2 = document.createElement("button"); b2.className = "sub svb"; b2.textContent = saveLabel(f); b2.onclick = () => toggleSave(f, b2); btns.append(b2); }
    const draw = () => {
      gl.innerHTML = ""; ed.innerHTML = ""; right.style.display = ""; const u = gnLink(f);
      if (u) { const b4 = document.createElement("button"); b4.className = "sub"; b4.textContent = "GoodNotes"; b4.onclick = () => openGN(f, 0); gl.append(b4); }
      const b3 = document.createElement("button"); b3.className = "sub"; b3.textContent = u ? "🔗 変更" : "🔗 リンク追加"; b3.onclick = () => edit(); gl.append(b3);
      r.classList.toggle("nolink", !u);
    };
    const edit = () => {
      right.style.display = "none"; ed.innerHTML = ""; const inp = document.createElement("input"); inp.type = "text"; inp.placeholder = "GoodNotesの共有リンクを貼り付け"; inp.value = gnLink(f) || ""; inp.style.cssText = "width:100%;margin:6px 0";
      const sv = document.createElement("button"); sv.textContent = "保存"; sv.onclick = () => { const v = inp.value.trim(); if (v && !/^https?:\/\//.test(v)) { alert("リンク（https://…）を貼り付けてください"); return; } gnSet(f, v); draw(); filterShelf(); };
      const cn = document.createElement("button"); cn.className = "sub"; cn.textContent = "キャンセル"; cn.onclick = draw;
      const dl = document.createElement("button"); dl.className = "sub"; dl.textContent = "リンクを削除"; dl.onclick = () => { gnSet(f, ""); draw(); filterShelf(); };
      const row = document.createElement("div"); row.className = "row"; row.append(sv, cn); if (gnLink(f)) row.append(dl); ed.append(inp, row); inp.focus();
    };
    draw(); right.append(gl, btns); m.append(t, me, ed); r.append(cv, m, right); return r;
  };
  all.filter(f => !f.parentRel).forEach(f => { box.appendChild(mk(f, false)); (kids.get(f.rel) || []).forEach(k => box.appendChild(mk(k, true))); });
  filterShelf();
}
function filterShelf() {
  const q = norm($("sq").value.trim()), only = $("snl").checked, rows = [...$("slist").children].filter(r => r.dataset && r.dataset.rel), auto = !!q || only;
  const pass = r => (!q || (r.dataset.t || "").includes(q)) && (!only || r.classList.contains("nolink"));
  const okKid = new Set(); rows.forEach(r => { if (r.dataset.p && pass(r)) okKid.add(r.dataset.p); });
  rows.forEach(r => { const p = r.dataset.p; r.style.display = (p ? pass(r) && (auto || SHELF_OPEN.has(p)) : (pass(r) || okKid.has(r.dataset.rel))) ? "" : "none"; });
  const vis = rows.filter(r => r.style.display !== "none").length, lk = rows.filter(r => !r.classList.contains("nolink")).length; $("scount").textContent = vis + "/" + rows.length + "件　リンク登録 " + lk + "件";
}
function shelfCount() { filterShelf(); }
let EDIT = null, SEL = new Set();
function openEditor(f) {
  if (!IX) { alert("先に索引を取り込んでください。"); return; }
  EDIT = f; SEL = new Set(f ? f.rels : []); $("fname").value = f ? f.name : ""; $("fq").value = ""; $("frn").checked = false;
  $("ftitle").textContent = f ? "フォルダを編集" : "フォルダを作る"; $("fed").style.display = "flex"; slideIn($("fed")); openDrawer(false); buildEditorList();
}
function closeEditor() { $("fed").style.display = "none"; EDIT = null; }
function editorBooks() { return IX.files.filter(x => !x.dead && x.src === SRC_BOOK && !x.parentRel && (!isMag(x) || $("frn").checked || SEL.has(x.rel))).sort(natCmp); }
function buildEditorList() {
  const box = $("flist"); box.innerHTML = "";
  editorBooks().forEach(x => {
    const r = document.createElement("label"); r.className = "frow"; r.dataset.t = norm(x.name + " " + x.path);
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = SEL.has(x.rel); cb.onchange = () => { cb.checked ? SEL.add(x.rel) : SEL.delete(x.rel); countSel(); };
    const cv = coverEl(x, () => {}); cv.onclick = null; cv.className = cv.tagName === "IMG" ? "fcv" : "fcv0"; if (cv.tagName !== "IMG") cv.textContent = "";
    const t = document.createElement("span"); t.className = "ft"; t.textContent = (x.grp === GRP_RN ? "📓 " : "") + x.name + (x.nchap ? "　（章別 " + x.nchap + "件を含む）" : "");
    r.append(cb, cv, t); r.cb = cb; r.rel = x.rel; box.appendChild(r);
  });
  filterEditor(); countSel();
}
function filterEditor() { const q = norm($("fq").value.trim()); [...$("flist").children].forEach(r => { r.style.display = !q || r.dataset.t.includes(q) ? "" : "none"; }); }
function selAll(on) { [...$("flist").children].forEach(r => { if (r.style.display === "none") return; r.cb.checked = on; on ? SEL.add(r.rel) : SEL.delete(r.rel); }); countSel(); }
function countSel() { $("fcount").textContent = SEL.size + "冊 選択中"; }
function saveEditor() {
  const name = $("fname").value.trim(); if (!name) { alert("フォルダ名を入力してください。"); return; }
  if (!SEL.size) { alert("本を1冊以上選んでください。"); return; }
  const rels = [...SEL].filter(r => { const f = IX.files.find(x => x.rel === r); return !(f && f.parentRel); });
  if (EDIT) { EDIT.name = name; EDIT.rels = rels; EDIT.t = Date.now(); } else FOLDERS.push({ id: Date.now().toString(36), name, rels, t: Date.now() });
  const sel = "f:" + (EDIT ? EDIT.id : FOLDERS[FOLDERS.length - 1].id);
  saveFolders(); syncFolders(false); renderSeg(); closeEditor(); RET = false; $("src").value = sel; markSeg(); $("src").onchange();
}

let PDFLIB = null, CUR = null;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("pdf.jsを読み込めません（ネット接続を確認）")); document.head.appendChild(s); }); }
let OPEN_OPTS = {};
function setViewerMode(o) { document.body.classList.toggle("vover", !!o.overlay || window.innerWidth < 900); }
let OPENSEQ = 0, OPENAC = null, LTASK = null;
async function openFile(f, page, opts) {
  if (f.src === SRC_NOTE) return openNote(f, opts);
  opts = opts || {}; OPEN_OPTS = opts; setViewerMode(opts);
  /* 新しく開くとき、前の読み込みは中止する（重い本を待たされない） */
  try { if (OPENAC) OPENAC.abort(); } catch (e) {} try { if (LTASK) LTASK.destroy(); } catch (e) {} LTASK = null;
  const my = ++OPENSEQ, ac = OPENAC = new AbortController(), stale = () => my !== OPENSEQ;
  const resume = { q: $("q").value, open: { rel: f.rel, page } };
  let sv = f.ext === "pdf" && SAVED.get(f.rel), rcache = false;
  if (!sv && f.ext === "pdf") { const m = await idbGet("kv", "rcm:" + f.rel).catch(() => null); if (m) { sv = m; rcache = true; } }
  if (sv) {   // 保存済み・最近開いた本: ログインもDriveも使わず開く
    try {
      const blob = await idbGet("kv", (rcache ? "rcd:" : "offd:") + f.rel);
      if (blob && rcache) idbPut("kv", "rcm:" + f.rel, Object.assign({}, sv, { t: Date.now() })).catch(() => {});
      if (!blob && rcache) await rcDel(f.rel);
      if (blob) {
        $("viewer").style.display = "flex"; $("vtitle").textContent = f.name; $("vstat").textContent = "読み込み中…"; $("vsave").textContent = saveLabel(f); setVdrive(f);
        if (!window.pdfjsLib) await loadScript(PDFJS); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        const bb = new Uint8Array(await blob.arrayBuffer()); if (stale()) return; const doc = await (LTASK = pdfjsLib.getDocument({ data: bb })).promise;
        if (stale()) { try { doc.destroy(); } catch (e) {} return; }
        if (CUR && CUR.io) CUR.io.disconnect();
        CUR = { doc, f, id: sv.id, zoom: 1, cands: opts.cands, terms: opts.terms }; await buildPages(Math.min(Math.max(page || 1, 1), doc.numPages)); if (f.src === "fav") snapFav(f.rel, doc); return;
      }
    } catch (e) { if (stale()) return; $("viewer").style.display = "none"; setStat("保存データを開けませんでした。Driveから開きます: " + e.message); }
  }
  try {
    await needToken(resume); const id = await resolveDriveId(f); if (stale()) return;
    if (f.ext !== "pdf") { openDoc(id, f); return; }
    $("viewer").style.display = "flex"; $("vtitle").textContent = f.name; $("vstat").textContent = "読み込み中…"; $("vsave").textContent = saveLabel(f); setVdrive(f);
    if (!window.pdfjsLib) { await loadScript(PDFJS); }
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
    const tok = getToken(); const url = API + "files/" + id + "?alt=media"; let doc;
    try { doc = await (LTASK = pdfjsLib.getDocument({ url, httpHeaders: { Authorization: "Bearer " + tok }, rangeChunkSize: 1 << 20, disableAutoFetch: true })).promise; }
    catch (e) {
      if (stale()) return;
      const blob = await downloadBlob(id, (g, t) => { if (!stale()) $("vstat").textContent = "ダウンロード中 " + Math.round(g / 1e6) + (t ? " / " + Math.round(t / 1e6) : "") + " MB"; }, ac.signal);
      if (stale()) return;
      if (blob.size <= RC_ONE) rcStore(f, id, blob);
      doc = await (LTASK = pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })).promise;
    }
    if (stale()) { try { doc.destroy(); } catch (e) {} return; }
    if (CUR && CUR.io) CUR.io.disconnect();
    CUR = { doc, f, id, zoom: 1, cands: opts.cands, terms: opts.terms }; rcFetch(f, id, ac.signal); await buildPages(Math.min(Math.max(page || 1, 1), doc.numPages)); if (f.src === "fav") snapFav(f.rel, doc);
  } catch (e) { if (stale()) return; $("vstat").textContent = "開けません: " + e.message; setStat("開けません: " + e.message); }
}
/* 連続スクロール表示: 全ページ分の枠を作り、画面の近くのページだけ描画する */
function renderCands() {
  const box = $("vcands"); box.innerHTML = ""; const L = (CUR && CUR.cands || []).filter(k => k.page > 0); if (L.length < 2) return;
  const lb = document.createElement("span"); lb.className = "vcl"; lb.textContent = "候補"; box.appendChild(lb);
  L.forEach((k, i) => { const b = document.createElement("button"); b.className = "vc"; b.dataset.p = k.page; b.textContent = (i === 0 ? "★" : "") + "p." + k.page; b.onclick = () => goPage(k.page); box.appendChild(b); });
}
async function buildPages(n, after) {
  renderCands();
  const box = $("vbody"), wrap = $("vpages"), doc = CUR.doc; wrap.innerHTML = "";
  const p1 = await doc.getPage(1), v1 = p1.getViewport({ scale: 1 });
  const cssW = Math.max(120, (box.clientWidth - 8) * (CUR.zoom || 1)); CUR.cssW = cssW;
  const h0 = Math.round(cssW * v1.height / v1.width); CUR.pgs = [];
  const fr = document.createDocumentFragment();
  for (let i = 1; i <= doc.numPages; i++) { const d = document.createElement("div"); d.className = "pg"; d.dataset.n = i; d.style.width = cssW + "px"; d.style.height = h0 + "px"; fr.appendChild(d); CUR.pgs.push(d); }
  wrap.appendChild(fr);
  if (CUR.io) CUR.io.disconnect();
  CUR.io = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? renderPg(e.target) : releasePg(e.target)), { root: box, rootMargin: "1400px 0px" });
  CUR.pgs.forEach(d => CUR.io.observe(d));
  if (after) after(); else goPage(n);
}
async function renderPg(d) {
  if (d._r || !CUR) return; d._r = 1; const tok = d._tok = (d._tok || 0) + 1, cur = CUR;
  try {
    const page = await cur.doc.getPage(+d.dataset.n); if (CUR !== cur || d._tok !== tok) return;
    const sc = cur.cssW / page.getViewport({ scale: 1 }).width, dpr0 = Math.min(window.devicePixelRatio || 1, 2), v0 = page.getViewport({ scale: sc * dpr0 }), kk = Math.min(1, Math.sqrt(1.2e7 / (v0.width * v0.height))), dpr = dpr0 * kk, vp = page.getViewport({ scale: sc * dpr });   /* 大きく拡大しても、画面が真っ白にならないよう、絵の大きさに上限(約1200万画素)を設ける */
    const cv = document.createElement("canvas"); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    await page.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise; if (CUR !== cur || d._tok !== tok) return;
    d.style.height = Math.round(vp.height / dpr) + "px"; d.replaceChildren(cv);
    if (cur.align && +d.dataset.n <= cur.align) realign();
    if (HL_ON && cur.terms && cur.terms.length) addHighlights(d, page, sc, cur, tok);
  } catch (e) { d._r = 0; }
}
/* ---------- 検索語の蛍光マーカー（黄緑）: ページの文字の位置を調べて、検索語の上に半透明の色を重ねる ---------- */
const HL_ON = true;
function hlTerms(terms) {   /* 検索語を、マーカーを付ける単位に分ける（「急性膵炎の治療」→「急性膵炎」「治療」） */
  const out = new Set();
  (terms || []).forEach(t => { t = t.normalize("NFKC").toLowerCase();
    t.replace(/([\u4e00-\u9fff\u30a0-\u30ff])[のをはがにでともへや]([\u4e00-\u9fff\u30a0-\u30ff])/g, "$1 $2").split(/[\s、，,・]+/).forEach(w => { if (w.length >= 2 && !/^[a-z0-9]$/.test(w)) out.add(w); }); });
  return [...out];
}
async function addHighlights(d, page, sc, cur, tok) {
  try {
    const tc = await page.getTextContent(); if (CUR !== cur || d._tok !== tok || !d.firstChild) return;
    const vp = page.getViewport({ scale: sc }), layer = document.createElement("div");
    layer.style.cssText = "position:absolute;left:0;top:0;width:" + vp.width + "px;height:" + vp.height + "px;opacity:0;pointer-events:none;overflow:hidden;line-height:1;";
    layer.className = "tlayer"; layer.style.setProperty("--scale-factor", vp.scale); layer.style.setProperty("--total-scale-factor", vp.scale); d.appendChild(layer); const divs = [];
    await pdfjsLib.renderTextLayer({ textContentSource: tc, textContent: tc, container: layer, viewport: vp, textDivs: divs }).promise;
    if (CUR !== cur || d._tok !== tok) { layer.remove(); return; }
    const hl = document.createElement("div"); hl.className = "hlayer"; const box = d.getBoundingClientRect(), terms = cur.hterms || (cur.hterms = hlTerms(cur.terms));
    divs.forEach(sp => { const txt = (sp.textContent || "").toLowerCase(), node = sp.firstChild; if (!node || !txt) return;
      terms.forEach(t => { let i = txt.indexOf(t); while (i >= 0) { try { const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + t.length);
        for (const q of r.getClientRects()) { if (q.width < 1) continue; const e = document.createElement("div"); e.style.cssText = "position:absolute;left:" + (q.left - box.left) + "px;top:" + (q.top - box.top) + "px;width:" + q.width + "px;height:" + q.height + "px"; hl.appendChild(e); } } catch (e) {} i = txt.indexOf(t, i + t.length); } });
    });
    layer.remove(); if (hl.children.length) d.appendChild(hl);
  } catch (e) {}
}
function rehighlight() {   /* 検索語が変わった/ON-OFFを切り替えたとき、いま描かれているページを描き直す */
  if (!CUR || !CUR.pgs) return; CUR.hterms = null;
  CUR.pgs.forEach(d => { if (d._r) { releasePg(d); renderPg(d); } });
}
function releasePg(d) { if (!d._r) return; d._tok = (d._tok || 0) + 1; d._r = 0; const c = d.firstChild; if (c) { c.width = c.height = 0; } d.replaceChildren(); }
function realign() { if (!CUR || !CUR.align) return; const d = CUR.pgs[CUR.align - 1], box = $("vbody"); if (d && Math.abs(box.scrollTop - d.offsetTop) > 2) { CUR.setting = 1; box.scrollTop = d.offsetTop; } }
function goPage(n) {
  if (!CUR) return; n = Math.min(Math.max(n, 1), CUR.doc.numPages); CUR.n = n; CUR.align = n;
  const box = $("vbody"); CUR.setting = 1; box.scrollTop = CUR.pgs[n - 1].offsetTop; showPos();
  setTimeout(realign, 500); setTimeout(realign, 1500); setTimeout(() => { if (CUR && CUR.align === n) CUR.align = 0; }, 2500);
}
function curPageFromScroll() {
  const box = $("vbody"), y = box.scrollTop + box.clientHeight * 0.3, P = CUR.pgs; let lo = 0, hi = P.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (P[m].offsetTop <= y) lo = m; else hi = m - 1; } return lo + 1;
}
function showPos() { document.querySelectorAll("#vcands .vc").forEach(b => b.classList.toggle("on", +b.dataset.p === CUR.n)); $("vpage").value = CUR.n; $("vstat").textContent = CUR.n + " / " + CUR.doc.numPages; }
let scrollT = 0;
function onVScroll() {
  if (!CUR || !CUR.pgs) return; if (CUR.setting) { CUR.setting = 0; return; }
  if (CUR.align) CUR.align = 0;   // 利用者が動かしたら、自動の位置合わせはやめる
  if (scrollT) return; scrollT = requestAnimationFrame(() => { scrollT = 0; if (CUR && CUR.pgs) { CUR.n = curPageFromScroll(); showPos(); } });
}
/* ピンチで自由に拡大・縮小: 指の間の点を中心に、動かしている間は見た目だけ拡大縮小し、離したら、その倍率で描き直す（0.5〜5倍） */
function pinchZoom(z, cx, cy) {
  if (!CUR || !CUR.pgs) return; const box = $("vbody"), wrap = $("vpages"); z = Math.min(Math.max(z, 0.5), 5);
  const wr = wrap.getBoundingClientRect(), P = CUR.pgs; let pi = 0; for (let i = 0; i < P.length; i++) { if (P[i].getBoundingClientRect().top <= cy) pi = i; else break; }
  const pr = P[pi].getBoundingClientRect(), fy = (cy - pr.top) / Math.max(1, pr.height), fx = (cx - wr.left) / Math.max(1, wr.width);
  CUR.align = 0; CUR.zoom = z; CUR.n = pi + 1;
  buildPages(pi + 1, () => {
    box.scrollTop = 0; box.scrollLeft = 0; const q = CUR.pgs[pi].getBoundingClientRect(), w2 = $("vpages").getBoundingClientRect(); CUR.setting = 1;
    box.scrollTop = Math.max(0, q.top + fy * q.height - cy); box.scrollLeft = Math.max(0, w2.left + fx * w2.width - cx); showPos();
  });
}
(function () {
  const box = document.getElementById("vbody"); let st = null;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  box.addEventListener("touchstart", e => { if (!CUR || !CUR.pgs || e.touches.length !== 2) return; const wrap = document.getElementById("vpages"), br = wrap.getBoundingClientRect(), cx = (e.touches[0].clientX + e.touches[1].clientX) / 2, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    st = { d0: dist(e.touches), s: 1, cx, cy }; wrap.style.transformOrigin = (cx - br.left) + "px " + (cy - br.top) + "px"; }, { passive: true });
  box.addEventListener("touchmove", e => { if (!st || e.touches.length !== 2) return; e.preventDefault(); const z0 = CUR.zoom || 1; st.s = Math.min(Math.max(dist(e.touches) / st.d0, 0.5 / z0), 5 / z0); document.getElementById("vpages").style.transform = "scale(" + st.s + ")"; }, { passive: false });
  const end = e => { if (!st || e.touches.length >= 2) return; const o = st; st = null; const wrap = document.getElementById("vpages"); wrap.style.transform = ""; wrap.style.transformOrigin = ""; if (Math.abs(o.s - 1) < 0.03) return; pinchZoom((CUR.zoom || 1) * o.s, o.cx, o.cy); };
  box.addEventListener("touchend", end, { passive: true }); box.addEventListener("touchcancel", end, { passive: true });
  /* パソコンのトラックパッドのピンチ（Chrome: ctrl付きwheel / Safari: gesture） */
  let ps = null, ptm = 0;
  const pvis = (s, cx, cy) => { const wrap = document.getElementById("vpages"), br = wrap.getBoundingClientRect(); if (!ps) ps = { s: 1, cx, cy, ox: cx - br.left, oy: cy - br.top }; wrap.style.transformOrigin = ps.ox + "px " + ps.oy + "px"; const z0 = CUR.zoom || 1; ps.s = Math.min(Math.max(s, 0.5 / z0), 5 / z0); wrap.style.transform = "scale(" + ps.s + ")"; };
  const pcommit = () => { if (!ps) return; const o = ps; ps = null; const wrap = document.getElementById("vpages"); wrap.style.transform = ""; wrap.style.transformOrigin = ""; if (Math.abs(o.s - 1) < 0.02) return; pinchZoom((CUR.zoom || 1) * o.s, o.cx, o.cy); };
  document.addEventListener("wheel", e => { if (!e.ctrlKey || !CUR || !CUR.pgs || !$("viewer").contains(e.target)) return; e.preventDefault(); pvis((ps ? ps.s : 1) * Math.exp(-e.deltaY * 0.01), ps ? ps.cx : e.clientX, ps ? ps.cy : e.clientY); clearTimeout(ptm); ptm = setTimeout(pcommit, 160); }, { passive: false, capture: true });
  box.addEventListener("gesturestart", e => { if (!CUR || !CUR.pgs) return; e.preventDefault(); ps = null; pvis(1, e.clientX, e.clientY); });
  box.addEventListener("gesturechange", e => { if (!CUR || !CUR.pgs) return; e.preventDefault(); pvis(e.scale, ps ? ps.cx : e.clientX, ps ? ps.cy : e.clientY); });
  box.addEventListener("gestureend", e => { e.preventDefault(); pcommit(); });
})();
function setZoom(z) { if (!CUR) return; const n = CUR.n; CUR.zoom = z; buildPages(n); }

/* ---------- ノート（UpNote）: 本文をアプリ内で表示して検索語に色を付ける。「UpNoteで開く」で元のノートへ ---------- */
let NOTE_CUR = null;
const upnoteUrl = f => f && f.nid ? "upnote://x-callback-url/openNote?noteId=" + encodeURIComponent(f.nid) : "";
function openUpNote(f) { const u = upnoteUrl(f); if (!u) { setStat("このノートのIDがありません"); return; } setStat("UpNoteを開きます（UpNoteアプリが入っている端末で動きます）"); location.href = u; }
async function noteText(f) {
  const fi = IX.files.indexOf(f); let s0 = -1; for (let i = 0; i < IX.N; i++) if (IX.fid[i] === fi) { s0 = i; break; }
  if (s0 < 0) return ""; const out = []; for (let i = s0; i < s0 + f.n; i++) out.push((await chunkAt(i))[3]); return out.join("\n");
}
/* 書式つき本文: Macが作った note_html.json.gz（ノートID→許可したタグだけのHTML）を読み、見出し・太字・箇条書き・表をそのまま表示する */
let NHTML = null;
async function noteHtmlOf(nid) {
  if (!nid) return "";
  if (!NHTML) { NHTML = {}; try { const nm = await idbGet("kv", "nmanifest"), b = nm && nm.html ? await idbGet("blobs", nm.html) : null; if (b) NHTML = JSON.parse(await gunzipText(b.data)); } catch (e) {} }
  return NHTML[nid] || "";
}
const NOTE_OK = new Set(["DIV", "P", "BR", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "COL", "COLGROUP", "BLOCKQUOTE", "HR", "SUB", "SUP", "SPAN", "A", "CODE", "PRE", "MARK"]);
function safeCopy(src, dst) {   /* 念のため、アプリ側でも許可したタグ・属性だけを写す */
  src.childNodes.forEach(n => {
    if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); return; }
    if (n.nodeType === 1 && n.tagName === "IMG") {   /* UpNoteの画像: 名前と幅だけ受け取り、空の枠を作る（実体は openNote が後から入れる） */
      const i = n.getAttribute("data-i") || ""; if (!/^[0-9A-Za-z_\-]+\.\w+$/.test(i)) return;
      const e = document.createElement("img"); e.setAttribute("data-i", i); e.className = "nph"; e.alt = "";
      const mm = /^(\d{1,4})(%|px)?$/.exec(n.getAttribute("data-w") || ""); if (mm) e.style.width = mm[2] === "%" ? Math.min(100, +mm[1]) + "%" : mm[1] + "px";
      dst.appendChild(e); return; }
    if (n.nodeType !== 1 || !NOTE_OK.has(n.tagName)) return;
    const e = document.createElement(n.tagName.toLowerCase());
    if (n.tagName === "SPAN" && n.className === "nimg") e.className = "nimg";
    if ((n.tagName === "TD" || n.tagName === "TH")) ["colspan", "rowspan"].forEach(k => { const v = n.getAttribute(k); if (v && /^\d{1,2}$/.test(v)) e.setAttribute(k, v); });
    if (n.tagName === "A") { const h = n.getAttribute("href") || ""; if (/^(https?:|upnote:|mailto:)/i.test(h)) { e.setAttribute("href", h); e.setAttribute("target", "_blank"); e.setAttribute("rel", "noopener"); } }
    safeCopy(n, e); dst.appendChild(e);
  });
}
function markIn(root, terms) {   /* 書式を壊さずに、本文の文字だけにマーカーを付ける */
  const ts = terms.filter(Boolean).map(esc); if (!ts.length) return; const re = new RegExp("(" + ts.join("|") + ")", "gi");
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), list = []; let n; while ((n = w.nextNode())) list.push(n);
  list.forEach(t => { const parts = t.nodeValue.split(re); if (parts.length < 2) return; const fr = document.createDocumentFragment();
    parts.forEach((p, i) => { if (!p) return; if (i % 2) { const m = document.createElement("mark"); m.textContent = p; fr.appendChild(m); } else fr.appendChild(document.createTextNode(p)); }); t.parentNode.replaceChild(fr, t); });
}
(function () {   /* ノート本文を右へスワイプして閉じる: 指に合わせてパネルが動き、離すと右へスライドアウト（足りなければ元に戻る）。表の上は除く */
  let sx = 0, sy = 0, ok = false, drag = false, dx = 0, t0 = 0;
  const el = document.getElementById("nview");
  el.addEventListener("touchstart", e => { if (e.touches.length !== 1) { ok = false; return; } const t = e.touches[0]; sx = t.clientX; sy = t.clientY; dx = 0; drag = false; t0 = Date.now(); ok = !(e.target.closest && e.target.closest("table")); }, { passive: true });
  el.addEventListener("touchmove", e => { if (!ok) return; const t = e.touches[0]; dx = t.clientX - sx; const dy = t.clientY - sy;
    if (!drag) { if (dx > 12 && Math.abs(dy) < dx * 0.5) { drag = true; el.style.transition = "none"; } else return; }
    el.style.transform = "translateX(" + Math.max(dx, 0) + "px)"; }, { passive: true });
  el.addEventListener("touchend", () => { if (!ok) return; ok = false; if (!drag) return; drag = false; el.style.transition = ""; el.style.transform = "";
    const fast = dx / Math.max(1, Date.now() - t0) > 0.5; if (dx > 80 || (dx > 30 && fast)) closeNote(); }, { passive: true });
  el.addEventListener("touchcancel", () => { if (drag) { drag = false; ok = false; el.style.transition = ""; el.style.transform = ""; } }, { passive: true });
})();
let NOTE_T = 0;
function showNotePanel() {   /* 検索結果は左に残し、右から本文のパネルをスライドして出す。すでに開いていれば中身だけ入れ替える */
  const v = $("nview"); clearTimeout(NOTE_T); const was = v.style.display === "flex" && v.classList.contains("in");
  document.body.classList.add("npanel"); v.style.display = "flex";
  if (was) return; v.classList.remove("in"); void v.offsetWidth; requestAnimationFrame(() => v.classList.add("in"));
  const sel = document.querySelector("#res .card.sel"); if (sel) setTimeout(() => sel.scrollIntoView({ block: "nearest" }), 30);
}
let NOTE_URLS = [];
function revokeNoteImgs() { NOTE_URLS.forEach(u => URL.revokeObjectURL(u)); NOTE_URLS = []; }
async function loadNoteImages(f, body) {   /* このノートの画像だけDriveから取り（端末に保存して再利用）、開いている間だけ表示する */
  const imgs = [...body.querySelectorAll("img[data-i]")]; if (!imgs.length) return;
  const lab = im => { const s = document.createElement("span"); s.className = "nimg"; s.textContent = "🖼 画像（UpNoteで開くと見られます）"; im.replaceWith(s); };
  let buf = null;
  try {
    const map = await idbGet("kv", "nimgmap"), ent = map && f.nid && map[f.nid]; if (!ent) throw new Error("none");
    const c = await idbGet("kv", "nimg:" + f.nid);
    if (c && c.md5 === ent.md5) buf = c.data; else { buf = await downloadBuf(ent.id); await idbPut("kv", "nimg:" + f.nid, { md5: ent.md5, data: buf }); }
  } catch (e) { if (NOTE_CUR === f) imgs.forEach(lab); return; }
  if (NOTE_CUR !== f) return;
  let hd, base;
  try { const hl = new DataView(buf).getUint32(0); hd = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))); base = 4 + hl; } catch (e) { imgs.forEach(lab); return; }
  const m = new Map((hd.i || []).map(x => [x[0], x]));
  imgs.forEach(im => { const x = m.get(im.getAttribute("data-i")); if (!x) { lab(im); return; }
    const u = URL.createObjectURL(new Blob([new Uint8Array(buf, base + x[1], x[2])], { type: "image/jpeg" })); NOTE_URLS.push(u);
    im.onerror = () => lab(im); im.onload = () => im.classList.remove("nph"); im.loading = "lazy"; im.src = u; });
}
async function openNote(f, opts) {
  opts = opts || {}; NOTE_CUR = f; revokeNoteImgs(); const body = $("nbody");
  $("ntitle").textContent = f.name.replace(/\.note$/, ""); $("npath").textContent = f.path.split("/").slice(1, -1).join(" › ") + (f.year ? "　" + f.year + "年" : "");
  $("nup").style.display = f.nid ? "" : "none"; body.className = ""; body.textContent = "読み込み中…"; showNotePanel();
  let html = ""; try { html = await noteHtmlOf(f.nid); } catch (e) {}
  const terms = hlTerms(opts.terms || []);
  if (html) {
    if (NOTE_CUR !== f) return; body.textContent = ""; body.className = "rich";
    const doc = new DOMParser().parseFromString("<body>" + html + "</body>", "text/html"); safeCopy(doc.body, body); markIn(body, terms); loadNoteImages(f, body);
  } else {
    let text = ""; try { text = await noteText(f); } catch (e) { text = "読み込めません: " + e.message; }
    if (NOTE_CUR !== f) return; body.textContent = ""; hl(body, text, terms);
  }
  body.scrollTop = 0; const m = body.querySelector("mark"); if (m) m.scrollIntoView({ block: "center" });
}
function closeNote() { const v = $("nview"); v.classList.remove("in"); NOTE_CUR = null; revokeNoteImgs(); clearTimeout(NOTE_T); NOTE_T = setTimeout(() => { v.style.display = "none"; document.body.classList.remove("npanel"); }, 190); }
/* ノートの同期: Macが自動で行う（編集の数分後・毎朝・Mac起動時）。急ぐときは「今すぐ同期」→ Driveに合図のファイルを置く → Macが数分以内に気づいて同期 → 結果をここに表示 */
const NOTE_STATUS = "院内検索_ノート状態.json", NOTE_REQ = "院内検索_ノート同期要求.json", NOTE_CFG = "院内検索_ノート設定.json"; let NSYNC = false;
const fmtT = ms => { const d = new Date(ms); return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
function noteMsg(t) { const e = $("dnotemsg"); if (e) e.textContent = t; }
async function readNoteStatus() { const f = await findChild("root", NOTE_STATUS); if (!f) return null; return JSON.parse(new TextDecoder().decode(await downloadBuf(f.id))); }
function noteStatusText(s) { return s ? (s.ok ? "最終同期: " + fmtT(s.last_sync) + "（ノート " + s.notes + "件・除外 " + (s.excluded || 0) + "件）" : "Mac側のエラー: " + (s.message || "")) : "Macの同期状態はまだありません"; }
const intLabel = v => v === 0 ? "変化の自動同期を止めています" : (v / 60) + "分ごと";
function intMsg(s) { if (!s || s.interval === undefined) return ""; const sel = $("dnoteint"); if (sel) sel.value = String(s.interval); return "Macの設定: " + intLabel(s.interval) + (s.last_check ? "（Macが最後に確認: " + fmtT(s.last_check) + "）" : ""); }
async function showNoteStatus() { if (!getToken()) { noteMsg("最終同期の表示には、ログイン（「索引を更新」）が必要です"); return; } try { const s = await readNoteStatus(); noteMsg(noteStatusText(s)); const m = $("dnoteintmsg"); if (m) m.textContent = intMsg(s); } catch (e) { noteMsg("状態を読めません: " + e.message); } }
/* 見張りの間隔の変更: Driveに設定ファイルを書く → Macが1分ごとに読んで反映 → 状態ファイルで受け取りを確認 */
async function setNoteInterval() {
  const v = +$("dnoteint").value, m = $("dnoteintmsg");
  if (!getToken() || !tokHasWrite()) { login({}); return; }
  try {
    const t = Date.now(); m.textContent = "Macに設定を送っています…"; await putOwn(NOTE_CFG, JSON.stringify({ interval: v, t, from: "app" }));
    m.textContent = "送りました。Macが1〜2分で受け取ります（" + intLabel(v) + "）";
    for (let i = 0; i < 12; i++) { await new Promise(r => setTimeout(r, 15000)); const s = await readNoteStatus().catch(() => null); if (s && (s.cfg_t || 0) >= t) { m.textContent = "Macが設定を受け取りました（" + intLabel(v) + "）"; return; } }
    m.textContent = "Macから返事がありません（Macが起きれば反映されます）";
  } catch (e) { m.textContent = "設定を送れません: " + e.message; }
}
async function noteSyncNow() {
  if (NSYNC) return;
  if (!getToken() || !tokHasWrite()) { login({}); return; }       // 合図のファイルを書くための権限が要る
  NSYNC = true; $("dnotego").disabled = true;
  try {
    const t = Date.now(); noteMsg("Macに同期を頼んでいます…"); await putOwn(NOTE_REQ, JSON.stringify({ t, from: "app" }));
    noteMsg("Macが気づくまで待っています（最大5分。Macが起きていて、ネットにつながっている必要があります）");
    let st = null; const t0 = Date.now();
    while (Date.now() - t0 < 300000) { await new Promise(r => setTimeout(r, 10000)); const s = await readNoteStatus().catch(() => null); if (s && (s.handled_request || 0) >= t) { st = s; break; } }
    if (!st) { noteMsg("Macから返事がありません（Macが寝ている・Driveが止まっている可能性）。Macが起きれば、自動で反映されます"); return; }
    noteMsg(noteStatusText(st) + "　索引を取り込んでいます…"); if (await syncIndex()) { if (await loadIndex()) afterLoad(); }
    noteMsg(noteStatusText(st) + "　取り込みました");
  } catch (e) { noteMsg("同期できません: " + e.message); } finally { NSYNC = false; $("dnotego").disabled = false; }
}

/* ---------- 設定 ---------- */
const APPV = "hs-v151";
async function showVer() { let c = ""; try { c = (await caches.keys()).filter(k => /^hs-v/.test(k)).sort().join(", "); } catch (e) {} const el = $("s_ver"); if (el) el.textContent = "表示中のアプリ: " + APPV + (c ? "　／　保存済みの版: " + c : ""); }
function openSettings() { showVer();
  $("s_cid").value = CFG.clientId; $("s_key").value = CFG.geminiKey; $("s_fold").value = CFG.indexFolder; $("s_rh").value = CFG.rootHosp; $("s_rb").value = CFG.rootBook; $("s_fake").checked = CFG.fake; $("s_hint").value = CFG.loginHint || "";
  $("s_redir").textContent = redirectUri(); $("settings").style.display = "block"; renderRc();
}
function bind() {
  document.querySelector("h1 .ttl").style.cursor = "pointer";
  document.querySelector("h1 .ttl").onclick = () => {   /* タイトルを押すとホーム（検索前の状態）へ戻る */
    if ($("viewer").style.display && $("viewer").style.display !== "none") $("vclose").click(); if ($("nview").classList.contains("in")) closeNote();
    openDrawer(false); const q = $("q"); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); q.blur();
    $("res").innerHTML = ""; setStat(""); $("sugg") && ($("sugg").innerHTML = ""); document.body.scrollTop = 0; window.scrollTo(0, 0);
  };
  $("qx").onclick = () => { const q = $("q"); q.value = ""; q.dispatchEvent(new Event("input", { bubbles: true })); q.focus(); }; $("qx").onmousedown = e => e.preventDefault();
  $("go").onclick = () => { $("q").blur(); run(); }; $("q").addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("q").blur(); run(); } });
  $("src").onchange = () => { markMode(); fillT1(); if ($("q").value) run(); };
  $("ftoggle").onclick = () => { $("filters").classList.toggle("open"); updFBadge(); };
  $("dkeysave").onclick = () => { CFG.folderKey = $("dkey").value.trim(); saveCfg(); $("dmsg").textContent = "同期中…"; syncFolders(true); };
  attachSuggest($("q"), $("sugg")); attachSuggest($("vq"), $("vsugg"));
  document.querySelectorAll(".dsync").forEach(s => { const hd = s.querySelector(".dsec"), b = document.createElement("div"); b.className = "dbody"; while (hd.nextSibling) b.appendChild(hd.nextSibling); s.appendChild(b); hd.onclick = () => s.classList.toggle("open"); });
  $("dadd").onclick = () => { openAdd(true); RET = true; }; $("addclose").onclick = () => { openAdd(false); backMenu(); }; $("addpick").onclick = () => $("addfile").click(); $("addgo").onclick = addSend;
  $("addfile").onchange = e => { ADD_FILES = [...e.target.files]; e.target.value = ""; renderAddSel(); };
  initFav();
  document.querySelectorAll("#addseg button").forEach(b => b.onclick = () => { ADD_CAT = b.dataset.c; document.querySelectorAll("#addseg button").forEach(x => x.classList.toggle("on", x === b)); renderAddSel(); });
  $("fchead").onclick = () => { openEditor(null); RET = true; }; $("dshelf").onclick = () => { openShelf(true); RET = true; }; $("sclose").onclick = () => { openShelf(false); backMenu(); }; $("sq").oninput = filterShelf; $("snl").onchange = filterShelf; $("srn").onchange = buildShelf;
  try { if (localStorage.getItem("hs_hasnote") === "1" && ![...$("src").options].some(o => o.value === SRC_NOTE)) { const o = document.createElement("option"); o.value = SRC_NOTE; o.textContent = "UpNote"; $("src").appendChild(o); } } catch (e) {}   /* 前回ノートがあったなら、最初からUpNoteのタブを出しておく（あとから現れて組み変わるのを防ぐ） */
  loadFolders(); renderSeg(); { const p0 = tabPrefs(); $("src").value = [...$("src").options].some(o => o.value === p0.start) ? p0.start : "参考書"; } renderSeg(); /* 起動時のタブ（既定は参考書） */ $("menubtn").onclick = () => openDrawer(true); $("dscrim").onclick = () => openDrawer(false); $("dnew").onclick = () => openEditor(null); $("fcancel").onclick = () => { closeEditor(); backMenu(); }; $("fsave").onclick = saveEditor;
  initMode(); $("fq").oninput = filterEditor; $("frn").onchange = buildEditorList; $("fall").onclick = () => selAll(true); $("fnone").onclick = () => selAll(false);
  $("t1").onchange = () => { if (T1FLAT) { if ($("q").value) run(); return; } const t = $("t2"); t.innerHTML = '<option value="">すべての科/種別</option>'; const m = tree()[$("t1").value] || {}; Object.keys(m).sort().forEach(k => { const o = document.createElement("option"); o.value = k; o.textContent = k + " (" + m[k] + ")"; t.appendChild(o); }); if ($("q").value) run(); };
  ["t1", "t2", "ext", "yf", "pn"].forEach(i => $(i).addEventListener("change", updFBadge));
  ["t2", "ext", "yf", "pn"].forEach(i => $(i).onchange = () => { if ($("q").value) run(); });
  $("nclose").onclick = closeNote; $("nup").onclick = () => NOTE_CUR && openUpNote(NOTE_CUR); $("dnotego").onclick = noteSyncNow; $("dnoteint").onchange = setNoteInterval;
  $("dsetbtn").onclick = () => { openDrawer(false); openSettings(); }; $("s_close").onclick = () => { $("settings").style.display = "none"; };
  $("s_save").onclick = () => { CFG.clientId = $("s_cid").value.replace(/\s+/g, "");   // 空白・改行は取り除く
    const okId = /^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(CFG.clientId); CFG.geminiKey = $("s_key").value.trim(); CFG.indexFolder = $("s_fold").value.trim() || DEF.indexFolder; CFG.rootHosp = $("s_rh").value.trim() || DEF.rootHosp; CFG.rootBook = $("s_rb").value.trim() || DEF.rootBook; CFG.fake = $("s_fake").checked; CFG.loginHint = $("s_hint").value.trim(); saveCfg(); $("settings").style.display = "none"; setStat(CFG.clientId && !okId ? "⚠ Client IDの形がおかしいです（「数字-英数字.apps.googleusercontent.com」の1行）。Google Cloudからコピーし直してください" : "設定を保存しました"); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) idleDo(checkIdxSoon, 1500); });
  $("dsyncbtn").onclick = () => { openDrawer(false); $("syncbtn").onclick(); };
  $("syncbtn").onclick = async () => { try { if (await syncIndex()) { if (await loadIndex()) afterLoad(); } } catch (e) { setStat("取り込み失敗: " + e.message); } };
  /* ページの、マーカーのない所をタップすると、マーカーを消す */
  $("vbody").addEventListener("click", e => { if (!CUR || !CUR.terms || !CUR.terms.length) return; const x = e.clientX, y = e.clientY;
    for (const el of document.querySelectorAll("#vpages .hlayer div")) { const r = el.getBoundingClientRect(); if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return; }
    CUR.terms = []; CUR.hterms = null; document.querySelectorAll("#vpages .hlayer").forEach(h => h.remove()); });
  $("vsearch").onclick = () => { const b = $("vsb"); b.classList.toggle("open"); if (b.classList.contains("open")) { $("vq").focus(); if ($("vres").children.length) showVsp(true); } else showVsp(false); }; $("vqgo").onclick = () => { $("vq").blur(); runVSearch(); }; $("vq").addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("vq").blur(); runVSearch(); } });
  $("vclose").onclick = () => { $("vsp").classList.remove("open"); $("vsb").classList.remove("open"); $("vres").innerHTML = ""; document.body.classList.remove("vover"); $("viewer").style.display = "none"; if (CUR && CUR.io) CUR.io.disconnect(); $("vpages").innerHTML = ""; CUR = null; };
  $("vprev").onclick = () => CUR && goPage(CUR.n - 1); $("vnext").onclick = () => CUR && goPage(CUR.n + 1);
  $("vbody").addEventListener("scroll", onVScroll, { passive: true }); $("vbody").addEventListener("touchstart", () => { if (CUR) CUR.align = 0; }, { passive: true });
  let rz = 0; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (CUR && CUR.pgs && $("viewer").style.display !== "none") buildPages(CUR.n); }, 400); });
  $("vpage").onchange = () => CUR && goPage(+$("vpage").value || 1);
  $("vzin").onclick = () => CUR && setZoom(Math.min((CUR.zoom || 1) * 1.25, 4));
  $("vzout").onclick = () => CUR && setZoom(Math.max((CUR.zoom || 1) / 1.25, 0.5));
  $("vsave").onclick = () => CUR && toggleSave(CUR.f, $("vsave"));
}
/* ノートが索引に入っている端末だけ、「ノート」の範囲タブと同期ボタンを出す（友達の端末には出さない） */
function updNoteUi(has) {
  const sel = $("src"), op = [...sel.options].find(o => o.value === SRC_NOTE);
  let ch = false; if (has && !op) { const o = document.createElement("option"); o.value = SRC_NOTE; o.textContent = "UpNote"; sel.appendChild(o); ch = true; }
  if (!has && op) { op.remove(); ch = true; }
  try { localStorage.setItem("hs_hasnote", has ? "1" : "0"); } catch (e) {}
  const sec = $("dnotesec"); if (sec) sec.style.display = has ? "" : "none"; if (ch) renderSeg();
}
function idleDo(fn, ms) { setTimeout(() => { if (window.requestIdleCallback) requestIdleCallback(fn, { timeout: 5000 }); else fn(); }, ms); }   /* 画面が落ち着いてから実行 */
function afterLoad() {
  NHTML = null;
  const c = {}; IX.files.forEach(f => { if (!f.dead) c[f.grp] = (c[f.grp] || 0) + 1; });
  $("info").textContent = "院内 " + (c[SRC_HOSP] || 0) + " ／ 雑誌 " + (c[GRP_RN] || 0) + " ／ 参考書 " + (c[SRC_BOOK] || 0) + (c[SRC_NOTE] ? " ／ UpNote " + c[SRC_NOTE] : "") + " ファイル・" + IX.N + "箇所"; try { localStorage.setItem("hs_info", $("info").textContent); } catch (e) {}
  if (FAV.some(x => !FIMG[x.rel])) drawFav(); updNoteUi(!!c[SRC_NOTE]); fillT1(); setStat(""); idleDo(() => syncFolders(false), 4000); idleDo(checkIdxSoon, 6000); idleDo(loadVocab, 2500); if (PENDQ) { PENDQ = false; run(); }
}
async function boot() {
  try { const t = localStorage.getItem("hs_info"); if (t) $("info").textContent = t; } catch (e) {}
  bind(); if (!matchMedia("(pointer:coarse)").matches) $("q").focus(); window.scrollTo(0, 0); await loadSaved(); if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {}); navigator.serviceWorker.addEventListener("message", e => { if (e.data !== "newver" || $("newver")) return; const b = document.createElement("div"); b.id = "newver"; b.textContent = "新しい版があります　タップで更新"; b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 8px);z-index:2000;background:#5046e5;color:#fff;padding:9px 16px;border-radius:20px;font-size:13px;box-shadow:0 4px 14px rgba(0,0,0,.25)"; b.onclick = () => location.reload(); document.body.appendChild(b); });
  const ar = handleAuthReturn(); let resume = null;
  try { resume = JSON.parse(sessionStorage.getItem("hs_resume") || "null"); sessionStorage.removeItem("hs_resume"); } catch (e) {}
  if (ar && ar !== "ok") { if (ar === "login_required" || ar === "interaction_required" || ar === "consent_required") { try { localStorage.removeItem("hs_tried"); } catch (e) {} setStat("Googleへのログインが必要です。「索引を更新」か「開く」を押してください。"); } else setStat("ログインに失敗しました: " + ar); }
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 80)));   /* 先に画面を描いてから、裏で読み込む */
  const T0 = performance.now(); let ok = false; try { ok = await loadIndex(); } catch (e) { setStat("索引の読み込みに失敗: " + e.message); }
  if (ok) { afterLoad(); try { console.log("索引の読み込み", Math.round(performance.now() - T0), "ms"); localStorage.setItem("hs_loadms", String(Math.round(performance.now() - T0))); } catch (e) {} }
  else if (!CFG.clientId) { setStat("初回設定: 右上の「設定」でClient IDなどを入れ、「索引を更新」を押してください"); }
  else if (ar === "ok") { try { if (await syncIndex() && await loadIndex()) afterLoad(); } catch (e) { setStat("取り込み失敗: " + e.message); } }
  else setStat("索引がありません。「索引を更新」を押してください。");
  if (resume && resume.q && IX) { $("q").value = resume.q; await run(); if (resume.open && ar === "ok") { const f = IX.files.find(x => x.rel === resume.open.rel && !x.dead); if (f) openFile(f, resume.open.page); } }
}
try { history.scrollRestoration = "manual"; } catch (e) {}
const top0 = () => { if (!document.body.classList.contains("vover") && window.scrollY !== 0) window.scrollTo(0, 0); };   /* 起動直後に画面が少し下へずれていると、状態バーの下で上端がぼやける */
[0, 150, 500, 1200, 2500].forEach(t => window.addEventListener("load", () => setTimeout(top0, t)));
window.addEventListener("pageshow", () => { [0, 200, 800].forEach(t => setTimeout(top0, t)); });
window.addEventListener("load", boot);
/* スワイプでメニュー: 画面の左端から右へ引くと開き、開いているメニューを左へ引くと閉じる */
(function () {
  let sx = 0, sy = 0, mode = "", done = false;
  const overlayOpen = () => ["viewer", "nview", "shelf", "fed", "settings"].some(i => { const e = document.getElementById(i); return e && e.style.display && e.style.display !== "none"; });
  document.addEventListener("touchstart", e => {
    if (e.touches.length !== 1) { mode = ""; return; } const t = e.touches[0]; sx = t.clientX; sy = t.clientY; done = false;
    const dr = document.getElementById("drawer").classList.contains("open");
    mode = dr ? "close" : (sx <= 32 && !overlayOpen() ? "open" : "");
  }, { passive: true });
  document.addEventListener("touchmove", e => {
    if (!mode || done) return; const t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    if (mode === "open" && dx > 0) { done = true; openDrawer(true); }
    else if (mode === "close" && dx < 0) { done = true; openDrawer(false); }
  }, { passive: true });
})();
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}   // 端末の保存データを、容量不足でも消されにくくする
/* 別のアプリから戻ったときに画面が拡大されたままになるのを防ぐ（iPadのホーム画面アプリの不具合対策）: 拡大率を固定し直す */
function resetZoom() { const m = document.getElementById("vpmeta"); if (!m) return; if (!(window.visualViewport && visualViewport.scale > 1.01)) return;       /* 拡大されていないときは何もしない（起動時の画面のちらつき防止） */ const c = m.content; m.content = "width=device-width,initial-scale=1,maximum-scale=1,minimum-scale=1,viewport-fit=cover"; setTimeout(() => { m.content = c; window.scrollTo(window.scrollX, window.scrollY); }, 120); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resetZoom(); });
window.addEventListener("pageshow", resetZoom);
new MutationObserver(() => document.body.classList.toggle("vopen", $("viewer").style.display === "flex")).observe($("viewer"), { attributes: true, attributeFilter: ["style"] });
window.__hs = { grams, bm25: (q) => bm25(q, new Uint8Array(IX.N).fill(1)), search: (q, f) => search(q, Object.assign({ src: "", top1: "", top2: "", ext: "", year: 0, prefNew: true }, f || {})), get IX() { return IX; }, loadIndex, syncIndex, CFG };
