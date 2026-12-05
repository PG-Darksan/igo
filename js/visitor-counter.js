/**
 * 幽玄囲碁 — 来客数カウンター (グローバル累計・本日JST・あなたの訪問回数)
 *
 * 1. カスタムWorker (`window.IGO_VISITOR_API`) が設定されていれば最優先で利用
 * 2. プライマリ: countapi.mileshilliard.com (CORS対応・登録不要・99.99%稼働)
 * 3. 自動フェイルオーバー: abacus.jasoncameron.dev (CORS対応・登録不要)
 * 4. オフライン/ブロック時: localStorage のキャッシュ＋ローカル訪問数を gracefully 表示
 *
 * 同一ブラウザセッション内のリロードでは /get/ を使用し、二重カウントを防ぎます。
 */

const TOTAL_KEY = 'pg_darksan_igo_total_v1';
const ABACUS_NS = 'pg-darksan-igo';
const PERSONAL_STORAGE_KEY = 'yugen_igo_personal_visits_v1';
const CACHE_STORAGE_KEY = 'yugen_igo_visitor_cache_v1';

function getJstDateKey() {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return fmt.format(new Date()).replace(/-/g, '');
  } catch (_) {
    const now = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    const d = String(now.getUTCDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseCount(data) {
  if (!data || typeof data !== 'object') return null;
  const raw = data.value ?? data.count ?? data.hits;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : null;
}

async function queryCountApi(key, shouldHit) {
  const action = shouldHit ? 'hit' : 'get';
  const url = `https://countapi.mileshilliard.com/api/v1/${action}/${encodeURIComponent(key)}`;
  try {
    const data = await fetchJsonWithTimeout(url);
    const count = parseCount(data);
    if (count !== null) return count;
  } catch (err) {
    // If GET returned 404 (brand-new daily key not created yet), try HIT once
    if (!shouldHit) {
      const hitData = await fetchJsonWithTimeout(
        `https://countapi.mileshilliard.com/api/v1/hit/${encodeURIComponent(key)}`
      );
      return parseCount(hitData);
    }
    throw err;
  }
  return null;
}

async function queryAbacus(key, shouldHit) {
  const action = shouldHit ? 'hit' : 'get';
  const url = `https://abacus.jasoncameron.dev/${action}/${ABACUS_NS}/${encodeURIComponent(key)}`;
  try {
    const data = await fetchJsonWithTimeout(url);
    const count = parseCount(data);
    if (count !== null) return count;
  } catch (err) {
    if (!shouldHit) {
      const hitData = await fetchJsonWithTimeout(
        `https://abacus.jasoncameron.dev/hit/${ABACUS_NS}/${encodeURIComponent(key)}`
      );
      return parseCount(hitData);
    }
    throw err;
  }
  return null;
}

function updatePersonalVisits(sessionFlagKey) {
  let personal = 1;
  let alreadyCounted = false;
  try {
    alreadyCounted = Boolean(sessionStorage.getItem(sessionFlagKey));
    const saved = parseInt(localStorage.getItem(PERSONAL_STORAGE_KEY) || '0', 10);
    if (Number.isFinite(saved) && saved > 0) {
      personal = alreadyCounted ? saved : saved + 1;
    } else {
      personal = 1;
    }
    localStorage.setItem(PERSONAL_STORAGE_KEY, String(personal));
  } catch (_) {}
  return { personal, alreadyCounted };
}

function loadCachedCounts(dayKey) {
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      total: typeof parsed.total === 'number' ? parsed.total : null,
      today: parsed.dayKey === dayKey && typeof parsed.today === 'number' ? parsed.today : null
    };
  } catch (_) {
    return null;
  }
}

function saveCachedCounts(dayKey, total, today) {
  try {
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify({ dayKey, total, today, updatedAt: Date.now() }));
  } catch (_) {}
}

/**
 * Initialize and fetch visitor counts.
 * Returns { total, today, personal, mode: 'live' | 'custom' | 'local' }
 */
export async function initVisitorCounter() {
  const dayKey = getJstDateKey();
  const sessionFlagKey = `yugen_igo_counted_${dayKey}`;
  const { personal, alreadyCounted } = updatePersonalVisits(sessionFlagKey);
  const shouldHit = !alreadyCounted;

  // 1. Optional user-provided custom endpoint (e.g. Cloudflare Worker KV)
  if (typeof window !== 'undefined' && typeof window.IGO_VISITOR_API === 'string' && window.IGO_VISITOR_API) {
    try {
      const data = await fetchJsonWithTimeout(window.IGO_VISITOR_API, {
        method: shouldHit ? 'POST' : 'GET'
      });
      const total = parseCount(data);
      const today = typeof data.today === 'number' ? data.today : null;
      if (total !== null) {
        try { sessionStorage.setItem(sessionFlagKey, '1'); } catch (_) {}
        saveCachedCounts(dayKey, total, today);
        return { total, today, personal, mode: 'custom' };
      }
    } catch (_) {
      // Fall through to public counter APIs
    }
  }

  // 2. Primary: countapi.mileshilliard.com (total + JST daily counter in parallel)
  const dayApiKey = `pg_darksan_igo_day_${dayKey}`;
  try {
    const [total, today] = await Promise.all([
      queryCountApi(TOTAL_KEY, shouldHit),
      queryCountApi(dayApiKey, shouldHit).catch(() => null)
    ]);
    if (total !== null) {
      try { sessionStorage.setItem(sessionFlagKey, '1'); } catch (_) {}
      saveCachedCounts(dayKey, total, today);
      return { total, today, personal, mode: 'live' };
    }
  } catch (_) {
    // Fall through to backup API
  }

  // 3. Backup: abacus.jasoncameron.dev
  try {
    const [total, today] = await Promise.all([
      queryAbacus('total', shouldHit),
      queryAbacus(`day-${dayKey}`, shouldHit).catch(() => null)
    ]);
    if (total !== null) {
      try { sessionStorage.setItem(sessionFlagKey, '1'); } catch (_) {}
      saveCachedCounts(dayKey, total, today);
      return { total, today, personal, mode: 'live' };
    }
  } catch (_) {
    // Fall through to local/cached fallback
  }

  // 4. Graceful offline/adblocker fallback
  const cached = loadCachedCounts(dayKey);
  try { sessionStorage.setItem(sessionFlagKey, '1'); } catch (_) {}
  const fallbackTotal = cached && cached.total !== null ? Math.max(cached.total, personal) : personal;
  const fallbackToday = cached && cached.today !== null ? cached.today : 1;
  return {
    total: fallbackTotal,
    today: fallbackToday,
    personal,
    mode: 'local'
  };
}
