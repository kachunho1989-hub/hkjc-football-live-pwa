// Match Details, Live Events (賽況), Technical Stats (技術統計), & League Standings (聯賽積分)
// Powered by ESPN Public Soccer API (Opta/StatsPerform feed, CORS-enabled) matched to HKJC fixtures

const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ESPN_V2 = 'https://site.api.espn.com/apis/v2/sports/soccer';

// Map HKJC tournament codes -> ESPN soccer league slugs
const HKJC_TO_ESPN = {
  EPL: 'eng.1',
  ED1: 'eng.2',
  ECP: 'eng.2',
  ED2: 'eng.3',
  EL1: 'eng.3',
  ED3: 'eng.4',
  EL2: 'eng.4',
  EFA: 'eng.fa',
  ELC: 'eng.league_cup',
  SFL: 'esp.1',
  SF2: 'esp.2',
  CDR: 'esp.copa_del_rey',
  ISA: 'ita.1',
  ISB: 'ita.2',
  ITC: 'ita.coppa_italia',
  GSL: 'ger.1',
  GD2: 'ger.2',
  GS2: 'ger.2',
  GFC: 'ger.dfb_pokal',
  FFL: 'fra.1',
  FF2: 'fra.2',
  FFC: 'fra.coupe_de_france',
  UCL: 'uefa.champions',
  UEL: 'uefa.europa',
  UEC: 'uefa.europa',
  UEF: 'uefa.europa.conference',
  JD1: 'jpn.1',
  KD1: 'kor.1',
  KDL: 'kor.1',
  AD1: 'aus.1',
  ADL: 'aus.1',
  DFL: 'ned.1',
  ND1: 'ned.1',
  DF2: 'ned.2',
  ND2: 'ned.2',
  PFL: 'por.1',
  PD1: 'por.1',
  BFL: 'bel.1',
  BD1: 'bel.1',
  SPL: 'sco.1',
  AT1: 'aut.1',
  SU1: 'sui.1',
  SW1: 'sui.1',
  TK1: 'tur.1',
  SDL: 'ksa.1',
  NTL: 'nor.1',
  MLS: 'usa.1',
  APL: 'arg.1',
  AFL: 'arg.1',
  MXL: 'mex.1',
  WCP: 'fifa.world',
  EUR: 'uefa.euro',
};

// Fallback name keyword -> ESPN slug if HKJC uses a different code
const NAME_TO_ESPN = [
  [/english premier/i, 'eng.1'],
  [/english championship/i, 'eng.2'],
  [/english league 1/i, 'eng.3'],
  [/english league 2/i, 'eng.4'],
  [/fa cup/i, 'eng.fa'],
  [/spanish division 1|la liga/i, 'esp.1'],
  [/spanish division 2/i, 'esp.2'],
  [/italian division 1|serie a/i, 'ita.1'],
  [/italian division 2|serie b/i, 'ita.2'],
  [/german division 1|bundesliga/i, 'ger.1'],
  [/german division 2/i, 'ger.2'],
  [/french division 1|ligue 1/i, 'fra.1'],
  [/french division 2|ligue 2/i, 'fra.2'],
  [/champions league/i, 'uefa.champions'],
  [/europa league|ue cup/i, 'uefa.europa'],
  [/conference/i, 'uefa.europa.conference'],
  [/a-league men|australian/i, 'aus.1'],
  [/japanese division 1|j1/i, 'jpn.1'],
  [/korean division 1|k league 1/i, 'kor.1'],
  [/dutch division 1|eredivisie/i, 'ned.1'],
  [/dutch division 2|eerste divisie/i, 'ned.2'],
  [/portuguese|primeira/i, 'por.1'],
  [/scottish premier/i, 'sco.1'],
  [/austrian bundesliga/i, 'aut.1'],
  [/belgian/i, 'bel.1'],
  [/swiss super/i, 'sui.1'],
  [/saudi pro/i, 'ksa.1'],
  [/norwegian/i, 'nor.1'],
  [/turkish/i, 'tur.1'],
  [/us major league|mls/i, 'usa.1'],
  [/argentine/i, 'arg.1'],
  [/mexican premier/i, 'mex.1'],
];

const cache = {
  scoreboards: new Map(), // key -> { ts, events }
  standings: new Map(), // slug -> { ts, entries }
};

function resolveEspnSlug(match) {
  if (match.leagueCode && HKJC_TO_ESPN[match.leagueCode]) {
    return HKJC_TO_ESPN[match.leagueCode];
  }
  const en = match.leagueNameEn || '';
  for (const [rx, slug] of NAME_TO_ESPN) {
    if (rx.test(en)) return slug;
  }
  return null;
}

function normTeam(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|sc|cf|ac|afc|ssc|sv|vfb|tsg|rb|sk|fk|bk|if|utd|united|city|town|rovers|athletic|albion|wanderers|hotspur|olympique|real|sporting|club|de|la|el|los|las|st|saint)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function teamSimilarity(a, b) {
  const na = normTeam(a);
  const nb = normTeam(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const ta = new Set(na.split(' ').filter((w) => w.length >= 2));
  const tb = new Set(nb.split(' ').filter((w) => w.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const w of ta) {
    if (tb.has(w)) hits++;
  }
  return (2 * hits) / (ta.size + tb.size);
}

async function fetchJson(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getScoreboardEvents(slug, dateStr = '') {
  const key = `${slug}:${dateStr || 'now'}`;
  const cached = cache.scoreboards.get(key);
  if (cached && Date.now() - cached.ts < 25000) {
    return cached.events;
  }
  const url = dateStr
    ? `${ESPN_SITE}/${slug}/scoreboard?dates=${dateStr}`
    : `${ESPN_SITE}/${slug}/scoreboard`;
  const data = await fetchJson(url);
  const events = data?.events || [];
  cache.scoreboards.set(key, { ts: Date.now(), events });
  return events;
}

function matchFromEvents(events, match) {
  let best = null;
  let bestScore = 0;
  for (const ev of events) {
    const comp = ev.competitions?.[0];
    if (!comp?.competitors || comp.competitors.length < 2) continue;
    const home = comp.competitors.find((c) => c.homeAway === 'home') || comp.competitors[0];
    const away = comp.competitors.find((c) => c.homeAway === 'away') || comp.competitors[1];
    const hName = home?.team?.displayName || home?.team?.shortDisplayName || '';
    const aName = away?.team?.displayName || away?.team?.shortDisplayName || '';

    const sH = teamSimilarity(match.homeEn, hName);
    const sA = teamSimilarity(match.awayEn, aName);
    const avg = (sH + sA) / 2;
    if (avg > bestScore && sH >= 0.35 && sA >= 0.35) {
      bestScore = avg;
      best = {
        eventId: ev.id,
        homeTeamId: String(home?.team?.id || ''),
        awayTeamId: String(away?.team?.id || ''),
        homeLogo: home?.team?.logo || '',
        awayLogo: away?.team?.logo || '',
        venue: comp.venue?.fullName || '',
      };
    }
  }
  return best;
}

async function findEspnEvent(slug, match) {
  // 1. Check current matchday scoreboard first (fastest & covers live/today's games)
  try {
    const nowEvents = await getScoreboardEvents(slug, '');
    const found = matchFromEvents(nowEvents, match);
    if (found) return found;
  } catch {
    // ignore
  }

  // 2. Fallback to exact UTC kickoff date (for yesterday/tomorrow fixtures)
  if (match.kickOffTs) {
    const dStr = new Date(match.kickOffTs).toISOString().slice(0, 10).replace(/-/g, '');
    try {
      const dayEvents = await getScoreboardEvents(slug, dStr);
      const found = matchFromEvents(dayEvents, match);
      if (found) return found;
    } catch {
      // ignore
    }
  }
  return null;
}

const STAT_DEFS = [
  { key: 'possessionPct', label: '控球率', suffix: '%', important: true },
  { key: 'totalShots', label: '射門', suffix: '', important: true },
  { key: 'shotsOnTarget', label: '射正', suffix: '', important: true },
  { key: 'wonCorners', label: '角球', suffix: '', important: true },
  { key: 'saves', label: '撲救', suffix: '', important: false },
  { key: 'foulsCommitted', label: '犯規', suffix: '', important: true },
  { key: 'yellowCards', label: '黃牌', suffix: '', important: true },
  { key: 'redCards', label: '紅牌', suffix: '', important: true },
  { key: 'offsides', label: '越位', suffix: '', important: false },
  { key: 'passPct', label: '傳球成功率', suffix: '%', important: false },
  { key: 'blockedShots', label: '封堵射門', suffix: '', important: false },
  { key: 'effectiveTackles', label: '成功搶斷', suffix: '', important: false },
  { key: 'interceptions', label: '攔截', suffix: '', important: false },
];

function parseStats(summary, homeTeamId, awayTeamId) {
  const teams = summary?.boxscore?.teams || [];
  if (teams.length < 2) return [];
  const homeBox = teams.find((t) => String(t.team?.id) === homeTeamId) || teams[0];
  const awayBox = teams.find((t) => String(t.team?.id) === awayTeamId) || teams[1];

  const toMap = (arr) => {
    const map = new Map();
    for (const s of arr || []) map.set(s.name, s.displayValue);
    return map;
  };
  const hMap = toMap(homeBox?.statistics);
  const aMap = toMap(awayBox?.statistics);

  const rows = [];
  for (const def of STAT_DEFS) {
    const hv = hMap.get(def.key);
    const av = aMap.get(def.key);
    if (hv === undefined && av === undefined) continue;
    const hNum = parseFloat(hv) || 0;
    const aNum = parseFloat(av) || 0;
    rows.push({
      key: def.key,
      label: def.label,
      homeDisplay: hv !== undefined ? `${hv}${def.suffix}` : '0',
      awayDisplay: av !== undefined ? `${av}${def.suffix}` : '0',
      homeNum: hNum,
      awayNum: aNum,
      important: def.important,
    });
  }
  return rows;
}

function parseEvents(summary, homeTeamId, awayTeamId) {
  const raw = summary?.keyEvents || [];
  const events = [];

  for (const ev of raw) {
    const tType = ev.type?.type || '';
    const isGoal = Boolean(ev.scoringPlay) || tType.includes('goal');
    const isYellow = tType === 'yellow-card';
    const isRed = tType === 'red-card' || tType === 'yellow-red-card';
    const isSub = tType === 'substitution';
    if (!isGoal && !isYellow && !isRed && !isSub) continue;

    const teamId = String(ev.team?.id || '');
    const side = teamId === homeTeamId ? 'home' : teamId === awayTeamId ? 'away' : 'neutral';
    const minuteText = ev.clock?.displayValue || '';
    const minuteNum = Math.min(120, Math.max(1, Math.round((ev.clock?.value || 0) / 60)));

    const p0 = ev.participants?.[0]?.athlete?.displayName || '';
    const p1 = ev.participants?.[1]?.athlete?.displayName || '';

    let kind = 'other';
    let icon = '•';
    let title = p0 || ev.shortText || ev.text || '';
    let sub = '';

    if (isGoal) {
      kind = 'goal';
      icon = '⚽';
      sub = p1 ? `助攻: ${p1}` : tType.includes('penalty') ? '十二碼' : tType.includes('own') ? '烏龍球' : '';
    } else if (isRed) {
      kind = 'red';
      icon = '🟥';
      sub = tType === 'yellow-red-card' ? '兩黃一紅' : '紅牌';
    } else if (isYellow) {
      kind = 'yellow';
      icon = '🟨';
    } else if (isSub) {
      kind = 'sub';
      icon = '⇅';
      sub = p1 ? `換下 ${p1}` : '';
    }

    events.push({
      id: ev.id,
      kind,
      icon,
      side,
      minuteText: minuteText || `${minuteNum}'`,
      minuteNum,
      title,
      sub,
      important: isGoal || isYellow || isRed,
    });
  }

  events.sort((a, b) => a.minuteNum - b.minuteNum);
  return events;
}

async function fetchLeagueStandings(slug) {
  const cached = cache.standings.get(slug);
  if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
    return cached.entries;
  }

  const data = await fetchJson(`${ESPN_V2}/${slug}/standings`);
  const groups = data?.children || [];
  const allEntries = [];

  for (const g of groups) {
    const groupName = g.name || '';
    for (const entry of g.standings?.entries || []) {
      const statMap = new Map();
      for (const s of entry.stats || []) {
        statMap.set(s.name, s.value !== undefined ? s.value : s.displayValue);
      }
      const played = Number(statMap.get('gamesPlayed') || 0);
      const wins = Number(statMap.get('wins') || 0);
      const draws = Number(statMap.get('ties') || 0);
      const losses = Number(statMap.get('losses') || 0);
      const gf = Number(statMap.get('pointsFor') || 0);
      const ga = Number(statMap.get('pointsAgainst') || 0);
      const pts = Number(statMap.get('points') || 0);
      const rank = Number(statMap.get('rank') || allEntries.length + 1);
      const winRate = played > 0 ? `${Math.round((wins / played) * 100)}%` : '0%';

      allEntries.push({
        teamId: String(entry.team?.id || ''),
        teamName: entry.team?.displayName || entry.team?.shortDisplayName || '',
        teamShort: entry.team?.shortDisplayName || entry.team?.displayName || '',
        logo: entry.team?.logos?.[0]?.href || '',
        groupName,
        rank,
        played,
        wins,
        draws,
        losses,
        gf,
        ga,
        gd: gf - ga,
        pts,
        winRate,
      });
    }
  }

  allEntries.sort((a, b) => a.rank - b.rank);
  cache.standings.set(slug, { ts: Date.now(), entries: allEntries });
  return allEntries;
}

export async function fetchMatchDetailStats(match) {
  const slug = resolveEspnSlug(match);
  if (!slug) {
    return {
      matched: false,
      slug: null,
      events: [],
      stats: [],
      standings: [],
      homeStanding: null,
      awayStanding: null,
      venue: '',
    };
  }

  const [evRes, standRes] = await Promise.allSettled([
    findEspnEvent(slug, match),
    fetchLeagueStandings(slug),
  ]);

  const evInfo = evRes.status === 'fulfilled' ? evRes.value : null;
  const standings = standRes.status === 'fulfilled' ? standRes.value : [];

  let events = [];
  let stats = [];
  if (evInfo?.eventId) {
    try {
      const summary = await fetchJson(`${ESPN_SITE}/${slug}/summary?event=${evInfo.eventId}`);
      events = parseEvents(summary, evInfo.homeTeamId, evInfo.awayTeamId);
      stats = parseStats(summary, evInfo.homeTeamId, evInfo.awayTeamId);
    } catch {
      // Ignore summary fetch failure
    }
  }

  // Find home & away teams in standings
  const findStanding = (teamId, teamEn) => {
    if (teamId) {
      const exact = standings.find((e) => e.teamId === teamId);
      if (exact) return exact;
    }
    let best = null;
    let bestSim = 0;
    for (const e of standings) {
      const sim = teamSimilarity(teamEn, e.teamName);
      if (sim > bestSim && sim >= 0.45) {
        bestSim = sim;
        best = e;
      }
    }
    return best;
  };

  const homeStanding = findStanding(evInfo?.homeTeamId, match.homeEn);
  const awayStanding = findStanding(evInfo?.awayTeamId, match.awayEn);

  const homeId = evInfo?.homeTeamId || homeStanding?.teamId || '';
  const awayId = evInfo?.awayTeamId || awayStanding?.teamId || '';

  // Fetch league splits (總/主/客/近6), last 10 matches for both teams, and H2H in parallel
  let homeSplits = null;
  let awaySplits = null;
  let homeRecent = [];
  let awayRecent = [];
  let h2h = [];

  if (homeId || awayId) {
    const [hLeagueRes, aLeagueRes, hAllRes, aAllRes] = await Promise.allSettled([
      homeId ? fetchTeamLeagueGames(slug, homeId) : Promise.resolve([]),
      awayId ? fetchTeamLeagueGames(slug, awayId) : Promise.resolve([]),
      homeId ? fetchTeamAllHistory(homeId, 4) : Promise.resolve([]),
      awayId ? fetchTeamAllHistory(awayId, 2) : Promise.resolve([]),
    ]);

    const hLeagueGames = hLeagueRes.status === 'fulfilled' ? hLeagueRes.value : [];
    const aLeagueGames = aLeagueRes.status === 'fulfilled' ? aLeagueRes.value : [];
    const hAllGames = hAllRes.status === 'fulfilled' ? hAllRes.value : [];
    const aAllGames = aAllRes.status === 'fulfilled' ? aAllRes.value : [];

    if (homeStanding || hLeagueGames.length > 0) {
      homeSplits = computeTeamSplits(homeStanding, hLeagueGames, homeId);
    }
    if (awayStanding || aLeagueGames.length > 0) {
      awaySplits = computeTeamSplits(awayStanding, aLeagueGames, awayId);
    }

    homeRecent = hAllGames.slice(0, 15);
    awayRecent = aAllGames.slice(0, 15);

    if (homeId && awayId) {
      h2h = hAllGames
        .filter((g) => g.homeId === awayId || g.awayId === awayId)
        .slice(0, 10);
    }
  }

  return {
    matched: Boolean(evInfo || standings.length > 0),
    slug,
    venue: evInfo?.venue || '',
    homeLogo: evInfo?.homeLogo || homeStanding?.logo || '',
    awayLogo: evInfo?.awayLogo || awayStanding?.logo || '',
    homeId,
    awayId,
    events,
    stats,
    standings,
    homeStanding,
    awayStanding,
    homeSplits,
    awaySplits,
    homeRecent,
    awayRecent,
    h2h,
  };
}

// ============================================================================
// Team Schedule, 總/主/客/近6 Splits, Recent 10 Matches & H2H Helpers
// ============================================================================
const historyCache = new Map(); // key -> { ts, games }

function parseEspnScheduleEvent(ev) {
  const comp = ev?.competitions?.[0];
  if (!comp?.status?.type?.completed) return null;
  const competitors = comp.competitors || [];
  if (competitors.length < 2) return null;

  const home = competitors.find((c) => c.homeAway === 'home') || competitors[0];
  const away = competitors.find((c) => c.homeAway === 'away') || competitors[1];
  const hScore = parseInt(home?.score?.displayValue ?? home?.score, 10);
  const aScore = parseInt(away?.score?.displayValue ?? away?.score, 10);
  if (Number.isNaN(hScore) || Number.isNaN(aScore)) return null;

  const dt = new Date(ev.date);
  const hk = new Date(dt.getTime() + 8 * 3600 * 1000);
  const yy = String(hk.getUTCFullYear()).slice(-2);
  const mo = String(hk.getUTCMonth() + 1).padStart(2, '0');
  const da = String(hk.getUTCDate()).padStart(2, '0');

  const rawLeague = ev.league?.shortName || ev.league?.abbreviation || ev.season?.displayName || '';
  const leagueShort = shortenEspnLeague(rawLeague);

  return {
    id: String(ev.id),
    ts: dt.getTime(),
    dateYYMMDD: `${yy}-${mo}-${da}`,
    leagueShort,
    homeId: String(home?.team?.id || ''),
    awayId: String(away?.team?.id || ''),
    homeName: home?.team?.shortDisplayName || home?.team?.displayName || '',
    awayName: away?.team?.shortDisplayName || away?.team?.displayName || '',
    homeScore: hScore,
    awayScore: aScore,
  };
}

function shortenEspnLeague(name) {
  const s = String(name || '');
  if (/premier league/i.test(s) && /english/i.test(s)) return '英超';
  if (/championship/i.test(s) && /english/i.test(s)) return '英冠';
  if (/fa cup/i.test(s)) return '英足盃';
  if (/carabao|league cup/i.test(s)) return '英聯盃';
  if (/la ?liga|spanish/i.test(s)) return '西甲';
  if (/serie a/i.test(s)) return '意甲';
  if (/bundesliga/i.test(s) && !/austrian/i.test(s)) return '德甲';
  if (/austrian/i.test(s)) return '奧甲';
  if (/ligue 1/i.test(s)) return '法甲';
  if (/champions league/i.test(s) && /uefa/i.test(s)) return '歐聯';
  if (/europa league/i.test(s)) return '歐霸';
  if (/conference league/i.test(s)) return '歐協聯';
  if (/afc champions/i.test(s)) return '亞冠';
  if (/a-league/i.test(s)) return '澳職';
  if (/australia cup/i.test(s)) return '澳足總';
  if (/j\.?league|j1/i.test(s)) return '日職聯';
  if (/k league/i.test(s)) return '韓K聯';
  if (/eredivisie/i.test(s)) return '荷甲';
  if (/eerste/i.test(s)) return '荷乙';
  if (/primeira|portuguese/i.test(s)) return '葡超';
  if (/scottish/i.test(s)) return '蘇超';
  return s.replace(/^\d{4}(-\d{2})?\s+/, '').slice(0, 8) || '賽事';
}

async function fetchTeamLeagueGames(slug, teamId) {
  const key = `lg:${slug}:${teamId}`;
  const cached = historyCache.get(key);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.games;

  try {
    const data = await fetchJson(`${ESPN_SITE}/${slug}/teams/${teamId}/schedule`);
    const games = (data?.events || [])
      .map(parseEspnScheduleEvent)
      .filter(Boolean)
      .sort((a, b) => b.ts - a.ts);
    historyCache.set(key, { ts: Date.now(), games });
    return games;
  } catch {
    return [];
  }
}

async function fetchTeamAllHistory(teamId, seasonsBack = 2) {
  const key = `all:${teamId}:${seasonsBack}`;
  const cached = historyCache.get(key);
  if (cached && Date.now() - cached.ts < 10 * 60 * 1000) return cached.games;

  const curYear = new Date().getUTCFullYear();
  const urls = [`${ESPN_SITE}/all/teams/${teamId}/schedule`];
  for (let i = 1; i <= seasonsBack; i++) {
    urls.push(`${ESPN_SITE}/all/teams/${teamId}/schedule?season=${curYear - i}`);
  }

  const results = await Promise.allSettled(urls.map((u) => fetchJson(u, 9000)));
  const byId = new Map();
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const ev of r.value?.events || []) {
      const g = parseEspnScheduleEvent(ev);
      if (g && !byId.has(g.id)) byId.set(g.id, g);
    }
  }
  const games = Array.from(byId.values()).sort((a, b) => b.ts - a.ts);
  historyCache.set(key, { ts: Date.now(), games });
  return games;
}

function summarizeGames(games, teamId) {
  let played = 0;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let gf = 0;
  let ga = 0;
  for (const g of games) {
    const isHome = g.homeId === teamId;
    const my = isHome ? g.homeScore : g.awayScore;
    const opp = isHome ? g.awayScore : g.homeScore;
    played++;
    gf += my;
    ga += opp;
    if (my > opp) wins++;
    else if (my === opp) draws++;
    else losses++;
  }
  const pts = wins * 3 + draws;
  const winRate = played > 0 ? `${Math.round((wins / played) * 100)}%` : '0%';
  return { played, wins, draws, losses, gf, ga, pts, winRate };
}

function computeTeamSplits(standing, leagueGames, teamId) {
  const overall = standing
    ? {
        played: standing.played,
        wins: standing.wins,
        draws: standing.draws,
        losses: standing.losses,
        gf: standing.gf,
        ga: standing.ga,
        pts: standing.pts,
        rank: standing.rank,
        winRate: standing.winRate,
      }
    : { ...summarizeGames(leagueGames, teamId), rank: '—' };

  const homeGames = leagueGames.filter((g) => g.homeId === teamId);
  const awayGames = leagueGames.filter((g) => g.awayId === teamId);
  const recent6 = leagueGames.slice(0, 6);

  return {
    overall,
    home: { ...summarizeGames(homeGames, teamId), rank: '—' },
    away: { ...summarizeGames(awayGames, teamId), rank: '—' },
    recent: { ...summarizeGames(recent6, teamId), rank: '—' },
  };
}

// ============================================================================
// Main Page Live Score, Exact Clock, HT & Red Card Overlay (Opta/ESPN Feed)
// Uses HKJC solely to determine which matches exist, overlays real-time feed!
// ============================================================================
export async function enrichMatchesLiveFromFeed(matches, forceFresh = false) {
  const now = Date.now();
  // Enrich live matches, matches starting within 15 min, or finished within 24h
  const candidates = matches.filter(
    (m) =>
      m.isLive ||
      (m.isUpcoming && m.kickOffTs - now <= 15 * 60 * 1000 && now - m.kickOffTs <= 3 * 3600 * 1000) ||
      (m.isFinished && now - m.kickOffTs < 24 * 3600 * 1000)
  );
  if (candidates.length === 0) return false;

  const bySlug = new Map();
  for (const m of candidates) {
    const slug = resolveEspnSlug(m);
    if (!slug) continue;
    if (!bySlug.has(slug)) bySlug.set(slug, []);
    bySlug.get(slug).push(m);
  }
  if (bySlug.size === 0) return false;

  let changed = false;
  await Promise.allSettled(
    Array.from(bySlug.entries()).map(async ([slug, slugMatches]) => {
      const key = `${slug}:now`;
      const cached = cache.scoreboards.get(key);
      let events;
      if (!forceFresh && cached && Date.now() - cached.ts < 4500) {
        events = cached.events;
      } else {
        const data = await fetchJson(`${ESPN_SITE}/${slug}/scoreboard`, 8000).catch(() => null);
        events = data?.events || [];
        if (events.length > 0) cache.scoreboards.set(key, { ts: Date.now(), events });
      }
      if (!events.length) return;

      for (const m of slugMatches) {
        const matchedEv = findMatchedEventRaw(events, m);
        if (!matchedEv) continue;
        const comp = matchedEv.competitions?.[0];
        if (!comp) continue;

        const homeComp = comp.competitors?.find((c) => c.homeAway === 'home') || comp.competitors?.[0];
        const awayComp = comp.competitors?.find((c) => c.homeAway === 'away') || comp.competitors?.[1];
        const hId = String(homeComp?.team?.id || '');
        const aId = String(awayComp?.team?.id || '');

        // 1. Exact official status & live match clock
        const stObj = matchedEv.status || comp.status;
        const stState = stObj?.type?.state || ''; // 'pre' | 'in' | 'post'
        const stName = stObj?.type?.name || '';
        const dispClock = stObj?.displayClock || stObj?.type?.shortDetail || '';

        if (stState === 'in' || stState === 'post') {
          const hScore = parseInt(homeComp?.score, 10);
          const aScore = parseInt(awayComp?.score, 10);
          if (!Number.isNaN(hScore) && !Number.isNaN(aScore)) {
            if (m.homeScore !== hScore || m.awayScore !== aScore) {
              m.homeScore = hScore;
              m.awayScore = aScore;
              changed = true;
            }
          }

          if (stState === 'in') {
            const isHT = stName === 'STATUS_HALFTIME' || dispClock === 'HT';
            const newCode = isHT ? 'HT' : 'LIVE';
            const newLabel = isHT ? '中' : dispClock || m.statusLabel;
            const newSub = isHT ? '中場休息' : stObj?.period === 1 ? '上半場' : '下半場';
            if (m.statusCode !== newCode || m.statusLabel !== newLabel || !m.isLive) {
              m.statusCode = newCode;
              m.statusLabel = newLabel;
              m.statusSub = newSub;
              m.isLive = true;
              m.isFinished = false;
              m.isUpcoming = false;
              changed = true;
            }
          } else if (stState === 'post' && stName !== 'STATUS_POSTPONED' && stName !== 'STATUS_CANCELED') {
            if (!m.isFinished) {
              m.statusCode = 'FT';
              m.statusLabel = '完';
              m.statusSub = '完場';
              m.isLive = false;
              m.isFinished = true;
              m.isUpcoming = false;
              changed = true;
            }
          }
        }

        // 2. Red cards & Half-time score from details
        if (Array.isArray(comp.details)) {
          let hRed = 0;
          let aRed = 0;
          let hHt = 0;
          let aHt = 0;

          for (const d of comp.details) {
            const tid = String(d.team?.id || '');
            if (d.redCard) {
              if (tid === hId) hRed++;
              else if (tid === aId) aRed++;
            }
            if (d.scoringPlay) {
              // First half goal: clock <= 2700s or clock text starts with <=45 (including 45+x)
              const cVal = Number(d.clock?.value || 0);
              const cTxt = String(d.clock?.displayValue || '');
              const isFirstHalf = cVal > 0 ? cVal <= 2700 || cTxt.startsWith('45+') : false;
              if (isFirstHalf) {
                const isOwn = d.ownGoal === true;
                if (tid === hId) {
                  if (isOwn) aHt++;
                  else hHt++;
                } else if (tid === aId) {
                  if (isOwn) hHt++;
                  else aHt++;
                }
              }
            }
          }

          if (m.homeRed !== hRed || m.awayRed !== aRed) {
            m.homeRed = hRed;
            m.awayRed = aRed;
            changed = true;
          }

          // Populate HT score once match is at HT, 2nd half, or FT (if not already set by HKJC)
          const pastFirstHalf =
            stName === 'STATUS_HALFTIME' ||
            stName === 'STATUS_SECOND_HALF' ||
            stObj?.period >= 2 ||
            stState === 'post';
          if (pastFirstHalf && (m.htHome === null || m.htAway === null)) {
            if (stName === 'STATUS_HALFTIME' && m.homeScore !== null && m.awayScore !== null) {
              m.htHome = m.homeScore;
              m.htAway = m.awayScore;
            } else {
              m.htHome = hHt;
              m.htAway = aHt;
            }
            changed = true;
          }
        }
      }
    })
  );

  return changed;
}

function findMatchedEventRaw(events, match) {
  let best = null;
  let bestScore = 0;
  for (const ev of events) {
    const comp = ev.competitions?.[0];
    if (!comp?.competitors || comp.competitors.length < 2) continue;
    const home = comp.competitors.find((c) => c.homeAway === 'home') || comp.competitors[0];
    const away = comp.competitors.find((c) => c.homeAway === 'away') || comp.competitors[1];
    const sH = teamSimilarity(match.homeEn, home?.team?.displayName || home?.team?.shortDisplayName || '');
    const sA = teamSimilarity(match.awayEn, away?.team?.displayName || away?.team?.shortDisplayName || '');
    const avg = (sH + sA) / 2;
    if (avg > bestScore && sH >= 0.35 && sA >= 0.35) {
      bestScore = avg;
      best = ev;
    }
  }
  return best;
}



