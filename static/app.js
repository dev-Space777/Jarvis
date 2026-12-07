import { mountAddAssignmentForm, toBackendPayload } from "./components/AddAssignmentForm.js";
import { JarvisApiService, BackendError } from "./services/JarvisApiService.js";

/**
 * Shared script for every JARVIS page (index, view, edit, add).
 * Each page sets <body data-page="home|view|edit|add">.
 * The app is permanently dark-mode — no theme switching.
 *
 * Backend contract (Java, http://localhost:8080):
 *   GET    /api/assignments
 *   POST   /api/assignments            { subject, title, dueDate, difficultyLevel }
 *   PATCH  /api/assignments/{id}/complete
 *   DELETE /api/assignments/{id}
 *
 * Offline → silent fallback to 5 demo assignments in localStorage.
 */

const API_BASE_URL = "http://localhost:8080";
const api          = new JarvisApiService(API_BASE_URL);

const JAVA_SCORE_TO_UI_SCALE = 10;
const DEMO_KEY    = "jarvisDemoAssignments";
const CACHE_KEY   = "jarvisAssignmentsCache";
const THEME_KEY   = "jarvisTheme";
const PAGE        = document.body.dataset.page || "home";
const STATUSES    = ["Not Started", "In Progress", "Completed"];
const DIFFICULTIES = [
  ["1", "1 – Very Easy"], ["2", "2 – Easy"],    ["3", "3 – Moderate"],
  ["4", "4 – Hard"],      ["5", "5 – Challenging"],
];

const state = {
  assignments    : [],
  search         : "",
  subject        : "all",
  status         : "all",
  priority       : "all",
  sortKey        : "priority_score",
  sortDir        : "desc",
  expandedId     : null,
  editExpandedId : null,
  editSearch     : "",
  editStatus     : "all",
  demo           : false,
};

const page = { render() {} };
const $    = id => document.getElementById(id);
const els  = {};

/* ----------------------------------------------------------------
   SHARED CHROME: arc reactor symbol + slim navbar (no toggle)
   ---------------------------------------------------------------- */
function mountChrome() {
  const host = $("chrome");
  if (!host) return;
  host.innerHTML = `
    <svg width="0" height="0" style="position:absolute" aria-hidden="true">
      <symbol id="arcReactor" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="10.6" fill="none" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="12" cy="12" r="7.9"  fill="none" stroke="currentColor" stroke-width="2.6"
                stroke-dasharray="3.5 1.46" opacity=".85"/>
        <circle cx="12" cy="12" r="5.2"  fill="none" stroke="currentColor" stroke-width="1"/>
        <path d="M8.2 9.3h7.6L12 15.9Z"
              fill="currentColor" fill-opacity=".28"
              stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>
        <path d="M10.2 10.5h3.6L12 13.6Z" fill="currentColor"/>
      </symbol>
    </svg>
    <header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="index.html" aria-label="JARVIS home">
          <span class="brand-mark" aria-hidden="true">
            <svg width="24" height="24"><use href="#arcReactor"/></svg>
          </span>
          <span class="brand-name">JARVIS</span>
        </a>
        <button id="themeToggle" class="theme-toggle" type="button" aria-label="Switch to light mode" aria-pressed="false">
          <span class="theme-icon" aria-hidden="true">☀</span>
          <span class="theme-text">Light</span>
        </button>
      </div>
    </header>`;
  initTheme();
}

/* ----------------------------------------------------------------
   NORMALISING & DATE HELPERS
   ---------------------------------------------------------------- */
function normalizeItem(raw) {
  const rawScore =
    raw.priority_score   != null ? Number(raw.priority_score) :
    raw.priorityScore    != null ? Number(raw.priorityScore) * JAVA_SCORE_TO_UI_SCALE :
    raw["Priority Score"] != null ? Number(raw["Priority Score"]) : 5;
  const clampedScore = Number.isFinite(rawScore)
    ? Math.max(1, Math.min(10, Math.round(rawScore))) : 5;
  const rawDifficulty = Number(raw.difficulty_level ?? raw.difficultyLevel);
  const rawStatus = String(raw.status ?? raw.Status ?? "Not Started").trim().toLowerCase();
  const status =
    rawStatus === "completed"   ? "Completed"   :
    rawStatus === "in progress" ? "In Progress" : "Not Started";
  return {
    id              : String(raw.id ?? raw.ID ?? "").trim(),
    _jarvisId       : raw._jarvisId ?? null,
    subject         : String(raw.subject  ?? raw.Subject  ?? "").trim(),
    title           : String(raw.title    ?? raw.Title    ?? "").trim(),
    due_date        : String(raw.due_date ?? raw.dueDate  ?? raw["Due Date"] ?? "").trim(),
    difficulty_level: Number.isFinite(rawDifficulty) ? rawDifficulty : null,
    priority_score  : clampedScore,
    status,
  };
}

function toIsoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function getTodayIsoDate()   { return toIsoDate(new Date()); }
function isoDateFromToday(n) { const d = new Date(); d.setDate(d.getDate() + n); return toIsoDate(d); }

function diffDaysFromToday(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y,m,d]   = iso.split("-").map(Number);
  const [ty,tm,td] = getTodayIsoDate().split("-").map(Number);
  return Math.round((Date.UTC(y,m-1,d) - Date.UTC(ty,tm-1,td)) / 86400000);
}
function formatDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return iso || "—";
  const [y,m,d] = iso.split("-").map(Number);
  return new Date(y,m-1,d).toLocaleDateString(undefined,
    { day:"numeric", month:"short", year:"numeric" });
}

function isCompleted(item) { return item.status === "Completed"; }
function isOverdue(item)   {
  if (isCompleted(item)) return false;
  const delta = diffDaysFromToday(item.due_date);
  return delta !== null && delta < 0;
}
function getPriorityTier(score) {
  if (score >= 8) return { key:"high",   label:"High",   fillClass:"fill-high"   };
  if (score >= 5) return { key:"medium", label:"Medium", fillClass:"fill-medium" };
  return              { key:"low",   label:"Low",    fillClass:"fill-low"    };
}
function formatDaysLeft(item) {
  if (isCompleted(item))               return { text:"Completed",             cls:""               };
  const delta = diffDaysFromToday(item.due_date);
  if (delta === null)                  return { text:"—",                      cls:""               };
  if (delta <  0) return { text:`${Math.abs(delta)}d overdue`, cls:"is-overdue-text" };
  if (delta === 0) return { text:"Due today",                 cls:"is-soon-text"    };
  if (delta <= 2)  return { text:`${delta}d left`,            cls:"is-soon-text"    };
  return                 { text:`${delta}d left`,            cls:""               };
}
function statusClass(s) {
  return s === "Completed"  ? "status-completed" :
         s === "In Progress"? "status-progress"  : "status-pending";
}
function span(text, cls = "") {
  const s = document.createElement("span");
  if (cls) s.className = cls;
  s.textContent = text;
  return s;
}

/* ----------------------------------------------------------------
   TOASTS
   ---------------------------------------------------------------- */
function showToast(msg, isError = false, ms = 3000) {
  if (!els.toastContainer) return;
  const t = document.createElement("div");
  t.className = `toast${isError ? " toast-error" : ""}`;
  t.textContent = msg;
  els.toastContainer.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/* ----------------------------------------------------------------
   DEMO FALLBACK  (localStorage)
   ---------------------------------------------------------------- */
function demoPriority(due_date, difficulty_level) {
  const days     = diffDaysFromToday(due_date) ?? 30;
  const urgency  = Math.max(0, 30 - days) / 30;
  const diff     = Number(difficulty_level) / 5;
  return Math.max(1, Math.min(10, Math.round((0.7 * urgency + 0.3 * diff) * 10)));
}
function seedDemo() {
  return [
    { id:"ASG-001", subject:"Data Structures",     title:"Binary Tree Traversal Lab",    due_date:isoDateFromToday(2),  difficulty_level:3, status:"Not Started" },
    { id:"ASG-002", subject:"Operating Systems",   title:"Process Scheduling Simulator", due_date:isoDateFromToday(-3), difficulty_level:4, status:"In Progress" },
    { id:"ASG-003", subject:"Computer Networks",   title:"Subnetting Problem Set",       due_date:isoDateFromToday(12), difficulty_level:2, status:"Not Started" },
    { id:"ASG-004", subject:"Database Management", title:"ER Diagram & Normalization",   due_date:isoDateFromToday(25), difficulty_level:1, status:"Not Started" },
    { id:"ASG-005", subject:"Software Engineering",title:"Sprint Retrospective Report",  due_date:isoDateFromToday(-6), difficulty_level:3, status:"Completed"   },
  ];
}
function saveDemo(list) { try { localStorage.setItem(DEMO_KEY, JSON.stringify(list)); } catch(_) {} }
function loadDemo() {
  try {
    const r = localStorage.getItem(DEMO_KEY);
    if (r) { const p = JSON.parse(r); if (Array.isArray(p)) return p; }
  } catch(_) {}
  const s = seedDemo(); saveDemo(s); return s;
}
function demoToItem(rec) {
  return normalizeItem({ ...rec, priority_score: demoPriority(rec.due_date, rec.difficulty_level) });
}
function nextDemoId(list) {
  const max = list.reduce((a, r) => {
    const n = Number(String(r.id).replace(/\D/g, ""));
    return Number.isFinite(n) && n > a ? n : a;
  }, 0);
  return `ASG-${String(max + 1).padStart(3, "0")}`;
}

function isOfflineError(err) {
  return err instanceof BackendError && (err.code === "NETWORK_ERROR" || err.code === "TIMEOUT");
}
function errMsg(err)  { return err?.message || "Unknown error"; }
function ensureIdle() {
  if (api.loadingState.isLoading) {
    showToast("Please wait — another request is in progress.", true); return false;
  }
  return true;
}

async function withFallback(backendCall, demoCall) {
  if (!state.demo) {
    try { return await backendCall(); }
    catch (err) {
      if (!isOfflineError(err)) throw err;
      state.demo = true;
      console.info("[JARVIS] Backend unreachable — demo mode active.");
    }
  }
  return demoCall();
}

/* ----------------------------------------------------------------
   DATA ACTIONS
   ---------------------------------------------------------------- */
function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) { return null; }
}

function writeCache(list) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(list)); } catch (_) {}
}

function setAssignmentsFromArray(arr) {
  if (!Array.isArray(arr)) throw new Error("Expected an array.");
  state.assignments = arr.map(normalizeItem);
  writeCache(state.assignments);
  page.render();
}

async function fetchAssignments() {
  if (api.loadingState.isLoading) return;
  const cached = readCache();
  let cachedJson = null;
  if (cached && cached.length) {
    state.assignments = cached.map(normalizeItem);
    cachedJson = JSON.stringify(state.assignments);
    page.render();
  }

  try {
    const list = await withFallback(
      () => api.fetchAssignments(),
      () => loadDemo().map(demoToItem)
    );
    const fresh     = list.map(normalizeItem);
    const freshJson = JSON.stringify(fresh);
    if (freshJson !== cachedJson) {
      state.assignments = fresh;
      writeCache(fresh);
      page.render();
    }
  } catch (err) { showToast(`Failed to load: ${errMsg(err)}`, true); }
}

async function markAssignmentComplete(id) {
  if (!ensureIdle()) return;
  try {
    await withFallback(
      () => api.completeAssignment(id),
      () => saveDemo(loadDemo().map(r => r.id === id ? { ...r, status:"Completed" } : r))
    );
    state.assignments = state.assignments.map(a => a.id === id ? { ...a, status:"Completed" } : a);
    writeCache(state.assignments);
    page.render();
    launchConfetti();
    showToast(`Marked ${id} as Completed`);
  } catch (err) { showToast(`Could not complete ${id}: ${errMsg(err)}`, true); }
}

async function deleteAssignment(id) {
  if (!ensureIdle()) return;
  if (!window.confirm(`Delete assignment ${id}? This can't be undone.`)) return;
  try {
    await withFallback(
      () => api.deleteAssignment(id),
      () => saveDemo(loadDemo().filter(r => r.id !== id))
    );
    state.assignments = state.assignments.filter(a => a.id !== id);
    writeCache(state.assignments);
    if (state.expandedId     === id) state.expandedId     = null;
    if (state.editExpandedId === id) state.editExpandedId = null;
    page.render();
    showToast(`Deleted ${id}`);
  } catch (err) { showToast(`Could not delete ${id}: ${errMsg(err)}`, true); }
}

async function createAssignment(payload) {
  if (api.loadingState.isLoading) throw new Error("Please wait — another request is in progress.");
  let created;
  try {
    created = await withFallback(
      () => api.addAssignment(payload),
      () => {
        const list = loadDemo();
        const rec = {
          id: nextDemoId(list),
          subject         : payload.subject,
          title           : payload.title,
          due_date        : payload.dueDate,
          difficulty_level: payload.difficultyLevel,
          status          : "Not Started",
        };
        saveDemo([...list, rec]); return demoToItem(rec);
      }
    );
  } catch (err) { throw new Error(errMsg(err)); }
  if (created && !state.assignments.some(a => a.id === created.id)) {
    state.assignments.push(normalizeItem(created));
    writeCache(state.assignments);
    page.render();
  } else { await fetchAssignments(); }
  showToast(`Added ${created?.id ?? "assignment"}`);
}

async function saveAssignment(item, fields) {
  if (!ensureIdle()) return;
  const changed = Object.keys(fields).filter(k => String(fields[k]) !== String(item[k]));
  if (!changed.length) { showToast("No changes to save."); return; }
  try {
    const updated = await withFallback(
      async () => {
        const created = await api.addAssignment(toBackendPayload(fields));
        if (!created?.id) throw new Error("Backend didn't return the recreated assignment.");
        await api.deleteAssignment(item.id);
        let result = normalizeItem(created);
        if (isCompleted(item)) {
          await api.completeAssignment(result.id);
          result = { ...result, status:"Completed" };
        }
        return result;
      },
      () => {
        const list = loadDemo().map(r => r.id === item.id ? { ...r, ...fields } : r);
        saveDemo(list);
        return demoToItem(list.find(r => r.id === item.id));
      }
    );
    state.assignments = state.assignments.map(a => a.id === item.id ? updated : a);
    writeCache(state.assignments);
    state.editExpandedId = null;
    page.render();
    showToast(updated.id === item.id ? `Saved ${item.id}` : `Saved ${item.id} → ${updated.id}`);
  } catch (err) { showToast(`Could not save ${item.id}: ${errMsg(err)}`, true, 5000); }
}

/* ----------------------------------------------------------------
   BUSY UI
   ---------------------------------------------------------------- */
function applyLoadingUI({ isLoading }) {
  const busy = Boolean(isLoading);
  if (els.tableWrapper)     els.tableWrapper.setAttribute("aria-busy", String(busy));
  if (els.editTableWrapper) els.editTableWrapper.setAttribute("aria-busy", String(busy));
  document.querySelectorAll(".btn-complete, .btn-delete, .btn-save").forEach(b => {
    if (!b.classList.contains("is-done")) b.disabled = busy;
  });
  const fs = $("addFormSubmitBtn"), fr = $("addFormResetBtn");
  if (fs) fs.disabled = busy;
  if (fr) fr.disabled = busy;
}

/* ================================================================
   HOME PAGE
   ================================================================ */
function initHomePage() { /* chrome already mounted; no data needed */ }

/* ================================================================
   VIEW PAGE
   ================================================================ */
function populateSubjectOptions() {
  const prev = state.subject;
  const subjects = [...new Set(state.assignments.map(a => a.subject).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  els.subjectFilter.innerHTML = '<option value="all">All subjects</option>';
  subjects.forEach(s => {
    const o = document.createElement("option"); o.value = o.textContent = s;
    els.subjectFilter.appendChild(o);
  });
  state.subject = subjects.includes(prev) ? prev : "all";
  els.subjectFilter.value = state.subject;
}

function getFiltered() {
  const q = state.search.trim().toLowerCase();
  return state.assignments.filter(item => {
    if (q && !`${item.id} ${item.subject} ${item.title}`.toLowerCase().includes(q)) return false;
    if (state.subject !== "all" && item.subject !== state.subject) return false;
    if (state.status === "overdue" && !isOverdue(item))            return false;
    if (state.status === "active"  && isCompleted(item))           return false;
    if (!["all","overdue","active"].includes(state.status) && item.status !== state.status) return false;
    if (state.priority !== "all" && getPriorityTier(item.priority_score).key !== state.priority) return false;
    return true;
  }).sort((a, b) => {
    const dir = state.sortDir === "asc" ? 1 : -1;
    if (state.sortKey === "priority_score") return (a.priority_score - b.priority_score) * dir;
    return String(a[state.sortKey] ?? "").localeCompare(String(b[state.sortKey] ?? ""), undefined, { numeric:true }) * dir;
  });
}

function renderKpis() {
  const total     = state.assignments.length;
  const completed = state.assignments.filter(isCompleted).length;
  els.kpiTotal.textContent        = String(total);
  els.kpiOverdue.textContent      = String(state.assignments.filter(isOverdue).length);
  els.kpiHighPriority.textContent = String(state.assignments.filter(a => !isCompleted(a) && a.priority_score >= 8).length);
  els.kpiPending.textContent      = String(total - completed);
  els.kpiCompleted.textContent    = String(completed);
  document.querySelectorAll(".kpi-card").forEach(card => {
    const k  = card.dataset.quickFilter;
    const on = k === "all"       ? (state.status === "all" && state.priority === "all") :
               k === "overdue"   ?  state.status === "overdue" :
               k === "high"      ? (state.priority === "high" && state.status === "active") :
               k === "active"    ? (state.status === "active" && state.priority === "all") :
               k === "completed" ?  state.status === "Completed" : false;
    card.classList.toggle("active-filter", on);
  });
}

function renderSortInds() {
  document.querySelectorAll("th.sortable").forEach(th => {
    const ind = th.querySelector(".sort-ind"); if (!ind) return;
    ind.textContent = th.dataset.sort === state.sortKey
      ? (state.sortDir === "asc" ? "▲" : "▼") : "";
  });
}

function metaBlock(label, node) {
  const wrap = document.createElement("div"); wrap.className = "meta";
  const l    = document.createElement("span"); l.className = "meta-label"; l.textContent = label;
  node.classList.add("meta-value"); wrap.append(l, node); return wrap;
}

function buildViewRowPair(item) {
  const done = isCompleted(item), over = isOverdue(item);
  const tier = getPriorityTier(item.priority_score), open = state.expandedId === item.id;
  const busy = api.loadingState.isLoading;

  const tr = document.createElement("tr");
  tr.className = `item-row${done?" row-completed":over?" row-overdue":""}${open?" is-open":""}`;
  tr.tabIndex = 0; tr.setAttribute("role","button"); tr.setAttribute("aria-expanded", String(open));

  const subjectColor = getSubjectColor(item.subject);
  const subjectTag   = span(item.subject, "subject-tag");
  subjectTag.style.color = subjectColor;

  const tdS  = document.createElement("td");
  tdS.style.borderLeft = `4px solid ${subjectColor}`;
  tdS.append(span("▶","chev"), subjectTag);

  const tdT  = document.createElement("td"); tdT.appendChild(span(item.title,"title-text"));
  const tdD  = document.createElement("td"); tdD.appendChild(span(formatDate(item.due_date),"due-main"));
  if (!done) {
    const timeTag = getTimeRemainingTag(item.due_date);
    if (timeTag) tdD.appendChild(span(timeTag.text, `time-tag ${timeTag.cls}`));
  }
  const tdSt = document.createElement("td"); tdSt.appendChild(span(item.status,`status-pill ${statusClass(item.status)}`));
  tr.append(tdS, tdT, tdD, tdSt);

  /* detail drawer */
  const dtr = document.createElement("tr"); dtr.className = `detail-row${open?" open":""}`;
  const dtd = document.createElement("td"); dtd.colSpan = 4;
  const drawer  = document.createElement("div"); drawer.className  = "drawer";
  const inner   = document.createElement("div"); inner.className   = "drawer-inner";
  const content = document.createElement("div"); content.className = "drawer-content";

  const daysInfo = formatDaysLeft(item);
  const prioEl   = document.createElement("div"); prioEl.className = "prio-meter";
  const bar  = document.createElement("div"); bar.className  = "prio-bar";
  const fill = document.createElement("div"); fill.className = `prio-fill ${tier.fillClass}`;
  fill.style.width = `${item.priority_score * 10}%`;
  bar.appendChild(fill); prioEl.append(span(`${tier.label} · ${item.priority_score}/10`), bar);

  const acts  = document.createElement("div"); acts.className = "drawer-actions";
  const cBtn  = document.createElement("button"); cBtn.type = "button";
  cBtn.className = `btn btn-sm btn-complete${done?" is-done":""}`;
  cBtn.textContent = done ? "✓ Completed" : "Mark Complete"; cBtn.disabled = done || busy;
  cBtn.addEventListener("click", () => markAssignmentComplete(item.id));

  const dBtn = document.createElement("button"); dBtn.type = "button";
  dBtn.className = "btn btn-sm btn-delete"; dBtn.textContent = "Delete"; dBtn.disabled = busy;
  dBtn.addEventListener("click", () => deleteAssignment(item.id));
  acts.append(cBtn, dBtn);

  content.append(
    metaBlock("ID",         span(item.id, "id-badge")),
    metaBlock("Days left",  span(daysInfo.text, daysInfo.cls)),
    metaBlock("Priority",   prioEl),
    metaBlock("Difficulty", span(item.difficulty_level != null ? `${item.difficulty_level}/5` : "—")),
    acts
  );
  inner.appendChild(content); drawer.appendChild(inner); dtd.appendChild(drawer); dtr.appendChild(dtd);

  const toggle = () => {
    const nowOpen = state.expandedId !== item.id;
    els.tbody.querySelectorAll(".item-row.is-open").forEach(r => {
      r.classList.remove("is-open"); r.setAttribute("aria-expanded","false");
      r.nextElementSibling?.classList.remove("open");
    });
    state.expandedId = nowOpen ? item.id : null;
    tr.classList.toggle("is-open", nowOpen); tr.setAttribute("aria-expanded", String(nowOpen));
    dtr.classList.toggle("open", nowOpen);
  };
  tr.addEventListener("click", toggle);
  tr.addEventListener("keydown", e => { if (e.key==="Enter"||e.key===" ") { e.preventDefault(); toggle(); } });
  return [tr, dtr];
}

function renderViewTable() {
  const rows = getFiltered(); els.tbody.innerHTML = "";
  if (!rows.length) {
    els.tableWrapper.classList.add("hidden"); els.emptyState.classList.remove("hidden"); return;
  }
  els.tableWrapper.classList.remove("hidden"); els.emptyState.classList.add("hidden");
  const frag = document.createDocumentFragment();
  rows.forEach(item => frag.append(...buildViewRowPair(item)));
  els.tbody.appendChild(frag);
}

function resetViewFilters() {
  state.search = state.status = state.priority = "";
  state.subject = "all"; state.status = "all"; state.priority = "all"; state.search = "";
  els.searchInput.value = "";
  els.subjectFilter.value = "all"; els.statusFilter.value = "all"; els.priorityFilter.value = "all";
  page.render();
}

function initViewPage() {
  Object.assign(els, {
    tbody: $("assignmentsBody"), tableWrapper: $("tableWrapper"), emptyState: $("emptyState"),
    searchInput: $("searchInput"), subjectFilter: $("subjectFilter"),
    statusFilter: $("statusFilter"), priorityFilter: $("priorityFilter"),
    clearFiltersBtn: $("clearFiltersBtn"), emptyResetBtn: $("emptyResetBtn"),
    kpiTotal: $("kpiTotal"), kpiOverdue: $("kpiOverdue"), kpiHighPriority: $("kpiHighPriority"),
    kpiPending: $("kpiPending"), kpiCompleted: $("kpiCompleted"),
  });

  page.render = () => { renderProgressBar(); renderPriorityChart(); renderFocusWidget(); populateSubjectOptions(); renderKpis(); renderSortInds(); renderViewTable(); };

  els.searchInput.addEventListener("input",    e => { state.search   = e.target.value; renderViewTable(); });
  els.subjectFilter.addEventListener("change", e => { state.subject  = e.target.value; page.render(); });
  els.statusFilter.addEventListener("change",  e => { state.status   = e.target.value; page.render(); });
  els.priorityFilter.addEventListener("change",e => { state.priority = e.target.value; page.render(); });
  els.clearFiltersBtn.addEventListener("click", resetViewFilters);
  $("exportCsvBtn")?.addEventListener("click", exportAssignmentsCsv);
  els.emptyResetBtn.addEventListener("click",   resetViewFilters);

  document.querySelectorAll("th.sortable").forEach(th => {
    const sort = () => {
      if (state.sortKey === th.dataset.sort) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      else { state.sortKey = th.dataset.sort; state.sortDir = "asc"; }
      page.render();
    };
    th.addEventListener("click", sort);
    th.addEventListener("keydown", e => { if (e.key==="Enter"||e.key===" ") { e.preventDefault(); sort(); } });
  });

  document.querySelectorAll(".kpi-card").forEach(card => {
    card.addEventListener("click", () => {
      const f = card.dataset.quickFilter;
      state.search = ""; els.searchInput.value = "";
      state.subject = "all"; els.subjectFilter.value = "all";
      if      (f === "all")       { state.status = "all";       state.priority = "all";  }
      else if (f === "overdue")   { state.status = "overdue";   state.priority = "all";  }
      else if (f === "high")      { state.status = "active";    state.priority = "high"; }
      else if (f === "active")    { state.status = "active";    state.priority = "all";  }
      else if (f === "completed") { state.status = "Completed"; state.priority = "all";  }
      els.statusFilter.value = state.status; els.priorityFilter.value = state.priority;
      page.render();
    });
  });

  page.render(); fetchAssignments();
}

/* ================================================================
   EDIT PAGE — compact table with expandable edit rows
   ================================================================ */
function getEditFiltered() {
  const q = state.editSearch.trim().toLowerCase();
  return state.assignments.filter(item => {
    if (q && !`${item.id} ${item.subject} ${item.title}`.toLowerCase().includes(q)) return false;
    if (state.editStatus !== "all" && item.status !== state.editStatus) return false;
    return true;
  }).sort((a, b) => (a.due_date || "9999").localeCompare(b.due_date || "9999"));
}

function buildEditRowPair(item) {
  const done = isCompleted(item), over = isOverdue(item);
  const busy = api.loadingState.isLoading, open = state.editExpandedId === item.id;

  const tr = document.createElement("tr");
  tr.className = `item-row${done?" row-completed":over?" row-overdue":""}${open?" is-open":""}`;
  tr.tabIndex = 0; tr.setAttribute("role","button"); tr.setAttribute("aria-expanded", String(open));

  const subjectColor = getSubjectColor(item.subject);
  const subjectTag   = span(item.subject, "subject-tag");
  subjectTag.style.color = subjectColor;

  const tdS  = document.createElement("td");
  tdS.style.borderLeft = `4px solid ${subjectColor}`;
  tdS.append(span("▶","chev"), subjectTag);

  const tdT  = document.createElement("td"); tdT.appendChild(span(item.title,"title-text"));
  const tdD  = document.createElement("td"); tdD.appendChild(span(formatDate(item.due_date),"due-main"));
  if (!done) {
    const timeTag = getTimeRemainingTag(item.due_date);
    if (timeTag) tdD.appendChild(span(timeTag.text, `time-tag ${timeTag.cls}`));
  }
  const tdSt = document.createElement("td"); tdSt.appendChild(span(item.status,`status-pill ${statusClass(item.status)}`));
  tr.append(tdS, tdT, tdD, tdSt);

  /* edit drawer */
  const etr    = document.createElement("tr"); etr.className = `edit-drawer-row${open?" open":""}`;
  const etd    = document.createElement("td"); etd.colSpan = 4;
  const drawer = document.createElement("div"); drawer.className = "edit-drawer";
  const inner  = document.createElement("div"); inner.className  = "edit-drawer-inner";
  const content= document.createElement("div"); content.className= "edit-drawer-content";

  function field(label, el) {
    const wrap = document.createElement("label"); wrap.className = "field";
    wrap.append(span(label)); wrap.appendChild(el); return wrap;
  }

  const inpSubject = document.createElement("input"); inpSubject.type = "text"; inpSubject.value = item.subject;
  const inpTitle   = document.createElement("input"); inpTitle.type   = "text"; inpTitle.value   = item.title;
  const inpDue     = document.createElement("input"); inpDue.type     = "date"; inpDue.value     = item.due_date;

  const selDiff = document.createElement("select");
  selDiff.innerHTML = '<option value="">Select</option>' +
    DIFFICULTIES.map(([v,l]) => `<option value="${v}"${Number(v)===item.difficulty_level?" selected":""}>${l}</option>`).join("");

  const selStatus = document.createElement("select");
  selStatus.innerHTML = STATUSES.map(s =>
    `<option value="${s}"${s===item.status?" selected":""}>${s}</option>`).join("");

  content.append(
    field("Subject",    inpSubject),
    field("Title",      inpTitle),
    field("Due date",   inpDue),
    field("Difficulty", selDiff),
    field("Status",     selStatus)
  );

  /* footer */
  const foot   = document.createElement("div"); foot.className = "edit-drawer-foot";
  const errEl  = document.createElement("span"); errEl.className = "edit-error"; errEl.setAttribute("role","alert");
  const spacer = document.createElement("span"); spacer.className = "spacer";

  const delBtn = document.createElement("button"); delBtn.type = "button";
  delBtn.className = "btn btn-sm btn-delete"; delBtn.textContent = "Delete"; delBtn.disabled = busy;
  delBtn.addEventListener("click", () => deleteAssignment(item.id));

  const complBtn = document.createElement("button"); complBtn.type = "button";
  complBtn.className = `btn btn-sm btn-complete${done?" is-done":""}`;
  complBtn.textContent = done ? "✓ Completed" : "Mark Completed"; complBtn.disabled = done || busy;
  complBtn.addEventListener("click", () => markAssignmentComplete(item.id));

  const saveBtn = document.createElement("button"); saveBtn.type = "button";
  saveBtn.className = "btn btn-sm btn-primary btn-save"; saveBtn.textContent = "Save changes"; saveBtn.disabled = busy;
  saveBtn.addEventListener("click", async () => {
    const fields = {
      subject         : inpSubject.value.trim(),
      title           : inpTitle.value.trim(),
      due_date        : inpDue.value,
      difficulty_level: selDiff.value ? Number(selDiff.value) : null,
      status          : selStatus.value,
    };
    let problem = "";
    if (!fields.subject)                problem = "Subject is required.";
    else if (!fields.title)             problem = "Title is required.";
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.due_date)) problem = "Enter a valid due date.";
    else if (fields.due_date !== item.due_date && fields.due_date < getTodayIsoDate())
                                        problem = "Due date can't be moved to the past.";
    else if (fields.difficulty_level === null) problem = "Choose a difficulty (1–5).";
    errEl.textContent = problem; if (problem) return;

    const changed = Object.keys(fields).filter(k => String(fields[k]) !== String(item[k]));
    if (!changed.length) { showToast("No changes to save."); return; }

    if (changed.length === 1 && changed[0] === "status" && fields.status === "Completed") {
      await markAssignmentComplete(item.id); return;
    }
    await saveAssignment(item, fields);
  });

  foot.append(errEl, spacer, delBtn, complBtn, saveBtn);
  content.appendChild(foot);
  inner.appendChild(content); drawer.appendChild(inner); etd.appendChild(drawer); etr.appendChild(etd);

  const toggle = () => {
    const nowOpen = state.editExpandedId !== item.id;
    els.editBody.querySelectorAll(".item-row.is-open").forEach(r => {
      r.classList.remove("is-open"); r.setAttribute("aria-expanded","false");
      r.nextElementSibling?.classList.remove("open");
    });
    state.editExpandedId = nowOpen ? item.id : null;
    tr.classList.toggle("is-open", nowOpen); tr.setAttribute("aria-expanded", String(nowOpen));
    etr.classList.toggle("open", nowOpen);
  };
  tr.addEventListener("click", toggle);
  tr.addEventListener("keydown", e => { if (e.key==="Enter"||e.key===" ") { e.preventDefault(); toggle(); } });
  return [tr, etr];
}

function renderEditTable() {
  const rows = getEditFiltered(); els.editBody.innerHTML = "";
  els.editEmpty.classList.toggle("hidden", rows.length > 0);
  els.editCountLabel.textContent = rows.length ? `${rows.length} of ${state.assignments.length}` : "";
  if (!rows.length) return;
  const frag = document.createDocumentFragment();
  rows.forEach(item => frag.append(...buildEditRowPair(item)));
  els.editBody.appendChild(frag);
}

function initEditPage() {
  Object.assign(els, {
    editBody: $("editBody"), editTableWrapper: $("editTableWrapper"),
    editEmpty: $("editEmpty"), editCountLabel: $("editCountLabel"),
    editSearchInput: $("editSearchInput"), editStatusFilter: $("editStatusFilter"),
    editClearBtn: $("editClearBtn"),
  });

  page.render = renderEditTable;

  els.editSearchInput.addEventListener("input",    e => { state.editSearch = e.target.value;  renderEditTable(); });
  els.editStatusFilter.addEventListener("change",  e => { state.editStatus = e.target.value;  renderEditTable(); });
  els.editClearBtn.addEventListener("click", () => {
    state.editSearch = ""; state.editStatus = "all";
    els.editSearchInput.value = ""; els.editStatusFilter.value = "all";
    renderEditTable();
  });

  fetchAssignments();
}

/* ================================================================
   ADD PAGE
   ================================================================ */
function initAddPage() {
  const form = mountAddAssignmentForm($("addAssignmentMount"), {
    getTodayIsoDate,
    onCreate : createAssignment,
    onError  : msg => showToast(msg, true, 6000),
  });
  form.focus();
}

/* ================================================================
   PRESENTATION ENHANCEMENTS (Focus Widget, Time Tags, Subject Color, Confetti)
   ================================================================ */
const SUBJECT_PALETTE = [
  "#38bdf8", "#a78bfa", "#f472b6", "#34d399",
  "#fbbf24", "#fb7185", "#22d3ee", "#818cf8"
];

function getSubjectColor(subject) {
  const str = String(subject || "General");
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
  }
  return SUBJECT_PALETTE[Math.abs(hash) % SUBJECT_PALETTE.length];
}

function getTimeRemainingTag(dueDateStr) {
  if (!dueDateStr) return null;
  const dueMs = new Date(`${dueDateStr}T23:59:59`).getTime();
  if (Number.isNaN(dueMs)) return null;

  const diffMs    = dueMs - Date.now();
  const diffHours = Math.round(diffMs / 36e5);
  const diffDays  = Math.floor(diffMs / 864e5);

  if (diffMs < 0) {
    const absHours = Math.max(1, Math.abs(diffHours));
    const absDays  = Math.floor(Math.abs(diffMs) / 864e5);
    const label    = absDays >= 1
      ? `Overdue by ${absDays} day${absDays === 1 ? "" : "s"}`
      : `Overdue by ${absHours} hour${absHours === 1 ? "" : "s"}`;
    return { text: label, cls: "time-urgent" };
  }
  if (diffDays === 0) return { text: "Due today", cls: "time-urgent" };
  if (diffDays <= 3)  return { text: `Due in ${diffDays} day${diffDays === 1 ? "" : "s"}`, cls: "time-soon" };
  return { text: `Due in ${diffDays} days`, cls: "time-safe" };
}

function renderFocusWidget() {
  const host = $("focus-widget");
  if (!host) return;

  const pending = state.assignments
    .filter(a => !isCompleted(a))
    .sort((a, b) => (b.priority_score - a.priority_score) || String(a.due_date).localeCompare(String(b.due_date)));

  const top = pending[0];
  if (!top) {
    host.classList.add("hidden");
    host.innerHTML = "";
    return;
  }

  host.classList.remove("hidden");
  host.innerHTML = "";

  const left = document.createElement("div");
  left.className = "focus-widget-left";

  const eyebrow = span("Next Up · Highest Priority", "focus-eyebrow");
  const titleRow = document.createElement("div");
  titleRow.className = "focus-title-row";

  const subj = span(top.subject, "subject-tag");
  subj.style.color = getSubjectColor(top.subject);
  const title = document.createElement("h3");
  title.className = "focus-title";
  title.textContent = top.title;
  titleRow.append(subj, title);

  const meta = document.createElement("div");
  meta.className = "focus-meta";
  meta.append(span(`Priority: ${top.priority_score}/10`, "focus-score"));
  meta.append(span(`Due ${formatDate(top.due_date)}`));
  const timeTag = getTimeRemainingTag(top.due_date);
  if (timeTag) meta.append(span(timeTag.text, `time-tag ${timeTag.cls}`));

  left.append(eyebrow, titleRow, meta);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-sm btn-complete";
  btn.textContent = "✓ Mark Complete";
  btn.addEventListener("click", () => markAssignmentComplete(top.id));

  host.append(left, btn);
}

function launchConfetti() {
  const colors = ["#38bdf8", "#52dcff", "#6fc294", "#e3b653", "#f472b6", "#a78bfa"];
  for (let i = 0; i < 36; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    const angle = Math.random() * Math.PI * 2;
    const dist  = 90 + Math.random() * 200;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    piece.style.setProperty("--dy", `${Math.sin(angle) * dist - 60}px`);
    piece.style.setProperty("--rot", `${Math.round(Math.random() * 540 - 270)}deg`);
    document.body.appendChild(piece);
    setTimeout(() => piece.remove(), 1200);
  }
}

/* ================================================================
   POWER USER FEATURES (Shortcuts, CSV Export, Progress Bar)
   ================================================================ */
function renderProgressBar() {
  const fill  = $("progressFill");
  const label = $("progressPercent");
  const track = $("progressTrack");
  if (!fill || !label) return;

  const total     = state.assignments.length;
  const completed = state.assignments.filter(isCompleted).length;
  const pct       = total ? Math.round((completed / total) * 100) : 0;

  fill.style.width = `${pct}%`;
  label.textContent = `${pct}% (${completed}/${total})`;
  if (track) track.setAttribute("aria-valuenow", String(pct));
}

function exportAssignmentsCsv() {
  const rows = state.assignments;
  if (!rows.length) {
    showToast("No assignments to export.", true);
    return;
  }

  const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const headers = ["ID", "Subject", "Title", "Due Date", "Priority", "Status"];
  const lines = [
    headers.join(","),
    ...rows.map(a => [
      esc(a.id),
      esc(a.subject),
      esc(a.title),
      esc(a.due_date),
      esc(a.priority_score),
      esc(a.status),
    ].join(","))
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url  = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `jarvis-assignments-${getTodayIsoDate()}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${rows.length} assignment${rows.length === 1 ? "" : "s"} to CSV`);
}

function initKeyboardShortcuts() {
  document.addEventListener("keydown", e => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement?.isContentEditable;

    if (e.key === "/" && !isTyping) {
      const search = $("searchInput") || $("editSearchInput");
      if (search) {
        e.preventDefault();
        search.focus();
        search.select();
      }
      return;
    }

    if ((e.key === "n" || e.key === "N") && !isTyping && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (PAGE === "add") {
        document.querySelector("#addAssignmentMount input")?.focus();
      } else {
        window.location.href = "add.html";
      }
      return;
    }

    if (e.key === "Escape") {
      state.expandedId = null;
      state.editExpandedId = null;
      document.querySelectorAll(".item-row.is-open").forEach(r => {
        r.classList.remove("is-open");
        r.setAttribute("aria-expanded", "false");
      });
      document.querySelectorAll(".detail-row.open, .edit-detail-row.open").forEach(d => d.classList.remove("open"));
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    }
  });
}

/* ================================================================
   SHOWSTOPPER FEATURES (Canvas Donut Chart & Theme Toggle)
   ================================================================ */
function renderPriorityChart() {
  const canvas = $("priorityChart");
  if (!canvas || !canvas.getContext) return;

  const ctx = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const cHigh  = css.getPropertyValue("--prio-high").trim()     || "#f08a52";
  const cMed   = css.getPropertyValue("--prio-med").trim()      || "#e3b653";
  const cLow   = css.getPropertyValue("--prio-low").trim()      || "#7bb5c2";
  const cTrack = css.getPropertyValue("--surface-muted").trim() || "#23262a";
  const cText  = css.getPropertyValue("--text").trim()          || "#eeece7";
  const cMuted = css.getPropertyValue("--text-muted").trim()    || "#9fa3a8";

  const counts = { high: 0, medium: 0, low: 0 };
  state.assignments.forEach(a => { counts[getPriorityTier(a.priority_score).key]++; });
  const total = state.assignments.length;

  const size = 200;
  const cx = size / 2, cy = size / 2, r = 74, lineW = 24;
  ctx.clearRect(0, 0, size, size);

  if (!total) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = cTrack;
    ctx.lineWidth = lineW;
    ctx.stroke();
  } else {
    const slices = [
      { label: "High",   val: counts.high,   color: cHigh },
      { label: "Medium", val: counts.medium, color: cMed  },
      { label: "Low",    val: counts.low,    color: cLow  },
    ].filter(s => s.val > 0);

    let angle = -Math.PI / 2;
    const gap = slices.length > 1 ? 0.04 : 0;
    slices.forEach(s => {
      const span = (s.val / total) * (Math.PI * 2);
      ctx.beginPath();
      ctx.arc(cx, cy, r, angle + gap / 2, angle + span - gap / 2);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = lineW;
      ctx.lineCap = "round";
      ctx.stroke();
      angle += span;
    });
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = cText;
  ctx.font = "700 32px Inter, system-ui, sans-serif";
  ctx.fillText(String(total), cx, cy - 8);
  ctx.fillStyle = cMuted;
  ctx.font = "600 13px Inter, system-ui, sans-serif";
  ctx.fillText(total === 1 ? "Task" : "Tasks", cx, cy + 18);

  const legend = $("chartLegend");
  if (legend) {
    legend.innerHTML = [
      ["High",   counts.high,   cHigh],
      ["Medium", counts.medium, cMed],
      ["Low",    counts.low,    cLow],
    ].map(([name, val, color]) => `
      <div class="legend-item">
        <span><span class="legend-dot" style="background:${color}"></span>${name}</span>
        <span class="legend-val">${val}</span>
      </div>`).join("");
  }
}

function applyTheme(theme) {
  const isLight = theme === "light";
  document.documentElement.setAttribute("data-theme", isLight ? "light" : "dark");
  try { localStorage.setItem(THEME_KEY, isLight ? "light" : "dark"); } catch (_) {}

  const btn = $("themeToggle");
  if (btn) {
    btn.setAttribute("aria-pressed", String(isLight));
    btn.setAttribute("aria-label", isLight ? "Switch to dark mode" : "Switch to light mode");
    const icon = btn.querySelector(".theme-icon");
    const text = btn.querySelector(".theme-text");
    if (icon) icon.textContent = isLight ? "☾" : "☀";
    if (text) text.textContent = isLight ? "Dark" : "Light";
  }
  renderPriorityChart();
}

function initTheme() {
  let saved = "dark";
  try { saved = localStorage.getItem(THEME_KEY) || "dark"; } catch (_) {}
  applyTheme(saved);

  $("themeToggle")?.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "light" ? "dark" : "light");
  });
}

/* ================================================================
   BOOT
   ================================================================ */
mountChrome();
els.toastContainer = $("toastContainer");
initKeyboardShortcuts();

if      (PAGE === "home") initHomePage();
else if (PAGE === "view") initViewPage();
else if (PAGE === "edit") initEditPage();
else if (PAGE === "add")  initAddPage();

api.loadingState.subscribe(applyLoadingUI);
applyLoadingUI({ isLoading: false });

window.AssignmentTracker = { loadAssignments: setAssignmentsFromArray, refresh: fetchAssignments };
