/* AI 비서실 대시보드
 * - 세션 토큰은 sessionStorage에만 저장합니다. (비밀 키는 이 파일에 없습니다)
 * - 401이면 즉시 로그아웃 화면으로 돌아갑니다.
 */
(function () {
  "use strict";

  var CFG = window.PICKLE_CONFIG || {};
  var BASE = (CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  var CONFIGURED = Boolean(BASE && CFG.GOOGLE_CLIENT_ID);
  var SESSION_KEY = "ai_office_session";
  var EMAIL_KEY = "ai_office_email";
  var MODE_KEY = "ai_office_mode";
  var TURNS_KEY = "ai_office_turns";

  var state = {
    session: sessionStorage.getItem(SESSION_KEY) || "",
    email: sessionStorage.getItem(EMAIL_KEY) || "",
    tab: "directive",
    mode: sessionStorage.getItem(MODE_KEY) === "meeting" ? "meeting" : "single",
    turns: Number(sessionStorage.getItem(TURNS_KEY) || 4),
    items: [],
    busy: false,
    cleared: new Set(),
    undoBackup: null
  };

  var el = {};
  var DIRECTIVE_POLL_MS = 25000;
  var ROOM_POLL_MS = 28000;

  /* ───────────── 유틸 ───────────── */
  function $(id) { return document.getElementById(id); }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.toast.classList.add("hidden"); }, 2600);
  }

  function timeLabel(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  var HEADER_RE = /^\[자동 회의\s*(\d+)\s*\/\s*(\d+)\]\s*주제:\s*([\s\S]*?)(?:\n\n|$)/;

  /** 1턴 머리말을 떼고 주제 원문만 돌려준다. */
  function parseMeeting(item) {
    var m = (item.message || "").match(HEADER_RE);
    if (!m) return null;
    var rest = (item.message || "").slice(m[0].length).trim();
    return {
      turn: parseInt(m[1], 10),
      max: parseInt(m[2], 10),
      topic: (m[3] || "").trim(),
      body: rest
    };
  }

  function topicOf(item, parsed) {
    if (item.topic) return item.topic;
    if (parsed) return parsed.topic;
    return item.message || "";
  }

  function speakerOf(item) {
    return item.source === "pickle"
      ? { key: "pickle", name: "피클 AI", initial: "피" }
      : { key: "muse", name: "메타 뮤즈", initial: "뮤" };
  }

  function sortItems(items) {
    return items.slice().sort(function (a, b) {
      if (a.created_at === b.created_at) return (a.turn_index || 0) - (b.turn_index || 0);
      return a.created_at < b.created_at ? -1 : 1;
    });
  }

  /* ───────────── API ───────────── */
  function api(path, options) {
    options = options || {};
    var headers = { "Content-Type": "application/json" };
    if (state.session) headers["Authorization"] = "Bearer " + state.session;

    return fetch(BASE + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    }).then(function (res) {
      if (res.status === 401) {
        logout("세션이 만료됐어요. 다시 로그인해 주세요.");
        throw new Error("unauthorized");
      }
      if (res.status === 429) {
        // 서버가 Retry-After(초)를 주면 그만큼 기다리라고 알려 준다.
        var wait = res.headers.get("Retry-After") || "";
        var e429 = new Error(wait ? "잠깐 요청이 몰렸어요. " + wait + "초 뒤에 다시 해 주세요." : "잠깐 요청이 몰렸어요. 조금 뒤에 다시 해 주세요.");
        e429.status = 429;
        throw e429;
      }
      if (!res.ok) {
        return res.text().then(function (text) {
          throw new Error(res.status + " " + (text || ""));
        });
      }
      return res.json();
    });
  }

  /** 429는 이미 읽기 쉬운 문장이니 접두어 없이 그대로 보여 준다. */
  function showError(err, prefix) {
    if (!err || err.message === "unauthorized") return;
    toast(err.status === 429 ? err.message : prefix + err.message);
  }

  /* ───────────── 로그인 화면 ───────────── */
  function showLogin() {
    el.loginScreen.classList.remove("hidden");
    el.app.classList.add("hidden");
  }

  function showApp() {
    el.loginScreen.classList.add("hidden");
    el.app.classList.remove("hidden");
    el.who.textContent = state.email || "";
  }

  function logout(message) {
    state.session = "";
    state.email = "";
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    if (message) {
      el.loginError.textContent = message;
      el.loginError.classList.remove("hidden");
    }
    showLogin();
  }

  function renderGoogleButton() {
    if (!CFG.GOOGLE_CLIENT_ID || !BASE) {
      el.loginHint.textContent =
        "설정이 필요해요. config.js의 GOOGLE_CLIENT_ID와 RELAY_BASE_URL을 채운 뒤 다시 열어 주세요.";
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      el.loginHint.textContent = "Google 로그인을 불러오는 중…";
      setTimeout(renderGoogleButton, 700);
      return;
    }
    el.loginHint.textContent = "허용된 Google 계정으로만 들어올 수 있어요.";
    window.google.accounts.id.initialize({
      client_id: CFG.GOOGLE_CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      cancel_on_tap_outside: true
    });
    window.google.accounts.id.renderButton(el.googleButton, {
      type: "standard",
      theme: "outline",
      size: "large",
      text: "signin_with",
      shape: "pill",
      locale: "ko"
    });
  }

  function onCredential(response) {
    el.loginError.classList.add("hidden");
    fetch(BASE + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: response.credential })
    })
      .then(function (res) {
        if (!res.ok) {
          return res.text().then(function (t) {
            if (res.status === 403) throw new Error("이 계정은 허용 목록에 없어요.");
            throw new Error("로그인에 실패했어요. (" + res.status + ")");
          });
        }
        return res.json();
      })
      .then(function (data) {
        state.session = data.session_token;
        state.email = data.email;
        sessionStorage.setItem(SESSION_KEY, data.session_token);
        sessionStorage.setItem(EMAIL_KEY, data.email);
        showApp();
        sync(true);
      })
      .catch(function (err) {
        el.loginError.textContent = err.message || "로그인에 실패했어요.";
        el.loginError.classList.remove("hidden");
      });
  }

  /* ───────────── 탭 ───────────── */
  function setTab(tab) {
    state.tab = tab;
    var isDirective = tab === "directive";
    el.tabBtnDirective.classList.toggle("active", isDirective);
    el.tabBtnRoom.classList.toggle("active", !isDirective);
    el.tabDirective.classList.toggle("active", isDirective);
    el.tabRoom.classList.toggle("active", !isDirective);
    render();
    if (isDirective) ackVisible();
    scrollChat();
  }

  /* ───────────── 동기화 ───────────── */
  function sync(force) {
    if (!state.session || state.busy || !CONFIGURED) return Promise.resolve();
    state.busy = true;
    return api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        state.items = sortItems(data.items || []);
        render();
        if (state.tab === "directive") ackVisible();
      })
      .catch(function (err) {
        showError(err, "동기화 실패: ");
      })
      .then(function () {
        state.busy = false;
        if (force) scrollChat();
      });
  }

  function ackVisible() {
    var targets = state.items.filter(function (it) {
      return !it.meeting_id && !it.acked;
    });
    targets.slice(-10).forEach(function (it) {
      api("/api/muse-chat/ack", { method: "POST", body: { id: it.id } })
        .then(function () { it.acked = true; })
        .catch(function () { /* 확인 표시는 실패해도 화면에는 영향 없음 */ });
    });
  }

  /* ───────────── 렌더 ───────────── */
  function render() {
    if (state.tab === "directive") renderDirective();
    else renderRoom();
  }

  function renderDirective() {
    var items = state.items.filter(function (it) { return !it.meeting_id; }).reverse();
    if (!items.length) {
      el.directiveList.innerHTML = '<p class="empty">아직 지시가 없어요.</p>';
      return;
    }
    var html = items.map(function (it) {
      var sp = speakerOf(it);
      var answer = it.reply
        ? '<div class="directive-a">' + escapeHtml(it.reply) + "</div>"
        : '<div class="directive-a pending">답변 기다리는 중…</div>';
      return (
        '<article class="directive-card">' +
        '<div class="directive-head">' +
        '<span class="tag ' + sp.key + '">' + sp.name + "</span>" +
        "<span>" + timeLabel(it.created_at) + "</span>" +
        "<span>" + (it.status === "done" ? "완료" : "대기") + "</span>" +
        "</div>" +
        '<p class="directive-q">' + escapeHtml(it.message) + "</p>" +
        answer +
        "</article>"
      );
    }).join("");
    el.directiveList.innerHTML = html;
  }

  function renderRoom() {
    var items = state.items.filter(function (it) { return !state.cleared.has(it.id); });
    if (!items.length) {
      el.roomList.innerHTML = '<p class="empty">아직 대화가 없어요. 아래에 주제를 적어 보세요.</p>';
      return;
    }

    var html = [];
    items.forEach(function (it) {
      var parsed = parseMeeting(it);
      var sp = speakerOf(it);
      var isRelay = parsed && parsed.turn >= 2;

      if (isRelay) {
        // 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지로 접는다.
        var stateLabel = it.status === "done" ? "답변 도착" : "전달 중";
        html.push(
          '<div class="badge-row"><span class="badge">🤝 회의 ' +
            parsed.turn + "/" + parsed.max + " · " + sp.name + "에게 " + stateLabel +
          "</span></div>"
        );
      } else {
        var mine = parsed ? parsed.topic : it.message;
        // 회의 1턴도 몇 번째 턴인지 작게 붙여 둔다(2턴부터는 위 배지가 알려 준다).
        var turnChip = parsed
          ? '<span class="turn-chip">회의 ' + parsed.turn + "/" + parsed.max + "</span>"
          : "";
        html.push(
          '<div class="row right">' +
            '<span class="meta-time">' + timeLabel(it.created_at) + "</span>" +
            '<div class="bubble">' + turnChip + escapeHtml(mine) + "</div>" +
          "</div>"
        );
      }

      if (it.reply) {
        html.push(
          '<div class="row left ' + sp.key + '">' +
            '<span class="avatar ' + sp.key + '">' + sp.initial + "</span>" +
            '<div><p class="speaker">' + sp.name + "</p>" +
            '<div class="bubble">' + escapeHtml(it.reply) + "</div></div>" +
          "</div>"
        );
      } else if (it.status === "pending") {
        var waitLabel = parsed ? sp.name + " 다음 답변을 기다려요" : sp.name + " 답변 준비 중…";
        html.push(
          '<div class="row left ' + sp.key + '">' +
            '<span class="avatar ' + sp.key + '">' + sp.initial + "</span>" +
            '<span class="typing">' + waitLabel + "</span>" +
          "</div>"
        );
      }
    });

    el.roomList.innerHTML = html.join("");
  }

  function escapeHtml(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function scrollChat() {
    el.roomList.scrollTop = el.roomList.scrollHeight;
  }

  /* ───────────── 전송 ───────────── */
  function sendDirective(event) {
    event.preventDefault();
    var text = el.directiveInput.value.trim();
    if (!text) return;
    var source = el.targetSelect.value === "pickle" ? "pickle" : "web";
    el.directiveSend.disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: { message: text, source: source, meeting_turns: 1 }
    })
      .then(function () {
        el.directiveInput.value = "";
        return sync(true);
      })
      .catch(function (err) {
        showError(err, "보내지 못했어요: ");
      })
      .then(function () { el.directiveSend.disabled = false; });
  }

  function sendRoom(event) {
    event.preventDefault();
    var text = el.roomInput.value.trim();
    if (!text) return;
    var meeting = state.mode === "meeting";
    el.roomSend.disabled = true;
    api("/api/muse-chat/send", {
      method: "POST",
      body: {
        message: text,
        source: meeting ? "agent-room" : "web",
        meeting_turns: meeting ? state.turns : 1
      }
    })
      .then(function () {
        el.roomInput.value = "";
        state.cleared.clear();
        state.undoBackup = null;
        el.undoBtn.classList.add("hidden");
        return sync(true);
      })
      .catch(function (err) {
        showError(err, "보내지 못했어요: ");
      })
      .then(function () { el.roomSend.disabled = false; });
  }

  /* ───────────── 모드·턴 ───────────── */
  function setMode(mode) {
    state.mode = mode;
    sessionStorage.setItem(MODE_KEY, mode);
    var meeting = mode === "meeting";
    el.modeSingle.classList.toggle("active", !meeting);
    el.modeMeeting.classList.toggle("active", meeting);
    el.turnPills.classList.toggle("hidden", !meeting);
    el.meetingStrip.classList.toggle("hidden", !meeting);
    el.roomInput.placeholder = meeting
      ? "회의 주제를 적어 주세요 (예: 이번 주 릴스 소재 3개)"
      : "메타 뮤즈에게 한 번 물어보기";
    updateSendLabel();
  }

  function setTurns(turns) {
    state.turns = turns;
    sessionStorage.setItem(TURNS_KEY, String(turns));
    Array.prototype.forEach.call(el.turnPills.querySelectorAll(".pill"), function (btn) {
      btn.classList.toggle("active", Number(btn.dataset.turns) === turns);
    });
    updateSendLabel();
  }

  function updateSendLabel() {
    el.roomSend.textContent = state.mode === "meeting"
      ? "🤝 회의 " + state.turns + "/" + state.turns
      : "💬 질문 보내기";
  }

  /* ───────────── 정리·되돌리기 (화면에서만) ───────────── */
  function tidyRoom() {
    state.undoBackup = new Set(state.cleared);
    var visible = state.items.filter(function (it) { return !state.cleared.has(it.id); });
    if (!visible.length) return;
    visible.forEach(function (it) { state.cleared.add(it.id); });
    renderRoom();
    el.undoBtn.classList.remove("hidden");
  }

  function undoRoom() {
    state.cleared = state.undoBackup ? new Set(state.undoBackup) : new Set();
    state.undoBackup = null;
    el.undoBtn.classList.add("hidden");
    renderRoom();
    scrollChat();
  }

  /* ───────────── 시작 ───────────── */
  function boot() {
    el = {
      loginScreen: $("loginScreen"),
      app: $("app"),
      who: $("who"),
      googleButton: $("googleButton"),
      loginHint: $("loginHint"),
      loginError: $("loginError"),
      logoutBtn: $("logoutBtn"),
      tabBtnDirective: $("tabBtnDirective"),
      tabBtnRoom: $("tabBtnRoom"),
      tabDirective: $("tabDirective"),
      tabRoom: $("tabRoom"),
      targetSelect: $("targetSelect"),
      directiveList: $("directiveList"),
      directiveForm: $("directiveForm"),
      directiveInput: $("directiveInput"),
      directiveSend: $("directiveSend"),
      roomList: $("roomList"),
      roomForm: $("roomForm"),
      roomInput: $("roomInput"),
      roomSend: $("roomSend"),
      roomError: $("roomError"),
      modeSingle: $("modeSingle"),
      modeMeeting: $("modeMeeting"),
      turnPills: $("turnPills"),
      meetingStrip: $("meetingStrip"),
      tidyBtn: $("tidyBtn"),
      undoBtn: $("undoBtn"),
      refreshBtn: $("refreshBtn"),
      toast: $("toast")
    };

    el.logoutBtn.addEventListener("click", function () { logout(""); });
    el.tabBtnDirective.addEventListener("click", function () { setTab("directive"); });
    el.tabBtnRoom.addEventListener("click", function () { setTab("room"); });
    el.directiveForm.addEventListener("submit", sendDirective);
    el.roomForm.addEventListener("submit", sendRoom);
    el.modeSingle.addEventListener("click", function () { setMode("single"); });
    el.modeMeeting.addEventListener("click", function () { setMode("meeting"); });
    el.turnPills.addEventListener("click", function (event) {
      var btn = event.target.closest(".pill");
      if (btn) setTurns(Number(btn.dataset.turns));
    });
    el.tidyBtn.addEventListener("click", tidyRoom);
    el.undoBtn.addEventListener("click", undoRoom);
    el.refreshBtn.addEventListener("click", function () { sync(true); });

    setMode(state.mode);
    setTurns(state.turns);

    if (CONFIGURED && state.session) {
      showApp();
      sync(true);
    } else {
      showLogin();
    }
    renderGoogleButton();

    setInterval(function () {
      if (!state.session || !CONFIGURED) return;
      if (document.hidden) return;
      if (state.tab === "directive") sync(false);
    }, DIRECTIVE_POLL_MS);

    setInterval(function () {
      if (!state.session || !CONFIGURED) return;
      if (document.hidden) return;
      if (state.tab === "room") sync(false);
    }, ROOM_POLL_MS);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
