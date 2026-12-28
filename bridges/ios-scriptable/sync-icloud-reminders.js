// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: check-double;

/**
 * MS To Do Clone <-> Apple iCloud Reminders Bidirectional Sync Bridge (Optional Add-on)
 *
 * 兼容两种后端部署版本：
 * - 版本 A：Cloudflare Workers + D1（例：https://my-ms-todo.pages.dev）
 * - 版本 B：自有服务器部署（例：https://todo.yourdomain.com）
 *
 * 使用前提：
 * 1. 服务端已开启环境变量 ENABLE_ICLOUD_SYNC=true
 * 2. 登录网页后点击左下角「账号与设置」→ 打开「启用 iCloud 提醒事项同步」开关 → 复制你的专属 Bridge Token
 * 3. 将服务端地址与 Bridge Token 填入下方两个常量，脚本名称保存为 SyncMSToDo
 */

const SERVER_BASE_URL = "https://todo.yourdomain.com";
const MY_BRIDGE_TOKEN = "从ToDo网页左下角[账号与设置]复制你的专属Bridge Token";
const DEVICE_ID = Device.name() || "ios-scriptable";
const STATE_KEY = "ms_todo_clone_last_synced_at_v3";

function toIsoOrNull(date) {
  return date ? new Date(date).toISOString() : null;
}

function toLocalYmd(date) {
  if (!date) return null;
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseLocalYmd(ymd) {
  const parts = String(ymd).split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 9, 0, 0);
}

function getLastSyncedAt() {
  return Keychain.contains(STATE_KEY) ? Keychain.get(STATE_KEY) : null;
}

function setLastSyncedAt(iso) {
  Keychain.set(STATE_KEY, iso);
}

function getReturnUrl() {
  try {
    if (args && args.queryParameters && args.queryParameters.returnUrl) {
      return String(args.queryParameters.returnUrl);
    }
  } catch (_) {
    // ignore
  }
  return null;
}

async function runSync() {
  const reminderLists = await Calendar.forReminders();
  const reminders = await Reminder.all(reminderLists);

  const listById = new Map();
  const listByTitle = new Map();
  for (const cal of reminderLists) {
    listById.set(cal.identifier, cal);
    listByTitle.set(cal.title.trim().toLowerCase(), cal);
  }

  const reminderById = new Map();
  for (const r of reminders) {
    reminderById.set(r.identifier, r);
  }

  const payload = {
    deviceId: DEVICE_ID,
    lastSyncedAt: getLastSyncedAt(),
    lists: reminderLists.map((cal) => ({
      appleCalendarId: cal.identifier,
      title: cal.title,
      colorHex: cal.color ? `#${cal.color.hex}` : null,
    })),
    reminders: reminders.map((r) => ({
      appleReminderId: r.identifier,
      appleCalendarId: r.calendar.identifier,
      title: r.title || "",
      notes: r.notes || "",
      isCompleted: Boolean(r.isCompleted),
      completedAt: toIsoOrNull(r.completionDate),
      priority: typeof r.priority === "number" ? r.priority : 0,
      dueDate: toLocalYmd(r.dueDate),
      dueHasTime: Boolean(r.dueDateIncludesTime),
      updatedAt:
        toIsoOrNull(r.lastModifiedDate || r.completionDate || r.creationDate) ||
        new Date().toISOString(),
    })),
  };

  const baseUrl = SERVER_BASE_URL.replace(/\/+$/, "");
  const req = new Request(`${baseUrl}/api/bridge/reminders/sync`);
  req.method = "POST";
  req.headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${MY_BRIDGE_TOKEN}`,
  };
  req.body = JSON.stringify(payload);

  const result = await req.loadJSON();
  const statusCode = req.response ? req.response.statusCode : 0;
  if (statusCode < 200 || statusCode >= 300) {
    const msg = result && result.error ? result.error : JSON.stringify(result);
    throw new Error(`同步失败 (HTTP ${statusCode}): ${msg}`);
  }

  const defaultCalendar = await Calendar.defaultForReminders();
  const taskBindings = [];

  for (const action of result.actions || []) {
    if (action.action === "delete_reminder" && action.appleReminderId) {
      const target = reminderById.get(action.appleReminderId);
      if (target) {
        target.remove();
      }
      continue;
    }

    if (action.action === "upsert_reminder" && action.payload) {
      let target = action.appleReminderId ? reminderById.get(action.appleReminderId) : null;
      const isNew = !target;
      if (!target) {
        target = new Reminder();
      }

      let cal = action.appleCalendarId ? listById.get(action.appleCalendarId) : null;
      if (!cal && action.payload.listTitle) {
        cal = listByTitle.get(action.payload.listTitle.trim().toLowerCase());
      }
      target.calendar = cal || defaultCalendar;
      target.title = action.payload.title || "未命名任务";
      target.notes = action.payload.notes || "";
      target.isCompleted = Boolean(action.payload.isCompleted);
      target.priority = typeof action.payload.priority === "number" ? action.payload.priority : 0;

      if (action.payload.dueDate) {
        target.dueDate = parseLocalYmd(action.payload.dueDate);
        target.dueDateIncludesTime = Boolean(action.payload.dueHasTime);
      } else {
        target.dueDate = null;
      }

      target.save();

      if (isNew && action.taskId && target.identifier) {
        taskBindings.push({
          taskId: action.taskId,
          appleReminderId: target.identifier,
        });
      }
    }
  }

  if (taskBindings.length > 0) {
    const ackReq = new Request(`${baseUrl}/api/bridge/reminders/ack`);
    ackReq.method = "POST";
    ackReq.headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${MY_BRIDGE_TOKEN}`,
    };
    ackReq.body = JSON.stringify({ taskBindings });
    await ackReq.loadJSON();
  }

  if (result.serverTime) {
    setLastSyncedAt(result.serverTime);
  }

  const summary = `同步完成: 导入列表 ${result.stats.listsImported} / 新增 ${result.stats.tasksCreated} / 更新 ${result.stats.tasksUpdated} / 写回提醒事项 ${result.stats.actionsDispatched}`;
  console.log(summary);

  const returnUrl = getReturnUrl();
  if (returnUrl) {
    Safari.open(returnUrl);
    return;
  }

  if (config.runsInApp) {
    const alert = new Alert();
    alert.title = "To Do ↔ iCloud 同步";
    alert.message = summary;
    alert.addAction("好");
    await alert.present();
  }
}

try {
  await runSync();
} catch (err) {
  console.error(err);
  if (config.runsInApp) {
    const alert = new Alert();
    alert.title = "同步失败";
    alert.message = String(err && err.message ? err.message : err);
    alert.addAction("好");
    await alert.present();
  }
} finally {
  Script.complete();
}
