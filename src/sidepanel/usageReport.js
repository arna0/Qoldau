// Parent / specialist progress report: on-screen summary in the Care tab plus a
// printable HTML file and a CSV export. Built only from the local counters in
// shared/usageStats.js.

import { format } from '../shared/i18n.js';

const ROWS = [
  ['dwellClicks', 'reportDwellClicks'],
  ['gestureClicks', 'reportGestureClicks'],
  ['voiceCommands', 'reportVoiceCommands'],
  ['corrections', 'reportCorrections'],
  ['struggles', 'reportStruggles'],
  ['sosAlerts', 'reportSos'],
  ['aacPhrases', 'reportAac'],
  ['typedWords', 'reportTyped'],
];

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// [label, value] pairs shared by the panel and the exported file.
export function reportLines(summary, tr) {
  const lines = [
    [tr('reportActiveDays'), `${summary.activeDays} / ${summary.days}`],
    [
      tr('reportMinutes'),
      format(tr('reportMinutesValue'), { total: summary.totals.activeMinutes, avg: summary.avgMinutesPerActiveDay }),
    ],
  ];
  for (const [metric, key] of ROWS) {
    let value = String(summary.totals[metric]);
    if (metric === 'corrections' && summary.dwellAccuracy !== null) {
      value += ` (${format(tr('reportAccuracy'), { pct: Math.round(summary.dwellAccuracy * 100) })})`;
    }
    lines.push([tr(key), value]);
  }
  return lines;
}

export function buildReportHtml(
  summary,
  { tr, lang = 'en', profileName = '', settings = [], generatedAt = new Date() }
) {
  const esc = escapeHtml;
  const lines = reportLines(summary, tr);
  const head = ['reportDate', 'reportMinutesShort', ...ROWS.map(([, key]) => key)].map((k) => `<th>${esc(tr(k))}</th>`);
  const body = summary.perDay
    .map(
      (row) =>
        `<tr><td>${esc(row.date)}</td><td>${row.activeMinutes}</td>${ROWS.map(([m]) => `<td>${row[m]}</td>`).join(
          ''
        )}</tr>`
    )
    .join('\n');
  const settingsHtml = settings.length
    ? `<h2>${esc(tr('reportSettings'))}</h2><dl>${settings
        .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
        .join('')}</dl>`
    : '';
  return `<!DOCTYPE html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8" />
<title>${esc(tr('reportDocTitle'))}</title>
<style>
  body { font: 14px/1.5 system-ui, sans-serif; color: #102016; margin: 32px; max-width: 900px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 24px 0 8px; }
  .meta { color: #3d5245; margin: 0 0 16px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; }
  dt { font-weight: 600; }
  dd { margin: 0; }
  table { border-collapse: collapse; width: 100%; font-size: 12px; }
  th, td { border: 1px solid #c5d3c9; padding: 4px 6px; text-align: right; }
  th:first-child, td:first-child { text-align: left; }
  th { background: #eef4f0; }
  .note { margin-top: 24px; color: #3d5245; font-size: 12px; }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
<h1>${esc(tr('reportDocTitle'))}</h1>
<p class="meta">${esc(tr('reportPerson'))}: <strong>${esc(profileName)}</strong> · ${esc(tr('reportPeriod'))}: ${esc(
    summary.from
  )} — ${esc(summary.to)} · ${esc(tr('reportGenerated'))}: ${esc(generatedAt.toLocaleString(lang))}</p>
<dl>${lines.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
${settingsHtml}
<h2>${esc(tr('reportPeriod'))}</h2>
<table>
<thead><tr>${head.join('')}</tr></thead>
<tbody>
${body}
</tbody>
</table>
<p class="note">${esc(tr('reportNote'))}</p>
</body>
</html>
`;
}

export function buildReportCsv(summary) {
  const cols = ['date', 'activeMinutes', ...ROWS.map(([m]) => m)];
  return [cols.join(','), ...summary.perDay.map((row) => cols.map((c) => row[c]).join(','))].join('\n') + '\n';
}

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function initUsageReportUI({
  tr,
  stats,
  getLang = () => 'en',
  getProfileName = () => '',
  getSettings = () => [],
  appendLog = () => {},
  setStatus = () => {},
}) {
  const card = document.getElementById('report-card');
  if (!card) return null;
  const summaryEl = document.getElementById('report-summary');
  const barsEl = document.getElementById('report-bars');
  const rangeButtons = [...card.querySelectorAll('.report-range-btn')];
  const downloadBtn = document.getElementById('report-download-btn');
  const csvBtn = document.getElementById('report-csv-btn');
  const clearBtn = document.getElementById('report-clear-btn');
  let days = 7;
  let clearArmedUntil = 0;
  let last = null;

  async function render() {
    last = await stats.summary(days);
    rangeButtons.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
    const items = reportLines(last, tr).flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    });
    if (!last.activeDays) {
      const p = document.createElement('dd');
      p.className = 'report-empty';
      p.textContent = tr('reportEmpty');
      items.unshift(p);
    }
    summaryEl.replaceChildren(...items);
    const max = Math.max(1, ...last.perDay.map((r) => r.activeMinutes));
    barsEl.replaceChildren(
      ...last.perDay.map((r) => {
        const bar = document.createElement('span');
        bar.className = 'report-bar';
        bar.style.height = `${Math.max(2, Math.round((r.activeMinutes / max) * 100))}%`;
        bar.title = `${r.date}: ${r.activeMinutes} min`;
        return bar;
      })
    );
    return last;
  }

  function fileBase() {
    const name = (getProfileName() || 'profile').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 30);
    return `qoldau-report-${name}-${last?.to || 'today'}`;
  }

  async function buildHtml() {
    const summary = await render();
    return buildReportHtml(summary, {
      tr,
      lang: getLang(),
      profileName: getProfileName(),
      settings: getSettings(),
    });
  }

  rangeButtons.forEach((btn) =>
    btn.addEventListener('click', () => {
      days = Number(btn.dataset.days) || 7;
      render();
    })
  );

  downloadBtn?.addEventListener('click', async () => {
    const html = await buildHtml();
    download(`${fileBase()}.html`, html, 'text/html;charset=utf-8');
    appendLog('SYS', `Report downloaded (${days} days).`);
  });

  csvBtn?.addEventListener('click', async () => {
    const summary = await render();
    download(`${fileBase()}.csv`, buildReportCsv(summary), 'text/csv;charset=utf-8');
  });

  clearBtn?.addEventListener('click', async () => {
    const now = Date.now();
    if (now > clearArmedUntil) {
      clearArmedUntil = now + 4000;
      clearBtn.textContent = tr('reportClearConfirm');
      setTimeout(() => {
        if (Date.now() >= clearArmedUntil) clearBtn.textContent = tr('reportClear');
      }, 4100);
      return;
    }
    clearArmedUntil = 0;
    await stats.clear();
    clearBtn.textContent = tr('reportClear');
    setStatus(tr('reportCleared'));
    appendLog('SYS', 'Usage statistics cleared for this profile.');
    render();
  });

  render();
  return {
    render,
    buildHtml,
    get days() {
      return days;
    },
  };
}
