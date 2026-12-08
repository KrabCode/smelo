const SHEET_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vTAYSlBiWTAJ_th0XEzDk9fthNQBrF88_FdBry3l8l9IrcGuopvFoBzIY4Byb5yfTE0U-LyqGkmZxkX/pub?gid=0&single=true&output=csv';
const PLAYER_MIN_SESSIONS = 2;
const PLAYER_RECENT_SESSION_COUNT = 10;
const Y_ZOOM_MAX = 16;
const COLORS = [
    "#E15759","#4E79A7","#F28E2B","#76B7B2","#59A14F","#EDC948",
    "#B07AA1","#FF9DA7","#9C755F","#BAB0AC","#1F77B4","#AEC7E8",
    "#FF7F0E","#FFBB78","#2CA02C","#98DF8A","#D62728","#FF9896",
    "#9467BD","#C5B0D5","#8C564B","#C49C94","#E377C2","#F7B6D2",
    "#7F7F7F","#C7C7C7","#BCBD22","#DBDB8D","#17BECF","#9EDAE5",
    "#393b79","#5254a3","#6b6ecf","#9c9ede","#637939","#8ca252",
    "#b5cf6b","#cedb9c","#8c6d31","#bd9e39","#e7ba52","#e7cb94",
    "#843c39","#ad494a","#d6616b","#e7969c","#7b4173","#a55194",
    "#ce6dbd","#de9ed6","#1b9e77","#d95f02"
];
const TURNOVER_BAR = '#33504c';
const TURNOVER_LINE = '#6fd0c2';
const TURNOVER_TEXT = '#7fc6bd';
const PLAYERS_LINE = '#d9a441';
const PLAYERS_TEXT = '#e0b45c';
const ZTRACENO_LINE = '#f87171';
const ZTRACENO_TEXT = '#f4a0a0';
const OVERLAY_NOTES = {
    turnover: { html: '<b>Obrat</b> — součet všech výher v dané hře.', color: TURNOVER_TEXT },
    players: { html: '<b>Počet hráčů</b>', color: PLAYERS_TEXT },
    ztraceno: { html: '<b>Ztraceno</b> — neplánovaná nesrovnalost v záznamu.', color: ZTRACENO_TEXT },
    reset: { html: '<b>Reset</b> — každý začíná na nule od začátku období.', color: '#c9b3e6' }
};
let chart = null, chartData = null, playerNames = [], playerColors = {};
// Player filter: up to MAX_FILTER_PLAYERS players tracked at once. Size 0/1 behaves like the
// old single-highlight mode (all lines shown, one bold); size 2+ hides every other line so
// only the tracked players are drawn — that's the actual "filter".
const MAX_FILTER_PLAYERS = 3;
let selectedPlayers = new Set(loadSelectedPlayers());
function loadSelectedPlayers() {
    try {
        const raw = localStorage.getItem('smelo_players');
        if (raw) return JSON.parse(raw);
    } catch (e) {}
    // Migrate the old single-player key.
    const legacy = localStorage.getItem('smelo_player');
    if (legacy) {
        try { localStorage.setItem('smelo_players', JSON.stringify([legacy])); localStorage.removeItem('smelo_player'); } catch (e) {}
        return [legacy];
    }
    return [];
}
function persistSelectedPlayers() {
    try { localStorage.setItem('smelo_players', JSON.stringify([...selectedPlayers])); } catch (e) {}
}
// Adds/removes a player from the tracked set; a 4th pick evicts the oldest one (Sets keep
// insertion order), so the set never grows past MAX_FILTER_PLAYERS. Used by the filter
// dropdown, where checkboxes build up a multi-player selection.
function togglePlayer(name) {
    if (selectedPlayers.has(name)) {
        selectedPlayers.delete(name);
    } else {
        if (selectedPlayers.size >= MAX_FILTER_PLAYERS) selectedPlayers.delete(selectedPlayers.values().next().value);
        selectedPlayers.add(name);
    }
    persistSelectedPlayers();
}
// Classic single-highlight click: replaces the whole selection with just this one player (or
// clears it if it was already the lone selection), leaving every other line visible (muted).
// Used by the chart line (outside filter mode), the stats table, and tooltip rows — the
// dropdown checkboxes are the only way to build a 2-3 player filter.
function selectSinglePlayer(name) {
    const wasOnly = selectedPlayers.size === 1 && selectedPlayers.has(name);
    selectedPlayers.clear();
    if (!wasOnly) selectedPlayers.add(name);
    persistSelectedPlayers();
}
// Chart line click: inside filter mode only tracked lines are drawn/clickable, so a click
// there just drops that one player out of the filter; otherwise it's a classic single-select.
function handleLineClick(name) {
    if (selectedPlayers.size >= 2) togglePlayer(name);
    else selectSinglePlayer(name);
}
let storedCumulative = null, storedOriginalCells = null, storedSessionLabels = null, storedAxisLabels = null, storedDates = null, storedTurnover = null, storedPlayerCount = null, storedZtraceno = null;
// Mutually-exclusive aux overlay on the right axis: '' | 'turnover' | 'players' | 'ztraceno'
let activeOverlay = localStorage.getItem('smelo_overlay') || (localStorage.getItem('smelo_turnover') === '1' ? 'turnover' : '');
// Reset is an independent mode (re-bases the main lines), not a right-axis overlay.
if (activeOverlay === 'reset') activeOverlay = '';
let resetBaseline = localStorage.getItem('smelo_reset') !== '0';  // on by default
let rangeMode = 'thisyear';  // default: the current calendar year
const RANGE_MONTHS = { quarter: 3, half: 6, year: 12 };
let rawAllRowsWithDate = null, rawHeaders = null;
let maxPlayerDisplayName = '';
let storedHighlightTooltips = {}, storedRenderOrder = [];
let sliderIdx = -1;
// Vertical zoom: 1 = the whole data range. yCenter is the value in the middle of the view,
// yBase the unzoomed window, yView the one currently drawn (both set by drawChart).
let yZoom = Math.min(Math.max(Number(localStorage.getItem('smelo_yzoom')) || 1, 1), Y_ZOOM_MAX);
let yCenter = null, yBase = null, yView = null;
const CACHE_KEY = 'smelo_graph_csv', CACHE_TS_KEY = 'smelo_graph_csv_ts', CACHE_TTL = 1800000;

function fetchCSV() {
    const cached = localStorage.getItem(CACHE_KEY), cachedTs = localStorage.getItem(CACHE_TS_KEY);
    if (cached && cachedTs && (Date.now() - Number(cachedTs)) < CACHE_TTL) return Promise.resolve(cached);
    return fetch(SHEET_URL).then(r => r.text()).then(csv => {
        try { localStorage.setItem(CACHE_KEY, csv); localStorage.setItem(CACHE_TS_KEY, String(Date.now())); } catch(e) {}
        return csv;
    });
}

google.charts.load('current', { packages: ['corechart'] });
google.charts.setOnLoadCallback(fetchAndRender);

function fetchAndRender() {
    fetchCSV().then(csv => {
        const lines = csv.trim().split('\n');
        rawHeaders = lines[0].split(',');
        const allDataRows = lines.slice(2).map(line => line.split(','));
        rawAllRowsWithDate = allDataRows
            .filter(row => row[1] && row[1].trim() !== '')
            .map(row => {
                const raw = row[1].trim();
                let ts = Date.parse(raw);
                if (isNaN(ts)) {
                    let m = raw.match(/(\d{4}-\d{2}-\d{2})/);
                    if (m) ts = Date.parse(m[1]);
                    else {
                        m = raw.match(/(\d{1,2}\.\d{1,2}\.\d{4})/);
                        if (m) { const p = m[1].split('.'); ts = Date.parse(`${p[2]}-${p[1].padStart(2,'0')}-${p[0].padStart(2,'0')}`); }
                        else {
                            m = raw.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
                            if (m) { const p = m[1].split('/'); ts = Date.parse(`${p[2]}-${p[0].padStart(2,'0')}-${p[1].padStart(2,'0')}`); }
                            else ts = NaN;
                        }
                    }
                }
                return { row, date: isNaN(ts) ? null : new Date(ts) };
            });
        syncRangeUI();
        syncOverlayUI();
        // Reveal the chart area and drop the spinner BEFORE the first draw: the spinner's
        // fixed 400px height otherwise collapses #chartContainer, so the chart would draw
        // into a near-zero box and stay broken until the next redraw (e.g. clicking a pill).
        document.getElementById('rangeToggle').style.display = '';
        document.getElementById('sessionDetails').style.display = '';
        document.getElementById('graphSpinner').style.display = 'none';
        document.getElementById('chartDiv').style.visibility = 'visible';
        processAndRender();
    });
}

function processAndRender() {
    const allRowsWithDate = rawAllRowsWithDate;
    const headers = rawHeaders;

    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const validColumns = headers.map((h, i) => ({ h, i })).filter(x => x.h && x.h.trim() !== '');

    const rowsRecent = allRowsWithDate.filter(x => x.date && x.date >= sixMonthsAgo).map(x => x.row);
    const appearances = validColumns.map(x => {
        let c = 0;
        for (const row of rowsRecent) { const v = row[x.i]; if (v !== undefined && v !== '' && v !== '0' && Number(v) !== 0) c++; }
        return c;
    });
    const recentRows = allRowsWithDate.slice(-PLAYER_RECENT_SESSION_COUNT).map(x => x.row);
    const presentInLast = col => recentRows.some(row => {
        const v = row[col.i];
        return v !== undefined && v !== '' && v !== '0' && Number(v) !== 0;
    });
    const filteredColumns = validColumns.filter((col, i) => appearances[i] >= PLAYER_MIN_SESSIONS || presentInLast(col));
    playerNames = filteredColumns.map(x => x.h);
    playerNames.forEach((name, i) => { playerColors[name] = COLORS[i % COLORS.length]; });
    maxPlayerDisplayName = playerNames.reduce((max, n) => { const d = n.split('/')[0].trim(); return d.length > max.length ? d : max; }, '');

    const allWinnings = allRowsWithDate.map(x => filteredColumns.map(col => x.row[col.i] === '' ? 0 : Number(x.row[col.i])));
    const allOriginalCells = allRowsWithDate.map(x => filteredColumns.map(col => x.row[col.i]));
    const allCumulative = playerNames.map((_, ci) => { let s = 0; return allWinnings.map(row => s += (row[ci] || 0)); });

    let cutoffIndex = 0;
    const rangeMonths = RANGE_MONTHS[rangeMode];
    let endIndex = allRowsWithDate.length;
    const pastYear = /^y(\d{4})$/.exec(rangeMode);
    if (pastYear) {
        const y = Number(pastYear[1]);
        cutoffIndex = Math.max(allRowsWithDate.findIndex(x => x.date && x.date.getFullYear() >= y), 0);
        const next = allRowsWithDate.findIndex(x => x.date && x.date.getFullYear() > y);
        if (next >= 0) endIndex = next;
    } else if (rangeMode === 'thisyear') {
        const yearStart = new Date(new Date().getFullYear(), 0, 1);
        cutoffIndex = allRowsWithDate.findIndex(x => x.date && x.date >= yearStart);
        // No session yet this year: show just the latest one rather than the whole history.
        if (cutoffIndex < 0) cutoffIndex = Math.max(allRowsWithDate.length - 1, 0);
    } else if (rangeMonths) {
        const cutoffDate = new Date();
        cutoffDate.setMonth(cutoffDate.getMonth() - rangeMonths);
        for (let i = 0; i < allRowsWithDate.length; i++) {
            if (allRowsWithDate[i].date && allRowsWithDate[i].date >= cutoffDate) { cutoffIndex = i; break; }
        }
    }

    const rows = allRowsWithDate.slice(cutoffIndex, endIndex);
    const cumulative = allCumulative.map(arr => arr.slice(cutoffIndex, endIndex));
    const originalCells = allOriginalCells.slice(cutoffIndex, endIndex);

    cumulative.forEach((arr, ci) => {
        let lastIdx = -1;
        for (let i = arr.length - 1; i >= 0; i--) {
            const cell = originalCells[i][ci];
            if (cell !== undefined && cell !== '' && cell !== '0' && Number(cell) !== 0) { lastIdx = i; break; }
        }
        if (lastIdx >= 0 && lastIdx < arr.length - 1) for (let i = lastIdx + 1; i < arr.length; i++) arr[i] = null;
    });
    cumulative.forEach((arr) => {
        let firstIdx = -1;
        for (let i = 0; i < arr.length; i++) { if (arr[i] != null && arr[i] !== 0) { firstIdx = i; break; } }
        if (firstIdx > 0) for (let i = 0; i < firstIdx; i++) arr[i] = null;
    });

    // "Reset" mode: re-base every line to zero at the start of the shown period, so the
    // chart shows net change within the cycle instead of carried-over all-time totals.
    if (resetBaseline) {
        cumulative.forEach((arr, ci) => {
            // The carry-in is the total from before the window, not the first point inside it
            // (that one already includes its own session's result). Zero for a player who
            // started inside the window — and for everyone on "Vše", where Reset is a no-op.
            const base = cutoffIndex > 0 ? allCumulative[ci][cutoffIndex - 1] : 0;
            if (base) for (let i = 0; i < arr.length; i++) { if (arr[i] != null) arr[i] -= base; }
        });
    }

    const sessionLabels = rows.map(x => {
        if (x.date) {
            const d = x.date;
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        }
        return x.row[1];
    });

    // Sparse, scannable x-axis labels: a year when it first advances, a month number at each
    // new month, blank otherwise. Year tracking is monotonic so stray typo dates (e.g. a lone
    // 2024 amid 2025) don't flip-flop the year label. Full dates stay on the detail panel.
    let shownYear = null, prevMonth = null;
    const axisLabels = rows.map(x => {
        if (!x.date) return '';
        const y = x.date.getFullYear(), m = x.date.getMonth() + 1;
        let label = '';
        if (shownYear === null || y > shownYear) { label = String(y); shownYear = y; prevMonth = m; }
        else if (y === shownYear && m !== prevMonth) { label = m + '.'; prevMonth = m; }
        return label;
    });

    const turnover = rows.map(x => {
        let t = 0;
        for (const col of validColumns) { const v = Number(x.row[col.i]); if (v > 0) t += v; }
        return t;
    });
    const playerCount = rows.map(x => {
        let n = 0;
        for (const col of validColumns) { const c = x.row[col.i]; if (c !== undefined && c !== '' && c !== '0' && Number(c) !== 0) n++; }
        return n;
    });
    // Column 0 holds "Ztraceno / nezaznamenaný hráč" — the unrecorded amount per session.
    const ztraceno = rows.map(x => { const v = Number(x.row[0]); return isNaN(v) ? 0 : v; });

    storedCumulative = cumulative;
    storedOriginalCells = originalCells;
    storedSessionLabels = sessionLabels;
    storedAxisLabels = axisLabels;
    storedDates = rows.map(x => x.date);
    storedTurnover = turnover;
    storedPlayerCount = playerCount;
    storedZtraceno = ztraceno;

    if (selectedPlayers.size === 0) {
        const lastIdx = originalCells.length - 1;
        if (lastIdx >= 0) {
            let winnerName = '', winnerDelta = -Infinity;
            playerNames.forEach((name, ci) => {
                const cell = originalCells[lastIdx][ci];
                const v = (cell !== undefined && cell !== '' && cell !== '0') ? Number(cell) : 0;
                if (v <= 0) return;
                const d = name.split('/')[0].trim(), wd = winnerName.split('/')[0].trim();
                if (v > winnerDelta || (v === winnerDelta && d < wd)) { winnerDelta = v; winnerName = name; }
            });
            if (winnerName) { selectedPlayers.add(winnerName); persistSelectedPlayers(); }
        }
    }
    buildPlayerFilterMenu();
    syncPlayerFilterUI();

    drawChart();
    drawStatsChart();
}

function syncRangeUI() {
    const thisYear = new Date().getFullYear();
    const cur = document.querySelector('#rangeMenu [data-range="thisyear"]');
    cur.textContent = String(thisYear);
    // One entry per earlier year that has sessions, newest first, right after the current year.
    if (rawAllRowsWithDate && !document.querySelector("#rangeMenu [data-range^=\"y2\"]")) {
        const years = [...new Set(rawAllRowsWithDate.filter(x => x.date).map(x => x.date.getFullYear()))]
            .filter(y => y < thisYear).sort((a, b) => b - a);
        let after = cur;
        years.forEach(y => {
            const el = document.createElement('div');
            el.className = 'filter-menu-item';
            el.dataset.range = 'y' + y;
            el.textContent = String(y);
            after.after(el);
            after = el;
        });
    }
    const items = document.querySelectorAll('#rangeMenu [data-range]');
    items.forEach(it => it.classList.toggle('selected', it.dataset.range === rangeMode));
    const current = document.querySelector(`#rangeMenu [data-range="${rangeMode}"]`);
    document.getElementById('btnRange').textContent = current.textContent + ' ▾';
}
(function initRangeMenu() {
    const btn = document.getElementById('btnRange');
    const menu = document.getElementById('rangeMenu');
    const wrap = document.getElementById('rangeWrap');
    btn.addEventListener('click', () => { menu.style.display = menu.style.display === 'none' ? '' : 'none'; });
    document.addEventListener('click', e => { if (!wrap.contains(e.target)) menu.style.display = 'none'; });
    menu.addEventListener('click', e => {
        const it = e.target.closest('[data-range]');
        if (!it) return;
        menu.style.display = 'none';
        if (rangeMode === it.dataset.range) return;
        rangeMode = it.dataset.range;
        syncRangeUI();
        sliderIdx = -1; // auto-select the last shown node for the new range
        processAndRender();
    });
})();
function syncOverlayNote() {
    const note = document.getElementById('overlayNote');
    // Aux overlay note takes the line; otherwise show the Reset explainer when Reset is on.
    const cfg = OVERLAY_NOTES[activeOverlay] || (resetBaseline ? OVERLAY_NOTES.reset : null);
    if (cfg) { note.innerHTML = cfg.html; note.style.color = cfg.color; note.style.display = ''; }
    else { note.style.display = 'none'; }
}
function syncOverlayUI() {
    document.getElementById('btnTurnover').classList.toggle('active', activeOverlay === 'turnover');
    document.getElementById('btnPlayers').classList.toggle('active', activeOverlay === 'players');
    document.getElementById('btnZtraceno').classList.toggle('active', activeOverlay === 'ztraceno');
    document.getElementById('btnReset').classList.toggle('active', resetBaseline);
    syncOverlayNote();
}
function setOverlay(name) {
    activeOverlay = activeOverlay === name ? '' : name;
    localStorage.setItem('smelo_overlay', activeOverlay);
    syncOverlayUI();
    drawChart();
}
document.getElementById('btnTurnover').addEventListener('click', () => setOverlay('turnover'));
document.getElementById('btnPlayers').addEventListener('click', () => setOverlay('players'));
document.getElementById('btnZtraceno').addEventListener('click', () => setOverlay('ztraceno'));
document.getElementById('btnReset').addEventListener('click', () => {
    resetBaseline = !resetBaseline;
    localStorage.setItem('smelo_reset', resetBaseline ? '1' : '0');
    document.getElementById('btnReset').classList.toggle('active', resetBaseline);
    syncOverlayNote();
    processAndRender();
});
document.getElementById('btnRefreshChart').addEventListener('click', () => {
    try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem(CACHE_TS_KEY); } catch(e) {}
    document.getElementById('graphSpinner').style.display = '';
    document.getElementById('chartDiv').style.visibility = 'hidden';
    fetchAndRender();
});

// === Player filter dropdown: checkbox list of every player, up to MAX_FILTER_PLAYERS tracked ===
function buildPlayerFilterMenu() {
    const menu = document.getElementById('playerFilterMenu');
    if (!menu || !playerNames.length) return;
    let html = `<div class="filter-menu-hint">Sleduj max. ${MAX_FILTER_PLAYERS} hráče</div>`;
    playerNames.forEach(name => {
        const checked = selectedPlayers.has(name) ? ' checked' : '';
        const display = name.split('/')[0].trim();
        html += `<label class="filter-menu-item"><input type="checkbox" data-player="${name}"${checked}>` +
            `<span class="filter-menu-dot" style="background:${playerColors[name]}"></span>${display}</label>`;
    });
    html += `<button type="button" class="filter-menu-clear" id="btnPlayerFilterClear">Zrušit výběr</button>`;
    menu.innerHTML = html;
    menu.querySelectorAll('input[data-player]').forEach(cb => {
        cb.addEventListener('change', () => {
            togglePlayer(cb.dataset.player);
            syncPlayerFilterUI();
            drawChart();
            renderStatsTable();
        });
    });
    document.getElementById('btnPlayerFilterClear').addEventListener('click', () => {
        selectedPlayers.clear();
        persistSelectedPlayers();
        syncPlayerFilterUI();
        drawChart();
        renderStatsTable();
    });
}
// Keeps the toolbar button label/state and the menu's checkboxes in sync with selectedPlayers,
// without rebuilding the whole menu (that would drop it mid-interaction).
function syncPlayerFilterUI() {
    const btn = document.getElementById('btnPlayerFilter');
    if (!btn) return;
    const n = selectedPlayers.size;
    btn.textContent = (n >= 2 ? `Hráči (${n}) ▾` : 'Hráči ▾');
    btn.classList.toggle('active', n >= 2);
    const menu = document.getElementById('playerFilterMenu');
    if (menu) menu.querySelectorAll('input[data-player]').forEach(cb => { cb.checked = selectedPlayers.has(cb.dataset.player); });
}
(function initPlayerFilterMenu() {
    const btn = document.getElementById('btnPlayerFilter');
    const menu = document.getElementById('playerFilterMenu');
    const wrap = document.getElementById('playerFilterWrap');
    if (!btn || !menu || !wrap) return;
    btn.addEventListener('click', () => { menu.style.display = menu.style.display === 'none' ? '' : 'none'; });
    document.addEventListener('click', e => { if (!wrap.contains(e.target)) menu.style.display = 'none'; });
})();

function buildTooltip(rowIdx, highlightLabels) {
    const entries = playerNames.map((name, ci) => {
        const cell = storedOriginalCells[rowIdx][ci];
        const delta = (cell !== undefined && cell !== '' && cell !== '0') ? Number(cell) : 0;
        if (delta === 0) return null;
        const po = storedCumulative[ci][rowIdx];
        return { name: name.split('/')[0].trim(), fullName: name, delta, po, color: playerColors[name] };
    }).filter(Boolean).sort((a, b) => b.delta - a.delta);

    const sign = v => v > 0 ? '+' + v : String(v);
    const deltaClass = v => v > 0 ? 'tt-delta-pos' : v < 0 ? 'tt-delta-neg' : 'tt-delta-zero';

    const sizer = `<tr aria-hidden="true" style="visibility:collapse;">` +
        `<td></td>` +
        `<td style="white-space:nowrap;">${maxPlayerDisplayName}</td>` +
        `<td>-99999</td>` +
        `<td>-99999</td>` +
        `</tr>`;
    let html = `<div class="tt"><table class="tt-table">`;
    html += `<thead><tr><th></th><th></th><th>Změna</th><th>Celkem</th></tr></thead><tbody>${sizer}`;
    entries.forEach(e => {
        const isFocus = selectedPlayers.has(e.fullName);
        const bld = isFocus ? 'font-weight:bold;' : '';
        const bg = isFocus ? 'background:rgba(255,255,255,0.06);' : '';
        html += `<tr data-player="${e.fullName}" style="cursor:pointer;${bg}">` +
            `<td><span class="tt-dot" style="background:${e.color}"></span></td>` +
            `<td style="text-align:left;${bld}">${e.name}</td>` +
            `<td class="${deltaClass(e.delta)}" style="${bld}">${sign(e.delta)}</td>` +
            `<td class="tt-po" style="${bld}">${e.po != null ? e.po : '—'}</td>` +
            `</tr>`;
    });
    html += `</tbody></table>`;
    // The best/worst note only exists in single-highlight mode (see drawChart), so there's
    // exactly one tracked player to attribute it to.
    if (highlightLabels && highlightLabels[rowIdx] && selectedPlayers.size === 1) {
        const only = [...selectedPlayers][0];
        const pName = only.split('/')[0].trim();
        const pColor = playerColors[only];
        html += `<div style="margin-top:6px;padding-top:4px;border-top:1px solid #444;font-size:11px;"><span style="color:${pColor};font-weight:bold;">${pName}</span><br><span style="color:#ffb300;">${highlightLabels[rowIdx]}</span></div>`;
    }
    return html + '</div>';
}

// Gridline spacing of the unzoomed axis — the ladder the chart has always used.
function baseTickStep(range) {
    return range <= 2000 ? 500 : range <= 5000 ? 1000 : range <= 15000 ? 2500 : 5000;
}
// Zoomed-in spacing: the next 1/2/2.5/5 x 10^n above span/6, so a zoomed view keeps
// three to six gridlines however far in it goes.
function zoomTickStep(span) {
    const raw = span / 6, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
    return (n > 5 ? 10 : n > 2.5 ? 5 : n > 2 ? 2.5 : n > 1 ? 2 : 1) * mag;
}
// Keep the zoomed window inside the data range; at zoom 1 there is nothing to pan.
function clampCenter(c, span) {
    const lo = yBase.min + span / 2, hi = yBase.max - span / 2;
    return hi <= lo ? (yBase.min + yBase.max) / 2 : Math.min(Math.max(c, lo), hi);
}

function drawChart() {
    if (!storedCumulative) return;
    const cumulative = storedCumulative;
    const originalCells = storedOriginalCells;
    const sessionLabels = storedSessionLabels;
    const axisLabels = storedAxisLabels || storedSessionLabels;

    // 2+ tracked players = filter mode: every other line is hidden outright. 0/1 keeps the
    // old single-highlight look (all lines shown, the one tracked player bold).
    const filterActive = selectedPlayers.size >= 2;
    const onlyPlayer = selectedPlayers.size === 1 ? [...selectedPlayers][0] : null;

    // Find highlight indices for the single tracked player (best/worst star markers only
    // make sense with exactly one line singled out).
    let highlightTooltips = {}, highlightTypes = {};
    if (onlyPlayer) {
        const ci = playerNames.indexOf(onlyPlayer);
        if (ci >= 0) {
            let bestVal = -Infinity, worstVal = Infinity, bestIdx = -1, worstIdx = -1;
            for (let i = 0; i < originalCells.length; i++) {
                const cell = originalCells[i][ci];
                const played = cell !== undefined && cell !== '' && cell !== '0' && Number(cell) !== 0;
                if (!played) continue;
                const v = Number(cell);
                if (v > 0 && v > bestVal) { bestVal = v; bestIdx = i; }
                if (v < 0 && v < worstVal) { worstVal = v; worstIdx = i; }
            }
            if (bestIdx >= 0) {
                highlightTypes[bestIdx] = 'best';
                highlightTooltips[bestIdx] = '<span style="color:#4ade80;">&#9650; Největší výhra: +' + bestVal + '</span>';
            }
            if (worstIdx >= 0) {
                highlightTypes[worstIdx] = 'worst';
                highlightTooltips[worstIdx] = (highlightTooltips[worstIdx] ? highlightTooltips[worstIdx] + '<br>' : '') + '<span style="color:#f87171;">&#9660; Největší prohra: ' + worstVal + '</span>';
            }
        }
    }

    storedHighlightTooltips = highlightTooltips;

    // Render tracked players last so they paint on top of the untracked ones.
    const renderOrder = playerNames.map((_, i) => i);
    renderOrder.sort((a, b) => (selectedPlayers.has(playerNames[a]) ? 1 : 0) - (selectedPlayers.has(playerNames[b]) ? 1 : 0));
    storedRenderOrder = renderOrder;

    // Numeric x-axis (row index) with explicit sparse ticks — a string axis would merge
    // the repeated blank labels into one category and pile all points together.
    const hTicks = [];
    axisLabels.forEach((lab, i) => { if (lab) hTicks.push({ v: i, f: lab }); });

    chartData = new google.visualization.DataTable();
    chartData.addColumn('number', 'Datum');
    renderOrder.forEach(ci => {
        chartData.addColumn('number', playerNames[ci]);
        chartData.addColumn({ type: 'string', role: 'tooltip', p: { html: true } });
        chartData.addColumn({ type: 'string', role: 'style' });
    });
    chartData.addColumn('number', '_mirror');
    if (activeOverlay === 'turnover') { chartData.addColumn('number', 'Obrat'); chartData.addColumn('number', 'ObratLine'); }
    else if (activeOverlay === 'players') { chartData.addColumn('number', 'Hráči'); }
    else if (activeOverlay === 'ztraceno') { chartData.addColumn('number', 'Ztraceno'); }

    // In filter mode, scale the axis to only the tracked players — otherwise an untracked
    // outlier would still stretch the range even though its line isn't drawn.
    let yMin = 0, yMax = 0;
    const yRangeSource = filterActive ? cumulative.filter((_, ci) => selectedPlayers.has(playerNames[ci])) : cumulative;
    yRangeSource.forEach(arr => arr.forEach(v => { if (v != null) { yMin = Math.min(yMin, v); yMax = Math.max(yMax, v); } }));
    // Base window: the data range snapped out to whole ticks. The vertical zoom shrinks it
    // around yCenter; at zoom 1 it is the full range, exactly as an unzoomed chart was.
    const baseStep = baseTickStep(yMax - yMin);
    yBase = { min: Math.floor(yMin / baseStep) * baseStep, max: Math.ceil(yMax / baseStep) * baseStep };
    const ySpan = (yBase.max - yBase.min) / yZoom;
    yCenter = clampCenter(yCenter == null ? (yBase.min + yBase.max) / 2 : yCenter, ySpan);
    yView = { min: yCenter - ySpan / 2, max: yCenter + ySpan / 2 };
    const step = yZoom === 1 ? baseStep : zoomTickStep(ySpan);
    const axisTicks = [];
    for (let t = Math.ceil(yView.min / step) * step; t <= yView.max; t += step) axisTicks.push(t);
    // Right-axis driver: a flat, invisible line pinned to the top of the view. It only exists so
    // axis 1 renders; keeping it in the empty top margin stops it overlapping — and blocking
    // clicks on — the leader's line (which is what a per-row max would trace).
    const mirrorTop = yView.max;

    for (let i = 0; i < sessionLabels.length; i++) {
        const row = [i];
        renderOrder.forEach((ci, j) => {
            const name = playerNames[ci];
            const tracked = selectedPlayers.has(name);
            // Filter mode: untracked players' points are nulled out so their line just doesn't draw.
            const v = (filterActive && !tracked) ? null : cumulative[ci][i];
            row.push(v);
            row.push(null);
            const cell = originalCells[i][ci];
            const played = cell !== undefined && cell !== '' && cell !== '0' && Number(cell) !== 0;
            if (onlyPlayer && name === onlyPlayer) {
                const pc = playerColors[name];
                const ht = highlightTypes[i];
                if (ht === 'best') row.push('point {size: 7; shape-type: triangle; fill-color: #4ade80; stroke-color: #4ade80; stroke-width: 0; visible: true;}');
                else if (ht === 'worst') row.push('point {size: 7; shape-type: triangle; shape-rotation: 180; fill-color: #f87171; stroke-color: #f87171; stroke-width: 0; visible: true;}');
                else if (played) row.push('point {size: 2.5; fill-color: ' + pc + '; visible: true;}');
                else row.push(null);
            } else if (filterActive && tracked && played) {
                row.push('point {size: 2.5; fill-color: ' + playerColors[name] + '; visible: true;}');
            } else {
                row.push(null);
            }
        });
        row.push(mirrorTop);
        if (activeOverlay === 'turnover') { row.push(storedTurnover[i]); row.push(storedTurnover[i]); }
        else if (activeOverlay === 'players') { row.push(storedPlayerCount[i]); }
        else if (activeOverlay === 'ztraceno') { row.push(storedZtraceno[i]); }
        chartData.addRow(row);
    }

    const mute = hex => {
        const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
        const bg = 34;
        const mix = (c) => Math.round(bg + (c - bg) * 0.45);
        return '#' + [r,g,b].map(c => mix(c).toString(16).padStart(2,'0')).join('');
    };

    const series = {};
    renderOrder.forEach((ci, j) => {
        const name = playerNames[ci];
        const color = playerColors[name];
        const tracked = selectedPlayers.has(name);
        if (filterActive) {
            if (tracked) series[j] = { color, lineWidth: 2.5, pointSize: 0, visibleInLegend: true, targetAxisIndex: 0 };
            else series[j] = { color: 'transparent', lineWidth: 0, pointSize: 0, visibleInLegend: false, targetAxisIndex: 0, enableInteractivity: false };
        } else if (tracked) {
            series[j] = { color, lineWidth: 3, pointSize: 0, visibleInLegend: true, targetAxisIndex: 0 };
        } else {
            series[j] = { color: mute(color), lineWidth: 1, pointSize: 0, visibleInLegend: false, targetAxisIndex: 0 };
        }
    });
    // Mirror series drives the right-hand y-axis labels; when an aux series overlay is shown
    // it yields axis 1 to that overlay, so park it on axis 0 (still invisible). Reset has no
    // aux series, so the mirror keeps the right axis.
    const auxOverlay = activeOverlay === 'turnover' || activeOverlay === 'players' || activeOverlay === 'ztraceno';
    series[playerNames.length] = { targetAxisIndex: auxOverlay ? 0 : 1, lineWidth: 0, pointSize: 0, visibleInLegend: false, enableInteractivity: false };
    if (activeOverlay === 'turnover') {
        series[playerNames.length + 1] = { type: 'bars', targetAxisIndex: 1, color: TURNOVER_BAR, visibleInLegend: false, enableInteractivity: true };
        series[playerNames.length + 2] = { type: 'line', targetAxisIndex: 1, color: TURNOVER_LINE, lineWidth: 2, pointSize: 4, visibleInLegend: false, enableInteractivity: true };
    } else if (activeOverlay === 'players') {
        series[playerNames.length + 1] = { type: 'line', targetAxisIndex: 1, color: PLAYERS_LINE, lineWidth: 2, pointSize: 4, visibleInLegend: false, enableInteractivity: true };
    } else if (activeOverlay === 'ztraceno') {
        series[playerNames.length + 1] = { type: 'line', targetAxisIndex: 1, color: ZTRACENO_LINE, lineWidth: 2, pointSize: 4, visibleInLegend: false, enableInteractivity: true };
    }
    const vAxisShared = { textStyle: { color: '#aaa' }, gridlines: { color: '#333' }, baselineColor: '#888', format: 'short', ticks: axisTicks, viewWindow: { min: yView.min, max: yView.max } };
    let axis1 = { ...vAxisShared, gridlines: { color: 'transparent' } };
    if (activeOverlay === 'turnover') {
        const maxT = Math.max(1, ...storedTurnover.filter(v => v != null));
        // Scale so the tallest bar reaches ~35% of the plot height, keeping bars a low backdrop.
        axis1 = { textStyle: { color: TURNOVER_TEXT, fontSize: 10 }, gridlines: { color: 'transparent' }, baselineColor: 'transparent', viewWindow: { min: 0, max: maxT / 0.35 }, format: 'short' };
    } else if (activeOverlay === 'players') {
        const maxC = Math.max(1, ...storedPlayerCount.filter(v => v != null));
        // Same low-backdrop scaling; integer counts, no decimals.
        axis1 = { textStyle: { color: PLAYERS_TEXT, fontSize: 10 }, gridlines: { color: 'transparent' }, baselineColor: 'transparent', viewWindow: { min: 0, max: Math.ceil(maxC / 0.35) }, format: '0' };
    } else if (activeOverlay === 'ztraceno') {
        const vals = storedZtraceno.filter(v => v != null);
        const minZ = Math.min(0, ...vals), maxZ = Math.max(0, ...vals);
        const span = Math.max(1, maxZ - minZ);
        // Compress the (possibly negative) range into the bottom band of the plot.
        axis1 = { textStyle: { color: ZTRACENO_TEXT, fontSize: 10 }, gridlines: { color: 'transparent' }, baselineColor: 'transparent', viewWindow: { min: minZ - span * 0.05, max: minZ + span / 0.35 }, format: 'short' };
    }
    const options = {
        // Title lives in the window title bar now, not inside the chart.
        legend: 'none', interpolateNulls: false, dataOpacity: 1.0, curveType: 'function', seriesType: 'line', series,
        bar: { groupWidth: '55%' },
        hAxis: { textStyle: { fontSize: 11, color: '#aaa' }, ticks: hTicks, viewWindow: { min: -0.5, max: sessionLabels.length - 0.5 }, gridlines: { color: 'transparent' }, minorGridlines: { count: 0 }, baselineColor: 'transparent' },
        vAxes: { 0: vAxisShared, 1: axis1 },
        chartArea: { left: 60, top: 16, right: 60, bottom: 40, width: '100%', height: '100%', backgroundColor: 'transparent' },
        tooltip: { trigger: 'none' },
        backgroundColor: 'transparent'
    };
    if (!chart) {
        chart = new google.visualization.ComboChart(document.getElementById('chartDiv'));
        google.visualization.events.addListener(chart, 'select', function() {
            var sel = chart.getSelection();
            if (!sel.length) return;
            var s = sel[0];
            // Clicking a line: column identifies the player series (1 + j*3 per render slot).
            var playerChanged = false;
            if (s.column != null) {
                var j = Math.round((s.column - 1) / 3);
                if (storedRenderOrder && j >= 0 && j < storedRenderOrder.length && (s.column - 1) % 3 === 0) {
                    var player = playerNames[storedRenderOrder[j]];
                    if (player) {
                        handleLineClick(player);
                        syncPlayerFilterUI();
                        playerChanged = true;
                    }
                }
            }
            if (s.row != null) sliderIdx = s.row;
            if (playerChanged) { drawChart(); renderStatsTable(); }
            if (s.row != null) { updateSliderInfo(); setChartHighlight(sliderIdx); updateFsDetail(sliderIdx); }
        });
        // Lightweight hover tooltip for the overlay nodes (native tooltips are off globally).
        const chartDiv = document.getElementById('chartDiv');
        chartDiv.addEventListener('mousemove', e => {
            const r = document.getElementById('chartContainer').getBoundingClientRect();
            overlayMouse.x = e.clientX - r.left;
            overlayMouse.y = e.clientY - r.top;
        });
        google.visualization.events.addListener(chart, 'onmouseover', e => {
            showOverlayTip(e.row, e.column);
            if (e.row != null && document.fullscreenElement) updateFsDetail(e.row);
        });
        google.visualization.events.addListener(chart, 'onmouseout', () => {
            hideOverlayTip();
            // Not hovering any node: fall back to the selected session in the fullscreen readout.
            if (document.fullscreenElement) updateFsDetail(sliderIdx >= 0 ? sliderIdx : (storedSessionLabels ? storedSessionLabels.length - 1 : 0));
        });
    }
    chart.draw(chartData, options);
    initSlider();
}

const overlayMouse = { x: 0, y: 0 };
function overlayTipEl() {
    let el = document.getElementById('overlayTip');
    if (!el) {
        el = document.createElement('div');
        el.id = 'overlayTip';
        document.getElementById('chartContainer').appendChild(el);
    }
    return el;
}
function showOverlayTip(row, column) {
    if (!activeOverlay || row == null || column == null) { hideOverlayTip(); return; }
    const base = 1 + 3 * storedRenderOrder.length; // '_mirror' column index; overlay columns follow
    let txt = null;
    if (activeOverlay === 'turnover' && (column === base + 1 || column === base + 2)) {
        txt = 'Obrat: ' + Number(storedTurnover[row]).toLocaleString('cs-CZ');
    } else if (activeOverlay === 'players' && column === base + 1) {
        txt = 'Hráčů: ' + storedPlayerCount[row];
    } else if (activeOverlay === 'ztraceno' && column === base + 1) {
        txt = 'Ztraceno: ' + Number(storedZtraceno[row]).toLocaleString('cs-CZ');
    }
    if (!txt) { hideOverlayTip(); return; }
    const el = overlayTipEl();
    el.textContent = txt;
    el.style.display = 'block';
    // Clamp inside the chart container so the tip never bleeds past the edges.
    const c = document.getElementById('chartContainer');
    const cw = c.clientWidth, ch = c.clientHeight, tw = el.offsetWidth, th = el.offsetHeight, pad = 4;
    let left = overlayMouse.x + 12, top = overlayMouse.y - 8;
    if (left + tw > cw - pad) left = overlayMouse.x - tw - 12; // flip to the cursor's left
    left = Math.max(pad, Math.min(left, cw - tw - pad));
    top = Math.max(pad, Math.min(top, ch - th - pad));
    el.style.left = left + 'px';
    el.style.top = top + 'px';
}
function hideOverlayTip() {
    const el = document.getElementById('overlayTip');
    if (el) el.style.display = 'none';
}
// Fullscreen-only readout of the per-session detail table, docked top-left.
let fsDetailDismissed = false;
function updateFsDetail(rowIdx) {
    const el = document.getElementById('fsDetail');
    if (!el || fsDetailDismissed || rowIdx == null || !storedSessionLabels || !storedSessionLabels[rowIdx]) return;
    el.innerHTML = '<button class="fs-detail-close" title="Skrýt" aria-label="Skrýt">×</button>' +
        '<div class="fs-detail-title">' + storedSessionLabels[rowIdx] + '</div>' +
        buildTooltip(rowIdx, storedHighlightTooltips);
}

let statsSortCol = 'total', statsSortAsc = false, statsData = null;

function computeStats() {
    if (!storedOriginalCells || !playerNames.length) return [];
    const oc = storedOriginalCells;
    return playerNames.map((name, ci) => {
        const sessions = [];
        for (let i = 0; i < oc.length; i++) {
            const cell = oc[i][ci];
            if (cell !== undefined && cell !== '' && cell !== '0' && Number(cell) !== 0) {
                sessions.push(Number(cell));
            }
        }
        // Net within the shown range, so the time pills (and Reset) drive this column too.
        const total = sessions.reduce((a, b) => a + b, 0);
        if (!sessions.length) return { name: name.split('/')[0].trim(), fullName: name, avg: 0, best: 0, worst: 0, total: 0, games: 0, color: playerColors[name] };
        const wins = sessions.filter(s => s > 0);
        const losses = sessions.filter(s => s < 0);
        return {
            name: name.split('/')[0].trim(),
            fullName: name,
            avg: Math.round(sessions.reduce((a, b) => a + b, 0) / sessions.length),
            best: wins.length ? Math.max(...wins) : 0,
            worst: losses.length ? Math.min(...losses) : 0,
            total,
            games: sessions.length,
            color: playerColors[name]
        };
    });
}

function drawStatsChart() {
    statsData = computeStats();
    renderStatsTable();
}

function renderStatsTable() {
    if (!statsData) return;
    const sorted = [...statsData].sort((a, b) => {
        const av = statsSortCol === 'name' ? a.name : a[statsSortCol];
        const bv = statsSortCol === 'name' ? b.name : b[statsSortCol];
        if (statsSortCol === 'name') return statsSortAsc ? av.localeCompare(bv, 'cs') : bv.localeCompare(av, 'cs');
        return statsSortAsc ? av - bv : bv - av;
    });

    const arrow = col => statsSortCol === col ? (statsSortAsc ? ' ▲' : ' ▼') : '';
    const c = v => v > 0 ? 'val-pos' : v < 0 ? 'val-neg' : '';
    const f = v => `${v}`;
    let html = `<table><tr><th data-col="name">Hráč${arrow('name')}</th><th data-col="total">Kumulativní šmelo${arrow('total')}</th><th data-col="games">Počet her${arrow('games')}</th><th data-col="avg">Průměr za hru${arrow('avg')}</th><th data-col="best">Největší výhra${arrow('best')}</th><th data-col="worst">Největší prohra${arrow('worst')}</th></tr>`;
    sorted.forEach(s => {
        const sel = selectedPlayers.has(s.fullName) ? ' class="selected"' : '';
        html += `<tr data-player="${s.fullName}"${sel}>` +
            `<td><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${s.color};margin-right:6px;vertical-align:middle;"></span>${s.name}</td>` +
            `<td class="${c(s.total)}">${f(s.total)}</td>` +
            `<td>${s.games}</td>` +
            `<td class="${c(s.avg)}">${f(s.avg)}</td>` +
            `<td class="${c(s.best)}">${f(s.best)}</td>` +
            `<td class="${c(s.worst)}">${f(s.worst)}</td>` +
            `</tr>`;
    });
    html += '</table>';
    const div = document.getElementById('statsTableDiv');
    div.innerHTML = html;
    div.querySelectorAll('th').forEach(th => {
        th.addEventListener('click', () => {
            const col = th.dataset.col;
            if (statsSortCol === col) statsSortAsc = !statsSortAsc;
            else { statsSortCol = col; statsSortAsc = col === 'worst'; }
            renderStatsTable();
        });
    });
    div.querySelectorAll('tr[data-player]').forEach(tr => {
        tr.addEventListener('click', () => {
            selectSinglePlayer(tr.dataset.player);
            syncPlayerFilterUI();
            drawChart();
            renderStatsTable();
        });
    });
}

window.addEventListener('resize', () => { if (storedCumulative) drawChart(); });

// Redraw the chart to fit whenever its box changes size (viewport resize, or the
// results layout switching between the row and stacked breakpoints).
(function initChartResize() {
    const win = document.getElementById('chartWindow');
    if (!win) return;
    // Clear any size saved by older draggable/resizable versions.
    try {
        localStorage.removeItem('smelo_chart_w'); localStorage.removeItem('smelo_chart_h');
        localStorage.removeItem('smelo_chart_x'); localStorage.removeItem('smelo_chart_y');
    } catch (e) {}
    if (!window.ResizeObserver) return;
    let t = null;
    const ro = new ResizeObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => {
            if (storedCumulative) drawChart();
        }, 60);
    });
    ro.observe(win);
})();

// Window chrome: native fullscreen toggle (browser handles Esc + the top layer).
(function initChartWindow() {
    const win = document.getElementById('chartWindow');
    const btn = document.getElementById('btnFullscreen');
    if (!win || !btn) return;
    function toggle() {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (win.requestFullscreen) win.requestFullscreen();
    }
    btn.addEventListener('click', toggle);
    document.getElementById('chartTitleBar').addEventListener('dblclick', e => {
        if (!e.target.closest('.win-btn')) toggle();
    });
    // X on the fullscreen readout hides it until fullscreen is toggled off and on again.
    document.getElementById('fsDetail').addEventListener('click', e => {
        if (!e.target.closest('.fs-detail-close')) return;
        fsDetailDismissed = true;
        document.getElementById('fsDetail').style.display = 'none';
    });
    document.addEventListener('fullscreenchange', () => {
        const on = document.fullscreenElement === win;
        btn.classList.toggle('active', on);
        btn.title = on ? 'Ukončit celou obrazovku (Esc)' : 'Celá obrazovka';
        if (storedCumulative) drawChart();
        if (on) {
            // Fresh entry: bring the readout back even if it was dismissed last time.
            fsDetailDismissed = false;
            document.getElementById('fsDetail').style.display = '';
            updateFsDetail(sliderIdx >= 0 ? sliderIdx : (storedSessionLabels ? storedSessionLabels.length - 1 : 0));
        }
    });
})();

// === Vertical zoom: toolbar buttons, wheel, and drag-to-pan (mouse and touch alike) ===
function syncZoomUI() {
    const div = document.getElementById('chartDiv');
    document.getElementById('btnZoomOut').disabled = yZoom <= 1;
    document.getElementById('btnZoomIn').disabled = yZoom >= Y_ZOOM_MAX;
    document.getElementById('btnZoomReset').classList.toggle('active', yZoom > 1);
    // Claim vertical touch gestures only while there is something to pan, so an unzoomed
    // chart still scrolls the page under a finger.
    div.style.touchAction = yZoom > 1 ? 'pan-x' : '';
    div.classList.toggle('pannable', yZoom > 1);
}

// Plot rectangle, in coordinates relative to #chartDiv. Null until the chart has drawn.
function plotBox() {
    try {
        const b = chart && chart.getChartLayoutInterface().getChartAreaBoundingBox();
        return b && b.height ? b : null;
    } catch (e) { return null; }
}

// The value under a screen y, used to anchor wheel zoom on the point below the cursor.
function valueAtClientY(clientY) {
    const box = plotBox();
    if (!box || !yView) return null;
    const y = clientY - document.getElementById('chartDiv').getBoundingClientRect().top - box.top;
    return yView.max - (y / box.height) * (yView.max - yView.min);
}

function clampZoom(z) { return Math.min(Math.max(z, 1), Y_ZOOM_MAX); }

// Zoom keeping `anchor` (a data value) at its current screen position.
function setYZoom(z, anchor) {
    z = clampZoom(z);
    if (z === yZoom) return;
    if (yCenter != null && anchor != null) yCenter = anchor + (yCenter - anchor) * (yZoom / z);
    yZoom = z;
    if (yZoom === 1) yCenter = null;
    try { localStorage.setItem('smelo_yzoom', String(yZoom)); } catch (e) {}
    syncZoomUI();
    if (storedCumulative) drawChart();
}

(function initYZoom() {
    const div = document.getElementById('chartDiv');
    if (!div) return;
    document.getElementById('btnZoomIn').addEventListener('click', () => setYZoom(yZoom * 1.5, yCenter));
    document.getElementById('btnZoomOut').addEventListener('click', () => setYZoom(yZoom / 1.5, yCenter));
    document.getElementById('btnZoomReset').addEventListener('click', () => { yCenter = null; setYZoom(1); });

    div.addEventListener('wheel', e => {
        const z = clampZoom(yZoom * (e.deltaY < 0 ? 1.25 : 1 / 1.25));
        if (z === yZoom) return; // already at a limit — let the wheel scroll the page instead
        e.preventDefault();
        setYZoom(z, valueAtClientY(e.clientY));
    }, { passive: false });

    let panId = null, panY = 0, panMoved = false, panRaf = null, suppressClick = false;
    div.addEventListener('pointerdown', e => {
        if (yZoom <= 1 || !e.isPrimary || panId != null) return;
        panId = e.pointerId; panY = e.clientY; panMoved = false; suppressClick = false;
    });
    div.addEventListener('pointermove', e => {
        if (e.pointerId !== panId) return;
        const box = plotBox();
        if (!box || !yView || yCenter == null) return;
        // Below the threshold it is still a tap/click on a player line, not a pan.
        if (!panMoved && Math.abs(e.clientY - panY) < 4) return;
        // Capture only once this really is a drag. Capturing on pointerdown retargets the
        // following mouseup/click to #chartDiv, so Google Charts never sees the click land on
        // a node and selecting a player stops working the moment the chart is zoomed in.
        if (!panMoved) { try { div.setPointerCapture(panId); } catch (err) {} }
        panMoved = true; suppressClick = true;
        e.preventDefault();
        div.classList.add('panning');
        // Drag down = the lines follow the finger, so the window moves up the value scale.
        yCenter += (e.clientY - panY) * (yView.max - yView.min) / box.height;
        panY = e.clientY;
        if (!panRaf) panRaf = requestAnimationFrame(() => { panRaf = null; if (storedCumulative) drawChart(); });
    });
    const endPan = e => {
        if (e.pointerId !== panId) return;
        try { div.releasePointerCapture(panId); } catch (err) {}
        panId = null;
        div.classList.remove('panning');
    };
    div.addEventListener('pointerup', endPan);
    div.addEventListener('pointercancel', endPan);
    // A finished pan must not also select whatever line the release landed on.
    div.addEventListener('click', e => {
        if (!suppressClick) return;
        suppressClick = false;
        e.stopPropagation();
        e.preventDefault();
    }, true);

    syncZoomUI();
})();

function initSlider() {
    const n = storedSessionLabels ? storedSessionLabels.length : 0;
    if (!n) return;
    if (sliderIdx < 0 || sliderIdx >= n) sliderIdx = n - 1;
    updateSliderInfo();
    setChartHighlight(sliderIdx);
    updateFsDetail(sliderIdx);
}

function updateSliderInfo() {
    if (!storedSessionLabels || sliderIdx < 0) return;
    document.getElementById('sessionCardTitle').textContent = storedSessionLabels[sliderIdx];
    const n = storedSessionLabels.length;
    document.getElementById('sliderPrev').style.visibility = sliderIdx <= 0 ? 'hidden' : '';
    document.getElementById('sliderNext').style.visibility = sliderIdx >= n - 1 ? 'hidden' : '';
    const infoEl = document.getElementById('sessionSliderInfo');
    infoEl.innerHTML = buildTooltip(sliderIdx, storedHighlightTooltips);
    infoEl.querySelectorAll('tr[data-player]').forEach(tr => {
        tr.addEventListener('click', () => {
            selectSinglePlayer(tr.dataset.player);
            syncPlayerFilterUI();
            drawChart();
            renderStatsTable();
        });
    });
}

function setChartHighlight(rowIdx) {
    if (!chart || !storedOriginalCells || !storedRenderOrder.length) return;
    const selections = [];
    storedRenderOrder.forEach((ci, j) => {
        const cell = storedOriginalCells[rowIdx][ci];
        if (cell !== undefined && cell !== '' && cell !== '0' && Number(cell) !== 0) {
            selections.push({ row: rowIdx, column: 1 + j * 3 });
        }
    });
    chart.setSelection(selections);
}

document.getElementById('sliderPrev').addEventListener('click', () => {
    if (sliderIdx > 0) { sliderIdx--; updateSliderInfo(); setChartHighlight(sliderIdx); }
});
document.getElementById('sliderNext').addEventListener('click', () => {
    const n = storedSessionLabels ? storedSessionLabels.length : 0;
    if (sliderIdx < n - 1) { sliderIdx++; updateSliderInfo(); setChartHighlight(sliderIdx); }
});
