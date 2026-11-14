/**
 * popup.js - Extension popup controller with live stats
 */

document.addEventListener("DOMContentLoaded", () => {
  console.log("[PO Cotton Candy HUD] Popup loaded.");

  // Load stats from localStorage (shared with content script)
  function loadStats() {
    try {
      const saved = localStorage.getItem("cchud_stats");
      if (!saved) {
        document.getElementById("popup-stats").innerHTML =
          '<p style="color: #64748B; text-align: center; padding: 20px 0;">No stats yet. Start trading to see your performance.</p>';
        return;
      }
      const data = JSON.parse(saved);
      const totalTrades = data.totalTrades || 0;
      const totalWins = data.totalWins || 0;
      const totalLosses = data.totalLosses || 0;
      const winRate = totalTrades > 0 ? Math.round((totalWins / totalTrades) * 100) : 0;
      const bestStreak = data.bestWinStreak || 0;
      const worstStreak = data.worstLossStreak || 0;

      const rateColor = winRate >= 60 ? "#10B981" : winRate >= 50 ? "#F59E0B" : "#F43F5E";

      let html = `
        <div class="stat-row">
          <span class="stat-label">Win Rate</span>
          <span class="stat-value" style="color: ${rateColor};">${winRate}%</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">Wins</span>
          <span class="stat-value" style="color: #10B981;">${totalWins}</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">Losses</span>
          <span class="stat-value" style="color: #F43F5E;">${totalLosses}</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">Total Trades</span>
          <span class="stat-value">${totalTrades}</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">Best Win Streak</span>
          <span class="stat-value" style="color: #F59E0B;">${bestStreak}</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">Worst Loss Streak</span>
          <span class="stat-value" style="color: #64748B;">${worstStreak}</span>
        </div>
      `;

      document.getElementById("popup-stats").innerHTML = html;
    } catch (e) {
      console.error("[PO Popup] Error loading stats:", e);
    }
  }

  // Clear stats button
  const clearBtn = document.getElementById("popup-clear-stats");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      if (confirm("Clear all trading stats and history?")) {
        localStorage.removeItem("cchud_stats");
        loadStats();
      }
    });
  }

  // Refresh button
  const refreshBtn = document.getElementById("popup-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", loadStats);
  }

  loadStats();
});
