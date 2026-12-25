import Chart from 'chart.js/auto';
import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import { AVATARS, getDefaultState } from './data/demo.js';
import { renderIcons } from './ui/icons.js';
import './styles/dashboard.css';

function handleAvatarError(img, initials, bgHex) {
  if (!img) return;
  img.onerror = null;
  const safeInit = (initials || 'SK').slice(0, 2).toUpperCase();
  const color = bgHex || '#4F46E5';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="${color}"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#FFFFFF" font-family="Inter,sans-serif" font-weight="700" font-size="28">${safeInit}</text></svg>`;
  img.src = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// =========================================================================
// 2. LOCALSTORAGE PERSISTENCE
// =========================================================================
const STORAGE_KEY = 'skillora_lms_state_v1';

    function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return getDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.courses) || !Array.isArray(parsed.assignments)) {
      return getDefaultState();
    }
    return parsed;
  } catch (e) {
    return getDefaultState();
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    // Ignore storage quota errors gracefully
  }
}

let state = loadState();

// UI Ephemeral State
let currentView = 'dashboard';
let sidebarCollapsed = false;
let calendarMonthIndex = 7; // August (zero-indexed)
let calendarYear = 2026;
let selectedDay = 5;
let chartInstances = {};
let dashboardChartRange = '7D';
let activityChartRange = '30D';
let activeCategoryFilter = 'All';
let activeMessageId = state.messages[0]?.id || null;

// Table states per view
const tableState = {
  dashAssign: { search: '', status: 'All', sortBy: 'title', sortDir: 'asc', page: 1, pageSize: 5, selected: new Set() },
  assignments: { search: '', status: 'All', course: 'All', sortBy: 'title', sortDir: 'asc', page: 1, pageSize: 5, selected: new Set() },
  courses: { search: '', status: 'All', category: 'All', sortBy: 'title', sortDir: 'asc', page: 1, pageSize: 6, viewMode: 'cards', selected: new Set() },
  activity: { search: '', category: 'All', sortBy: 'date', sortDir: 'desc', page: 1, pageSize: 5, selected: new Set() },
};

// =========================================================================
// 3. COMPUTED METRICS & CHART LIFECYCLE
// =========================================================================
function computeKPIs() {
  const inProgress = state.courses.filter(c => c.status === 'In Progress').length + (state.kpiBase?.extraInProgress || 0);
  const completed = state.courses.filter(c => c.status === 'Completed').length + (state.kpiBase?.extraCompleted || 0);
  const graded = state.assignments.filter(a => typeof a.score === 'number' && !isNaN(a.score));
  const avgScore = graded.length
    ? Math.round(graded.reduce((sum, a) => sum + a.score, 0) / graded.length)
    : 0;
  const totalHours = (state.kpiBase?.baseHours || 0) + state.courses.reduce((s, c) => s + (Number(c.hoursLogged) || 0), 0);
  return { inProgress, completed, avgScore, totalHours };
}

function formatHours(h) {
  if (h >= 1000) return (h / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(Math.round(h));
}

function destroyAllCharts() {
  Object.keys(chartInstances).forEach(key => {
    try {
      if (chartInstances[key]) chartInstances[key].destroy();
    } catch (e) {}
    delete chartInstances[key];
  });
}

function destroyChart(key) {
  if (chartInstances[key]) {
    try { chartInstances[key].destroy(); } catch (e) {}
    delete chartInstances[key];
  }
}

// Count-up animation for KPI numbers
function animateCountUp(el, targetValue, isCompactHours = false) {
  if (!el) return;
  const duration = 550;
  const startTime = performance.now();
  function step(now) {
    const progress = Math.min((now - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = Math.round(targetValue * eased);
    el.textContent = isCompactHours ? formatHours(current) : String(current);
    if (progress < 1) requestAnimationFrame(step);
    else el.textContent = isCompactHours ? formatHours(targetValue) : String(targetValue);
  }
  requestAnimationFrame(step);
}

// =========================================================================
// 4. NAVIGATION, SIDEBAR, DROPDOWNS & MODALS
// =========================================================================
function navigateTo(view) {
  currentView = view;
  closeMobileSidebar();
  closeAllDropdowns();
  destroyAllCharts();

  document.querySelectorAll('[data-nav]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-nav') === view);
  });

  const greetingEl = document.getElementById('topbarGreeting');
  const crumbEl = document.getElementById('topbarBreadcrumb');
  const titles = {
    dashboard: `Hi, ${state.user.name}! 👋`,
    activity: 'Learning Activity',
    courses: 'Courses',
    assignments: 'Assignments',
    messages: 'Messages',
    settings: 'Settings',
  };
  if (greetingEl) greetingEl.textContent = titles[view] || `Hi, ${state.user.name}! 👋`;
  if (crumbEl) {
    if (view === 'dashboard') {
      crumbEl.classList.add('hidden');
    } else {
      crumbEl.classList.remove('hidden');
      crumbEl.innerHTML = `<span class="cursor-pointer hover:text-indigo-600" onclick="skillora.navigateTo('dashboard')">Dashboard</span> <span>/</span> <span class="text-slate-600">${escapeHtml(titles[view])}</span>`;
    }
  }

  renderCurrentView();
  const mainEl = document.getElementById('mainContent');
  if (mainEl) mainEl.scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleSidebarCollapse() {
  sidebarCollapsed = !sidebarCollapsed;
  const sb = document.getElementById('sidebar');
  const icon = document.getElementById('collapseIcon');
  if (sb) sb.classList.toggle('sidebar-collapsed', sidebarCollapsed);
  if (icon) icon.style.transform = sidebarCollapsed ? 'rotate(180deg)' : 'rotate(0deg)';
}

function openMobileSidebar() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('mobileBackdrop');
  if (sb) sb.classList.remove('-translate-x-full');
  if (bd) bd.classList.remove('hidden');
}

function closeMobileSidebar() {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('mobileBackdrop');
  if (sb) sb.classList.add('-translate-x-full');
  if (bd) bd.classList.add('hidden');
}

function toggleDropdown(id) {
  const target = document.getElementById(id);
  if (!target) return;
  const isHidden = target.classList.contains('hidden');
  closeAllDropdowns();
  if (isHidden) {
    target.classList.remove('hidden');
    if (id === 'notifDropdown') renderNotifications();
  }
}

function closeAllDropdowns() {
  document.querySelectorAll('.dropdown-panel').forEach(el => el.classList.add('hidden'));
  const gsDrop = document.getElementById('globalSearchDropdown');
  if (gsDrop) gsDrop.classList.add('hidden');
}

function toggleGlobalSearch() {
  const wrap = document.getElementById('globalSearchWrap');
  const input = document.getElementById('globalSearchInput');
  if (!wrap || !input) return;
  const isOpen = wrap.classList.contains('w-52');
  if (isOpen) {
    wrap.classList.remove('w-52', 'lg:w-64', 'opacity-100', 'mr-1');
    wrap.classList.add('w-0', 'opacity-0');
    input.value = '';
    document.getElementById('globalSearchDropdown')?.classList.add('hidden');
  } else {
    wrap.classList.remove('hidden', 'w-0', 'opacity-0');
    wrap.classList.add('flex', 'w-52', 'lg:w-64', 'opacity-100', 'mr-1');
    setTimeout(() => input.focus(), 120);
  }
}

function handleGlobalSearch(q) {
  const drop = document.getElementById('globalSearchDropdown');
  const box = document.getElementById('globalSearchResults');
  if (!drop || !box) return;
  const query = q.trim().toLowerCase();
  if (!query) {
    drop.classList.add('hidden');
    return;
  }
  const courseMatches = state.courses.filter(c => c.title.toLowerCase().includes(query) || c.module.toLowerCase().includes(query));
  const assignMatches = state.assignments.filter(a => a.title.toLowerCase().includes(query) || a.course.toLowerCase().includes(query));
  const schedMatches = state.schedule.filter(s => s.title.toLowerCase().includes(query));

  let html = '';
  courseMatches.forEach(c => {
    html += `<button type="button" onclick="skillora.closeAllDropdowns(); skillora.openCourseDetail('${c.id}')" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 rounded-xl flex items-center justify-between gap-2">
      <div><p class="text-[13px] font-semibold text-slate-800">${escapeHtml(c.title)}</p><p class="text-[11px] text-slate-400">Kursus • ${escapeHtml(c.module)}</p></div>
      <span class="text-[11px] font-semibold text-indigo-600">${c.completedLessons}/${c.totalLessons}</span>
    </button>`;
  });
  assignMatches.forEach(a => {
    html += `<button type="button" onclick="skillora.closeAllDropdowns(); skillora.openAssignmentDetail('${a.id}')" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 rounded-xl flex items-center justify-between gap-2">
      <div><p class="text-[13px] font-semibold text-slate-800">${escapeHtml(a.title)}</p><p class="text-[11px] text-slate-400">Tugas • ${escapeHtml(a.dueDate)}</p></div>
      <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full ${a.status === 'Completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}">${escapeHtml(a.status)}</span>
    </button>`;
  });
  schedMatches.forEach(s => {
    html += `<button type="button" onclick="skillora.openScheduleSearchResult(${s.day})" class="w-full text-left px-3 py-2.5 hover:bg-slate-50 rounded-xl flex items-center justify-between gap-2">
      <div><p class="text-[13px] font-semibold text-slate-800">${escapeHtml(s.title)}</p><p class="text-[11px] text-slate-400">Jadwal • ${escapeHtml(s.timeRange)}</p></div>
      <span class="text-[11px] text-slate-400">Tgl ${s.day}</span>
    </button>`;
  });

  if (!html) {
    html = `<div class="p-4 text-center text-[13px] text-slate-400">Tidak ditemukan hasil untuk "${escapeHtml(q)}"</div>`;
  }
  box.innerHTML = html;
  drop.classList.remove('hidden');
}

function renderNotifications() {
  const list = document.getElementById('notifList');
  const dot = document.getElementById('notifDot');
  const badge = document.getElementById('notifCountBadge');
  const unreadCount = state.notifications.filter(n => !n.read).length;

  if (dot) dot.classList.toggle('hidden', unreadCount === 0);
  if (badge) {
    badge.textContent = unreadCount > 0 ? `${unreadCount} baru` : 'Semua dibaca';
    badge.className = unreadCount > 0
      ? 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-600'
      : 'text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500';
  }
  if (!list) return;

  const colorMap = {
    emerald: 'bg-emerald-50 text-emerald-600',
    indigo: 'bg-indigo-50 text-indigo-600',
    sky: 'bg-sky-50 text-sky-600',
    amber: 'bg-amber-50 text-amber-600',
  };
  list.innerHTML = state.notifications.map(n => `
    <div onclick="skillora.markNotificationRead('${n.id}')" class="px-4 py-3 flex items-start gap-3 cursor-pointer hover:bg-slate-50/90 transition-colors ${n.read ? 'opacity-65' : 'bg-indigo-50/20'}">
      <div class="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${colorMap[n.color] || colorMap.indigo}">
        <i data-lucide="${escapeHtml(n.icon)}" class="w-4 h-4"></i>
      </div>
      <div class="flex-1 min-w-0">
        <p class="text-[13px] ${n.read ? 'font-medium text-slate-600' : 'font-semibold text-slate-900'} leading-snug">${escapeHtml(n.title)}</p>
        <p class="text-[11px] text-slate-400 mt-1">${escapeHtml(n.time)}</p>
      </div>
      ${!n.read ? '<span class="w-2 h-2 rounded-full bg-indigo-600 mt-1.5 flex-shrink-0"></span>' : ''}
    </div>
  `).join('');
  renderIcons();
}

function markNotificationRead(id) {
  const item = state.notifications.find(n => n.id === id);
  if (item && !item.read) {
    item.read = true;
    saveState();
    renderNotifications();
  }
}

function markAllNotificationsRead() {
  state.notifications.forEach(n => n.read = true);
  saveState();
  renderNotifications();
  showToast('Semua notifikasi telah ditandai sudah dibaca.', 'success');
}

function updateHeaderAndBadges() {
  const avatarEl = document.getElementById('topbarAvatar');
  if (avatarEl) avatarEl.src = state.user.avatar || AVATARS.clara;
  const pName = document.getElementById('profileMenuName');
  const pEmail = document.getElementById('profileMenuEmail');
  if (pName) pName.textContent = state.user.fullName;
  if (pEmail) pEmail.textContent = state.user.email;

  const unreadMsgs = state.messages.filter(m => m.unread).length;
  const msgBadge = document.getElementById('sidebarMsgBadge');
  if (msgBadge) {
    msgBadge.textContent = String(unreadMsgs);
    msgBadge.classList.toggle('hidden', unreadMsgs === 0);
  }

  const unreadNotifs = state.notifications.filter(n => !n.read).length;
  const dot = document.getElementById('notifDot');
  if (dot) dot.classList.toggle('hidden', unreadNotifs === 0);
}

function openModal(title, bodyHtml) {
  const overlay = document.getElementById('modalOverlay');
  const titleEl = document.getElementById('modalTitle');
  const bodyEl = document.getElementById('modalBody');
  if (!overlay || !titleEl || !bodyEl) return;
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  overlay.classList.remove('hidden');
  overlay.classList.add('flex');
  renderIcons();
}

function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.classList.remove('flex');
}

function openDrawer(title, bodyHtml) {
  const overlay = document.getElementById('drawerOverlay');
  const titleEl = document.getElementById('drawerTitle');
  const bodyEl = document.getElementById('drawerBody');
  if (!overlay || !titleEl || !bodyEl) return;
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;
  overlay.classList.remove('hidden');
  overlay.classList.add('flex');
  renderIcons();
}

function closeDrawer() {
  const overlay = document.getElementById('drawerOverlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.classList.remove('flex');
}

function handleOverlayClick(e, id) {
  if (e.target && e.target.id === id) {
    if (id === 'modalOverlay') closeModal();
    if (id === 'drawerOverlay') closeDrawer();
  }
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const styles = {
    success: 'bg-slate-900 text-white border-emerald-500/30',
    error: 'bg-rose-600 text-white border-rose-400/30',
    info: 'bg-slate-900 text-white border-indigo-500/30',
  };
  const icons = {
    success: '<i data-lucide="check-circle-2" class="w-4 h-4 text-emerald-400 flex-shrink-0"></i>',
    error: '<i data-lucide="alert-circle" class="w-4 h-4 text-white flex-shrink-0"></i>',
    info: '<i data-lucide="info" class="w-4 h-4 text-indigo-400 flex-shrink-0"></i>',
  };
  const el = document.createElement('div');
  el.className = `pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-dropdown border text-[13px] font-medium animate-toast ${styles[type] || styles.info}`;
  el.innerHTML = `${icons[type] || icons.info}<span>${escapeHtml(message)}</span>`;
  container.appendChild(el);
  renderIcons();
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    el.style.transition = 'all 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

// Global Esc & outside click listener
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeModal();
    closeDrawer();
    closeAllDropdowns();
    closeMobileSidebar();
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.dropdown-panel') && !e.target.closest('#notifToggleBtn') && !e.target.closest('#profileToggleBtn') && !e.target.closest('#globalSearchToggle') && !e.target.closest('#globalSearchWrap') && !e.target.closest('#globalSearchDropdown')) {
    closeAllDropdowns();
  }
});

// =========================================================================
// 5. HELPER RENDERERS (COURSE CARD, CALENDAR, TIMELINE, STATUS PILLS)
// =========================================================================
const COURSE_THEMES = {
  indigo: {
    bg: 'bg-[#EEF2FF]',
    shape: '#E0E7FF',
    barTrack: 'bg-indigo-200/70',
    barFill: 'bg-indigo-600',
    badge: 'bg-indigo-950 text-white',
    iconColor: 'text-indigo-700',
  },
  sky: {
    bg: 'bg-[#E0F2FE]',
    shape: '#BAE6FD',
    barTrack: 'bg-sky-200/80',
    barFill: 'bg-sky-600',
    badge: 'bg-slate-900 text-white',
    iconColor: 'text-sky-700',
  },
  emerald: {
    bg: 'bg-[#ECFDF5]',
    shape: '#D1FAE5',
    barTrack: 'bg-emerald-200/80',
    barFill: 'bg-emerald-600',
    badge: 'bg-emerald-950 text-white',
    iconColor: 'text-emerald-700',
  },
  amber: {
    bg: 'bg-[#FEF3C7]',
    shape: '#FDE68A',
    barTrack: 'bg-amber-200/80',
    barFill: 'bg-amber-600',
    badge: 'bg-amber-950 text-white',
    iconColor: 'text-amber-700',
  },
};

function renderCourseCardHtml(course, idx = 0) {
  const th = COURSE_THEMES[course.theme] || COURSE_THEMES.indigo;
  const pct = course.totalLessons > 0 ? Math.min(100, Math.round((course.completedLessons / course.totalLessons) * 100)) : 0;
  const avatars = (course.avatars && course.avatars.length ? course.avatars : [AVATARS.reza, AVATARS.nadia, AVATARS.bima, AVATARS.sara]).slice(0, 4);

  return `
    <div onclick="skillora.openCourseDetail('${course.id}')" class="course-card relative overflow-hidden rounded-[20px] p-5 ${th.bg} cursor-pointer animate-stagger stagger-${(idx % 4) + 1} flex flex-col justify-between min-h-[214px]">
      <!-- Subtle Geometric Watermark Shape (1:1 Screenshot Detail) -->
      <div class="pointer-events-none absolute -top-6 -right-6 w-28 h-28 rounded-3xl rotate-12 opacity-65" style="background: ${th.shape};"></div>

      <div class="relative z-10">
        <div class="flex items-center justify-between mb-3.5">
          <div class="w-8 h-8 rounded-xl bg-white/75 backdrop-blur-xs flex items-center justify-center ${th.iconColor}">
            <i data-lucide="${escapeHtml(course.icon || 'book-open')}" class="w-[17px] h-[17px]"></i>
          </div>
          <div class="flex items-center gap-1" onclick="event.stopPropagation()">
            <button type="button" onclick="skillora.openCourseModal('${course.id}')" data-tooltip="Edit Kursus" class="has-tooltip p-1.5 rounded-lg text-slate-500/80 hover:text-slate-900 hover:bg-white/70 transition-colors" aria-label="Edit kursus">
              <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>

        <h3 class="text-[16px] font-bold text-slate-900 leading-snug">${escapeHtml(course.title)}</h3>
        <p class="mt-1 text-[12.5px] font-medium text-slate-500 flex items-center gap-1.5">
          <i data-lucide="play" class="w-3 h-3 fill-slate-400 text-slate-400"></i>
          <span>${escapeHtml(course.module)}</span>
        </p>
      </div>

      <div class="relative z-10 mt-5">
        <div class="flex items-center justify-between text-[12.5px] font-semibold text-slate-800 mb-2">
          <span>${course.completedLessons}/${course.totalLessons} lessons</span>
          <span class="text-[11px] font-bold text-slate-500">${pct}%</span>
        </div>
        <div class="w-full h-[4.5px] rounded-full ${th.barTrack} overflow-hidden">
          <div class="h-full rounded-full ${th.barFill} transition-all duration-500" style="width: ${pct}%;"></div>
        </div>

        <div class="mt-4 flex items-center justify-between">
          <div class="flex items-center -space-x-2">
            ${avatars.map((src, i) => `
              <img src="${src}" alt="Peserta ${i + 1}" onerror="skillora.handleAvatarError(this, 'P${i+1}', '#4F46E5')" class="w-7 h-7 rounded-full object-cover ring-2 ring-white" />
            `).join('')}
            <span class="w-7 h-7 rounded-full ${th.badge} ring-2 ring-white text-[10px] font-bold flex items-center justify-center">+${course.extraStudents}</span>
          </div>
          <button
            type="button"
            onclick="event.stopPropagation(); skillora.incrementCourseLesson('${course.id}')"
            data-tooltip="+1 Pelajaran Selesai"
            class="has-tooltip text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/80 hover:bg-white text-slate-700 hover:text-indigo-600 shadow-xs transition-colors"
          >+1</button>
        </div>
      </div>
    </div>
  `;
}

function renderMiniCalendarHtml() {
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const firstDay = new Date(calendarYear, calendarMonthIndex, 1).getDay(); // 0=Sun..6=Sat
  const mondayOffset = (firstDay + 6) % 7;
  const daysInMonth = new Date(calendarYear, calendarMonthIndex + 1, 0).getDate();
  const eventDays = new Set(state.schedule.map(s => Number(s.day)));

  let cells = '';
  for (let i = 0; i < mondayOffset; i++) {
    cells += `<div class="h-8"></div>`;
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const isSelected = d === selectedDay;
    const hasEvent = eventDays.has(d);
    cells += `
      <button
        type="button"
        onclick="skillora.selectCalendarDay(${d})"
        class="relative h-8 w-8 mx-auto rounded-full text-[12px] font-semibold flex items-center justify-center transition-all ${
          isSelected
            ? 'bg-indigo-600 text-white shadow-sm scale-105'
            : 'text-slate-700 hover:bg-indigo-50 hover:text-indigo-600'
        }"
      >
        ${d}
        ${hasEvent && !isSelected ? '<span class="absolute bottom-1 w-1 h-1 rounded-full bg-indigo-500"></span>' : ''}
      </button>
    `;
  }

  // Fill trailing muted next-month days to keep calendar height uniform like screenshot
  const totalCells = mondayOffset + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let t = 1; t <= trailing; t++) {
    cells += `<div class="h-8 w-8 mx-auto flex items-center justify-center text-[12px] text-slate-300 font-medium">${t}</div>`;
  }

  return `
    <div class="bg-[#F8FAFC] rounded-[20px] p-5 border border-slate-100/90">
      <div class="flex items-center justify-between mb-4">
        <button type="button" onclick="skillora.changeCalendarMonth(-1)" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-white transition-colors" aria-label="Bulan sebelumnya">
          <i data-lucide="chevron-left" class="w-4 h-4"></i>
        </button>
        <span class="text-[13.5px] font-bold text-slate-900">${monthNames[calendarMonthIndex]} ${calendarYear}</span>
        <button type="button" onclick="skillora.changeCalendarMonth(1)" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-white transition-colors" aria-label="Bulan berikutnya">
          <i data-lucide="chevron-right" class="w-4 h-4"></i>
        </button>
      </div>
      <div class="grid grid-cols-7 gap-y-1.5 text-center mb-2">
        ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => `<span class="text-[11px] font-medium text-slate-400">${day}</span>`).join('')}
      </div>
      <div class="grid grid-cols-7 gap-y-1 text-center">
        ${cells}
      </div>
    </div>
  `;
}

function renderScheduleTimelineHtml() {
  const dayEvents = state.schedule.filter(s => Number(s.day) === Number(selectedDay));
  const hours = ['9 AM', '10 AM', '11 AM', '12 PM', '1 PM', '2 PM', '3 PM'];
  const themeBg = {
    indigo: 'bg-[#EEF2FF] border-indigo-100/80 hover:border-indigo-300',
    sky: 'bg-[#E0F2FE] border-sky-100/80 hover:border-sky-300',
    emerald: 'bg-[#ECFDF5] border-emerald-100/80 hover:border-emerald-300',
    amber: 'bg-[#FEF3C7] border-amber-100/80 hover:border-amber-300',
  };

  const cardsHtml = dayEvents.length
    ? dayEvents.map(ev => {
        const isTall = (ev.durationHours || 1) >= 1.8;
        return `
          <div onclick="skillora.openScheduleDetail('${ev.id}')" class="rounded-2xl px-4 ${isTall ? 'py-5' : 'py-3.5'} border transition-all cursor-pointer flex items-center justify-between gap-2 ${themeBg[ev.theme] || themeBg.indigo}">
            <div class="min-w-0">
              <p class="text-[13.5px] font-bold text-slate-900 truncate">${escapeHtml(ev.title)}</p>
              <p class="text-[11.5px] font-medium text-slate-500 mt-0.5">${escapeHtml(ev.timeRange)}</p>
            </div>
            <button
              type="button"
              onclick="event.stopPropagation(); skillora.openScheduleModal('${ev.id}')"
              data-tooltip="Edit Jadwal"
              class="has-tooltip p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/70 flex-shrink-0"
              aria-label="Edit jadwal"
            >
              <i data-lucide="more-horizontal" class="w-4 h-4"></i>
            </button>
          </div>
        `;
      }).join('')
    : `
      <div class="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center">
        <p class="text-[13px] font-semibold text-slate-600">Belum ada sesi pada tanggal ${selectedDay}</p>
        <button type="button" onclick="skillora.openScheduleModal()" class="mt-2.5 text-[12px] font-bold text-indigo-600 hover:text-indigo-700">+ Tambah Jadwal</button>
      </div>
    `;

  return `
    <div class="flex gap-3.5 pt-1">
      <div class="w-11 flex-shrink-0 flex flex-col justify-between text-[11px] font-semibold text-slate-400 py-1 min-h-[245px]">
        ${hours.map(h => `<span>${h}</span>`).join('')}
      </div>
      <div class="flex-1 timeline-guide pl-3.5 flex flex-col gap-3 justify-start">
        ${cardsHtml}
      </div>
    </div>
  `;
}

function changeCalendarMonth(delta) {
  calendarMonthIndex += delta;
  if (calendarMonthIndex < 0) { calendarMonthIndex = 11; calendarYear--; }
  if (calendarMonthIndex > 11) { calendarMonthIndex = 0; calendarYear++; }
  renderCurrentView();
}

function selectCalendarDay(day) {
  selectedDay = day;
  renderCurrentView();
}

// =========================================================================
// 6. MAIN VIEW RENDERERS
// =========================================================================
function renderCurrentView() {
  updateHeaderAndBadges();
  const main = document.getElementById('mainContent');
  if (!main) return;

  if (currentView === 'dashboard') renderDashboardView(main);
  else if (currentView === 'activity') renderActivityView(main);
  else if (currentView === 'courses') renderCoursesView(main);
  else if (currentView === 'assignments') renderAssignmentsView(main);
  else if (currentView === 'messages') renderMessagesView(main);
  else if (currentView === 'settings') renderSettingsView(main);

  renderIcons();
}

// -------------------------------------------------------------------------
// VIEW 1: DASHBOARD (1:1 Screenshot Clone)
// -------------------------------------------------------------------------
function renderDashboardView(container) {
  const kpi = computeKPIs();
  const featuredCourses = state.courses.slice(0, 3);

  // Filter & sort dashboard assignments table
  const ts = tableState.dashAssign;
  let filtered = state.assignments.filter(a => {
    const matchSearch = !ts.search || a.title.toLowerCase().includes(ts.search.toLowerCase()) || a.course.toLowerCase().includes(ts.search.toLowerCase());
    const matchStatus = ts.status === 'All' || a.status === ts.status;
    return matchSearch && matchStatus;
  });
  filtered.sort((a, b) => {
    const va = ts.sortBy === 'score' ? (a.score ?? -1) : String(a[ts.sortBy] || '').toLowerCase();
    const vb = ts.sortBy === 'score' ? (b.score ?? -1) : String(b[ts.sortBy] || '').toLowerCase();
    if (va < vb) return ts.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return ts.sortDir === 'asc' ? 1 : -1;
    return 0;
  });
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ts.pageSize));
  if (ts.page > totalPages) ts.page = totalPages;
  const startIdx = (ts.page - 1) * ts.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + ts.pageSize);
  const selectedCount = ts.selected.size;

  container.innerHTML = `
    <div class="max-w-[1440px] mx-auto grid grid-cols-1 xl:grid-cols-12 gap-7 items-start">
      <!-- CENTER COLUMN (Overview + Courses + Assignments + Velocity Chart) -->
      <div class="xl:col-span-8 space-y-7 min-w-0">

        <!-- SECTION 1: OVERVIEW (Exact Single Unified Light Card with 4 Metrics) -->
        <section class="animate-stagger stagger-1">
          <div class="flex items-center justify-between mb-3.5">
            <h2 class="text-[18px] font-bold text-slate-900 tracking-tight">Overview</h2>
            <span class="text-[12px] font-medium text-slate-400">Ringkasan progres belajar Anda</span>
          </div>
          <div class="bg-[#F8FAFC] rounded-[20px] px-6 py-5 border border-slate-100/90 grid grid-cols-2 md:grid-cols-4 gap-5">
            <div class="space-y-1.5">
              <div class="w-8 h-8 rounded-xl bg-white border border-slate-100 flex items-center justify-center text-indigo-600 shadow-2xs">
                <i data-lucide="trending-up" class="w-4 h-4"></i>
              </div>
              <p id="kpiInProgress" class="text-[28px] font-extrabold text-slate-900 tracking-tight leading-none pt-1">${kpi.inProgress}</p>
              <p class="text-[12px] font-medium text-slate-500">Courses in Progress</p>
            </div>
            <div class="space-y-1.5">
              <div class="w-8 h-8 rounded-xl bg-white border border-slate-100 flex items-center justify-center text-emerald-600 shadow-2xs">
                <i data-lucide="badge-check" class="w-4 h-4"></i>
              </div>
              <p id="kpiCompleted" class="text-[28px] font-extrabold text-slate-900 tracking-tight leading-none pt-1">${kpi.completed}</p>
              <p class="text-[12px] font-medium text-slate-500">Courses Completed</p>
            </div>
            <div class="space-y-1.5">
              <div class="w-8 h-8 rounded-xl bg-white border border-slate-100 flex items-center justify-center text-amber-500 shadow-2xs">
                <i data-lucide="award" class="w-4 h-4"></i>
              </div>
              <p id="kpiAvgScore" class="text-[28px] font-extrabold text-slate-900 tracking-tight leading-none pt-1">${kpi.avgScore}</p>
              <p class="text-[12px] font-medium text-slate-500">Average test results</p>
            </div>
            <div class="space-y-1.5">
              <div class="w-8 h-8 rounded-xl bg-white border border-slate-100 flex items-center justify-center text-sky-600 shadow-2xs">
                <i data-lucide="clock" class="w-4 h-4"></i>
              </div>
              <p id="kpiHours" class="text-[28px] font-extrabold text-slate-900 tracking-tight leading-none pt-1">${formatHours(kpi.totalHours)}</p>
              <p class="text-[12px] font-medium text-slate-500">Hours in training</p>
            </div>
          </div>
        </section>

        <!-- SECTION 2: COURSES (3 Pastel Cards 1:1 Layout) -->
        <section class="animate-stagger stagger-2">
          <div class="flex items-center justify-between mb-3.5 gap-3">
            <h2 class="text-[18px] font-bold text-slate-900 tracking-tight">Courses</h2>
            <div class="flex items-center gap-2">
              <button type="button" onclick="skillora.openCourseModal()" class="text-[12.5px] font-semibold px-3 py-1.5 rounded-full bg-indigo-50 text-indigo-600 hover:bg-indigo-100 transition-colors flex items-center gap-1">
                <i data-lucide="plus" class="w-3.5 h-3.5"></i> Kursus
              </button>
              <button type="button" onclick="skillora.navigateTo('courses')" class="text-[12.5px] font-semibold text-slate-500 hover:text-indigo-600 transition-colors">Lihat semua</button>
            </div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
            ${featuredCourses.map((c, i) => renderCourseCardHtml(c, i)).join('')}
          </div>
        </section>

        <!-- SECTION 3: ASSIGNMENTS (Clean Screenshot List + Interactive Controls) -->
        <section class="animate-stagger stagger-3">
          <div class="flex flex-wrap items-center justify-between gap-3 mb-3.5">
            <h2 class="text-[18px] font-bold text-slate-900 tracking-tight">Assignments</h2>
            <div class="flex flex-wrap items-center gap-2">
              <div class="relative">
                <i data-lucide="search" class="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"></i>
                <input
                  type="text"
                  value="${escapeHtml(ts.search)}"
                  oninput="skillora.updateDashAssignFilter('search', this.value)"
                  placeholder="Cari tugas..."
                  class="pl-8 pr-3 py-1.5 text-[12.5px] bg-slate-50 border border-slate-200/80 rounded-full focus:outline-none focus:border-indigo-500 w-36 sm:w-44"
                />
              </div>
              <select onchange="skillora.updateDashAssignFilter('status', this.value)" class="px-3 py-1.5 text-[12.5px] font-medium bg-slate-50 border border-slate-200/80 rounded-full focus:outline-none focus:border-indigo-500 text-slate-600">
                <option value="All" ${ts.status === 'All' ? 'selected' : ''}>Semua Status</option>
                <option value="Upcoming" ${ts.status === 'Upcoming' ? 'selected' : ''}>Upcoming</option>
                <option value="Completed" ${ts.status === 'Completed' ? 'selected' : ''}>Completed</option>
              </select>
              <button type="button" onclick="skillora.openAssignmentModal()" class="text-[12.5px] font-semibold px-3.5 py-1.5 rounded-full bg-indigo-600 text-white hover:bg-indigo-700 transition-colors flex items-center gap-1 shadow-xs">
                <i data-lucide="plus" class="w-3.5 h-3.5"></i> Tambah
              </button>
            </div>
          </div>

          ${selectedCount > 0 ? `
            <div class="mb-3 px-4 py-2.5 rounded-xl bg-indigo-50 border border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <span class="font-semibold text-indigo-800">${selectedCount} tugas terpilih</span>
              <div class="flex items-center gap-2">
                <button type="button" onclick="skillora.bulkCompleteAssignments('dashAssign')" class="px-3 py-1 rounded-lg bg-white text-emerald-700 font-semibold border border-emerald-200 hover:bg-emerald-50">Tandai Selesai</button>
                <button type="button" onclick="skillora.bulkDeleteAssignments('dashAssign')" class="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700">Hapus Terpilih</button>
              </div>
            </div>
          ` : ''}

          <div class="bg-white rounded-[20px] border border-slate-100 overflow-x-auto">
            ${pageItems.length ? `
              <table class="w-full text-left border-collapse min-w-[540px]">
                <thead>
                  <tr class="border-b border-slate-100 text-[11.5px] font-semibold text-slate-400 uppercase tracking-wider">
                    <th class="py-3 pl-4 pr-2 w-9">
                      <input type="checkbox" class="custom-cb" ${pageItems.every(i => ts.selected.has(i.id)) && pageItems.length ? 'checked' : ''} onchange="skillora.toggleSelectAllAssignments('dashAssign', this.checked, ${JSON.stringify(pageItems.map(x => x.id)).replace(/"/g, '&quot;')})" aria-label="Pilih semua" />
                    </th>
                    <th class="py-3 px-2 cursor-pointer hover:text-indigo-600" onclick="skillora.sortTable('dashAssign', 'title')">
                      Tugas ${renderSortIcon('dashAssign', 'title')}
                    </th>
                    <th class="py-3 px-3 cursor-pointer hover:text-indigo-600" onclick="skillora.sortTable('dashAssign', 'score')">
                      Nilai ${renderSortIcon('dashAssign', 'score')}
                    </th>
                    <th class="py-3 px-3 text-right cursor-pointer hover:text-indigo-600" onclick="skillora.sortTable('dashAssign', 'status')">
                      Status ${renderSortIcon('dashAssign', 'status')}
                    </th>
                    <th class="py-3 pl-2 pr-4 text-right w-24">Aksi</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100/80">
                  ${pageItems.map(a => `
                    <tr class="group hover:bg-slate-50/80 transition-colors">
                      <td class="py-3.5 pl-4 pr-2">
                        <input type="checkbox" class="custom-cb" ${ts.selected.has(a.id) ? 'checked' : ''} onchange="skillora.toggleSelectAssignment('dashAssign', '${a.id}', this.checked)" aria-label="Pilih ${escapeHtml(a.title)}" />
                      </td>
                      <td class="py-3.5 px-2 cursor-pointer" onclick="skillora.openAssignmentDetail('${a.id}')">
                        <div class="flex items-center gap-3.5">
                          <div class="w-10 h-10 rounded-full bg-slate-900 text-white flex items-center justify-center flex-shrink-0 group-hover:bg-indigo-600 transition-colors">
                            <i data-lucide="${escapeHtml(a.icon || 'file-text')}" class="w-4 h-4"></i>
                          </div>
                          <div class="min-w-0">
                            <p class="text-[14px] font-bold text-slate-900 truncate">${escapeHtml(a.title)}</p>
                            <p class="text-[12px] text-slate-400 font-medium">${escapeHtml(a.dueDate)} • ${escapeHtml(a.course)}</p>
                          </div>
                        </div>
                      </td>
                      <td class="py-3.5 px-3">
                        <p class="text-[13.5px] font-bold text-slate-900">${a.score !== null ? `${a.score}/100` : '--/100'}</p>
                        <p class="text-[11.5px] text-slate-400 font-medium">${escapeHtml(a.gradeLabel)}</p>
                      </td>
                      <td class="py-3.5 px-3 text-right">
                        <button
                          type="button"
                          onclick="skillora.toggleAssignmentStatus('${a.id}')"
                          data-tooltip="Klik untuk ubah status"
                          class="has-tooltip inline-flex items-center px-3 py-1 rounded-lg text-[12px] font-semibold transition-all ${
                            a.status === 'Completed'
                              ? 'bg-[#DCFCE7] text-[#15803D] hover:bg-emerald-200'
                              : 'bg-[#FEE2E2] text-[#E11D48] hover:bg-rose-200'
                          }"
                        >${escapeHtml(a.status)}</button>
                      </td>
                      <td class="py-3.5 pl-2 pr-4 text-right">
                        <div class="inline-flex items-center gap-1">
                          <button type="button" onclick="skillora.openAssignmentDetail('${a.id}')" data-tooltip="Detail" class="has-tooltip p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50" aria-label="Lihat detail"><i data-lucide="eye" class="w-3.5 h-3.5"></i></button>
                          <button type="button" onclick="skillora.openAssignmentModal('${a.id}')" data-tooltip="Edit" class="has-tooltip p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100" aria-label="Edit tugas"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                          <button type="button" onclick="skillora.confirmDeleteAssignment('${a.id}')" data-tooltip="Hapus" class="has-tooltip p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label="Hapus tugas"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
              <div class="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500">
                <span>Menampilkan ${startIdx + 1}–${Math.min(startIdx + ts.pageSize, totalItems)} dari ${totalItems} tugas</span>
                <div class="flex items-center gap-1.5">
                  <button type="button" onclick="skillora.changeTablePage('dashAssign', -1)" ${ts.page <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 font-semibold">Prev</button>
                  <span class="px-2 font-bold text-slate-700">${ts.page}/${totalPages}</span>
                  <button type="button" onclick="skillora.changeTablePage('dashAssign', 1)" ${ts.page >= totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 font-semibold">Next</button>
                </div>
              </div>
            ` : `
              <div class="py-10 px-4 text-center">
                <div class="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3"><i data-lucide="inbox" class="w-5 h-5"></i></div>
                <p class="text-[14px] font-bold text-slate-800">Tidak ada tugas yang cocok</p>
                <p class="text-[12.5px] text-slate-400 mt-1">Coba ubah kata kunci pencarian atau reset filter status.</p>
                <button type="button" onclick="skillora.resetDashAssignFilter()" class="mt-3 px-4 py-1.5 rounded-full bg-indigo-50 text-indigo-600 text-[12.5px] font-bold hover:bg-indigo-100">Reset Filter</button>
              </div>
            `}
          </div>
        </section>

        <!-- SECTION 4: INTERACTIVE LEARNING VELOCITY CHART (Synced with CRUD) -->
        <section class="animate-stagger stagger-4 bg-[#F8FAFC] rounded-[20px] p-5 border border-slate-100/90">
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 class="text-[15.5px] font-bold text-slate-900">Learning Velocity & Skor Evaluasi</h3>
              <p class="text-[12px] text-slate-400">Klik legend untuk toggle seri • Klik titik grafik untuk detail</p>
            </div>
            <div class="inline-flex bg-white p-1 rounded-full border border-slate-200/80 text-[12px] font-semibold">
              ${['7D', '30D', '1Y'].map(r => `
                <button type="button" onclick="skillora.setDashboardChartRange('${r}')" class="px-3 py-1 rounded-full transition-all ${dashboardChartRange === r ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-500 hover:text-slate-900'}">${r}</button>
              `).join('')}
            </div>
          </div>
          <div class="relative h-56 w-full">
            <canvas id="dashboardVelocityChart"></canvas>
          </div>
        </section>
      </div>

      <!-- RIGHT COLUMN: SCHEDULE + CALENDAR + TIMELINE + GO PREMIUM (Exact 1:1 Clone) -->
      <aside class="xl:col-span-4 space-y-5 min-w-0 animate-stagger stagger-2">
        <div class="flex items-center justify-between">
          <h2 class="text-[18px] font-bold text-slate-900 tracking-tight">Schedule</h2>
          <button type="button" onclick="skillora.openScheduleModal()" class="text-[12px] font-semibold px-3 py-1.5 rounded-full bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-600 transition-colors flex items-center gap-1">
            <i data-lucide="plus" class="w-3.5 h-3.5"></i> Sesi
          </button>
        </div>

        ${renderMiniCalendarHtml()}

        ${renderScheduleTimelineHtml()}

        <!-- GO PREMIUM PROMO CARD (Exact 1:1 Screenshot Detail with 4-Point Sparkle) -->
        <div class="relative overflow-hidden bg-[#F8FAFC] rounded-[22px] p-6 border border-slate-100/90 mt-2">
          <!-- Decorative 4-Point Star Watermark -->
          <svg class="pointer-events-none absolute -right-3 -bottom-4 w-28 h-28 text-indigo-100" viewBox="0 0 100 100" fill="currentColor">
            <path d="M50 0 C53 35 65 47 100 50 C65 53 53 65 50 100 C47 65 35 53 0 50 C35 47 47 35 50 0 Z"/>
          </svg>
          <svg class="pointer-events-none absolute right-20 top-4 w-6 h-6 text-indigo-200/80" viewBox="0 0 100 100" fill="currentColor">
            <path d="M50 0 C53 35 65 47 100 50 C65 53 53 65 50 100 C47 65 35 53 0 50 C35 47 47 35 50 0 Z"/>
          </svg>
          <div class="relative z-10">
            <h3 class="text-[18px] font-extrabold text-slate-900 tracking-tight">Go premium</h3>
            <p class="text-[12.5px] text-slate-500 mt-1 max-w-[190px]">Akses penuh 120+ kursus, mentor 1-on-1 & sertifikat terverifikasi.</p>
            <button
              type="button"
              onclick="skillora.openPremiumModal()"
              class="mt-4 px-5 py-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-bold shadow-sm transition-all active:scale-95"
            >Get access</button>
          </div>
        </div>
      </aside>
    </div>
  `;

  // Animate KPIs on dashboard load
  animateCountUp(document.getElementById('kpiInProgress'), kpi.inProgress);
  animateCountUp(document.getElementById('kpiCompleted'), kpi.completed);
  animateCountUp(document.getElementById('kpiAvgScore'), kpi.avgScore);
  animateCountUp(document.getElementById('kpiHours'), kpi.totalHours, true);

  initDashboardChart();
}

function initDashboardChart() {
  const ctx = document.getElementById('dashboardVelocityChart');
  if (!ctx) return;
  destroyChart('dashboardVelocityChart');

  const kpi = computeKPIs();
  const rangeData = {
    '7D': {
      labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      hours: [2.4, 3.1, 2.8, 4.2, 3.6, 2.0, Math.max(1.5, Number((state.courses.length * 0.6).toFixed(1)))],
      scores: [88, 91, 90, 95, kpi.avgScore || 94, 93, kpi.avgScore || 96],
    },
    '30D': {
      labels: ['Minggu 1', 'Minggu 2', 'Minggu 3', 'Minggu 4'],
      hours: [14, 18.5, 16.2, Math.round(state.courses.reduce((s, c) => s + c.hoursLogged, 0) / 10)],
      scores: [86, 90, 93, kpi.avgScore || 96],
    },
    '1Y': {
      labels: ['Jan', 'Mar', 'May', 'Jul', 'Sep', 'Nov', 'Dec'],
      hours: [65, 82, 94, 110, 128, 145, Math.round(kpi.totalHours / 8)],
      scores: [82, 85, 88, 91, 93, 95, kpi.avgScore || 96],
    },
  };
  const d = rangeData[dashboardChartRange] || rangeData['7D'];
  const grad = ctx.getContext('2d').createLinearGradient(0, 0, 0, 220);
  grad.addColorStop(0, 'rgba(79, 70, 229, 0.22)');
  grad.addColorStop(1, 'rgba(79, 70, 229, 0.0)');

  chartInstances.dashboardVelocityChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: d.labels,
      datasets: [
        {
          label: 'Jam Belajar',
          data: d.hours,
          borderColor: '#4F46E5',
          backgroundColor: grad,
          fill: true,
          tension: 0.4,
          borderWidth: 2.5,
          pointRadius: 3.5,
          pointHoverRadius: 6,
          pointBackgroundColor: '#FFFFFF',
          pointBorderColor: '#4F46E5',
          pointBorderWidth: 2,
          yAxisID: 'y',
        },
        {
          label: 'Skor Rata-rata',
          data: d.scores,
          borderColor: '#0D9488',
          backgroundColor: 'transparent',
          fill: false,
          tension: 0.4,
          borderWidth: 2,
          borderDash: [5, 4],
          pointRadius: 3,
          pointHoverRadius: 6,
          pointBackgroundColor: '#FFFFFF',
          pointBorderColor: '#0D9488',
          pointBorderWidth: 2,
          yAxisID: 'y1',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      onClick: (_, elements) => {
        if (elements && elements.length > 0) {
          const idx = elements[0].index;
          showToast(`${d.labels[idx]}: ${d.hours[idx]} jam belajar • Skor rata-rata ${d.scores[idx]}/100`, 'info');
        }
      },
      plugins: {
        legend: {
          display: true,
          position: 'top',
          align: 'end',
          labels: { usePointStyle: true, boxWidth: 7, font: { family: 'Plus Jakarta Sans Variable', size: 11, weight: '600' }, color: '#64748B' },
        },
        tooltip: {
          backgroundColor: '#0F172A',
          titleFont: { family: 'Plus Jakarta Sans Variable', size: 12, weight: '700' },
          bodyFont: { family: 'Inter Variable', size: 12 },
          padding: 10,
          cornerRadius: 10,
          displayColors: true,
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#94A3B8', font: { size: 11, weight: '600' } } },
        y: { position: 'left', grid: { color: '#E2E8F0', drawBorder: false }, border: { dash: [4, 4] }, ticks: { color: '#94A3B8', font: { size: 11 } } },
        y1: { position: 'right', min: 70, max: 100, grid: { display: false }, ticks: { color: '#0D9488', font: { size: 11 } } },
      },
    },
  });
}

function setDashboardChartRange(r) {
  dashboardChartRange = r;
  renderCurrentView();
}

// -------------------------------------------------------------------------
// VIEW 2: ACTIVITY (Charts + Cross-Filtering + Interactive Log Table CRUD)
// -------------------------------------------------------------------------
function renderActivityView(container) {
  const ts = tableState.activity;
  let filtered = state.activities.filter(a => {
    const matchSearch = !ts.search || a.title.toLowerCase().includes(ts.search.toLowerCase()) || a.course.toLowerCase().includes(ts.search.toLowerCase());
    const matchCat = ts.category === 'All' || a.category === ts.category;
    return matchSearch && matchCat;
  });
  filtered.sort((a, b) => {
    const va = ts.sortBy === 'hours' || ts.sortBy === 'score' ? Number(a[ts.sortBy]) : String(a[ts.sortBy]).toLowerCase();
    const vb = ts.sortBy === 'hours' || ts.sortBy === 'score' ? Number(b[ts.sortBy]) : String(b[ts.sortBy]).toLowerCase();
    if (va < vb) return ts.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return ts.sortDir === 'asc' ? 1 : -1;
    return 0;
  });
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ts.pageSize));
  if (ts.page > totalPages) ts.page = totalPages;
  const startIdx = (ts.page - 1) * ts.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + ts.pageSize);
  const totalLoggedHours = state.activities.reduce((s, a) => s + Number(a.hours || 0), 0).toFixed(1);
  const avgActScore = state.activities.length ? Math.round(state.activities.reduce((s, a) => s + Number(a.score || 0), 0) / state.activities.length) : 0;

  container.innerHTML = `
    <div class="max-w-[1440px] mx-auto space-y-6 animate-stagger stagger-1">
      <!-- KPI Strip -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-[#F8FAFC] rounded-2xl p-5 border border-slate-100">
          <p class="text-[12px] font-semibold text-slate-400">Total Sesi Tercatat</p>
          <p class="text-[26px] font-extrabold text-slate-900 mt-1">${state.activities.length}</p>
        </div>
        <div class="bg-[#EEF2FF] rounded-2xl p-5 border border-indigo-100/70">
          <p class="text-[12px] font-semibold text-indigo-600">Total Jam Minggu Ini</p>
          <p class="text-[26px] font-extrabold text-indigo-950 mt-1">${totalLoggedHours} jam</p>
        </div>
        <div class="bg-[#ECFDF5] rounded-2xl p-5 border border-emerald-100/70">
          <p class="text-[12px] font-semibold text-emerald-700">Rata-rata Skor Sesi</p>
          <p class="text-[26px] font-extrabold text-emerald-950 mt-1">${avgActScore}/100</p>
        </div>
        <div class="bg-[#E0F2FE] rounded-2xl p-5 border border-sky-100/70">
          <p class="text-[12px] font-semibold text-sky-700">Target Mingguan</p>
          <p class="text-[26px] font-extrabold text-sky-950 mt-1">${Math.min(100, Math.round((Number(totalLoggedHours) / (state.user.weeklyGoalHours || 18)) * 100))}%</p>
        </div>
      </div>

      <!-- Dual Charts Grid -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div class="lg:col-span-8 bg-[#F8FAFC] rounded-[20px] p-5 border border-slate-100">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 class="text-[16px] font-bold text-slate-900">Tren Durasi Belajar</h3>
              <p class="text-[12px] text-slate-400">Sinkron otomatis dengan log aktivitas belajar</p>
            </div>
            <div class="inline-flex bg-white p-1 rounded-full border border-slate-200 text-[12px] font-semibold">
              ${['7D', '30D', '1Y'].map(r => `
                <button type="button" onclick="skillora.setActivityChartRange('${r}')" class="px-3 py-1 rounded-full ${activityChartRange === r ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:text-slate-900'}">${r}</button>
              `).join('')}
            </div>
          </div>
          <div class="relative h-64 w-full"><canvas id="activityBarChart"></canvas></div>
        </div>
        <div class="lg:col-span-4 bg-[#F8FAFC] rounded-[20px] p-5 border border-slate-100">
          <h3 class="text-[16px] font-bold text-slate-900">Distribusi Kategori</h3>
          <p class="text-[12px] text-slate-400 mb-4">Klik segmen untuk filter tabel di bawah</p>
          <div class="relative h-64 w-full"><canvas id="activityDonutChart"></canvas></div>
        </div>
      </div>

      <!-- Interactive Activity Log Table -->
      <div class="bg-white rounded-[20px] border border-slate-100 overflow-hidden">
        <div class="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <h3 class="text-[16px] font-bold text-slate-900">Log Aktivitas Belajar</h3>
            ${ts.category !== 'All' ? `<span class="text-[11.5px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-600 flex items-center gap-1">${escapeHtml(ts.category)} <button type="button" onclick="skillora.tableState.activity.category='All'; skillora.renderCurrentView()" class="hover:text-rose-600">&times;</button></span>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input type="text" value="${escapeHtml(ts.search)}" oninput="skillora.tableState.activity.search=this.value; skillora.tableState.activity.page=1; skillora.renderCurrentView()" placeholder="Cari aktivitas..." class="px-3.5 py-1.5 text-[12.5px] bg-slate-50 border border-slate-200 rounded-full focus:outline-none focus:border-indigo-500" />
            <select onchange="skillora.tableState.activity.category=this.value; skillora.tableState.activity.page=1; skillora.renderCurrentView()" class="px-3 py-1.5 text-[12.5px] bg-slate-50 border border-slate-200 rounded-full text-slate-600">
              <option value="All" ${ts.category === 'All' ? 'selected' : ''}>Semua Kategori</option>
              <option value="Interface Design" ${ts.category === 'Interface Design' ? 'selected' : ''}>Interface Design</option>
              <option value="UX Strategy" ${ts.category === 'UX Strategy' ? 'selected' : ''}>UX Strategy</option>
              <option value="Data & AI" ${ts.category === 'Data & AI' ? 'selected' : ''}>Data & AI</option>
              <option value="Interaction" ${ts.category === 'Interaction' ? 'selected' : ''}>Interaction</option>
            </select>
            <button type="button" onclick="skillora.openActivityModal()" class="px-3.5 py-1.5 rounded-full bg-indigo-600 text-white text-[12.5px] font-semibold hover:bg-indigo-700 flex items-center gap-1">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i> Catat Sesi
            </button>
          </div>
        </div>

        ${ts.selected.size > 0 ? `
          <div class="px-5 py-2.5 bg-indigo-50 border-b border-indigo-100 flex items-center justify-between text-[12.5px]">
            <span class="font-semibold text-indigo-800">${ts.selected.size} log terpilih</span>
            <button type="button" onclick="skillora.bulkDeleteActivities()" class="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700">Hapus Terpilih</button>
          </div>
        ` : ''}

        <div class="overflow-x-auto">
          ${pageItems.length ? `
            <table class="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr class="border-b border-slate-100 text-[11.5px] font-semibold text-slate-400 uppercase">
                  <th class="py-3 pl-5 pr-2 w-9"><input type="checkbox" class="custom-cb" ${pageItems.every(i => ts.selected.has(i.id)) ? 'checked' : ''} onchange="skillora.toggleSelectAllGeneric('activity', this.checked, ${JSON.stringify(pageItems.map(x => x.id)).replace(/"/g, '&quot;')})" /></th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('activity', 'date')">Tanggal ${renderSortIcon('activity', 'date')}</th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('activity', 'title')">Aktivitas ${renderSortIcon('activity', 'title')}</th>
                  <th class="py-3 px-3">Kategori</th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('activity', 'hours')">Durasi ${renderSortIcon('activity', 'hours')}</th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('activity', 'score')">Skor ${renderSortIcon('activity', 'score')}</th>
                  <th class="py-3 pr-5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${pageItems.map(a => `
                  <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="py-3.5 pl-5 pr-2"><input type="checkbox" class="custom-cb" ${ts.selected.has(a.id) ? 'checked' : ''} onchange="skillora.toggleSelectGeneric('activity', '${a.id}', this.checked)" /></td>
                    <td class="py-3.5 px-3 text-[13px] font-medium text-slate-500">${escapeHtml(a.date)}</td>
                    <td class="py-3.5 px-3">
                      <p class="text-[13.5px] font-bold text-slate-900">${escapeHtml(a.title)}</p>
                      <p class="text-[11.5px] text-slate-400">${escapeHtml(a.course)}</p>
                    </td>
                    <td class="py-3.5 px-3"><span class="text-[12px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700">${escapeHtml(a.category)}</span></td>
                    <td class="py-3.5 px-3 text-[13px] font-bold text-slate-800">${a.hours} jam</td>
                    <td class="py-3.5 px-3 text-[13px] font-bold text-indigo-600">${a.score}/100</td>
                    <td class="py-3.5 pr-5 text-right">
                      <button type="button" onclick="skillora.openActivityModal('${a.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                      <button type="button" onclick="skillora.deleteActivity('${a.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
            <div class="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-[12px] text-slate-500">
              <span>Menampilkan ${startIdx + 1}–${Math.min(startIdx + ts.pageSize, totalItems)} dari ${totalItems} sesi</span>
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="skillora.changeTablePage('activity', -1)" ${ts.page <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 font-semibold">Prev</button>
                <span class="px-2 font-bold text-slate-700">${ts.page}/${totalPages}</span>
                <button type="button" onclick="skillora.changeTablePage('activity', 1)" ${ts.page >= totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 font-semibold">Next</button>
              </div>
            </div>
          ` : `
            <div class="py-10 text-center">
              <p class="text-[14px] font-bold text-slate-700">Tidak ada log aktivitas ditemukan</p>
              <button type="button" onclick="skillora.tableState.activity.search=''; skillora.tableState.activity.category='All'; skillora.renderCurrentView()" class="mt-2.5 px-4 py-1.5 rounded-full bg-indigo-50 text-indigo-600 text-[12.5px] font-bold">Reset Filter</button>
            </div>
          `}
        </div>
      </div>
    </div>
  `;

  initActivityCharts();
}

function initActivityCharts() {
  const barCtx = document.getElementById('activityBarChart');
  const donutCtx = document.getElementById('activityDonutChart');
  if (barCtx) {
    destroyChart('activityBarChart');
    const labels = state.activities.map(a => a.date.split(' ').slice(0, 2).join(' ')).reverse();
    const vals = state.activities.map(a => Number(a.hours || 0)).reverse();
    chartInstances.activityBarChart = new Chart(barCtx, {
      type: 'bar',
      data: {
        labels: labels.length ? labels : ['Hari Ini'],
        datasets: [{
          label: 'Jam Belajar',
          data: vals.length ? vals : [0],
          backgroundColor: '#4F46E5',
          hoverBackgroundColor: '#4338CA',
          borderRadius: 10,
          maxBarThickness: 36,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: '#0F172A', padding: 10, cornerRadius: 10 },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#64748B', font: { size: 11, weight: '600' } } },
          y: { grid: { color: '#E2E8F0' }, ticks: { color: '#94A3B8', font: { size: 11 } } },
        },
      },
    });
  }
  if (donutCtx) {
    destroyChart('activityDonutChart');
    const catMap = {};
    state.activities.forEach(a => {
      catMap[a.category] = (catMap[a.category] || 0) + Number(a.hours || 0);
    });
    const catLabels = Object.keys(catMap);
    const catVals = Object.values(catMap);
    chartInstances.activityDonutChart = new Chart(donutCtx, {
      type: 'doughnut',
      data: {
        labels: catLabels,
        datasets: [{
          data: catVals,
          backgroundColor: ['#4F46E5', '#0284C7', '#059669', '#F59E0B'],
          borderWidth: 0,
          hoverOffset: 8,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '66%',
        onClick: (_, elements) => {
          if (elements && elements.length > 0) {
            const picked = catLabels[elements[0].index];
            tableState.activity.category = tableState.activity.category === picked ? 'All' : picked;
            tableState.activity.page = 1;
            renderCurrentView();
          }
        },
        plugins: {
          legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, font: { size: 11, weight: '600' }, color: '#475569' } },
          tooltip: { backgroundColor: '#0F172A', padding: 10, cornerRadius: 10 },
        },
      },
    });
  }
}

// -------------------------------------------------------------------------
// VIEW 3: COURSES (Cards + Full Table CRUD + Progress Chart)
// -------------------------------------------------------------------------
function renderCoursesView(container) {
  const ts = tableState.courses;
  let filtered = state.courses.filter(c => {
    const ms = !ts.search || c.title.toLowerCase().includes(ts.search.toLowerCase()) || c.module.toLowerCase().includes(ts.search.toLowerCase()) || c.instructor.toLowerCase().includes(ts.search.toLowerCase());
    const mst = ts.status === 'All' || c.status === ts.status;
    const mcat = ts.category === 'All' || c.category === ts.category;
    return ms && mst && mcat;
  });
  filtered.sort((a, b) => {
    const va = ts.sortBy === 'progress' ? (a.completedLessons / a.totalLessons) : String(a[ts.sortBy]).toLowerCase();
    const vb = ts.sortBy === 'progress' ? (b.completedLessons / b.totalLessons) : String(b[ts.sortBy]).toLowerCase();
    if (va < vb) return ts.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return ts.sortDir === 'asc' ? 1 : -1;
    return 0;
  });
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ts.pageSize));
  if (ts.page > totalPages) ts.page = totalPages;
  const startIdx = (ts.page - 1) * ts.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + ts.pageSize);

  container.innerHTML = `
    <div class="max-w-[1440px] mx-auto space-y-6 animate-stagger stagger-1">
      <!-- Controls Bar -->
      <div class="flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC] p-4 rounded-2xl border border-slate-100">
        <div class="flex flex-wrap items-center gap-2">
          <input type="text" value="${escapeHtml(ts.search)}" oninput="skillora.tableState.courses.search=this.value; skillora.tableState.courses.page=1; skillora.renderCurrentView()" placeholder="Cari kursus atau mentor..." class="px-3.5 py-2 text-[13px] bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-indigo-500 w-52" />
          <select onchange="skillora.tableState.courses.status=this.value; skillora.tableState.courses.page=1; skillora.renderCurrentView()" class="px-3 py-2 text-[13px] bg-white border border-slate-200 rounded-xl text-slate-600">
            <option value="All" ${ts.status === 'All' ? 'selected' : ''}>Semua Status</option>
            <option value="In Progress" ${ts.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
            <option value="Completed" ${ts.status === 'Completed' ? 'selected' : ''}>Completed</option>
          </select>
          <select onchange="skillora.tableState.courses.category=this.value; skillora.tableState.courses.page=1; skillora.renderCurrentView()" class="px-3 py-2 text-[13px] bg-white border border-slate-200 rounded-xl text-slate-600">
            <option value="All" ${ts.category === 'All' ? 'selected' : ''}>Semua Kategori</option>
            <option value="Data & AI" ${ts.category === 'Data & AI' ? 'selected' : ''}>Data & AI</option>
            <option value="UX Strategy" ${ts.category === 'UX Strategy' ? 'selected' : ''}>UX Strategy</option>
            <option value="Interface Design" ${ts.category === 'Interface Design' ? 'selected' : ''}>Interface Design</option>
            <option value="Interaction" ${ts.category === 'Interaction' ? 'selected' : ''}>Interaction</option>
          </select>
        </div>
        <div class="flex items-center gap-2">
          <div class="inline-flex bg-white p-1 rounded-xl border border-slate-200">
            <button type="button" onclick="skillora.tableState.courses.viewMode='cards'; skillora.renderCurrentView()" class="p-1.5 rounded-lg ${ts.viewMode === 'cards' ? 'bg-indigo-600 text-white' : 'text-slate-500'}" aria-label="Tampilan kartu"><i data-lucide="layout-grid" class="w-4 h-4"></i></button>
            <button type="button" onclick="skillora.tableState.courses.viewMode='table'; skillora.renderCurrentView()" class="p-1.5 rounded-lg ${ts.viewMode === 'table' ? 'bg-indigo-600 text-white' : 'text-slate-500'}" aria-label="Tampilan tabel"><i data-lucide="list" class="w-4 h-4"></i></button>
          </div>
          <button type="button" onclick="skillora.openCourseModal()" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700 flex items-center gap-1.5 shadow-xs">
            <i data-lucide="plus" class="w-4 h-4"></i> Tambah Kursus
          </button>
        </div>
      </div>

      <!-- Courses Content -->
      ${pageItems.length ? (
        ts.viewMode === 'cards' ? `
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            ${pageItems.map((c, i) => renderCourseCardHtml(c, i)).join('')}
          </div>
        ` : `
          <div class="bg-white rounded-[20px] border border-slate-100 overflow-hidden">
            ${ts.selected.size > 0 ? `
              <div class="px-5 py-2.5 bg-indigo-50 border-b border-indigo-100 flex items-center justify-between text-[12.5px]">
                <span class="font-semibold text-indigo-800">${ts.selected.size} kursus terpilih</span>
                <button type="button" onclick="skillora.bulkDeleteCourses()" class="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold">Hapus Terpilih</button>
              </div>
            ` : ''}
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse min-w-[680px]">
                <thead>
                  <tr class="border-b border-slate-100 text-[11.5px] font-semibold text-slate-400 uppercase">
                    <th class="py-3 pl-5 pr-2 w-9"><input type="checkbox" class="custom-cb" ${pageItems.every(i => ts.selected.has(i.id)) ? 'checked' : ''} onchange="skillora.toggleSelectAllGeneric('courses', this.checked, ${JSON.stringify(pageItems.map(x => x.id)).replace(/"/g, '&quot;')})" /></th>
                    <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('courses', 'title')">Kursus ${renderSortIcon('courses', 'title')}</th>
                    <th class="py-3 px-3">Kategori</th>
                    <th class="py-3 px-3">Mentor</th>
                    <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('courses', 'progress')">Progres ${renderSortIcon('courses', 'progress')}</th>
                    <th class="py-3 px-3">Status</th>
                    <th class="py-3 pr-5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  ${pageItems.map(c => {
                    const pct = c.totalLessons ? Math.round((c.completedLessons / c.totalLessons) * 100) : 0;
                    return `
                      <tr class="hover:bg-slate-50/80 transition-colors">
                        <td class="py-3.5 pl-5 pr-2"><input type="checkbox" class="custom-cb" ${ts.selected.has(c.id) ? 'checked' : ''} onchange="skillora.toggleSelectGeneric('courses', '${c.id}', this.checked)" /></td>
                        <td class="py-3.5 px-3 cursor-pointer" onclick="skillora.openCourseDetail('${c.id}')">
                          <p class="text-[13.5px] font-bold text-slate-900">${escapeHtml(c.title)}</p>
                          <p class="text-[11.5px] text-slate-400">${escapeHtml(c.module)}</p>
                        </td>
                        <td class="py-3.5 px-3 text-[12.5px] font-medium text-slate-600">${escapeHtml(c.category)}</td>
                        <td class="py-3.5 px-3 text-[12.5px] font-medium text-slate-700">${escapeHtml(c.instructor)}</td>
                        <td class="py-3.5 px-3 w-44">
                          <div class="flex items-center justify-between text-[11.5px] font-semibold mb-1"><span>${c.completedLessons}/${c.totalLessons}</span><span>${pct}%</span></div>
                          <div class="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden"><div class="h-full bg-indigo-600 rounded-full" style="width:${pct}%"></div></div>
                        </td>
                        <td class="py-3.5 px-3">
                          <span class="px-2.5 py-1 rounded-lg text-[11.5px] font-semibold ${c.status === 'Completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-indigo-50 text-indigo-700'}">${escapeHtml(c.status)}</span>
                        </td>
                        <td class="py-3.5 pr-5 text-right">
                          <button type="button" onclick="skillora.openCourseModal('${c.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                          <button type="button" onclick="skillora.confirmDeleteCourse('${c.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `
      ) : `
        <div class="py-14 text-center bg-[#F8FAFC] rounded-2xl border border-dashed border-slate-200">
          <p class="text-[15px] font-bold text-slate-800">Tidak ada kursus yang sesuai filter</p>
          <button type="button" onclick="skillora.tableState.courses.search=''; skillora.tableState.courses.status='All'; skillora.tableState.courses.category='All'; skillora.renderCurrentView()" class="mt-3 px-4 py-2 rounded-full bg-indigo-600 text-white text-[12.5px] font-bold">Reset Filter</button>
        </div>
      `}

      <!-- Course Progress Comparison Chart -->
      <div class="bg-[#F8FAFC] rounded-[20px] p-5 border border-slate-100">
        <h3 class="text-[15.5px] font-bold text-slate-900 mb-1">Perbandingan Progres Kursus (%)</h3>
        <p class="text-[12px] text-slate-400 mb-4">Klik batang kursus untuk membuka detail & menambah pelajaran</p>
        <div class="relative h-56 w-full"><canvas id="coursesProgressChart"></canvas></div>
      </div>
    </div>
  `;

  initCoursesChart();
}

function initCoursesChart() {
  const ctx = document.getElementById('coursesProgressChart');
  if (!ctx) return;
  destroyChart('coursesProgressChart');
  const labels = state.courses.map(c => c.title);
  const pcts = state.courses.map(c => c.totalLessons ? Math.round((c.completedLessons / c.totalLessons) * 100) : 0);
  chartInstances.coursesProgressChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Persentase Selesai (%)',
        data: pcts,
        backgroundColor: state.courses.map(c => c.theme === 'sky' ? '#0284C7' : c.theme === 'emerald' ? '#059669' : '#4F46E5'),
        borderRadius: 10,
        maxBarThickness: 42,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_, elements) => {
        if (elements && elements.length > 0) {
          const c = state.courses[elements[0].index];
          if (c) openCourseDetail(c.id);
        }
      },
      plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0F172A', padding: 10, cornerRadius: 10 } },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#475569', font: { size: 11, weight: '600' } } },
        y: { max: 100, grid: { color: '#E2E8F0' }, ticks: { color: '#94A3B8', callback: v => v + '%' } },
      },
    },
  });
}

// -------------------------------------------------------------------------
// VIEW 4: ASSIGNMENTS (Full Interactive Table + Score Chart + Bulk CRUD)
// -------------------------------------------------------------------------
function renderAssignmentsView(container) {
  const ts = tableState.assignments;
  let filtered = state.assignments.filter(a => {
    const ms = !ts.search || a.title.toLowerCase().includes(ts.search.toLowerCase()) || a.course.toLowerCase().includes(ts.search.toLowerCase());
    const mst = ts.status === 'All' || a.status === ts.status;
    const mc = ts.course === 'All' || a.course === ts.course;
    return ms && mst && mc;
  });
  filtered.sort((a, b) => {
    const va = ts.sortBy === 'score' ? (a.score ?? -1) : String(a[ts.sortBy] || '').toLowerCase();
    const vb = ts.sortBy === 'score' ? (b.score ?? -1) : String(b[ts.sortBy] || '').toLowerCase();
    if (va < vb) return ts.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return ts.sortDir === 'asc' ? 1 : -1;
    return 0;
  });
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ts.pageSize));
  if (ts.page > totalPages) ts.page = totalPages;
  const startIdx = (ts.page - 1) * ts.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + ts.pageSize);
  const uniqueCourses = [...new Set(state.courses.map(c => c.title))];

  container.innerHTML = `
    <div class="max-w-[1440px] mx-auto space-y-6 animate-stagger stagger-1">
      <!-- Chart Summary -->
      <div class="bg-[#F8FAFC] rounded-[20px] p-5 border border-slate-100">
        <div class="flex items-center justify-between mb-3">
          <div>
            <h3 class="text-[15.5px] font-bold text-slate-900">Rekap Nilai Tugas Dinilai</h3>
            <p class="text-[12px] text-slate-400">Otomatis diperbarui saat Anda menambah atau mengedit nilai tugas</p>
          </div>
          <button type="button" onclick="skillora.openAssignmentModal()" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700 flex items-center gap-1.5">
            <i data-lucide="plus" class="w-4 h-4"></i> Tugas Baru
          </button>
        </div>
        <div class="relative h-52 w-full"><canvas id="assignmentsScoreChart"></canvas></div>
      </div>

      <!-- Full Assignments Table -->
      <div class="bg-white rounded-[20px] border border-slate-100 overflow-hidden">
        <div class="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <input type="text" value="${escapeHtml(ts.search)}" oninput="skillora.tableState.assignments.search=this.value; skillora.tableState.assignments.page=1; skillora.renderCurrentView()" placeholder="Cari nama tugas..." class="px-3.5 py-2 text-[13px] bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-indigo-500 w-52" />
            <select onchange="skillora.tableState.assignments.status=this.value; skillora.tableState.assignments.page=1; skillora.renderCurrentView()" class="px-3 py-2 text-[13px] bg-slate-50 border border-slate-200 rounded-xl text-slate-600">
              <option value="All" ${ts.status === 'All' ? 'selected' : ''}>Semua Status</option>
              <option value="Upcoming" ${ts.status === 'Upcoming' ? 'selected' : ''}>Upcoming</option>
              <option value="Completed" ${ts.status === 'Completed' ? 'selected' : ''}>Completed</option>
            </select>
            <select onchange="skillora.tableState.assignments.course=this.value; skillora.tableState.assignments.page=1; skillora.renderCurrentView()" class="px-3 py-2 text-[13px] bg-slate-50 border border-slate-200 rounded-xl text-slate-600">
              <option value="All" ${ts.course === 'All' ? 'selected' : ''}>Semua Kursus</option>
              ${uniqueCourses.map(c => `<option value="${escapeHtml(c)}" ${ts.course === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
            </select>
          </div>
          <div class="flex items-center gap-2 text-[12.5px] text-slate-500">
            <span>Baris:</span>
            <select onchange="skillora.tableState.assignments.pageSize=Number(this.value); skillora.tableState.assignments.page=1; skillora.renderCurrentView()" class="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-semibold text-slate-700">
              ${[5, 10, 20].map(n => `<option value="${n}" ${ts.pageSize === n ? 'selected' : ''}>${n}</option>`).join('')}
            </select>
          </div>
        </div>

        ${ts.selected.size > 0 ? `
          <div class="px-5 py-2.5 bg-indigo-50 border-b border-indigo-100 flex items-center justify-between text-[12.5px]">
            <span class="font-semibold text-indigo-800">${ts.selected.size} tugas terpilih</span>
            <div class="flex items-center gap-2">
              <button type="button" onclick="skillora.bulkCompleteAssignments('assignments')" class="px-3 py-1 rounded-lg bg-white text-emerald-700 font-semibold border border-emerald-200">Tandai Selesai</button>
              <button type="button" onclick="skillora.bulkDeleteAssignments('assignments')" class="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold">Hapus Terpilih</button>
            </div>
          </div>
        ` : ''}

        <div class="overflow-x-auto">
          ${pageItems.length ? `
            <table class="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr class="border-b border-slate-100 text-[11.5px] font-semibold text-slate-400 uppercase">
                  <th class="py-3 pl-5 pr-2 w-9"><input type="checkbox" class="custom-cb" ${pageItems.every(i => ts.selected.has(i.id)) ? 'checked' : ''} onchange="skillora.toggleSelectAllAssignments('assignments', this.checked, ${JSON.stringify(pageItems.map(x => x.id)).replace(/"/g, '&quot;')})" /></th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('assignments', 'title')">Tugas ${renderSortIcon('assignments', 'title')}</th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('assignments', 'course')">Kursus ${renderSortIcon('assignments', 'course')}</th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('assignments', 'score')">Nilai ${renderSortIcon('assignments', 'score')}</th>
                  <th class="py-3 px-3 cursor-pointer" onclick="skillora.sortTable('assignments', 'status')">Status ${renderSortIcon('assignments', 'status')}</th>
                  <th class="py-3 pr-5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${pageItems.map(a => `
                  <tr class="hover:bg-slate-50/80 transition-colors">
                    <td class="py-3.5 pl-5 pr-2"><input type="checkbox" class="custom-cb" ${ts.selected.has(a.id) ? 'checked' : ''} onchange="skillora.toggleSelectAssignment('assignments', '${a.id}', this.checked)" /></td>
                    <td class="py-3.5 px-3 cursor-pointer" onclick="skillora.openAssignmentDetail('${a.id}')">
                      <div class="flex items-center gap-3">
                        <div class="w-9 h-9 rounded-full bg-slate-900 text-white flex items-center justify-center flex-shrink-0"><i data-lucide="${escapeHtml(a.icon || 'file-text')}" class="w-4 h-4"></i></div>
                        <div>
                          <p class="text-[13.5px] font-bold text-slate-900">${escapeHtml(a.title)}</p>
                          <p class="text-[11.5px] text-slate-400">${escapeHtml(a.dueDate)}</p>
                        </div>
                      </div>
                    </td>
                    <td class="py-3.5 px-3 text-[13px] font-medium text-slate-600">${escapeHtml(a.course)}</td>
                    <td class="py-3.5 px-3">
                      <p class="text-[13.5px] font-bold text-slate-900">${a.score !== null ? `${a.score}/100` : '--/100'}</p>
                      <p class="text-[11px] text-slate-400">${escapeHtml(a.gradeLabel)}</p>
                    </td>
                    <td class="py-3.5 px-3">
                      <button type="button" onclick="skillora.toggleAssignmentStatus('${a.id}')" class="px-3 py-1 rounded-lg text-[12px] font-semibold ${a.status === 'Completed' ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEE2E2] text-[#E11D48]'}">${escapeHtml(a.status)}</button>
                    </td>
                    <td class="py-3.5 pr-5 text-right">
                      <button type="button" onclick="skillora.openAssignmentDetail('${a.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"><i data-lucide="eye" class="w-3.5 h-3.5"></i></button>
                      <button type="button" onclick="skillora.openAssignmentModal('${a.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button>
                      <button type="button" onclick="skillora.confirmDeleteAssignment('${a.id}')" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
            <div class="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-[12px] text-slate-500">
              <span>Menampilkan ${startIdx + 1}–${Math.min(startIdx + ts.pageSize, totalItems)} dari ${totalItems} tugas</span>
              <div class="flex items-center gap-1.5">
                <button type="button" onclick="skillora.changeTablePage('assignments', -1)" ${ts.page <= 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 font-semibold">Prev</button>
                <span class="px-2 font-bold text-slate-700">${ts.page}/${totalPages}</span>
                <button type="button" onclick="skillora.changeTablePage('assignments', 1)" ${ts.page >= totalPages ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border border-slate-200 disabled:opacity-40 font-semibold">Next</button>
              </div>
            </div>
          ` : `
            <div class="py-12 text-center">
              <p class="text-[14px] font-bold text-slate-800">Tidak ada tugas yang sesuai filter</p>
              <button type="button" onclick="skillora.tableState.assignments.search=''; skillora.tableState.assignments.status='All'; skillora.tableState.assignments.course='All'; skillora.renderCurrentView()" class="mt-3 px-4 py-1.5 rounded-full bg-indigo-50 text-indigo-600 text-[12.5px] font-bold">Reset Filter</button>
            </div>
          `}
        </div>
      </div>
    </div>
  `;

  initAssignmentsChart();
}

function initAssignmentsChart() {
  const ctx = document.getElementById('assignmentsScoreChart');
  if (!ctx) return;
  destroyChart('assignmentsScoreChart');
  const graded = state.assignments.filter(a => typeof a.score === 'number');
  chartInstances.assignmentsScoreChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: graded.length ? graded.map(a => a.title) : ['Belum dinilai'],
      datasets: [{
        label: 'Nilai (/100)',
        data: graded.length ? graded.map(a => a.score) : [0],
        backgroundColor: '#0D9488',
        borderRadius: 10,
        maxBarThickness: 44,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { backgroundColor: '#0F172A', padding: 10, cornerRadius: 10 } },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#475569', font: { size: 11, weight: '600' } } },
        y: { max: 100, grid: { color: '#E2E8F0' }, ticks: { color: '#94A3B8' } },
      },
    },
  });
}

// -------------------------------------------------------------------------
// VIEW 5: MESSAGES (Interactive Split-Pane Inbox)
// -------------------------------------------------------------------------
function renderMessagesView(container) {
  if (!activeMessageId && state.messages.length) activeMessageId = state.messages[0].id;
  const activeMsg = state.messages.find(m => m.id === activeMessageId) || state.messages[0];

  container.innerHTML = `
    <div class="max-w-[1440px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 h-[calc(100vh-132px)] min-h-[520px] animate-stagger stagger-1">
      <!-- Thread List -->
      <div class="lg:col-span-4 bg-[#F8FAFC] rounded-[20px] border border-slate-100 flex flex-col overflow-hidden">
        <div class="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 class="text-[15px] font-bold text-slate-900">Kotak Masuk</h3>
          <button type="button" onclick="skillora.openNewMessageModal()" class="text-[12px] font-bold px-3 py-1.5 rounded-full bg-indigo-600 text-white hover:bg-indigo-700">+ Pesan</button>
        </div>
        <div class="flex-1 overflow-y-auto divide-y divide-slate-100">
          ${state.messages.map(m => `
            <div onclick="skillora.selectMessageThread('${m.id}')" class="p-4 flex items-start gap-3 cursor-pointer transition-colors ${activeMsg && activeMsg.id === m.id ? 'bg-white shadow-2xs' : 'hover:bg-white/60'}">
              <div class="relative flex-shrink-0">
                <img src="${m.avatar}" alt="${escapeHtml(m.sender)}" onerror="skillora.handleAvatarError(this, '${escapeHtml(m.sender.slice(0,2))}', '#4F46E5')" class="w-10 h-10 rounded-full object-cover" />
                ${m.online ? '<span class="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"></span>' : ''}
              </div>
              <div class="flex-1 min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-[13.5px] font-bold text-slate-900 truncate">${escapeHtml(m.sender)}</p>
                  <span class="text-[11px] text-slate-400 flex-shrink-0">${escapeHtml(m.time)}</span>
                </div>
                <p class="text-[12px] font-semibold text-indigo-600 truncate">${escapeHtml(m.subject)}</p>
                <p class="text-[12px] text-slate-500 truncate mt-0.5">${escapeHtml(m.thread[m.thread.length - 1]?.text || '')}</p>
              </div>
              ${m.unread ? '<span class="w-2 h-2 rounded-full bg-indigo-600 mt-2 flex-shrink-0"></span>' : ''}
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Active Chat Pane -->
      <div class="lg:col-span-8 bg-white rounded-[20px] border border-slate-100 flex flex-col overflow-hidden">
        ${activeMsg ? `
          <div class="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div class="flex items-center gap-3">
              <img src="${activeMsg.avatar}" alt="${escapeHtml(activeMsg.sender)}" onerror="skillora.handleAvatarError(this, '${escapeHtml(activeMsg.sender.slice(0,2))}', '#4F46E5')" class="w-10 h-10 rounded-full object-cover" />
              <div>
                <p class="text-[14.5px] font-bold text-slate-900">${escapeHtml(activeMsg.sender)}</p>
                <p class="text-[12px] text-slate-400">${escapeHtml(activeMsg.role)} • ${activeMsg.online ? 'Online' : 'Offline'}</p>
              </div>
            </div>
            <button type="button" onclick="skillora.deleteMessageThread('${activeMsg.id}')" class="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50" aria-label="Hapus percakapan">
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
          <div id="chatThreadBody" class="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/40 select-text">
            ${activeMsg.thread.map(t => `
              <div class="flex ${t.from === 'me' ? 'justify-end' : 'justify-start'}">
                <div class="max-w-[78%] rounded-2xl px-4 py-2.5 text-[13.5px] leading-relaxed ${
                  t.from === 'me' ? 'bg-indigo-600 text-white rounded-br-sm' : 'bg-white border border-slate-100 text-slate-800 rounded-bl-sm shadow-2xs'
                }">
                  <p>${escapeHtml(t.text)}</p>
                  <p class="text-[10.5px] mt-1 ${t.from === 'me' ? 'text-indigo-200' : 'text-slate-400'}">${escapeHtml(t.time)}</p>
                </div>
              </div>
            `).join('')}
          </div>
          <form onsubmit="skillora.sendReplyMessage(event, '${activeMsg.id}')" class="p-4 border-t border-slate-100 flex items-center gap-2.5 bg-white">
            <input id="replyInput" type="text" required placeholder="Tulis balasan untuk ${escapeHtml(activeMsg.sender)}..." class="flex-1 px-4 py-2.5 text-[13.5px] bg-slate-50 border border-slate-200 rounded-full focus:outline-none focus:border-indigo-500" />
            <button type="submit" class="px-5 py-2.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-bold flex items-center gap-1.5">
              Kirim <i data-lucide="send" class="w-3.5 h-3.5"></i>
            </button>
          </form>
        ` : `
          <div class="flex-1 flex items-center justify-center text-slate-400 text-[14px]">Pilih percakapan atau buat pesan baru.</div>
        `}
      </div>
    </div>
  `;
}

function selectMessageThread(id) {
  activeMessageId = id;
  const msg = state.messages.find(m => m.id === id);
  if (msg && msg.unread) {
    msg.unread = false;
    saveState();
  }
  renderCurrentView();
}

function sendReplyMessage(e, id) {
  e.preventDefault();
  const input = document.getElementById('replyInput');
  if (!input || !input.value.trim()) return;
  const msg = state.messages.find(m => m.id === id);
  if (!msg) return;
  msg.thread.push({ from: 'me', text: input.value.trim(), time: 'Baru saja' });
  msg.time = 'Baru saja';
  saveState();
  renderCurrentView();
  showToast('Pesan terkirim.', 'success');
}

function deleteMessageThread(id) {
  state.messages = state.messages.filter(m => m.id !== id);
  activeMessageId = state.messages[0]?.id || null;
  saveState();
  renderCurrentView();
  showToast('Percakapan dihapus.', 'info');
}

function openNewMessageModal() {
  openModal('Pesan Baru ke Mentor', `
    <form onsubmit="skillora.submitNewMessage(event)" class="space-y-4">
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Penerima</label>
        <select id="nmSender" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
          <option value="Nadia Putri|Lead Data Mentor|nadia">Nadia Putri (Lead Data Mentor)</option>
          <option value="Bima Pratama|Principal Product Designer|bima">Bima Pratama (Principal Product Designer)</option>
          <option value="Sara Lindqvist|UX Research Director|sara">Sara Lindqvist (UX Research Director)</option>
          <option value="Reza Mahendra|Design Systems Lead|reza">Reza Mahendra (Design Systems Lead)</option>
        </select>
      </div>
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Subjek</label>
        <input id="nmSubject" type="text" required placeholder="Misal: Pertanyaan Tugas Typography" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
      </div>
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Pesan</label>
        <textarea id="nmText" rows="3" required placeholder="Tulis pesan Anda..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]"></textarea>
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold text-slate-600">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700">Kirim Pesan</button>
      </div>
    </form>
  `);
}

function submitNewMessage(e) {
  e.preventDefault();
  const [sender, role, avKey] = document.getElementById('nmSender').value.split('|');
  const subject = document.getElementById('nmSubject').value.trim();
  const text = document.getElementById('nmText').value.trim();
  if (!subject || !text) return;
  const newMsg = {
    id: 'msg-' + Date.now(),
    sender, role,
    avatar: AVATARS[avKey] || AVATARS.nadia,
    online: true, unread: false, time: 'Baru saja',
    subject,
    thread: [{ from: 'me', text, time: 'Baru saja' }],
  };
  state.messages.unshift(newMsg);
  activeMessageId = newMsg.id;
  saveState();
  closeModal();
  renderCurrentView();
  showToast('Pesan baru berhasil dikirim.', 'success');
}

// -------------------------------------------------------------------------
// VIEW 6: SETTINGS
// -------------------------------------------------------------------------
function renderSettingsView(container) {
  const u = state.user;
  container.innerHTML = `
    <div class="max-w-3xl mx-auto space-y-6 animate-stagger stagger-1">
      <form onsubmit="skillora.saveSettingsForm(event)" class="bg-[#F8FAFC] rounded-[20px] p-6 border border-slate-100 space-y-5">
        <div class="flex items-center gap-4 pb-4 border-b border-slate-200/70">
          <img src="${u.avatar}" alt="${escapeHtml(u.fullName)}" onerror="skillora.handleAvatarError(this, 'CW', '#4F46E5')" class="w-16 h-16 rounded-full object-cover ring-4 ring-white shadow-sm" />
          <div>
            <h3 class="text-[16px] font-bold text-slate-900">${escapeHtml(u.fullName)}</h3>
            <p class="text-[12.5px] text-slate-500">${escapeHtml(u.role)} • Paket ${escapeHtml(u.plan)}</p>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Nama Panggilan (Topbar)</label>
            <input id="setShortName" type="text" required value="${escapeHtml(u.name)}" class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-[13.5px]" />
          </div>
          <div>
            <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Nama Lengkap</label>
            <input id="setFullName" type="text" required value="${escapeHtml(u.fullName)}" class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-[13.5px]" />
          </div>
          <div>
            <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Email Akun</label>
            <input id="setEmail" type="email" required value="${escapeHtml(u.email)}" class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-[13.5px]" />
          </div>
          <div>
            <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Target Belajar Mingguan (Jam)</label>
            <input id="setGoal" type="number" min="2" max="60" required value="${u.weeklyGoalHours}" class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-[13.5px]" />
          </div>
        </div>

        <div class="space-y-3 pt-2">
          <label class="flex items-center justify-between p-3.5 rounded-xl bg-white border border-slate-200/80 cursor-pointer">
            <div>
              <p class="text-[13.5px] font-bold text-slate-800">Notifikasi Email Mingguan</p>
              <p class="text-[12px] text-slate-400">Ringkasan progres kursus & skor evaluasi setiap Senin.</p>
            </div>
            <input id="setEmailNotif" type="checkbox" class="custom-cb" ${u.emailNotif ? 'checked' : ''} />
          </label>
          <label class="flex items-center justify-between p-3.5 rounded-xl bg-white border border-slate-200/80 cursor-pointer">
            <div>
              <p class="text-[13.5px] font-bold text-slate-800">Pengingat Tenggat Tugas</p>
              <p class="text-[12px] text-slate-400">Tampilkan pengingat 2 jam sebelum tenggat tugas.</p>
            </div>
            <input id="setDeadlineNotif" type="checkbox" class="custom-cb" ${u.deadlineReminder ? 'checked' : ''} />
          </label>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/70">
          <button type="button" onclick="skillora.openConfirmResetModal()" class="px-4 py-2 rounded-xl border border-rose-200 text-rose-600 text-[13px] font-bold hover:bg-rose-50">Reset Data Default</button>
          <button type="submit" class="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[13.5px] font-bold shadow-xs">Simpan Perubahan</button>
        </div>
      </form>
    </div>
  `;
}

function saveSettingsForm(e) {
  e.preventDefault();
  state.user.name = document.getElementById('setShortName').value.trim() || 'Clara';
  state.user.fullName = document.getElementById('setFullName').value.trim() || 'Clara Wijaya';
  state.user.email = document.getElementById('setEmail').value.trim() || 'clara.wijaya@skillora.id';
  state.user.weeklyGoalHours = Math.max(2, Number(document.getElementById('setGoal').value) || 18);
  state.user.emailNotif = document.getElementById('setEmailNotif').checked;
  state.user.deadlineReminder = document.getElementById('setDeadlineNotif').checked;
  saveState();
  updateHeaderAndBadges();
  renderCurrentView();
  showToast('Pengaturan akun berhasil disimpan.', 'success');
}

// =========================================================================
// 7. CRUD MODALS, DRAWERS & TABLE ACTIONS
// =========================================================================
function renderSortIcon(key, col) {
  const ts = tableState[key];
  if (!ts || ts.sortBy !== col) return '<span class="opacity-30 ml-0.5">↕</span>';
  return ts.sortDir === 'asc' ? '<span class="text-indigo-600 ml-0.5">↑</span>' : '<span class="text-indigo-600 ml-0.5">↓</span>';
}

function sortTable(key, col) {
  const ts = tableState[key];
  if (!ts) return;
  if (ts.sortBy === col) ts.sortDir = ts.sortDir === 'asc' ? 'desc' : 'asc';
  else { ts.sortBy = col; ts.sortDir = 'asc'; }
  renderCurrentView();
}

function changeTablePage(key, delta) {
  const ts = tableState[key];
  if (!ts) return;
  ts.page = Math.max(1, ts.page + delta);
  renderCurrentView();
}

function updateDashAssignFilter(field, val) {
  tableState.dashAssign[field] = val;
  tableState.dashAssign.page = 1;
  renderCurrentView();
}

function resetDashAssignFilter() {
  tableState.dashAssign.search = '';
  tableState.dashAssign.status = 'All';
  tableState.dashAssign.page = 1;
  renderCurrentView();
}

function toggleSelectAssignment(key, id, checked) {
  if (checked) tableState[key].selected.add(id);
  else tableState[key].selected.delete(id);
  renderCurrentView();
}

function toggleSelectAllAssignments(key, checked, ids) {
  if (checked) ids.forEach(id => tableState[key].selected.add(id));
  else ids.forEach(id => tableState[key].selected.delete(id));
  renderCurrentView();
}

function toggleSelectGeneric(key, id, checked) {
  if (checked) tableState[key].selected.add(id);
  else tableState[key].selected.delete(id);
  renderCurrentView();
}

function toggleSelectAllGeneric(key, checked, ids) {
  if (checked) ids.forEach(id => tableState[key].selected.add(id));
  else ids.forEach(id => tableState[key].selected.delete(id));
  renderCurrentView();
}

// --- COURSES CRUD ---
function incrementCourseLesson(id) {
  const c = state.courses.find(x => x.id === id);
  if (!c) return;
  if (c.completedLessons < c.totalLessons) {
    c.completedLessons++;
    c.hoursLogged = (Number(c.hoursLogged) || 0) + 1;
    if (c.completedLessons >= c.totalLessons) c.status = 'Completed';
    saveState();
    renderCurrentView();
    showToast(`Progres "${c.title}" diperbarui (${c.completedLessons}/${c.totalLessons} lessons).`, 'success');
  } else {
    showToast(`Kursus "${c.title}" sudah 100% selesai!`, 'info');
  }
}

function openCourseDetail(id) {
  const c = state.courses.find(x => x.id === id);
  if (!c) return;
  const pct = c.totalLessons ? Math.round((c.completedLessons / c.totalLessons) * 100) : 0;
  openDrawer('Detail Kursus', `
    <div class="space-y-5">
      <div class="p-5 rounded-2xl ${(COURSE_THEMES[c.theme] || COURSE_THEMES.indigo).bg}">
        <span class="text-[11.5px] font-bold uppercase tracking-wider text-indigo-700">${escapeHtml(c.category)}</span>
        <h4 class="text-[20px] font-extrabold text-slate-900 mt-1">${escapeHtml(c.title)}</h4>
        <p class="text-[13px] text-slate-600 mt-1">Modul aktif: <strong>${escapeHtml(c.module)}</strong></p>
        <div class="mt-4">
          <div class="flex justify-between text-[12.5px] font-bold mb-1.5"><span>${c.completedLessons}/${c.totalLessons} lessons</span><span>${pct}%</span></div>
          <div class="w-full h-2 rounded-full bg-white/80 overflow-hidden"><div class="h-full bg-indigo-600 rounded-full" style="width:${pct}%"></div></div>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3 text-[13px]">
        <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-100"><p class="text-slate-400 text-[11.5px]">Mentor</p><p class="font-bold text-slate-900 mt-0.5">${escapeHtml(c.instructor)}</p></div>
        <div class="p-3.5 rounded-xl bg-slate-50 border border-slate-100"><p class="text-slate-400 text-[11.5px]">Jam Belajar</p><p class="font-bold text-slate-900 mt-0.5">${c.hoursLogged} jam</p></div>
      </div>
      <div class="flex flex-col gap-2.5 pt-2">
        <button type="button" onclick="skillora.incrementCourseLesson('${c.id}'); skillora.openCourseDetail('${c.id}')" class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[13.5px] font-bold">Selesaikan +1 Pelajaran</button>
        <div class="grid grid-cols-2 gap-2.5">
          <button type="button" onclick="skillora.closeDrawer(); skillora.openCourseModal('${c.id}')" class="py-2.5 rounded-xl border border-slate-200 text-slate-700 text-[13px] font-bold hover:bg-slate-50">Edit Kursus</button>
          <button type="button" onclick="skillora.closeDrawer(); skillora.confirmDeleteCourse('${c.id}')" class="py-2.5 rounded-xl border border-rose-200 text-rose-600 text-[13px] font-bold hover:bg-rose-50">Hapus</button>
        </div>
      </div>
    </div>
  `);
}

function openCourseModal(editId = null) {
  const c = editId ? state.courses.find(x => x.id === editId) : null;
  openModal(c ? 'Edit Kursus' : 'Tambah Kursus Baru', `
    <form onsubmit="skillora.submitCourseForm(event, '${editId || ''}')" class="space-y-4">
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Judul Kursus *</label>
        <input id="cfTitle" type="text" required value="${c ? escapeHtml(c.title) : ''}" placeholder="Misal: Product Analytics" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Sub-Modul *</label>
          <input id="cfModule" type="text" required value="${c ? escapeHtml(c.module) : ''}" placeholder="Misal: Funnel Metrics" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Kategori</label>
          <select id="cfCategory" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
            ${['Data & AI', 'UX Strategy', 'Interface Design', 'Interaction'].map(cat => `<option value="${cat}" ${c && c.category === cat ? 'selected' : ''}>${cat}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="grid grid-cols-3 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Selesai</label>
          <input id="cfDone" type="number" min="0" required value="${c ? c.completedLessons : 0}" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Total Lesson</label>
          <input id="cfTotal" type="number" min="1" required value="${c ? c.totalLessons : 24}" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Warna Kartu</label>
          <select id="cfTheme" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
            <option value="indigo" ${c && c.theme === 'indigo' ? 'selected' : ''}>Indigo</option>
            <option value="sky" ${c && c.theme === 'sky' ? 'selected' : ''}>Sky Blue</option>
            <option value="emerald" ${c && c.theme === 'emerald' ? 'selected' : ''}>Emerald</option>
            <option value="amber" ${c && c.theme === 'amber' ? 'selected' : ''}>Amber</option>
          </select>
        </div>
      </div>
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Mentor</label>
        <input id="cfInstructor" type="text" required value="${c ? escapeHtml(c.instructor) : 'Nadia Putri'}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold text-slate-600">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700">${c ? 'Simpan' : 'Tambah Kursus'}</button>
      </div>
    </form>
  `);
}

function submitCourseForm(e, editId) {
  e.preventDefault();
  const title = document.getElementById('cfTitle').value.trim();
  const module = document.getElementById('cfModule').value.trim();
  const category = document.getElementById('cfCategory').value;
  const totalLessons = Math.max(1, Number(document.getElementById('cfTotal').value) || 1);
  const completedLessons = Math.min(totalLessons, Math.max(0, Number(document.getElementById('cfDone').value) || 0));
  const theme = document.getElementById('cfTheme').value;
  const instructor = document.getElementById('cfInstructor').value.trim() || 'Nadia Putri';
  const status = completedLessons >= totalLessons ? 'Completed' : 'In Progress';

  if (editId) {
    const idx = state.courses.findIndex(x => x.id === editId);
    if (idx > -1) {
      state.courses[idx] = { ...state.courses[idx], title, module, category, completedLessons, totalLessons, theme, instructor, status };
      showToast(`Kursus "${title}" diperbarui.`, 'success');
    }
  } else {
    state.courses.unshift({
      id: 'crs-' + Date.now(),
      title, module, category, icon: 'book-open', theme,
      completedLessons, totalLessons, extraStudents: 14, status, instructor, hoursLogged: Math.max(4, completedLessons * 2),
      avatars: [AVATARS.reza, AVATARS.nadia, AVATARS.bima, AVATARS.sara],
    });
    showToast(`Kursus "${title}" ditambahkan.`, 'success');
  }
  saveState();
  closeModal();
  renderCurrentView();
}

function confirmDeleteCourse(id) {
  const c = state.courses.find(x => x.id === id);
  if (!c) return;
  openModal('Hapus Kursus?', `
    <p class="text-[13.5px] text-slate-600">Apakah Anda yakin ingin menghapus kursus <strong>${escapeHtml(c.title)}</strong>? Tindakan ini akan langsung memperbarui KPI dan grafik.</p>
    <div class="flex justify-end gap-2 mt-5">
      <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Batal</button>
      <button type="button" onclick="skillora.deleteCourse('${id}')" class="px-5 py-2 rounded-xl bg-rose-600 text-white text-[13px] font-bold hover:bg-rose-700">Ya, Hapus</button>
    </div>
  `);
}

function deleteCourse(id) {
  state.courses = state.courses.filter(x => x.id !== id);
  tableState.courses.selected.delete(id);
  saveState();
  closeModal();
  renderCurrentView();
  showToast('Kursus telah dihapus.', 'info');
}

function bulkDeleteCourses() {
  const ids = tableState.courses.selected;
  state.courses = state.courses.filter(c => !ids.has(c.id));
  ids.clear();
  saveState();
  renderCurrentView();
  showToast('Kursus terpilih berhasil dihapus.', 'info');
}

// --- ASSIGNMENTS CRUD ---
function toggleAssignmentStatus(id) {
  const a = state.assignments.find(x => x.id === id);
  if (!a) return;
  if (a.status === 'Completed') {
    a.status = 'Upcoming';
    a.score = null;
    a.gradeLabel = 'Not graded';
  } else {
    a.status = 'Completed';
    a.score = a.score ?? 94;
    a.gradeLabel = 'Final Grade';
  }
  saveState();
  renderCurrentView();
  showToast(`Status "${a.title}" diubah ke ${a.status}.`, 'success');
}

function openAssignmentDetail(id) {
  const a = state.assignments.find(x => x.id === id);
  if (!a) return;
  openDrawer('Detail Tugas', `
    <div class="space-y-5">
      <div class="flex items-center gap-3.5">
        <div class="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center"><i data-lucide="${escapeHtml(a.icon || 'file-text')}" class="w-5 h-5"></i></div>
        <div>
          <h4 class="text-[18px] font-extrabold text-slate-900">${escapeHtml(a.title)}</h4>
          <p class="text-[12.5px] text-slate-400">${escapeHtml(a.course)} • ${escapeHtml(a.dueDate)}</p>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="p-4 rounded-xl bg-slate-50 border border-slate-100">
          <p class="text-[11.5px] text-slate-400 font-semibold">Nilai</p>
          <p class="text-[20px] font-extrabold text-slate-900 mt-0.5">${a.score !== null ? `${a.score}/100` : '--/100'}</p>
        </div>
        <div class="p-4 rounded-xl bg-slate-50 border border-slate-100">
          <p class="text-[11.5px] text-slate-400 font-semibold">Status</p>
          <p class="text-[14px] font-bold mt-1.5 ${a.status === 'Completed' ? 'text-emerald-600' : 'text-rose-600'}">${escapeHtml(a.status)}</p>
        </div>
      </div>
      <div class="p-4 rounded-xl bg-indigo-50/50 border border-indigo-100/70">
        <p class="text-[12px] font-bold text-indigo-900 mb-1">Catatan Instruksi</p>
        <p class="text-[13px] text-slate-600 leading-relaxed">${escapeHtml(a.notes || 'Tidak ada catatan tambahan.')}</p>
      </div>
      <div class="flex gap-2.5 pt-2">
        <button type="button" onclick="skillora.closeDrawer(); skillora.openAssignmentModal('${a.id}')" class="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700">Edit Tugas</button>
        <button type="button" onclick="skillora.closeDrawer(); skillora.confirmDeleteAssignment('${a.id}')" class="px-4 py-2.5 rounded-xl border border-rose-200 text-rose-600 text-[13px] font-bold hover:bg-rose-50">Hapus</button>
      </div>
    </div>
  `);
}

function openAssignmentModal(editId = null) {
  const a = editId ? state.assignments.find(x => x.id === editId) : null;
  const courseOptions = state.courses.map(c => c.title);
  openModal(a ? 'Edit Tugas' : 'Tambah Tugas Baru', `
    <form onsubmit="skillora.submitAssignmentForm(event, '${editId || ''}')" class="space-y-4">
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Nama Tugas *</label>
        <input id="afTitle" type="text" required value="${a ? escapeHtml(a.title) : ''}" placeholder="Misal: Responsive Grid Audit" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Kursus</label>
          <select id="afCourse" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
            ${courseOptions.map(ct => `<option value="${escapeHtml(ct)}" ${a && a.course === ct ? 'selected' : ''}>${escapeHtml(ct)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Tenggat Waktu *</label>
          <input id="afDue" type="text" required value="${a ? escapeHtml(a.dueDate) : 'Today, 5:00 PM'}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Status</label>
          <select id="afStatus" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
            <option value="Upcoming" ${a && a.status === 'Upcoming' ? 'selected' : ''}>Upcoming</option>
            <option value="Completed" ${a && a.status === 'Completed' ? 'selected' : ''}>Completed</option>
          </select>
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Skor (0-100, opsional)</label>
          <input id="afScore" type="number" min="0" max="100" value="${a && a.score !== null ? a.score : ''}" placeholder="Kosongkan jika belum" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
      </div>
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Catatan</label>
        <textarea id="afNotes" rows="2" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">${a ? escapeHtml(a.notes || '') : ''}</textarea>
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700">${a ? 'Simpan' : 'Tambah Tugas'}</button>
      </div>
    </form>
  `);
}

function submitAssignmentForm(e, editId) {
  e.preventDefault();
  const title = document.getElementById('afTitle').value.trim();
  const course = document.getElementById('afCourse').value;
  const dueDate = document.getElementById('afDue').value.trim();
  const status = document.getElementById('afStatus').value;
  const rawScore = document.getElementById('afScore').value.trim();
  const score = rawScore !== '' ? Math.min(100, Math.max(0, Number(rawScore))) : null;
  const gradeLabel = score !== null ? 'Final Grade' : 'Not graded';
  const notes = document.getElementById('afNotes').value.trim();

  if (editId) {
    const idx = state.assignments.findIndex(x => x.id === editId);
    if (idx > -1) {
      state.assignments[idx] = { ...state.assignments[idx], title, course, dueDate, status, score, gradeLabel, notes };
      showToast(`Tugas "${title}" diperbarui.`, 'success');
    }
  } else {
    state.assignments.unshift({
      id: 'asg-' + Date.now(),
      title, course, dueDate, status, score, gradeLabel, icon: 'file-text', notes,
    });
    showToast(`Tugas "${title}" ditambahkan.`, 'success');
  }
  saveState();
  closeModal();
  renderCurrentView();
}

function confirmDeleteAssignment(id) {
  const a = state.assignments.find(x => x.id === id);
  if (!a) return;
  openModal('Hapus Tugas?', `
    <p class="text-[13.5px] text-slate-600">Yakin ingin menghapus tugas <strong>${escapeHtml(a.title)}</strong>?</p>
    <div class="flex justify-end gap-2 mt-5">
      <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Batal</button>
      <button type="button" onclick="skillora.deleteAssignment('${id}')" class="px-5 py-2 rounded-xl bg-rose-600 text-white text-[13px] font-bold hover:bg-rose-700">Hapus</button>
    </div>
  `);
}

function deleteAssignment(id) {
  state.assignments = state.assignments.filter(x => x.id !== id);
  tableState.dashAssign.selected.delete(id);
  tableState.assignments.selected.delete(id);
  saveState();
  closeModal();
  renderCurrentView();
  showToast('Tugas berhasil dihapus.', 'info');
}

function bulkCompleteAssignments(key) {
  const ids = tableState[key].selected;
  state.assignments.forEach(a => {
    if (ids.has(a.id)) {
      a.status = 'Completed';
      if (a.score === null) a.score = 95;
      a.gradeLabel = 'Final Grade';
    }
  });
  ids.clear();
  saveState();
  renderCurrentView();
  showToast('Tugas terpilih ditandai selesai.', 'success');
}

function bulkDeleteAssignments(key) {
  const ids = tableState[key].selected;
  state.assignments = state.assignments.filter(a => !ids.has(a.id));
  ids.clear();
  saveState();
  renderCurrentView();
  showToast('Tugas terpilih berhasil dihapus.', 'info');
}

// --- SCHEDULE CRUD ---
function openScheduleDetail(id) {
  const s = state.schedule.find(x => x.id === id);
  if (!s) return;
  openDrawer('Detail Jadwal Sesi', `
    <div class="space-y-4">
      <div class="p-5 rounded-2xl ${(COURSE_THEMES[s.theme] || COURSE_THEMES.indigo).bg}">
        <span class="text-[11.5px] font-bold text-indigo-700 uppercase">Tanggal ${s.day}</span>
        <h4 class="text-[19px] font-extrabold text-slate-900 mt-1">${escapeHtml(s.title)}</h4>
        <p class="text-[13px] text-slate-600 mt-1">${escapeHtml(s.timeRange)}</p>
      </div>
      <div class="space-y-2.5 text-[13px]">
        <div class="flex justify-between py-2 border-b border-slate-100"><span class="text-slate-400">Kursus</span><span class="font-bold text-slate-900">${escapeHtml(s.course)}</span></div>
        <div class="flex justify-between py-2 border-b border-slate-100"><span class="text-slate-400">Mentor</span><span class="font-bold text-slate-900">${escapeHtml(s.mentor)}</span></div>
        <div class="flex justify-between py-2 border-b border-slate-100"><span class="text-slate-400">Ruang</span><span class="font-bold text-slate-900">${escapeHtml(s.room)}</span></div>
      </div>
      <div class="flex gap-2.5 pt-2">
        <button type="button" onclick="skillora.closeDrawer(); skillora.openScheduleModal('${s.id}')" class="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-[13px] font-bold">Edit Jadwal</button>
        <button type="button" onclick="skillora.closeDrawer(); skillora.deleteSchedule('${s.id}')" class="px-4 py-2.5 rounded-xl border border-rose-200 text-rose-600 text-[13px] font-bold">Hapus</button>
      </div>
    </div>
  `);
}

function openScheduleModal(editId = null) {
  const s = editId ? state.schedule.find(x => x.id === editId) : null;
  openModal(s ? 'Edit Sesi Jadwal' : 'Tambah Sesi Jadwal', `
    <form onsubmit="skillora.submitScheduleForm(event, '${editId || ''}')" class="space-y-4">
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Judul Sesi *</label>
        <input id="sfTitle" type="text" required value="${s ? escapeHtml(s.title) : ''}" placeholder="Misal: Design Critique" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Tanggal (1-31)</label>
          <input id="sfDay" type="number" min="1" max="31" required value="${s ? s.day : selectedDay}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Waktu *</label>
          <input id="sfTime" type="text" required value="${s ? escapeHtml(s.timeRange) : '2:00 - 3:00 PM'}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Kursus</label>
          <input id="sfCourse" type="text" required value="${s ? escapeHtml(s.course) : 'UI fundamentals'}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Warna</label>
          <select id="sfTheme" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
            <option value="indigo" ${s && s.theme === 'indigo' ? 'selected' : ''}>Indigo</option>
            <option value="sky" ${s && s.theme === 'sky' ? 'selected' : ''}>Sky</option>
            <option value="emerald" ${s && s.theme === 'emerald' ? 'selected' : ''}>Emerald</option>
          </select>
        </div>
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700">Simpan Sesi</button>
      </div>
    </form>
  `);
}

function submitScheduleForm(e, editId) {
  e.preventDefault();
  const title = document.getElementById('sfTitle').value.trim();
  const day = Math.min(31, Math.max(1, Number(document.getElementById('sfDay').value) || selectedDay));
  const timeRange = document.getElementById('sfTime').value.trim();
  const course = document.getElementById('sfCourse').value.trim();
  const theme = document.getElementById('sfTheme').value;

  if (editId) {
    const idx = state.schedule.findIndex(x => x.id === editId);
    if (idx > -1) state.schedule[idx] = { ...state.schedule[idx], title, day, timeRange, course, theme };
  } else {
    state.schedule.push({ id: 'sch-' + Date.now(), title, day, startHour: 14, timeRange, durationHours: 1, course, theme, mentor: 'Bima Pratama', room: 'Studio Live A' });
  }
  selectedDay = day;
  saveState();
  closeModal();
  renderCurrentView();
  showToast('Jadwal berhasil disimpan.', 'success');
}

function deleteSchedule(id) {
  state.schedule = state.schedule.filter(x => x.id !== id);
  saveState();
  renderCurrentView();
  showToast('Sesi jadwal dihapus.', 'info');
}

// --- ACTIVITY CRUD ---
function openActivityModal(editId = null) {
  const a = editId ? state.activities.find(x => x.id === editId) : null;
  openModal(a ? 'Edit Log Aktivitas' : 'Catat Sesi Belajar', `
    <form onsubmit="skillora.submitActivityForm(event, '${editId || ''}')" class="space-y-4">
      <div>
        <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Judul Aktivitas *</label>
        <input id="actTitle" type="text" required value="${a ? escapeHtml(a.title) : ''}" placeholder="Misal: Praktik Prototyping Figma" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Kursus</label>
          <input id="actCourse" type="text" required value="${a ? escapeHtml(a.course) : 'UI fundamentals'}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Kategori</label>
          <select id="actCat" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]">
            ${['Interface Design', 'UX Strategy', 'Data & AI', 'Interaction'].map(c => `<option value="${c}" ${a && a.category === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Durasi (Jam)</label>
          <input id="actHours" type="number" step="0.5" min="0.5" required value="${a ? a.hours : 2}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
        <div>
          <label class="block text-[12.5px] font-bold text-slate-700 mb-1">Skor (0-100)</label>
          <input id="actScore" type="number" min="0" max="100" required value="${a ? a.score : 95}" class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-[13.5px]" />
        </div>
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Batal</button>
        <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 text-white text-[13px] font-bold">Simpan</button>
      </div>
    </form>
  `);
}

function submitActivityForm(e, editId) {
  e.preventDefault();
  const title = document.getElementById('actTitle').value.trim();
  const course = document.getElementById('actCourse').value.trim();
  const category = document.getElementById('actCat').value;
  const hours = Math.max(0.5, Number(document.getElementById('actHours').value) || 1);
  const score = Math.min(100, Math.max(0, Number(document.getElementById('actScore').value) || 0));
  if (editId) {
    const idx = state.activities.findIndex(x => x.id === editId);
    if (idx > -1) state.activities[idx] = { ...state.activities[idx], title, course, category, hours, score };
  } else {
    state.activities.unshift({ id: 'act-' + Date.now(), date: '25 Dec 2026', title, course, category, hours, score, status: 'Completed' });
  }
  saveState();
  closeModal();
  renderCurrentView();
  showToast('Log aktivitas berhasil disimpan.', 'success');
}

function deleteActivity(id) {
  state.activities = state.activities.filter(x => x.id !== id);
  tableState.activity.selected.delete(id);
  saveState();
  renderCurrentView();
  showToast('Log aktivitas dihapus.', 'info');
}

function bulkDeleteActivities() {
  const ids = tableState.activity.selected;
  state.activities = state.activities.filter(a => !ids.has(a.id));
  ids.clear();
  saveState();
  renderCurrentView();
  showToast('Log terpilih dihapus.', 'info');
}

// --- PREMIUM & RESET MODALS ---
function openPremiumModal() {
  openModal('Upgrade ke Skillora Pro', `
    <div class="space-y-4">
      <div class="p-5 rounded-2xl bg-gradient-to-br from-indigo-600 to-indigo-800 text-white">
        <span class="text-[11px] font-bold uppercase tracking-widest bg-white/15 px-2.5 py-1 rounded-full">Skillora Pro</span>
        <h4 class="text-[22px] font-extrabold mt-2">Rp 149.000 <span class="text-[13px] font-medium text-indigo-200">/ bulan</span></h4>
        <p class="text-[12.5px] text-indigo-100 mt-1">Buka seluruh jalur belajar Data, UX, dan UI tanpa batas.</p>
      </div>
      <ul class="space-y-2.5 text-[13px] text-slate-600">
        <li class="flex items-center gap-2"><i data-lucide="check" class="w-4 h-4 text-emerald-500"></i> 120+ kursus premium & proyek portofolio nyata</li>
        <li class="flex items-center gap-2"><i data-lucide="check" class="w-4 h-4 text-emerald-500"></i> Review tugas 1-on-1 bersama mentor senior</li>
        <li class="flex items-center gap-2"><i data-lucide="check" class="w-4 h-4 text-emerald-500"></i> Sertifikat digital terverifikasi & analitik mendalam</li>
      </ul>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Nanti Saja</button>
        <button type="button" onclick="skillora.activatePremium()" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-bold">Aktifkan Trial 14 Hari</button>
      </div>
    </div>
  `);
}

function activatePremium() {
  state.user.plan = 'Pro (Trial 14 Hari)';
  saveState();
  closeModal();
  if (currentView === 'settings') renderCurrentView();
  showToast('Selamat! Skillora Pro Trial 14 hari telah aktif.', 'success');
}

function openConfirmResetModal() {
  openModal('Reset Data Default?', `
    <p class="text-[13.5px] text-slate-600">Semua perubahan kursus, tugas, jadwal, dan pesan akan dikembalikan ke data awal Skillora.</p>
    <div class="flex justify-end gap-2 mt-5">
      <button type="button" onclick="skillora.closeModal()" class="px-4 py-2 rounded-xl border border-slate-200 text-[13px] font-semibold">Batal</button>
      <button type="button" onclick="skillora.resetAllData()" class="px-5 py-2 rounded-xl bg-rose-600 text-white text-[13px] font-bold hover:bg-rose-700">Ya, Reset Semua</button>
    </div>
  `);
}

function resetAllData() {
  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  state = getDefaultState();
  saveState();
  closeModal();
  renderCurrentView();
  showToast('Data berhasil dikembalikan ke pengaturan default.', 'success');
}

// =========================================================================
// 8. BOOTSTRAP
// =========================================================================
document.addEventListener('DOMContentLoaded', () => {
  renderCurrentView();
});

function setActivityChartRange(range) {
  activityChartRange = range;
  renderCurrentView();
}

function openScheduleSearchResult(day) {
  closeAllDropdowns();
  selectedDay = day;
  navigateTo('dashboard');
}

// The HTML shell and dynamic views use this namespace for their inline handlers.
window.skillora = {
  activatePremium,
  bulkCompleteAssignments,
  bulkDeleteActivities,
  bulkDeleteAssignments,
  bulkDeleteCourses,
  changeCalendarMonth,
  changeTablePage,
  closeAllDropdowns,
  closeDrawer,
  closeMobileSidebar,
  closeModal,
  confirmDeleteAssignment,
  confirmDeleteCourse,
  deleteActivity,
  deleteAssignment,
  deleteCourse,
  deleteMessageThread,
  deleteSchedule,
  handleAvatarError,
  handleGlobalSearch,
  handleOverlayClick,
  incrementCourseLesson,
  markAllNotificationsRead,
  markNotificationRead,
  navigateTo,
  openActivityModal,
  openAssignmentDetail,
  openAssignmentModal,
  openConfirmResetModal,
  openCourseDetail,
  openCourseModal,
  openMobileSidebar,
  openNewMessageModal,
  openPremiumModal,
  openScheduleDetail,
  openScheduleModal,
  openScheduleSearchResult,
  renderCurrentView,
  resetAllData,
  resetDashAssignFilter,
  saveSettingsForm,
  selectCalendarDay,
  selectMessageThread,
  sendReplyMessage,
  setActivityChartRange,
  setDashboardChartRange,
  sortTable,
  submitActivityForm,
  submitAssignmentForm,
  submitCourseForm,
  submitNewMessage,
  submitScheduleForm,
  tableState,
  toggleAssignmentStatus,
  toggleDropdown,
  toggleGlobalSearch,
  toggleSelectAllAssignments,
  toggleSelectAllGeneric,
  toggleSelectAssignment,
  toggleSelectGeneric,
  toggleSidebarCollapse,
  updateDashAssignFilter,
};
