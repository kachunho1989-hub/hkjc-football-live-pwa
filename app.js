import { fetchAllHKJCMatches, fetchLiveOnlyMatches } from './api.js';
import { fetchMatchDetailStats, enrichMatchesLiveFromFeed } from './statsApi.js';

const STORAGE = {
  STARRED: 'hkjc_fb_starred_v1',
  SETTINGS: 'hkjc_fb_settings_v1',
};

const state = {
  matches: [],
  prevScores: new Map(), // matchId -> { h, a } for per-side goal detection
  goalEvents: new Map(), // matchId -> { side: 'home'|'away'|'both', until: ts }
  updatedAt: null,
  lastFullFetchAt: 0,
  lastDetailFetchAt: 0,
  loading: false,

  activeTab: 'live', // 'live' | 'starred' | 'schedule' | 'finished'
  liveOnly: false,
  searchQuery: '',
  selectedLeagues: new Set(), // empty = all leagues

  // Full-screen Match Detail state
  detailMatchId: null,
  detailTab: 'events', // 'events' (賽況) | 'standings' (統計)
  detailData: null,
  detailLoading: false,
  detailEventMode: 'all', // 'all' | 'important'
  detailStatMode: 'all', // 'important' | 'all'
  h2hSameVenue: false,
  homeSameVenue: false,
  awaySameVenue: false,

  starred: new Set(loadJSON(STORAGE.STARRED, [])),
  settings: {
    theme: 'light',
    refreshSec: 1,
    showId: false,
    goalFlash: true,
    goalSound: true,
    ...loadJSON(STORAGE.SETTINGS, {}),
  },

  countdown: 1,
  timerId: null,
  testSideToggle: false,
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

  // Full-screen Match Detail Page
  detailPage: $('match-detail-page'),
  btnDetailBack: $('btn-detail-back'),
  detailLeagueTitle: $('detail-league-title'),
  btnDetailStar: $('btn-detail-star'),
  btnDetailRefresh: $('btn-detail-refresh'),
  detailRefreshSvg: $('detail-refresh-svg'),
  detailMetaLine: $('detail-meta-line'),
  detailHeroScore: $('detail-hero-score'),
  detailHeroSub: $('detail-hero-sub'),
  detailTabs: $('detail-tabs'),
  detailPageBody: $('detail-page-body'),

  sheetBackdrop: $('sheet-backdrop'),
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
  chkGoalSound: $('chk-goal-sound'),
  btnTestGoal: $('btn-test-goal'),
  goalBannerStack: $('goal-banner-stack'),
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
// 7M-Style Goal Alert (Sound + Red Team Highlight + Floating Banner)
// ============================================================================
function playGoalChime() {
  if (!state.settings.goalSound) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    // Crisp 2-tone football broadcast chime (G5 -> C6)
    const freqs = [784, 1046.5];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.45);
    });
  } catch {
    // Ignore autoplay restriction before user interaction
  }
}

function showGoalBanner(m, side, isDemo = false) {
  const homeCls = side === 'home' || side === 'both' ? 'goal-scorer-red' : '';
  const awayCls = side === 'away' || side === 'both' ? 'goal-scorer-red' : '';
  const scoreH = m.homeScore !== null ? m.homeScore : 0;
  const scoreA = m.awayScore !== null ? m.awayScore : 0;

  const banner = document.createElement('div');
  banner.className = 'goal-banner';
  banner.innerHTML = `
    <div class="goal-banner-left">
      <div class="goal-banner-tag">
        <span>⚽ 入球！${isDemo ? '(試玩)' : ''}</span>
        <span>${esc(m.leagueShort)}</span>
        <span>${esc(m.statusLabel)}</span>
      </div>
      <div class="goal-banner-teams">
        <span class="${homeCls}">${esc(m.homeCh)}</span>
        <span class="goal-banner-score">${scoreH}:${scoreA}</span>
        <span class="${awayCls}">${esc(m.awayCh)}</span>
      </div>
    </div>
    <button class="goal-banner-close" aria-label="關閉">✕</button>
  `;

  banner.querySelector('.goal-banner-close').addEventListener('click', () => banner.remove());
  els.goalBannerStack.appendChild(banner);

  // Keep at most 2 banners stacked
  while (els.goalBannerStack.children.length > 2) {
    els.goalBannerStack.firstElementChild.remove();
  }
  setTimeout(() => banner.remove(), 10000);
}

function registerGoalEvent(m, side, durationMs = 30000, isDemo = false) {
  const until = Date.now() + durationMs;
  state.goalEvents.set(m.id, { side, until });
  playGoalChime();
  showGoalBanner(m, side, isDemo);

  setTimeout(() => {
    const ev = state.goalEvents.get(m.id);
    if (ev && ev.until <= Date.now()) {
      state.goalEvents.delete(m.id);
      renderMatchList();
    }
  }, durationMs + 100);
}

// ============================================================================
// Data Loading & Goal Flash Detection (Smart 1s Live-Only + 60s Full Sync)
// ============================================================================
async function refreshMatches(manual = false) {
  if (state.loading) return;
  state.loading = true;

  const needFull = manual || state.matches.length === 0 || Date.now() - state.lastFullFetchAt >= 60000;
  if (manual || state.matches.length === 0) {
    els.refreshSvg.classList.add('spin');
  }

  if (state.matches.length === 0) {
    els.matchList.innerHTML = `<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div>`;
  }

  try {
    let matches;
    let updatedAt;

    if (needFull) {
      const res = await fetchAllHKJCMatches();
      // Preserve existing red card counts until background enrichment finishes
      const oldRedMap = new Map(state.matches.map((x) => [x.id, { hr: x.homeRed || 0, ar: x.awayRed || 0 }]));
      for (const m of res.matches) {
        const old = oldRedMap.get(m.id);
        if (old) {
          m.homeRed = old.hr;
          m.awayRed = old.ar;
        }
      }
      matches = res.matches;
      updatedAt = res.updatedAt;
      state.lastFullFetchAt = Date.now();
    } else {
      // Fast 1-second live-only update (1 tiny request!)
      const res = await fetchLiveOnlyMatches();
      updatedAt = res.updatedAt;
      const byId = new Map(state.matches.map((m) => [m.id, m]));
      for (const liveM of res.matches) {
        const existing = byId.get(liveM.id);
        if (existing) {
          byId.set(liveM.id, {
            ...existing,
            ...liveM,
            htHome: existing.htHome,
            htAway: existing.htAway,
            homeRed: existing.homeRed || 0,
            awayRed: existing.awayRed || 0,
          });
        } else {
          byId.set(liveM.id, liveM);
        }
      }
      matches = Array.from(byId.values());
    }

    // Overlay real-time scores, exact match clocks, HT scores & red cards from live Opta/ESPN feed
    // (HKJC is used to filter which matches are available; live feed gives accurate real-time scores/clocks!)
    await enrichMatchesLiveFromFeed(matches, manual).catch(() => {});

    // Prune expired goal events
    const nowTs = Date.now();
    for (const [id, ev] of state.goalEvents.entries()) {
      if (ev.until <= nowTs) state.goalEvents.delete(id);
    }

    // Detect per-side score increases (7M style: highlight exact scoring team in red!)
    if (state.prevScores.size > 0 && state.settings.goalFlash) {
      for (const m of matches) {
        if (m.homeScore !== null && m.awayScore !== null) {
          const prev = state.prevScores.get(m.id);
          if (prev) {
            const homeScored = m.homeScore > prev.h;
            const awayScored = m.awayScore > prev.a;
            if (homeScored || awayScored) {
              const side = homeScored && awayScored ? 'both' : homeScored ? 'home' : 'away';
              registerGoalEvent(m, side, 30000, false);
            }
          }
        }
      }
    }
    state.prevScores.clear();
    for (const m of matches) {
      if (m.homeScore !== null && m.awayScore !== null) {
        state.prevScores.set(m.id, { h: m.homeScore, a: m.awayScore });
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

    // Keep open detail page score fresh every tick, and full stats every 20s
    if (state.detailMatchId) {
      const dm = state.matches.find((x) => x.id === state.detailMatchId);
      if (dm) renderDetailHero(dm);
      if (Date.now() - state.lastDetailFetchAt >= 20000) {
        state.lastDetailFetchAt = Date.now();
        openMatchDetail(state.detailMatchId, true);
      }
    }
    if (manual) showToast('已更新馬會最新比分');
  } catch (err) {
    if (needFull) {
      els.statusText.textContent = '無法連接馬會伺服器，請稍後重試';
    }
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
  els.autoTimer.textContent = sec === 1 ? '即時 1s' : `${state.countdown}s`;
  state.timerId = setInterval(() => {
    if (document.hidden) return;
    state.countdown -= 1;
    if (state.countdown <= 0) {
      refreshMatches(false);
    } else {
      els.autoTimer.textContent = sec === 1 ? '即時 1s' : `${state.countdown}s`;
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
    // 'live' & 'starred': Live first, then upcoming soonest, then finished at the bottom
    const rank = (m) => (m.isLive ? 0 : m.isUpcoming ? 1 : 2);
    list.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      if (ra === 2) return b.kickOffTs - a.kickOffTs; // Most recently finished first within finished group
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
  const goalEv = state.goalEvents.get(m.id);
  const isGoalActive = Boolean(goalEv && goalEv.until > Date.now());
  const homeScored = isGoalActive && (goalEv.side === 'home' || goalEv.side === 'both');
  const awayScored = isGoalActive && (goalEv.side === 'away' || goalEv.side === 'both');

  const stCls =
    m.statusCode === 'LIVE'
      ? 'st-live'
      : m.statusCode === 'HT'
      ? 'st-ht'
      : m.statusCode === 'FT'
      ? 'st-ft'
      : 'st-pre';

  const scoreColorCls =
    m.statusCode === 'HT' ? 'ht-score-blue' : m.isLive ? 'live-score' : '';

  const scoreHtml =
    m.homeScore !== null && m.awayScore !== null
      ? `<div class="score-center ${scoreColorCls} ${isGoalActive ? 'goal-score-pop' : ''}">${m.homeScore}:${m.awayScore}</div>`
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

  const homeRedBadge = m.homeRed > 0 ? `<span class="red-card-badge" title="紅牌">${m.homeRed}</span>` : '';
  const awayRedBadge = m.awayRed > 0 ? `<span class="red-card-badge" title="紅牌">${m.awayRed}</span>` : '';

  const homeInner = homeScored
    ? `${homeRedBadge}<span class="team-goal-badge"><span class="goal-ball">⚽</span>${esc(m.homeCh)}</span>`
    : `${homeRedBadge}<span class="team-name-txt">${esc(m.homeCh)}</span>`;

  const awayInner = awayScored
    ? `<span class="team-goal-badge">${esc(m.awayCh)}<span class="goal-ball">⚽</span></span>${awayRedBadge}`
    : `<span class="team-name-txt">${esc(m.awayCh)}</span>${awayRedBadge}`;

  return `
    <article class="match-row ${isGoalActive ? 'goal-active' : ''}" data-match-id="${esc(m.id)}">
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
          <div class="team-home">${homeInner}</div>
          ${scoreHtml}
          <div class="team-away">${awayInner}${inplayTag}</div>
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
// Full-Screen Match Detail Page (賽況 & 統計)
// ============================================================================
async function openMatchDetail(matchId, keepTab = false) {
  const m = state.matches.find((x) => x.id === matchId);
  if (!m) return;

  state.detailMatchId = matchId;
  if (!keepTab) {
    state.detailTab = 'events';
    state.detailData = null;
  }
  state.detailLoading = true;

  els.detailPage.classList.remove('hidden');
  els.detailTabs.querySelectorAll('.detail-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.dtab === state.detailTab);
  });

  renderDetailHero(m);
  renderDetailBody(m);

  els.detailRefreshSvg.classList.add('spin');
  try {
    const data = await fetchMatchDetailStats(m);
    if (state.detailMatchId !== matchId) return;
    state.detailData = data;
  } catch {
    if (state.detailMatchId !== matchId) return;
    state.detailData = { matched: false, events: [], stats: [], standings: [], homeStanding: null, awayStanding: null, venue: '' };
  } finally {
    if (state.detailMatchId === matchId) {
      state.detailLoading = false;
      els.detailRefreshSvg.classList.remove('spin');
      const latest = state.matches.find((x) => x.id === matchId) || m;
      renderDetailHero(latest);
      renderDetailBody(latest);
    }
  }
}

function closeMatchDetail() {
  state.detailMatchId = null;
  state.detailData = null;
  els.detailPage.classList.add('hidden');
}

function renderDetailHero(m) {
  els.detailLeagueTitle.textContent = m.leagueNameCh || m.leagueShort;

  const isStarred = state.starred.has(m.id);
  els.btnDetailStar.classList.toggle('starred', isStarred);
  els.btnDetailStar.querySelector('polygon').setAttribute('fill', isStarred ? 'currentColor' : 'none');

  const d = state.detailData;
  const venue = d?.venue ? ` · ${d.venue}` : '';
  els.detailMetaLine.textContent = `${m.kickOffDateStr} ${m.kickOffHM} · ${m.frontEndId}${venue}`;

  const homeLogo = d?.homeLogo ? `<img src="${esc(d.homeLogo)}" alt="" class="hero-team-logo" />` : '';
  const awayLogo = d?.awayLogo ? `<img src="${esc(d.awayLogo)}" alt="" class="hero-team-logo" />` : '';
  const scoreStr = m.homeScore !== null && m.awayScore !== null ? `${m.homeScore} : ${m.awayScore}` : 'VS';

  els.detailHeroScore.innerHTML = `
    <div class="hero-team">
      ${homeLogo}
      <div class="hero-team-name">${esc(m.homeCh)}</div>
    </div>
    <div class="hero-center">
      <div class="hero-score-nums">${scoreStr}</div>
      <span class="hero-clock-pill ${m.isLive ? 'live' : ''}">${esc(m.isLive ? m.statusLabel : m.statusSub)}</span>
    </div>
    <div class="hero-team">
      ${awayLogo}
      <div class="hero-team-name">${esc(m.awayCh)}</div>
    </div>
  `;

  const subParts = [];
  if (m.htHome !== null && m.htAway !== null) subParts.push(`半場 ${m.htHome}:${m.htAway}`);
  if (m.homeCorner !== null && m.awayCorner !== null) subParts.push(`角球 ◺ ${m.homeCorner}-${m.awayCorner}`);
  if (m.tvChannels.length) subParts.push(`📺 ${m.tvChannels.join(' / ')}`);
  els.detailHeroSub.innerHTML = subParts.map((p) => `<span>${esc(p)}</span>`).join('');
}

function renderDetailBody(m) {
  if (state.detailLoading && !state.detailData) {
    els.detailPageBody.innerHTML = `<div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div>`;
    return;
  }

  if (state.detailTab === 'standings') {
    els.detailPageBody.innerHTML = renderStandingsTab(m, state.detailData);
  } else {
    els.detailPageBody.innerHTML = renderEventsTab(m, state.detailData);
  }
}

function renderEventsTab(m, d) {
  const events = d?.events || [];
  const stats = d?.stats || [];

  // 1. 比賽進程 (Timeline Chart)
  const importantTimelineEvents = events.filter((e) => e.kind === 'goal' || e.kind === 'yellow' || e.kind === 'red');
  const markersHtml = importantTimelineEvents
    .map((e) => {
      const pct = Math.min(97, Math.max(3, (e.minuteNum / 90) * 100));
      const sideCls = e.side === 'away' ? 'away' : 'home';
      return sideCls === 'home'
        ? `<div class="tl-marker home" style="left:${pct}%" title="${esc(e.minuteText)} ${esc(e.title)}"><span>${e.icon}</span><span class="tl-bar"></span></div>`
        : `<div class="tl-marker away" style="left:${pct}%" title="${esc(e.minuteText)} ${esc(e.title)}"><span class="tl-bar"></span><span>${e.icon}</span></div>`;
    })
    .join('');

  const timelineCard = `
    <div class="d-card">
      <div class="d-card-head">
        <div class="d-card-title">比賽進程</div>
      </div>
      <div class="timeline-chart">
        <div class="timeline-axis-labels">
          <span>0'</span><span>15'</span><span>30'</span><span>HT</span><span>60'</span><span>75'</span><span>90'</span>
        </div>
        <div class="timeline-track">
          <div class="timeline-midline"></div>
          <div class="timeline-ht-line"></div>
          ${markersHtml}
        </div>
        <div class="timeline-legend">
          <span>⚽ 入球</span>
          <span>🟨 黃牌</span>
          <span>🟥 紅牌</span>
          <span style="color:#f06449">▲ 主隊</span>
          <span style="color:#3b82f6">▼ 客隊</span>
        </div>
      </div>
    </div>
  `;

  // 2. 比賽事件 (Match Events)
  const filteredEvents = state.detailEventMode === 'important' ? events.filter((e) => e.important) : events;
  const eventsBody =
    filteredEvents.length === 0
      ? `<div class="d-empty">${m.isUpcoming ? '賽事尚未開始' : '暫無詳細事件紀錄'}</div>`
      : `<div class="events-list">${filteredEvents
          .map((e) => {
            const sideBadge =
              e.side === 'home'
                ? `<span class="ev-side-pill ev-side-home">主</span>`
                : e.side === 'away'
                ? `<span class="ev-side-pill ev-side-away">客</span>`
                : '';
            return `
              <div class="ev-row">
                <span class="ev-min">${esc(e.minuteText)}</span>
                <span class="ev-icon">${e.icon}</span>
                <div class="ev-text">
                  <span class="ev-player">${esc(e.title)}</span>
                  ${e.sub ? `<span class="ev-sub">${esc(e.sub)}</span>` : ''}
                </div>
                ${sideBadge}
              </div>
            `;
          })
          .join('')}</div>`;

  const eventsCard = `
    <div class="d-card">
      <div class="d-card-head">
        <div class="d-card-title">比賽事件</div>
        <div class="d-mini-seg" data-seg="evMode">
          <button data-val="important" class="${state.detailEventMode === 'important' ? 'active' : ''}">重要事件</button>
          <button data-val="all" class="${state.detailEventMode === 'all' ? 'active' : ''}">詳細事件</button>
        </div>
      </div>
      ${eventsBody}
    </div>
  `;

  // 3. 技術統計 (Technical Stats — Dual Progress Bars)
  // Always inject HKJC live corners if ESPN stats aren't available yet
  let displayStats = stats;
  if (displayStats.length === 0 && m.homeCorner !== null && m.awayCorner !== null) {
    displayStats = [
      { key: 'wonCorners', label: '角球', homeDisplay: String(m.homeCorner), awayDisplay: String(m.awayCorner), homeNum: m.homeCorner, awayNum: m.awayCorner, important: true },
    ];
  }
  const filteredStats = state.detailStatMode === 'important' ? displayStats.filter((s) => s.important) : displayStats;

  const statsBody =
    filteredStats.length === 0
      ? `<div class="d-empty">${m.isUpcoming ? '開賽後將自動顯示即時技術統計' : '此聯賽暫未提供詳細技術統計'}</div>`
      : `<div class="stats-bars">${filteredStats
          .map((s) => {
            const total = s.homeNum + s.awayNum;
            const hPct = total > 0 ? Math.round((s.homeNum / total) * 100) : 0;
            const aPct = total > 0 ? Math.round((s.awayNum / total) * 100) : 0;
            return `
              <div class="stat-bar-item">
                <div class="stat-bar-nums">
                  <span class="stat-val-h">${esc(s.homeDisplay)}</span>
                  <span class="stat-val-label">${esc(s.label)}</span>
                  <span class="stat-val-a">${esc(s.awayDisplay)}</span>
                </div>
                <div class="stat-dual-track">
                  <div class="stat-track-half left"><div class="stat-fill-h" style="width:${hPct}%"></div></div>
                  <div class="stat-track-half"><div class="stat-fill-a" style="width:${aPct}%"></div></div>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

  const statsCard = `
    <div class="d-card">
      <div class="d-card-head">
        <div class="d-card-title">技術統計</div>
        <div class="d-mini-seg" data-seg="statMode">
          <button data-val="important" class="${state.detailStatMode === 'important' ? 'active' : ''}">重要</button>
          <button data-val="all" class="${state.detailStatMode === 'all' ? 'active' : ''}">詳細</button>
        </div>
      </div>
      ${statsBody}
    </div>
  `;

  // 4. 馬會主客和賠率卡
  const oddsCard = m.hadOdds
    ? `
      <div class="d-card">
        <div class="d-card-head"><div class="d-card-title">馬會主客和賠率</div></div>
        <div class="odds-strip" style="margin-bottom:0">
          <div class="odds-cell"><span>主勝</span><strong>${esc(m.hadOdds.H || '—')}</strong></div>
          <div class="odds-cell"><span>和局</span><strong>${esc(m.hadOdds.D || '—')}</strong></div>
          <div class="odds-cell"><span>客勝</span><strong>${esc(m.hadOdds.A || '—')}</strong></div>
        </div>
      </div>
    `
    : '';

  return timelineCard + eventsCard + statsCard + oddsCard;
}

function renderStandingsTab(m, d) {
  const standings = d?.standings || [];
  const hSt = d?.homeStanding;
  const aSt = d?.awayStanding;
  const homeId = d?.homeId || '';
  const awayId = d?.awayId || '';

  // --------------------------------------------------------------------------
  // 圖一: 聯賽積分排名 (總 / 主 / 客 / 近)
  // --------------------------------------------------------------------------
  const renderSplitsTable = (labelCh, splits) => {
    if (!splits) return '';
    const rows = [
      ['總', splits.overall],
      ['主', splits.home],
      ['客', splits.away],
      ['近', splits.recent],
    ];
    return `
      <div class="standings-team-head">${esc(labelCh)}</div>
      <table class="standings-table">
        <thead>
          <tr><th>全場</th><th>賽</th><th>勝</th><th>平</th><th>負</th><th>得</th><th>失</th><th>積分</th><th>排名</th><th>勝率</th></tr>
        </thead>
        <tbody>
          ${rows
            .map(
              ([tag, r]) => `
                <tr>
                  <td><strong>${tag}</strong></td>
                  <td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
                  <td>${r.gf}</td><td>${r.ga}</td><td class="pts-red">${r.pts}</td>
                  <td>${r.rank ?? '—'}</td><td>${r.winRate}</td>
                </tr>
              `
            )
            .join('')}
        </tbody>
      </table>
    `;
  };

  const splitsCard =
    d?.homeSplits || d?.awaySplits
      ? `
        <div class="d-card">
          <div class="d-card-head"><div class="d-card-title">聯賽積分排名</div></div>
          ${renderSplitsTable(m.homeCh + ' (主)', d.homeSplits)}
          ${renderSplitsTable(m.awayCh + ' (客)', d.awaySplits)}
        </div>
      `
      : '';

  // Shared helper for rendering H2H & Recent 10 Match Rows (matching IMG_2647-2649)
  const renderHistoryTable = (games, focusTeamId, focusNameCh) => {
    if (!games || games.length === 0) {
      return `<div class="d-empty">暫無相關賽事紀錄</div>`;
    }
    return `
      <table class="hist-table">
        <thead>
          <tr>
            <th style="text-align:left">日期/賽事</th>
            <th colspan="3">對陣</th>
            <th>賽果</th>
            <th>總入球</th>
          </tr>
        </thead>
        <tbody>
          ${games
            .map((g) => {
              const focusIsHome = g.homeId === focusTeamId;
              const my = focusIsHome ? g.homeScore : g.awayScore;
              const opp = focusIsHome ? g.awayScore : g.homeScore;
              const resType = my > opp ? 'win' : my === opp ? 'draw' : 'loss';
              const resText = resType === 'win' ? '勝' : resType === 'draw' ? '平' : '負';
              const resCls = resType === 'win' ? 'c-win' : resType === 'draw' ? 'c-draw' : 'c-loss';

              const totalGoals = g.homeScore + g.awayScore;
              const isOver = totalGoals >= 3;
              const ouCls = isOver ? 'c-win' : 'c-loss';
              const ouText = isOver ? '大' : '小';

              const homeDisp = focusIsHome && focusNameCh ? focusNameCh : g.homeName;
              const awayDisp = !focusIsHome && focusNameCh ? focusNameCh : g.awayName;

              return `
                <tr>
                  <td class="hist-date-cell">
                    <span class="hist-date">${esc(g.dateYYMMDD)}</span>
                    <span class="hist-lg">${esc(g.leagueShort)}</span>
                  </td>
                  <td class="hist-home ${focusIsHome ? resCls : ''}">${esc(homeDisp)}</td>
                  <td class="hist-score">${g.homeScore}-${g.awayScore}</td>
                  <td class="hist-away ${!focusIsHome ? resCls : ''}">${esc(awayDisp)}</td>
                  <td class="hist-res ${resCls}">${resText}</td>
                  <td class="hist-ou ${ouCls}">2.5<br/>${ouText}</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
  };

  const renderFormSummary = (games, focusTeamId, labelPrefix) => {
    if (!games || games.length === 0) return '';
    let w = 0, dr = 0, l = 0, over25 = 0, btts = 0;
    for (const g of games) {
      const isHome = g.homeId === focusTeamId;
      const my = isHome ? g.homeScore : g.awayScore;
      const opp = isHome ? g.awayScore : g.homeScore;
      if (my > opp) w++;
      else if (my === opp) dr++;
      else l++;
      if (g.homeScore + g.awayScore >= 3) over25++;
      if (g.homeScore > 0 && g.awayScore > 0) btts++;
    }
    const n = games.length;
    const winPct = Math.round((w / n) * 100);
    const overPct = Math.round((over25 / n) * 100);
    return `
      <div class="form-summary-box">
        <div class="form-summary-main">
          ${esc(labelPrefix)} ${n} 場
          <span class="c-win">${w}勝</span>
          <span class="c-draw">${dr}平</span>
          <span class="c-loss">${l}負</span>
          · 勝率 <span class="c-win">${winPct}%</span>
          · 大球率 <span class="c-win">${overPct}%</span>
        </div>
        <div class="form-summary-grid">
          <span>大於 2.5 球：<strong>${over25} 場</strong></span>
          <span>兩隊均有入球：<strong>${btts} 場</strong></span>
        </div>
      </div>
    `;
  };

  // --------------------------------------------------------------------------
  // 圖二: 對賽往績 (Head-to-Head)
  // --------------------------------------------------------------------------
  const rawH2h = d?.h2h || [];
  const filteredH2h = state.h2hSameVenue
    ? rawH2h.filter((g) => g.homeId === homeId)
    : rawH2h;

  const h2hCard = `
    <div class="d-card">
      <div class="d-card-head">
        <div class="d-card-title">對賽往績</div>
        <label class="d-check-toggle">
          <input type="checkbox" data-hist-toggle="h2hSameVenue" ${state.h2hSameVenue ? 'checked' : ''} />
          <span>主客相同</span>
        </label>
      </div>
      ${renderFormSummary(filteredH2h, homeId, '對賽近')}
      ${renderHistoryTable(filteredH2h.slice(0, 10), homeId, m.homeCh)}
    </div>
  `;

  // --------------------------------------------------------------------------
  // 圖三: 主隊近10場成績
  // --------------------------------------------------------------------------
  const rawHomeRec = d?.homeRecent || [];
  const homeRec = (state.homeSameVenue ? rawHomeRec.filter((g) => g.homeId === homeId) : rawHomeRec).slice(0, 10);

  const homeRecentCard = `
    <div class="d-card">
      <div class="d-card-head">
        <div class="d-card-title">主隊近10場 · ${esc(m.homeCh)}</div>
        <label class="d-check-toggle">
          <input type="checkbox" data-hist-toggle="homeSameVenue" ${state.homeSameVenue ? 'checked' : ''} />
          <span>同主客</span>
        </label>
      </div>
      ${renderFormSummary(homeRec, homeId, '近')}
      ${renderHistoryTable(homeRec, homeId, m.homeCh)}
    </div>
  `;

  // --------------------------------------------------------------------------
  // 圖四: 客隊近10場成績
  // --------------------------------------------------------------------------
  const rawAwayRec = d?.awayRecent || [];
  const awayRec = (state.awaySameVenue ? rawAwayRec.filter((g) => g.awayId === awayId) : rawAwayRec).slice(0, 10);

  const awayRecentCard = `
    <div class="d-card">
      <div class="d-card-head">
        <div class="d-card-title">客隊近10場 · ${esc(m.awayCh)}</div>
        <label class="d-check-toggle">
          <input type="checkbox" data-hist-toggle="awaySameVenue" ${state.awaySameVenue ? 'checked' : ''} />
          <span>同主客</span>
        </label>
      </div>
      ${renderFormSummary(awayRec, awayId, '近')}
      ${renderHistoryTable(awayRec, awayId, m.awayCh)}
    </div>
  `;

  // --------------------------------------------------------------------------
  // 完整聯賽積分榜
  // --------------------------------------------------------------------------
  let fullTableCard = '';
  if (standings.length > 0) {
    const rowsHtml = standings
      .map((e) => {
        const cls = hSt && e.teamId === hSt.teamId ? 'hl-home' : aSt && e.teamId === aSt.teamId ? 'hl-away' : '';
        return `
          <tr class="${cls}">
            <td>${e.rank}</td>
            <td class="st-team-col">${esc(e.teamShort)}</td>
            <td>${e.played}</td>
            <td>${e.wins}/${e.draws}/${e.losses}</td>
            <td>${e.gf}:${e.ga}</td>
            <td class="pts-red">${e.pts}</td>
          </tr>
        `;
      })
      .join('');

    fullTableCard = `
      <div class="d-card">
        <div class="d-card-head"><div class="d-card-title">${esc(m.leagueShort)} 完整積分榜</div></div>
        <table class="standings-table">
          <thead>
            <tr><th>#</th><th class="st-team-col">球隊</th><th>賽</th><th>勝/平/負</th><th>得:失</th><th>積分</th></tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  if (!splitsCard && rawH2h.length === 0 && rawHomeRec.length === 0 && rawAwayRec.length === 0 && !fullTableCard) {
    return `
      <div class="d-card">
        <div class="d-card-head"><div class="d-card-title">賽事統計</div></div>
        <div class="d-empty">此賽事／盃賽暫無詳細積分及往績資料</div>
      </div>
    `;
  }

  return splitsCard + h2hCard + homeRecentCard + awayRecentCard + fullTableCard;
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

  els.chkGoalSound.addEventListener('change', () => {
    state.settings.goalSound = els.chkGoalSound.checked;
    saveJSON(STORAGE.SETTINGS, state.settings);
    if (state.settings.goalSound) playGoalChime();
  });

  els.btnTestGoal.addEventListener('click', () => {
    const visible = getVisibleMatches();
    const target = visible[0] || state.matches[0];
    if (!target) {
      showToast('請先等待賽事載入');
      return;
    }
    state.testSideToggle = !state.testSideToggle;
    const side = state.testSideToggle ? 'home' : 'away';
    closeAllSheets();
    registerGoalEvent(target, side, 15000, true);
    renderMatchList();
  });

  // Full-screen Match Detail Page events
  els.btnDetailBack.addEventListener('click', closeMatchDetail);
  els.btnDetailRefresh.addEventListener('click', () => {
    if (state.detailMatchId) openMatchDetail(state.detailMatchId, true);
  });
  els.btnDetailStar.addEventListener('click', () => {
    if (!state.detailMatchId) return;
    const id = state.detailMatchId;
    if (state.starred.has(id)) {
      state.starred.delete(id);
      showToast('已取消關注');
    } else {
      state.starred.add(id);
      showToast('已加入關注');
    }
    saveJSON(STORAGE.STARRED, Array.from(state.starred));
    updateStarCount();
    const m = state.matches.find((x) => x.id === id);
    if (m) renderDetailHero(m);
    renderMatchList();
  });

  els.detailTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.detail-tab');
    if (!btn) return;
    state.detailTab = btn.dataset.dtab;
    els.detailTabs.querySelectorAll('.detail-tab').forEach((t) => t.classList.toggle('active', t === btn));
    const m = state.matches.find((x) => x.id === state.detailMatchId);
    if (m) renderDetailBody(m);
  });

  els.detailPageBody.addEventListener('click', (e) => {
    const seg = e.target.closest('[data-seg]');
    const btn = e.target.closest('button[data-val]');
    if (!seg || !btn) return;
    if (seg.dataset.seg === 'evMode') {
      state.detailEventMode = btn.dataset.val;
    } else if (seg.dataset.seg === 'statMode') {
      state.detailStatMode = btn.dataset.val;
    }
    const m = state.matches.find((x) => x.id === state.detailMatchId);
    if (m) renderDetailBody(m);
  });

  els.detailPageBody.addEventListener('change', (e) => {
    const chk = e.target.closest('[data-hist-toggle]');
    if (!chk) return;
    const key = chk.dataset.histToggle;
    if (key in state) {
      state[key] = chk.checked;
      const m = state.matches.find((x) => x.id === state.detailMatchId);
      if (m) renderDetailBody(m);
    }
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
  els.chkGoalSound.checked = Boolean(state.settings.goalSound);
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
