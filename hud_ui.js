/**
 * hud_ui.js - Heikin Ashi 5-Second Decision Engine & Win/Loss Signal History Log
 * Injects clean glassmorphism HUD panel into Pocket Option view.
 * Features:
 * - Real-time Heikin Ashi Trend Radar & Bar Countdown
 * - 3-Second Advance Warning Alert ("PREPARE CALL IN 3s...")
 * - 5-Second Active Execution Trigger ("CLICK CALL NOW!")
 * - Automatic signal disappearance once entry window closes
 * - Automated Win/Loss resolution exactly 5 seconds post-entry
 * - Persistent Signal History Log with live Win Rate % tracking
 */

(function (global) {
  class HudUI {
    constructor(callbacks = {}) {
      this.callbacks = Object.assign(
        {
          onTimeframeChange: (tf) => {},
          onExpiryChange: (exp) => {},
          onToggleSimulation: (on) => {},
        },
        callbacks
      );

      this.panel = null;
      this.selectedTimeframe = "15s";
      this.selectedExpiry = "5s";
      this.isMinimized = false;
      this.isSimulationActive = false;
      this.lastChimeTime = 0;

      // Win / Loss Signal Tracker State
      this.signalHistory = []; // Completed trades
      this.activeMonitoringTrades = []; // Currently running 5s trades
      this.totalTrades = 0;
      this.totalWins = 0;
      this.totalLosses = 0;
      this.lastLoggedSignalId = null;

      // Session stats
      this.currentStreak = 0;
      this.bestWinStreak = 0;
      this.worstLossStreak = 0;

      // Load persisted stats from localStorage
      this._loadPersistedStats();
    }

    /**
     * Load win/loss stats and history from localStorage
     */
    _loadPersistedStats() {
      try {
        const saved = localStorage.getItem('cchud_stats');
        if (saved) {
          const data = JSON.parse(saved);
          this.totalTrades = data.totalTrades || 0;
          this.totalWins = data.totalWins || 0;
          this.totalLosses = data.totalLosses || 0;
          this.bestWinStreak = data.bestWinStreak || 0;
          this.worstLossStreak = data.worstLossStreak || 0;
          this.signalHistory = (data.signalHistory || []).slice(0, 50);
        }
      } catch (e) {
        console.warn('[PO HUD] Could not load persisted stats:', e);
      }
    }

    /**
     * Persist win/loss stats and recent history to localStorage
     */
    _persistStats() {
      try {
        localStorage.setItem('cchud_stats', JSON.stringify({
          totalTrades: this.totalTrades,
          totalWins: this.totalWins,
          totalLosses: this.totalLosses,
          bestWinStreak: this.bestWinStreak,
          worstLossStreak: this.worstLossStreak,
          signalHistory: this.signalHistory.slice(0, 50),
        }));
      } catch (e) {
        // localStorage might be full or unavailable; silently ignore
      }
    }

    /**
     * Clear all stats and history
     */
    clearStats() {
      this.signalHistory = [];
      this.activeMonitoringTrades = [];
      this.totalTrades = 0;
      this.totalWins = 0;
      this.totalLosses = 0;
      this.currentStreak = 0;
      this.bestWinStreak = 0;
      this.worstLossStreak = 0;
      this.lastLoggedSignalId = null;
      try { localStorage.removeItem('cchud_stats'); } catch (e) {}
      this.renderSignalHistory();
      this._updateSessionStats();
    }

    /**
     * Update session stats display (streaks, totals)
     */
    _updateSessionStats() {
      if (!this.panel) return;
      const statsEl = this.panel.querySelector('#cchud-session-stats');
      if (!statsEl) return;
      const rate = this.totalTrades > 0 ? Math.round((this.totalWins / this.totalTrades) * 100) : 0;
      const streakIcon = this.currentStreak > 0 ? '🔥' : (this.currentStreak < 0 ? '❄️' : '➖');
      const streakText = this.currentStreak > 0 ? `W${this.currentStreak}` : (this.currentStreak < 0 ? `L${Math.abs(this.currentStreak)}` : '0');
      statsEl.innerHTML = `<span title="Current Streak">${streakIcon} ${streakText}</span> · <span title="Best Win Streak">⬆ ${this.bestWinStreak}</span> · <span title="Worst Loss Streak">⬇ ${this.worstLossStreak}</span> · <span title="Total Trades">📊 ${this.totalTrades}</span>`;
    }

    /**
     * Web Audio synthesizer for trade alerts, victory chimes, and loss tones
     */
    playChime(type = "call") {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        if (type === "win") {
          // Victory arpeggio (C5 -> E5 -> G5 -> C6)
          const notes = [523.25, 659.25, 783.99, 1046.50];
          notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.setValueAtTime(freq, now + idx * 0.08);
            gain.gain.setValueAtTime(0.06, now + idx * 0.08);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.25);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.08);
            osc.stop(now + idx * 0.08 + 0.25);
          });
          return;
        } else if (type === "loss") {
          // Loss descending tone
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.frequency.setValueAtTime(329.63, now); // E4
          osc.frequency.exponentialRampToValueAtTime(220, now + 0.22); // A3
          gain.gain.setValueAtTime(0.05, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.28);
          return;
        } else if (type === "prepare") {
          // Quick subtle warning ping (B5)
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.frequency.setValueAtTime(987.77, now);
          gain.gain.setValueAtTime(0.04, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.12);
          return;
        }

        // Standard execution chimes
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === "call") {
          osc.frequency.setValueAtTime(587.33, now); // D5
          osc.frequency.exponentialRampToValueAtTime(880, now + 0.12); // A5
        } else {
          osc.frequency.setValueAtTime(783.99, now); // G5
          osc.frequency.exponentialRampToValueAtTime(523.25, now + 0.12); // C5
        }
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.28);
      } catch (e) {}
    }

    /**
     * Mount HUD panel onto Pocket Option DOM
     */
    mount() {
      if (document.getElementById("cotton-candy-hud-panel")) return;

      const panel = document.createElement("div");
      panel.id = "cotton-candy-hud-panel";
      panel.innerHTML = `
        <div class="cchud-header" id="cchud-drag-handle">
          <div class="cchud-title-wrap">
            <span class="cchud-status-dot" id="cchud-socket-status"></span>
            <span class="cchud-title">HEIKIN ASHI 5s ENGINE</span>
          </div>
          <div class="cchud-header-controls">
            <button id="cchud-btn-min" title="Minimize / Restore">─</button>
          </div>
        </div>

        <div class="cchud-body" id="cchud-body">
          <!-- Live Pair & Price -->
          <div class="cchud-price-card">
            <div>
              <div class="cchud-asset-name" id="cchud-asset-label">AUD/CHF OTC</div>
              <div style="font-size: 9px; color: #10B981;">● HEIKIN ASHI RADAR ACTIVE</div>
            </div>
            <div class="cchud-live-price" id="cchud-price-val">0.71210</div>
          </div>

          <!-- Market Pattern & Bar Timer Banner -->
          <div class="cchud-pattern-bar" style="display: flex; justify-content: space-between; align-items: center; background: rgba(15, 23, 42, 0.7); padding: 5px 8px; border-radius: 6px; font-size: 11px; border: 1px solid rgba(255, 255, 255, 0.08);">
            <div>
              <span style="font-size: 9px; color: #94A3B8; text-transform: uppercase;">HA PATTERN: </span>
              <span id="cchud-ha-pattern" style="font-weight: 700; color: #38BDF8;">SCANNING...</span>
            </div>
            <div id="cchud-timer-label" style="font-family: monospace; font-weight: 800; color: #10B981; font-size: 12px;">00:00 / 15s</div>
          </div>

          <!-- Active Signal Card (Advance Warning & Execution Window) -->
          <div class="cchud-guidance-card" id="cchud-guidance-card">
            <div class="cchud-guidance-header">
              <span class="cchud-guidance-badge neutral" id="cchud-guidance-dir">SCANNING</span>
              <span class="cchud-guidance-expiry" id="cchud-guidance-expiry">⏱ 5s EXPIRY</span>
              <span class="cchud-guidance-prob" id="cchud-guidance-prob">P: --%</span>
            </div>
            <div class="cchud-guidance-text" id="cchud-guidance-text">
              Observing Heikin Ashi momentum across last 5-10 bars...
            </div>
            <div id="cchud-entry-countdown" class="cchud-entry-countdown" style="display: none;">
              ⏱️ ENTER IN: 5s
            </div>
            <div class="cchud-guidance-action neutral" id="cchud-guidance-action">
              NO ACTIVE SIGNAL
            </div>
          </div>

          <!-- Intelligent 2X Loss Recovery Advisor Card -->
          <div class="cchud-recovery-card" id="cchud-recovery-card" style="display: none;">
            <div class="cchud-recovery-header">
              <span class="cchud-recovery-badge">⚠️ 2X RECOVERY ADVISOR</span>
              <span class="cchud-recovery-prob" id="cchud-recovery-conf">CONF: 91%</span>
            </div>
            <div class="cchud-recovery-action" id="cchud-recovery-action">
              RE-ENTER PUT 2X ($2.00)
            </div>
            <div class="cchud-recovery-reason" id="cchud-recovery-reason">
              Macro Downtrend remains intact. Prior loss was a wick.
            </div>
          </div>

          <!-- Signal History Log & Win/Loss Tracker -->
          <div class="cchud-history-container">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 2px;">
              <span class="cchud-section-label" style="margin: 0; font-size: 10px;">SIGNAL HISTORY LOG</span>
              <span id="cchud-win-rate-badge" style="font-size: 10px; font-weight: 800; color: #10B981; font-family: monospace;">WIN RATE: --% (0W - 0L)</span>
            </div>
            <div id="cchud-session-stats" style="font-size: 9px; color: #64748B; padding: 2px 0 4px; font-family: monospace; display: flex; gap: 6px; flex-wrap: wrap;"></div>
            <button id="cchud-btn-clear-stats" style="font-size: 9px; color: #F43F5E; background: none; border: 1px solid rgba(244,63,94,0.2); border-radius: 4px; padding: 1px 6px; cursor: pointer; margin-bottom: 2px;">Clear Stats</button>
            <div class="cchud-history-table-wrap" id="cchud-history-wrap">
              <table class="cchud-history-table">
                <thead>
                  <tr>
                    <th>TIME</th>
                    <th>DIR</th>
                    <th>ENTRY</th>
                    <th>EXIT</th>
                    <th>RESULT</th>
                  </tr>
                </thead>
                <tbody id="cchud-history-tbody">
                  <tr>
                    <td colspan="5" style="text-align: center; color: #64748B; padding: 10px 0;">No signals logged yet</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(panel);
      this.panel = panel;
      this.attachListeners();
      this.makeDraggable(panel);
      this.startLiveCountdownTicker();
    }

    startLiveCountdownTicker() {
      if (this.tickerInterval) clearInterval(this.tickerInterval);
      this.tickerInterval = setInterval(() => {
        if (!this.panel) return;
        const nowSec = Math.floor(Date.now() / 1000);
        const elapsedSec = nowSec % 15;
        const timerEl = this.panel.querySelector("#cchud-timer-label");
        if (timerEl) {
          timerEl.textContent = `00:${elapsedSec < 10 ? '0' : ''}${elapsedSec} / 15s`;
        }

        const countdownEl = this.panel.querySelector("#cchud-entry-countdown");
        const actionEl = this.panel.querySelector("#cchud-guidance-action");
        const dirBadge = this.panel.querySelector("#cchud-guidance-dir");
        const expBadge = this.panel.querySelector("#cchud-guidance-expiry");
        const textEl = this.panel.querySelector("#cchud-guidance-text");
        const probBadge = this.panel.querySelector("#cchud-guidance-prob");

        const guidance = this.latestGuidance;
        if (!guidance || !countdownEl || !actionEl) return;

        if (guidance.action === "PREPARE") {
          // Pre-entry warning: seconds 10..14 (countdown 5..1)
          const cnt = Math.max(0, 15 - elapsedSec);
          if (cnt <= 0 || elapsedSec < 10) {
            countdownEl.style.display = "none";
          } else {
            countdownEl.style.display = "block";
            countdownEl.textContent = `⏱️ ENTER IN: ${cnt}s`;
            countdownEl.className = "cchud-entry-countdown prepare";
            if (expBadge) expBadge.textContent = `⏱ IN ${cnt}s`;
            actionEl.textContent = `⚠️ PREPARE ${guidance.direction} IN ${cnt}s...`;
          }
        } else if (guidance.action === "EXECUTE_NOW") {
          // Execution window: seconds 0..4 (countdown 5..1)
          const rem = Math.max(0, 5 - elapsedSec);
          if (rem <= 0 || elapsedSec >= 5) {
            // INSTANT AUTO-DISMISSAL AT SECOND 0
            countdownEl.style.display = "none";
            if (dirBadge) {
              dirBadge.textContent = "SCANNING";
              dirBadge.className = "cchud-guidance-badge neutral";
            }
            if (expBadge) expBadge.textContent = "⏱ 5s EXPIRY";
            if (probBadge) probBadge.textContent = "P: --%";
            if (textEl) textEl.textContent = "Execution window closed. Late entries locked out.";
            actionEl.textContent = "NO ACTIVE SIGNAL";
            actionEl.className = "cchud-guidance-action neutral";
          } else {
            countdownEl.style.display = "block";
            countdownEl.textContent = `⚡ STRIKE ${guidance.direction} NOW (${rem}s LEFT)`;
            countdownEl.className = `cchud-entry-countdown execute ${guidance.direction.toLowerCase()}`;
          }
        }
      }, 100);
    }

    attachListeners() {
      if (!this.panel) return;

      // Minimize button
      const minBtn = this.panel.querySelector("#cchud-btn-min");
      const body = this.panel.querySelector("#cchud-body");
      minBtn.addEventListener("click", () => {
        this.isMinimized = !this.isMinimized;
        this.panel.classList.toggle("minimized", this.isMinimized);
        body.style.display = this.isMinimized ? "none" : "flex";
        minBtn.textContent = this.isMinimized ? "□" : "─";
      });

      // Clear stats button
      const clearBtn = this.panel.querySelector("#cchud-btn-clear-stats");
      if (clearBtn) {
        clearBtn.addEventListener("click", () => {
          if (confirm("Clear all stats and signal history?")) {
            this.clearStats();
          }
        });
      }

      // Initialize session stats display
      this._updateSessionStats();
    }

    /**
     * Re-renders the Signal History Log table and Win Rate %
     */
    renderSignalHistory() {
      if (!this.panel) return;
      const tbody = this.panel.querySelector("#cchud-history-tbody");
      const winRateBadge = this.panel.querySelector("#cchud-win-rate-badge");
      if (!tbody) return;

      // Update Win Rate % badge
      if (winRateBadge) {
        if (this.totalTrades === 0) {
          winRateBadge.textContent = "WIN RATE: --% (0W - 0L)";
          winRateBadge.style.color = "#94A3B8";
        } else {
          const rate = Math.round((this.totalWins / this.totalTrades) * 100);
          winRateBadge.textContent = `WIN RATE: ${rate}% (${this.totalWins}W - ${this.totalLosses}L)`;
          winRateBadge.style.color = rate >= 60 ? "#10B981" : "#F43F5E";
        }
      }

      // Combine currently active monitoring trades + completed history
      const allRows = [...this.activeMonitoringTrades, ...this.signalHistory];
      if (allRows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: #64748B; padding: 10px 0;">No signals logged yet</td></tr>`;
        return;
      }

      let html = "";
      allRows.slice(0, 15).forEach((item) => {
        const isCall = item.direction === "CALL";
        const dirHtml = isCall
          ? `<span class="cchud-tag-call">▲ CALL</span>`
          : `<span class="cchud-tag-put">▼ PUT</span>`;

        let resultHtml = "";
        let exitHtml = item.exitPrice !== null && item.exitPrice !== undefined ? item.exitPrice.toFixed(5) : "--";

        if (item.result === "RUNNING") {
          const rem = Math.max(1, Math.round((item.expiryTime - Date.now()) / 1000));
          resultHtml = `<span class="cchud-res-running">⏳ RUNNING (${rem}s)</span>`;
        } else if (item.result === "WON") {
          resultHtml = `<span class="cchud-res-won">WON</span>`;
        } else if (item.result === "LOST") {
          resultHtml = `<span class="cchud-res-lost">LOST</span>`;
        } else {
          resultHtml = `<span class="cchud-res-tie">TIE</span>`;
        }

        html += `
          <tr>
            <td>${item.timeStr}</td>
            <td>${dirHtml}</td>
            <td>${item.entryPrice ? item.entryPrice.toFixed(5) : "--"}</td>
            <td>${exitHtml}</td>
            <td>${resultHtml}</td>
          </tr>
        `;
      });

      tbody.innerHTML = html;
    }

    /**
     * Real-time update called on every tick / analysis cycle
     */
    updateState({ asset, price, guidance, rawCandles }) {
      if (!this.panel) return;

      this.latestGuidance = guidance;
      this.latestRawCandles = rawCandles;

      const pNum = Number(price);

      // 1. Update Asset & Live Price labels
      if (asset) {
        const assetEl = this.panel.querySelector("#cchud-asset-label");
        if (assetEl) assetEl.textContent = asset.replace(/_otc/i, " (OTC)").replace("/", " / ");
      }

      if (price !== undefined && price !== null) {
        const priceEl = this.panel.querySelector("#cchud-price-val");
        if (priceEl) priceEl.textContent = pNum.toFixed(5);
      }

      // 2. Check currently active trades for 5-second expiry resolution
      const now = Date.now();
      let stateChanged = false;

      for (let i = this.activeMonitoringTrades.length - 1; i >= 0; i--) {
        const t = this.activeMonitoringTrades[i];
        if (now >= t.expiryTime) {
          t.exitPrice = pNum;
          let isWon = false;
          let isTie = Math.abs(t.exitPrice - t.entryPrice) < 0.000001;

          if (t.direction === "CALL") {
            isWon = t.exitPrice > t.entryPrice;
          } else {
            isWon = t.exitPrice < t.entryPrice;
          }

          t.result = isTie ? "TIE" : (isWon ? "WON" : "LOST");
          this.totalTrades++;

          if (isWon) {
            this.totalWins++;
            this.currentStreak = this.currentStreak >= 0 ? this.currentStreak + 1 : 1;
            if (this.currentStreak > this.bestWinStreak) this.bestWinStreak = this.currentStreak;
            this.playChime("win");
          } else if (!isTie) {
            this.totalLosses++;
            this.currentStreak = this.currentStreak <= 0 ? this.currentStreak - 1 : -1;
            if (Math.abs(this.currentStreak) > this.worstLossStreak) this.worstLossStreak = Math.abs(this.currentStreak);
            this.playChime("loss");
          }
          // Ties don't break streaks

          // Move from active monitoring to completed history
          this.activeMonitoringTrades.splice(i, 1);
          this.signalHistory.unshift(t);
          this._persistStats();
          this._updateSessionStats();
          stateChanged = true;
        }
      }

      if (stateChanged) {
        this.renderSignalHistory();
      }

      // 3. Update Heikin Ashi Pattern Radar and Countdown Timer
      if (guidance) {
        const patternEl = this.panel.querySelector("#cchud-ha-pattern");
        const timerEl = this.panel.querySelector("#cchud-timer-label");

        if (timerEl && guidance.elapsedSeconds !== null && guidance.elapsedSeconds !== undefined) {
          const sec = guidance.elapsedSeconds;
          timerEl.textContent = `00:${sec < 10 ? '0' : ''}${sec} / 15s`;
        }

        if (patternEl && guidance.haSignal) {
          const pat = guidance.haSignal.pattern || "";
          if (pat === "BULLISH_MOMENTUM" || pat === "BULLISH_EXPANSION") {
            patternEl.textContent = `🟢 BULLISH (${guidance.haSignal.consecutiveCount || 3} BARS)`;
            patternEl.style.color = "#34D399";
          } else if (pat === "BEARISH_MOMENTUM" || pat === "BEARISH_EXPANSION") {
            patternEl.textContent = `🔴 BEARISH (${guidance.haSignal.consecutiveCount || 3} BARS)`;
            patternEl.style.color = "#FB7185";
          } else if (pat === "EXHAUSTION_REVERSAL") {
            patternEl.textContent = `⚡ REVERSAL (${guidance.haSignal.direction})`;
            patternEl.style.color = "#F59E0B";
          } else if (pat === "CHOP_INDECISION") {
            patternEl.textContent = `🛑 CHOP / NOISE`;
            patternEl.style.color = "#94A3B8";
          } else {
            patternEl.textContent = "SCANNING...";
            patternEl.style.color = "#38BDF8";
          }
        }

        // 4. Update Active Signal Card & Countdown
        const dirBadge = this.panel.querySelector("#cchud-guidance-dir");
        const expBadge = this.panel.querySelector("#cchud-guidance-expiry");
        const probBadge = this.panel.querySelector("#cchud-guidance-prob");
        const textEl = this.panel.querySelector("#cchud-guidance-text");
        const actionEl = this.panel.querySelector("#cchud-guidance-action");
        const countdownEl = this.panel.querySelector("#cchud-entry-countdown");

        if (dirBadge && expBadge && probBadge && textEl && actionEl) {
          // Enforce Heikin Ashi Directional Anatomy Filter (R4)
          const TA = window.CottonCandyTAEngine || (typeof CottonCandyTAEngine !== "undefined" ? CottonCandyTAEngine : null);
          let anatomyValid = true;
          if (TA && typeof TA.validateDirectionalAnatomy === "function" && rawCandles && rawCandles.length > 0 && (guidance.action === "PREPARE" || guidance.action === "EXECUTE_NOW")) {
            const ha = TA.convertToHeikinAshi(rawCandles);
            const anatomyCheck = TA.validateDirectionalAnatomy(guidance.haSignal || guidance, ha);
            if (!anatomyCheck.valid) {
              anatomyValid = false;
            }
          }

          if (!anatomyValid) {
            // Patient filter fallback
            if (countdownEl) countdownEl.style.display = "none";
            dirBadge.textContent = "WAITING";
            dirBadge.className = "cchud-guidance-badge neutral";
            expBadge.textContent = "⏱ 5s EXPIRY";
            probBadge.textContent = "≥92% REQ";
            textEl.textContent = "Patience Filter: Conflicting counter-shadows detected. Waiting for 92%+ setup...";
            actionEl.textContent = "WAITING FOR 92%+ SETUP...";
            actionEl.className = "cchud-guidance-action neutral";
          } else if (guidance.action === "PREPARE") {
            // 5-SECOND PRE-ENTRY COUNTDOWN (5s -> 4s -> 3s -> 2s -> 1s)
            const isCall = guidance.direction === "CALL";
            const cnt = guidance.countdown !== undefined ? guidance.countdown : (guidance.leadSeconds || 5);
            if (cnt <= 0) {
              if (countdownEl) countdownEl.style.display = "none";
            } else {
              dirBadge.textContent = isCall ? "▲ PREPARE CALL" : "▼ PREPARE PUT";
              dirBadge.className = `cchud-guidance-badge ${isCall ? "call" : "put"}`;
              expBadge.textContent = `⏱ IN ${cnt}s`;
              probBadge.textContent = `P: ${Math.round((guidance.probability || 0.92) * 100)}%`;
              textEl.textContent = guidance.message || guidance.guidanceText || `Prepare to enter ${guidance.direction} in ${cnt}s!`;
              actionEl.textContent = `⚠️ PREPARE ${guidance.direction} IN ${cnt}s...`;
              actionEl.className = "cchud-guidance-action prepare";

              if (countdownEl) {
                countdownEl.style.display = "block";
                countdownEl.textContent = `⏱️ ENTER IN: ${cnt}s`;
                countdownEl.className = "cchud-entry-countdown prepare";
              }

              // Gentle audio cue
              if (now - this.lastChimeTime > 3000) {
                this.lastChimeTime = now;
                this.playChime("prepare");
              }
            }
          } else if (guidance.action === "EXECUTE_NOW") {
            // ACTIVE 5-SECOND EXECUTION WINDOW (5s -> 4s -> 3s -> 2s -> 1s)
            const isCall = guidance.direction === "CALL";
            const rem = guidance.windowRemaining !== undefined ? guidance.windowRemaining : (guidance.countdown !== undefined ? guidance.countdown : 0);

            // INSTANT AUTO-DISMISSAL AT SECOND 0: Window closed, late entries locked out
            if (rem <= 0) {
              if (countdownEl) countdownEl.style.display = "none";
              dirBadge.textContent = "SCANNING";
              dirBadge.className = "cchud-guidance-badge neutral";
              expBadge.textContent = "⏱ 5s EXPIRY";
              probBadge.textContent = "P: --%";
              textEl.textContent = "Execution window closed. Late entries locked out.";
              actionEl.textContent = "NO ACTIVE SIGNAL";
              actionEl.className = "cchud-guidance-action neutral";
            } else {
              dirBadge.textContent = isCall ? "▲ CALL (BUY)" : "▼ PUT (SELL)";
              dirBadge.className = `cchud-guidance-badge ${isCall ? "call" : "put"}`;
              expBadge.textContent = `⏱ 5s EXPIRY`;
              probBadge.textContent = `P: ${Math.round((guidance.probability || 0.92) * 100)}%`;
              textEl.textContent = guidance.message || guidance.guidanceText || `Strike ${guidance.direction} with 5s expiry now!`;
              actionEl.textContent = `⚡ CLICK ${guidance.direction} NOW!`;
              actionEl.className = `cchud-guidance-action ${isCall ? "call" : "put"}`;

              if (countdownEl) {
                countdownEl.style.display = "block";
                countdownEl.textContent = `⚡ STRIKE ${guidance.direction} NOW (${rem}s LEFT)`;
                countdownEl.className = `cchud-entry-countdown execute ${guidance.direction.toLowerCase()}`;
              }

              // Register into Active Monitoring Log if new signal
              const sigId = guidance.id || guidance.haSignal?.id || `sig_${Math.floor(now / 15000)}`;
              if (this.lastLoggedSignalId !== sigId) {
                this.lastLoggedSignalId = sigId;
                const newTrade = {
                  id: sigId,
                  timeStr: new Date().toLocaleTimeString(),
                  direction: guidance.direction,
                  targetTiming: guidance.targetTiming || "5s",
                  entryPrice: pNum,
                  entryTime: now,
                  expiryTime: now + 5000, // Exactly 5 seconds
                  exitPrice: null,
                  result: "RUNNING",
                };
                this.activeMonitoringTrades.push(newTrade);
                this.renderSignalHistory();

                // Play execution chime
                this.playChime(isCall ? "call" : "put");
              }
            }
          } else if (guidance.action === "WAITING") {
            // PATIENCE FILTER: WAITING FOR 92%+ SETUP
            if (countdownEl) countdownEl.style.display = "none";
            dirBadge.textContent = "WAITING";
            dirBadge.className = "cchud-guidance-badge neutral";
            expBadge.textContent = "⏱ 5s EXPIRY";
            probBadge.textContent = "≥92% REQ";
            textEl.textContent = guidance.message || "Patience Filter: Waiting for clean ≥92% Trader Intuition pattern...";
            actionEl.textContent = "WAITING FOR 92%+ SETUP...";
            actionEl.className = "cchud-guidance-action neutral";
          } else if (guidance.action === "NO_TRADE") {
            // CHOP FILTER
            if (countdownEl) countdownEl.style.display = "none";
            dirBadge.textContent = "🛑 NO TRADE";
            dirBadge.className = "cchud-guidance-badge neutral";
            expBadge.textContent = "CHOP";
            probBadge.textContent = "50/50";
            textEl.textContent = guidance.message || guidance.guidanceText || "Heikin Ashi indecision/chop. Edge is zero. Protecting capital.";
            actionEl.textContent = "🛑 CHOP FILTER ACTIVE (WAIT CLEAN TREND)";
            actionEl.className = "cchud-guidance-action neutral";
          } else {
            // OUTSIDE WINDOW / IDLE: THE SIGNAL DISAPPEARS FROM SCREEN!
            if (countdownEl) countdownEl.style.display = "none";
            dirBadge.textContent = "SCANNING";
            dirBadge.className = "cchud-guidance-badge neutral";
            expBadge.textContent = "⏱ 5s EXPIRY";
            probBadge.textContent = "P: --%";
            textEl.textContent = guidance.message || guidance.guidanceText || "Observing Heikin Ashi momentum across last 5-10 bars...";
            actionEl.textContent = "NO ACTIVE SIGNAL";
            actionEl.className = "cchud-guidance-action neutral";
          }
        }
      }

      // 5. Update 2X Loss Recovery Advisor Card
      const recoveryCard = this.panel.querySelector("#cchud-recovery-card");
      const recConf = this.panel.querySelector("#cchud-recovery-conf");
      const recAction = this.panel.querySelector("#cchud-recovery-action");
      const recReason = this.panel.querySelector("#cchud-recovery-reason");

      if (recoveryCard && recConf && recAction && recReason) {
        const lastCompleted = this.signalHistory.length > 0 ? this.signalHistory[0] : null;
        if (lastCompleted && lastCompleted.result === "LOST") {
          const TA = window.CottonCandyTAEngine || (typeof CottonCandyTAEngine !== "undefined" ? CottonCandyTAEngine : null);
          const rec = TA && typeof TA.evaluateLossRecovery === "function"
            ? TA.evaluateLossRecovery(lastCompleted, pNum, rawCandles || [])
            : null;

          if (rec) {
            recoveryCard.style.display = "flex";
            recConf.textContent = `CONF: ${Math.round((rec.confidence || 0.90) * 100)}%`;
            recAction.textContent = `${rec.badgeText} ($2.00)`;
            recAction.className = `cchud-recovery-action ${rec.direction.toLowerCase()}`;
            recReason.textContent = rec.rationale;
          } else {
            recoveryCard.style.display = "none";
          }
        } else {
          recoveryCard.style.display = "none";
        }
      }
    }

    /**
     * Draggable panel implementation
     */
    makeDraggable(el) {
      const handle = el.querySelector("#cchud-drag-handle");
      if (!handle) return;

      handle.style.cursor = "grab";

      handle.addEventListener("mousedown", (e) => {
        if (e.target.tagName === "BUTTON") return;
        e.preventDefault();

        el.classList.add("dragging");
        el.style.transition = "none";

        const startX = e.clientX;
        const startY = e.clientY;
        const rect = el.getBoundingClientRect();
        const initialLeft = rect.left;
        const initialTop = rect.top;

        function onMouseMove(eMove) {
          const dx = eMove.clientX - startX;
          const dy = eMove.clientY - startY;

          const maxLeft = Math.max(10, window.innerWidth - el.offsetWidth - 10);
          const maxTop = Math.max(10, window.innerHeight - el.offsetHeight - 10);

          const newLeft = Math.max(10, Math.min(maxLeft, initialLeft + dx));
          const newTop = Math.max(10, Math.min(maxTop, initialTop + dy));

          el.style.left = `${newLeft}px`;
          el.style.top = `${newTop}px`;
          el.style.right = "auto";
          el.style.bottom = "auto";
        }

        function onMouseUp() {
          el.classList.remove("dragging");
          document.removeEventListener("mousemove", onMouseMove);
          document.removeEventListener("mouseup", onMouseUp);
        }

        document.addEventListener("mousemove", onMouseMove);
        document.addEventListener("mouseup", onMouseUp);
      });
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { HudUI };
  } else {
    global.HudUI = HudUI;
  }
})(typeof window !== "undefined" ? window : globalThis);
