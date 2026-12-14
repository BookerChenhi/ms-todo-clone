// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: check-double;

/**
 * MS To Do Clone <-> Apple iCloud Reminders Bidirectional Sync Bridge
 *
 * Runs inside the free iOS App Store app "Scriptable" (no Apple Developer account required).
 * Uses native EventKit bindings (`Calendar.forReminders`, `Reminder.all`) and syncs with
 * your Cloudflare Pages / Worker `/api/bridge/reminders/sync` endpoint.
 */

const WORKER_BASE_URL = "https://你的项目名.pages.dev";
const SYNC_API_TOKEN = "填入你在Cloudflare设置的SYNC_API_TOKEN";
const DEVICE_ID = Device.name() || "ios-scriptable";
const STATE_KEY = "ms_todo_clone_last_synced_at";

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

  const req = new Request(`${WORKER_BASE_URL.replace(/\/+$/, "")}/api/bridge/reminders/sync`);
  req.method = "POST";
  req.headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${SYNC_API_TOKEN}`,
  };
  req.body = JSON.stringify(payload);

  const result = await req.loadJSON();
  const statusCode = req.response ? req.response.statusCode : 0;
  if (statusCode < 200 || statusCode >= 300) {
    throw new Error(`Sync HTTP ${statusCode}: ${JSON.stringify(result)}`);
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
    const ackReq = new Request(`${WORKER_BASE_URL.replace(/\/+$/, "")}/api/bridge/reminders/ack`);
    ackReq.method = "POST";
    ackReq.headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SYNC_API_TOKEN}`,
    };
    ackReq.body = JSON.stringify({ taskBindings });
    await ackReq.loadJSON();
  }

  if (result.serverTime) {
    setLastSyncedAt(result.serverTime);
  }

  const summary = `同步完成: 导入列表 ${result.stats.listsImported} / 新增 ${result.stats.tasksCreated} / 更新 ${result.stats.tasksUpdated} / 写回提醒事项 ${result.stats.actionsDispatched}`;
  console.log(summary);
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
