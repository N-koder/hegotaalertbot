const fs = require("node:fs");
const path = require("node:path");

class TelegramNotifier {
  constructor(dataDir) {
    this.configPath = path.join(dataDir, "telegram.json");
    this.usersPath = path.join(dataDir, "bot_users.json");
    this.pollRunning = false;
    this.pollAbort = null;
    this.updateOffset = 0;
    this.lastSeenChat = null;
    this.lastLiveCheckAt = 0;
  }

  loadConfig() {
    let saved = {};
    if (fs.existsSync(this.configPath)) {
      try {
        saved = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
      } catch {
        saved = {};
      }
    }
    return {
      botToken: process.env.TELEGRAM_BOT_TOKEN || saved.botToken || "",
      chatId: process.env.TELEGRAM_CHAT_ID || saved.chatId || "",
      enabled: saved.enabled !== undefined ? Boolean(saved.enabled) : true,
      commandsEnabled: saved.commandsEnabled !== undefined ? Boolean(saved.commandsEnabled) : true,
      checkIntervalSeconds: Math.max(
        20,
        Number(process.env.CHECK_INTERVAL_SECONDS || saved.checkIntervalSeconds || 60)
      ),
      lastAlertAt: saved.lastAlertAt || null,
      lastError: saved.lastError || null,
    };
  }

  saveConfig(partial) {
    const current = this.loadConfig();
    const nextInterval =
      partial.checkIntervalSeconds !== undefined
        ? Math.max(20, Number(partial.checkIntervalSeconds) || 60)
        : current.checkIntervalSeconds;
    const next = {
      botToken: partial.botToken !== undefined ? String(partial.botToken).trim() : current.botToken,
      chatId: partial.chatId !== undefined ? String(partial.chatId).trim() : current.chatId,
      enabled: partial.enabled !== undefined ? Boolean(partial.enabled) : current.enabled,
      commandsEnabled:
        partial.commandsEnabled !== undefined ? Boolean(partial.commandsEnabled) : current.commandsEnabled,
      checkIntervalSeconds: nextInterval,
      lastAlertAt: partial.lastAlertAt !== undefined ? partial.lastAlertAt : current.lastAlertAt,
      lastError: partial.lastError !== undefined ? partial.lastError : current.lastError,
    };
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), "utf8");
    return next;
  }

  loadUsers() {
    if (!fs.existsSync(this.usersPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.usersPath, "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  recordUserActivity(msg, cmd) {
    const chatId = String(msg.chat.id);
    const from = msg.from || {};
    const username = from.username || msg.chat.username || "";
    const firstName = from.first_name || msg.chat.first_name || "";
    const lastName = from.last_name || msg.chat.last_name || "";
    const title = msg.chat.title || "";
    const now = new Date().toISOString();

    const users = this.loadUsers();
    let user = users.find((u) => u.chatId === chatId);
    const isNew = !user;

    if (!user) {
      user = {
        chatId,
        username,
        firstName,
        lastName,
        title,
        type: msg.chat.type || "private",
        firstSeenAt: now,
        lastSeenAt: now,
        lastCommand: cmd,
        commandCount: 1,
      };
      users.unshift(user);
    } else {
      user.username = username || user.username;
      user.firstName = firstName || user.firstName;
      user.lastName = lastName || user.lastName;
      user.title = title || user.title;
      user.lastSeenAt = now;
      user.lastCommand = cmd;
      user.commandCount = (user.commandCount || 0) + 1;
      // Move most recent user to top
      const idx = users.indexOf(user);
      if (idx > 0) {
        users.splice(idx, 1);
        users.unshift(user);
      }
    }

    fs.writeFileSync(this.usersPath, JSON.stringify(users, null, 2), "utf8");
    return { user, isNew };
  }

  getPublicConfig() {
    const cfg = this.loadConfig();
    const users = this.loadUsers();
    const token = cfg.botToken;
    const maskedToken = token
      ? token.length > 8
        ? `${token.slice(0, 4)}••••${token.slice(-4)}`
        : "••••••••"
      : "";
    return {
      hasToken: Boolean(token),
      maskedToken,
      chatId: cfg.chatId,
      enabled: cfg.enabled,
      commandsEnabled: cfg.commandsEnabled,
      checkIntervalSeconds: cfg.checkIntervalSeconds,
      lastAlertAt: cfg.lastAlertAt,
      lastError: cfg.lastError,
      usersCount: users.length,
      users: users.slice(0, 30),
    };
  }

  async callApi(token, method, payload = null, signal = null) {
    if (!token) throw new Error("Telegram bot token is not configured.");
    const url = `https://api.telegram.org/bot${token}/${method}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
      signal,
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.description || `Telegram API error (${res.status})`);
    }
    return data.result;
  }

  async sendMessage(chatId, text, tokenOverride = null) {
    const cfg = this.loadConfig();
    const token = tokenOverride || cfg.botToken;
    const targetChat = chatId || cfg.chatId;
    if (!token || !targetChat) {
      throw new Error("Both bot token and admin chat ID are required to send a Telegram message.");
    }
    const safeText = text.length > 3900 ? `${text.slice(0, 3890)}...` : text;
    return this.callApi(token, "sendMessage", {
      chat_id: targetChat,
      text: safeText,
      disable_web_page_preview: true,
    });
  }

  formatGreetingName(msg) {
    const from = msg.from || {};
    if (from.username) return `@${from.username}`;
    if (from.first_name) return from.first_name;
    if (msg.chat?.username) return `@${msg.chat.username}`;
    if (msg.chat?.first_name) return msg.chat.first_name;
    if (msg.chat?.title) return msg.chat.title;
    return "there";
  }

  formatAdminUserLabel(user) {
    const nameParts = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.title || "Unknown";
    const handle = user.username ? ` (@${user.username})` : "";
    return `${nameParts}${handle}`;
  }

  formatSnapshotSummary(snapshot) {
    const candidates = (snapshot.candidates || [])
      .map((c) => `${c.emoji?.unicode || "•"} ${c.name}`)
      .join(", ");
    const pollLine =
      snapshot.polls && snapshot.polls.length > 0
        ? `🗳️ Polls open: ${snapshot.polls.length}\n` +
          snapshot.polls
            .map((poll) => {
              const opts = (poll.options || [])
                .map((o) => `  - ${o.html || o.id}: ${o.votes || 0} votes`)
                .join("\n");
              return `Poll #${poll.postNumber} (${poll.status || "open"}, ${poll.voters || 0} voters):\n${opts}`;
            })
            .join("\n")
        : "🗳️ Official Polls: None open yet";

    return [
      `📌 ${snapshot.title}`,
      `📋 Official Shortlist (${snapshot.candidates.length}): ${candidates || "None"}`,
      `💬 Total Posts: ${snapshot.postsCount} | Wiki: v${snapshot.post1Version}`,
      pollLine,
      `🔗 ${snapshot.url}`,
    ].join("\n");
  }

  formatUpdateAlert(snapshot, diff) {
    const lines = [`🚨 Update on ${snapshot.title}`, `📝 ${diff.summary}`];

    if (diff.newPostNumbers && diff.newPostNumbers.length > 0) {
      const newSet = new Set(diff.newPostNumbers);
      const addedPosts = (snapshot.posts || []).filter((p) => newSet.has(p.postNumber));
      for (const p of addedPosts.slice(-3)) {
        const snippet = p.text.replace(/\s+/g, " ").slice(0, 220);
        lines.push(`\n💬 Post #${p.postNumber} by @${p.username}:\n"${snippet}${p.text.length > 220 ? "..." : ""}"`);
      }
    }

    lines.push("", this.formatSnapshotSummary(snapshot));
    return lines.join("\n");
  }

  async notifyIfChanged(snapshot, diff) {
    const cfg = this.loadConfig();
    if (!cfg.enabled || !cfg.botToken || !cfg.chatId) return { sent: false, reason: "disabled_or_unconfigured" };
    if (!diff || diff.isInitial || !diff.hasChanges) return { sent: false, reason: "no_changes" };

    try {
      await this.sendMessage(cfg.chatId, this.formatUpdateAlert(snapshot, diff));
      this.saveConfig({ lastAlertAt: new Date().toISOString(), lastError: null });
      return { sent: true };
    } catch (err) {
      this.saveConfig({ lastError: err.message });
      return { sent: false, reason: err.message };
    }
  }

  async sendTestAlert(snapshot) {
    const cfg = this.loadConfig();
    if (!cfg.botToken || !cfg.chatId) {
      throw new Error("Save your Bot Token and Admin Chat ID first before sending a test alert.");
    }
    const text = `✅ Test Alert — Hegotá Mascot Tracker is connected!\n\n${this.formatSnapshotSummary(snapshot)}`;
    await this.sendMessage(cfg.chatId, text);
    this.saveConfig({ lastAlertAt: new Date().toISOString(), lastError: null });
    return { sent: true };
  }

  async detectChatId(tokenOverride = null) {
    const cfg = this.loadConfig();
    const token = tokenOverride || cfg.botToken;
    if (!token) throw new Error("Enter or save your Telegram Bot Token first.");
    if (!tokenOverride && this.lastSeenChat) {
      return this.lastSeenChat;
    }
    this.restartPoller();
    await new Promise((r) => setTimeout(r, 150));
    const updates = await this.callApi(token, "getUpdates", { limit: 20, timeout: 0 });
    for (let i = updates.length - 1; i >= 0; i--) {
      const msg = updates[i].message || updates[i].channel_post || updates[i].my_chat_member;
      const chat = msg?.chat;
      if (chat?.id !== undefined) {
        this.updateOffset = Math.max(this.updateOffset, updates[i].update_id + 1);
        const found = {
          chatId: String(chat.id),
          label: chat.title || chat.username || chat.first_name || String(chat.id),
        };
        this.lastSeenChat = found;
        return found;
      }
    }
    if (this.lastSeenChat) return this.lastSeenChat;
    throw new Error("No recent messages found. Open your bot in Telegram and send /start, then try Detect Chat ID again.");
  }

  startCommandPoller({ getLatestSnapshot, refreshDefaultTopic }) {
    if (this.pollRunning) return;
    this.pollRunning = true;

    const loop = async () => {
      while (this.pollRunning) {
        const cfg = this.loadConfig();
        if (!cfg.botToken || !cfg.commandsEnabled) {
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }

        try {
          this.pollAbort = new AbortController();
          const updates = await this.callApi(
            cfg.botToken,
            "getUpdates",
            { offset: this.updateOffset, timeout: 20, allowed_updates: ["message"] },
            this.pollAbort.signal
          );

          for (const upd of updates) {
            this.updateOffset = Math.max(this.updateOffset, upd.update_id + 1);
            const msg = upd.message;
            if (!msg || !msg.text || !msg.chat) continue;

            const incomingChatId = String(msg.chat.id);
            const isAdmin = cfg.chatId && incomingChatId === String(cfg.chatId);
            this.lastSeenChat = {
              chatId: incomingChatId,
              label: msg.chat.title || msg.chat.username || msg.chat.first_name || incomingChatId,
            };

            const rawText = msg.text.trim();
            const cmd = rawText.startsWith("/") ? rawText.split(/\s+/)[0].toLowerCase().split("@")[0] : "message";
            const { user, isNew } = this.recordUserActivity(msg, cmd);

            // Notify admin whenever someone else interacts with the bot
            if (!isAdmin && cfg.chatId) {
              const badge = isNew ? "🆕 New bot user" : "👤 Bot activity";
              const label = this.formatAdminUserLabel(user);
              const detail = cmd === "message" ? `sent: "${rawText.slice(0, 80)}"` : `ran ${cmd}`;
              this.sendMessage(
                cfg.chatId,
                `${badge}: ${label} [ID: ${incomingChatId}] ${detail}`
              ).catch(() => {});
            }

            const greetName = this.formatGreetingName(msg);

            if (cmd === "/start" || cmd === "/help") {
              const adminHint = isAdmin ? "\n/users — List users who used this bot (admin)" : "";
              await this.sendMessage(
                incomingChatId,
                `👋 Welcome, ${greetName}!\n\nHegotá Mascot Tracker monitors the Ethereum Magicians mascot selection thread (EIP-8066).\n\nCommands:\n/status — Current shortlist & poll status\n/check — Fetch latest update now${adminHint}`
              );
              continue;
            }

            if (cmd === "/users" && isAdmin) {
              const allUsers = this.loadUsers();
              if (allUsers.length === 0) {
                await this.sendMessage(incomingChatId, "No users recorded yet.");
              } else {
                const lines = allUsers.slice(0, 30).map((u, i) => {
                  const tag = u.chatId === String(cfg.chatId) ? " [ADMIN]" : "";
                  return `${i + 1}. ${this.formatAdminUserLabel(u)} (ID: ${u.chatId}${tag}) — ${u.commandCount}x, last: ${u.lastCommand}`;
                });
                await this.sendMessage(
                  incomingChatId,
                  `👥 Bot Users (${allUsers.length}):\n\n${lines.join("\n")}`
                );
              }
              continue;
            }

            if (cmd === "/status") {
              const snap = await getLatestSnapshot();
              await this.sendMessage(
                incomingChatId,
                `Hi ${greetName}, here is the latest status:\n\n${this.formatSnapshotSummary(snap)}`
              );
              continue;
            }

            if (cmd === "/check") {
              const nowMs = Date.now();
              // Rate-limit live upstream fetches from public users to once per 60s
              if (!isAdmin && nowMs - this.lastLiveCheckAt < 60 * 1000) {
                const snap = await getLatestSnapshot();
                await this.sendMessage(
                  incomingChatId,
                  `Hi ${greetName}, using the recent check from less than a minute ago:\n\n${this.formatSnapshotSummary(snap)}`
                );
                continue;
              }
              this.lastLiveCheckAt = nowMs;
              const { snapshot, diff } = await refreshDefaultTopic();
              const header = diff.hasChanges
                ? `🚨 Changes found: ${diff.summary}`
                : "ℹ️ No changes since previous check.";
              await this.sendMessage(
                incomingChatId,
                `Hi ${greetName}!\n${header}\n\n${this.formatSnapshotSummary(snapshot)}`
              );
            }
          }
        } catch (err) {
          if (err.name !== "AbortError") {
            await new Promise((r) => setTimeout(r, 5000));
          }
        }
      }
    };

    loop();
  }

  restartPoller() {
    if (this.pollAbort) {
      this.pollAbort.abort();
    }
  }
}

module.exports = { TelegramNotifier };
