const API_BASE = 'https://mcp.sente.in';
let detectedTables = [];
let activeTabUrl = '';
let activeLicense = null;

function extractTablesFromDom() {
  const results = [];
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  document.querySelectorAll('table').forEach((tbl, idx) => {
    const rows = [];
    tbl.querySelectorAll('tr').forEach((tr) => {
      const cells = Array.from(tr.querySelectorAll('th, td')).map((c) => clean(c.innerText));
      if (cells.some(Boolean)) rows.push(cells);
    });
    if (rows.length >= 2) {
      results.push({ label: `Table #${idx + 1} (${rows.length} rows × ${rows[0].length} cols)`, rows });
    }
  });

  document.querySelectorAll('[role="grid"], [role="table"]').forEach((grid, idx) => {
    const rows = [];
    grid.querySelectorAll('[role="row"]').forEach((r) => {
      const cells = Array.from(r.querySelectorAll('[role="columnheader"], [role="gridcell"], [role="cell"]')).map((c) => clean(c.innerText));
      if (cells.some(Boolean)) rows.push(cells);
    });
    if (rows.length >= 2) {
      results.push({ label: `ARIA Grid #${idx + 1} (${rows.length} rows × ${rows[0].length} cols)`, rows });
    }
  });

  return results;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function rowsToCsv(rows) {
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

function rowsToTsv(rows) {
  return rows.map((r) => r.map((c) => String(c).replace(/\t|\r|\n/g, ' ')).join('\t')).join('\n');
}

function rowsToJson(rows) {
  const [header, ...body] = rows;
  const objs = body.map((r) => {
    const o = {};
    header.forEach((h, i) => {
      o[h || `col_${i + 1}`] = r[i] ?? '';
    });
    return o;
  });
  return JSON.stringify(objs, null, 2);
}

function rowsToMarkdown(rows) {
  if (!rows.length) return '';
  const [h, ...body] = rows;
  const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
  const lines = [
    '| ' + h.map(esc).join(' | ') + ' |',
    '| ' + h.map(() => '---').join(' | ') + ' |',
    ...body.map((r) => '| ' + h.map((_, i) => esc(r[i] ?? '')).join(' | ') + ' |'),
  ];
  return lines.join('\n');
}

async function checkExportQuota() {
  if (activeLicense?.active) return true;
  const today = new Date().toISOString().slice(0, 10);
  const stored = await chrome.storage.local.get(['rlab_exports_date', 'rlab_exports_count']);
  const count = stored.rlab_exports_date === today ? Number(stored.rlab_exports_count || 0) : 0;
  if (count >= 5) {
    document.getElementById('keyMsg').textContent = 'Free daily limit (5 exports) reached. Activate a Pro key ($9/mo or $49/yr) above.';
    return false;
  }
  await chrome.storage.local.set({ rlab_exports_date: today, rlab_exports_count: count + 1 });
  return true;
}

function downloadText(filename, text, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = filename;
  a.click();
}

function getSelectedRows() {
  const idx = Number(document.getElementById('tableSelect').value || 0);
  return detectedTables[idx]?.rows || [];
}

async function verifyKey(key) {
  if (!key) return { active: false };
  const res = await fetch(`${API_BASE}/api/license/verify`, { headers: { Authorization: `Bearer ${key}` } });
  return await res.json();
}

async function init() {
  const stored = await chrome.storage.local.get(['rlab_api_key']);
  if (stored.rlab_api_key) {
    document.getElementById('licenseInput').value = stored.rlab_api_key;
    try {
      const st = await verifyKey(stored.rlab_api_key);
      if (st.active) {
        activeLicense = { ...st, apiKey: stored.rlab_api_key };
        document.getElementById('tierBadge').textContent = `Pro (${st.tier})`;
      }
    } catch {}
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabUrl = tab?.url || '';
  if (!tab?.id || !/^https?:\/\//.test(activeTabUrl)) {
    document.getElementById('tableSummary').textContent = 'Open any http(s) webpage to extract tables.';
    return;
  }

  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractTablesFromDom,
    });
    detectedTables = result || [];
    const sel = document.getElementById('tableSelect');
    sel.textContent = '';
    if (detectedTables.length === 0) {
      document.getElementById('tableSummary').textContent = 'No structured HTML tables or ARIA grids found on this page.';
      const opt = document.createElement('option');
      opt.value = '0';
      opt.textContent = 'None found';
      sel.appendChild(opt);
    } else {
      document.getElementById('tableSummary').textContent = `Found ${detectedTables.length} table(s) on ${new URL(activeTabUrl).hostname}.`;
      detectedTables.forEach((t, i) => {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = t.label;
        sel.appendChild(opt);
      });
    }
  } catch (e) {
    document.getElementById('tableSummary').textContent = `Could not scan tab: ${e.message}`;
  }
}

document.getElementById('btnCsv').addEventListener('click', async () => {
  const rows = getSelectedRows();
  if (!rows.length || !(await checkExportQuota())) return;
  downloadText('rlab-table-export.csv', rowsToCsv(rows), 'text/csv;charset=utf-8');
});

document.getElementById('btnTsv').addEventListener('click', async () => {
  const rows = getSelectedRows();
  if (!rows.length || !(await checkExportQuota())) return;
  await navigator.clipboard.writeText(rowsToTsv(rows));
  document.getElementById('tableSummary').textContent = 'Copied Excel TSV to clipboard.';
});

document.getElementById('btnJson').addEventListener('click', async () => {
  const rows = getSelectedRows();
  if (!rows.length || !(await checkExportQuota())) return;
  downloadText('rlab-table-export.json', rowsToJson(rows), 'application/json');
});

document.getElementById('btnMd').addEventListener('click', async () => {
  const rows = getSelectedRows();
  if (!rows.length || !(await checkExportQuota())) return;
  await navigator.clipboard.writeText(rowsToMarkdown(rows));
  document.getElementById('tableSummary').textContent = 'Copied Markdown table to clipboard.';
});

async function runEdgeAudit(tool, payload) {
  const out = document.getElementById('auditOut');
  out.style.display = 'block';
  out.textContent = 'Running edge audit via mcp.sente.in...';
  const headers = { 'Content-Type': 'application/json' };
  if (activeLicense?.apiKey) headers.Authorization = `Bearer ${activeLicense.apiKey}`;
  const res = await fetch(`${API_BASE}/v1/tools/${tool}`, { method: 'POST', headers, body: JSON.stringify(payload) });
  out.textContent = JSON.stringify(await res.json(), null, 2);
}

document.getElementById('btnDmarc').addEventListener('click', () => {
  if (!/^https?:\/\//.test(activeTabUrl)) return;
  runEdgeAudit('dmarc_domain_audit', { domain: new URL(activeTabUrl).hostname });
});

document.getElementById('btnWcag').addEventListener('click', () => {
  if (!/^https?:\/\//.test(activeTabUrl)) return;
  runEdgeAudit('wcag_seo_audit', { url: activeTabUrl, mode: 'wcag' });
});

document.getElementById('btnSaveKey').addEventListener('click', async () => {
  const key = document.getElementById('licenseInput').value.trim();
  const msg = document.getElementById('keyMsg');
  msg.textContent = 'Verifying license...';
  const st = await verifyKey(key);
  if (st.active) {
    await chrome.storage.local.set({ rlab_api_key: key });
    activeLicense = { ...st, apiKey: key };
    document.getElementById('tierBadge').textContent = `Pro (${st.tier})`;
    msg.textContent = `Activated (${st.tier}): unlimited exports unlocked.`;
  } else {
    msg.textContent = 'Invalid or inactive key. Purchase at mcp.sente.in/#pricing';
  }
});

init();
