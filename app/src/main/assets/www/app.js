"use strict";
const $ = id => document.getElementById(id);
const $$ = selector => [...document.querySelectorAll(selector)];
const N = window.ViPiNative;

const API = {
  status: "/v1/status",
  login: "/login",
  logout: "/logout",
  pairing: "/api/pairing/devices",
  approve: "/api/pairing/approve",
  revoke: "/api/pairing/revoke",
  rename: "/api/pairing/rename",
  delete: "/api/pairing/delete",
  hub: "/api/family/hub"
};

const COMMAND_PATHS = {
  shopping: "/api/family/shopping/command",
  notes: "/api/family/notes/command",
  medications: "/api/family/medications/command",
  mailbox: "/api/family/mailbox/command",
  habits: "/api/family/habits/command",
  "lunar-events": "/api/family/lunar-events/command",
  "stt-aliases": "/api/family/stt-aliases/command"
};

const pending = new Map();
let seq = 0, toastTimer, scanTimer, provisionedId = "", wizardBusy = false;

const parse = x => (typeof x === "string" ? JSON.parse(x) : x);
const pref = (k, d) => {
  try { return N ? N.getPref(k, d) : (localStorage.getItem(k) || d); }
  catch { return d; }
};
const savePref = (k, v) => {
  try {
    if (N) return Boolean(N.setPref(k, v));
    localStorage.setItem(k, v);
    return true;
  } catch { return false; }
};
const validIp = s => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split(".").every(n => Number(n) <= 255);
let ip = (pref("server_ip", "192.168.1.253") || "").trim();
if (!validIp(ip)) ip = "192.168.1.253";
let savedUser = (pref("admin_user", "admin") || "admin").trim() || "admin";

const admin = p => `http://${ip}:8190${p}`;
const text = (id, value) => { $(id).textContent = value ?? "--"; };

function node(tag, value, cls) {
  const el = document.createElement(tag);
  if (value != null) el.textContent = String(value);
  if (cls) el.className = cls;
  return el;
}

function button(label, fn, cls = "secondary") {
  const b = node("button", label, cls);
  b.type = "button";
  b.onclick = () => run(b, fn);
  return b;
}

function toast(message) {
  text("toast", message);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
}

async function run(b, fn) {
  if (b) b.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message || "Không thực hiện được."); }
  finally { if (b) b.disabled = false; }
}

window.vipiHttpResult = raw => {
  let r;
  try { r = parse(raw); } catch { return; }
  const p = pending.get(String(r?.reqId));
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(String(r.reqId));
  p.resolve(r);
};

function nativeHttp(method, url, body = null, contentType = "application/json") {
  const payload = body == null ? "" : (typeof body === "string" ? body : JSON.stringify(body));
  if (!N) {
    return fetch(url, {
      method,
      credentials: "include",
      headers: body == null ? {} : { "Content-Type": contentType },
      body: body == null ? undefined : payload
    }).then(async r => ({ status: r.status, ok: r.ok, body: await r.text() }));
  }
  return new Promise((resolve, reject) => {
    const reqId = String(++seq);
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new Error("Máy chủ không phản hồi."));
    }, 15000);
    pending.set(reqId, { resolve, timer });
    try { N.httpRequest(reqId, method, url, contentType, payload, "vipiHttpResult"); }
    catch (e) {
      clearTimeout(timer);
      pending.delete(reqId);
      reject(e);
    }
  });
}

async function request(method, url, body = null, type = "application/json", expectJson = true, allowRedirect = false) {
  const r = await nativeHttp(method, url, body, type);
  const okStatus = (r.status >= 200 && r.status < 300) || (allowRedirect && (r.status === 302 || r.status === 303));
  if (!okStatus) {
    if (r.status === 401 || r.status === 403) throw new Error("Vui lòng đăng nhập Web Admin.");
    if (r.status === 429) throw new Error("Đăng nhập tạm bị giới hạn, thử lại sau ít giây.");
    throw new Error(`Kết nối thất bại (${r.status || 0}).`);
  }
  if (!expectJson) return r;
  let data;
  try { data = parse(r.body); }
  catch { throw new Error("Phản hồi không phải JSON hợp lệ. Kiểm tra đăng nhập."); }
  if (data?.ok === false) throw new Error(data.error || "Yêu cầu bị từ chối.");
  return data;
}

function setIp(raw) {
  const value = raw.trim();
  if (!validIp(value)) throw new Error("Địa chỉ IPv4 không hợp lệ.");
  if (!savePref("server_ip", value)) throw new Error("Không lưu được IP.");
  if (ip !== value) {
    $("deviceGroups").replaceChildren();
    text("loginState", "Hãy đăng nhập máy chủ mới.");
    ["online", "rss", "version", "p50", "p95", "cache"].forEach(id => text(id, "--"));
    text("badge", "Chưa kết nối");
    $("badge").className = "badge";
  }
  ip = value;
  $("ip").value = $("settingsIp").value = ip;
}

function openExternal(path) {
  if (N) { if (!N.openExternalUrl(admin(path))) toast("Không mở được trang."); }
  else window.open(admin(path), "_blank", "noopener");
}
$$("[data-open]").forEach(b => { b.onclick = () => openExternal(b.dataset.open); });

async function refreshHome() {
  const host = ip;
  try {
    const r = await request("GET", `http://${host}:8191${API.status}`);
    if (ip !== host) return;
    const d = (r.status && typeof r.status === "object") ? r.status : r;
    text("badge", "Trực tuyến");
    $("badge").className = "badge";
    text("serverName", d.server || d.name || `Máy chủ ${ip}`);
    text("online", d.devices_online ?? d.online_count ?? d.online_devices ?? "--");
    const rss = Number(d.rss_mb ?? d.memory_rss_mb);
    text("rss", Number.isFinite(rss) && rss > 0 ? `${rss.toFixed(1)} MB` : "--");
    text("version", d.version || (d.protocol ? `V${d.protocol}` : "--"));
    if (Number(d.ws_port) > 0) $("setupWsPort").value = String(d.ws_port);
  } catch {
    if (ip === host) {
      text("badge", "Mất kết nối");
      $("badge").className = "badge bad";
      text("serverName", `Máy chủ ${ip}`);
      ["online", "rss", "version"].forEach(id => text(id, "--"));
    }
  }
}

function bindForm(id, fn) {
  $(id).onsubmit = e => {
    e.preventDefault();
    run($(id).querySelector("button[type=submit],button"), fn);
  };
}

bindForm("serverForm", async () => { setIp($("ip").value); await refreshHome(); toast("Đã lưu IP Server."); });
bindForm("settingsForm", async () => { setIp($("settingsIp").value); await refreshHome(); toast("Đã lưu IP Server."); });

bindForm("loginForm", async () => {
  const user = ($("username").value || "admin").trim() || "admin";
  const body = new URLSearchParams({
    username: user,
    password: $("password").value,
    remember: "1"
  }).toString();
  try {
    await request("POST", admin(API.login), body, "application/x-www-form-urlencoded", false, true);
    await request("GET", admin(API.pairing));
    savePref("admin_user", user);
    savedUser = user;
    text("loginState", `Đã đăng nhập (${user}).`);
    toast("Kết nối quản trị thành công.");
  } catch (e) {
    text("loginState", e.message || "Đăng nhập thất bại.");
    throw e;
  } finally {
    $("password").value = "";
  }
});

window.vipiDiscoveryResult = raw => {
  clearTimeout(scanTimer);
  $("scan").disabled = false;
  $("found").replaceChildren();
  let items;
  try { items = parse(raw); } catch { items = []; }
  if (!Array.isArray(items)) items = [];
  items.filter(d => validIp(String(d.ip))).forEach(d => {
    const b = button(`${d.name || "ViPi"} · ${d.ip} · ${d.devices_online ?? 0} loa`, async () => {
      setIp(String(d.ip));
      await refreshHome();
      toast("Đã chọn máy chủ.");
    }, "secondary wide");
    $("found").append(b);
  });
  if (!$("found").children.length) toast("Không tìm thấy máy chủ trong LAN.");
};

$("scan").onclick = () => {
  if (!N) return toast("Quét LAN cần ứng dụng Android.");
  $("scan").disabled = true;
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => { $("scan").disabled = false; toast("Quét LAN hết thời gian."); }, 15000);
  try { N.discoverServer("vipiDiscoveryResult"); }
  catch { clearTimeout(scanTimer); $("scan").disabled = false; toast("Không quét được LAN."); }
};

function formatUnix(ts) {
  if (!ts) return "--";
  try { return new Date(Number(ts) * 1000).toLocaleString("vi-VN", { hour12: false }); }
  catch { return "--"; }
}

async function pairingAction(action, d, room, name) {
  const body = { device_id: d.device_id };
  if (room !== undefined && room.trim()) body.room = room.trim();
  if (name !== undefined && name.trim()) body.name = name.trim();
  await request("POST", admin(API[action]), body);
  await refreshDevices();
  toast("Đã cập nhật thiết bị.");
}

function deviceCard(d) {
  const card = node("div", null, "device");
  card.dataset.id = d.device_id;
  const metaIp = d.last_ip || d.ip || "Chưa biết IP";
  const lastSeen = formatUnix(d.last_seen_unix || d.last_seen);
  card.append(
    node("h3", d.name || d.device_id),
    node("small", d.device_id),
    node("p", `${d.room || "Chưa đặt phòng"} · ${metaIp} · ${lastSeen}`, "muted")
  );
  const room = node("input"), name = node("input");
  room.value = d.room || ""; room.placeholder = "Tên phòng (VD: Phòng khách)";
  room.setAttribute("aria-label", "Tên phòng");
  name.value = d.name || ""; name.placeholder = "Tên loa";
  name.setAttribute("aria-label", "Tên loa");
  const actions = node("div", null, "row wrap");
  actions.style.marginTop = "10px";
  const del = () => {
    if (confirm("Xóa thiết bị này? Loa sẽ cần ghép nối lại.")) return pairingAction("delete", d);
  };
  const approve = () => pairingAction("approve", d, room.value, name.value);
  if (d.status === "pending") {
    card.append(
      node("div", /^\d{6}$/.test(d.pair_code || "") ? d.pair_code : "------", "code"),
      node("small", "Đối chiếu mã 6 số với loa trước khi duyệt."),
      node("label", "Tên loa"), name,
      node("label", "Tên phòng"), room
    );
    actions.append(button("Duyệt 1 chạm", approve, ""), button("Xóa", del, "danger"));
  } else if (d.status === "approved") {
    card.append(node("small", "Đã duyệt vĩnh viễn theo eFuse MAC — xóa flash loa vẫn nhận diện lại."), node("label", "Đổi phòng"), room);
    actions.append(
      button("Lưu phòng", () => pairingAction("rename", d, room.value)),
      button("Thu hồi", () => {
        if (confirm("Thu hồi quyền kết nối của loa?")) return pairingAction("revoke", d);
      }, "danger")
    );
  } else {
    actions.append(button("Duyệt lại", approve, ""), button("Xóa", del, "danger"));
  }
  card.append(actions);
  return card;
}

async function refreshDevices() {
  const host = ip;
  const r = await request("GET", admin(API.pairing));
  if (host !== ip) return [];
  const devices = Array.isArray(r) ? r : (r.devices ?? r.items);
  if (!Array.isArray(devices)) throw new Error("Schema danh sách thiết bị không hợp lệ.");
  $("deviceGroups").replaceChildren();
  [["pending", "Chờ duyệt"], ["approved", "Đã ghép nối"], ["revoked", "Đã thu hồi"]].forEach(([status, label]) => {
    const group = node("div", null, `panel ${status}`);
    const items = devices.filter(d => d.status === status);
    group.append(node("h3", `${label} (${items.length})`));
    if (!items.length) group.append(node("p", "Không có thiết bị.", "muted"));
    items.forEach(d => group.append(deviceCard(d)));
    $("deviceGroups").append(group);
  });
  return devices;
}

function showStep(n) {
  $$("[data-step]").forEach(el => { el.hidden = Number(el.dataset.step) !== n; });
  $$(".steps i").forEach((el, i) => el.classList.toggle("on", i < n));
}
function wifiSettings() { if (!N || !N.openWifiSettings()) toast("Hãy mở cài đặt Wi-Fi trên điện thoại."); }
function unbind() { try { N?.unbindNetwork(); } catch {} }

async function provision(method, path, body = null) {
  wizardBusy = true;
  try {
    if (N && !N.bindWifiForProvisioning()) throw new Error("Chưa kết nối Wi-Fi của loa (ViPi-Setup-XXXX).");
    const contentType = method === "POST" ? "application/x-www-form-urlencoded" : "";
    return await request(method, "http://192.168.4.1" + path, body, contentType, true, false);
  } finally {
    unbind();
    wizardBusy = false;
  }
}

$("addDevice").onclick = () => {
  provisionedId = "";
  $("wizard").hidden = false;
  $("setupForm").reset();
  $("setupForm").hidden = false;
  $("setupDone").hidden = true;
  $("setupIp").value = ip;
  if (!$("setupWsPort").value) $("setupWsPort").value = "3103";
  text("info", "");
  showStep(1);
};

function closeWizard() {
  if (wizardBusy) return toast("Đang cấu hình loa...");
  unbind();
  $("wifiPassword").value = "";
  $("wizard").hidden = true;
}
$("closeWizard").onclick = closeWizard;
$("wifiSettings").onclick = $("homeWifi").onclick = wifiSettings;
$("nextStep").onclick = () => showStep(2);

$("readInfo").onclick = () => run($("readInfo"), async () => {
  const r = await provision("GET", "/provision/info");
  const d = r.device ?? r;
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(d.device_id || "")) throw new Error("Loa trả Device ID không hợp lệ.");
  provisionedId = d.device_id.toUpperCase();
  if (d.speaker_name && !$("room").value) $("room").value = d.speaker_name;
  text("info", `${d.speaker_name || d.product || "ViPi Speaker"} · ${provisionedId}`);
  showStep(3);
  toast("Đã nhận diện loa.");
});

bindForm("setupForm", async () => {
  const targetIp = $("setupIp").value.trim();
  const wsPort = Number($("setupWsPort").value.trim() || 3103);
  if (!validIp(targetIp)) throw new Error("IP Server không hợp lệ.");
  if (!Number.isInteger(wsPort) || wsPort < 1 || wsPort > 65535) throw new Error("Cổng WS không hợp lệ.");
  if (!provisionedId) throw new Error("Chưa đọc định danh loa.");
  const room = $("room").value.trim();
  const body = new URLSearchParams({
    ssid: $("ssid").value,
    password: $("wifiPassword").value,
    speaker_name: room,
    server: targetIp,
    ws_url: `ws://${targetIp}:${wsPort}/ws`
  }).toString();
  try {
    await provision("POST", "/provision/setup", body);
    setIp(targetIp);
    $("setupForm").hidden = true;
    $("setupDone").hidden = false;
    toast("Đã gửi cấu hình cho loa.");
  } catch (e) {
    throw new Error(`${e.message} Nếu loa đã khởi động lại, hãy chuyển về Wi-Fi nhà để kiểm tra.`);
  } finally {
    $("wifiPassword").value = "";
  }
});

$("checkPair").onclick = () => run($("checkPair"), async () => {
  const devices = await refreshDevices();
  const d = devices.find(x => String(x.device_id).toUpperCase() === provisionedId);
  if (!d) return toast("Loa chưa xuất hiện. Chờ 10–15 giây trên Wi-Fi nhà rồi thử lại.");
  closeWizard();
  const card = $$(".device").find(el => el.dataset.id === d.device_id);
  if (card) {
    card.classList.add("highlight");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  toast(d.status === "approved" ? "Loa đã ghép nối sẵn." : "Hãy kiểm tra mã 6 số và bấm Duyệt 1 chạm.");
});

const familyCards = [
  ["▤", "Mua sắm", "shopping_count"],
  ["◷", "Ngày giỗ", "lunar_events_count"],
  ["✚", "Uống thuốc", "medications_count"],
  ["✉", "Hộp thư", "mailbox_count"],
  ["✓", "Thói quen", "habits_count"],
  ["≡", "Ghi chú", "notes_count"],
  ["♫", "Nhạc yêu thích", "favorites_count"],
  ["Aa", "Sửa lỗi STT", "stt_aliases_count"]
];

function renderFamily(d = {}) {
  const a = d.analytics ?? d;
  const metric = (v, s) => (typeof v === "number" && Number.isFinite(v) ? `${v.toFixed(0)}${s}` : "--");
  text("p50", metric(a.p50_ms ?? a.e2e_ttfa_p50_ms, "ms"));
  text("p95", metric(a.p95_ms ?? a.e2e_ttfa_p95_ms, "ms"));
  text("cache", metric(a.cache_hit_rate_pct, "%"));
  $("familyGrid").replaceChildren();
  familyCards.forEach(([icon, label, key]) => {
    const count = d[key];
    const b = node("button", null, "tile");
    b.append(
      node("span", icon),
      node("h3", label),
      node("small", typeof count === "number" ? `${count} mục` : "Mở quản lý ↗")
    );
    b.onclick = () => openExternal("/family");
    $("familyGrid").append(b);
  });
}

async function refreshFamily() {
  const host = ip;
  const d = await request("GET", admin(API.hub));
  if (host === ip) renderFamily(d);
}

bindForm("commandForm", async () => {
  const command = $("command").value.trim();
  const kind = $("commandKind").value || "shopping";
  const path = COMMAND_PATHS[kind] || COMMAND_PATHS.shopping;
  if (!command) return;
  const r = await request("POST", admin(path), { text: command });
  text("commandReply", r.reply ?? r.message ?? "Đã gửi lệnh.");
  $("command").value = "";
  await refreshFamily();
});

$("logout").onclick = () => run($("logout"), async () => {
  await request("GET", admin(API.logout), null, "", false, true);
  $("deviceGroups").replaceChildren();
  renderFamily();
  text("loginState", "Đã đăng xuất.");
  toast("Đã đăng xuất Web Admin.");
});

function showTab(tab) {
  $$("[data-page]").forEach(e => { e.hidden = e.dataset.page !== tab; });
  $$("[data-tab]").forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  if (tab === "home") refreshHome();
  if (tab === "devices") run(null, refreshDevices);
  if (tab === "family") run(null, refreshFamily);
}

$$("[data-tab]").forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
$("refreshHome").onclick = () => run($("refreshHome"), refreshHome);
$("refreshDevices").onclick = () => run($("refreshDevices"), refreshDevices);
$("refreshFamily").onclick = () => run($("refreshFamily"), refreshFamily);

$("ip").value = $("settingsIp").value = ip;
$("username").value = savedUser;
renderFamily();
refreshHome();
window.addEventListener("pagehide", unbind);
