const API_KEY = "44c475f3ea2e0173446ba351e96206eb";
const ESPN_LEAGUES = ['bra.1','eng.1','esp.1','ita.1','ger.1','fra.1'];

function teamPower(name) {
  const n = String(name || '').toLowerCase();
  const strong = ['manchester city','liverpool','barcelona','real madrid','inter','milan','bayern','dortmund','psg','flamengo','palmeiras','arsenal','chelsea','benfica','porto'];
  const medium = ['napoli','juventus','roma','atletico','tottenham','newcastle','sociedad','sevilla','ajax','feyenoord'];
  if (strong.some(x => n.includes(x))) return 5;
  if (medium.some(x => n.includes(x))) return 3;
  return 2;
}

async function fetchApiFootball() {
  try {
    const res = await fetch('https://v3.football.api-sports.io/fixtures?live=all', {
      headers: { 'x-apisports-key': API_KEY }
    });
    if (!res.ok) throw new Error('api-football falhou');
    const data = await res.json();

    return (data.response || []).map(match => ({
      league: match?.league?.name || 'Liga',
      home: match?.teams?.home?.name || 'Casa',
      away: match?.teams?.away?.name || 'Fora',
      score: `${match?.goals?.home ?? 0}-${match?.goals?.away ?? 0}`,
      minute: match?.fixture?.status?.elapsed || 0,
      homeStrength: teamPower(match?.teams?.home?.name),
      awayStrength: teamPower(match?.teams?.away?.name),
      sourceRef: 'API-Football'
    })).filter(g => g.home && g.away);
  } catch {
    return [];
  }
}

function stateIsLive(state, detail) {
  const s = String(state || '').toLowerCase();
  const d = String(detail || '').toLowerCase();
  if (['in', 'live', 'halftime'].includes(s)) return true;
  if (d.includes('ht')) return true;
  if (d.includes("'")) return true;
  if (d.includes('1st') || d.includes('2nd')) return true;
  return false;
}

function normalizeEspnEvents(events) {
  return events.map((e) => {
    const comp = e?.competitions?.[0];
    const competitors = comp?.competitors || [];
    const home = competitors.find(c => c.homeAway === 'home') || competitors[0] || {};
    const away = competitors.find(c => c.homeAway === 'away') || competitors[1] || {};
    const statusType = e?.status?.type?.state || comp?.status?.type?.state || '';
    const shortDetail = e?.status?.type?.shortDetail || comp?.status?.type?.shortDetail || e?.status?.displayClock || '';
    const rawClock = e?.status?.displayClock || comp?.status?.displayClock || '0';
    const minute = parseInt(String(rawClock).replace(/[^\d]/g, ''), 10) || (String(shortDetail).includes('HT') ? 45 : 0);

    return {
      league: e?.league?.name || comp?.league?.name || 'Liga',
      home: home?.team?.displayName || home?.team?.name || 'Casa',
      away: away?.team?.displayName || away?.team?.name || 'Fora',
      score: `${home?.score ?? 0}-${away?.score ?? 0}`,
      minute,
      statusType,
      shortDetail
    };
  }).filter(g => g.home && g.away);
}

async function fetchEspnLeague(league) {
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?lang=pt`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    return normalizeEspnEvents(Array.isArray(data?.events) ? data.events : [])
      .filter(g => stateIsLive(g.statusType, g.shortDetail))
      .map(g => ({
        league: g.league,
        home: g.home,
        away: g.away,
        score: g.score,
        minute: g.minute,
        homeStrength: teamPower(g.home),
        awayStrength: teamPower(g.away),
        sourceRef: 'ESPN'
      }));
  } catch {
    return [];
  }
}

async function fetchEspn() {
  const settled = await Promise.allSettled(ESPN_LEAGUES.map(fetchEspnLeague));
  const all = [];
  for (const item of settled) {
    if (item.status === 'fulfilled') all.push(...item.value);
  }
  return all;
}

function normalizeKey(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=40');

  try {
    const [apiGames, espnGames] = await Promise.all([fetchApiFootball(), fetchEspn()]);
    const map = new Map();

    for (const g of [...apiGames, ...espnGames]) {
      const key = `${normalizeKey(g.home)}|${normalizeKey(g.away)}`;
      if (!map.has(key)) {
        map.set(key, g);
      } else {
        const existing = map.get(key);
        if (existing.sourceRef !== 'API-Football' && g.sourceRef === 'API-Football') {
          map.set(key, g);
        }
      }
    }

    const games = Array.from(map.values()).sort((a,b) => b.minute - a.minute).slice(0, 30);
    const source = apiGames.length && espnGames.length
      ? 'API-Football + ESPN'
      : apiGames.length
        ? 'API-Football'
        : espnGames.length
          ? 'ESPN'
          : 'Sem leitura';

    res.status(200).json({
      source,
      modeColor: games.length ? 'green' : 'yellow',
      notice: games.length
        ? `Sistema híbrido ativo. API-Football: ${apiGames.length} jogo(s) • ESPN: ${espnGames.length} jogo(s).`
        : 'Nenhum jogo ao vivo encontrado agora nas duas fontes.',
      games
    });
  } catch {
    res.status(200).json({
      source: 'Erro',
      modeColor: 'red',
      notice: 'Falha geral nas duas fontes.',
      games: []
    });
  }
}
