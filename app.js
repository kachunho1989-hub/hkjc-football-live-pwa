import { fetchAllHKJCMatches } from './api.js';

const STORAGE = {
  STARRED: 'hkjc_fb_starred_v1',
  SETTINGS: 'hkjc_fb_settings_v1',
};

const state = {
  matches: [],
  prevScores: new Map(), // matchId -> "h:a" for goal flash detection
  flashedIds: new Set(),
  updatedAt: null,
  loading: false,

  activeTab: 'live', // 'live' | 'starred' | 'schedule' | 'finished'
  liveOnly: false,
  searchQuery: '',
  selectedLeagues: new Set(), // empty = all leagues

  starred: new Set(loadJSON(STORAGE.STARRED, [])),
  settings: {
    theme: 'light',
    refreshSec: 20,
    showId: false,
    goalFlash: true,
    ...loadJSON(STORAGE.SETTINGS, {}),
  },

  countdown: 20,
  timerId: null,
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore
  }
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const $ = (id) => document.getElementById(id);
const els = {
  livePill: $('live-pill'),
  liveCountText: $('live-count-text'),
  btnOpenSettings: $('btn-open-settings'),
  btnOpenFilter: $('btn-open-filter'),
  filterBadge: $('filter-badge'),
  searchDrawer: $('search-drawer'),
  searchInput: $('search-input'),
  btnClearSearch: $('btn-clear-search'),
  subTabs: $('sub-tabs'),
  starCount: $('star-count'),
  statusText: $('status-text'),
  autoTimer: $('auto-timer'),
  matchList: $('match-list'),

  navSearch: $('nav-search'),
  navFilter: $('nav-filter'),
  navRefresh: $('nav-refresh'),
  refreshSvg: $('refresh-svg'),
  navLiveOnly: $('nav-live-only'),
  navSettings: $('nav-settings'),

  sheetBackdrop: $('sheet-backdrop'),
  detailSheet: $('detail-sheet'),
  detailSheetBody: $('detail-sheet-body'),
  filterSheet: $('filter-sheet'),
  leagueFilterGrid: $('league-filter-grid'),
  btnFilterAll: $('btn-filter-all'),
  btnFilterNone: $('btn-filter-none'),
  btnFilterApply: $('btn-filter-apply'),
  settingsSheet: $('settings-sheet'),
  btnCloseSettings: $('btn-close-settings'),
  segTheme: $('seg-theme'),
  segInterval: $('seg-interval'),
  chkShowId: $('chk-show-id'),
  chkGoalFlash: $('chk-goal-flash'),
  toast: $('toast'),
};

// ============================================================================
// UI Helpers
// ============================================================================
let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2000);
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.settings.theme);
  els.segTheme.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === state.settings.theme);
  });
}

function openSheet(sheetEl) {
  closeAllSheets();
  els.sheetBackdrop.classList.remove('hidden');
  sheetEl.classList.remove('hidden');
}

function closeAllSheets() {
  els.sheetBackdrop.classList.add('hidden');
  els.detailSheet.classList.add('hidden');
  els.filterSheet.classList.add('hidden');
  els.settingsSheet.classList.add('hidden');
}

function updateStarCount() {
  const count = state.starred.size;
  if (count > 0) {
    els.starCount.textContent = `(${count})`;
    els.starCount.classList.remove('hidden');
  } else {
    els.starCount.classList.add('hidden');
  }
}

// ============================================================================
// Data Loading & Goal Flash Detection
// ============================================================================
async function refreshMatches(manual = false) {
  if (state.loading) return;
  state.loading = true;
  els.refreshSvg.classList.add('spin');

  if (state.matches.length === 0) {
    els.matchList.innerHTML = `<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div>`;
  }

  try {
    const { matches, updatedAt } = await fetchAllHKJCMatches();

    // Detect score changes for goal flash
    state.flashedIds.clear();
    if (state.prevScores.size > 0 && state.settings.goalFlash) {
      for (const m of matches) {
        if (m.homeScore !== null && m.awayScore !== null) {
          const cur = `${m.homeScore}:${m.awayScore}`;
          const prev = state.prevScores.get(m.id);
          if (prev && prev !== cur) {
            state.flashedIds.add(m.id);
          }
        }
      }
    }
    state.prevScores.clear();
    for (const m of matches) {
      if (m.homeScore !== null && m.awayScore !== null) {
        state.prevScores.set(m.id, `${m.homeScore}:${m.awayScore}`);
      }
    }

    state.matches = matches;
    state.updatedAt = updatedAt;

    const liveCount = matches.filter((m) => m.isLive).length;
    if (liveCount > 0) {
      els.liveCountText.textContent = `${liveCount} 場進行中`;
      els.livePill.classList.remove('hidden');
    } else {
      els.livePill.classList.add('hidden');
    }

    const hh = String(updatedAt.getHours()).padStart(2, '0');
    const mm = String(updatedAt.getMinutes()).padStart(2, '0');
    const ss = String(updatedAt.getSeconds()).padStart(2, '0');
    els.statusText.textContent = `馬會共 ${matches.length} 場賽事 · 更新於 ${hh}:${mm}:${ss}`;

    renderMatchList();
    if (manual) showToast('已更新馬會最新比分');
  } catch (err) {
    els.statusText.textContent = '無法連接馬會伺服器，請稍後重試';
    if (state.matches.length === 0) {
      els.matchList.innerHTML = `<div class="empty-box"><p>未能載入馬會賽事資料，請按下方「刷新」重試。</p></div>`;
    }
  } finally {
    state.loading = false;
    els.refreshSvg.classList.remove('spin');
    resetCountdown();
  }
}

function resetCountdown() {
  clearInterval(state.timerId);
  const sec = Number(state.settings.refreshSec);
  if (!sec || sec <= 0) {
    els.autoTimer.textContent = '手動';
    return;
  }
  state.countdown = sec;
  els.autoTimer.textContent = `${state.countdown}s`;
  state.timerId = setInterval(() => {
    if (document.hidden) return;
    state.countdown -= 1;
    if (state.countdown <= 0) {
      refreshMatches(false);
    } else {
      els.autoTimer.textContent = `${state.countdown}s`;
    }
  }, 1000);
}

// ============================================================================
// Filtering & Sorting
// ============================================================================
function getVisibleMatches() {
  const q = state.searchQuery.trim().toLowerCase();
  const now = Date.now();

  let list = state.matches.filter((m) => {
    if (state.selectedLeagues.size > 0 && !state.selectedLeagues.has(m.leagueShort)) {
      return false;
    }
    if (state.liveOnly && !m.isLive) {
      return false;
    }
    if (q) {
      const hay = `${m.homeCh} ${m.homeEn} ${m.awayCh} ${m.awayEn} ${m.leagueShort} ${m.leagueNameCh} ${m.frontEndId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (state.activeTab === 'starred') {
      return state.starred.has(m.id);
    }
    if (state.activeTab === 'schedule') {
      return m.isUpcoming;
    }
    if (state.activeTab === 'finished') {
      return m.isFinished;
    }
    // 'live' (即時): Show all LIVE matches + matches within [-14h, +18h] of now (today's scoreboard)
    if (m.isLive) return true;
    const diffH = (m.kickOffTs - now) / 3600000;
    return diffH >= -14 && diffH <= 18;
  });

  if (state.activeTab === 'finished') {
    list.sort((a, b) => b.kickOffTs - a.kickOffTs);
  } else if (state.activeTab === 'schedule') {
    list.sort((a, b) => a.kickOffTs - b.kickOffTs);
  } else {
    // 'live' & 'starred': Live first, then upcoming soonest, then recently finished
    const rank = (m) => (m.isLive ? 0 : m.isFinished ? 1 : 2);
    list.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      if (ra === 1) return b.kickOffTs - a.kickOffTs; // Most recently finished first
      return a.kickOffTs - b.kickOffTs;
    });
  }

  return list;
}

// ============================================================================
// Rendering Match Rows
// ============================================================================
function renderMatchRow(m) {
  const isStarred = state.starred.has(m.id);
  const flashCls = state.flashedIds.has(m.id) ? 'goal-flash' : '';

  const stCls =
    m.statusCode === 'LIVE'
      ? 'st-live'
      : m.statusCode === 'HT'
      ? 'st-ht'
      : m.statusCode === 'FT'
      ? 'st-ft'
      : 'st-pre';

  const scoreHtml =
    m.homeScore !== null && m.awayScore !== null
      ? `<div class="score-center ${m.isLive ? 'live-score' : ''}">${m.homeScore}:${m.awayScore}</div>`
      : `<div class="score-center pre-score">VS</div>`;

  const htHtml =
    m.htHome !== null && m.htAway !== null
      ? `<span class="ht-score">半:${m.htHome}:${m.htAway}</span>`
      : `<span></span>`;

  const cornerHtml =
    m.homeCorner !== null && m.awayCorner !== null
      ? `<span class="corner-box"><span class="corner-icon">◺</span>${m.homeCorner}-${m.awayCorner}</span>`
      : '';

  const idTag = state.settings.showId && m.frontEndId ? `<span class="hkjc-id-tag">${esc(m.frontEndId)}</span>` : '';
  const inplayTag = m.isLive && m.hasInplay ? `<span class="inplay-mini">走地</span>` : '';
  const extraNote =
    m.extraHome !== null && m.extraAway !== null
      ? `<div class="row-extra-note">加時 [${m.extraHome}-${m.extraAway}]</div>`
      : '';

  return `
    <article class="match-row ${flashCls}" data-match-id="${esc(m.id)}">
      <button class="row-star ${isStarred ? 'starred' : ''}" data-star-id="${esc(m.id)}" aria-label="關注賽事">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="${isStarred ? 'currentColor' : 'currentColor'}" opacity="${isStarred ? '1' : '0.45'}">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
        </svg>
      </button>
      <div class="row-body">
        <div class="row-meta-grid">
          <div class="meta-left">
            ${idTag}
            <span class="league-label" style="color:${m.leagueColor}">${esc(m.leagueShort)}</span>
            <span class="ko-time">${esc(m.kickOffHM)}</span>
          </div>
          <div class="meta-center ${stCls}">${esc(m.statusLabel)}</div>
          <div class="meta-right">
            ${htHtml}
            ${cornerHtml}
          </div>
        </div>
        <div class="row-score-grid">
          <div class="team-home">${esc(m.homeCh)}</div>
          ${scoreHtml}
          <div class="team-away"><span class="team-name-txt">${esc(m.awayCh)}</span>${inplayTag}</div>
        </div>
        ${extraNote}
      </div>
    </article>
  `;
}

function renderMatchList() {
  const list = getVisibleMatches();

  if (list.length === 0) {
    let msg = '暫時沒有符合條件的馬會賽事';
    if (state.activeTab === 'starred') msg = '尚未關注任何賽事，點擊左邊 ★ 即可加入關注';
    else if (state.liveOnly) msg = '目前沒有正在進行中的馬會賽事';
    els.matchList.innerHTML = `<div class="empty-box"><p>${esc(msg)}</p></div>`;
    return;
  }

  // Group by date divider in Schedule / Finished tabs
  if (state.activeTab === 'schedule' || state.activeTab === 'finished') {
    let html = '';
    let lastDate = '';
    for (const m of list) {
      if (m.kickOffFullDate && m.kickOffFullDate !== lastDate) {
        lastDate = m.kickOffFullDate;
        html += `<div class="date-divider">${esc(formatDateHeading(lastDate))}</div>`;
      }
      html += renderMatchRow(m);
    }
    els.matchList.innerHTML = html;
    return;
  }

  els.matchList.innerHTML = list.map(renderMatchRow).join('');
}

function formatDateHeading(dateStr) {
  const d = new Date(`${dateStr}T00:00:00+08:00`);
  const days = ['日', '一', '二', '三', '四', '五', '六'];
  const dow = days[d.getUTCDay()] || '';
  return `${dateStr} (星期${dow})`;
}

// ============================================================================
// Match Detail Sheet & League Filter Sheet
// ============================================================================
function openMatchDetail(matchId) {
  const m = state.matches.find((x) => x.id === matchId);
  if (!m) return;

  const scoreStr = m.homeScore !== null && m.awayScore !== null ? `${m.homeScore} : ${m.awayScore}` : 'VS';
  const htStr = m.htHome !== null && m.htAway !== null ? `${m.htHome} : ${m.htAway}` : '—';
  const cornerStr = m.homeCorner !== null && m.awayCorner !== null ? `${m.homeCorner} - ${m.awayCorner}` : '—';
  const tvStr = m.tvChannels.length ? m.tvChannels.join(' / ') : '—';

  const oddsHtml = m.hadOdds
    ? `
      <div class="odds-strip">
        <div class="odds-cell"><span>主勝</span><strong>${esc(m.hadOdds.H || '—')}</strong></div>
        <div class="odds-cell"><span>和局</span><strong>${esc(m.hadOdds.D || '—')}</strong></div>
        <div class="odds-cell"><span>客勝</span><strong>${esc(m.hadOdds.A || '—')}</strong></div>
      </div>
    `
    : '';

  els.detailSheetBody.innerHTML = `
    <div class="detail-top-meta">
      <span style="color:${m.leagueColor};font-weight:700;">${esc(m.leagueNameCh || m.leagueShort)}</span>
      <span>${esc(m.frontEndId)} · ${esc(m.kickOffDateStr)} ${esc(m.kickOffHM)}</span>
    </div>
    <div class="detail-scoreboard">
      <div class="detail-team">
        <div class="detail-team-ch">${esc(m.homeCh)}</div>
        <div class="detail-team-en">${esc(m.homeEn)}</div>
      </div>
      <div class="detail-score-box">
        <div class="detail-big-score ${m.isLive ? 'live' : ''}">${scoreStr}</div>
        <span class="detail-status-pill">${esc(m.statusSub)} ${m.isLive ? `(${esc(m.statusLabel)})` : ''}</span>
      </div>
      <div class="detail-team">
        <div class="detail-team-ch">${esc(m.awayCh)}</div>
        <div class="detail-team-en">${esc(m.awayEn)}</div>
      </div>
    </div>
    <div class="detail-stats-grid">
      <div class="detail-stat-card"><span>半場比數</span><strong>${htStr}</strong></div>
      <div class="detail-stat-card"><span>角球數</span><strong>◺ ${cornerStr}</strong></div>
      <div class="detail-stat-card"><span>走地投注</span><strong>${m.hasInplay ? '支援' : '無'}</strong></div>
      <div class="detail-stat-card"><span>直播頻道</span><strong>${esc(tvStr)}</strong></div>
    </div>
    ${oddsHtml}
  `;

  openSheet(els.detailSheet);
}

function openLeagueFilter() {
  const counts = new Map();
  for (const m of state.matches) {
    counts.set(m.leagueShort, (counts.get(m.leagueShort) || 0) + 1);
  }
  const leagues = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);

  els.leagueFilterGrid.innerHTML = leagues
    .map(([name, cnt]) => {
      const sel = state.selectedLeagues.has(name);
      return `
        <button class="league-chip ${sel ? 'selected' : ''}" data-league="${esc(name)}">
          <span>${esc(name)}</span>
          <span class="league-chip-count">${cnt}</span>
        </button>
      `;
    })
    .join('');

  openSheet(els.filterSheet);
}

// ============================================================================
// Event Binding
// ============================================================================
function bindEvents() {
  // Top 4 Tabs
  els.subTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.sub-tab');
    if (!btn) return;
    state.activeTab = btn.dataset.tab;
    els.subTabs.querySelectorAll('.sub-tab').forEach((t) => t.classList.toggle('active', t === btn));
    renderMatchList();
  });

  // Match row click (Star vs Detail)
  els.matchList.addEventListener('click', (e) => {
    const starBtn = e.target.closest('[data-star-id]');
    if (starBtn) {
      e.stopPropagation();
      const id = starBtn.dataset.starId;
      if (state.starred.has(id)) {
        state.starred.delete(id);
        showToast('已取消關注');
      } else {
        state.starred.add(id);
        showToast('已加入關注');
      }
      saveJSON(STORAGE.STARRED, Array.from(state.starred));
      updateStarCount();
      renderMatchList();
      return;
    }

    const row = e.target.closest('[data-match-id]');
    if (row) {
      openMatchDetail(row.dataset.matchId);
    }
  });

  // Bottom bar buttons
  els.navSearch.addEventListener('click', () => {
    const willOpen = els.searchDrawer.classList.contains('hidden');
    els.searchDrawer.classList.toggle('hidden', !willOpen);
    els.navSearch.classList.toggle('active', willOpen);
    if (willOpen) els.searchInput.focus();
  });

  els.searchInput.addEventListener('input', () => {
    state.searchQuery = els.searchInput.value;
    els.btnClearSearch.classList.toggle('hidden', state.searchQuery === '');
    renderMatchList();
  });

  els.btnClearSearch.addEventListener('click', () => {
    els.searchInput.value = '';
    state.searchQuery = '';
    els.btnClearSearch.classList.add('hidden');
    renderMatchList();
  });

  els.navRefresh.addEventListener('click', () => refreshMatches(true));

  els.navLiveOnly.addEventListener('click', () => {
    state.liveOnly = !state.liveOnly;
    els.navLiveOnly.classList.toggle('active', state.liveOnly);
    showToast(state.liveOnly ? '只顯示進行中賽事' : '顯示全部賽事');
    renderMatchList();
  });

  // Filter sheet
  els.btnOpenFilter.addEventListener('click', openLeagueFilter);
  els.navFilter.addEventListener('click', openLeagueFilter);

  els.leagueFilterGrid.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-league]');
    if (!chip) return;
    const lg = chip.dataset.league;
    if (state.selectedLeagues.has(lg)) {
      state.selectedLeagues.delete(lg);
      chip.classList.remove('selected');
    } else {
      state.selectedLeagues.add(lg);
      chip.classList.add('selected');
    }
  });

  els.btnFilterAll.addEventListener('click', () => {
    state.selectedLeagues.clear();
    els.leagueFilterGrid.querySelectorAll('.league-chip').forEach((c) => c.classList.remove('selected'));
  });

  els.btnFilterNone.addEventListener('click', () => {
    state.selectedLeagues.clear();
    els.leagueFilterGrid.querySelectorAll('.league-chip').forEach((c) => c.classList.remove('selected'));
  });

  els.btnFilterApply.addEventListener('click', () => {
    els.filterBadge.classList.toggle('hidden', state.selectedLeagues.size === 0);
    els.navFilter.classList.toggle('active', state.selectedLeagues.size > 0);
    closeAllSheets();
    renderMatchList();
  });

  // Settings sheet
  els.btnOpenSettings.addEventListener('click', () => openSheet(els.settingsSheet));
  els.navSettings.addEventListener('click', () => openSheet(els.settingsSheet));
  els.btnCloseSettings.addEventListener('click', closeAllSheets);
  els.sheetBackdrop.addEventListener('click', closeAllSheets);

  els.segTheme.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    state.settings.theme = btn.dataset.val;
    saveJSON(STORAGE.SETTINGS, state.settings);
    applyTheme();
  });

  els.segInterval.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    state.settings.refreshSec = Number(btn.dataset.val);
    saveJSON(STORAGE.SETTINGS, state.settings);
    els.segInterval.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.val) === state.settings.refreshSec);
    });
    resetCountdown();
  });

  els.chkShowId.addEventListener('change', () => {
    state.settings.showId = els.chkShowId.checked;
    saveJSON(STORAGE.SETTINGS, state.settings);
    renderMatchList();
  });

  els.chkGoalFlash.addEventListener('change', () => {
    state.settings.goalFlash = els.chkGoalFlash.checked;
    saveJSON(STORAGE.SETTINGS, state.settings);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshMatches(false);
  });
}

// ============================================================================
// Bootstrap
// ============================================================================
function init() {
  applyTheme();
  els.chkShowId.checked = Boolean(state.settings.showId);
  els.chkGoalFlash.checked = Boolean(state.settings.goalFlash);
  els.segInterval.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.val) === state.settings.refreshSec);
  });
  updateStarCount();
  bindEvents();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  refreshMatches(false);
}

init();
