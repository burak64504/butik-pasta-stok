"use strict";

const admin = require("firebase-admin");
const sendDeliveryOnce = require("./delivery-once");
const {
  istanbulNow, buildMessage, buildDeliveryMessage,
  selectDue, selectDeliveryDue, allTokens, isNewTest, orderKey
} = require("./lib");

const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!rawServiceAccount) {
  throw new Error("GitHub Actions secret FIREBASE_SERVICE_ACCOUNT_JSON is not configured.");
}

const serviceAccount = JSON.parse(rawServiceAccount);
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();
const APP_URL = "https://burak64504.github.io/butik-pasta-stok/";

async function sendPrepBatch(room, data, orders) {
  const tokens = allTokens(data);
  if (!tokens.length || !orders.length) return 0;

  let sentCount = 0;
  const sentKeys = [];
  const invalidTokens = new Set();

  for (const order of orders) {
    const message = buildMessage(order);
    const key = orderKey(order);
    const url = APP_URL + "?tab=orders";

    const response = await admin.messaging().sendEachForMulticast({
      tokens,
      data: {
        title: message.title,
        body: message.body,
        orderId: String(order.id),
        tag: "prep-" + key,
        url
      },
      webpush: {
        headers: { Urgency: "high", TTL: "86400" },
        fcmOptions: { link: url }
      }
    });

    if (response.successCount > 0) {
      sentKeys.push(key);
      sentCount += response.successCount;
    }

    response.responses.forEach((result, index) => {
      const code = (result.error && result.error.code) || "";
      if (!result.success && (
        code.includes("registration-token-not-registered") ||
        code.includes("invalid-registration-token")
      )) invalidTokens.add(tokens[index]);
    });

    console.log("prep reminder", room.id, key,
      "success:", response.successCount, "failure:", response.failureCount);
  }

  const updates = {};
  if (sentKeys.length) updates.sentReminderKeys = admin.firestore.FieldValue.arrayUnion(...sentKeys);
  if (invalidTokens.size) updates.fcmTokens = admin.firestore.FieldValue.arrayRemove(...invalidTokens);
  if (Object.keys(updates).length) await room.ref.set(updates, { merge: true });

  if (invalidTokens.size) {
    for (const [deviceId, token] of Object.entries(data.deviceTokens || {})) {
      if (invalidTokens.has(token)) {
        await room.ref.update(
          new admin.firestore.FieldPath("deviceTokens", deviceId),
          admin.firestore.FieldValue.delete()
        );
      }
    }
  }
  return sentCount;
}

async function processTestRequest(room, data) {
  const requestId = data.testRequest && data.testRequest.id;
  if (!requestId || String(requestId) === String(data.processedTestRequestId || "")) return 0;
  const tokens = allTokens(data);
  if (!tokens.length) {
    console.log("Test request waiting for registered devices:", room.id);
    return 0;
  }

  const response = await admin.messaging().sendEachForMulticast({
    tokens,
    data: {
      title: "🔔 Test bildirimi",
      body: "Bildirimler çalışıyor!",
      orderId: "test",
      tag: "test-" + String(requestId),
      url: APP_URL + "?tab=orders"
    },
    webpush: { headers: { Urgency: "high", TTL: "600" } }
  });

  console.log("Test notification", room.id,
    "success:", response.successCount, "failure:", response.failureCount);
  if (response.successCount > 0) {
    await room.ref.set({ processedTestRequestId: String(requestId) }, { merge: true });
  }
  return response.successCount;
}

async function main() {
  const { today, hour } = istanbulNow();
  const rooms = await db.collection("sharedStocks").get();
  let prepSent = 0;
  let deliverySent = 0;
  let testSent = 0;

  for (const room of rooms.docs) {
    try {
      testSent += await processTestRequest(room, room.data() || {});
    } catch (error) {
      console.error("Test notification failed for room", room.id, error);
    }
  }

  if (hour < 9) {
    console.log("Scheduled reminders skipped before 09:00 Europe/Istanbul.");
    return;
  }

  for (const room of rooms.docs) {
    try {
      const data = room.data() || {};
      const orders = data.payload && data.payload.orders;
      const sentPrep = new Set(Array.isArray(data.sentReminderKeys) ? data.sentReminderKeys : []);
      const sentDelivery = new Set(Array.isArray(data.sentDeliveryKeys) ? data.sentDeliveryKeys : []);

      const prepDue = selectDue(orders, today, sentPrep);
      const deliveryDue = selectDeliveryDue(orders, today, sentDelivery);

      prepSent += await sendPrepBatch(room, data, prepDue);
      const before = await room.ref.get();
      const beforeKeys = new Set(Array.isArray((before.data() || {}).sentDeliveryKeys)
        ? before.data().sentDeliveryKeys : []);
      await sendDeliveryOnce({
        admin, room, data, orders: deliveryDue,
        buildMessage: buildDeliveryMessage, appUrl: APP_URL
      });
      const after = await room.ref.get();
      const afterKeys = new Set(Array.isArray((after.data() || {}).sentDeliveryKeys)
        ? after.data().sentDeliveryKeys : []);
      for (const order of deliveryDue) {
        if (!beforeKeys.has(orderKey(order)) && afterKeys.has(orderKey(order))) deliverySent++;
      }
    } catch (error) {
      console.error("Reminder processing failed for room", room.id, error);
    }
  }

  console.log("Reminder check completed for", today,
    "- test device deliveries:", testSent,
    "- prep sends:", prepSent,
    "- delivery orders processed:", deliverySent);
}

main().then(() => process.exit(0)).catch(error => {
  console.error("Reminder check failed:", error);
  process.exit(1);
});
