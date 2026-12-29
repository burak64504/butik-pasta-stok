"use strict";

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");
const sendDeliveryOnce = require("./delivery-once");
const {
  istanbulNow, buildMessage, buildDeliveryMessage, selectDue,
  selectDeliveryDue, allTokens, isNewTest, orderKey
} = require("./lib");

admin.initializeApp();
const db = admin.firestore();
const APP_URL = "https://burak64504.github.io/butik-pasta-stok/";
const REGION = "europe-west1";

async function sendReminderBatch(room, data, orders, titleBuilder, sentField) {
  const tokens = allTokens(data);
  if (!tokens.length || !orders.length) return;

  const sentKeys = [];
  const invalidTokens = new Set();
  for (const order of orders) {
    const { title, body } = titleBuilder(order);
    const key = orderKey(order);
    const response = await admin.messaging().sendEachForMulticast({
      tokens,
      // Data-only push: bildirimi yalnızca service worker gösterir.
      data: {
        title,
        body,
        orderId: String(order.id),
        tag: "prep-" + key,
        url: APP_URL + "?tab=orders"
      },
      webpush: { headers: { Urgency: "high", TTL: "86400" } }
    });

    if (response.successCount > 0) sentKeys.push(key);
    response.responses.forEach((result, index) => {
      const code = (result.error && result.error.code) || "";
      if (!result.success && (
        code.includes("registration-token-not-registered") ||
        code.includes("invalid-registration-token")
      )) invalidTokens.add(tokens[index]);
    });
    console.log("prep reminder", room.id, key, "success:", response.successCount, "failure:", response.failureCount);
  }

  const update = {};
  if (sentKeys.length) update[sentField] = admin.firestore.FieldValue.arrayUnion(...sentKeys);
  if (invalidTokens.size) update.fcmTokens = admin.firestore.FieldValue.arrayRemove(...invalidTokens);
  if (Object.keys(update).length) await room.ref.set(update, { merge: true });
  if (invalidTokens.size) {
    for (const [deviceId, token] of Object.entries(data.deviceTokens || {})) {
      if (invalidTokens.has(token)) {
        await room.ref.update(new admin.firestore.FieldPath("deviceTokens", deviceId), admin.firestore.FieldValue.delete());
      }
    }
  }
}

exports.sendCakePrepReminders = onSchedule({
  schedule: "every 5 minutes",
  timeZone: "Europe/Istanbul",
  region: REGION,
  retryCount: 3,
  maxInstances: 1
}, async () => {
  const { today, hour } = istanbulNow();
  if (hour < 9) return; // Bildirimler Türkiye saatiyle 09:00’dan önce gönderilmez.
  const rooms = await db.collection("sharedStocks").get();

  for (const room of rooms.docs) {
    try {
      const data = room.data() || {};
      const orders = data.payload && data.payload.orders;
      const sentPrep = new Set(Array.isArray(data.sentReminderKeys) ? data.sentReminderKeys : []);
      const sentDelivery = new Set(Array.isArray(data.sentDeliveryKeys) ? data.sentDeliveryKeys : []);
      const prepDue = selectDue(orders, today, sentPrep);
      const deliveryDue = selectDeliveryDue(orders, today, sentDelivery);

      await sendReminderBatch(room, data, prepDue, buildMessage, "sentReminderKeys");
      // Delivery-day pushes use a per-order, per-device Firestore transaction lock.
      // This also protects against a simultaneous GitHub Actions/manual run.
      await sendDeliveryOnce({
        admin, room, data, orders: deliveryDue,
        buildMessage: buildDeliveryMessage, appUrl: APP_URL
      });
    } catch (error) {
      console.error("Scheduled order reminders failed for room", room.id, error);
    }
  }
});

// Test bildirim düğmesi için korunur. Yeni sipariş bildirimi gönderilmez.
exports.notifyNewOrder = onDocumentWritten({
  document: "sharedStocks/{roomId}",
  region: "europe-west3"
}, async (event) => {
  const before = event.data && event.data.before && event.data.before.data();
  const after = event.data && event.data.after && event.data.after.data();
  if (!after || !isNewTest(before, after)) return;

  const tokens = allTokens(after);
  console.log("Test bildirimi, token sayısı:", tokens.length);
  if (!tokens.length) return;
  const response = await admin.messaging().sendEachForMulticast({
    tokens,
    data: {
      title: "🔔 Test bildirimi",
      body: "Bildirimler çalışıyor!",
      orderId: "test",
      tag: "test-" + String(after.testRequest.id),
      url: APP_URL + "?tab=orders"
    },
    webpush: { headers: { Urgency: "high", TTL: "600" } }
  });
  console.log("Test sonucu: başarılı", response.successCount, "hatalı", response.failureCount);
});
