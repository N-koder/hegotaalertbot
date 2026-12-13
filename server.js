const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { TelegramNotifier } = require("./telegram");

const PORT = Number(process.env.PORT) || 3456;
const HOST = process.env.HOST || "0.0.0.0";
const LOCK_SETTINGS = String(process.env.LOCK_SETTINGS || "").toLowerCase() === "true";
const BASE_ORIGIN = "https://ethereum-magicians.org";
const DEFAULT_TOPIC_ID = "28327";

const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");

const EMOJI_MAP = {
  ":turtle:": "🐢",
  ":crab:": "🦀",
  ":goat:": "🐐",
  ":cat_face:": "🐱",
  ":cat:": "🐈",
  ":honeybee:": "🐝",
  ":bee:": "🐝",
  ":sauropod:": "🦕",
  ":owl:": "🦉",
  ":blowfish:": "🐡",
  ":giraffe:": "🦒",
  ":zebra:": "🦓",
  ":polar_bear:": "🐻‍❄️",
  ":panda:": "🐼",
  ":question:": "❓",
  ":bear:": "🐻",
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

fs.mkdirSync(DATA_DIR, { recursive: true });
const telegram = new TelegramNotifier(DATA_DIR);

function decodeHtmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function stripTags(html) {
  const withEmojis = html
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, (_, alt) => ` ${EMOJI_MAP[alt] || alt} `)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<t[dh][^>]*>/gi, " | ")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(withEmojis)
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function extractEmojiCell(cellHtml) {
  const imgMatch = cellHtml.match(/<img[^>]*src="([^"]+)"[^>]*alt="([^"]*)"[^>]*>/i);
  if (imgMatch) {
    const src = imgMatch[1].startsWith("http") ? imgMatch[1] : `${BASE_ORIGIN}${imgMatch[1]}`;
    const alt = imgMatch[2];
    return {
      unicode: EMOJI_MAP[alt] || "",
      shortcode: alt,
      imageUrl: src,
    };
  }
  const plain = stripTags(cellHtml);
  return { unicode: plain, shortcode: plain, imageUrl: "" };
}

function extractCandidatesFromPost1(cookedHtml) {
  const tableMatch = cookedHtml.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) return [];
  const tbodyMatch = tableMatch[0].match(/<tbody[\s\S]*?<\/tbody>/i);
  const bodyHtml = tbodyMatch ? tbodyMatch[0] : tableMatch[0];
  const rows = [...bodyHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const candidates = [];

  for (const row of rows) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (cells.length >= 3) {
      const name = stripTags(cells[0]);
      const emoji = extractEmojiCell(cells[1]);
      const reasoning = stripTags(cells[2]);
      if (name) {
        candidates.push({ name, emoji, reasoning });
      }
    }
  }
  return candidates;
}

function parseTopicInput(raw) {
  if (!raw) return DEFAULT_TOPIC_ID;
  const trimmed = String(raw).trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const urlMatch = trimmed.match(/\/t\/(?:[^/]+\/)?(\d+)/);
  if (urlMatch) return urlMatch[1];
  return null;
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "HegotaMascotTracker/1.0 (+local-dashboard)",
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.json();
}

function mergePosts(primaryPosts, extraPosts) {
  const byId = new Map();
  for (const p of primaryPosts) byId.set(p.id, p);
  for (const p of extraPosts) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => a.post_number - b.post_number);
}

function normalizePost(p) {
  const likesAction = (p.actions_summary || []).find((a) => a.id === 2);
  const avatar = p.avatar_template
    ? `${BASE_ORIGIN}${p.avatar_template.replace("{size}", "64")}`
    : "";
  return {
    id: p.id,
    postNumber: p.post_number,
    username: p.username,
    name: p.name || p.username,
    avatarUrl: avatar,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    version: p.version || 1,
    wiki: Boolean(p.wiki),
    likes: likesAction ? likesAction.count || 0 : 0,
    text: stripTags(p.cooked || ""),
    polls: p.polls || [],
  };
}

function loadHistory(topicId) {
  const file = path.join(DATA_DIR, `history-${topicId}.json`);
  if (!fs.existsSync(file)) {
    return { topicId, checks: [], latestSnapshot: null };
  }
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return { topicId, checks: [], latestSnapshot: null };
  }
}

function saveHistory(topicId, history) {
  const file = path.join(DATA_DIR, `history-${topicId}.json`);
  fs.writeFileSync(file, JSON.stringify(history, null, 2), "utf8");
}

function computeChanges(prev, curr) {
  if (!prev) {
    return {
      isInitial: true,
      hasChanges: false,
      summary: "Initial baseline snapshot captured.",
      newPostNumbers: [],
      addedCandidates: [],
      removedCandidates: [],
      wikiChanged: false,
      pollsChanged: false,
    };
  }

  const prevIds = new Set((prev.posts || []).map((p) => p.id));
  const newPosts = curr.posts.filter((p) => !prevIds.has(p.id));
  const prevNames = new Set((prev.candidates || []).map((c) => c.name));
  const currNames = new Set((curr.candidates || []).map((c) => c.name));

  const addedCandidates = [...currNames].filter((n) => !prevNames.has(n));
  const removedCandidates = [...prevNames].filter((n) => !currNames.has(n));
  const wikiChanged = prev.post1Version !== curr.post1Version;
  const pollsChanged = JSON.stringify(prev.polls) !== JSON.stringify(curr.polls);

  const parts = [];
  if (newPosts.length > 0) {
    parts.push(`${newPosts.length} new post(s): ${newPosts.map((p) => `#${p.postNumber}`).join(", ")}`);
  }
  if (wikiChanged) {
    parts.push(`Post #1 wiki updated (v${prev.post1Version} → v${curr.post1Version})`);
  }
  if (addedCandidates.length > 0) {
    parts.push(`Added candidates: ${addedCandidates.join(", ")}`);
  }
  if (removedCandidates.length > 0) {
    parts.push(`Removed candidates: ${removedCandidates.join(", ")}`);
  }
  if (pollsChanged) {
    parts.push("Poll state updated");
  }

  return {
    isInitial: false,
    hasChanges: parts.length > 0,
    summary: parts.length > 0 ? parts.join(" • ") : "No changes since previous check.",
    newPostNumbers: newPosts.map((p) => p.postNumber),
    addedCandidates,
    removedCandidates,
    wikiChanged,
    pollsChanged,
  };
}

function computeContenderStats(candidates, posts) {
  const stats = candidates.map((c) => {
    const key = c.name.toLowerCase();
    const emoji = c.emoji.unicode || c.emoji.shortcode;
    const matchingPosts = posts.filter((p) => {
      if (p.postNumber === 1) return false;
      const t = p.text.toLowerCase();
      return t.includes(key) || (emoji && p.text.includes(emoji));
    });
    const totalLikes = matchingPosts.reduce((sum, p) => sum + p.likes, 0);
    return {
      ...c,
      official: true,
      mentionCount: matchingPosts.length,
      mentionLikes: totalLikes,
    };
  });

  // Check notable unlisted Gio / Cat mentions for visibility in Hegotá thread
  const gioPosts = posts.filter((p) => {
    if (p.postNumber === 1) return false;
    const t = p.text.toLowerCase();
    return /\bgio\b/.test(t) || t.includes("kitty") || p.text.includes("🐱");
  });
  const hasCatOfficial = stats.some((s) => /cat|gio/i.test(s.name));
  if (!hasCatOfficial && gioPosts.length > 0) {
    stats.push({
      name: "Gio (Cat)",
      emoji: { unicode: "🐱", shortcode: ":cat_face:", imageUrl: "" },
      reasoning:
        "Unlisted in Post #1 wiki after relevance filtering; faces memecoin veto warning unless Schrödinger's cat / PQAI link is accepted.",
      official: false,
      mentionCount: gioPosts.length,
      mentionLikes: gioPosts.reduce((sum, p) => sum + p.likes, 0),
    });
  }

  return stats;
}

async function refreshTopic(topicId) {
  const baseData = await fetchJson(`${BASE_ORIGIN}/t/${topicId}.json`);
  let allRawPosts = baseData.post_stream?.posts || [];
  const streamIds = baseData.post_stream?.stream || [];

  if (streamIds.length > allRawPosts.length) {
    const tailData = await fetchJson(`${BASE_ORIGIN}/t/${topicId}/last.json`);
    allRawPosts = mergePosts(allRawPosts, tailData.post_stream?.posts || []);
  }

  const posts = allRawPosts.map(normalizePost);
  const post1Raw = allRawPosts.find((p) => p.post_number === 1);
  const candidates = post1Raw ? extractCandidatesFromPost1(post1Raw.cooked || "") : [];
  const polls = posts.flatMap((p) =>
    (p.polls || []).map((poll) => ({ postNumber: p.postNumber, ...poll }))
  );

  const snapshot = {
    topicId,
    title: baseData.title,
    url: `${BASE_ORIGIN}/t/${baseData.slug}/${topicId}`,
    checkedAt: new Date().toISOString(),
    postsCount: baseData.posts_count,
    streamCount: streamIds.length,
    views: baseData.views || 0,
    likeCount: baseData.like_count || 0,
    lastPostedAt: baseData.last_posted_at,
    post1Version: post1Raw?.version || 1,
    post1UpdatedAt: post1Raw?.updated_at || null,
    candidates,
    contenders: computeContenderStats(candidates, posts),
    polls,
    posts,
  };

  const history = loadHistory(topicId);
  const diff = computeChanges(history.latestSnapshot, snapshot);

  const checkEntry = {
    checkedAt: snapshot.checkedAt,
    postsCount: snapshot.postsCount,
    post1Version: snapshot.post1Version,
    pollsCount: snapshot.polls.length,
    candidateNames: candidates.map((c) => c.name),
    hasChanges: diff.hasChanges,
    summary: diff.summary,
  };

  history.latestSnapshot = snapshot;
  history.checks = [checkEntry, ...(history.checks || [])].slice(0, 50);
  saveHistory(topicId, history);

  const alertResult = await telegram.notifyIfChanged(snapshot, diff);

  return { snapshot, diff, checks: history.checks, telegramAlert: alertResult };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function serveStatic(reqPath, res) {
  const safePath = reqPath === "/" ? "/index.html" : reqPath;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://${HOST}:${PORT}`);

    if (reqUrl.pathname === "/api/health" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, topicId: DEFAULT_TOPIC_ID, now: new Date().toISOString() });
    }

    if (reqUrl.pathname === "/api/status" && req.method === "GET") {
      const topicId = parseTopicInput(reqUrl.searchParams.get("topic")) || DEFAULT_TOPIC_ID;
      const history = loadHistory(topicId);
      if (!history.latestSnapshot) {
        const result = await refreshTopic(topicId);
        return sendJson(res, 200, result);
      }
      const prevCheck = history.checks[0];
      return sendJson(res, 200, {
        snapshot: history.latestSnapshot,
        diff: {
          hasChanges: prevCheck?.hasChanges || false,
          summary: prevCheck?.summary || "Loaded cached snapshot.",
          newPostNumbers: [],
        },
        checks: history.checks,
      });
    }

    if (reqUrl.pathname === "/api/refresh" && req.method === "POST") {
      const topicId = parseTopicInput(reqUrl.searchParams.get("topic"));
      if (!topicId) {
        return sendJson(res, 400, { error: "Invalid Ethereum Magicians topic URL or ID." });
      }
      const result = await refreshTopic(topicId);
      return sendJson(res, 200, result);
    }

    if (reqUrl.pathname === "/api/telegram" && req.method === "GET") {
      const pub = telegram.getPublicConfig();
      if (LOCK_SETTINGS) {
        return sendJson(res, 200, {
          ...pub,
          locked: true,
          chatId: pub.chatId ? "••••" : "",
          users: [],
        });
      }
      return sendJson(res, 200, { ...pub, locked: false });
    }

    if (reqUrl.pathname === "/api/telegram" && req.method === "POST") {
      if (LOCK_SETTINGS) {
        return sendJson(res, 403, { error: "Telegram settings are locked on this deployment." });
      }
      const body = await readJsonBody(req);
      const update = {};
      if (body.botToken !== undefined && String(body.botToken).trim() !== "") {
        update.botToken = String(body.botToken).trim();
      } else if (body.clearToken) {
        update.botToken = "";
      }
      if (body.chatId !== undefined) update.chatId = String(body.chatId).trim();
      if (body.enabled !== undefined) update.enabled = Boolean(body.enabled);
      if (body.commandsEnabled !== undefined) update.commandsEnabled = Boolean(body.commandsEnabled);
      if (body.checkIntervalSeconds !== undefined) {
        update.checkIntervalSeconds = Number(body.checkIntervalSeconds);
      }
      telegram.saveConfig(update);
      telegram.restartPoller();
      scheduleNextBackgroundCheck();
      return sendJson(res, 200, telegram.getPublicConfig());
    }

    if (reqUrl.pathname === "/api/telegram/detect" && req.method === "POST") {
      if (LOCK_SETTINGS) {
        return sendJson(res, 403, { error: "Telegram settings are locked on this deployment." });
      }
      const body = await readJsonBody(req);
      const detected = await telegram.detectChatId(body.botToken ? String(body.botToken).trim() : null);
      return sendJson(res, 200, detected);
    }

    if (reqUrl.pathname === "/api/telegram/test" && req.method === "POST") {
      if (LOCK_SETTINGS) {
        return sendJson(res, 403, { error: "Telegram settings are locked on this deployment." });
      }
      const topicId = parseTopicInput(reqUrl.searchParams.get("topic")) || DEFAULT_TOPIC_ID;
      let history = loadHistory(topicId);
      if (!history.latestSnapshot) {
        await refreshTopic(topicId);
        history = loadHistory(topicId);
      }
      await telegram.sendTestAlert(history.latestSnapshot);
      return sendJson(res, 200, { ok: true, config: telegram.getPublicConfig() });
    }

    serveStatic(reqUrl.pathname, res);
  } catch (err) {
    console.error("Request error:", err);
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

let bgTimer = null;
let bgInFlight = false;

async function runBackgroundCheck() {
  if (bgInFlight) return;
  bgInFlight = true;
  try {
    await refreshTopic(DEFAULT_TOPIC_ID);
  } catch (err) {
    console.error("Background refresh failed:", err.message);
  } finally {
    bgInFlight = false;
    scheduleNextBackgroundCheck();
  }
}

function scheduleNextBackgroundCheck() {
  if (bgTimer) clearTimeout(bgTimer);
  const cfg = telegram.loadConfig();
  const delayMs = Math.max(20, cfg.checkIntervalSeconds || 60) * 1000;
  bgTimer = setTimeout(runBackgroundCheck, delayMs);
}

scheduleNextBackgroundCheck();

telegram.startCommandPoller({
  getLatestSnapshot: async () => {
    const history = loadHistory(DEFAULT_TOPIC_ID);
    if (history.latestSnapshot) return history.latestSnapshot;
    const result = await refreshTopic(DEFAULT_TOPIC_ID);
    return result.snapshot;
  },
  refreshDefaultTopic: () => refreshTopic(DEFAULT_TOPIC_ID),
});

server.listen(PORT, HOST, () => {
  console.log(`Hegota Mascot Tracker running at http://${HOST}:${PORT}`);
});
