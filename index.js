"use strict";
const { onSchedule } = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { istanbulNow, buildMessage, selectDue, newOrders, otherDeviceTokens, allTokens, isNewTest, newOrderMessage, orderForPush } = require("./lib");

admin.initializeApp();
const db = admin.firestore();
const APP_URL = "https://burak64504.github.io/butik-pasta-stok/";
const FIRST_HOUR = 8; // gece yarısı değil, sabah 08:00'dan sonra gönder

exports.sendCakePrepReminders = onSchedule({
  schedule: "every 15 minutes",
  timeZone: "Europe/Istanbul",
  region: "europe-west1",
  retryCount: 3
}, async () => {
  const { today, hour } = istanbulNow();
  if (hour < FIRST_HOUR) return;

  const rooms = await db.collection("sharedStocks").get();
  for (const room of rooms.docs) {
    try {
      const data = room.data() || {};
      const tokens = Array.isArray(data.fcmTokens) ? data.fcmTokens.filter(Boolean) : [];
      if (!tokens.length) continue;
      const sent = new Set(Array.isArray(data.sentReminderKeys) ? data.sentReminderKeys : []);
      const due = selectDue(data.payload && data.payload.orders, today, sent);
      if (!due.length) continue;

      const sentKeys = [];
      const invalidTokens = new Set();
      for (const order of due) {
        const { title, body } = buildMessage(order, today);
        // Yalnızca "data" mesajı: bildirimi service worker tek sefer gösterir (çift bildirim olmaz).
        const response = await admin.messaging().sendEachForMulticast({
          tokens,
          data: { title, body, orderId: String(order.id), url: APP_URL + "?tab=orders" },
          webpush: { headers: { Urgency: "high", TTL: "86400" } }
        });
        if (response.successCount > 0) sentKeys.push(String(order.id) + ":" + String(order.date));
        response.responses.forEach((result, index) => {
          const code = (result.error && result.error.code) || "";
          if (!result.success && (code.includes("registration-token-not-registered") || code.includes("invalid-registration-token"))) {
            invalidTokens.add(tokens[index]);
          }
        });
      }
      const update = {};
      if (invalidTokens.size) update.fcmTokens = admin.firestore.FieldValue.arrayRemove(...invalidTokens);
      if (sentKeys.length) update.sentReminderKeys = admin.firestore.FieldValue.arrayUnion(...sentKeys);
      if (Object.keys(update).length) await room.ref.set(update, { merge: true });
    } catch (error) {
      console.error("Reminder failed for room", room.id, error);
    }
  }
});

// Siparişi giren telefon hariç diğer telefona, uygulaması kapalı olsa da anında "Yeni sipariş" bildirimi gider.
// Not: region, Firestore veritabanı konumuyla uyumlu olmalıdır (burada Frankfurt = europe-west3).
exports.notifyNewOrder = onDocumentWritten({
  document: "sharedStocks/{roomId}",
  region: "europe-west3" // Firestore veritabanı konumu (Frankfurt) ile aynı olmalı
}, async (event) => {
  const before = event.data && event.data.before && event.data.before.data();
  const after = event.data && event.data.after && event.data.after.data();
  if (!after) return;
  if (isNewTest(before, after)) {
    const testTokens = allTokens(after);
    console.log("Test bildirimi, token sayısı:", testTokens.length);
    if (testTokens.length) {
      const res = await admin.messaging().sendEachForMulticast({
        tokens: testTokens,
        data: { title: "🔔 Test bildirimi", body: "Bildirimler çalışıyor!", orderId: "test", url: APP_URL + "?tab=orders" },
        webpush: { headers: { Urgency: "high", TTL: "600" } }
      });
      console.log("Test sonucu: başarılı", res.successCount, "hatalı", res.failureCount);
    }
    return;
  }
  const fresh = newOrders(before, after);
  if (!fresh.length) return;
  const tokens = otherDeviceTokens(after);
  if (!tokens.length) return;
  for (const order of fresh) {
    const { title, body } = newOrderMessage(order);
    const res = await admin.messaging().sendEachForMulticast({
      tokens,
      data: { title, body, orderId: String(order.id), order: orderForPush(order), url: APP_URL + "?tab=orders" },
      webpush: { headers: { Urgency: "high", TTL: "86400" } }
    });
    console.log("Yeni sipariş bildirimi: başarılı", res.successCount, "hatalı", res.failureCount);
  }
});
