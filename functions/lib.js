"use strict";

function dateMinusTwoDays(isoDate) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(String(isoDate || ""))) return null;
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 2)).toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  const a = Date.parse(fromIso + "T12:00:00Z");
  const b = Date.parse(toIso + "T12:00:00Z");
  return Math.round((b - a) / 86400000);
}

function istanbulNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", hourCycle: "h23"
  }).formatToParts(now);
  const v = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return { today: v.year + "-" + v.month + "-" + v.day, hour: Number(v.hour) };
}

function cakeFlavor(cake) {
  return String(cake || "")
    .replace(/pasta(sı|si|ları|lari)?(?![a-zçğıöşüÇĞİÖŞÜ])/gi, "")
    .replace(/\\s+/g, " ").trim().toLocaleLowerCase("tr-TR");
}

function activeOrder(order) {
  return !!order && !order.done && !order.cancelled && /^\\d{4}-\\d{2}-\\d{2}$/.test(String(order.date || ""));
}

function buildMessage(order) {
  const flavor = cakeFlavor(order.cake);
  const customer = String(order.customer || "").trim();
  return {
    title: "🎂 Pandispanya hazırlama zamanı!",
    body: "Bugün " + (flavor ? flavor + " " : "") + "pandispanya yapmalısın!" + (customer ? " (" + customer + ")" : "")
  };
}

function buildDeliveryMessage(order) {
  const customer = String(order.customer || "").trim();
  const cake = String(order.cake || "").trim();
  const details = [customer, cake].filter(Boolean).join(" için hazırladığın ");
  return {
    title: "🎁 Bugün büyük gün! Pasta teslimatı var.",
    body: details
      ? "Bugün " + details + " teslim edilecek. Teslimatı unutma, bol satışlar! ❤️"
      : "Bugün pasta teslimatın var. Hazırladığın pastayı müşterine teslim etmeyi unutma! ❤️"
  };
}

function orderKey(order) {
  return String(order.id) + ":" + String(order.date);
}

// Sadece teslimattan tam iki takvim günü önce gönderilir; gecikmiş hatırlatma yoktur.
function selectDue(orders, today, sentSet) {
  return (Array.isArray(orders) ? orders : []).filter(order =>
    activeOrder(order) && dateMinusTwoDays(order.date) === today && !sentSet.has(orderKey(order))
  );
}

// Teslimat günü bildirimi, pandispanya bildiriminden bağımsız ve bir kez gönderilir.
function selectDeliveryDue(orders, today, sentSet) {
  return (Array.isArray(orders) ? orders : []).filter(order =>
    activeOrder(order) && order.date === today && !sentSet.has(orderKey(order))
  );
}

function allTokens(data) {
  return [...new Set([
    ...Object.values((data && data.deviceTokens) || {}),
    ...((data && data.fcmTokens) || [])
  ].filter(token => typeof token === "string" && token.length > 0))];
}

function isNewTest(before, after) {
  const a = after && after.testRequest && after.testRequest.id;
  const b = before && before.testRequest && before.testRequest.id;
  return !!a && a !== b;
}

module.exports = {
  dateMinusTwoDays, daysBetween, istanbulNow, cakeFlavor,
  buildMessage, buildDeliveryMessage, selectDue, selectDeliveryDue,
  allTokens, isNewTest, orderKey
};
