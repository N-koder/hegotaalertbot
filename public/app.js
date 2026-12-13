const state = {
  topicId: "28327",
  filter: "all",
  data: null,
  timerId: null,
};

const els = {
  threadTitle: document.getElementById("threadTitle"),
  threadLink: document.getElementById("threadLink"),
  lastChecked: document.getElementById("lastChecked"),
  topicInput: document.getElementById("topicInput"),
  loadTopicBtn: document.getElementById("loadTopicBtn"),
  autoRefreshSelect: document.getElementById("autoRefreshSelect"),
  refreshBtn: document.getElementById("refreshBtn"),
  changeBanner: document.getElementById("changeBanner"),
  kpiCandidates: document.getElementById("kpiCandidates"),
  kpiCandidateEmojis: document.getElementById("kpiCandidateEmojis"),
  kpiPosts: document.getElementById("kpiPosts"),
  kpiLastPost: document.getElementById("kpiLastPost"),
  kpiWiki: document.getElementById("kpiWiki"),
  kpiWikiUpdated: document.getElementById("kpiWikiUpdated"),
  kpiPolls: document.getElementById("kpiPolls"),
  kpiPollsSub: document.getElementById("kpiPollsSub"),
  pollStatusBadge: document.getElementById("pollStatusBadge"),
  pollsContainer: document.getElementById("pollsContainer"),
  contendersGrid: document.getElementById("contendersGrid"),
  postsList: document.getElementById("postsList"),
  historyList: document.getElementById("historyList"),
  tgStatusBadge: document.getElementById("tgStatusBadge"),
  tgTokenInput: document.getElementById("tgTokenInput"),
  tgChatIdInput: document.getElementById("tgChatIdInput"),
  tgDetectBtn: document.getElementById("tgDetectBtn"),
  tgEnabledCheck: document.getElementById("tgEnabledCheck"),
  tgIntervalSelect: document.getElementById("tgIntervalSelect"),
  tgCommandsCheck: document.getElementById("tgCommandsCheck"),
  tgSaveBtn: document.getElementById("tgSaveBtn"),
  tgTestBtn: document.getElementById("tgTestBtn"),
  tgFeedback: document.getElementById("tgFeedback"),
  tgUsersBadge: document.getElementById("tgUsersBadge"),
  tgUsersList: document.getElementById("tgUsersList"),
};

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showBanner(message, type = "") {
  if (!message) {
    els.changeBanner.className = "banner hidden";
    els.changeBanner.textContent = "";
    return;
  }
  els.changeBanner.className = `banner ${type}`.trim();
  els.changeBanner.textContent = message;
}

function renderPolls(polls) {
  if (!polls || polls.length === 0) {
    els.pollStatusBadge.textContent = "None open";
    els.pollStatusBadge.className = "badge";
    els.pollsContainer.className = "polls-empty";
    els.pollsContainer.textContent =
      "No official poll has been opened in this thread yet. As soon as one appears, live vote counts will show here.";
    return;
  }

  els.pollStatusBadge.textContent = `${polls.length} poll(s)`;
  els.pollStatusBadge.className = "badge official";
  els.pollsContainer.className = "";
  els.pollsContainer.innerHTML = polls
    .map((poll) => {
      const total = poll.voters || 0;
      const optionsHtml = (poll.options || [])
        .map((opt) => {
          const votes = opt.votes || 0;
          const pct = total > 0 ? Math.round((votes / total) * 100) : 0;
          return `
            <div class="poll-option">
              <div class="poll-row">
                <span>${escapeHtml(opt.html || opt.id)}</span>
                <span>${votes} votes (${pct}%)</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill" style="width: ${pct}%"></div>
              </div>
            </div>
          `;
        })
        .join("");

      return `
        <div class="poll-card">
          <div class="post-head">
            <strong>Post #${poll.postNumber} — ${escapeHtml(poll.title || poll.name || "Poll")}</strong>
            <span class="badge">${escapeHtml(poll.status || "open")} • ${total} voters</span>
          </div>
          ${optionsHtml}
        </div>
      `;
    })
    .join("");
}

function renderContenders(contenders) {
  if (!contenders || contenders.length === 0) {
    els.contendersGrid.innerHTML = `<div class="muted">No structured candidate table found in Post #1.</div>`;
    return;
  }

  els.contendersGrid.innerHTML = contenders
    .map((c) => {
      const emoji = c.emoji?.unicode || c.emoji?.shortcode || "❓";
      const badgeClass = c.official ? "official" : "unlisted";
      const badgeText = c.official ? "Official Shortlist" : "Unlisted in Post #1";
      return `
        <article class="contender-card">
          <div class="contender-top">
            <div class="contender-name">
              <span class="emoji-big">${escapeHtml(emoji)}</span>
              <span>${escapeHtml(c.name)}</span>
            </div>
            <span class="badge ${badgeClass}">${badgeText}</span>
          </div>
          <div class="contender-reason">${escapeHtml(c.reasoning)}</div>
          <div class="contender-stats">
            <span>Thread mentions: <strong>${c.mentionCount}</strong></span>
            <span>Likes on those posts: <strong>${c.mentionLikes}</strong></span>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderPosts(posts, newPostNumbers = []) {
  const newSet = new Set(newPostNumbers);
  const filtered = (posts || []).filter((p) => {
    if (state.filter === "organizer") return p.postNumber === 1 || p.wiki || p.username === "abcoathup";
    if (state.filter === "liked") return p.likes > 0;
    return true;
  });

  if (filtered.length === 0) {
    els.postsList.innerHTML = `<div class="muted">No posts match this filter.</div>`;
    return;
  }

  els.postsList.innerHTML = [...filtered]
    .reverse()
    .map((p) => {
      const isNew = newSet.has(p.postNumber);
      return `
        <article class="post-item ${isNew ? "is-new" : ""}">
          <div class="post-head">
            <div class="post-author">
              ${p.avatarUrl ? `<img class="avatar" src="${escapeHtml(p.avatarUrl)}" alt="" />` : ""}
              <span>#${p.postNumber} @${escapeHtml(p.username)}</span>
              ${p.wiki ? `<span class="badge official">Wiki</span>` : ""}
              ${isNew ? `<span class="badge official">NEW</span>` : ""}
            </div>
            <div class="muted">${fmtDate(p.createdAt)} • ❤️ ${p.likes}</div>
          </div>
          <div class="post-body">${escapeHtml(p.text)}</div>
        </article>
      `;
    })
    .join("");
}

function renderHistory(checks) {
  if (!checks || checks.length === 0) {
    els.historyList.innerHTML = `<div class="muted">No checks recorded yet.</div>`;
    return;
  }

  els.historyList.innerHTML = checks
    .map(
      (c) => `
      <div class="history-item">
        <div class="history-time">${fmtDate(c.checkedAt)} • ${c.postsCount} posts • Wiki v${c.post1Version}</div>
        <div class="history-summary">${escapeHtml(c.summary)}</div>
      </div>
    `
    )
    .join("");
}

function renderAll(payload) {
  state.data = payload;
  const { snapshot, diff, checks } = payload;

  els.threadTitle.textContent = snapshot.title || `Topic #${snapshot.topicId}`;
  els.threadLink.href = snapshot.url;
  els.lastChecked.textContent = `Last checked: ${fmtDate(snapshot.checkedAt)}`;

  els.kpiCandidates.textContent = snapshot.candidates.length;
  els.kpiCandidateEmojis.textContent =
    snapshot.candidates.map((c) => `${c.emoji?.unicode || ""} ${c.name}`).join(" • ") || "None listed";

  els.kpiPosts.textContent = snapshot.postsCount;
  els.kpiLastPost.textContent = `Last reply: ${fmtDate(snapshot.lastPostedAt)}`;

  els.kpiWiki.textContent = `v${snapshot.post1Version}`;
  els.kpiWikiUpdated.textContent = `Updated: ${fmtDate(snapshot.post1UpdatedAt)}`;

  els.kpiPolls.textContent = snapshot.polls.length;
  els.kpiPollsSub.textContent = snapshot.polls.length > 0 ? "Poll active/recorded" : "Waiting for vote";

  if (diff?.hasChanges) {
    showBanner(`Update detected: ${diff.summary}`, "changed");
  } else if (diff?.summary) {
    showBanner(diff.summary, "");
  } else {
    showBanner("");
  }

  renderPolls(snapshot.polls);
  renderContenders(snapshot.contenders);
  renderPosts(snapshot.posts, diff?.newPostNumbers || []);
  renderHistory(checks);
}

async function fetchStatus(refresh = false) {
  els.refreshBtn.disabled = true;
  els.refreshBtn.textContent = refresh ? "Checking..." : "Loading...";

  try {
    const endpoint = refresh
      ? `/api/refresh?topic=${encodeURIComponent(state.topicId)}`
      : `/api/status?topic=${encodeURIComponent(state.topicId)}`;
    const res = await fetch(endpoint, { method: refresh ? "POST" : "GET" });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Request failed");
    }
    state.topicId = data.snapshot.topicId;
    renderAll(data);
  } catch (err) {
    showBanner(`Error: ${err.message}`, "error");
  } finally {
    els.refreshBtn.disabled = false;
    els.refreshBtn.textContent = "Refresh Now";
  }
}

function setupAutoRefresh() {
  if (state.timerId) {
    clearInterval(state.timerId);
    state.timerId = null;
  }
  const ms = Number(els.autoRefreshSelect.value);
  if (ms > 0) {
    state.timerId = setInterval(() => fetchStatus(true), ms);
  }
}

els.refreshBtn.addEventListener("click", () => fetchStatus(true));

els.loadTopicBtn.addEventListener("click", () => {
  const val = els.topicInput.value.trim();
  if (!val) return;
  state.topicId = val;
  fetchStatus(true);
});

els.topicInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    els.loadTopicBtn.click();
  }
});

els.autoRefreshSelect.addEventListener("change", setupAutoRefresh);

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.filter = btn.dataset.filter;
    if (state.data) {
      renderPosts(state.data.snapshot.posts, state.data.diff?.newPostNumbers || []);
    }
  });
});

function setTgFeedback(msg, cls = "") {
  els.tgFeedback.className = `muted tg-feedback ${cls}`.trim();
  els.tgFeedback.textContent = msg;
}

function renderTelegramConfig(cfg) {
  if (cfg.hasToken && cfg.chatId && cfg.enabled) {
    els.tgStatusBadge.textContent = `Active (${cfg.maskedToken})`;
    els.tgStatusBadge.className = "badge official";
  } else if (cfg.hasToken) {
    els.tgStatusBadge.textContent = cfg.enabled ? "Needs Chat ID" : "Paused";
    els.tgStatusBadge.className = "badge unlisted";
  } else {
    els.tgStatusBadge.textContent = "Not configured";
    els.tgStatusBadge.className = "badge";
  }

  if (cfg.hasToken) {
    els.tgTokenInput.placeholder = `Saved (${cfg.maskedToken}) — enter new token to replace`;
  }
  els.tgChatIdInput.value = cfg.chatId || "";
  els.tgEnabledCheck.checked = cfg.enabled !== false;
  els.tgCommandsCheck.checked = cfg.commandsEnabled !== false;
  if (cfg.checkIntervalSeconds) {
    els.tgIntervalSelect.value = String(cfg.checkIntervalSeconds);
  }

  if (cfg.locked) {
    els.tgTokenInput.disabled = true;
    els.tgChatIdInput.disabled = true;
    els.tgDetectBtn.disabled = true;
    els.tgEnabledCheck.disabled = true;
    els.tgIntervalSelect.disabled = true;
    els.tgCommandsCheck.disabled = true;
    els.tgSaveBtn.disabled = true;
    els.tgTestBtn.disabled = true;
    setTgFeedback("Telegram settings are locked on this public deployment (LOCK_SETTINGS=true).");
  }

  if (cfg.lastError) {
    setTgFeedback(`Last Telegram error: ${cfg.lastError}`, "err");
  } else if (cfg.lastAlertAt) {
    setTgFeedback(`Last alert sent: ${fmtDate(cfg.lastAlertAt)}`, "ok");
  }

  const users = cfg.users || [];
  els.tgUsersBadge.textContent = `${cfg.usersCount || users.length} user(s)`;
  if (users.length === 0) {
    els.tgUsersList.innerHTML = `<div class="muted">No Telegram users recorded yet.</div>`;
  } else {
    els.tgUsersList.innerHTML = users
      .map((u) => {
        const name = [u.firstName, u.lastName].filter(Boolean).join(" ") || u.title || "Unknown";
        const handle = u.username ? ` @${u.username}` : "";
        const adminTag = cfg.chatId && u.chatId === String(cfg.chatId) ? ` <span class="badge official">Admin</span>` : "";
        return `
          <div class="tg-user-row">
            <div><strong>${escapeHtml(name)}</strong>${escapeHtml(handle)} <span class="muted">(ID: ${escapeHtml(u.chatId)})</span>${adminTag}</div>
            <div class="muted">${u.commandCount || 1}x • last: ${escapeHtml(u.lastCommand || "")} • ${fmtDate(u.lastSeenAt)}</div>
          </div>
        `;
      })
      .join("");
  }
}

async function loadTelegramConfig() {
  try {
    const res = await fetch("/api/telegram");
    const cfg = await res.json();
    if (res.ok) renderTelegramConfig(cfg);
  } catch {
    // ignore initial load error
  }
}

els.tgSaveBtn.addEventListener("click", async () => {
  els.tgSaveBtn.disabled = true;
  try {
    const payload = {
      chatId: els.tgChatIdInput.value.trim(),
      enabled: els.tgEnabledCheck.checked,
      commandsEnabled: els.tgCommandsCheck.checked,
      checkIntervalSeconds: Number(els.tgIntervalSelect.value) || 60,
    };
    const tokenVal = els.tgTokenInput.value.trim();
    if (tokenVal) payload.botToken = tokenVal;

    const res = await fetch("/api/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const cfg = await res.json();
    if (!res.ok) throw new Error(cfg.error || "Failed to save settings");
    els.tgTokenInput.value = "";
    renderTelegramConfig(cfg);
    setTgFeedback("Telegram settings saved!", "ok");
  } catch (err) {
    setTgFeedback(err.message, "err");
  } finally {
    els.tgSaveBtn.disabled = false;
  }
});

els.tgDetectBtn.addEventListener("click", async () => {
  els.tgDetectBtn.disabled = true;
  setTgFeedback("Checking recent messages to your bot...");
  try {
    const tokenVal = els.tgTokenInput.value.trim();
    const res = await fetch("/api/telegram/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken: tokenVal || undefined }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not detect Chat ID");
    els.tgChatIdInput.value = data.chatId;
    setTgFeedback(`Detected Chat ID ${data.chatId} (${data.label}). Click "Save Telegram Settings" to save it.`, "ok");
  } catch (err) {
    setTgFeedback(err.message, "err");
  } finally {
    els.tgDetectBtn.disabled = false;
  }
});

els.tgTestBtn.addEventListener("click", async () => {
  els.tgTestBtn.disabled = true;
  setTgFeedback("Sending test alert to Telegram...");
  try {
    const res = await fetch(`/api/telegram/test?topic=${encodeURIComponent(state.topicId)}`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to send test alert");
    renderTelegramConfig(data.config);
    setTgFeedback("Test alert sent! Check your Telegram.", "ok");
  } catch (err) {
    setTgFeedback(err.message, "err");
  } finally {
    els.tgTestBtn.disabled = false;
  }
});

setupAutoRefresh();
fetchStatus(false);
loadTelegramConfig();
