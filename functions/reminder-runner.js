const admin = require("firebase-admin");
const crypto = require("crypto");

const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!rawServiceAccount) throw new Error("GitHub Actions secret FIREBASE_SERVICE_ACCOUNT_JSON is not configured.");

const serviceAccount = JSON.parse(rawServiceAccount);
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();
const APP_URL = "https://burak64504.github.io/butik-pasta-stok/";

function dateMinusTwoDays(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return null;
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 2)).toISOString().slice(0, 10);
}
function localToday() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}
function localHour() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Istanbul", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  return Number(parts.find(part => part.type === "hour")?.value || 0);
}
function tokenReminderKey(order, token) {
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex").slice(0, 20);
  return String(order.id) + ":" + String(order.date) + ":" + tokenHash;
}
async function main() {
  const today = localToday();
  if (localHour() < 9) {
    console.log("Reminder check skipped before 09:00 Europe/Istanbul.");
    return;
  }
  const rooms = await db.collection("sharedStocks").get();
  let sentCount = 0;
  for (const room of rooms.docs) {
    const data = room.data() || {};
    const orders = Array.isArray(data.payload?.orders) ? data.payload.orders : [];
    const tokens = Array.isArray(data.fcmTokens) ? [...new Set(data.fcmTokens.filter(Boolean))] : [];
    const sent = new Set(Array.isArray(data.sentReminderKeys) ? data.sentReminderKeys : []);
    if (!tokens.length) continue;
    const due = orders.filter(order => {
      if (!order || order.done || order.cancelled || !order.id || !order.date || order.date < today) return false;
      const legacyKey = String(order.id) + ":" + String(order.date);
      return !sent.has(legacyKey) && dateMinusTwoDays(order.date) === today &&
        tokens.some(token => !sent.has(tokenReminderKey(order, token)));
    });
    for (const order of due) {
      const pendingTokens = tokens.filter(token => !sent.has(tokenReminderKey(order, token)));
      if (!pendingTokens.length) continue;
      const cake = String(order.cake || "pasta").trim();
      const customer = String(order.customer || "").trim();
      const title = "🎂 Pandispanya hazırlama zamanı!";
      const body = "Bugün " + cake + " için pandispanyayı hazırlama zamanı. Teslimata iki gün kaldı." +
        (customer ? " (" + customer + ")" : "");
      const url = APP_URL + "?tab=orders";
      // Data-only mesaj: bildirimi yalnızca sw.js onBackgroundMessage gösterecek.
      const response = await admin.messaging().sendEachForMulticast({
        tokens: pendingTokens,
        data: {
          orderId: String(order.id), title, body, url,
          tag: "prep-" + String(order.id) + "-" + String(order.date)
        },
        webpush: { fcmOptions: { link: url } }
      });
      const successfulKeys = [];
      const invalidTokens = [];
      response.responses.forEach((result, index) => {
        const token = pendingTokens[index];
        if (result.success) {
          successfulKeys.push(tokenReminderKey(order, token));
          sentCount++;
        } else {
          const code = result.error?.code || "";
          console.error("FCM send failed:", code);
          if (code.includes("registration-token-not-registered") || code.includes("invalid-registration-token")) invalidTokens.push(token);
        }
      });
      if (successfulKeys.length) await room.ref.set({ sentReminderKeys: admin.firestore.FieldValue.arrayUnion(...successfulKeys) }, { merge: true });
      if (invalidTokens.length) await room.ref.set({ fcmTokens: admin.firestore.FieldValue.arrayRemove(...invalidTokens) }, { merge: true });
    }
  }
  console.log("Reminder check completed for", today, "- successful device deliveries:", sentCount);
}
main().then(() => process.exit(0)).catch(error => { console.error("Reminder check failed:", error); process.exit(1); });
