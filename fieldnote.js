/* Compare the most recent overlapping quarter on the filings' own yield basis. */
(function (root) {
  'use strict';

  const percent = value => value.toFixed(2) + '%';
  const escapeHtml = text => String(text).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  function filingLink(record, label, suffix = ' filing') {
    const text = escapeHtml(label + suffix);
    try {
      const url = new URL(record.source);
      if (url.protocol === 'https:' && url.hostname === 'www.sec.gov') {
        return '<a href="' + escapeHtml(url.href) + '" target="_blank" rel="noopener noreferrer">' +
          text + '</a>';
      }
    } catch (_) { /* Omit a malformed or missing link. */ }
    return text;
  }

  function validQuarter(q) {
    return /^[0-9]{4}Q[1-4]$/.test(q.period) &&
      ['assets', 'deposits', 'interestIncome', 'interestExpense', 'depositExpense',
        'assetYield', 'depositRate', 'nim'].every(key => Number.isFinite(q[key])) &&
      q.interestIncome > 0 && q.assets > 0 && q.deposits > 0 && q.assetYield > 0;
  }

  function fundingCosts(q) {
    // Dividing quarterly interest expense by interest income and multiplying by
    // reported annual asset yield preserves the bank's day-count convention.
    const scale = q.assetYield / q.interestIncome;
    return [q.depositExpense * scale, (q.interestExpense - q.depositExpense) * scale];
  }

  function render(data) {
    const lenders = (data?.banks || []).filter(bank => bank.peerGroup === 'consumer');
    const histories = lenders.map(bank => new Map((bank.quarters || []).filter(validQuarter)
      .map(q => [q.period, q])));
    if (!histories.length) return '';
    const period = [...histories[0].keys()].sort().reverse().find(p => histories.every(history => history.has(p)));
    if (!period) return '';
    const label = period.slice(4) + ' ' + period.slice(0, 4);
    const byBank = new Map(lenders.map((bank, i) => [bank.id, histories[i].get(period)]));
    let example = '';
    const bread = byBank.get('bfh'), slm = byBank.get('slm');
    if (bread && slm) {
      example = '<p>Bread Financial paid ' + percent(bread.depositRate) + ' on deposits and Sallie Mae paid ' +
        percent(slm.depositRate) + '. Their earning assets yielded ' + percent(bread.assetYield) + ' and ' +
        percent(slm.assetYield) + ', respectively. That difference helps explain why their margins were ' +
        percent(bread.nim) + ' and ' + percent(slm.nim) + '.</p>';
    }
    const rows = lenders.map(bank => {
      const q = byBank.get(bank.id);
      const [depositCost, otherCost] = fundingCosts(q);
      const decline = Math.round(25 * q.deposits / q.assets);
      return '<tr><th scope="row">' + filingLink(q, bank.name, '') + '</th>' +
        '<td>' + percent(q.depositRate) + '</td><td>' + percent(q.assetYield) + '</td>' +
        '<td>' + percent(depositCost) + '</td><td>' + percent(otherCost) + '</td>' +
        '<td class="case-margin">' + percent(q.nim) + '</td><td>' + decline + ' bp</td></tr>';
    }).join('');
    return '<div class="scroll-table" role="region" aria-label="Consumer lender funding comparison" tabindex="0"><table class="fieldnote-table">' +
      '<caption>Annualized rates for ' + label + '. Select a lender to open its filing.</caption>' +
      '<thead><tr><th scope="col">Lender</th><th scope="col">Rate paid on deposits</th><th scope="col">Asset yield</th>' +
      '<th scope="col">Deposit cost / earning assets</th><th scope="col">Other funding cost / earning assets</th>' +
      '<th scope="col">Reported net interest margin</th><th scope="col">Margin decline if deposit rate rises 25 bp</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<p>The rate paid on deposits measures interest per dollar of interest-bearing deposits. To explain the margin, use the two cost columns expressed per dollar of average earning assets. Subtract both from asset yield to approximate net interest margin.</p>' + example +
      '<p>The last column estimates the annual margin decline if the lender pays 0.25 percentage points more on every interest-bearing deposit. It equals 25 basis points multiplied by average interest-bearing deposits divided by average earning assets, holding balances, asset yields and other funding costs fixed.</p>' +
      '<p class="fieldnote-sources">Each lender’s reported yield annualizes its quarterly expenses. Rounding can affect the sum. Ally includes automotive operating leases in earning assets. Sallie Mae’s deposit rate weights its brokered and retail deposit rates by balance. Net interest margin is measured before credit losses and operating expenses.</p>';
  }

  function quarterlyEvidence(data) {
    // Fixed periods align both endpoints with the FDIC report featured on Home.
    const rows = [];
    for (const bank of data.banks || []) {
      const before = bank.quarters.find(q => q.period === '2026Q2');
      const after = bank.quarters.find(q => q.period === '2026Q3');
      if (![before, after].every(q => q && [q.nim, q.depositRate, q.assetYield].every(Number.isFinite))) continue;
      rows.push({ bank, before, after, deposit: (after.depositRate - before.depositRate) * 100,
        margin: (after.nim - before.nim) * 100, yieldChange: (after.assetYield - before.assetYield) * 100 });
    }
    if (!rows.length) return '';
    const up = rows.filter(r => r.margin > 0).length;
    const flat = rows.filter(r => r.margin === 0).length;
    const higherRates = rows.filter(r => r.deposit > 0);
    const both = higherRates.filter(r => r.margin > 0).length;
    const formatMove = v => {
      const rounded = Math.round(Math.abs(v) * 10) / 10;
      return (rounded && v > 0 ? '+' : rounded && v < 0 ? '−' : '') + rounded;
    };
    const sheet = [...rows].sort((a,b) => b.margin - a.margin).map(r =>
      '<tr><th scope="row">' + filingLink(r.after, r.bank.name, '') + '</th><td>' + formatMove(r.deposit) +
      '</td><td>' + formatMove(r.yieldChange) + '</td><td>' + formatMove(r.margin) + '</td><td>' +
      filingLink(r.before, 'Q2') + '</td></tr>').join('');
    const jpm = rows.find(r => r.bank.id === 'jpm');
    const example = jpm ? '<p>At JPMorgan Chase, the average rate on interest-bearing deposits went from ' +
      percent(jpm.before.depositRate) + ' to ' + percent(jpm.after.depositRate) +
      '. Over the same quarter, asset yield moved from ' + percent(jpm.before.assetYield) + ' to ' +
      percent(jpm.after.assetYield) + ' and net interest margin went from ' + percent(jpm.before.nim) + ' to ' +
      percent(jpm.after.nim) + '. ' + filingLink(jpm.before, 'Q2') + ' · ' + filingLink(jpm.after, 'Q3') + '</p>' : '';
    const down = rows.length - up - flat;
    const movements = [['up', up, 'rose'], ['flat', flat, 'held steady'], ['down', down, 'fell']];
    const segments = movements
      .map(([direction, count]) => `<i class="move-${direction}"></i>`.repeat(count))
      .join('');
    const legend = movements
      .map(([direction, count, label]) => `<span><i class="move-${direction}" aria-hidden="true"></i>${count} ${label}</span>`)
      .join('');
    let answer = 'No company in this sample paid a higher average rate on interest-bearing deposits over the quarter.';
    if (higherRates.length) {
      answer = '<strong>' + both + ' of ' + higherRates.length + '</strong> widened their net interest margin while paying a higher average rate on interest-bearing deposits.';
    }
    return '<p class="finding-answer">' + answer + '</p>' + example +
      '<p class="finding-note">Across the full sample, <strong>' + up + ' <span>of ' + rows.length +
      '</span></strong> companies widened their margin.</p>' +
      '<div class="margin-strip" aria-hidden="true">' + segments + '</div>' +
      '<p class="margin-key">' + legend + '</p>' +
      '<p class="filing-context">Across FDIC-insured institutions, asset yields rose 13 bp and funding costs rose 6 bp. Industry net interest margin rose from 3.32% to 3.39%. ' +
      '<a href="https://www.fdic.gov/news/speeches/2026/fdic-quarterly-banking-profile-third-quarter-2026" target="_blank" rel="noopener noreferrer">FDIC Quarterly Banking Profile, charts 3–4</a></p>' +
      '<details class="report-data"><summary>See the changes and filings for all ' + rows.length + ' companies</summary>' +
      '<p>The FDIC aggregates insured institutions. Here, each holding company counts once. A basis point is 0.01 percentage points.</p>' +
      '<div class="scroll-table" role="region" aria-label="Quarterly changes by company" tabindex="0"><table><caption>Q2 to Q3 2026 change in basis points, ordered by margin change. Select a company to open its Q3 filing.</caption>' +
      '<thead><tr><th scope="col">Company</th><th scope="col">Deposit rate</th><th scope="col">Asset yield</th>' +
      '<th scope="col">Net interest margin</th><th scope="col">Prior filing</th></tr></thead><tbody>' + sheet + '</tbody></table></div></details>';
  }

  root.PricingFieldnote = { render, quarterlyEvidence };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PricingFieldnote;
})(typeof window === 'undefined' ? globalThis : window);
