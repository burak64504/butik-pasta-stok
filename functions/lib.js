"use strict";
// Saf yardımcı işlevler (Firebase'e bağlı değil; kolay test edilir).

function dateMinusTwoDays(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return null;
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 2)).toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  const a = Date.parse(fromIso + "T12:00:00Z"), b = Date.parse(toIso + "T12:00:00Z");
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
    .replace(/\s+/g, " ").trim().toLocaleLowerCase("tr-TR");
}

function buildMessage(order, today) {
  const flavor = cakeFlavor(order.cake);
  const left = daysBetween(today, order.date);
  const when = left <= 0 ? "Teslim bugün!" : left === 1 ? "Teslim yarın!" : "Teslimata iki gün var.";
  const customer = String(order.customer || "").trim();
  return {
    title: "🎂 Pandispanya günü!",
    body: "Bugün " + (flavor ? flavor + " " : "") + "pandispanya yapmalısın! " + when + (customer ? " (" + customer + ")" : "")
  };
}

// Hatırlatma zamanı gelmiş, teslimatı geçmemiş, tamamlanmamış ve daha önce gönderilmemiş siparişler.
function selectDue(orders, today, sentSet) {
  return (Array.isArray(orders) ? orders : []).filter(order => {
    if (!order || order.done || !order.date || order.date < today) return false;
    const remindOn = dateMinusTwoDays(order.date);
    if (!remindOn || remindOn > today) return false;
    return !sentSet.has(String(order.id) + ":" + String(order.date));
  });
}

// Yeni eklenen (son 15 dk içinde oluşturulmuş) siparişler.
function newOrders(before, after, nowMs = Date.now()) {
  const old = new Set(((before && before.payload && before.payload.orders) || []).map(o => String(o && o.id)));
  const list = (after && after.payload && after.payload.orders) || [];
  return list.filter(o => {
    if (!o || old.has(String(o.id)) || o.done) return false;
    const created = Date.parse(o.createdAt || "");
    return Number.isFinite(created) && nowMs - created < 15 * 60 * 1000;
  });
}

// Siparişi yazan cihaz hariç, kayıtlı tüm cihazların token'ları.
function otherDeviceTokens(after) {
  const map = (after && after.deviceTokens) || {};
  const writer = after && after.lastWriter;
  return [...new Set(Object.entries(map).filter(([id, t]) => id !== writer && t).map(([, t]) => t))];
}

function newOrderMessage(order) {
  const [y, m, d] = String(order.date || "").split("-");
  const when = y && m && d ? d + "." + m + "." + y : "";
  const parts = [String(order.customer || "").trim(), String(order.cake || "").trim()].filter(Boolean).join(" · ");
  return { title: "🧁 Yeni sipariş eklendi", body: (parts || "Yeni sipariş") + (when ? " · Teslim: " + when : "") };
}

module.exports = { newOrders, otherDeviceTokens, newOrderMessage, dateMinusTwoDays, daysBetween, istanbulNow, cakeFlavor, buildMessage, selectDue };
