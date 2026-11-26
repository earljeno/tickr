/**
 * Tickr - GIA Dashboard Controller
 * Real-time clocking, live attendance tracking, monthly trend visualization, and schedule view.
 */

const clockBtn = document.getElementById("clockBtn");
const clockBtnLabel = document.getElementById("clockBtnLabel");
const statusBadge = document.getElementById("statusBadge");
const statusText = document.getElementById("statusText");
const currentTimeDisplay = document.getElementById("currentTime");
const currentDateDisplay = document.getElementById("currentDate");
const activeShiftNotice = document.getElementById("activeShiftNotice");
const shiftStartTimeEl = document.getElementById("shiftStartTime");
const activeShiftDurationEl = document.getElementById("activeShiftDuration");

const successModalEl = document.getElementById("clockSuccessModal");
const errorModalEl = document.getElementById("clockErrorModal");
const successModal = successModalEl ? new bootstrap.Modal(successModalEl) : null;
const errorModal = errorModalEl ? new bootstrap.Modal(errorModalEl) : null;

const monthFilter = document.getElementById("monthFilter");

let isClockedIn = false;
let isGrace = false;

// Variables for Live Progress Tracking
let baseTodayHours = 0;
let activeClockInTime = null;
let liveProgressInterval = null;

document.addEventListener('DOMContentLoaded', async () => {
    // 1. Initialize clock and live calendar date display
    const updateClock = () => {
        const now = new Date();
        if (currentTimeDisplay) {
            currentTimeDisplay.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        }
        if (currentDateDisplay) {
            const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
            currentDateDisplay.textContent = now.toLocaleDateString(undefined, options);
        }
    };

    updateClock();
    setInterval(updateClock, 1000);

    // 2. Load attendance data & status
    await checkButton();
    await loadRecords();
    manageLiveProgress();

    // 3. Month Filter Change Listener
    if (monthFilter) {
        monthFilter.addEventListener("change", async () => {
            await loadRecords();
        });
    }

    // 4. Setup Schedule Modal Listener
    setupScheduleModal();

    // 5. Setup and load On-Duty Roster
    setupOnDutyRoster();
    await loadOnDutyRoster();
    // Refresh on-duty roster every 60 seconds
    setInterval(loadOnDutyRoster, 60000);
});

function showPage() {
    const main = document.querySelector('.main-container');
    if (main) {
        main.style.display = 'block';
        // Allow DOM paint before adding opacity class
        requestAnimationFrame(() => {
            main.classList.add('visible');
        });
    }
}

/**
 * Check user status from /api/status and adapt button styling
 */
async function checkButton() {
    if (!clockBtn) return;
    const userId = clockBtn.getAttribute('data-user-id');
    try {
        const res = await fetch(`/api/status?user_id=${encodeURIComponent(userId)}`);
        const data = await res.json();

        isClockedIn = Boolean(data.clocked_in && !data.clocked_out);
        isGrace = Boolean(data.is_grace);

        updateClockButtonUI();
    } catch (err) {
        console.error('Error checking button status:', err);
        if (statusText) statusText.textContent = "Status Check Failed";
        clockBtn.disabled = true;
    } finally {
        showPage();
    }
}

function updateClockButtonUI() {
    if (!clockBtn) return;

    if (isClockedIn && !isGrace) {
        // State: Clocked In -> Next action is Clock Out
        clockBtn.className = "clock-action-btn btn-clock-out";
        clockBtn.innerHTML = '<i class="bi bi-stop-fill"></i> <span id="clockBtnLabel">Clock Out</span>';
        
        if (statusBadge) {
            statusBadge.className = "status-badge-hero clocked-in";
        }
        if (statusText) {
            statusText.textContent = "Currently Clocked In";
        }
        if (activeShiftNotice) {
            activeShiftNotice.style.display = "block";
        }
    } else {
        // State: Clocked Out -> Next action is Clock In
        clockBtn.className = "clock-action-btn btn-clock-in";
        clockBtn.innerHTML = '<i class="bi bi-play-fill"></i> <span id="clockBtnLabel">Clock In</span>';
        
        if (statusBadge) {
            statusBadge.className = "status-badge-hero clocked-out";
        }
        if (statusText) {
            statusText.textContent = "Currently Clocked Out";
        }
        if (activeShiftNotice) {
            activeShiftNotice.style.display = "none";
        }
    }
}

function setDashboardLoading(isLoading) {
    const summaryTotalEl = document.getElementById('summaryTotalHours');
    const summaryRemainingEl = document.getElementById('summaryRemaining');
    const summaryTodayEl = document.getElementById('summaryToday');
    const summaryActiveDaysEl = document.getElementById('summaryActiveDays');
    const trendContainer = document.getElementById('trendBarsContainer');
    const tbody = document.getElementById('activityTableBody');
    const recordsCountBadge = document.getElementById('recordsCountBadge');

    const statElements = [summaryTotalEl, summaryRemainingEl, summaryTodayEl, summaryActiveDaysEl];

    if (isLoading) {
        statElements.forEach(el => {
            if (el) el.classList.add('skeleton-loading');
        });

        if (recordsCountBadge) {
            recordsCountBadge.innerHTML = '<span class="spinner-border spinner-border-sm me-1" role="status"></span> Loading...';
        }

        if (trendContainer) {
            trendContainer.innerHTML = `
                <div class="w-100 d-flex flex-column align-items-center justify-content-center py-4 text-muted">
                    <div class="spinner-border text-primary spinner-border-sm mb-2" role="status"></div>
                    <small>Loading monthly trends...</small>
                </div>
            `;
        }

        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="4" class="text-center text-muted py-5">
                        <div class="spinner-border text-primary spinner-border-sm me-2" role="status"></div>
                        <span>Loading attendance records...</span>
                    </td>
                </tr>
            `;
        }
    } else {
        statElements.forEach(el => {
            if (el) el.classList.remove('skeleton-loading');
        });
    }
}

/**
 * Fetch and render attendance records, summaries, progress bars, and flags
 */
async function loadRecords() {
    if (!clockBtn) return;
    const userId = clockBtn.getAttribute('data-user-id');
    const month = monthFilter ? monthFilter.value : '';

    setDashboardLoading(true);

    try {
        const response = await fetch(
            `/api/gia-data?user_id=${encodeURIComponent(userId)}&month=${encodeURIComponent(month)}`
        );

        if (!response.ok) {
            throw new Error(`Failed to load records: ${response.status}`);
        }

        const data = await response.json();
        const records = data.records || [];
        const summary = data.summary || {};

        // Update Total Hours & Target
        const totalRendered = parseFloat(summary.total_hours || 0);
        const targetHours = parseFloat(summary.target_hours || 100);
        const remainingHours = Math.max(0, targetHours - totalRendered);
        const activeDays = parseInt(summary.active_days || 0, 10);
        baseTodayHours = parseFloat(summary.today_hours) || 0;

        const summaryTotalEl = document.getElementById('summaryTotalHours');
        const targetHoursLabel = document.getElementById('targetHoursLabel');
        const hoursProgressBar = document.getElementById('hoursProgressBar');
        const targetPercentageLabel = document.getElementById('targetPercentageLabel');
        const summaryRemainingEl = document.getElementById('summaryRemaining');
        const summaryActiveDaysEl = document.getElementById('summaryActiveDays');
        const recordsCountBadge = document.getElementById('recordsCountBadge');
        const trendMonthBadge = document.getElementById('trendMonthBadge');

        if (summaryTotalEl) summaryTotalEl.textContent = totalRendered.toFixed(2);
        if (targetHoursLabel) targetHoursLabel.textContent = targetHours.toFixed(0);
        if (summaryRemainingEl) summaryRemainingEl.textContent = remainingHours.toFixed(2);
        if (summaryActiveDaysEl) summaryActiveDaysEl.textContent = activeDays;

        if (recordsCountBadge) {
            recordsCountBadge.textContent = `${records.length} Record${records.length === 1 ? '' : 's'}`;
        }

        // Calculate progress percentage
        const progressPct = targetHours > 0 ? Math.min(100, (totalRendered / targetHours) * 100) : 0;
        if (hoursProgressBar) {
            hoursProgressBar.style.width = `${progressPct.toFixed(1)}%`;
            if (progressPct >= 100) {
                hoursProgressBar.style.backgroundColor = '#059669';
            } else {
                hoursProgressBar.style.backgroundColor = '';
            }
        }
        if (targetPercentageLabel) {
            targetPercentageLabel.textContent = `${progressPct.toFixed(1)}% of 100 hr quota`;
        }

        // Attendance Inconsistencies / Flags Summary
        const flagsSummaryText = document.getElementById('flagsSummaryText');
        const viewFlagsBtn = document.getElementById('viewFlagsBtn');
        const flagsStatLabel = document.querySelector('#flagsStatCard .stat-label');
        const inconsistencies = summary.inconsistencies || [];

        if (summary.hide_flags) {
            if (flagsStatLabel) flagsStatLabel.textContent = 'Active Duty Days';
            if (flagsSummaryText) flagsSummaryText.style.display = 'none';
            if (viewFlagsBtn) viewFlagsBtn.classList.add('d-none');
        } else if (flagsSummaryText) {
            flagsSummaryText.style.display = '';
            if (flagsStatLabel) flagsStatLabel.textContent = 'Active Days & Flags';
            const flags = summary.flags || {};
            const totalFlags = (flags.late || 0) + (flags.early_out || 0) + (flags.overtime || 0);
            if (totalFlags > 0) {
                let parts = [];
                if (flags.late) parts.push(`${flags.late} late`);
                if (flags.early_out) parts.push(`${flags.early_out} early`);
                if (flags.overtime) parts.push(`${flags.overtime} OT`);
                flagsSummaryText.innerHTML = `<span class="text-warning-emphasis fw-semibold"><i class="bi bi-exclamation-triangle-fill me-1"></i>${totalFlags} flag(s) (${parts.join(', ')})</span>`;
                if (viewFlagsBtn) viewFlagsBtn.classList.remove('d-none');
            } else {
                flagsSummaryText.innerHTML = `<span class="text-success"><i class="bi bi-check-circle me-1"></i>No flags recorded</span>`;
                if (viewFlagsBtn) viewFlagsBtn.classList.add('d-none');
            }
        }

        // Render Flags in Modal
        renderFlagsModal(inconsistencies);

        // Update Trend Month Badge
        if (trendMonthBadge && month) {
            const [y, m] = month.split('-');
            const d = new Date(parseInt(y, 10), parseInt(m, 10) - 1, 1);
            trendMonthBadge.textContent = d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
        }

        // Check for active running shift in records (must be today's date)
        activeClockInTime = null;
        if (records.length > 0) {
            const latest = records[0];
            const isToday = latest.is_today !== undefined
                ? latest.is_today
                : (latest.raw_date === new Date().toISOString().slice(0, 10));

            if (isToday && latest.clock_in && (!latest.clock_out || latest.clock_out === '-')) {
                activeClockInTime = latest.clock_in;
                if (shiftStartTimeEl) shiftStartTimeEl.textContent = latest.clock_in.toUpperCase();
            }
        }

        // Render Table & Trend Chart
        renderActivityTable(records);
        renderTrendChart(summary.daily_trend);

    } catch (err) {
        console.error('Error loading records:', err);
        const errorTitle = document.getElementById("errorTitle");
        const errorMessage = document.getElementById("errorMessage");
        if (errorTitle) errorTitle.textContent = "Error Loading Records";
        if (errorMessage) errorMessage.textContent = "Could not fetch data. Please try again.";
        if (errorModal) errorModal.show();
    } finally {
        setDashboardLoading(false);
    }
}

/**
 * Render Attendance Activity Table
 */
function renderActivityTable(records) {
    const tbody = document.getElementById('activityTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!records || records.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted py-4"><i class="bi bi-inbox me-2"></i>No attendance logs found for this month.</td></tr>`;
        return;
    }

    records.forEach(record => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="text-center font-mono fw-medium">${escapeHtml(record.date || '-')}</td>
            <td class="text-center font-mono">${escapeHtml(record.clock_in ? record.clock_in.toUpperCase() : '-')}</td>
            <td class="text-center font-mono">${escapeHtml(record.clock_out ? record.clock_out.toUpperCase() : '-')}</td>
            <td class="text-center font-mono fw-bold">${parseFloat(record.total_hours || 0).toFixed(2)} hrs</td>
        `;
        tbody.appendChild(tr);
    });
}

function renderFlagsModal(inconsistencies) {
    const tbody = document.getElementById('flagsModalTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!inconsistencies || inconsistencies.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" class="text-center text-muted py-4"><i class="bi bi-check-circle text-success me-1"></i>No flags recorded for this month.</td></tr>`;
        return;
    }

    inconsistencies.forEach(flag => {
        const tr = document.createElement('tr');
        let badgeClass = 'bg-danger-subtle text-danger border border-danger-subtle';
        if (flag.issue_type === 'Late') {
            badgeClass = 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
        } else if (flag.issue_type === 'Early Out') {
            badgeClass = 'bg-danger-subtle text-danger border border-danger-subtle';
        } else if (flag.issue_type === 'Overtime') {
            badgeClass = 'bg-info-subtle text-info-emphasis border border-info-subtle';
        }

        tr.innerHTML = `
            <td class="ps-3 font-mono fw-medium text-dark">${escapeHtml(flag.date)}</td>
            <td class="text-center">
                <span class="badge ${badgeClass} fw-semibold">${escapeHtml(flag.issue_type)}</span>
            </td>
            <td class="text-muted small">${escapeHtml(flag.details)}</td>
        `;
        tbody.appendChild(tr);
    });
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

/**
 * Render Daily Duty Hours Trend Bar Chart
 */
function renderTrendChart(dailyTrend) {
    const container = document.getElementById('trendBarsContainer');
    const peakEl = document.getElementById('trendPeakHours');
    if (!container) return;
    container.innerHTML = '';

    if (!dailyTrend || dailyTrend.length === 0) {
        container.innerHTML = '<div class="w-100 text-center text-muted py-4">No daily duty activity recorded this month.</div>';
        if (peakEl) peakEl.textContent = '0.00';
        return;
    }

    const todayDate = new Date().getDate();
    const currentMonthStr = new Date().toISOString().slice(0, 7);
    const selectedMonth = monthFilter ? monthFilter.value : '';
    const isCurrentMonth = selectedMonth === currentMonthStr;

    const maxVal = Math.max(...dailyTrend.map(d => d.hours || 0), 4.0);
    const actualPeak = Math.max(...dailyTrend.map(d => d.hours || 0), 0);
    if (peakEl) peakEl.textContent = actualPeak.toFixed(2);

    dailyTrend.forEach(item => {
        const col = document.createElement('div');
        col.className = 'trend-bar-col';

        const hours = parseFloat(item.hours) || 0;
        const heightPercent = Math.min(100, Math.round((hours / maxVal) * 100));
        const isToday = isCurrentMonth && item.day === todayDate;

        let stemClass = 'trend-bar-stem';
        if (hours > 0) {
            stemClass += isToday ? ' is-today' : ' has-hours';
        } else {
            stemClass += ' empty';
        }

        col.innerHTML = `
            <div class="trend-bar-val">${hours > 0 ? hours.toFixed(1) : ''}</div>
            <div class="${stemClass}" 
                 style="height: ${Math.max(hours > 0 ? 12 : 4, heightPercent)}%;" 
                 title="Day ${item.day}: ${hours.toFixed(2)} hrs ${isToday ? '(Today)' : ''}"></div>
            <div class="trend-bar-label ${isToday ? 'fw-bold text-primary' : ''}">${item.day}</div>
        `;
        container.appendChild(col);
    });
}

/**
 * Live Progress Tracker: Updates "Today's Progress" and "Current Active Session" dynamically
 */
function manageLiveProgress() {
    if (liveProgressInterval) clearInterval(liveProgressInterval);

    const summaryTodayEl = document.getElementById('summaryToday');

    const parseTimeStr = (timeStr) => {
        if (!timeStr) return null;
        const match = String(timeStr).match(/(\d+):(\d+)(?::(\d+))?\s*(AM|PM)?/i);
        if (!match) return null;

        let hours = parseInt(match[1], 10);
        const minutes = parseInt(match[2], 10);
        const seconds = match[3] ? parseInt(match[3], 10) : 0;
        const ampm = match[4] ? match[4].toUpperCase() : null;

        if (ampm === 'PM' && hours < 12) hours += 12;
        if (ampm === 'AM' && hours === 12) hours = 0;

        const d = new Date();
        d.setHours(hours, minutes, seconds, 0);
        return d;
    };

    const updateProgress = () => {
        const safeBaseHours = parseFloat(baseTodayHours) || 0;

        if (isClockedIn && activeClockInTime && activeClockInTime !== '-') {
            const now = new Date();
            const clockInDate = parseTimeStr(activeClockInTime);

            if (clockInDate) {
                let diffMs = now - clockInDate;
                if (diffMs < 0) diffMs = 0;

                const liveSessionHours = diffMs / (1000 * 60 * 60);
                const totalLive = safeBaseHours + liveSessionHours;

                if (summaryTodayEl) summaryTodayEl.textContent = totalLive.toFixed(2);

                if (activeShiftDurationEl) {
                    const elapsedMins = Math.floor(diffMs / 60000);
                    const elapsedHours = Math.floor(elapsedMins / 60);
                    const remMins = elapsedMins % 60;
                    activeShiftDurationEl.textContent = elapsedHours > 0 ? `${elapsedHours}h ${remMins}m` : `${remMins}m`;
                }
                return;
            }
        }

        if (summaryTodayEl) summaryTodayEl.textContent = safeBaseHours.toFixed(2);
    };

    updateProgress();
    liveProgressInterval = setInterval(updateProgress, 10000); // refresh every 10 seconds
}

/**
 * Clock In / Clock Out Action Handler
 */
if (clockBtn) {
    clockBtn.addEventListener("click", async () => {
        clockBtn.disabled = true;

        const now = new Date();
        const timeFormatted = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const userId = clockBtn.getAttribute('data-user-id');

        const endpoint = isClockedIn && !isGrace ? '/api/clock-out' : '/api/clock-in';
        const actionText = isClockedIn && !isGrace ? 'Clock Out' : 'Clock In';

        try {
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(userId)
            });

            const data = await res.json();

            if (data.success) {
                const successTitle = document.getElementById("successTitle");
                const successMessage = document.getElementById("successMessage");
                if (successTitle) successTitle.textContent = `${actionText} Successful!`;
                if (successMessage) {
                    const recordTime = data.data && data.data.time_record ? data.data.time_record : timeFormatted;
                    successMessage.innerHTML = `Your duty time has been recorded at <strong class="text-primary font-mono">${recordTime}</strong>.`;
                }
                if (successModal) successModal.show();

                await loadRecords();
                await checkButton();
                manageLiveProgress();
                await loadOnDutyRoster();
            } else {
                const errorTitle = document.getElementById("errorTitle");
                const errorMessage = document.getElementById("errorMessage");
                if (errorTitle) errorTitle.textContent = `${actionText} Failed`;
                if (errorMessage) errorMessage.textContent = data.error || `Unable to record ${actionText.toLowerCase()}. Please check with an administrator.`;
                if (errorModal) errorModal.show();
            }
        } catch (err) {
            console.error("Clock In/Out error:", err);
            const errorTitle = document.getElementById("errorTitle");
            const errorMessage = document.getElementById("errorMessage");
            if (errorTitle) errorTitle.textContent = "Network Error";
            if (errorMessage) errorMessage.textContent = "Unable to reach server. Please try again.";
            if (errorModal) errorModal.show();
        } finally {
            clockBtn.disabled = false;
        }
    });
}

/**
 * Schedule Modal Handler
 */
function setupScheduleModal() {
    const scheduleModal = document.getElementById('scheduleModal');
    if (!scheduleModal) return;

    scheduleModal.addEventListener('show.bs.modal', async (event) => {
        const button = event.relatedTarget;
        const userId = button ? button.getAttribute('data-user-id') : (clockBtn ? clockBtn.getAttribute('data-user-id') : '');
        const container = document.getElementById('scheduleListContainer');
        if (!container) return;

        container.innerHTML = `
            <div class="text-center text-muted py-3">
                <div class="spinner-border spinner-border-sm text-primary me-2" role="status"></div>
                Loading schedule...
            </div>
        `;

        try {
            const response = await fetch(`/api/get-schedule/${encodeURIComponent(userId)}`);
            const data = await response.json();

            if (!data.success) {
                throw new Error(data.error || 'Failed to fetch schedule');
            }

            if (!data.schedules || data.schedules.length === 0) {
                container.innerHTML = `
                    <div class="alert alert-light text-center border">
                        <i class="bi bi-info-circle me-1"></i> No regular shifts assigned yet.
                    </div>`;
                return;
            }

            const dayOrder = { "mw": 1, "tth": 2, "mon": 3, "tue": 4, "wed": 5, "thu": 6, "fri": 7, "sat": 8 };
            data.schedules.sort((a, b) => {
                return (dayOrder[a.day.toLowerCase()] || 99) - (dayOrder[b.day.toLowerCase()] || 99);
            });

            const dayNameMap = {
                "mw": "MW (Mon & Wed)",
                "tth": "TTh (Tue & Thu)",
                "mon": "Monday",
                "tue": "Tuesday",
                "wed": "Wednesday",
                "thu": "Thursday",
                "fri": "Friday",
                "sat": "Saturday"
            };

            let listHtml = '';
            data.schedules.forEach(sched => {
                let timeBadge = '';
                const dayKey = sched.day.toLowerCase();
                const dayLabel = dayNameMap[dayKey] || sched.day.toUpperCase();

                if (sched.is_open_time) {
                    timeBadge = `
                        <span class="badge bg-info-subtle text-info-emphasis border border-info-subtle">
                            <i class="bi bi-unlock-fill me-1"></i>Open Time (Flexible)
                        </span>
                    `;
                } else if (!sched.start_time || !sched.end_time) {
                    timeBadge = `<span class="badge bg-light text-muted border">No Shift Assigned</span>`;
                } else if (sched.is_split_shift) {
                    timeBadge = `
                        <div class="text-end">
                            <span class="badge bg-primary-subtle text-primary border border-primary-subtle d-block mb-1">
                                ${formatTime(sched.start_time)} &ndash; ${formatTime(sched.end_time)}
                            </span>
                            <span class="badge bg-primary-subtle text-primary border border-primary-subtle d-block">
                                ${formatTime(sched.split_start_time)} &ndash; ${formatTime(sched.split_end_time)}
                            </span>
                        </div>
                    `;
                } else {
                    timeBadge = `
                        <span class="badge bg-primary-subtle text-primary border border-primary-subtle">
                            ${formatTime(sched.start_time)} &ndash; ${formatTime(sched.end_time)}
                        </span>
                    `;
                }

                let shiftSubtitle = 'Unscheduled';
                if (sched.is_open_time) {
                    shiftSubtitle = 'Flexible / Office Hours';
                } else if (sched.is_split_shift) {
                    shiftSubtitle = 'Split Shift';
                } else if (sched.start_time) {
                    shiftSubtitle = 'Regular Shift';
                }

                listHtml += `
                    <div class="shift-item">
                        <div>
                            <span class="fw-bold d-block text-dark">${dayLabel}</span>
                            <small class="text-muted">${shiftSubtitle}</small>
                        </div>
                        <div>${timeBadge}</div>
                    </div>
                `;
            });

            container.innerHTML = listHtml;
        } catch (error) {
            console.error("Error loading schedule:", error);
            container.innerHTML = `
                <div class="alert alert-danger text-center">
                    <i class="bi bi-exclamation-circle me-1"></i>
                    ${error.message || 'Error loading schedule'}
                </div>
            `;
        }
    });

    function formatTime(timeStr) {
        if (!timeStr) return '';
        const [hourString, minute] = timeStr.split(':');
        let hour = parseInt(hourString, 10);
        const ampm = hour >= 12 ? 'PM' : 'AM';
        hour = hour % 12 || 12;
        return `${hour}:${minute} ${ampm}`;
    }
}

// ============================================================================
// On-Duty Roster Controller
// ============================================================================
const onDutyState = {
    scope: 'current', // 'current' or 'all'
    selectedLab: 'all',
    assistants: [],
    counts: { active: 0, scheduled: 0, total_on_duty: 0, total_today: 0 },
    currentUserLab: '',
    labsList: []
};

function setupOnDutyRoster() {
    const filterCurrentBtn = document.getElementById('filterCurrentlyOnDuty');
    const filterAllBtn = document.getElementById('filterAllToday');
    const refreshBtn = document.getElementById('refreshOnDutyBtn');
    const labMenu = document.getElementById('labFilterMenu');

    if (filterCurrentBtn && filterAllBtn) {
        filterCurrentBtn.addEventListener('click', () => {
            if (onDutyState.scope !== 'current') {
                onDutyState.scope = 'current';
                filterCurrentBtn.classList.add('active');
                filterAllBtn.classList.remove('active');
                renderOnDutyGrid();
            }
        });

        filterAllBtn.addEventListener('click', () => {
            if (onDutyState.scope !== 'all') {
                onDutyState.scope = 'all';
                filterAllBtn.classList.add('active');
                filterCurrentBtn.classList.remove('active');
                renderOnDutyGrid();
            }
        });
    }

    if (refreshBtn) {
        refreshBtn.addEventListener('click', async () => {
            const icon = refreshBtn.querySelector('i');
            if (icon) icon.classList.add('fa-spin');
            refreshBtn.disabled = true;
            try {
                await loadOnDutyRoster();
            } finally {
                if (icon) icon.classList.remove('fa-spin');
                refreshBtn.disabled = false;
            }
        });
    }

    if (labMenu) {
        labMenu.addEventListener('click', (e) => {
            const item = e.target.closest('[data-lab]');
            if (!item) return;
            e.preventDefault();

            const lab = item.getAttribute('data-lab');
            onDutyState.selectedLab = lab;

            // Update active states
            labMenu.querySelectorAll('[data-lab]').forEach(el => el.classList.remove('active'));
            item.classList.add('active');

            const selectedTextEl = document.getElementById('selectedLabText');
            if (selectedTextEl) {
                selectedTextEl.textContent = lab === 'all' ? 'All Labs' : `Lab ${lab}`;
            }

            renderOnDutyGrid();
        });
    }

    const modalEl = document.getElementById('onDutyModal');
    if (modalEl) {
        modalEl.addEventListener('show.bs.modal', async () => {
            await loadOnDutyRoster();
        });
    }
}

async function loadOnDutyRoster() {
    const grid = document.getElementById('onDutyGrid');
    if (!grid) return;

    try {
        const res = await fetch('/api/on-duty');
        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        const data = await res.json();

        if (data.success) {
            onDutyState.assistants = data.assistants || [];
            onDutyState.counts = data.counts || { active: 0, scheduled: 0, total_on_duty: 0, total_today: 0 };
            onDutyState.currentUserLab = data.current_user_lab || '';

            // Update badge counters
            const navCountEl = document.getElementById('navOnDutyCount');
            const activeCountEl = document.getElementById('onDutyActiveCount');
            const scheduledCountEl = document.getElementById('onDutyScheduledCount');
            const totalTodayCountEl = document.getElementById('totalTodayCount');

            if (navCountEl) navCountEl.textContent = onDutyState.counts.active;
            if (activeCountEl) activeCountEl.textContent = onDutyState.counts.active;
            if (scheduledCountEl) scheduledCountEl.textContent = onDutyState.counts.scheduled;
            if (totalTodayCountEl) totalTodayCountEl.textContent = onDutyState.counts.total_today;

            const errorBadgeEl = document.getElementById('onDutyErrorBadge');
            const errorCountEl = document.getElementById('onDutyErrorCount');
            if (errorBadgeEl && errorCountEl) {
                const errCount = onDutyState.counts.error || 0;
                errorCountEl.textContent = errCount;
                if (errCount > 0) {
                    errorBadgeEl.classList.remove('d-none');
                } else {
                    errorBadgeEl.classList.add('d-none');
                }
            }

            // Populate Lab Dropdown options
            populateLabFilterOptions();

            // Render cards
            renderOnDutyGrid();
        } else {
            console.error('Failed to load on-duty roster:', data.error);
        }
    } catch (err) {
        console.error('Error fetching on-duty roster:', err);
        if (grid.innerHTML.includes('Checking duty roster...')) {
            grid.innerHTML = `
                <div class="alert alert-light border small text-muted text-center w-100 py-3 mb-0">
                    <i class="bi bi-wifi-off me-1"></i> Unable to load live duty roster. Please check your network connection.
                </div>
            `;
        }
    }
}

function populateLabFilterOptions() {
    const labMenu = document.getElementById('labFilterMenu');
    if (!labMenu) return;

    // Collect all unique labs
    const labsSet = new Set();
    onDutyState.assistants.forEach(a => {
        if (a.laboratory && a.laboratory !== 'General') {
            labsSet.add(a.laboratory);
        }
    });

    const uniqueLabs = Array.from(labsSet).sort();
    
    // Find divider
    const divider = document.getElementById('labFilterDivider');
    if (!divider) return;

    // Remove previously dynamically added items
    const existingDynamic = labMenu.querySelectorAll('.dynamic-lab-item');
    existingDynamic.forEach(el => el.remove());

    uniqueLabs.forEach(lab => {
        // Skip if already in the static menu (e.g. My Lab)
        const alreadyPresent = labMenu.querySelector(`[data-lab="${lab}"]`);
        if (!alreadyPresent) {
            const li = document.createElement('li');
            li.className = 'dynamic-lab-item';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `dropdown-item ${onDutyState.selectedLab === lab ? 'active' : ''}`;
            btn.setAttribute('data-lab', lab);
            btn.textContent = `Lab ${lab}`;
            li.appendChild(btn);
            labMenu.appendChild(li);
        }
    });
}

function renderOnDutyGrid() {
    const grid = document.getElementById('onDutyGrid');
    if (!grid) return;

    let items = onDutyState.assistants;

    // Filter by scope
    if (onDutyState.scope === 'current') {
        items = items.filter(a => a.is_on_duty_now);
    } else {
        // 'all' -> show anyone with schedule today, or active, or completed, or error
        items = items.filter(a => a.has_schedule_today || a.status === 'active' || a.status === 'completed' || a.status === 'error');
    }

    // Filter by laboratory
    if (onDutyState.selectedLab !== 'all') {
        items = items.filter(a => (a.laboratory || '').toLowerCase() === onDutyState.selectedLab.toLowerCase());
    }

    if (items.length === 0) {
        const labLabel = onDutyState.selectedLab === 'all' ? 'any laboratory' : `Lab ${onDutyState.selectedLab}`;
        const message = onDutyState.scope === 'current'
            ? `No student assistants are currently on duty in ${labLabel} right now.`
            : `No student assistants scheduled for duty today in ${labLabel}.`;
        
        const suggestion = onDutyState.scope === 'current'
            ? `<div class="mt-2"><button type="button" class="btn btn-sm btn-outline-primary" id="emptyStateViewAllBtn"><i class="bi bi-calendar3 me-1"></i>View All Today's Shifts</button></div>`
            : '';

        grid.innerHTML = `
            <div class="on-duty-empty-state">
                <i class="bi bi-people"></i>
                <h6 class="fw-semibold text-dark mb-1">No Assistants On Duty</h6>
                <p class="small text-muted mb-0">${message}</p>
                ${suggestion}
            </div>
        `;

        const viewAllBtn = document.getElementById('emptyStateViewAllBtn');
        if (viewAllBtn) {
            viewAllBtn.addEventListener('click', () => {
                const filterAllBtn = document.getElementById('filterAllToday');
                if (filterAllBtn) filterAllBtn.click();
            });
        }
        return;
    }

    const cardsHtml = items.map(assistant => {
        const isSelfClass = assistant.is_current_user ? 'is-self' : '';
        const selfBadge = assistant.is_current_user ? '<span class="badge-self">You</span>' : '';

        // Status badge presentation
        let statusBadgeHtml = '';
        if (assistant.status === 'active') {
            statusBadgeHtml = `
                <span class="on-duty-status-badge active">
                    <span class="live-dot"></span>Active / Clocked In
                </span>
            `;
        } else if (assistant.status === 'scheduled') {
            statusBadgeHtml = `
                <span class="on-duty-status-badge scheduled">
                    <i class="bi bi-calendar-check"></i>Based on Schedule
                </span>
            `;
        } else if (assistant.status === 'error') {
            statusBadgeHtml = `
                <span class="on-duty-status-badge error">
                    <i class="bi bi-exclamation-triangle-fill"></i>Something went wrong
                </span>
            `;
        } else if (assistant.status === 'upcoming') {
            statusBadgeHtml = `
                <span class="on-duty-status-badge upcoming">
                    <i class="bi bi-hourglass-top"></i>Upcoming Shift
                </span>
            `;
        } else if (assistant.status === 'completed') {
            statusBadgeHtml = `
                <span class="on-duty-status-badge completed">
                    <i class="bi bi-check2-circle"></i>Shift Completed
                </span>
            `;
        } else {
            statusBadgeHtml = `
                <span class="on-duty-status-badge off">
                    <i class="bi bi-moon"></i>Off Duty
                </span>
            `;
        }

        // Detail rows
        let detailHtml = '';
        if (assistant.status === 'active') {
            detailHtml = `
                <div class="on-duty-detail-row">
                    <i class="bi bi-play-circle-fill text-success"></i>
                    <span>Clocked in at <strong class="font-mono">${escapeHtml(assistant.clock_in_time)}</strong></span>
                </div>
                <div class="on-duty-detail-row text-muted">
                    <i class="bi bi-clock-history"></i>
                    <span>Active for <strong class="text-dark font-mono">${escapeHtml(assistant.active_duration)}</strong> &bull; ${escapeHtml(assistant.schedule_text)}</span>
                </div>
            `;
        } else if (assistant.status === 'error') {
            detailHtml = `
                <div class="on-duty-detail-row text-danger">
                    <i class="bi bi-exclamation-triangle-fill"></i>
                    <span><strong>Something went wrong</strong></span>
                </div>
                <div class="on-duty-detail-row text-muted">
                    <i class="bi bi-calendar-x"></i>
                    <span>Failed to load schedule</span>
                </div>
            `;
        } else if (assistant.status === 'scheduled') {
            detailHtml = `
                <div class="on-duty-detail-row">
                    <i class="bi bi-clock-fill text-warning"></i>
                    <span>Shift: <strong class="font-mono text-dark">${escapeHtml(assistant.schedule_text)}</strong></span>
                </div>
                <div class="on-duty-detail-row text-muted">
                    <i class="bi bi-info-circle"></i>
                    <span>Not clocked in yet</span>
                </div>
            `;
        } else if (assistant.status === 'upcoming') {
            detailHtml = `
                <div class="on-duty-detail-row">
                    <i class="bi bi-calendar-event text-secondary"></i>
                    <span>${escapeHtml(assistant.details)}</span>
                </div>
                <div class="on-duty-detail-row text-muted">
                    <i class="bi bi-clock"></i>
                    <span>Shift: ${escapeHtml(assistant.schedule_text)}</span>
                </div>
            `;
        } else {
            detailHtml = `
                <div class="on-duty-detail-row text-muted">
                    <i class="bi bi-clock-history"></i>
                    <span>${escapeHtml(assistant.details)}</span>
                </div>
            `;
        }

        return `
            <article class="on-duty-card status-${assistant.status} ${isSelfClass}" aria-label="${escapeHtml(assistant.full_name)} on duty status">
                <div>
                    <div class="on-duty-card-header">
                        <div class="on-duty-avatar" aria-hidden="true">${escapeHtml(assistant.initials)}</div>
                        <div class="on-duty-user-meta">
                            <div class="on-duty-user-name">
                                <span title="${escapeHtml(assistant.full_name)}">${escapeHtml(assistant.full_name)}</span>
                                ${selfBadge}
                            </div>
                            <div class="on-duty-user-sub">
                                <span class="on-duty-lab-pill"><i class="bi bi-geo-alt-fill me-1 text-primary"></i>Lab ${escapeHtml(assistant.laboratory)}</span>
                            </div>
                        </div>
                    </div>
                    <div>
                        ${statusBadgeHtml}
                    </div>
                </div>
                <div class="on-duty-card-details">
                    ${detailHtml}
                </div>
            </article>
        `;
    }).join('');

    grid.innerHTML = cardsHtml;
}

function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
