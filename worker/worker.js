// Proxy https per le API Xtream, da pubblicare su Cloudflare Workers.
//
// Uso:  GET https://<nome>.workers.dev/?url=<indirizzo completo del provider>
//   es. ?url=http%3A%2F%2Fserver%3A8080%2Fplayer_api.php%3Fusername%3D...
//
// NON è un proxy aperto:
//   - accetta solo GET verso i file player_api.php, get.php, xmltv.php
//     (e, se ALLOW_M3U = "1", verso liste che finiscono in .m3u / .m3u8 testuali);
//   - risponde con CORS solo alle origini in ALLOWED_ORIGINS;
//   - se ALLOWED_HOSTS non è vuoto, accetta solo quei server (host:porta).
// Il video NON passa di qui: la TV lo carica direttamente dal provider.
//
// Variabili (Cloudflare > Worker > Settings > Variables), tutte facoltative:
//   ALLOWED_ORIGINS  elenco separato da virgole. Predefinito: https://lamiatv.github.io
//   ALLOWED_HOSTS    elenco separato da virgole di host o host:porta. Vuoto = qualsiasi.
//   ALLOW_M3U        "1" per permettere anche liste .m3u / .m3u8
//   USER_AGENT       User-Agent inviato al provider. Predefinito: VLC/3.0.20 LibVLC/3.0.20

const PATHS = ["player_api.php", "get.php", "xmltv.php"];
const MAX_BYTES = 60 * 1024 * 1024; // 60 MB (le liste M3U/EPG possono essere grandi)

function list(v, def) {
  return String(v || def || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function cors(origin, allowed) {
  const h = new Headers();
  if (origin && (allowed.includes("*") || allowed.includes(origin.toLowerCase()))) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
    h.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    h.set("Access-Control-Max-Age", "86400");
  }
  return h;
}

function fail(status, msg, h) {
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store");
  return new Response(JSON.stringify({ error: msg }), { status, headers: h });
}

export default {
  async fetch(request, env) {
    const origins = list(env.ALLOWED_ORIGINS, "https://lamiatv.github.io,https://uptekspa.github.io");
    const origin = request.headers.get("Origin") || "";
    // la stessa origine del proxy (app aperta da *.vercel.app) è sempre ammessa
    const self = new URL(request.url).origin.toLowerCase();
    const h = cors(origin, origins.concat([self]));

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
    if (request.method !== "GET") return fail(405, "metodo non consentito", h);

    // Chi chiama da un'origine diversa non riceve l'header CORS e il browser blocca;
    // in più rifiutiamo esplicitamente le origini sconosciute.
    // Senza Origin (es. chiamate da script esterni) si rifiuta: il browser della TV la manda sempre.
    if (!origins.includes("*") && !h.has("Access-Control-Allow-Origin")) return fail(403, "origine non consentita", h);

    const raw = new URL(request.url).searchParams.get("url");
    if (!raw) return fail(400, "manca il parametro url", h);

    let target;
    try {
      target = new URL(raw);
    } catch (e) {
      return fail(400, "url non valido", h);
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") return fail(400, "protocollo non consentito", h);
    if (target.username || target.password) return fail(400, "url non valido", h);

    const file = target.pathname.split("/").pop().toLowerCase();
    const m3u = env.ALLOW_M3U === "1" && /\.m3u8?$/.test(file);
    if (!PATHS.includes(file) && !m3u) return fail(403, "percorso non consentito", h);

    const hosts = list(env.ALLOWED_HOSTS, "");
    if (hosts.length && !hosts.includes(target.host.toLowerCase()) && !hosts.includes(target.hostname.toLowerCase())) {
      return fail(403, "server non consentito", h);
    }

    let res;
    try {
      res = await fetch(target.toString(), {
        method: "GET",
        redirect: "follow",
        headers: { "User-Agent": env.USER_AGENT || "VLC/3.0.20 LibVLC/3.0.20", Accept: "*/*" },
      });
    } catch (e) {
      return fail(502, "connessione al provider fallita: " + (e && e.message ? e.message : e), h);
    }

    const len = Number(res.headers.get("Content-Length") || 0);
    if (len > MAX_BYTES) return fail(413, "risposta troppo grande", h);

    // Una lista .m3u8 di un singolo canale non deve diventare un modo per far passare il video.
    const type = res.headers.get("Content-Type") || "";
    if (/^(video|audio)\//i.test(type) || /mp2t/i.test(type)) {
      return fail(403, "contenuto non consentito", h);
    }

    h.set("Content-Type", type || "text/plain; charset=utf-8");
    h.set("Cache-Control", "no-store");
    return new Response(res.body, { status: res.status, headers: h });
  },
};
