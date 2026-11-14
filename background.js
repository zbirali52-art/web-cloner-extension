/**
 * background.js - Manifest V3 Service Worker
 */

chrome.runtime.onInstalled.addListener(() => {
  console.log("[PO Cotton Candy HUD] Service worker installed.");
  chrome.storage.local.set({
    hudSettings: {
      activeTimeframe: "1m",
      rpgClass: "Scalper",
      showRays: true,
      showCombos: true,
      showBadges: true,
      showCooldown: true,
      soundAlerts: false,
    },
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "GET_STATUS") {
    sendResponse({ status: "ACTIVE" });
  }
  return true;
});
