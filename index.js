const { onSchedule } = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");

admin.initializeApp();

const db = admin.firestore();
const APP_URL = "https://burak64504.github.io/butik-pasta-stok/";

function dateMinusTwoDays(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return null;
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 2)).toISOString().slice(0, 10);
}

function localToday() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

exports.sendCakePrepReminders = onSchedule({
  schedule: "every 15 minutes",
  timeZone: "Europe/Istanbul",
  region: "europe-west1",
  retryCount: 3
}, async () => {
  const today = localToday();
  const rooms = await db.collection("sharedStocks").get();

  for (const room of rooms.docs) {
    const data = room.data() || {};
    const orders = Array.isArray(data.payload?.orders) ? data.payload.orders : [];
    const tokens = Array.isArray(data.fcmTokens) ? data.fcmTokens.filter(Boolean) : [];
    const sent = new Set(Array.isArray(data.sentReminderKeys) ? data.sentReminderKeys : []);

    if (!tokens.length) continue;

    const due = orders.filter(order => {
      if (!order || order.done || !order.date || order.date < today) return false;
      const key = String(order.id) + ":" + String(order.date);
      return dateMinusTwoDays(order.date) === today && !sent.has(key);
    });

    if (!due.length) continue;

    const sentKeys = [];
    for (const order of due) {
      const cake = String(order.cake || "pasta").trim();
      const customer = String(order.customer || "").trim();
      const title = "Pandispanya hazırlık zamanı!";
      const body = "Bugün " + cake + " için pandispanyayı hazırlama zamanı. Teslimata iki gün kaldı." +
        (customer ? " (" + customer + ")" : "");
      const url = APP_URL + "?tab=orders";
      const response = await admin.messaging().sendEachForMulticast({
        tokens,
        notification: { title, body },
        data: { orderId: String(order.id), url },
        webpush: {
          fcmOptions: { link: url },
          notification: { icon: APP_URL + "icon-192.png", badge: APP_URL + "icon-192.png" }
        }
      });

      if (response.successCount > 0) sentKeys.push(String(order.id) + ":" + String(order.date));

      const invalidTokens = [];
      response.responses.forEach((result, index) => {
        if (!result.success) {
          const code = result.error?.code || "";
          if (code.includes("registration-token-not-registered") ||
              code.includes("invalid-registration-token")) {
            invalidTokens.push(tokens[index]);
          }
        }
      });

      if (invalidTokens.length) {
        await room.ref.set({
          fcmTokens: admin.firestore.FieldValue.arrayRemove(...invalidTokens)
        }, { merge: true });
      }
    }

    if (sentKeys.length) {
      await room.ref.set({
        sentReminderKeys: admin.firestore.FieldValue.arrayUnion(...sentKeys)
      }, { merge: true });
    }
  }
});
