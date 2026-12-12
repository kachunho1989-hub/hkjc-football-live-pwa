// Hong Kong Jockey Club (HKJC) Official GraphQL Football Live Score Client
// Fetches ONLY HKJC-listed football matches (live, upcoming, and finished)

const HKJC_ENDPOINT = 'https://info.cld.hkjc.com/graphql/base/';

// Exact whitelisted HKJC GraphQL queries (do not alter whitespace/fields)
const FOOTBALL_MATCHES_QUERY = `
query matchList($startIndex: Int, $endIndex: Int,$startDate: String, $endDate: String, $matchIds: [String], $tournIds: [String], $fbOddsTypes: [FBOddsType]!, $fbOddsTypesM: [FBOddsType]!, $inplayOnly: Boolean, $featuredMatchesOnly: Boolean, $frontEndIds: [String], $earlySettlementOnly: Boolean, $showAllMatch: Boolean) {
    matches(startIndex: $startIndex,endIndex: $endIndex, startDate: $startDate, endDate: $endDate, matchIds: $matchIds, tournIds: $tournIds, fbOddsTypes: $fbOddsTypesM, inplayOnly: $inplayOnly, featuredMatchesOnly: $featuredMatchesOnly, frontEndIds: $frontEndIds, earlySettlementOnly: $earlySettlementOnly, showAllMatch: $showAllMatch) {
      id
      frontEndId
      matchDate
      kickOffTime
      status
      updateAt
      sequence
      esIndicatorEnabled
      homeTeam {
        id
        name_en
        name_ch
      }
      awayTeam {
        id
        name_en
        name_ch
      }
      tournament {
        id
        frontEndId
        nameProfileId
        isInteractiveServiceAvailable
        code
        name_en
        name_ch
      }
      isInteractiveServiceAvailable
      inplayDelay
      venue {
        code
        name_en
        name_ch
      }
      tvChannels {
        code
        name_en
        name_ch
      }
      liveEvents {
        id
        code
      }
      featureStartTime
      featureMatchSequence
      poolInfo {
        normalPools
        inplayPools
        sellingPools
        ntsInfo
        entInfo
        definedPools
      }
      runningResult {
        homeScore
        awayScore
        corner
        homeCorner
        awayCorner
      }
      runningResultExtra {
        homeScore
        awayScore
        corner
        homeCorner
        awayCorner
      }
      adminOperation {
        remark {
          typ
        }
      }
      foPools(fbOddsTypes: $fbOddsTypes) {
        id
        status
        oddsType
        instNo
        inplay
        name_ch
        name_en
        updateAt
        expectedSuspendDateTime
        lines {
          lineId
          status
          condition
          main
          combinations {
            combId
            str
            status
            offerEarlySettlement
            currentOdds
            selections {
              selId
              str
              name_ch
              name_en
            }
          }
        }
      }
    }
  }
`;

const HISTORIC_MATCHES_QUERY = `
query matchResults($startDate: String, $endDate: String, $startIndex: Int,$endIndex: Int,$teamId: String) {
    timeOffset {
    fb
    }
    matchNumByDate(startDate: $startDate, endDate: $endDate, teamId: $teamId) {
    total
    }
    matches: matchResult(startDate: $startDate, endDate: $endDate, startIndex: $startIndex,endIndex: $endIndex, teamId: $teamId) {
    id
    status
    frontEndId
    matchDayOfWeek
    matchNumber
    matchDate
    kickOffTime
    sequence
    homeTeam {
        id
        name_en
        name_ch
    }
    awayTeam {
        id
        name_en
        name_ch
    }
    tournament {
        code
        name_en
        name_ch
    }
    results {
        homeResult
        awayResult
        ttlCornerResult
        resultConfirmType
        payoutConfirmed
        stageId
        resultType
        sequence
    }
    poolInfo {
        payoutRefundPools
        refundPools
        ntsInfo
        entInfo
        definedPools
        ngsInfo {
        str
        name_en
        name_ch
        instNo
        }
        agsInfo {
        str
        name_en
        name_ch
        }
    }
    }
}
`;

// Short HK league display names (matching classic HK football scoreboards)
const LEAGUE_SHORT_MAP = {
  EPL: '英超',
  ED1: '英冠',
  ECP: '英冠',
  ED2: '英甲',
  EL1: '英甲',
  ED3: '英乙',
  EL2: '英乙',
  EFA: '英足盃',
  ELC: '英聯盃',
  SFL: '西甲',
  SF2: '西乙',
  CDR: '西盃',
  ISA: '意甲',
  ISB: '意乙',
  ITC: '意盃',
  GSL: '德甲',
  GD2: '德乙',
  GS2: '德乙',
  GFC: '德盃',
  FFL: '法甲',
  FF2: '法乙',
  UCL: '歐聯',
  UEL: '歐霸',
  UEC: '歐霸',
  UEF: '歐協聯',
  JD1: '日職聯',
  JD2: '日職乙',
  JLC: '日聯盃',
  JEC: '日皇盃',
  KD1: '韓K聯',
  KDL: '韓K聯',
  KD2: '韓K2',
  AD1: '澳職',
  ADL: '澳職',
  DFL: '荷甲',
  ND1: '荷甲',
  DF2: '荷乙',
  ND2: '荷乙',
  PFL: '葡超',
  PD1: '葡超',
  BFL: '比甲',
  BD1: '比甲',
  SPL: '蘇超',
  AT1: '奧甲',
  SU1: '瑞超',
  SW1: '瑞超',
  TK1: '土超',
  SDL: '沙特聯',
  NTL: '挪超',
  MLS: '美職',
  APL: '阿甲',
  AFL: '阿甲',
  MXL: '墨超',
  HKP: '港超',
  ACL: '亞冠',
  WCP: '世界盃',
  EUR: '歐國盃',
};

const LEAGUE_PALETTE = [
  '#2E7D32', // green (J-League style)
  '#00897B', // teal (J2 style)
  '#1565C0', // royal blue (K-League / EPL style)
  '#E67E22', // orange (A-League style)
  '#8E24AA', // purple
  '#C62828', // crimson (La Liga style)
  '#0277BD', // sky blue
  '#558B2F', // olive
  '#AD1457', // magenta
  '#455A64', // slate
];

export function getLeagueColor(code = '', name = '') {
  const key = code || name || 'X';
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return LEAGUE_PALETTE[hash % LEAGUE_PALETTE.length];
}

export function getShortLeagueName(code, nameCh) {
  if (code && LEAGUE_SHORT_MAP[code]) return LEAGUE_SHORT_MAP[code];
  if (!nameCh) return code || '馬會賽事';
  // Trim common long suffixes for compact 1-line display
  return nameCh
    .replace(/超級聯賽$/, '超')
    .replace(/甲組聯賽$/, '甲')
    .replace(/乙組聯賽$/, '乙')
    .replace(/職業聯賽$/, '職')
    .replace(/冠軍聯賽$/, '冠')
    .replace(/聯賽盃$/, '聯盃')
    .replace(/足總盃$/, '足盃')
    .slice(0, 6);
}

function getHKDateStr(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400000);
  return now.toISOString().slice(0, 10);
}

function formatHKTime(isoStr) {
  if (!isoStr) return { hm: '--:--', dateStr: '', ts: 0 };
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return { hm: '--:--', dateStr: '', ts: 0 };
  const hk = new Date(d.getTime() + 8 * 3600 * 1000);
  const hh = String(hk.getUTCHours()).padStart(2, '0');
  const mm = String(hk.getUTCMinutes()).padStart(2, '0');
  const mo = String(hk.getUTCMonth() + 1).padStart(2, '0');
  const da = String(hk.getUTCDate()).padStart(2, '0');
  return {
    hm: `${hh}:${mm}`,
    dateStr: `${mo}-${da}`,
    fullDate: `${hk.getUTCFullYear()}-${mo}-${da}`,
    ts: d.getTime(),
  };
}

async function gqlPost(query, variables, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(HKJC_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.errors?.length) {
      throw new Error(json.errors[0].message || 'GraphQL error');
    }
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

function parseStatus(rawStatus, kickOffTs, hasScore = false) {
  const s = String(rawStatus || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Halftime / break
  if (s === 'FIRSTHALFCOMPLETED' || s === 'HALFTIME' || s === 'HT' || s === 'HALFCOMPLETED') {
    return { code: 'HT', label: '中', sub: '中場休息', isLive: true, isFinished: false, isUpcoming: false };
  }
  // First half
  if (s === 'FIRSTHALF' || s === 'INPLAYFIRSTHALF') {
    const elapsed = Math.max(1, Math.floor((Date.now() - kickOffTs) / 60000));
    return { code: 'LIVE', label: elapsed <= 45 ? `${elapsed}'` : "45+'", sub: '上半場', isLive: true, isFinished: false, isUpcoming: false };
  }
  // Second half
  if (s === 'SECONDHALF' || s === 'INPLAYSECONDHALF') {
    const est = Math.floor((Date.now() - kickOffTs) / 60000) - 15;
    const min = Math.max(46, Math.min(90, est));
    return { code: 'LIVE', label: est > 90 ? "90+'" : `${min}'`, sub: '下半場', isLive: true, isFinished: false, isUpcoming: false };
  }
  // Extra time
  if (s.includes('EXTRATIME') || s.startsWith('ET')) {
    const isEtHt = s.includes('FIRSTHALFCOMPLETED') || s.includes('HALFTIME');
    return { code: 'LIVE', label: isEtHt ? '加時中' : '加時', sub: '加時賽', isLive: true, isFinished: false, isUpcoming: false };
  }
  // Penalty shootout
  if (s.includes('PENALTY')) {
    return { code: 'LIVE', label: '十二碼', sub: '互射十二碼', isLive: true, isFinished: false, isUpcoming: false };
  }
  // Finished
  if (
    s === 'SECONDHALFCOMPLETED' ||
    s === 'INPLAYMATCHENDED' ||
    s === 'MATCHENDED' ||
    s === 'ENDED' ||
    s === 'FULLTIME' ||
    s === 'POSTEVENT' ||
    s === 'FINAL' ||
    s === 'RESULTED' ||
    s === 'PAYOUT'
  ) {
    return { code: 'FT', label: '完', sub: '完場', isLive: false, isFinished: true, isUpcoming: false };
  }
  // Postponed / Cancelled
  if (s === 'POSTPONED' || s === 'CANCELLED' || s === 'ABANDONED' || s === 'VOID') {
    return { code: 'POSTPONED', label: '取消', sub: '改期/取消', isLive: false, isFinished: true, isUpcoming: false };
  }
  // Defensive fallback: if HKJC already reports a live running score, never show "未"
  if (hasScore && s !== 'PREEVENT' && s !== 'DEFINED' && s !== 'SCHEDULED') {
    return { code: 'LIVE', label: '進行中', sub: '進行中', isLive: true, isFinished: false, isUpcoming: false };
  }
  return { code: 'PRE', label: '未', sub: '未開賽', isLive: false, isFinished: false, isUpcoming: true };
}

function extractHadOdds(foPools) {
  if (!Array.isArray(foPools)) return null;
  const had = foPools.find((p) => p.oddsType === 'HAD' && p.lines?.length > 0);
  if (!had) return null;
  const line = had.lines.find((l) => l.main) || had.lines[0];
  if (!line?.combinations) return null;
  const out = {};
  for (const c of line.combinations) {
    if (c.str === 'H') out.H = c.currentOdds;
    if (c.str === 'D') out.D = c.currentOdds;
    if (c.str === 'A') out.A = c.currentOdds;
  }
  return out.H || out.D || out.A ? out : null;
}

function normalizeActiveMatch(m) {
  const time = formatHKTime(m.kickOffTime);
  const rr = m.runningResult || null;
  const rre = m.runningResultExtra || null;

  const hasScore = rr && rr.homeScore !== null && rr.homeScore !== undefined;
  const st = parseStatus(m.status, time.ts, hasScore);
  const hasCorners =
    rr &&
    rr.homeCorner !== null &&
    rr.homeCorner !== undefined &&
    rr.awayCorner !== null &&
    rr.awayCorner !== undefined &&
    rr.homeCorner >= 0 &&
    rr.awayCorner >= 0;

  return {
    id: String(m.id),
    frontEndId: m.frontEndId || '',
    kickOffTime: m.kickOffTime,
    kickOffTs: time.ts,
    kickOffHM: time.hm,
    kickOffDateStr: time.dateStr,
    kickOffFullDate: time.fullDate,
    leagueCode: m.tournament?.code || '',
    leagueNameCh: m.tournament?.name_ch || '',
    leagueNameEn: m.tournament?.name_en || '',
    leagueShort: getShortLeagueName(m.tournament?.code, m.tournament?.name_ch),
    leagueColor: getLeagueColor(m.tournament?.code, m.tournament?.name_ch),
    homeCh: m.homeTeam?.name_ch || m.homeTeam?.name_en || '',
    homeEn: m.homeTeam?.name_en || '',
    awayCh: m.awayTeam?.name_ch || m.awayTeam?.name_en || '',
    awayEn: m.awayTeam?.name_en || '',
    statusCode: st.code,
    statusLabel: st.label,
    statusSub: st.sub,
    isLive: st.isLive,
    isFinished: st.isFinished,
    isUpcoming: st.isUpcoming,
    homeScore: hasScore ? rr.homeScore : null,
    awayScore: hasScore ? rr.awayScore : null,
    htHome: st.code === 'HT' && hasScore ? rr.homeScore : null,
    htAway: st.code === 'HT' && hasScore ? rr.awayScore : null,
    homeCorner: hasCorners ? rr.homeCorner : null,
    awayCorner: hasCorners ? rr.awayCorner : null,
    extraHome: rre?.homeScore ?? null,
    extraAway: rre?.awayScore ?? null,
    tvChannels: (m.tvChannels || []).map((c) => c.name_ch || c.name_en).filter(Boolean),
    hasInplay: Boolean(m.poolInfo?.inplayPools?.length),
    hadOdds: extractHadOdds(m.foPools),
    source: 'active',
  };
}

function normalizeFinishedMatch(m) {
  const time = formatHKTime(m.kickOffTime);
  const results = Array.isArray(m.results) ? m.results : [];

  // Goals: resultType === 1. stageId 3 = HT, stageId 5 = FT (90m), stageId 7 = ET, stageId 9 = Pen
  const goals = results.filter((r) => r.resultType === 1 && r.homeResult >= 0 && r.awayResult >= 0);
  const htGoal = goals.find((r) => r.stageId === 3) || null;
  const ftGoal = goals.find((r) => r.stageId === 5) || goals[goals.length - 1] || null;
  const etGoal = goals.find((r) => r.stageId === 7) || null;

  // Corners: resultType === 2. stageId 5 = FT corners
  const corners = results.filter((r) => r.resultType === 2 && r.homeResult >= 0 && r.awayResult >= 0);
  const ftCorner = corners.find((r) => r.stageId === 5) || corners[corners.length - 1] || null;

  const isPostponed = ['POSTPONED', 'CANCELLED', 'ABANDONED'].includes(String(m.status || '').toUpperCase());

  return {
    id: String(m.id),
    frontEndId: m.frontEndId || '',
    kickOffTime: m.kickOffTime,
    kickOffTs: time.ts,
    kickOffHM: time.hm,
    kickOffDateStr: time.dateStr,
    kickOffFullDate: time.fullDate,
    leagueCode: m.tournament?.code || '',
    leagueNameCh: m.tournament?.name_ch || '',
    leagueNameEn: m.tournament?.name_en || '',
    leagueShort: getShortLeagueName(m.tournament?.code, m.tournament?.name_ch),
    leagueColor: getLeagueColor(m.tournament?.code, m.tournament?.name_ch),
    homeCh: m.homeTeam?.name_ch || m.homeTeam?.name_en || '',
    homeEn: m.homeTeam?.name_en || '',
    awayCh: m.awayTeam?.name_ch || m.awayTeam?.name_en || '',
    awayEn: m.awayTeam?.name_en || '',
    statusCode: isPostponed ? 'POSTPONED' : 'FT',
    statusLabel: isPostponed ? '取消' : '完',
    statusSub: isPostponed ? '改期/取消' : '完場',
    isLive: false,
    isFinished: true,
    isUpcoming: false,
    homeScore: ftGoal ? ftGoal.homeResult : null,
    awayScore: ftGoal ? ftGoal.awayResult : null,
    htHome: htGoal ? htGoal.homeResult : null,
    htAway: htGoal ? htGoal.awayResult : null,
    homeCorner: ftCorner ? ftCorner.homeResult : null,
    awayCorner: ftCorner ? ftCorner.awayResult : null,
    extraHome: etGoal ? etGoal.homeResult : null,
    extraAway: etGoal ? etGoal.awayResult : null,
    tvChannels: [],
    hasInplay: false,
    hadOdds: null,
    source: 'historic',
  };
}

// Fetch ALL active & upcoming HKJC football matches (paginated)
async function fetchActiveMatches() {
  const all = [];
  const pageSize = 100;
  for (let page = 0; page < 3; page++) {
    const startIndex = page * pageSize + 1;
    const endIndex = (page + 1) * pageSize;
    const data = await gqlPost(FOOTBALL_MATCHES_QUERY, {
      fbOddsTypes: ['HAD'],
      fbOddsTypesM: ['HAD'],
      showAllMatch: true,
      startIndex,
      endIndex,
    });
    const list = data?.matches || [];
    all.push(...list);
    if (list.length < pageSize) break;
  }
  return all.map(normalizeActiveMatch);
}

// Fetch recent finished HKJC football matches (yesterday + today HKT, paginated by 20)
async function fetchRecentFinishedMatches() {
  const startDate = getHKDateStr(-1);
  const endDate = getHKDateStr(0);

  const first = await gqlPost(HISTORIC_MATCHES_QUERY, {
    startDate,
    endDate,
    startIndex: 1,
    endIndex: 20,
    teamId: null,
  });

  const total = first?.matchNumByDate?.total || 0;
  const all = [...(first?.matches || [])];

  // Fetch up to 3 additional pages (total up to 80 recent finished HKJC matches) in parallel
  const maxFetch = Math.min(total, 80);
  const extraPages = [];
  for (let start = 21; start <= maxFetch; start += 20) {
    extraPages.push(
      gqlPost(HISTORIC_MATCHES_QUERY, {
        startDate,
        endDate,
        startIndex: start,
        endIndex: Math.min(start + 19, maxFetch),
        teamId: null,
      })
        .then((d) => d?.matches || [])
        .catch(() => [])
    );
  }
  if (extraPages.length > 0) {
    const chunks = await Promise.all(extraPages);
    for (const chunk of chunks) all.push(...chunk);
  }

  return all.map(normalizeFinishedMatch);
}

export async function fetchAllHKJCMatches() {
  const [activeRes, finishedRes] = await Promise.allSettled([
    fetchActiveMatches(),
    fetchRecentFinishedMatches(),
  ]);

  const active = activeRes.status === 'fulfilled' ? activeRes.value : [];
  const finished = finishedRes.status === 'fulfilled' ? finishedRes.value : [];

  if (active.length === 0 && finished.length === 0) {
    const err = activeRes.reason || finishedRes.reason || new Error('Unable to reach HKJC API');
    throw err;
  }

  // Merge by match ID (finished record enriches with HT score & final corners)
  const byId = new Map();
  for (const m of active) {
    byId.set(m.id, m);
  }
  for (const f of finished) {
    const existing = byId.get(f.id);
    if (existing) {
      byId.set(f.id, {
        ...existing,
        ...f,
        tvChannels: existing.tvChannels.length ? existing.tvChannels : f.tvChannels,
        hadOdds: existing.hadOdds || f.hadOdds,
      });
    } else {
      byId.set(f.id, f);
    }
  }

  return {
    matches: Array.from(byId.values()),
    updatedAt: new Date(),
  };
}

// Lightweight single-request live-only fetch for 1-second polling
export async function fetchLiveOnlyMatches() {
  const data = await gqlPost(
    FOOTBALL_MATCHES_QUERY,
    {
      fbOddsTypes: ['HAD'],
      fbOddsTypesM: ['HAD'],
      inplayOnly: true,
      showAllMatch: false,
      startIndex: 1,
      endIndex: 50,
    },
    8000
  );
  return {
    matches: (data?.matches || []).map(normalizeActiveMatch),
    updatedAt: new Date(),
  };
}

