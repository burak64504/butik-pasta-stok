"use strict";

const { createHash } = require("crypto");
const { orderKey, allTokens } = require("./lib");

// One durable attempt per order/device. The marker is claimed transactionally
// before contacting FCM, so overlapping schedulers cannot send the same push twice.
async function sendDeliveryOnce({ admin, room, data, orders, buildMessage, appUrl }) {
  const tokens = allTokens(data);
  if (!tokens.length || !orders.length) return;

  const sentKeys = [];
  const invalidTokens = new Set();

  for (const order of orders) {
    const key = orderKey(order);
    const { title, body } = buildMessage(order);
    let attemptedAny = false;

    for (const token of tokens) {
      const markerId = createHash("sha256").update(key + "|" + token).digest("hex");
      const marker = room.ref.collection("deliveryNotificationAttempts").doc(markerId);

      const claimed = await admin.firestore().runTransaction(async (tx) => {
        const existing = await tx.get(marker);
        if (existing.exists) return false;
        tx.create(marker, {
          orderKey: key,
          status: "claimed",
          claimedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        return true;
      });

      if (!claimed) {
        attemptedAny = true;
        continue;
      }

      try {
        const response = await admin.messaging().sendEachForMulticast({
          tokens: [token],
          data: {
            title,
            body,
            orderId: String(order.id),
            tag: "delivery-" + key,
            url: appUrl + "?tab=orders"
          },
          webpush: { headers: { Urgency: "high", TTL: "86400" } }
        });

        const result = response.responses[0];
        if (result && result.success) {
          await marker.update({
            status: "sent",
            completedAt: admin.firestore.FieldValue.serverTimestamp()
          });
          console.log("delivery notification sent once", room.id, key);
        } else {
          const code = (result && result.error && result.error.code) || "unknown";
          await marker.update({
            status: "failed",
            errorCode: code,
            completedAt: admin.firestore.FieldValue.serverTimestamp()
          });
          if (code.includes("registration-token-not-registered") ||
              code.includes("invalid-registration-token")) invalidTokens.add(token);
          console.error("delivery notification attempt failed", room.id, key, code);
        }
      } catch (error) {
        await marker.update({
          status: "failed",
          errorCode: String((error && error.code) || error || "unknown").slice(0, 300),
          completedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        console.error("delivery notification attempt errored", room.id, key, error);
      }
      attemptedAny = true;
    }

    if (attemptedAny) sentKeys.push(key);
  }

  const update = {};
  if (sentKeys.length) {
    update.sentDeliveryKeys = admin.firestore.FieldValue.arrayUnion(...sentKeys);
  }
  if (invalidTokens.size) {
    update.fcmTokens = admin.firestore.FieldValue.arrayRemove(...invalidTokens);
  }
  if (Object.keys(update).length) await room.ref.set(update, { merge: true });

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
}

module.exports = sendDeliveryOnce;
